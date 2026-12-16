// Optional sources are fixed readers owned by the brain. Only a host operator can select them.
import { isIPv4 } from "node:net";
import { bounded, degreesC, FEED_VERSION, type Reading } from "./feed-spec.ts";
import { readLighting } from "./lighting.ts";

export type OptionalId = "lights" | "indoor" | "air";
export type Update = Reading | "retry" | "error" | "missing";
export type Job = { id: OptionalId; read: ((signal: AbortSignal, t: number) => Promise<Update>) | null };
type Env = Record<string, string | undefined>;
type ObjectData = Record<string, unknown>;
type ResponseData = ObjectData | "retry" | "error";

function object(x: unknown): x is ObjectData {
  return x !== null && typeof x === "object" && !Array.isArray(x);
}

// Fail closed, including on typos. Never report the value of a setting.
function options(raw: string, keys: string[]): ObjectData | null {
  if (raw.length > 4096) return null;
  try {
    const c: unknown = JSON.parse(raw);
    return object(c) && c.version === FEED_VERSION && c.enabled === true &&
      Object.keys(c).every(k => k === "version" || k === "enabled" || keys.includes(k)) ? c : null;
  } catch { return null; }
}

function localOrigin(value: unknown, allowHttp: unknown): string | null {
  if (typeof value !== "string" || !/^https?:\/\/[a-zA-Z0-9.-]+(?::[0-9]{1,5})?\/?$/.test(value)) return null;
  try {
    const url = new URL(value);
    const host = url.hostname;
    const loopback = host === "localhost" || host === "127.0.0.1";
    const lan = isIPv4(host) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
    if (!loopback && !lan && !(url.protocol === "https:" && host.endsWith(".local"))) return null;
    if (url.protocol === "http:" && !loopback && allowHttp !== true) return null;
    return url.origin;
  } catch { return null; }
}

async function json(request: typeof fetch, url: string, signal: AbortSignal, token?: string): Promise<ResponseData> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  try {
    const res = await request(url, { method: "GET", headers, signal, redirect: "error", credentials: "omit", cache: "no-store" });
    const limit = 64 * 1024;
    if (res.status !== 200 || !res.body || !/^application\/json\b/i.test(res.headers.get("content-type") ?? "") ||
        Number(res.headers.get("content-length")) > limit) {
      await res.body?.cancel();
      return res.status >= 500 || res.status === 429 ? "retry" : "error";
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); return "error"; }
      chunks.push(value);
    }
    const data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return object(data) ? data : "error";
  } catch (error) { return error instanceof SyntaxError ? "error" : "retry"; }
}

type State = (id: string, signal: AbortSignal) => Promise<ResponseData>;

async function lights(ids: string[], state: State, signal: AbortSignal, t: number): Promise<Update> {
  // The existing lighting reader distinguishes a confirmed off from a device that never replied.
  const status = await readLighting([{ name: "", lights: ids }], async id => {
    const body = await state(id, signal);
    if (body === "retry") throw new Error("No reply");
    return { status: body === "error" ? 400 : 200, body };
  }, t);
  if (status.source !== "online") return status.source === "offline" ? "retry" : "error";
  const { on, off, unavailable, unknown } = status.rooms[0].lights;
  const total = ids.length;
  const missing = unavailable + unknown;
  const summary = missing ? `${on} on · ${missing} of ${total} unavailable` : `${on} of ${total} on`;
  return { asOf: t, unavailable: missing === total, summary: missing === total ? "All selected lights unavailable" : summary,
    values: { on: missing === total ? null : on, off: missing === total ? null : off, total, unknown: missing } };
}

type Sensor = "temperature" | "humidity" | "usAqi";

async function sensor(id: string, kind: Sensor, state: State, signal: AbortSignal): Promise<number | "retry" | "error" | "missing"> {
  const row = await state(id, signal);
  if (typeof row === "string") return row;
  if (row.state === "unknown" || row.state === "unavailable") return "missing";
  if (typeof row.state !== "string" || !/^-?\d+(?:\.\d+)?$/.test(row.state)) return "error";
  const value = Number(row.state);
  const unit = object(row.attributes) ? row.attributes.unit_of_measurement : undefined;
  if (kind === "temperature") return degreesC(value, unit) ?? "error";
  if (kind === "humidity") return unit === "%" ? bounded(value, 0, 100) ?? "error" : "error";
  // Selecting usAqi explicitly declares the scale. Reject particle concentrations and other scales.
  if (unit != null && (typeof unit !== "string" || !["AQI", "US AQI", "USAQI"].includes(unit))) return "error";
  return bounded(value, 0, 500) === null ? "error" : Math.round(value);
}

