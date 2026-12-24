// A local stand-in for the Solcast API that checks requests the way the documentation describes.
// Known answers: from 06:00 to 18:00 UTC, GHI is 1000, DNI 800 and DHI 200, so every whole day has 12, 9.6 and 2.4 kWh/m2.
import { createServer } from "node:http";

export const log = [], state = { busy: 0, status: 0, drop: undefined, now: Date.now, rain: undefined };
const DAY = 86_400_000, NAMES = "air_temp,albedo,azimuth,clearsky_dhi,clearsky_dni,clearsky_ghi,clearsky_gti,cloud_opacity,dewpoint_temp,dhi,dni,ghi,gti,precipitable_water,precipitation_rate,relative_humidity,surface_pressure,snow_soiling_rooftop,snow_soiling_ground,wind_direction_100m,wind_direction_10m,wind_speed_100m,wind_speed_10m,zenith,snow_depth,snow_water_equivalent,snowfall_rate,wind_gust,cape,weather_type,min_air_temp,max_air_temp,pm10,pm2.5".split(",");
const known = (t) => { const h = (t % DAY) / 3_600_000, day = h >= 6 && h < 18 ? 1 : 0; return { ghi: 1000 * day, dni: 800 * day, dhi: 200 * day, gti: 900 * day, clearsky_ghi: 1000 * day, air_temp: day ? 25.5 : 15.5, wind_speed_10m: 3, albedo: 0.2, relative_humidity: 50, precipitation_rate: state.rain ? state.rain(t) : 0.1, "pm2.5": 20, pm10: 60, cloud_opacity: 0 }; };

export const api = createServer((req, res) => {
  const url = new URL(req.url, "http://x"), q = Object.fromEntries(url.searchParams);
  log.push({ method: req.method, path: url.pathname, query: q });
  const say = (code, body, headers = {}) => { res.writeHead(code, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(body)); };
  const bad = (message, code = 400) => say(code, { response_status: { error_code: "Bad", message } });
  if (req.headers.authorization !== "Bearer key") return bad("no key", 401);
  if (state.busy > 0) { state.busy--; return bad(state.busyText ?? "slow down", 429); }
  if (state.status) return bad("The plan does not allow this.", state.status);
  const kind = /^\/data\/(historic|live)\/(?:radiation_and_weather|soiling\/(hsu|kimber))$/.exec(url.pathname)?.[1], model = /soiling\/(hsu|kimber)$/.exec(url.pathname)?.[1];
  if (!kind) return bad("not found", 404);
  if (!q.format?.startsWith("json")) return bad("only json here");
  const minutes = Number(/^PT(5|10|15|20|30|60)M$/.exec(q.period)?.[1]), names = model ? ["ghi"] : q.output_parameters?.split(",") ?? [], now = state.now();
  if (!minutes || !(Math.abs(q.latitude) <= 90) || !(Math.abs(q.longitude) <= 180) || !names.length || names.some((n) => !NAMES.includes(n))) return bad("bad parameter");
  const step = minutes * 60_000;
  let from, to;
  if (kind === "historic") {
    from = Date.parse(q.start); to = Date.parse(q.end);
    if (!(to > from) || to - from > 31 * DAY || (model && to - from >= 31 * DAY)) return bad("'end' - 'start' must be less than 31 days (non-inclusive)");
    if (from < Date.UTC(2007, 0, 1) || to > now - 7 * DAY) return bad("outside the historic period");
  } else {
    if (!(q.hours >= 1 && q.hours <= 168)) return bad("bad hours");
    to = Math.floor(now / step) * step; from = to - q.hours * 3_600_000;
  }
  const rows = [];
  for (let t = from; t < to; t += step) {
    if (state.drop?.(t)) continue;
    const all = known(t);
    rows.push({ ...(model ? { [`${model}_loss_fraction`]: model === "hsu" ? 0.01 : 0.02 } : {}), ...Object.fromEntries((model ? [] : names).map((n) => [n, all[n] ?? null])), period_end: new Date(t + step).toISOString().replace(/\.000Z$/, q.format.includes("version=3") ? "+00:00" : ".0000000Z"), period: `PT${minutes}M` });
  }
  if (kind === "live") rows.reverse(); // the newest comes first
  say(200, { estimated_actuals: rows });
});
export const start = () => new Promise((resolve) => api.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${api.address().port}`)));
