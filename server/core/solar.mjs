// Solar maths shared by the Hyadi weather plugins: sun position, single-axis tracking and transposition.
// Angles are in degrees and irradiance in W/m2. Azimuth is clockwise from north. Checked against pvlib in test/solar.test.mjs.
const RAD = Math.PI / 180;
const sin = (d) => Math.sin(d * RAD), cos = (d) => Math.cos(d * RAD), tan = (d) => Math.tan(d * RAD);
const asin = (v) => Math.asin(Math.max(-1, Math.min(1, v))) / RAD, acos = (v) => Math.acos(Math.max(-1, Math.min(1, v))) / RAD, atan2 = (y, x) => Math.atan2(y, x) / RAD;
const turn = (d) => ((d % 360) + 360) % 360;

// Sun position from Meeus' low-precision formulas, good to about 0.01 degrees between 1950 and 2050.
export function sunPosition(ms, latitude, longitude, pressurePa = 101_325, tempC = 12) {
  const days = ms / 86_400_000 + 2_440_587.5 - 2_451_545, T = (days + 69 / 86_400) / 36_525;
  const L = 280.46646 + T * (36_000.76983 + T * 0.0003032), M = 357.52911 + T * (35_999.05029 - T * 0.0001537);
  const e = 0.016708634 - T * (0.000042037 + T * 0.0000001267);
  const C = sin(M) * (1.914602 - T * (0.004817 + T * 0.000014)) + sin(2 * M) * (0.019993 - T * 0.000101) + sin(3 * M) * 0.000289;
  const node = 125.04 - 1934.136 * T, lambda = L + C - 0.00569 - 0.00478 * sin(node);
  const tilt = 23.43929111 - T * (0.0130041667 + T * (1.64e-7 - T * 5.036e-7)) + 0.00256 * cos(node);
  const distance = (1.000001018 * (1 - e * e)) / (1 + e * cos(M + C));
  const declination = asin(sin(tilt) * sin(lambda)), ascension = atan2(cos(tilt) * sin(lambda), cos(lambda));
  const sidereal = 280.46061837 + 360.98564736629 * days - 0.00478 * sin(node) * cos(tilt);
  const H = sidereal + longitude - ascension;
  const geometric = asin(sin(latitude) * sin(declination) + cos(latitude) * cos(declination) * cos(H));
  const elevation = geometric - 0.00244 * cos(geometric); // parallax
  const azimuth = turn(180 + atan2(sin(H), cos(H) * sin(latitude) - tan(declination) * cos(latitude)));
  const refraction = elevation > -0.8333 ? (pressurePa / 101_000) * (283 / (273 + tempC)) * (1.02 / (60 * tan(elevation + 10.3 / (elevation + 5.11)))) : 0;
  return { zenith: 90 - elevation, apparentZenith: 90 - elevation - refraction, azimuth, extraterrestrial: 1361 / distance ** 2 };
}

// Kasten and Young (1989)
export const relativeAirmass = (zenith) => (zenith >= 90 ? NaN : 1 / (cos(zenith) + 0.50572 * (96.07995 - zenith) ** -1.6364));

// Rotation of a single-axis tracker, after Anderson and Mikofski (NREL/TP-5K00-76626). Positive angles turn towards the
// right-hand side of the axis: for an axis azimuth of 180, that is west. Returns nothing when the sun is down.
export function trackerPosition(sun, { axis_azimuth = 180, axis_tilt = 0, max_angle = 60, backtrack = true, gcr = 0.4, cross_axis_tilt = 0 } = {}) {
  const { apparentZenith: zenith, azimuth } = sun;
  if (zenith >= 90) return undefined;
  const x = sin(zenith) * sin(azimuth), y = sin(zenith) * cos(azimuth), z = cos(zenith);
  const xp = x * cos(axis_azimuth) - y * sin(axis_azimuth);
  const zp = x * sin(axis_tilt) * sin(axis_azimuth) + y * sin(axis_tilt) * cos(axis_azimuth) + z * cos(axis_tilt);
  const ideal = atan2(xp, zp);
  let angle = ideal;
  if (backtrack) {
    const spacing = Math.abs(cos(ideal - cross_axis_tilt)) / (gcr * cos(cross_axis_tilt));
    if (spacing < 1) angle = ideal - Math.sign(ideal) * acos(spacing);
  }
  angle = Math.max(-max_angle, Math.min(max_angle, angle));
  const tilt = acos(cos(angle) * cos(axis_tilt));
  const surfaceAzimuth = turn(axis_azimuth + atan2(sin(angle), cos(angle) * sin(axis_tilt)));
  const incidence = acos(cos(tilt) * cos(zenith) + sin(tilt) * sin(zenith) * cos(azimuth - surfaceAzimuth));
  return { angle, tilt, azimuth: surfaceAzimuth, incidence, backtracking: Math.abs(ideal) <= 180 && Math.abs(angle) < Math.min(Math.abs(ideal), max_angle) - 1e-9 };
}

// Perez et al. (1990), all sites composite
const PEREZ_BINS = [1.065, 1.23, 1.5, 1.95, 2.8, 4.5, 6.2];
const PEREZ = [
  [-0.008, 0.588, -0.062, -0.06, 0.072, -0.022], [0.13, 0.683, -0.151, -0.019, 0.066, -0.029],
  [0.33, 0.487, -0.221, 0.055, -0.064, -0.026], [0.568, 0.187, -0.295, 0.109, -0.152, -0.014],
  [0.873, -0.392, -0.362, 0.226, -0.462, 0.001], [1.132, -1.237, -0.412, 0.288, -0.823, 0.056],
  [1.06, -1.6, -0.359, 0.264, -1.127, 0.131], [0.678, -0.327, -0.25, 0.156, -1.377, 0.251],
];

