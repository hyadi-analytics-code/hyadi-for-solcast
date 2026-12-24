import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { cosine, erf, hsu, kimber } from "../server/core/soiling.mjs";

const ref = JSON.parse(readFileSync(new URL("./soiling-reference.json", import.meta.url), "utf8")), HOUR = 3_600_000;
const rows = (tilt) => ref.rain.map((rain, i) => ({ start: ref.start + i * HOUR, end: ref.start + (i + 1) * HOUR, rain, pm2_5: ref.pm2_5[i], pm10: ref.pm10[i], flat: cosine(tilt ?? ref.tilt[i]) }));
const worst = (a, b) => Math.max(...a.map((v, i) => Math.abs(v.loss - b[i])));

test("the error function", () => { for (const [x, y] of [[0, 0], [0.1, 0.1124629160], [0.5, 0.5204998778], [1, 0.8427007929], [2.5, 0.9995930480]]) assert.ok(Math.abs(erf(x) - y) < 1e-9); });

ref.hsu.forEach(({ tilt, loss, ...options }, i) => test(`HSU agrees with pvlib: case ${i + 1}`, () => {
  assert.ok(Math.max(...loss) > 0.02);
  assert.ok(worst(hsu(rows(tilt), options), loss) < 1e-8);
}));

ref.kimber.forEach(({ wash, loss, ...options }, i) => test(`Kimber agrees with pvlib: case ${i + 1}`, () => {
  assert.ok(Math.max(...loss) > 0.02);
  // pvlib cleans at a time stamp, which here is the end of an hour, so the wash is placed inside the hour that ends then
  assert.ok(worst(kimber(rows(0), { ...options, washes: wash ? [Date.UTC(2025, 3, 1) - 1] : [] }), loss) < 1e-8);
}));
