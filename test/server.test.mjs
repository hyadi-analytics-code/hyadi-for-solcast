import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { api, log, start, state } from "./mock.mjs";

const dir = await mkdtemp(path.join(tmpdir(), "solcast-")), mcp = new Client({ name: "t", version: "1" });
await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [path.resolve(import.meta.dirname, "../server/index.mjs")], env: { PATH: process.env.PATH, NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1", SOLCAST_API_BASE_URL: await start(), SOLCAST_API_KEY: "key", SOLCAST_OUTPUT_DIR: dir } }));
after(async () => { await mcp.close(); api.close(); });
beforeEach(() => { log.length = 0; state.drop = undefined; state.status = 0; state.rain = undefined; });
const call = async (name, args) => { const r = await mcp.callTool({ name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return JSON.parse(r.content[0].text); };
const rowsOf = ({ columns, rows }) => rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]])));
let place = 0;
const at = (extra) => [{ name: "A", latitude: 1 + ++place / 100, longitude: 0, time_zone: "UTC", ...extra }]; // a new place each time, so nothing is reused

test("the shared actions and the soiling models are there, and only save_dataset writes", async () => {
  const { tools } = await mcp.listTools();
  assert.deepEqual(tools.map((t) => t.name), ["get_grid_point", "get_timeseries", "get_monthly_summary", "transpose_tracker", "get_soiling_losses", "save_dataset"]);
  assert.deepEqual(tools.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name), ["save_dataset"]);
});

test("time series: hourly in UTC, and daily totals", async () => {
  const locations = at(), hourly = rowsOf(await call("get_timeseries", { locations, start: "2025-06-01", end: "2025-06-02", resolution: "hourly" }));
  assert.equal(hourly.length, 24);
  assert.deepEqual([hourly[5].ghi_w_m2, hourly[6].ghi_w_m2, hourly[6].period_start, hourly[12].air_temp_c], [0, 1000, "2025-06-01T06:00:00Z", 25.5]);
  const [day] = rowsOf(await call("get_timeseries", { locations, start: "2025-06-01", end: "2025-06-02" }));
  assert.deepEqual([day.ghi_kwh_m2, day.dhi_kwh_m2, day.precipitation_mm, day.complete_percent], [12, 2.4, 2.4, 100]);
  assert.equal(log.length, 1); // the second answer came from what was already read
});

test("monthly summary over two years, with an incomplete month left out of the average", async () => {
  state.drop = (t) => t >= Date.UTC(2024, 1, 10) && t < Date.UTC(2024, 1, 17);
  const r = await call("get_monthly_summary", { locations: at(), start: "2023-01-01", end: "2025-01-01" }), months = rowsOf(r.months), typical = rowsOf(r.calendar_months);
  assert.equal(months.length, 24);
  assert.equal(months[0].ghi_kwh_m2, 372);
  assert.equal(months[13].ghi_kwh_m2, 22 * 12);
  assert.ok(months[13].complete_percent < 80);
  assert.deepEqual([typical[1].years, typical[1].ghi_kwh_m2_mean, typical[0].years], [1, 336, 2]);
  assert.ok(r.notes.some((n) => /missing/.test(n)));
});

test("tracker: energy, limits and Solcast's own value", async () => {
  const r = await call("transpose_tracker", { locations: at(), start: "2025-06-01", end: "2025-07-01", gcr: 0.4, max_angle: 55, compare_with_platform: true }), [m] = rowsOf(r);
  assert.ok(m.poa_kwh_m2 > 290 && m.poa_kwh_m2 < 360, m.poa_kwh_m2);
  assert.equal(m.platform_poa_kwh_m2, 324);
  assert.ok(Math.abs(m.poa_beam_kwh_m2 + m.poa_sky_kwh_m2 + m.poa_ground_kwh_m2 - m.poa_kwh_m2) < 0.01);
  assert.equal(log.length, 2);
  assert.ok(log.every((l) => l.query.period === "PT15M"));
  const quarter = rowsOf(await call("transpose_tracker", { locations: at(), start: "2025-06-01", end: "2025-06-02", max_angle: 55, resolution: "15minute" })), angles = quarter.map((q) => q.tracker_angle_deg).filter((v) => v !== null);
  assert.ok(Math.max(...angles) <= 55 && Math.min(...angles) >= -55);
  assert.ok(angles.at(10) < 0 && angles.at(-10) > 0); // east in the morning, west in the afternoon
});