export function skyDiffuse(model, { dhi, dni, sun, tilt, incidence }) {
  const isotropic = (1 + cos(tilt)) / 2, facing = Math.max(0, cos(incidence)), zenith = sun.apparentZenith;
  if (dhi <= 0) return 0;
  if (model === "isotropic") return dhi * isotropic;
  if (model === "haydavies") {
    const A = dni / sun.extraterrestrial, Rb = facing / Math.max(cos(zenith), 0.01745);
    return Math.max(0, dhi * (A * Rb + (1 - A) * isotropic));
  }
  const z = zenith * RAD, kappa = 1.041 * z ** 3, clearness = ((dhi + dni) / dhi + kappa) / (1 + kappa);
  const brightness = (dhi * relativeAirmass(zenith)) / sun.extraterrestrial;
  const bin = PEREZ_BINS.findIndex((limit) => clearness < limit), f = PEREZ[bin < 0 ? 7 : bin];
  const F1 = Math.max(0, f[0] + f[1] * brightness + f[2] * z), F2 = f[3] + f[4] * brightness + f[5] * z;
  return Math.max(0, dhi * ((1 - F1) * isotropic + (F1 * facing) / Math.max(cos(zenith), cos(85)) + F2 * sin(tilt)));
}

// Erbs et al. (1982): the diffuse share of global irradiance, from the clearness index
export function erbs(kt) {
  if (kt <= 0.22) return 1 - 0.09 * kt;
  if (kt <= 0.8) return 0.9511 - 0.1604 * kt + 4.388 * kt ** 2 - 16.638 * kt ** 3 + 12.336 * kt ** 4;
  return 0.165;
}

// A generous ceiling for the beam under a clear sky. It only acts on the first and last minutes of sun.
const beamCeiling = (sun) => sun.extraterrestrial * 0.8 ** (relativeAirmass(sun.apparentZenith) ** 0.678);

// The sun through one period, in steps of about 5 minutes. Only the steps with the sun up are returned.
export function sunSteps(start, end, latitude, longitude, { pressurePa, tempC } = {}) {
  const count = Math.max(1, Math.round((end - start) / 300_000)), up = [];
  for (let i = 0; i < count; i++) {
    const sun = sunPosition(start + ((i + 0.5) * (end - start)) / count, latitude, longitude, pressurePa, tempC);
    if (sun.apparentZenith < 90) up.push(sun);
  }
  return { count, up };
}

// Splits the mean of a period into direct normal and diffuse. Give ghi with one of: bhi (beam on the horizontal), dni, dhi. With ghi alone the Erbs model is used.
export function splitBeam({ ghi, bhi, dni, dhi }, { count, up }) {
  if (!(ghi > 0) && !(dhi > 0)) return { ghi: Math.max(0, ghi ?? 0), dni: 0, dhi: 0, limited: false };
  const height = up.reduce((s, sun) => s + cos(sun.apparentZenith), 0) / count; // mean over the whole period, zero while the sun is down
  if (!up.length) return { ghi, dni: 0, dhi: ghi, limited: false };
  if (dni !== undefined && dhi !== undefined) return { ghi, dni, dhi, limited: false };
  const share = up.length / count, top = up.reduce((s, sun) => s + sun.extraterrestrial * cos(sun.apparentZenith), 0) / count;
  let beam = bhi ?? (dni !== undefined ? (dni / share) * height : dhi !== undefined ? ghi - dhi : ghi * (1 - erbs(ghi / top)));
  beam = Math.max(0, Math.min(ghi, beam));
  const most = up.reduce((s, sun) => s + beamCeiling(sun) * cos(sun.apparentZenith), 0) / count, limited = beam > most;
  if (limited) beam = most;
  // Beam strength while the sun is up, then as a mean over the whole period.
  return { ghi, dni: (beam / height) * share, dhi: ghi - beam, limited };
}

// Mean irradiance on a single-axis tracker over one period. The angles are for the middle of the sunlit part.
export function transpose(split, steps, tracker, { model = "perez", albedo = 0.2 } = {}) {
  const { count, up } = steps, { ghi, dni, dhi } = split;
  const out = { poa: 0, beam: 0, sky: 0, ground: 0, angle: undefined, incidence: undefined, zenith: undefined, azimuth: undefined, backtracking: false };
  if (!up.length) { out.sky = out.poa = Math.max(0, ghi || 0); return out; } // twilight: a flat tracker sees the whole sky
  const scale = count / up.length, now = { dni: dni * scale, dhi: dhi * scale, ghi: ghi * scale };
  for (const sun of up) {
    const row = trackerPosition(sun, tracker);
    out.beam += Math.max(0, cos(row.incidence)) * now.dni;
    out.sky += skyDiffuse(model, { ...now, sun, ...row });
    out.ground += (now.ghi * albedo * (1 - cos(row.tilt))) / 2;
  }
  for (const part of ["beam", "sky", "ground"]) out[part] /= count;
  out.poa = out.beam + out.sky + out.ground;
  const middle = up[Math.floor(up.length / 2)], row = trackerPosition(middle, tracker);
  return Object.assign(out, { angle: row.angle, incidence: row.incidence, zenith: middle.apparentZenith, azimuth: middle.azimuth, backtracking: row.backtracking });
}
