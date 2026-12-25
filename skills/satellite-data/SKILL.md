---
name: satellite-data
description: Get and interpret Solcast satellite irradiance and weather for solar sites. Use when the user wants GHI, DNI, DHI, temperature or wind for a location, a monthly irradiation summary, irradiance on a single-axis tracker, soiling losses with the HSU or Kimber model, or a satellite check of a plant's pyranometers or performance ratio.
---

# Solcast satellite data

| Question | Tool |
|---|---|
| Values over time | `get_timeseries` |
| Irradiation and weather by month, or an average year | `get_monthly_summary` |
| Irradiance on a tracker | `transpose_tracker` |
| Soiling losses, HSU and Kimber | `get_soiling_losses` |
| Files for Excel, Power BI or Tableau | `save_dataset` |

## Before asking for data

- **Every request counts against the user's Solcast plan.** One request covers up to 31 days at one place, so a year is 12 or 13. The tools stop above `max_requests`. Tell the user how many a larger job needs before you raise it.
- Data read earlier in the session is reused at no cost. Read a long period once instead of month by month.
- To try things out for free, use one of Solcast's unmetered places with exactly these coordinates: Sydney Opera House -33.8567, 151.2152; Grand Canyon 36.0997, -112.1124; Stonehenge 51.1788, -1.8262; Taj Mahal 27.1751, 78.0421.
- Give `time_zone` for each place. Without it, days and months follow whole hours from the longitude, without summer time.
- For 5, 15 or 30-minute data set `resolution` to `5minute`, `15minute` or `30minute`. To compare with measured data, use the time step of that data. It costs no more requests than hourly. An answer in the chat holds 1,500 rows, about 5 days of 5-minute data for one place: use `save_dataset` for more, and `csv` for more than about a year.

## Trackers

Ask for the ground coverage ratio (module width divided by row spacing), the maximum angle and whether the plant backtracks. Do not present results from the defaults as the plant's own.

- `axis_azimuth` is clockwise from north. With 180 a positive angle faces west; with 0 the same tracker has the opposite sign.
- The result is irradiance on the front of the modules before reflection, soiling, near shading and terrain. It is not the effective irradiance of PVsyst (GlobEff); compare it with GlobInc.
- It is the ideal position. Stow for wind, stuck rows and diffuse stow are not in it.
- `platform_poa` is Solcast's own tracker value. It takes no ground coverage ratio or maximum angle, so it does not follow the plant's geometry. Expect a difference from `poa`, and do not read it as an error in either one.
- Ground reflection uses a fixed albedo of 0.2 unless told otherwise.

## Soiling

- Ask for the mounting and for wash dates. Leave out `tilt` for a tracker and give it the tracker options; set `tilt` for fixed modules.
- HSU builds dust from PM2.5 and PM10 and is cleaned by 1 mm of rain in 24 hours. Kimber adds a fixed 0.15% for each dry day, is cleaned by more than 6 mm, and then waits 14 days. They often disagree: show both and say why.
- The defaults are general. A Kimber rate from the site's soiling station or a wash test is worth more than any default.
- The days before the start are read to know the soiling on the first day (`warm_up_days`). The default is 180 days, or 6 more requests for each place. Use 365 in deserts, and 60 where it rains every month.
- Losses are weighted with the irradiance. Do not subtract them from a performance ratio as if they were measured.

## Reading the numbers

- Periods are given by `period_start` and `period_end`. Solcast itself stamps the end of each period, so its own downloads look one period later.
- A plant's logger may stamp the start or the end, in local time or UTC. When satellite and sensor are shifted by one step, check this first.
- `complete_percent` shows how much of a month has data. Do not compare months that are not complete.
- The last 7 days come from Solcast's live data. They can still change.
- Satellite data works at 5, 15 and 30 minutes, and can be compared with a sensor interval by interval. Judge the sensor on a run of intervals, because a cloud can reach the pyranometer a few minutes before or after it shows in the satellite value. The error is largest for DNI, broken cloud, snow, haze, coasts and mountains.

## Using it

Solcast's terms allow personal, internal business or research use. Data and results derived from it cannot be passed on to third parties or put in another product without Solcast's written permission. Say so when the user wants to send the data to a client or publish it.