test("it stops before a job that costs many requests, and explains refusals", async () => {
  await assert.rejects(call("get_monthly_summary", { locations: at(), start: "2010-01-01", end: "2025-01-01" }), /about 177 requests/);
  assert.equal(log.length, 0);
  state.status = 402;
  await assert.rejects(call("get_timeseries", { locations: at(), start: "2025-01-01", end: "2025-01-02" }), /request limit of your Solcast plan/);
});

test("soiling: warm-up, weighting, a wash and Solcast's own values", async () => {
  const wet = Date.UTC(2025, 4, 10); // the only rain: 10 mm on 10 May, so Kimber's ground is damp until 24 May
  state.rain = (t) => (t === wet ? 10 : 0);
  const locations = at(), ask = { locations, start: "2025-06-01", end: "2025-07-01" };
  const r = await call("get_soiling_losses", { ...ask, compare_with_platform: true }), days = rowsOf(r);
  assert.equal(days.length, 30);
  assert.ok(days.every((d, i) => !i || (d.hsu_loss_percent > days[i - 1].hsu_loss_percent && d.kimber_loss_percent > days[i - 1].kimber_loss_percent)));
  assert.ok(Math.abs(days[10].kimber_loss_percent - days[9].kimber_loss_percent - 0.15) < 0.002);
  assert.ok(days[0].kimber_loss_percent > 1.1 && days[0].kimber_loss_percent < 1.35, days[0].kimber_loss_percent); // about 8.3 dry days
  assert.deepEqual([days[0].platform_hsu_loss_percent, days[0].platform_kimber_loss_percent, days[0].pm10_ug_m3], [1, 2, 60]);
  assert.ok(log.some((l) => l.path.endsWith("soiling/hsu") && Number(l.query.tilt) > 0 && l.query.cleaning_threshold === "1"));
  const washed = rowsOf(await call("get_soiling_losses", { ...ask, tilt: 25, wash_dates: ["2025-06-10"] }));
  assert.ok(washed[9].hsu_loss_percent < 0.1 && washed[8].hsu_loss_percent > 0.5 && washed[9].ghi_kwh_m2 === 12);
  state.rain = () => 0;
  const dry = await call("get_soiling_losses", { ...ask, locations: at(), resolution: "monthly" });
  assert.equal(dry.rows.length, 1);
  assert.ok(dry.notes.some((n) => /nothing cleaned/.test(n)));
  await assert.rejects(call("get_soiling_losses", { ...ask, locations: at(), warm_up_days: 700, max_requests: 5 }), /shorter warm-up/);
});

test("days that begin on the half hour, and soiling next to Solcast's over 31 days", async () => {
  for (const resolution of ["daily", "monthly"]) {
    const days = rowsOf(await call("get_timeseries", { locations: at({ time_zone: "Asia/Kolkata" }), start: "2025-07-01", end: "2025-08-01", resolution }));
    assert.deepEqual([days.length, days[0].period_start, days[0].ghi_kwh_m2, days.every((d) => d.complete_percent === 100)], resolution === "daily" ? [31, "2025-07-01", 12, true] : [1, "2025-07-01", 372, true]);
  }
  const hours = rowsOf(await call("get_timeseries", { locations: at({ time_zone: "Asia/Kolkata" }), start: "2025-07-01", end: "2025-07-02", resolution: "hourly" }));
  assert.ok(hours.length === 23 && hours.every((h) => h.ghi_w_m2 !== null));
  const own = rowsOf(await call("get_soiling_losses", { locations: at(), start: "2025-07-01", end: "2025-09-01", resolution: "monthly", warm_up_days: 31, compare_with_platform: true }));
  assert.deepEqual(own.map((m) => m.platform_kimber_loss_percent), [2, 2]);
  await assert.rejects(call("get_soiling_losses", { locations: at(), start: "2025-07-01", end: "2025-07-03", wash_dates: ["12/06/2025"] }), /not a date/);
});

