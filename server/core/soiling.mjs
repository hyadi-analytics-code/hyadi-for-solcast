// Soiling losses from rain and airborne particles: the HSU model (Coello and Boyle, 2019) and the Kimber model (Kimber et al., 2006).
// Same steps as pvlib.soiling, against which they are checked in test/soiling.test.mjs. Losses are fractions of the light: 0 is clean.
const HOUR = 3_600_000, DAY = 24 * HOUR;
const RAD = Math.PI / 180;

export function erf(x) {
  if (x < 0) return -erf(-x);
  if (x > 5) return 1;
  let term = x, sum = x;
  for (let n = 1; Math.abs(term) > 1e-17 * Math.abs(sum) && n < 200; n++) { term *= (-x * x) / n; sum += term / (2 * n + 1); }
  return (2 / Math.sqrt(Math.PI)) * sum;
}

// Rain in the hours up to and including each row. Rows have start and end in ms, in order, and rain in mm.
export function rainOver(rows, hours) {
  let from = 0, sum = 0;
  return rows.map((r) => {
    sum += r.rain ?? 0;
    while (rows[from].end <= r.end - hours * HOUR) sum -= rows[from++].rain ?? 0;
    return Math.max(0, Number(sum.toFixed(9))); // no rounding noise from adding and taking away
  });
}

// The first row that ends after each wash is clean at its end.
const washedRows = (rows, washes) => new Set(washes.map((t) => rows.findIndex((r) => r.start <= t && t < r.end)).filter((i) => i >= 0));

// Rows also have pm2_5 and pm10 in ug/m3, and flat: the cosine of the module tilt.
export function hsu(rows, { cleaning_threshold = 1, rain_hours = 24, depo_veloc_pm2_5 = 0.0009, depo_veloc_pm10 = 0.004, washes = [] } = {}) {
  const rain = rainOver(rows, rain_hours), washed = washedRows(rows, washes);
  let mass = 0; // g/m2
  return rows.map((r, i) => {
    if (Number.isFinite(r.pm2_5) && Number.isFinite(r.pm10)) mass += (r.pm2_5 * depo_veloc_pm2_5 + Math.max(r.pm10 - r.pm2_5, 0) * depo_veloc_pm10) * 1e-6 * ((r.end - r.start) / 1000) * (r.flat ?? 1);
    const clean = rain[i] >= cleaning_threshold || washed.has(i);
    if (clean) mass = 0;
    return { loss: 0.3437 * erf(0.17 * mass ** 0.8473), clean };
  });
}

export function kimber(rows, { cleaning_threshold = 6, rain_hours = 24, soiling_loss_rate = 0.0015, grace_period = 14, max_soiling = 0.3, washes = [] } = {}) {
  const rain = rainOver(rows, rain_hours), washed = washedRows(rows, washes);
  let soiled = 0, event = -Infinity;
  return rows.map((r, i) => {
    if (i) soiled += (soiling_loss_rate * (r.end - r.start)) / DAY;
    if (rain[i] > cleaning_threshold) event = r.end;
    const clean = rain[i] > cleaning_threshold || r.end - event < grace_period * DAY || washed.has(i); // the ground stays damp for a while after rain
    if (clean) soiled = 0;
    return { loss: Math.min(soiled, max_soiling), clean };
  });
}

export const cosine = (degrees) => Math.cos(degrees * RAD);
