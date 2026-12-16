// Turns the household's state into "signals": the data each card shows, how much it matters right
// now (0 to 1), and a one-line reason in plain words. The chooser picks slides from these.

import type { DB } from "./db.ts";
import { agoText, startOfDay } from "./clock.ts";
import { openNotes } from "./notes.ts";
import { runningTimers } from "./timers.ts";
import { getSession, type Recipe } from "./cooking.ts";
import { inQuietHours, minutesOfDay, type Settings } from "./settings.ts";
import { sunPosition, sunTimes } from "./sun.ts";
import { lastForecast, weatherSignal } from "./weather.ts";
import { lastSpace, spaceSignal } from "./space.ts";
import type { Registry } from "./registry.ts";
import { allMatters, mattersSignals, type MattersList } from "./matters.ts";
import { calendarSignals, type WallEvent } from "./calendar.ts";
import { themeName } from "../shared/theme.js";

/** `quiet`: shown even in quiet hours (only the setup card: a wall set up at night must still say how). */
/** `level` and `since`: set on signals for applet cards (now · today · fyi, and when it began), which the family slide orders by. */
export type Signal = { data: Record<string, unknown>; relevance: number; reason: string; quiet?: boolean; level?: "now" | "today" | "fyi"; since?: number };
export type Alert = { id: string; kind: "timer"; title: string; since: number };
export type Context = {
  signals: Record<string, Signal>;
  alerts: Alert[];
  sun: { az: number; el: number; sceneAz: number; sceneEl: number; night: boolean };
  quiet: boolean;
  /** Every applet's dated list, as handed in (the Today board reads them). */
  matters: MattersList[];
};

export function hourText(t: number): string {
  const d = new Date(t);
  return d.toLocaleTimeString("en-US", d.getMinutes() ? { hour: "numeric", minute: "2-digit" } : { hour: "numeric" });
}
function dayTime(t: number, from: number): string {
  const today = startOfDay(from), day = startOfDay(t);
  const when = day === today ? "today" : day - today === 86_400_000 ? "tomorrow" : new Date(t).toLocaleDateString("en-US", { weekday: "long" });
  return `${when} ${hourText(t)}`;
}

/** "Pasta is ready", "Carrots are ready", "Time's up" (for a timer with no name of its own). */
export function readyTitle(label: string): string {
  if (/^timer$/i.test(label)) return "Time's up";
  return /[^s]s$/i.test(label) ? `${label} are ready` : `${label} is ready`;
}

/** Turn an angle toward another by a share t (0..1), the short way round. */
function turnToward(a: number, b: number, t: number): number {
  const d = ((b - a + 540) % 360) - 180;
  return ((a + d * t + 540) % 360) - 180;
}

/** "40 minutes", "an hour", "1 hour 50 minutes". */
export function spanText(mins: number): string {
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"}`;
  const h = Math.floor(mins / 60), m = mins % 60;
  const hours = h === 1 ? (m ? "1 hour" : "an hour") : `${h} hours`;
  return m ? `${hours} ${m} minute${m === 1 ? "" : "s"}` : hours;
}

const NIGHT_FLOOR = -4.5;
/**
 * The wall's night: the sun more than 6° below the horizon (the end of dusk, about half an hour after sunset; it ends
 * at first light, about half an hour before sunrise). One moment for everything: the panels turn to their night
 * colors and the painting slows down (space.ts uses the same -6° for "after dark"). The night look in Settings changes only how dark
 * the painting goes, never when night begins.
 */
export const NIGHT_BELOW = -6;

/** How much a note matters as it ages: it goes up at once, takes turns for a day, then fades to the corner pin. */
export function noteScore(ageMs: number): number {
  const h = ageMs / 3600_000;
  return h < 3 ? 0.8 : h < 12 ? 0.6 : h < 24 ? 0.45 : h < 48 ? 0.3 : 0.2; // 0.2 is under the chooser's line: pinned, never picked
}

