// These four reads use the brain's existing work. No second forecast, calendar or location request.
import { hourLabel, startOfDay } from "./clock.ts";
import { getKV, type DB } from "./db.ts";
import { lastSpace } from "./space.ts";
import { lastForecast } from "./weather.ts";
import { bounded, degreesC, type Entry, type FeedInput } from "./feed-spec.ts";

export function weather(db: DB, input: FeedInput): Entry {
  const failed = input.weatherError !== null;
  const forecast = lastForecast(db);
  if (!forecast) return { failed };
  const town = getKV<{ town?: { lat: number; lon: number } }>(db, "settings", {}).town;
  if (town && (forecast.lat !== town.lat || forecast.lon !== town.lon)) return { failed };

  // The card draws unknown rain chances as empty bars. Use the underlying nullable value.
  const hour = forecast.hours.find(h => h.start <= input.now && input.now < h.end);
  if (!hour) return { failed };
  const tempC = degreesC(hour.temp, hour.unit);
  const rainPct = bounded(hour.pop, 0, 100);
  const parts = [];
  if (tempC !== null) parts.push(`${tempC}°C`);
  if (rainPct !== null) parts.push(`${rainPct}% chance of precipitation`);
  if (!parts.length) return { failed: true };
  const signal = input.signals["weather.hours"]?.data;
  return { failed, reading: {
    asOf: forecast.fetchedAt, values: { tempC, rainPct }, summary: parts.join(" · "),
    stale: signal?.asOf === forecast.fetchedAt && signal?.stale === true,
    sample: input.sampleTown || process.argv.includes("--weather-sample"),
  } };
}

export function space(db: DB, input: FeedInput): Entry {
  const signal = input.signals["space.weather"]?.data;
  const cached = signal ? null : lastSpace(db);
  const failed = input.spaceError !== null;
  if (!signal && !cached) return { failed };
  const kp = bounded(signal?.kp ?? cached?.kp, 0, 9);
  const asOf = signal?.asOf ?? cached?.fetchedAt;
  if (kp === null || !Number.isFinite(asOf)) return { failed: true };
  return { failed, reading: { asOf, values: { kp }, summary: `Kp ${kp.toFixed(1)}`,
    stale: signal?.stale === true, sample: process.argv.includes("--space-sample") } };
}

export function daylight(input: FeedInput): Entry {
  const { sunrise, sunset } = input.signals["daylight.today"]?.data ?? {};
  const t = input.now;
  if (![sunrise, sunset].every(at => Number.isFinite(at) && startOfDay(at) === startOfDay(t)) || sunrise === sunset) return {};
  // A town in a different time zone can put sunset first in the wall's local day.
  const isDay = sunrise < sunset ? t >= sunrise && t < sunset : t >= sunrise || t < sunset;
  return { reading: { asOf: t, values: { sunrise, sunset, isDay }, sample: input.sampleTown,
    summary: `Sunrise ${hourLabel(sunrise)} · Sunset ${hourLabel(sunset)}` } };
}

export function calendar(input: FeedInput): Entry {
  const { calendarFailed, calendarCount, eventCount: count } = input;
  if (calendarFailed || !Number.isSafeInteger(calendarCount) || calendarCount < 0) return { failed: true };
  if (!calendarCount) return {};
  if (!Number.isSafeInteger(count) || count < 0) return { failed: true };
  return { reading: { asOf: input.now, values: { count }, sample: process.argv.includes("--calendar-sample"),
    summary: `${count} ${count === 1 ? "event" : "events"} today` } };
}
