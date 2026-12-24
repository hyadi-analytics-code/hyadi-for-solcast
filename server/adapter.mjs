// Connects Solcast to the shared weather actions in core/weather.mjs.
import { FIRST } from "./client.mjs";

const NAMES = { ghi: "ghi", dni: "dni", dhi: "dhi", air_temp_c: "air_temp", dew_point_c: "dewpoint_temp", relative_humidity_percent: "relative_humidity", wind_speed_m_s: "wind_speed_10m", wind_direction_deg: "wind_direction_10m", pressure_hpa: "surface_pressure", precipitation_mm: "precipitation_rate" };
const READ = Object.values(NAMES);
// Requests for exactly these places do not count against the plan (docs.solcast.com.au, unmetered locations)
const UNMETERED = [[-33.8567, 151.2152], [36.0997, -112.1124], [51.1788, -1.8262], [41.8902, 12.4922], [29.9772, 31.1324], [27.1751, 78.0421], [48.3078, -105.1017], [34.2547, -89.8729]];
const isFree = (l) => UNMETERED.some(([a, b]) => a === l.latitude && b === l.longitude);
const PARTICLES = ["pm10", "pm2.5", "precipitation_rate"];
const TRACKED = { array_type: "horizontal_single_axis", azimuth: 0 };

export const adapter = (client) => ({
  platform: "Solcast", folder: "solcast",
  attribution: "Data: Solcast. Solcast's terms allow personal, internal business or research use. Passing data or derived results to third parties needs Solcast's written permission.",
  limits: "Satellite-derived estimates from 2007 to now, as means over each period. The last 7 days come from live data and can still change. One request covers up to 31 days of one place and counts against the user's Solcast plan.",
  steps: [5, 10, 15, 30, 60], trackerStep: 15, variables: Object.keys(NAMES).slice(3),
  site: (l) => ({ unmetered: isFree(l) }),
  estimate: (l, start, end, step, { platformTracker } = {}) => client.estimate(l, start, end, step, READ) + (platformTracker ? client.estimate(l, start, end, step, ["gti"], TRACKED) : 0),
  async read(l, start, end, step) {
    const rows = await client.read(l, start, end, step, READ), hours = step / 60;
    return { notes: [], periods: rows.map((r) => {
      const out = { start: r.start, end: r.end };
      for (const [ours, theirs] of Object.entries(NAMES)) if (typeof r[theirs] === "number") out[ours] = theirs === "precipitation_rate" ? r[theirs] * hours : r[theirs];
      return out;
    }) };
  },
  // Rain and airborne particles for the soiling models
  estimateSoiling: (l, start, end, step, options) => client.estimate(l, Math.max(start - options.warm_up, FIRST), end, step, PARTICLES) + (options.compare ? 2 * client.estimate(l, start, end, step, [], { check: "soiling" }, "soiling/hsu") : 0),
  async readParticles(l, start, end, step) {
    const rows = await client.read(l, Math.max(start, FIRST), end, step, PARTICLES), hours = step / 60;
    return rows.map((r) => ({ start: r.start, end: r.end, rain: typeof r.precipitation_rate === "number" ? r.precipitation_rate * hours : undefined, pm2_5: r["pm2.5"] ?? undefined, pm10: r.pm10 ?? undefined }));
  },
  // Solcast's own answers, as fractions. It only takes one fixed tilt.
  async readSoiling(l, start, end, step, { tilt, hsu, kimber, washes }) {
    const wash = washes.length ? { manual_wash_dates: washes.join(",") } : {};
    const own = await client.read(l, start, end, step, [], { tilt, cleaning_threshold: hsu.cleaning_threshold, "depo_veloc_pm2.5": hsu.depo_veloc_pm2_5, depo_veloc_pm10: hsu.depo_veloc_pm10, ...wash }, "soiling/hsu");
    const other = await client.read(l, start, end, step, [], { cleaning_threshold: kimber.cleaning_threshold, soiling_loss_rate: kimber.soiling_loss_rate, grace_period: kimber.grace_period, max_soiling: kimber.max_soiling, ...wash }, "soiling/kimber");
    return { hsu: new Map(own.map((r) => [r.start, r.hsu_loss_fraction])), kimber: new Map(other.map((r) => [r.start, r.kimber_loss_fraction])),
      notes: [`platform_hsu and platform_kimber are Solcast's own values. Solcast's HSU takes one fixed tilt: ${tilt} degrees was sent. Solcast works out the soiling before the start itself, over a longer time than warm_up_days, so its losses can start higher in dry places.`] };
  },
  async readTracker(l, start, end, step, tracker) {
    if (tracker.axis_azimuth % 180 || tracker.axis_tilt) return { periods: [], notes: ["Solcast's own tracker value was not read: it is only compared for a level axis that runs north to south."] };
    const rows = await client.read(l, start, end, step, ["gti"], TRACKED);
    return { periods: rows.filter((r) => typeof r.gti === "number").map((r) => ({ start: r.start, end: r.end, poa: r.gti })), notes: ["platform_poa is Solcast's own tracker irradiance (GTI). Solcast's documentation has no input for row spacing or maximum angle, so it does not follow the ones given here."] };
  },
});
