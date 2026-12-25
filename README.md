# Hyadi for Solcast

Ask Claude for satellite irradiance and weather at your solar sites, and get an answer in a sentence or a finished Excel workbook. Hyadi for Solcast reads the data from your own Solcast account, calculates the irradiance on your trackers with your GCR, and estimates soiling losses.

**Status: beta, version 0.2.6.** The tracker calculation agrees with pvlib within 0.2% on six test trackers, and both soiling models agree with pvlib on six test cases. We have run it on live Solcast data at seven of Solcast's open points. See [What we have tested](#what-we-have-tested).

This is an independent project by Hyadi Analytics, made with help from Claude. Solcast and DNV did not make it, endorse it or support it. Solcast is a trademark of its owner. You need your own Solcast account and API key.

## What we have tested

We ran the live tests on 24 December 2026, from a Mac, with versions 0.1.0 to 0.2.2. The later versions changed the guide, the tracker notes, a check in the Python script and the choice of time steps. We have not repeated the live tests on them.

All live tests used Solcast's open points, the places that do not count against a Solcast plan: Fort Peck, Goodwin Creek, Grand Canyon, Sydney Opera House, Stonehenge, Giza and the Taj Mahal.

| Tested on live data | Not tested yet |
|---|---|
| Irradiance and weather, from 5 minutes to monthly | A site that is not an open point |
| Tracker irradiance, next to Solcast's own value | A pyranometer mounted on a tracker |
| HSU and Kimber soiling, next to Solcast's own values | A soiling station or a wash test |
| GHI, DNI, DHI and timestamps for June 2025, against the NOAA stations at Fort Peck and Goodwin Creek | Windows |
| Excel workbooks | The R and Python scripts, which have only run on simulated data |

## Install it in the Claude desktop app

This takes about five minutes, on a Mac or on Windows. You do not need to install anything else.

