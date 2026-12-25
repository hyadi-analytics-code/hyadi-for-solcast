// The R and Python clients against the simulated API. Needs R with httr2, and Python with pandas and pvlib (set PYTHON to choose which).
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
import { promisify } from "node:util";
import { api, log, start, state } from "./mock.mjs";
const run = promisify(execFile), scripts = path.resolve(import.meta.dirname, "../skills/solcast-code/scripts");
const env = { ...process.env, NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1", SOLCAST_API_BASE_URL: await start(), SOLCAST_API_KEY: "key", PYTHONDONTWRITEBYTECODE: "1" };
after(() => api.close());
beforeEach(() => { log.length = 0; state.busy = 0; state.status = 0; state.drop = undefined; });
const parse = (text) => { const [head, ...rows] = text.trim().split("\n").map((l) => [...l.matchAll(/("[^"]*"|[^,]*)(?:,|$)/g)].slice(0, -1).map((m) => m[1].replaceAll('"', ""))); return rows.map((r) => Object.fromEntries(r.map((v, i) => [head[i], v !== "" && !Number.isNaN(Number(v)) ? Number(v) : v]))); };

const LANGUAGES = {
  R: (call) => ["Rscript", ["-e", `source("weather.R"); source("solcast.R"); d <- ${call.replaceAll("True", "TRUE").replaceAll("dict(", "list(")}; write.csv(d, stdout(), row.names = FALSE, na = "")`]],
  Python: (call) => [process.env.PYTHON ?? "python3", ["-c", `import sys; from solcast_client import *; d = ${call}; d.to_csv(sys.stdout, index=False)`]],
};
for (const [language, command] of Object.entries(LANGUAGES)) {
  const ask = async (call) => { const [c, a] = command(call); return parse((await run(c, a, { env, cwd: scripts, maxBuffer: 1e8 })).stdout); };
  test(`${language}: hourly values, stamped at the start, over several requests`, { timeout: 120_000 }, async () => {
    state.busy = 1; // it must retry
    const rows = await ask('get_timeseries(0, 0, "2025-01-01", "2025-03-01", site_name="A")');
    assert.equal(rows.length, 59 * 24);
    assert.equal(log.length, 3);
    assert.deepEqual([rows[5].ghi_w_m2, rows[6].ghi_w_m2, rows[17].ghi_w_m2, rows[18].ghi_w_m2], [0, 1000, 1000, 0]);
    assert.ok(log.every((l) => l.method === "GET"));
  });
  test(`${language}: 5, 10, 15 and 30-minute steps add up to the same day`, { timeout: 120_000 }, async () => {
    for (const minutes of [5, 10, 15, 30]) {
      const rows = await ask(`get_timeseries(0, 0, "2025-06-01", "2025-06-02", "${minutes}minute")`);
      assert.equal(rows.length, 1440 / minutes);
      assert.ok(Math.abs(rows.reduce((s, r) => s + r.ghi_w_m2, 0) * minutes / 60_000 - 12) < 1e-6, `${minutes} minutes`);
    }
  });
  test(`${language}: monthly summary on the site's own dates, with gaps shown and not filled`, { timeout: 120_000 }, async () => {
    state.drop = (t) => t >= Date.UTC(2025, 1, 10) && t < Date.UTC(2025, 1, 17); // a week of February
    const rows = await ask('get_monthly_summary(0, 0, "2025-01-01", "2025-04-01", time_zone="Europe/Madrid")');
    assert.deepEqual(rows.map((r) => r.period_start), ["2025-01-01", "2025-02-01", "2025-03-01"]);
    assert.deepEqual(rows.map((r) => r.complete_percent), [100, 75, 100]);
    assert.deepEqual(rows.map((r) => Math.round(r.ghi_kwh_m2 * 1e6) / 1e6), [372, 252, 372]);
    assert.equal(rows[0].wind_speed_m_s, 3);
  });
  test(`${language}: recent days, and a tracker`, { timeout: 120_000 }, async () => {
    const day = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    const recent = await ask(`get_timeseries(0, 0, "${day(10)}", "${day(1)}", "15minute")`);
    assert.equal(recent.length, 9 * 96);
    assert.deepEqual(log.map((l) => l.path.split("/")[2]), ["historic", "live"]);
    const [month] = await ask('get_monthly_summary(0, 0, "2025-06-01", "2025-07-01", tracker=dict(gcr=0.4, max_angle=60))');
    assert.ok(month.poa_kwh_m2 > 290 && month.poa_kwh_m2 < 360, String(month.poa_kwh_m2)); // at most all DNI plus all DHI, 360
    LANGUAGES[language].poa = month.poa_kwh_m2;
  });
}
test("the clients use the same monthly column names as the server", { timeout: 120_000 }, async () => {
  const { SolcastClient } = await import("../server/client.mjs"), { adapter } = await import("../server/adapter.mjs"), { createTools } = await import("../server/core/weather.mjs");
  const tool = createTools(adapter(new SolcastClient({ apiKey: "key", baseUrl: env.SOLCAST_API_BASE_URL })), "").find((t) => t.name === "transpose_tracker");
  const got = await tool.run({ locations: [{ latitude: 0, longitude: 0 }], start: "2025-06-01", end: "2025-07-01", resolution: "monthly", max_requests: 40, axis_azimuth: 180, axis_tilt: 0, max_angle: 60, backtrack: true, gcr: 0.4, cross_axis_tilt: 0, albedo: 0.2, sky_model: "perez" });
  const ours = Object.fromEntries(got.columns.map((c, i) => [c, got.rows[0][i]]));
  for (const [language, command] of Object.entries(LANGUAGES)) {
    const all = language === "R" ? 'variables=c("ghi", "dni", "dhi", "air_temp", "wind_speed_10m", "precipitation_rate")' : 'variables=("ghi", "dni", "dhi", "air_temp", "wind_speed_10m", "precipitation_rate")';
    const [c, a] = command(`get_monthly_summary(0, 0, "2025-06-01", "2025-07-01", tracker=dict(gcr=0.4, max_angle=60, parts=True), ${all})`), [theirs] = parse((await run(c, a, { env, cwd: scripts })).stdout);
    for (const [k, v] of Object.entries(theirs)) if (!["site_id", "site_name"].includes(k)) {
      assert.ok(k in ours, `${language}: ${k} is not a column of the server`);
      if (typeof v === "number") assert.ok(Math.abs(v - ours[k]) <= (k.includes("sky") ? 0.01 : 0.003) * Math.abs(ours[k]) + 0.01, `${language} ${k}: ${v} and ${ours[k]}`); else assert.equal(v, ours[k]);
    }
  }
});
test("R and Python give the same tracker irradiation", () => assert.ok(Math.abs(LANGUAGES.R.poa / LANGUAGES.Python.poa - 1) < 0.0005));
