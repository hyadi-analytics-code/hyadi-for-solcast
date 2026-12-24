---
name: solcast-code
description: Write code against the Solcast API in R, Python or another language. Use when the user wants a script, notebook, Shiny app or scheduled job that pulls satellite irradiance and weather, summarises it by month, or transposes GHI, DNI and DHI to a single-axis tracker, from Solcast or from their own data.
---

# Code against the Solcast API

Tested code ships in `${CLAUDE_SKILL_DIR}/scripts/`. Copy the two files for the language into the user's project and build on them.

| Language | Files | Needs |
|---|---|---|
| R | `weather.R`, `solcast.R` | R 4.1, httr2 |
| Python | `weather.py`, `solcast_client.py` | pandas, pvlib |

`SOLCAST_API_KEY` is read from the environment. Keep it out of code and git. In R, use a project `.Renviron` that git ignores.

```r
source("weather.R"); source("solcast.R")
hourly  <- get_timeseries(37.4, -6, "2025-01-01", "2026-01-01", time_zone = "Europe/Madrid")
monthly <- get_monthly_summary(37.4, -6, "2025-01-01", "2026-01-01", "Europe/Madrid", tracker = list(gcr = 0.4, max_angle = 60))
saveRDS(hourly, "solcast_2025.rds")  # every request counts against the plan
```

```python
from solcast_client import get_timeseries, get_monthly_summary
hourly = get_timeseries(37.4, -6, "2025-01-01", "2026-01-01", time_zone="Europe/Madrid")
monthly = get_monthly_summary(37.4, -6, "2025-01-01", "2026-01-01", "Europe/Madrid", tracker=dict(gcr=0.4, max_angle=60))
```

## The user's own data

`transpose_tracker()` and `aggregate_periods()` in the weather files need no Solcast account. They take a table with `period_start` (UTC), `ghi_w_m2` and `dni_w_m2`, `dhi_w_m2` or both:

```r
measured <- transpose_tracker(measured, 37.4, -6, gcr = 0.4, max_angle = 60, minutes = 15, stamps = "end")
aggregate_periods(measured, "monthly", "Europe/Madrid")
```

Set `stamps = "end"` when each time marks the end of its period. Getting this wrong shifts the tracker by one step and makes mornings and afternoons unequal. `parts = TRUE` adds beam, sky and ground separately.

## API facts

- Base URL `https://api.solcast.com.au`, header `Authorization: Bearer KEY`, GET only.
- `/data/historic/radiation_and_weather`: `latitude`, `longitude`, `start`, `end` (or `duration`), at most 31 days per request, from 2007 to 7 days ago.
- `/data/live/radiation_and_weather`: `hours`, up to 168, for the last 7 days.
- `period`: PT5M, PT10M, PT15M, PT20M, PT30M (default) or PT60M. `output_parameters`: comma-separated, such as `ghi,dni,dhi,air_temp`. `format`: the default is HTML, so always send `json` or `csv`.
- The answer is `{"estimated_actuals": [{"period_end": ..., "period": "PT60M", "ghi": ...}]}`. Values are means over the period that ends at `period_end`, in UTC.
- `format=json;version=3` gives decimals for `air_temp`. The older format is retired on 1 February 2027.
- `array_type=horizontal_single_axis` with `gti` gives Solcast's own tracker irradiance. Its documentation gives no input for row spacing or maximum angle, so it can differ from the plant.
- Solcast's `azimuth` is negative to the east and positive to the west, unlike the compass azimuth used in these files.
- 402 means that the plan's requests are used up. Retry 429 and 5xx with a growing wait.

Full reference: https://docs.solcast.com.au