function homeJobs(c: ObjectData, token: string | undefined, request: typeof fetch): Job[] | null {
  const origin = localOrigin(c.origin, c.allowHttp);
  if (c.allowHttp !== undefined && typeof c.allowHttp !== "boolean") return null;
  if (!origin || !token || token.length > 4096 || !/^[A-Za-z0-9._~+\/-]+={0,2}$/.test(token)) return null;
  const ids = c.lights === undefined ? [] : c.lights;
  if (!Array.isArray(ids) || ids.length > 16 || ids.some(v => typeof v !== "string" || !/^light\.[a-z0-9_]{1,128}$/.test(v))) return null;
  const sensors = [c.temperature, c.humidity, c.usAqi].filter(v => v !== undefined);
  if (sensors.some(v => typeof v !== "string" || !/^sensor\.[a-z0-9_]{1,128}$/.test(v)) || new Set(sensors).size !== sensors.length) return null;

  const state: State = async (id, signal) => {
    const body = await json(request, origin + "/api/states/" + id, signal, token);
    return typeof body === "string" || body.entity_id === id ? body : "error";
  };
  const jobs: Job[] = [];
  const lightsOnly = [...new Set<string>(ids)];
  if (lightsOnly.length) jobs.push({ id: "lights", read: (signal, t) => lights(lightsOnly, state, signal, t) });
  const temp = c.temperature as string | undefined, humidity = c.humidity as string | undefined;
  if (temp || humidity) jobs.push({ id: "indoor", async read(signal, t) {
    const [a, b] = await Promise.all([temp && sensor(temp, "temperature", state, signal), humidity && sensor(humidity, "humidity", state, signal)]);
    const tempC = typeof a === "number" ? a : null, humidityPct = typeof b === "number" ? b : null;
    if (tempC === null && humidityPct === null) {
      if (a === "error" || b === "error") return "error";
      return a === "missing" || b === "missing" ? "missing" : "retry";
    }
    const parts = [];
    if (temp) parts.push(tempC === null ? "Temperature unavailable" : `${tempC}°C`);
    if (humidity) parts.push(humidityPct === null ? "Humidity unavailable" : `${humidityPct}% humidity`);
    return { asOf: t, summary: parts.join(" · "), values: { tempC, humidityPct } };
  } });
  const aqiId = c.usAqi as string | undefined;
  if (aqiId) jobs.push({ id: "air", async read(signal, t) {
    const aqi = await sensor(aqiId, "usAqi", state, signal);
    return typeof aqi === "number" ? { asOf: t, summary: `US AQI ${aqi}`, values: { aqi } } : aqi;
  } });
  return jobs.length ? jobs : null;
}

// An explicit, independent place. Never fall back to the wall's town or infer coordinates from an IP.
function publicAir(raw: string, request: typeof fetch): Job {
  const c = options(raw, ["latitude", "longitude"]);
  const lat = bounded(c?.latitude, -90, 90), lon = bounded(c?.longitude, -180, 180);
  if (lat === null || lon === null) return { id: "air", read: null };
  const url = "https://air-quality-api.open-meteo.com/v1/air-quality?" +
    new URLSearchParams({ latitude: lat.toFixed(1), longitude: lon.toFixed(1), current: "us_aqi", timeformat: "unixtime" });
  return { id: "air", async read(signal, t) {
    const body = await json(request, url, signal);
    if (typeof body === "string") return body;
    const units = body.current_units, current = body.current;
    if (!object(current) || !object(units) || units.us_aqi !== "USAQI" || units.time !== "unixtime") return "error";
    const value = bounded(current.us_aqi, 0, 500);
    const seconds = bounded(current.time, 0, t / 1000);
    if (value === null || seconds === null) return "error";
    const aqi = Math.round(value);
    return { asOf: seconds * 1000, values: { aqi }, summary: `US AQI ${aqi} estimate · CAMS ENSEMBLE via Open-Meteo` };
  } };
}

// Only start() reads opt-ins. A conflict must never silently disclose a location to a second service.
export function sourceJobs(env: Env, request: typeof fetch): Job[] {
  const home = env.MEADOW_FEEDS_HA, air = env.MEADOW_FEEDS_AIR;
  if (!home) return air ? [publicAir(air, request)] : [];
  const c = options(home, ["origin", "allowHttp", "lights", "temperature", "humidity", "usAqi"]);
  const jobs = c && homeJobs(c, env.MEADOW_FEEDS_HA_TOKEN, request);
  if (!jobs) return [{ id: "lights", read: null }, { id: "indoor", read: null }, { id: "air", read: null }];
  if (air) {
    const existing = jobs.find(j => j.id === "air");
    if (existing) existing.read = null;
    else jobs.push(publicAir(air, request));
  }
  return jobs;
}
