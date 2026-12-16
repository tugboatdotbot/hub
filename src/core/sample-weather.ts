// A saved forecast for checks and offline demos: the weather service's real reply for the sample town,
// moved so its first hour is now. "rain" adds a shower two hours from now.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Fetcher } from "./weather.ts";
import { now } from "./clock.ts";

export function sampleFetcher(fixtures: string, kind: "dry" | "rain", days: 1 | 3 = 1): Fetcher {
  const points = JSON.parse(readFileSync(join(fixtures, "nws-points.json"), "utf8"));
  const hourly = JSON.parse(readFileSync(join(fixtures, "nws-hourly.json"), "utf8"));
  // Repeat the example day only in demos that need a full tomorrow.
  // Three days leave room for time zones and a daylight-saving change.
  const sample = Array.from({length: days}, () => hourly.properties.periods).flat();
  return async (url) => {
    if (url.includes("/points/")) return points;
    const hour0 = Math.floor(now() / 3600_000) * 3600_000;
    const periods = sample.map((p: Record<string, any>, k: number) => ({
      ...p,
      startTime: new Date(hour0 + k * 3600_000).toISOString(),
      endTime: new Date(hour0 + (k + 1) * 3600_000).toISOString(),
      probabilityOfPrecipitation: { unitCode: "wmoUnit:percent", value: kind === "rain" && k >= 2 && k <= 4 ? 70 : p.probabilityOfPrecipitation?.value ?? 0 },
      shortForecast: kind === "rain" && k >= 2 && k <= 4 ? "Rain Showers Likely" : p.shortForecast,
    }));
    return { ...hourly, properties: { ...hourly.properties, periods } };
  };
}
