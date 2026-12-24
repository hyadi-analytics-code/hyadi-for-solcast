// The tracker maths against pvlib 0.16.2. tracker-reference.py made the reference answers.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { splitBeam, sunSteps, transpose } from "../server/core/solar.mjs";

for (const c of JSON.parse(await readFile(new URL("tracker-reference.json", import.meta.url), "utf8")))
  test(`tracker irradiation agrees with pvlib: ${c.name}`, () => {
    const tracker = { axis_azimuth: c.axis_azimuth, axis_tilt: c.axis_tilt, max_angle: c.max_angle, backtrack: c.backtrack, gcr: c.gcr };
    for (const model of ["perez", "haydavies"]) {
      let ours = 0, theirs = 0;
      c.start.forEach((t, i) => {
        const steps = sunSteps(t, t + c.step * 60_000, c.lat, c.lon);
        ours += transpose(splitBeam({ ghi: c.ghi[i], dni: c.dni[i], dhi: c.dhi[i] }, steps), steps, tracker, { model, albedo: 0.2 }).poa;
        theirs += c[model][i] ?? 0;
      });
      assert.ok(Math.abs(ours / theirs - 1) < 0.002, `${model}: ${ours / theirs}`);
    }
  });
