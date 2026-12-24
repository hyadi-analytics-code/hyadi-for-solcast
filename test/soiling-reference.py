"""Reference answers from pvlib for the soiling models."""
import json, sys
import numpy as np, pandas as pd
from pvlib import soiling

rng = np.random.default_rng(7)
n = 24 * 150
end = pd.date_range("2025-01-01 01:00", periods=n, freq="h", tz="UTC")
rain = pd.Series(np.round(np.where(rng.random(n) < .012, rng.gamma(1.2, 2.5, n), 0), 3), index=end)
rain.iloc[24 * 60:24 * 125] = 0  # a long dry spell
pm25 = pd.Series(np.round(rng.gamma(4, 6, n), 2), index=end)
pm10 = pd.Series(np.round(pm25 * rng.uniform(.9, 5, n), 2), index=end)  # sometimes below PM2.5
tilt = pd.Series(np.round(np.abs(60 * np.sin(np.arange(n) / 24 * 2 * np.pi)), 3), index=end)
day = pd.Timedelta("24h")
out = dict(start=int((end[0] - pd.Timedelta("1h")).value // 10**6), rain=rain.tolist(), pm2_5=pm25.tolist(), pm10=pm10.tolist(), tilt=tilt.tolist(), hsu=[], kimber=[])
for c in (dict(cleaning_threshold=1, tilt=20), dict(cleaning_threshold=3, tilt=None), dict(cleaning_threshold=1, tilt=20, rain_hours=1)):
    r = soiling.hsu(rain, c["cleaning_threshold"], tilt if c["tilt"] is None else c["tilt"], pm25 * 1e-6, pm10 * 1e-6, rain_accum_period=pd.Timedelta(f"{c.get('rain_hours', 24)}h"))
    out["hsu"].append(dict(c, loss=np.round(1 - r.values, 9).tolist()))
wash = pd.Timestamp("2025-04-01", tz="UTC")
for c in (dict(), dict(cleaning_threshold=3, soiling_loss_rate=.004, grace_period=5, max_soiling=.12), dict(wash=True)):
    k = {a: b for a, b in c.items() if a != "wash"}
    r = soiling.kimber(rain, manual_wash_dates=[wash.date()] if c.get("wash") else None, **k)
    out["kimber"].append(dict(c, loss=np.round(r.values, 9).tolist()))
json.dump(out, open(sys.argv[1], "w"))
