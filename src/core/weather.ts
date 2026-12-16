// Hourly weather from the US National Weather Service (free, no key; it asks for an identifying
// User-Agent). Meadow keeps the last good forecast, so the wall still works offline.

import { getKV, setKV, type DB } from "./db.ts";

export type Hour = { start: number; end: number; temp: number; unit: string; pop: number | null; sky: string; day: boolean };
export type Forecast = { fetchedAt: number; lat: number; lon: number; hours: Hour[] };
export type Fetcher = (url: string) => Promise<unknown>;

// Sample runs must not overwrite a real forecast or seed the grid for a different town.
const SAMPLE = process.argv.includes("--weather-sample");
const LAST_WEATHER = SAMPLE ? "sample.weather.last" : "weather.last";
const WEATHER_GRID = SAMPLE ? "sample.weather.grid" : "weather.grid";

const AGENT = "MeadowOS-prototype/0.1 (household wall display)";

export const httpFetcher: Fetcher = async (url) => {
  const res = await fetch(url, { headers: { "User-Agent": AGENT, Accept: "application/geo+json" }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`The weather service answered ${res.status}.`);
  return res.json();
};

/** Fetch a fresh forecast for lat/lon and save it. Keeps the last good one on failure. */
export async function refreshWeather(db: DB, lat: number, lon: number, fetcher: Fetcher, t: number): Promise<Forecast> {
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const grid = getKV<Record<string, string>>(db, WEATHER_GRID, {});
  let hourlyUrl = grid[key];
  if (!hourlyUrl) {
    const points = (await fetcher(`https://api.weather.gov/points/${key}`)) as { properties?: { forecastHourly?: string } };
    hourlyUrl = points?.properties?.forecastHourly ?? "";
    if (!hourlyUrl.startsWith("https://api.weather.gov/")) throw new Error("The weather service has no forecast for this place.");
    setKV(db, WEATHER_GRID, { ...grid, [key]: hourlyUrl });
  }
  const forecast = parseHourly(await fetcher(hourlyUrl), lat, lon, t);
  setKV(db, LAST_WEATHER, forecast);
  return forecast;
}

export function parseHourly(json: unknown, lat: number, lon: number, t: number): Forecast {
  const periods = (json as { properties?: { periods?: unknown[] } })?.properties?.periods;
  if (!Array.isArray(periods) || !periods.length) throw new Error("The forecast came back empty.");
  // Leave room for the whole next local day, even after a clock change or
  // a missed refresh. The wall still draws only its next twelve hours.
  const hours: Hour[] = periods.slice(0, 72).map((x) => {
    const p = x as Record<string, any>;
    const pop = p.probabilityOfPrecipitation?.value;
    return {
      start: Date.parse(p.startTime), end: Date.parse(p.endTime),
      temp: typeof p.temperature==="number"?p.temperature:NaN, unit: String(p.temperatureUnit ?? "F"),
      pop: typeof pop === "number"&&pop>=0&&pop<=100 ? pop : null,
      sky: String(p.shortForecast ?? "").slice(0, 60), day: Boolean(p.isDaytime),
    };
  }).filter((h) => Number.isFinite(h.start) && Number.isFinite(h.end) && h.end>h.start &&
    Number.isFinite(h.temp) && (h.unit==="F"||h.unit==="C"));
  if(!hours.length)throw new Error("No usable forecast hours.");
  return { fetchedAt: t, lat, lon, hours };
}

export function lastForecast(db: DB): Forecast | null {
  return getKV<Forecast | null>(db, LAST_WEATHER, null);
}

export type WeatherSignal = {
  data: { title: string; detail: string; asOf: number; stale: boolean; hours: { start: number; pop: number }[] };
  relevance: number; reason: string; rainAt: number | null; dryUntil: number | null;
};

/**
 * What the next few hours look like, in words someone can read across a kitchen, and how much it
 * matters right now. Rain coming soon matters most. A dry spell in daylight is a gentle suggestion.
 */
export function weatherSignal(f: Forecast | null, t: number, sunset: number | null, fmtHour: (t: number) => string, sunrise: number | null = null): WeatherSignal | null {
  if (!f) return null;
  const age = t - f.fetchedAt;
  if (age > 3 * 3600_000) return null; // too old to trust on a wall
  const next12 = f.hours.filter((h) => h.end > t).slice(0, 12); // shown as bars
  const ahead = next12.slice(0, 6); // what the words are about
  if (ahead.length < 2) return null;
  const nowHour = ahead[0];
  const rain = ahead.find((h) => (h.pop ?? 0) >= 50);
  const unsure = ahead.find((h) => h.pop === null);
  const firstWet = ahead.find((h) => (h.pop ?? 0) >= 30);
  const detail = `Now ${Math.round(nowHour.temp)}°${nowHour.unit === "C" ? "C" : ""} · ${nowHour.sky}`;
  const hours = next12.map((h) => ({ start: h.start, pop: h.pop ?? 0 }));
  const base = { asOf: f.fetchedAt, stale: age > 90 * 60_000, hours, detail };
  if (rain) {
    const soon = rain.start - t < 3 * 3600_000;
    const when = rain.start <= t ? "now" : `around ${fmtHour(rain.start)}`;
    return {
      data: { ...base, title: rain.start <= t ? "Rain likely now" : `Rain likely ${when}` },
      relevance: soon ? 0.75 : 0.6, reason: `rain is likely ${when}`, rainAt: rain.start, dryUntil: null,
    };
  }
  if (firstWet && firstWet.start <= t) {
    return {
      data: { ...base, title: "Rain possible now" },
      relevance: 0.5, reason: "there is a chance of rain this hour", rainAt: null, dryUntil: null,
    };
  }
  if (unsure && (!firstWet || unsure.start < firstWet.start)) return null; // no unsupported dry spell
  const dryUntil = firstWet ? firstWet.start : ahead[ahead.length - 1].end;
  const daylight = sunset !== null && t < sunset - 45 * 60_000 && (sunrise === null || t > sunrise);
  return {
    data: { ...base, title: firstWet ? `Dry until ${fmtHour(dryUntil)}` : "Dry for the next few hours" },
    relevance: daylight ? 0.55 : 0.3,
    reason: daylight ? `it stays dry${firstWet ? ` until ${fmtHour(dryUntil)}` : ""} and there's daylight left` : "the next few hours stay dry",
    rainAt: null, dryUntil,
  };
}