test("5 and 15 minutes: the same energy and soiling as by the hour", async () => {
  const wet = Date.UTC(2025, 4, 10, 3); // 10 mm in one hour
  state.rain = (t) => (t >= wet && t < wet + 3_600_000 ? 10 : 0);
  const locations = at(), day = { locations, start: "2025-06-01", end: "2025-06-02" }, sum = (rows, c) => rows.reduce((s, r) => s + r[c], 0), got = {};
  for (const [resolution, n] of [["5minute", 288], ["15minute", 96], ["30minute", 48], ["hourly", 24]]) {
    const plain = rowsOf(await call("get_timeseries", { ...day, resolution })), poa = rowsOf(await call("transpose_tracker", { ...day, resolution, compare_with_platform: true })), dirt = rowsOf(await call("get_soiling_losses", { ...day, resolution, warm_up_days: 31, compare_with_platform: true }));
    for (const rows of [plain, poa, dirt]) assert.deepEqual([rows.length, Date.parse(rows[1].period_start) - Date.parse(rows[0].period_start)], [n, 86_400_000 / n]);
    got[resolution] = { ghi: sum(plain, "ghi_w_m2") / n * 0.024, poa: sum(poa, "poa_w_m2") / n * 0.024, own: sum(poa, "platform_poa_w_m2") / n * 0.024, rain: sum(plain, "precipitation_mm"), light: sum(dirt, "poa_kwh_m2"), hsu: dirt.at(-1).hsu_loss_percent, kimber: dirt.at(-1).kimber_loss_percent };
    assert.ok(Math.abs(got[resolution].light - got[resolution].poa) < 0.03);
  }
  for (const r of ["5minute", "15minute", "30minute"]) for (const [k, v] of Object.entries(got[r])) assert.ok(Math.abs(v - got.hourly[k]) <= 0.012 * got.hourly[k] + 0.001, `${r} ${k}: ${v} and ${got.hourly[k]}`);
  await assert.rejects(call("get_timeseries", { ...day, end: "2025-06-08", resolution: "5minute" }), /2016 rows.*save_dataset/);
});

test("saved files", async () => {
  const locations = at(), r = await call("save_dataset", { locations, start: "2025-01-01", end: "2025-03-01", format: "csv", include_tracker: true });
  const monthly = await readFile(path.join(r.saved, "monthly.csv"), "utf8");
  assert.match(monthly, /poa_kwh_m2/);
  assert.equal(r.tables.timeseries, 59 * 24);
  assert.ok(!monthly.startsWith("\ufeff") && !monthly.includes("cloud_cover"));
  const accents = await call("save_dataset", { locations: at({ name: "Peñaflor", time_zone: "Asia/Kolkata" }), start: "2025-01-01", end: "2025-01-03", format: "csv" });
  assert.equal(accents.tables.daily, 2);
  assert.ok((await readFile(path.join(accents.saved, "daily.csv"), "utf8")).startsWith("\ufeff"));
  const x = await call("save_dataset", { locations, start: "2025-01-01", end: "2025-03-01" });
  assert.ok((await stat(x.saved)).size > 10_000);
  const s = await call("save_dataset", { locations, start: "2025-01-01", end: "2025-03-01", format: "csv", include_soiling: true });
  assert.deepEqual([s.tables.soiling_daily, s.tables.soiling_monthly], [59, 2]);
  assert.match(await readFile(path.join(s.saved, "soiling_monthly.csv"), "utf8"), /kimber_loss_percent/);
  assert.match(await readFile(path.join(s.saved, "about.csv"), "utf8"), /kimber_soiling_loss_rate,0.0015/);
  assert.ok(log.every((l) => l.method === "GET"));
});