/** `reg`: with the registry, applets' dated lists become signals too. `calendar`: with the kept events, the calendar's three cards. */
export function computeContext(db: DB, settings: Settings, recipes: Map<string, Recipe>, t: number, reg?: Registry, calendar?: { events: (from: string, to: string) => WallEvent[]; zone: string }): Context {
  const signals: Record<string, Signal> = {};
  const { lat, lon } = settings.town;

  // The sun: for the daylight card, and to place the sun in the painting.
  const times = sunTimes(startOfDay(t), lat, lon);
  const pos = sunPosition(t, lat, lon);
  // In the painting, the sun keeps its real height. Its direction is turned so the household's sunset
  // falls in view. After dusk it drifts behind the viewer, so no glow lingers where it set. With the
  // "dusk" night look, the painting's sun stops sinking at blue hour (-4.5°), so the meadow stays
  // visible all night, lit softly from behind the viewer.
  const realAz = ((pos.az + settings.sunOffset + 540) % 360) - 180;
  const dusk = Math.max(0, Math.min(1, (NIGHT_BELOW - pos.el) / 6));
  const sun = {
    az: pos.az, el: pos.el,
    sceneAz: turnToward(realAz, 180, dusk),
    sceneEl: Math.max(settings.nightLook === "dark" ? -9 : NIGHT_FLOOR, Math.min(78, pos.el)),
    night: pos.el < NIGHT_BELOW,
  };
  if (times.sunset !== null && times.sunrise !== null) {
    const left = times.sunset - t;
    const before = t < times.sunset;
    const span = spanText(Math.round(left / 60_000));
    signals["daylight.today"] = {
      data: before
        ? { title: `Sunset ${hourText(times.sunset)}`, detail: left < 2 * 3600_000 ? `${span[0].toUpperCase()}${span.slice(1)} of daylight left` : `About ${Math.round(left / 3600_000)} hours of daylight left`, sunrise: times.sunrise, sunset: times.sunset }
        : { title: `Sunset was ${hourText(times.sunset)}`, detail: "Night is coming on", sunrise: times.sunrise, sunset: times.sunset },
      relevance: before && left <= 45 * 60_000 ? 0.65 : before && left <= 2 * 3600_000 ? 0.6 : 0.15,
      reason: before && left <= 2 * 3600_000 ? `sunset is in ${span}` : "it's a fact about today",
    };
  }

  const w = weatherSignal(lastForecast(db), t, times.sunset, hourText, times.sunrise);
  if (w) signals["weather.hours"] = { data: w.data, relevance: w.relevance, reason: w.reason };

  // Space weather: it moves the aurora painting, and a storm after dark puts that painting up.
  const sp = spaceSignal(lastSpace(db), t, pos.el);
  if (sp) signals["space.weather"] = sp;

  const notes = openNotes(db);
  if (notes.length) {
    const n = notes[0];
    signals["notes.latest"] = {
      data: { id: n.id, revision: n.revision, text: n.text, strokes: n.strokes, by: n.by, postedAt: n.postedAt, more: notes.length - 1 },
      relevance: noteScore(t - n.postedAt),
      reason: `${n.by === "Someone" ? "a note was left" : `${n.by} left a note`} ${agoText(n.postedAt, t)}`,
    };
  }

  const timers = runningTimers(db);
  const alerts: Alert[] = timers.filter((x) => x.dueAt <= t).map((x) => ({ id: x.id, kind: "timer", title: readyTitle(x.label), since: x.dueAt }));
  if (timers.length) {
    signals["timers.running"] = {
      data: { timers: timers.map((x) => ({ id: x.id, label: x.label, dueAt: x.dueAt, due: x.dueAt <= t })) },
      relevance: 0.7,
      reason: timers.length === 1 ? `the ${timers[0].label.toLowerCase()} timer is running` : `${timers.length} timers are running`,
    };
  }

  const session = getSession(db);
  const recipe = session ? recipes.get(session.recipeId) : undefined;
  if (session && session.status === "active" && recipe) {
    const i = Math.max(0, recipe.steps.findIndex((s) => s.id === session.stepId));
    signals["cooking.session"] = {
      data: { sessionId: session.id, recipeTitle: recipe.title, step: i + 1, steps: recipe.steps.length, stepTitle: recipe.steps[i].title },
      relevance: 0.75,
      reason: `the ${recipe.title.toLowerCase()} is paused at step ${i + 1}`,
    };
  }

  const pickup = nextPickup(settings, t);
  if (pickup) {
    const eveBefore = startOfDay(pickup.at) - 6 * 3600_000; // 6 PM the day before
    if (t >= eveBefore && t < pickup.at) {
      const tonight = startOfDay(t) < startOfDay(pickup.at);
      signals["collection.next"] = {
        data: { title: `${pickup.bin} goes out ${tonight ? "tonight" : "this morning"}`, detail: `Pickup ${dayTime(pickup.at, t)}`, bin: pickup.bin, pickupAt: pickup.at },
        relevance: 0.85,
        reason: `${pickup.bin.toLowerCase()} pickup is ${dayTime(pickup.at, t)}`,
      };
    }
  }

  // What applets handed in. Their cards are named `<applet>.<card>`, so they can't collide with the brain's own.
  const matters = reg ? allMatters(db, reg) : [];
  Object.assign(signals, mattersSignals(matters, t));

  // The calendar's cards (`calendar.today`, `.soon`, `.tomorrow`). The brain fills them itself, because the
  // calendar reads outside data; they carry a level and a start like an applet's, so they join the family slide.
  const quiet = inQuietHours(settings, t);
  if (calendar) Object.assign(signals, calendarSignals({ ...calendar, people: settings.people, quietHours: settings.quietHours, quiet, t }));

  return { signals, alerts, sun, quiet, matters };
}

