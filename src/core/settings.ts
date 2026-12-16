// Household settings. Kept small on purpose: the town (for weather, sunset and the sun in the
// painting), the names people tap when they leave a note, quiet hours, bin days, scene quality.

import { getKV, setKV, type DB } from "./db.ts";
import { cleanPeople, peopleFromNames, type Person } from "./people.ts";
import { cleanTheme, MEADOW_THEME } from "../shared/theme.js";

export type Bin = { bin: string; weekday: number; time: string };
/** How much the painting draws, most to least (src/shell/levels.js has what each means). */
export const LEVELS = ["full", "balanced", "light", "lighter", "still"] as const;
export type Level = (typeof LEVELS)[number];
export type Settings = {
  town: { name: string; lat: number; lon: number; sample: boolean };
  /** The household's people (src/core/people.ts). */
  people: Person[];
  /** Their names, in order: worked out from `people`, never saved. Kept for the note applet's "From" chips. */
  members: string[];
  quietHours: { start: string; end: string };
  collection: Bin[];
  /** A picture level, or "auto": the screen watches how fast this computer draws and picks one. */
  quality: "auto" | Level;
  /** After dark: hold the painting at blue-hour light so it stays visible ("dusk"), or let it go dark ("dark"). */
  nightLook: "dusk" | "dark";
  /** Degrees added to the real sun's compass bearing so the sun sets inside the painting's view. */
  sunOffset: number;
  /**
   * The household's own colors and type (src/shared/theme.js); a null part keeps Meadow's own. The brain serves it as
   * /kit/theme.css, which every page reads after src/kit/tokens.css.
   */
  theme: Theme;
};
export type Theme = {
  colors: { primary: string; second: string | null; neutral: string } | null;
  /** A pair's key from src/shared/theme-fonts.js, or c--<heading>--<body>. */
  fonts: string | null;
};

export const DEFAULT_SETTINGS: Settings = {
  // A sample town until the household sets its own. Meadow never guesses where someone lives.
  town: { name: "Washington, DC (sample town)", lat: 38.8894, lon: -77.0352, sample: true },
  people: [],
  members: [],
  quietHours: { start: "22:00", end: "06:00" },
  collection: [],
  quality: "auto",
  nightLook: "dusk", // provisional, 2026-12-08: see docs/DECISIONS_AND_ASSUMPTIONS.md
  sunOffset: -252,
  theme: { ...MEADOW_THEME },
};

export function getSettings(db: DB): Settings {
  const s = { ...DEFAULT_SETTINGS, ...getKV<Partial<Settings>>(db, "settings", {}) };
  s.people = Array.isArray(s.people) ? s.people : [];
  // A saved theme this Meadow can't read (an older list of fonts) is Meadow's own, never an error.
  try { s.theme = cleanTheme(s.theme) as Theme; } catch { s.theme = { ...MEADOW_THEME }; }
  s.members = s.people.map((p) => p.name);
  return s;
}

/** Validate and save a partial change. Throws a plain-English error for anything off. */
export function updateSettings(db: DB, change: Record<string, unknown>): Settings {
  const s = getSettings(db);
  for (const [k, v] of Object.entries(change)) {
    if (k === "town") {
      const t = v as Settings["town"];
      if (!t || typeof t.name !== "string" || !t.name.trim() || t.name.length > 80) throw new Error("Give the town a name.");
      if (!(Math.abs(t.lat) <= 90) || !(Math.abs(t.lon) <= 180)) throw new Error("That location is off the map.");
      s.town = { name: t.name.trim(), lat: Number(t.lat), lon: Number(t.lon), sample: false };
    } else if (k === "people") {
      s.people = cleanPeople(db, v);
    } else if (k === "members") {
      s.people = peopleFromNames(db, v); // the older settings page sends names
    } else if (k === "quietHours") {
      const q = v as Settings["quietHours"];
      if (!q || !isHHMM(q.start) || !isHHMM(q.end)) throw new Error("Quiet hours need times like 22:00.");
      s.quietHours = { start: q.start, end: q.end };
    } else if (k === "collection") {
      const c = v as Bin[];
      if (!Array.isArray(c) || c.length > 6) throw new Error("Use up to 6 bin days.");
      for (const b of c) {
        if (typeof b.bin !== "string" || !b.bin.trim() || b.bin.length > 24) throw new Error("Name each bin.");
        if (!Number.isInteger(b.weekday) || b.weekday < 0 || b.weekday > 6) throw new Error("Pick a day for each bin.");
        if (!isHHMM(b.time)) throw new Error("Pickup times look like 07:00.");
      }
      s.collection = c.map((b) => ({ bin: b.bin.trim(), weekday: b.weekday, time: b.time }));
    } else if (k === "quality") {
      if (v !== "auto" && !LEVELS.includes(v as Level)) throw new Error("Pick automatic, full, balanced, light, lighter or still.");
      s.quality = v as Settings["quality"];
    } else if (k === "nightLook") {
      if (!["dusk", "dark"].includes(v as string)) throw new Error("Pick dusk or dark for the night.");
      s.nightLook = v as Settings["nightLook"];
    } else if (k === "theme") {
      s.theme = cleanTheme(v) as Theme;
    } else if (k === "sunOffset") {
      if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("The sun offset is a number of degrees.");
      s.sunOffset = v;
    } else {
      throw new Error(`Unknown setting: ${k}`);
    }
  }
  s.members = s.people.map((p) => p.name); // saved too, though it is always worked out again on reading
  setKV(db, "settings", s);
  return s;
}

export function isHHMM(x: unknown): x is string {
  return typeof x === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(x);
}

export function minutesOfDay(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** True during the household's quiet hours (which may wrap past midnight). */
export function inQuietHours(s: Settings, t: number): boolean {
  const d = new Date(t);
  const m = d.getHours() * 60 + d.getMinutes();
  const a = minutesOfDay(s.quietHours.start), b = minutesOfDay(s.quietHours.end);
  return a <= b ? m >= a && m < b : m >= a || m < b;
}
