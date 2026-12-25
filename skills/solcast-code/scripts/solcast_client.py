"""Read-only Solcast client: historic and recent irradiance and weather.

Needs pandas, pvlib and weather.py in the same folder. Set SOLCAST_API_KEY in the environment, then

    from solcast_client import get_timeseries
    data = get_timeseries(37.4, -6, "2025-01-01", "2026-01-01")
"""
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request

import pandas as pd

from weather import aggregate_periods, instant, transpose_tracker, zone

VARIABLES = {
    "ghi": "ghi_w_m2", "dni": "dni_w_m2", "dhi": "dhi_w_m2", "air_temp": "air_temp_c", "wind_speed_10m": "wind_speed_m_s", "albedo": "albedo", "relative_humidity": "relative_humidity_percent",
    "dewpoint_temp": "dew_point_c", "precipitation_rate": "precipitation_mm", "clearsky_ghi": "clearsky_ghi_w_m2", "cloud_opacity": "cloud_opacity_percent", "surface_pressure": "pressure_hpa",
}


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None  # the key must never follow a redirect to another host


def _get(path, **query):
    base = os.environ.get("SOLCAST_API_BASE_URL", "https://api.solcast.com.au")
    parts = urllib.parse.urlsplit(base)
    if parts.scheme != "https" and parts.hostname not in ("localhost", "127.0.0.1"):
        raise ValueError("The Solcast address must use https.")
    key = os.environ["SOLCAST_API_KEY"]
    if not re.fullmatch(r"[\x21-\x7e]+", key):
        raise ValueError("SOLCAST_API_KEY contains a space, a line break or another character that does not belong in it.")  # Python would repeat it in full in its own message
    request = urllib.request.Request(f"{base}/data/{path}/radiation_and_weather?{urllib.parse.urlencode({**query, 'format': 'json;version=3'})}", headers={"Authorization": f"Bearer {key}"})
    for attempt in range(5):
        try:
            with urllib.request.build_opener(_NoRedirect).open(request, timeout=180) as response:
                return json.loads(response.read())["estimated_actuals"]
        except urllib.error.HTTPError as err:
            if err.code not in (429, 500, 502, 503, 504) or attempt == 4:
                try:
                    detail = json.loads(err.read())["response_status"]["message"]
                except Exception:
                    detail = ""
                raise RuntimeError(f"Solcast returned HTTP {err.code}. {detail}".strip()) from err
            after = err.headers.get("Retry-After", "")
            time.sleep(min(int(after), 60) if after.isdigit() else 0.75 * 2**attempt)


def get_timeseries(latitude, longitude, start, end, resolution="hourly", time_zone=None, site_name=None, variables=("ghi", "dni", "dhi", "air_temp", "wind_speed_10m", "albedo")):
    """One row per period, stamped with its start and end in UTC. start is included and end is not.

    Dates are in the site's own time. Each 31 days is one request on your Solcast plan, so save the result.
    """
    if resolution not in ("5minute", "10minute", "15minute", "30minute", "hourly", "daily", "monthly", "yearly"):
        raise ValueError("Unknown resolution.")
    if set(variables) - set(VARIABLES):
        raise ValueError(f"Unknown variables: {sorted(set(variables) - set(VARIABLES))}")
    tz = zone(time_zone, longitude)
    minutes = {"5minute": 5, "10minute": 10, "15minute": 15, "30minute": 30}.get(resolution, 60)
    step, week, month = pd.Timedelta(minutes=minutes), pd.Timedelta(days=7), pd.Timedelta(days=31)
    now = pd.Timestamp.now("UTC").floor(step)
    edge, a, b = now - week, instant(start, tz).floor(step), min(instant(end, tz), now)
    if a >= b:
        raise ValueError("end must be after start, and the period cannot be in the future.")
    if a < pd.Timestamp("2007-01-01", tz="UTC"):
        raise ValueError("Solcast data starts on 1 January 2007.")
    place = dict(latitude=round(latitude, 6), longitude=round(longitude, 6), period=f"PT{minutes}M", output_parameters=",".join(variables))
    iso, rows, t = lambda x: x.strftime("%Y-%m-%dT%H:%M:%SZ"), [], a
    while t < min(b, edge):
        rows += _get("historic", **place, start=iso(t), end=iso(min(t + month, b, edge)))
        t += month
    if b > edge:
        rows += _get("live", **place, hours=168)
    if not rows:
        raise RuntimeError("Solcast has no data for this period.")
    raw, name = pd.DataFrame(rows), f"{place['latitude']},{place['longitude']}"
    stop = pd.to_datetime(raw.period_end.str[:19], utc=True)
    data = pd.DataFrame({"site_id": name, "site_name": site_name or name, "period_start": stop - step, "period_end": stop})
    for v in variables:
        data[VARIABLES[v]] = pd.to_numeric(raw[v]) if v in raw else float("nan")
    if "precipitation_mm" in data:
        data["precipitation_mm"] *= minutes / 60  # Solcast gives mm/h
    data = data[(data.period_start >= a) & (data.period_start < b)].drop_duplicates("period_start").sort_values("period_start").reset_index(drop=True)
    return aggregate_periods(data, resolution, tz) if resolution in ("daily", "monthly", "yearly") else data


def get_monthly_summary(latitude, longitude, start, end, time_zone=None, tracker=None, **options):
    """Irradiation in kWh/m2 and mean weather by month. tracker=dict(gcr=0.4, max_angle=60) adds poa_kwh_m2."""
    data = get_timeseries(latitude, longitude, start, end, "hourly" if tracker is None else "15minute", time_zone, **options)
    if tracker is not None:
        data = transpose_tracker(data, latitude, longitude, **tracker)
    return aggregate_periods(data, "monthly", zone(time_zone, longitude))