/** The next pickup across the household's bins, if any are set. */
export function nextPickup(s: Settings, t: number): { bin: string; at: number } | null {
  let best: { bin: string; at: number } | null = null;
  for (const b of s.collection) {
    const day0 = startOfDay(t);
    for (let k = 0; k < 8; k++) {
      const day = new Date(day0 + k * 86_400_000 + 3 * 3600_000); // midday-safe across clock changes
      if (day.getDay() !== b.weekday) continue;
      const at = startOfDay(day.getTime()) + minutesOfDay(b.time) * 60_000;
      if (at > t && (!best || at < best.at)) best = { bin: b.bin, at };
      if (at > t) break;
    }
  }
  return best;
}

/**
 * What a settings change means on the wall, in plain words, for the settings page to show after Save
 * (on a phone, where the wall can't be seen, it's the only sign anything happened).
 */
export function describeChanges(before: Settings, after: Settings, t: number): string[] {
  const out: string[] = [];
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const clock = (hhmm: string) => hourText(startOfDay(t) + minutesOfDay(hhmm) * 60_000);
  if (!same(before.town, after.town)) {
    const { sunrise, sunset } = sunTimes(startOfDay(t), after.town.lat, after.town.lon);
    const times = sunrise !== null && sunset !== null ? ` Today the sun rises at ${hourText(sunrise)} and sets at ${hourText(sunset)}.` : "";
    out.push(`The painting's sun and the weather now follow ${after.town.name}.${times}`);
  }
  if (!same(before.members, after.members)) {
    out.push(after.members.length ? `Notes can be signed by ${listText(after.members)}.` : "Notes are no longer signed with names.");
  }
  if (!same(before.quietHours, after.quietHours)) {
    out.push(`Quiet hours are ${clock(after.quietHours.start)} to ${clock(after.quietHours.end)}. Only the meadow shows then.`);
  }
  if (!same(before.collection, after.collection)) {
    const next = nextPickup(after, t);
    if (!next) out.push("No bin days are set.");
    else {
      const eve = startOfDay(next.at) - 6 * 3600_000;
      out.push(`${next.bin} goes out ${dayTime(next.at, t)}. Its card shows ${eve > t ? `from ${dayTime(eve, t)}` : "now"}.`);
    }
  }
  if (before.quality !== after.quality) {
    out.push(({
      auto: "The painting draws as much as this device manages smoothly.",
      full: "The meadow draws all its grass.",
      balanced: "The meadow draws a balanced amount of grass.",
      light: "The meadow draws lighter grass, without shadows.",
      lighter: "The meadow draws a smaller picture with less grass.",
      still: "The painting holds still, changing only as the sun moves.",
    })[after.quality]);
  }
  if (!same(before.theme, after.theme)) {
    out.push(`The wall's panels use ${themeName(after.theme)}.`);
  }
  if (before.nightLook !== after.nightLook) {
    out.push(after.nightLook === "dark" ? "After dark, the meadow goes dark, with only the stars." : "After dark, the meadow stays softly lit.");
  }
  return out.length ? out : ["Nothing changed."];
}

function listText(xs: string[]): string {
  return xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}
