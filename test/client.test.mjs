import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { SolcastClient } from "../server/client.mjs";
import { api, log, start, state } from "./mock.mjs";

const base = await start(), place = { latitude: 37.4, longitude: -6 }, DAY = 86_400_000, day = (s) => Date.parse(`${s}T00:00:00Z`);
const make = (extra) => new SolcastClient({ apiKey: "key", baseUrl: base, backoffMs: 1, ...extra });
after(() => api.close());
beforeEach(() => { log.length = 0; Object.assign(state, { busy: 0, status: 0, drop: undefined, now: Date.now }); });

test("a long period is split into requests of at most 31 days, in order and without repeats", async () => {
  const c = make(), args = [place, day("2025-01-01"), day("2026-01-01"), 60, ["ghi"]];
  assert.equal(c.estimate(...args), 12);
  assert.equal(log.length, 0);
  const rows = await c.read(...args);
  assert.equal(log.length, 12);
  assert.equal(rows.length, 8760);
  assert.equal(rows[0].start, day("2025-01-01"));
  assert.ok(rows.every((r, i) => !i || r.start === rows[i - 1].end));
  assert.ok(log.every((l) => l.method === "GET"));
});

test("values are stamped with the start of their period", async () => {
  const rows = await make().read(place, day("2025-06-01"), day("2025-06-02"), 60, ["ghi"]);
  assert.deepEqual(rows.filter((r) => r.ghi).map((r) => new Date(r.start).getUTCHours()), [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
});

test("what was read is not requested again, and only the missing part of a longer period is", async () => {
  const c = make(), read = (a, b, names = ["ghi", "dni"]) => c.read(place, day(a), day(b), 15, names);
  await read("2025-03-01", "2025-04-01");
  await read("2025-03-05", "2025-03-06", ["ghi"]);
  assert.equal(log.length, 1);
  assert.equal((await read("2025-02-20", "2025-04-10")).length, 49 * 96);
  assert.deepEqual(log.slice(1).map((l) => l.query.start.slice(0, 10)), ["2025-02-20", "2025-04-01"]);
  await read("2025-03-01", "2025-03-02", ["air_temp"]);
  assert.equal(log.length, 4);
});

test("the last 7 days come from the live data, without a gap or an overlap", async () => {
  const now = Date.UTC(2026, 5, 20, 10, 7), c = make({ now: () => now });
  state.now = () => now;
  const rows = await c.read(place, day("2026-06-01"), day("2026-07-01"), 15, ["ghi"]);
  assert.deepEqual(log.map((l) => l.path.split("/")[2]), ["historic", "live"]);
  assert.ok(rows.every((r, i) => !i || r.start === rows[i - 1].end));
  assert.equal(rows.at(-1).end, Date.UTC(2026, 5, 20, 10));
  await assert.rejects(c.read(place, day("2026-07-01"), day("2026-07-02"), 15, ["ghi"]), /not happened yet/);
});

test("it waits when Solcast is busy, and explains refusals", async () => {
  state.busy = 2;
  assert.equal((await make().read(place, day("2025-01-01"), day("2025-01-02"), 60, ["ghi"])).length, 24);
  state.status = 402;
  await assert.rejects(make().read(place, day("2025-01-01"), day("2025-01-02"), 60, ["ghi"]), /request limit of your Solcast plan/);
  assert.equal(log.length, 4); // a refusal is not repeated
  state.status = 0;
  const waited = Date.now();
  Object.assign(state, { status: 0, busy: 1, busyText: "You have exceeded your rate limit, it will be reset in 1 seconds" });
  await make().read(place, day("2025-01-01"), day("2025-01-02"), 60, ["ghi"]);
  assert.ok(Date.now() - waited > 1900); // it waits as long as Solcast says
  state.busyText = undefined;
  await assert.rejects(make({ apiKey: undefined }).read(place, day("2025-01-01"), day("2025-01-02"), 60, ["ghi"]), /not set/);
  await assert.rejects(make().read(place, day("2006-01-01"), day("2006-01-02"), 60, ["ghi"]), /2007/);
  for (const apiKey of ["secret\nkey", "secret key", "secret\u200b"]) await assert.rejects(make({ apiKey }).read(place, day("2025-01-01"), day("2025-01-02"), 60, ["ghi"]), (e) => /does not belong/.test(e.message) && !e.message.includes("secret"));
  assert.throws(() => make({ baseUrl: "http://example.com" }), /https/);
});
