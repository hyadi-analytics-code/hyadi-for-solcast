---
name: excel-and-bi
description: Turn Solcast irradiance and weather into Excel workbooks, Power BI reports or Tableau dashboards. Use when the user wants satellite irradiation, monthly summaries or tracker irradiance in Excel, Power BI or Tableau, or next to plant data.
---

# Solcast data in Excel, Power BI and Tableau

Call `save_dataset`: `xlsx` for Excel, `csv` for Power BI and Tableau. Set `include_tracker` for irradiance on a single-axis tracker, and `include_soiling` for soiling losses.

| Table | One row per |
|---|---|
| sites | place, with coordinates and time zone |
| timeseries | place and period, in UTC, irradiance in W/m² |
| daily, monthly, yearly | place and local date, irradiation in kWh/m² |
| soiling_daily, soiling_monthly | place and local date, HSU and Kimber losses in percent |
| calendar_months | place and calendar month, averaged over complete years |
| about | source, period, tracker settings and notes |

- All tables join on `site_id`. To put the data next to plant data from a Hyadi monitoring plugin, give each location the plant's `site_id`.
- Join in time on `period_start`, in UTC. Convert first if the plant data is in local time or stamped at the end of the period.
- Add irradiation (kWh/m²). Average irradiance (W/m²) and temperature. Never add irradiance, and never add GHI, DHI and tracker irradiance to each other.
- Show `complete_percent` next to monthly values, or leave out months below 99.
- Performance ratio: energy in kWh divided by (`poa_kwh_m2` × DC capacity in kWp). Say in the report that the irradiation is from satellite.
- Read `notes` in the answer and repeat the ones that affect the report.

For a report that updates itself, use the `solcast-code` skill. Never put the API key in a workbook, a .pbix file or a Power Query step.
