// Read-only client for the Solcast API: historic (2007 to 7 days ago) and live (the last 7 days) irradiance and weather.
const RETRY = new Set([429, 500, 502, 503, 504]);
const MINUTE = 60_000, DAY = 86_400_000;
export const FIRST = Date.UTC(2007, 0, 1);
const LONGEST = 31 * DAY; // the most that one historic request can cover
const longest = (product) => (product.startsWith("soiling/") ? 30 * DAY : LONGEST); // the soiling models refuse a full 31 days

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

// An unset option can reach us empty or as the literal "${...}" placeholder.
export const setting = (name, env = process.env) => {
  const value = (env[name] ?? "").trim();
  return value === "" || value.startsWith("${") ? undefined : value;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const iso = (t) => new Date(t).toISOString().slice(0, 19) + "Z";
// Both formats of the API: 2024-07-17T11:30:00.0000000Z and 2024-07-17T11:30:00+00:00
const time = (s) => Date.parse(s.replace(/\.\d+/, "").replace(/(T[\d:]+)$/, "$1Z"));
const MINUTES = (p) => { const m = /^PT(?:(\d+)H)?(?:(\d+)M)?$/.exec(p); return m ? Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0) : undefined; };

const HINTS = {
  401: "The API key is missing or not valid. Check it in the plugin settings.",
  402: "The request limit of your Solcast plan has been reached.",
  403: "Your Solcast plan does not include this data.",
  429: "Too many requests, or the plan's limit of different locations has been reached.",
};

export class SolcastClient {
  constructor({ apiKey, baseUrl, backoffMs = 750, now = Date.now } = {}) {
    const url = new URL(baseUrl ?? "https://api.solcast.com.au");
    if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("The Solcast address must use https.");
    Object.assign(this, { apiKey, base: url.origin, backoffMs, now, store: new Map(), requests: 0 });
  }

  // GET only: this client has no way to change anything in Solcast.
  async get(path, query) {
    if (!this.apiKey) throw new ApiError("The Solcast API key is not set. Add it in the plugin settings.");
    // Checked here because fetch would repeat such a key, in full, in its own error message
    if (!/^[\x21-\x7e]+$/.test(this.apiKey)) throw new ApiError("The Solcast API key contains a space, a line break or another character that does not belong in a key. Copy it again and enter it in the plugin settings.");
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));
    for (let attempt = 0; ; attempt++) {
      this.requests++;
      // Redirects are refused so that the key can never follow one to another host.
      const res = await fetch(url, { headers: { authorization: `Bearer ${this.apiKey}`, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(180_000) });
      if (res.ok) return res.json();
      const body = await res.text();
      if (RETRY.has(res.status) && attempt < 4) {
        const after = Number(res.headers.get("retry-after")) || Number(/reset in (\d+) seconds?/i.exec(body)?.[1]) + 1; // Solcast says in words when its rate limit ends
        await sleep(after > 0 ? Math.min(after, 60) * 1000 : this.backoffMs * 2 ** attempt * (1 + Math.random() / 4));
        continue;
      }
      let detail = "";
      try { detail = JSON.parse(body).response_status?.message ?? ""; } catch { /* not JSON */ }
      throw new ApiError([`Solcast returned HTTP ${res.status}.`, HINTS[res.status], detail].filter(Boolean).join(" ").slice(0, 500), res.status);
    }
  }

  // What was read is kept while the plugin runs, because Solcast counts every request against the plan.
  slot(place, minutes, wanted, extra) {
    const base = JSON.stringify([place.latitude, place.longitude, minutes, extra]);
    if (!this.store.has(base)) this.store.set(base, []);
    const slots = this.store.get(base);
    let slot = slots.find((s) => wanted.every((w) => s.names.includes(w)));
    if (!slot) slots.push((slot = { names: wanted, rows: new Map(), read: [] }));
    return slot;
  }

  // The requests still needed for a period, as [{ path, start, end }]
  pending(slot, start, end, minutes, most = LONGEST) {
    const step = minutes * MINUTE, now = this.now(), edge = Math.floor((now - 7 * DAY) / step) * step, gaps = [], out = [];
    let at = start;
    for (const [a, b] of [...slot.read].sort((x, y) => x[0] - y[0])) { if (b <= at) continue; if (a >= end) break; if (a > at) gaps.push([at, a]); at = Math.max(at, b); }
    if (at < end) gaps.push([at, end]);
    let live = false;
    for (const [a, b] of gaps) {
      for (let s = a; s < Math.min(b, edge); s += most) out.push({ path: "historic", start: s, end: Math.min(s + most, b, edge) });
      if (b > edge) live = true;
    }
    // One live request always covers all of the last 7 days
    if (live) out.push({ path: "live", start: edge, end: Math.floor(now / step) * step });
    return out;
  }

  // product is the last part of the address: radiation_and_weather, or a soiling model, which has a fixed output and takes no names
  prepare(place, start, end, minutes, names, extra = {}, product = "radiation_and_weather") {
    if (start < FIRST) throw new Error("Solcast data starts on 1 January 2007.");
    const step = minutes * MINUTE, last = Math.floor(this.now() / step) * step;
    if (start >= last) throw new Error("This period has not happened yet. This plugin reads measured periods, not forecasts.");
    const spot = { latitude: Number(place.latitude.toFixed(6)), longitude: Number(place.longitude.toFixed(6)) };
    const slot = this.slot(spot, minutes, [...names].sort(), { product, ...extra }), to = Math.min(end, last), from = Math.floor(start / step) * step;
    return { spot, slot, from, to, minutes, extra, product, calls: this.pending(slot, from, to, minutes, longest(product)) };
  }

  // How many requests this would use, without making any
  estimate(...args) { return this.prepare(...args).calls.length; }

  // Rows sorted by time, as { start, end, <Solcast's own names> }. start and end are in ms, UTC.
  async read(...args) {
    const { spot, slot, from, to, minutes, extra, product, calls } = this.prepare(...args), step = minutes * MINUTE;
    for (const { path, start, end } of calls) {
      const got = await this.get(`/data/${path}/${product}`, {
        ...spot, ...(path === "historic" ? { start: iso(start), end: iso(end) } : { hours: 168 }),
        period: `PT${minutes}M`, ...(slot.names.length ? { output_parameters: slot.names.join(",") } : {}), ...extra, format: slot.names.length ? "json;version=3" : "json",
      });
      const rows = got?.estimated_actuals;
      if (!Array.isArray(rows)) throw new ApiError("Solcast answered in a form this plugin does not know.");
      for (const { period_end, period, ...values } of rows) {
        const stop = time(period_end);
        if (!Number.isFinite(stop) || (MINUTES(period) ?? minutes) !== minutes) throw new ApiError("Solcast answered with a time or period this plugin does not know.");
        slot.rows.set(stop - step, values);
      }
      // The last 7 days are still being filled in, so they are read again each time
      if (path === "historic") slot.read.push([start, end]);
    }
    return [...slot.rows].filter(([t]) => t >= from && t < to).sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ start: t, end: t + step, ...v }));
  }
}
