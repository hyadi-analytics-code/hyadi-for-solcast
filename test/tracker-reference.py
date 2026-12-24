"""Reference answers from pvlib for the tracker transposition."""
import json, sys
import numpy as np, pandas as pd, pvlib
from pvlib import solarposition as sp, tracking, irradiance as irr

CASES = [
    dict(name="Seville N-S", lat=37.4, lon=-6.0, axis_azimuth=0, axis_tilt=0, max_angle=60, gcr=0.40, backtrack=True, step=15),
    dict(name="Seville hourly", lat=37.4, lon=-6.0, axis_azimuth=0, axis_tilt=0, max_angle=55, gcr=0.35, backtrack=True, step=60),
    dict(name="Atacama N-S", lat=-24.0, lon=-69.5, axis_azimuth=0, axis_tilt=0, max_angle=55, gcr=0.45, backtrack=True, step=15),
    dict(name="Atacama true tracking", lat=-24.0, lon=-69.5, axis_azimuth=0, axis_tilt=0, max_angle=60, gcr=0.45, backtrack=False, step=15),
    dict(name="Skewed and tilted axis", lat=30.0, lon=-110.0, axis_azimuth=170, axis_tilt=5, max_angle=52, gcr=0.33, backtrack=True, step=15),
    dict(name="India", lat=27.2, lon=78.0, axis_azimuth=180, axis_tilt=0, max_angle=60, gcr=0.5, backtrack=True, step=15),
]
DAYS = ["2025-01-15", "2025-03-20", "2025-06-21", "2025-09-10", "2025-11-30"]
out = []
for c in CASES:
    start = pd.DatetimeIndex(np.concatenate([pd.date_range(d, periods=1440 // c["step"], freq=f"{c['step']}min").values for d in DAYS]), tz="UTC")
    fine = sp.get_solarposition(pd.DatetimeIndex((start.view("int64")[:, None] + (np.arange(c["step"] * 6) + .5) * 10 * 10**9).ravel().astype("datetime64[ns]"), tz="UTC") if False else pd.to_datetime((start.as_unit("ns").asi8[:, None] + ((np.arange(c["step"] * 6) + .5) * 10 * 10**9).astype("int64")).ravel(), utc=True), c["lat"], c["lon"])
    up = (fine.apparent_elevation.values > 0).reshape(len(start), -1)
    t = (np.arange(up.shape[1]) + .5) * 10
    mid = np.where(up.any(1), (up * t).sum(1) / np.maximum(up.sum(1), 1), c["step"] * 30)
    times = pd.to_datetime(start.as_unit("ns").asi8 + (mid * 1e9).astype("int64"), utc=True)
    p = sp.get_solarposition(times, c["lat"], c["lon"])
    z, az = p.apparent_zenith, p.azimuth
    rng = np.random.default_rng(1)
    k = np.clip(rng.beta(3, 1.2, len(z)), .02, 1) * up.mean(1)
    cs = pvlib.clearsky.simplified_solis(p.apparent_elevation)
    dni = (cs.dni * k**1.5).where(up.any(1), 0).fillna(0); dhi = (cs.dhi * (1.6 - .6 * k) * up.mean(1)).where(up.any(1), 0).fillna(0)
    ghi = dhi + dni * np.maximum(np.cos(np.radians(z)), 0)
    tr = tracking.singleaxis(z, az, c["axis_tilt"], c["axis_azimuth"], c["max_angle"], c["backtrack"], c["gcr"])
    extra = irr.get_extra_radiation(times)
    am = pvlib.atmosphere.get_relative_airmass(z)
    row = dict(c, start=[int(x) for x in start.as_unit("ms").asi8], sun=[int(x) for x in times.as_unit("ms").asi8], zenith=z.values, azimuth=az.values, ghi=ghi.values, dni=dni.values, dhi=dhi.values, angle=tr.tracker_theta.values)
    for m in ("perez", "haydavies", "isotropic"):
        r = irr.get_total_irradiance(tr.surface_tilt, tr.surface_azimuth, z, az, dni, ghi, dhi, dni_extra=extra, airmass=am, albedo=.2, model=m)
        row[m] = r.poa_global.values
    row["beam"] = r.poa_direct.values
    out.append({k: (np.where(np.isfinite(v), np.round(v, 5), None).tolist() if isinstance(v, np.ndarray) else v) for k, v in row.items()})
json.dump(out, open(sys.argv[1], "w"))
for r in out: print(r["name"], len(r["start"]), round(sum(x or 0 for x in r["perez"]) * r["step"] / 6e4, 3), round(sum(r["ghi"]) * r["step"] / 6e4, 3))
