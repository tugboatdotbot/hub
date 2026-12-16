// Space weather from NOAA's Space Weather Prediction Center: free, no key, and the same for everyone, so no
// location is sent. How disturbed Earth's magnetic field is (the planetary K-index, Kp, 0 to 9), the solar wind,
// and the forecast. It moves the aurora painting, and a storm after dark puts the painting on the wall.
// Meadow keeps the last good reading, so the wall still works offline.

import { getKV, setKV, type DB } from "./db.ts";
import type { Fetcher } from "./weather.ts";

export type Space = { fetchedAt: number; kp: number; kpPeak: number; kpPeakAt: number | null; windKms: number | null; bz: number | null };

const LAST_SPACE = process.argv.includes("--space-sample") ? "sample.space.last" : "space.last";
const BASE = "https://services.swpc.noaa.gov/";
export const SPACE_URLS = [
  `${BASE}json/planetary_k_index_1m.json`, // Kp estimated each minute
  `${BASE}products/noaa-planetary-k-index-forecast.json`, // three-hour steps, observed and forecast
  `${BASE}products/summary/solar-wind-speed.json`,
  `${BASE}products/summary/solar-wind-mag-field.json`,
];
const AGENT = "MeadowOS-prototype/0.1 (household wall display)";

export const spaceHttpFetcher: Fetcher = async (url) => {
  const res = await fetch(url, { headers: { "User-Agent": AGENT, Accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`NOAA's space weather service answered ${res.status}.`);
  return res.json();
};

/** Fetch a fresh reading and save it. Keeps the last good one on failure (the caller gets the error). */
export async function refreshSpace(db: DB, fetcher: Fetcher, t: number): Promise<Space> {
  const [kp1m, forecast, wind, mag] = await Promise.all(SPACE_URLS.map((u) => fetcher(u)));
  const s = parseSpace(kp1m, forecast, wind, mag, t);
  setKV(db, LAST_SPACE, s);
  return s;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const r1 = (v: number) => Math.round(v * 10) / 10;

export function parseSpace(kp1m: unknown, forecast: unknown, wind: unknown, mag: unknown, t: number): Space {
  if (!Array.isArray(kp1m) || !kp1m.length) throw new Error("NOAA's Kp reading came back empty.");
  // The last quarter hour's estimates, averaged: the one-minute value flickers between neighbors.
  const recent = kp1m.slice(-15).map((r) => num((r as Record<string, unknown>).estimated_kp)).filter((v): v is number => v !== null);
  if (!recent.length) throw new Error("NOAA's Kp reading had no numbers.");
  const kp = recent.reduce((a, b) => a + b, 0) / recent.length;
  const ahead = (Array.isArray(forecast) ? forecast : [])
    .map((r) => r as Record<string, unknown>)
    .filter((r) => r.observed !== "observed")
    .map((r) => ({ at: Date.parse(String(r.time_tag) + "Z"), kp: num(r.kp) }))
    .filter((r): r is { at: number; kp: number } => Number.isFinite(r.at) && r.kp !== null && r.at > t - 3 * 3600_000 && r.at < t + 24 * 3600_000);
  const peak = ahead.reduce<{ at: number; kp: number } | null>((m, r) => (!m || r.kp > m.kp ? r : m), null);
  return {
    fetchedAt: t, kp: r1(kp),
    kpPeak: peak ? r1(peak.kp) : r1(kp), kpPeakAt: peak?.at ?? null,
    windKms: num((Array.isArray(wind) ? wind[0] : null)?.proton_speed),
    bz: num((Array.isArray(mag) ? mag[0] : null)?.bz_gsm),
  };
}

export function lastSpace(db: DB): Space | null {
  return getKV<Space | null>(db, LAST_SPACE, null);
}

/** NOAA's storm scale: G1 (minor) at Kp 5 up to G5 (extreme) at Kp 9. */
export function stormLevel(kp: number): { g: string; word: string } | null {
  if (kp >= 9) return { g: "G5", word: "extreme" };
  if (kp >= 8) return { g: "G4", word: "severe" };
  if (kp >= 7) return { g: "G3", word: "strong" };
  if (kp >= 6) return { g: "G2", word: "moderate" };
  if (kp >= 5) return { g: "G1", word: "minor" };
  return null;
}

/** How far south auroras may reach, by a common rule of thumb (overhead near geomagnetic latitude 66.5 - 2 Kp). */
function reach(kp: number): string {
  if (kp >= 8) return "auroras may reach far south";
  if (kp >= 6) return "auroras may reach the northern states";
  if (kp >= 4) return "auroras may reach southern Canada";
  return "auroras stay in the far north";
}

export type SpaceSignal = { data: Record<string, unknown>; relevance: number; reason: string };

/**
 * Tonight's space weather in words, and how much it matters. A storm after dark matters (the aurora painting goes
 * up, and says why); otherwise it's there for the painting to follow and for anyone who asks to see it.
 */
export function spaceSignal(s: Space | null, t: number, sunEl: number): SpaceSignal | null {
  if (!s) return null;
  const age = t - s.fetchedAt;
  if (age > 6 * 3600_000) return null; // too old to say anything about tonight
  const fresh = age <= 60 * 60_000;
  const storm = stormLevel(s.kp);
  const dark = sunEl < -6;
  const wind = s.windKms !== null ? ` · solar wind ${Math.round(s.windKms)} km/s` : "";
  const title = storm ? (dark ? "Northern lights tonight" : "A geomagnetic storm today") : s.kp >= 4 ? "Unsettled space weather" : "Quiet space weather";
  const where = reach(s.kp);
  const detail = storm
    ? `A ${storm.g} (${storm.word}) storm, Kp ${s.kp.toFixed(1)} · ${where}`
    : `Kp ${s.kp.toFixed(1)}${wind} · ${where}`;
  return {
    data: { title, detail, kp: s.kp, kpPeak: s.kpPeak, windKms: s.windKms, bz: s.bz, storm: storm?.g ?? null, asOf: s.fetchedAt, stale: !fresh },
    relevance: storm && dark && fresh ? Math.min(0.9, 0.5 + 0.1 * (s.kp - 5)) : 0,
    reason: storm
      ? `a ${storm.g} geomagnetic storm is under way (Kp ${s.kp.toFixed(1)})${dark ? " and it's dark" : ""}`
      : `it's tonight's space weather (Kp ${s.kp.toFixed(1)})`,
  };
}

/** Made-up readings in NOAA's own shapes, for checks and to preview a storm: `--space-sample storm` or `calm`. */
export function sampleSpaceFetcher(kind: "storm" | "calm", clock: () => number): Fetcher {
  const kp = kind === "storm" ? 6.7 : 1.7;
  return async (url) => {
    const t = clock();
    const tag = (ms: number) => new Date(ms).toISOString().slice(0, 19);
    if (url.includes("k_index_1m")) return Array.from({ length: 20 }, (_, k) => ({ time_tag: tag(t - (19 - k) * 60_000), kp_index: Math.round(kp), estimated_kp: kp }));
    if (url.includes("forecast")) return Array.from({ length: 8 }, (_, k) => ({ time_tag: tag(t + k * 3 * 3600_000), kp: kind === "storm" ? 7 - k * 0.5 : 2, observed: "predicted", noaa_scale: null }));
    if (url.includes("wind-speed")) return [{ proton_speed: kind === "storm" ? 680 : 420, time_tag: tag(t) }];
    return [{ bt: kind === "storm" ? 18 : 4, bz_gsm: kind === "storm" ? -12 : 2, time_tag: tag(t) }];
  };
}