1. **Get your API key.** Sign in to your Solcast account and copy the key. Keep it out of the chat, because anything you type there stays in the conversation.
2. **Download the extension.** Get [`hyadi-for-solcast.mcpb`](https://github.com/hyadi-analytics-code/hyadi-for-solcast/raw/main/download/hyadi-for-solcast.mcpb).
3. **Install it.** Double-click the file and select **Install**. If it does not open in Claude, go to Settings > Extensions in the desktop app and install it from there.
4. **Enter the key** in the window that opens. Leave the folder empty to save files in `Downloads/solcast`.
5. **Check that it works.** Start a new chat and ask for a site that does not count against your Solcast plan:

> "Get daily GHI and temperature for Fort Peck (48.3078, -105.1017, America/Denver) from 2025-06-01 to 2025-06-08."

You should get seven days, each with `complete_percent` at 100. The coordinates must be exactly these, or the request counts against your plan.

### The extension and the plugin

This repository holds both, and they do different jobs.

| | What it adds | Where it works |
|---|---|---|
| Extension (`.mcpb`) | The tools that read Solcast and save files | The Claude desktop app |
| Plugin | Advice that helps Claude choose settings and read results. In Claude Code it adds the tools too | Claude and Claude Code |

So install the extension first. The plugin on its own cannot fetch data in a normal chat. To add it, go to Plugins > Add > Add marketplace and enter `hyadi-analytics-code/hyadi-for-solcast`.

In Claude Code the plugin is enough. You need Node.js 18 or later:

```
claude plugin marketplace add hyadi-analytics-code/hyadi-for-solcast
claude plugin install hyadi-for-solcast@hyadi-solcast
```

## Ask for what you need

Give Claude the place, the time zone, the dates and the time step. For a tracker, add the GCR and the maximum angle.

- **Weather over time:** "Get 15-minute GHI, DNI and wind for 37.4, -6.0, Europe/Madrid, for 10 June 2025."
- **Monthly totals:** "Summarise irradiation by month since 2015, and show the average year."
- **A tracker:** "What is the irradiation on a single-axis tracker with GCR 0.38 and 55 degrees, with backtracking, for June 2025?"
- **Soiling:** "What were the soiling losses in June with the HSU and Kimber models? We washed on 12 June."
- **A workbook:** "Save three sites for 2025 as Excel, hourly, with the tracker and soiling."

The end date is not included. So all of June is 2025-06-01 to 2025-07-01.

## Which tracker value to use

The tables can show two tracker values. Use `poa` for your plant, because it follows your plant's geometry.

| | `poa`, calculated here | `platform_poa`, from Solcast |
|---|---|---|
| Your GCR | Yes | No input for it |
| Your maximum angle | Yes | No input for it |
| Backtracking | On or off | No input for it |
| Sky model | Perez, or Hay-Davies or isotropic if you ask | No input for it |

So the two values can differ without either one being wrong.

You do not need to run pvlib separately. For fixed tilt, dual-axis and azimuth trackers, you do need another tool, because this one covers single-axis trackers only.

## How to read the soiling losses

The two models answer different questions, so expect them to disagree.

1. **HSU** builds up dust from PM2.5 and PM10, and 1 mm of rain in 24 hours cleans the modules.
2. **Kimber** adds 0.15% for each dry day. More than 6 mm of rain in 24 hours cleans the modules, and nothing builds up for the next 14 days.
3. **Tell Claude when you washed.** For example: "We washed on 12 June 2025."
4. **Set your own Kimber rate if you have one.** A rate from a soiling station or a wash test is worth more than any default. For example: "Use a soiling rate of 0.08% a day."
5. **Use a longer warm-up in dry places.** The tool reads 180 days before your start date, so the first day does not start clean by mistake. In a desert, ask for 365.

Both models show timing and order of magnitude. They do not measure the loss at your plant.

## How to read the tables

- **Time:** steps up to one hour are in UTC and stamped at the start of the period. Daily, monthly and yearly values use the local dates of each site.
- **Units:** steps up to one hour are mean W/m². Daily and longer values are kWh/m².
- **Gaps:** check `complete_percent` before you compare months. Leave out a month below 99.
- **Comparing with a sensor:** use the time step of your own data, such as 5, 15 or 30 minutes. Judge the sensor on a run of intervals, because a cloud can reach the pyranometer a few minutes before or after it shows in the satellite value.
- **Recent days:** the last seven days can still change.

## What it costs on your Solcast plan

Each request covers up to 31 days of one place, and a 5-minute step costs the same as an hourly one. A year of weather is about 12 requests. The soiling warm-up adds about 6 for each place, and comparing with Solcast's own values adds more.

Claude stops before any job above 40 requests and asks you first. Data it has already read is reused until you close Claude.

Eight places do not count against your plan. These four are good for testing: Fort Peck (48.3078, -105.1017), Goodwin Creek (34.2547, -89.8729), Sydney Opera House (-33.8567, 151.2152) and Stonehenge (51.1788, -1.8262).

## If something goes wrong

| What you see | What to do |
|---|---|
| The key is missing or not valid (401) | Copy the key again and enter it in the extension's settings |
| The key contains a character that does not belong | Look for a space or a line break in the key you pasted |
| The request limit has been reached (402) | Wait for your plan to renew, or ask Solcast |
| Too many requests (429) | Wait a minute and ask again. What was already read is kept |
| This needs about N requests | Ask for fewer places or a shorter period, or tell Claude to allow more |
| This would return N rows | Ask Claude to save it as a file. A chat answer holds 1,500 rows |
| Claude does not find the tools | Check that the extension is turned on, then start a new chat in the desktop app |

If the problem stays, open an issue with the message you saw. Please leave out your API key and any Solcast data.

## Your data, and Solcast's terms

- The tools connect only to Solcast, and only read from it.
- Results go to Claude so that it can answer you, under the terms of your Claude account.
- Files are saved only in the folder you chose, and existing files are never overwritten.
- Hyadi Analytics receives nothing. There is no tracking.

Solcast's [terms](https://solcast.com/terms-of-use) allow personal, internal business or research use. You need their written permission before you share the data, or results derived from it, with anyone outside your organisation. So check before you send a workbook to a client. Your own agreement with Solcast may differ.

## What it does not do

- Tracker irradiance is for the front of the modules and ideal tracking. It leaves out reflection, row-to-row diffuse shade, terrain and stow.
- Soiling leaves out snow, pollen, bird droppings and cementation.
- There are no forecasts, and no data before 2007.
- The R and Python scripts read weather and trackers. They do not have the soiling models yet.

## For developers

| Tool | What it does |
|---|---|
| `get_timeseries` | GHI, DNI, DHI and weather, from 5 minutes to yearly |
| `get_monthly_summary` | Irradiation and weather by month and year, with the average of each calendar month |
| `transpose_tracker` | Irradiance and angles on a single-axis tracker |
| `get_soiling_losses` | HSU and Kimber losses |
| `save_dataset` | All of this as an Excel workbook or CSV files |
| `get_grid_point` | The limits of the data, and whether a place is free to query |

Run `npm install`, then `npm test`. The client tests also need R with httr2, and Python with pandas and pvlib. Set `PYTHON` to choose which Python. Run `npm run pack` to build the extension.

MIT licence.
