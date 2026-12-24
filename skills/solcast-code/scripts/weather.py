"""Shared by the Hyadi weather plugins: single-axis tracker transposition and monthly summaries.

Needs pandas and pvlib. It works on any DataFrame with period_start (UTC), ghi_w_m2 and, if you have them,
dni_w_m2 and dhi_w_m2.
"""
from datetime import timedelta, timezone

import numpy as np
import pandas as pd
import pvlib


def zone(time_zone=None, longitude=0.0):
    """A time zone from a name such as Europe/Madrid or hours from UTC. Without one, whole hours from the longitude."""
    if time_zone is None:
        time_zone = int(np.floor(longitude / 15 + 0.5))
    return timezone(timedelta(hours=float(time_zone))) if isinstance(time_zone, (int, float)) else time_zone


def instant(value, tz):
    """The start of a local date, in UTC. Times that carry an offset keep it."""
    t = pd.Timestamp(value)
    return (t.tz_localize(tz) if t.tzinfo is None else t).tz_convert("UTC")


def minutes_of(data):
    if "period_end" in data:
        return (data.period_end - data.period_start).median().total_seconds() / 60
    return data.period_start.drop_duplicates().sort_values().diff().min().total_seconds() / 60


def aggregate_periods(data, resolution="monthly", time_zone=0):
    """Hourly, daily, monthly or yearly values.

    From daily on, irradiance in W/m2 becomes irradiation in kWh/m2 on the site's own dates, and complete_percent
    says how much of the period had data. Precipitation is added up. Missing values are never filled in.
    """
    if data.empty:
        raise ValueError("There is no data to summarise.")
    if resolution not in ("hourly", "daily", "monthly", "yearly"):
        raise ValueError("resolution must be hourly, daily, monthly or yearly.")
    minutes, hourly, tz = minutes_of(data), resolution == "hourly", zone(time_zone)
    ids = [c for c in ("site_id", "site_name") if c in data]
    values = [c for c in data.select_dtypes("number") if c not in ids + ["complete_percent"] and (hourly or not c.endswith("_deg"))]
    if hourly:
        start = data.period_start.dt.floor("h")
    else:
        start = data.period_start.dt.tz_convert(tz).dt.tz_localize(None).dt.to_period({"daily": "D", "monthly": "M", "yearly": "Y"}[resolution]).dt.start_time
    frame = data[ids + values].assign(period_start=start, _main=data[values[0] if "ghi_w_m2" not in data else "ghi_w_m2"].notna())
    groups = frame.groupby(ids + ["period_start"], sort=False)
    out = groups.size().reset_index()[ids + ["period_start"]]
    step = {"hourly": pd.Timedelta(hours=1), "daily": pd.DateOffset(days=1), "monthly": pd.DateOffset(months=1), "yearly": pd.DateOffset(years=1)}[resolution]
    out["period_end"] = out.period_start + step
    span = [((b - a) if hourly else (instant(b, tz) - instant(a, tz))).total_seconds() / 60 for a, b in zip(out.period_start, out.period_end)]
    out["complete_percent"] = (100 * groups["_main"].sum().values * minutes / np.array(span)).round(1)
    for c in values:
        total, mean = groups[c].sum(min_count=1).values, groups[c].mean().values
        if not hourly and c.endswith("_w_m2"):
            out[c[:-5] + "_kwh_m2"] = total * minutes / 60000
        elif c.endswith("_mm"):
            out[c] = total
        else:
            out[c] = mean
    if not hourly:
        out["period_start"], out["period_end"] = out.period_start.dt.date, out.period_end.dt.date
    return out


def transpose_tracker(data, latitude, longitude, axis_azimuth=180, axis_tilt=0, max_angle=60, backtrack=True, gcr=0.4,
                      albedo=0.2, model="perez", minutes=None, stamps="start", parts=False):
    """Irradiance on a single-axis tracker from GHI with DNI, DHI or both. Adds tracker_angle_deg and poa_w_m2.

    minutes is the length of each period. Use stamps="end" if period_start really holds the end of each period.
    """
    if model not in ("perez", "haydavies") or stamps not in ("start", "end"):
        raise ValueError('model must be "perez" or "haydavies", and stamps "start" or "end".')
    if "dni_w_m2" not in data and "dhi_w_m2" not in data:
        raise ValueError("GHI alone is not enough. Add DNI or DHI.")
    data = data.reset_index(drop=True)
    minutes = minutes or minutes_of(data)
    start = data.period_start - pd.Timedelta(minutes=minutes if stamps == "end" else 0)
    # The sun is taken at the middle of the sunlit part of each period
    n = max(6, int(minutes))
    at = (np.arange(n) + 0.5) * minutes * 60 / n
    moments = pd.DatetimeIndex((start.dt.as_unit("ns").astype("int64").values[:, None] + (at * 1e9).astype("int64")).ravel()).tz_localize("UTC")
    up = (pvlib.solarposition.get_solarposition(moments, latitude, longitude).apparent_zenith.values < 90).reshape(len(data), n)
    middle = np.where(up.any(axis=1), (up * at).sum(axis=1) / np.maximum(up.sum(axis=1), 1), minutes * 30)
    times = pd.DatetimeIndex(start + pd.to_timedelta(middle, unit="s"))
    sun = pvlib.solarposition.get_solarposition(times, latitude, longitude).reset_index(drop=True)
    zenith, azimuth = sun.apparent_zenith, sun.azimuth
    height = np.cos(np.radians(zenith)).clip(lower=0)
    ghi = data.ghi_w_m2
    dhi = data.dhi_w_m2 if "dhi_w_m2" in data else (ghi - data.dni_w_m2 * height).clip(lower=0)
    dni = data.dni_w_m2 if "dni_w_m2" in data else ((ghi - dhi).clip(lower=0) / height.clip(lower=0.01)).where(zenith <= 87, 0)
    tracker = pvlib.tracking.singleaxis(zenith, azimuth, axis_tilt, axis_azimuth, max_angle, backtrack, gcr)
    extra = pd.Series(np.asarray(pvlib.irradiance.get_extra_radiation(times)))
    plane = pvlib.irradiance.get_total_irradiance(tracker.surface_tilt, tracker.surface_azimuth, zenith, azimuth, dni, ghi, dhi, dni_extra=extra, airmass=pvlib.atmosphere.get_relative_airmass(zenith), albedo=albedo, model=model)
    # Night is zero, but a missing measurement stays missing
    plane = plane.mask((zenith >= 90) | (ghi <= 0), 0)
    data["tracker_angle_deg"], data["poa_w_m2"] = tracker.tracker_theta, plane.poa_direct + plane.poa_sky_diffuse + plane.poa_ground_diffuse
    if parts:
        data["poa_beam_w_m2"], data["poa_sky_w_m2"], data["poa_ground_w_m2"] = plane.poa_direct, plane.poa_sky_diffuse, plane.poa_ground_diffuse
    return data
