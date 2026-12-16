// Version 1 is a closed list of reads. No caller can supply a URL, entity, query or action.
export const FEED_VERSION = 1;
export type FeedStatus = "fresh" | "stale" | "missing" | "error" | "sample";
export type FeedValues = Record<string, number | string | boolean | null>;
export type FeedResult = {
  id: string; name: string; status: FeedStatus; asOf: number | null; summary: string; values: FeedValues;
};
export type FeedInput = {
  now: number; signals: Record<string, any>; weatherError: string | null; spaceError: string | null;
  calendarCount: number; eventCount: number; calendarFailed: boolean; sampleTown: boolean;
};

type Privacy = "public" | "town" | "household";
type Source = "brain" | "optional";
type Unit = "°C" | "%" | "count" | "Kp" | "US AQI" | "epochMs" | "boolean";
const minute = 60_000;

function spec(name: string, source: Source, privacy: Privacy, fields: Record<string, Unit>,
              refreshMs: number, staleMs: number, expireMs: number) {
  if (!(0 <= refreshMs && refreshMs <= staleMs && staleMs < expireMs)) throw new Error("Invalid feed timing.");
  return Object.freeze({ version: FEED_VERSION, name, source, privacy, fields: Object.freeze(fields), refreshMs, staleMs, expireMs });
}

// The key is the stable ID. The fields double as the output allowlist and the catalog's unit labels.
// Brain feeds use their owner's refresh loop. A zero interval means computed on demand.
export const FEED_SPECS = Object.freeze({
  weather: spec("Weather", "brain", "town", { tempC: "°C", rainPct: "%" }, 30 * minute, 90 * minute, 180 * minute),
  space: spec("Space weather", "brain", "public", { kp: "Kp" }, 10 * minute, 60 * minute, 360 * minute),
  daylight: spec("Daylight", "brain", "town", { sunrise: "epochMs", sunset: "epochMs", isDay: "boolean" }, 0, minute, 2 * minute),
  calendar: spec("Calendar", "brain", "household", { count: "count" }, 0, minute, 2 * minute),
  lights: spec("Lights", "optional", "household", { on: "count", off: "count", total: "count", unknown: "count" }, 30_000, 45_000, minute),
  indoor: spec("Indoors", "optional", "household", { tempC: "°C", humidityPct: "%" }, 30_000, 2 * minute, 10 * minute),
  air: spec("Air quality", "optional", "household", { aqi: "US AQI" }, 30 * minute, 90 * minute, 180 * minute),
});
export type FeedId = keyof typeof FEED_SPECS;
export type FeedSpec = (typeof FEED_SPECS)[FeedId];
export type Reading = { asOf: number; summary: string; values: FeedValues; sample?: boolean; stale?: boolean; unavailable?: boolean };
export type Entry = { reading?: Reading; failed?: boolean };

// Format a new, flat copy per caller. Provider data, diagnostics, IDs and text never pass through.
export function result(id: FeedId, entry: Entry | undefined, now: number): FeedResult {
  const { name, staleMs, expireMs, fields } = FEED_SPECS[id];
  const reading = entry?.reading;
  const age = reading && Number.isFinite(reading.asOf) ? now - reading.asOf : NaN;
  const values: FeedValues = {};
  for (const field of Object.keys(fields)) values[field] = null;
  if (!reading || !Number.isFinite(age) || age < 0 || age >= expireMs) {
    return { id, name, status: entry?.failed ? "error" : "missing", asOf: null,
      summary: entry?.failed ? `${name} unavailable` : `${name} · No current data`, values };
  }
  for (const field of Object.keys(fields)) {
    const value = reading.values[field];
    if (fields[field] === "boolean" ? typeof value === "boolean" : Number.isFinite(value)) values[field] = value;
  }
  const old = entry?.failed || reading.stale || age >= staleMs;
  const status = reading.unavailable ? "missing" : reading.sample ? "sample" : old ? "stale" : "fresh";
  const prefix = (reading.sample ? "Sample · " : "") + (old ? "Last known · " : "");
  return { id, name, status, asOf: reading.asOf, summary: prefix + reading.summary, values };
}

export function bounded(x: unknown, min: number, max: number): number | null {
  return typeof x === "number" && Number.isFinite(x) && x >= min && x <= max ? x : null;
}

export function degreesC(value: number | null, unit: unknown): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  const c = unit === "°C" || unit === "C" ? value : unit === "°F" || unit === "F" ? (value - 32) * 5 / 9 : NaN;
  return bounded(c, -100, 100) === null ? null : Math.round(c * 10) / 10;
}
