// What the Today board shows: the whole day on one screen. The brain works it out once (`today` in the state
// every screen gets), so the wall and every phone show the same thing. Nothing new is asked of an applet: the
// board shows each applet's entries that are current or start later today, one per card.

import type { Registry } from "./registry.ts";
import type { Signal } from "./signals.ts";
import { RANK, type Entry, type Level, type MattersList } from "./matters.ts";
import { addDays, dayOf, dayText, momentAt } from "../shared/days.js";

/** A calendar event, as `calendar.events` gives it. `who`: people's ids; empty means everyone. */
export type TodayEvent = Pick<import("./calendar.ts").WallEvent, "local"|"revision"|"time"|"minutes"> & {
  id: string; day: string; start: number | null; end: number | null; allDay: boolean;
  title: string; place?: string | null; who: string[]; colors?: number[];
};
/** One card on the board. `current`: showing now; otherwise it starts later today (`from`). */
export type TodayCard = { card: string; applet: string; level: Level; from: number; until: number; current: boolean; data: Record<string, unknown>; reason: string };
export type Today = {
  /** The wall's day, "2026-12-11". */
  day: string;
  /** "Today · Thursday, December 11" */
  title: string;
  /** Anything at level `now`, for the top of the board. */
  now: TodayCard[];
  /** Every calendar event of the day, all-day first, then in time order. `over`: it has ended; `on`: it's happening now. */
  events: (TodayEvent & { over: boolean; on: boolean })[];
  /** One section per applet that has something for today, in the launcher's order: its cards, one line of them. */
  sections: { applet: string; name: string; cards: TodayCard[] }[];
  /** The day's weather, small (the `weather.hours` signal's data), or null. */
  weather: Record<string, unknown> | null;
  /** Nothing on today: the board says "Nothing on today." and shows `next`. */
  empty: boolean;
  /** On an empty day, the next thing coming, whenever it is. */
  next: { at: number; day: string; text: string } | null;
};

export type TodayInput = {
  registry: Registry;
  lists: MattersList[];
  signals: Record<string, Signal>;
  /** Calendar events from today onward (a week is plenty). Today's are listed; the first later one may be `next`. */
  events: TodayEvent[];
  t: number;
};

const hour = (t: number) => { const d = new Date(t); return d.toLocaleTimeString("en-US", d.getMinutes() ? { hour: "numeric", minute: "2-digit" } : { hour: "numeric" }); };

export function computeToday(inp: TodayInput): Today {
  const { t } = inp;
  const day = dayOf(t);
  const end = momentAt(day, "24:00");
  const card = (applet: string, e: Entry): TodayCard => ({ card: `${applet}.${e.card}`, applet, level: e.level, from: e.from, until: e.until, current: e.from <= t, data: e.data, reason: e.reason });

  // One card per applet card: what's current (the higher level, then the later start), else what starts next today.
  const sections: Today["sections"] = [];
  const covered = new Set<string>();
  const applets = [...inp.registry.applets.values()].sort((a, b) => (a.launcher?.order ?? 99) - (b.launcher?.order ?? 99) || a.id.localeCompare(b.id));
  for (const a of applets) {
    const list = inp.lists.find((l) => l.applet === a.id);
    if (!list) continue;
    const cards: TodayCard[] = [];
    for (const name of a.cards) {
      const mine = list.entries.filter((e) => e.card === name && e.until > t && e.from < end);
      const current = mine.filter((e) => e.from <= t).sort((x, y) => RANK[y.level] - RANK[x.level] || y.from - x.from)[0];
      const later = mine.filter((e) => e.from > t).sort((x, y) => x.from - y.from)[0];
      const pick = current ?? later;
      if (pick) { cards.push(card(a.id, pick)); covered.add(`${a.id}.${name}`); }
    }
    if (cards.length) sections.push({ applet: a.id, name: a.name, cards });
  }

  // Level `now`: from the applets' lists, and from cards the brain fills itself (the calendar's "soon").
  const now: TodayCard[] = sections.flatMap((s) => s.cards).filter((c) => c.current && c.level === "now");
  for (const c of inp.registry.cards.values()) {
    const sig = inp.signals[c.data];
    if (!c.applet || covered.has(c.id) || !sig || sig.level !== "now") continue;
    now.push({ card: c.id, applet: c.applet, level: "now", from: sig.since ?? t, until: end, current: true, data: sig.data, reason: sig.reason });
  }
  now.sort((a, b) => b.from - a.from);

  const events = inp.events.filter((e) => e.day === day)
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || (a.start ?? 0) - (b.start ?? 0) || a.title.localeCompare(b.title))
    .map((e) => ({ ...e, over: !e.allDay && (e.end ?? e.start ?? 0) <= t, on: !e.allDay && (e.start ?? 0) <= t && t < (e.end ?? e.start ?? 0) }));

  const empty = !events.length && !sections.length && !now.length;
  let next: Today["next"] = null;
  if (empty) {
    const ev = inp.events.filter((e) => e.day > day).sort((a, b) => a.day.localeCompare(b.day) || (a.start ?? 0) - (b.start ?? 0))[0];
    if (ev) {
      const at = ev.start ?? momentAt(ev.day, "00:00");
      const when = ev.day === addDays(day, 1) ? "Tomorrow" : dayText(ev.day).split(",")[0];
      next = { at, day: ev.day, text: `${when} · ${ev.title}${ev.allDay || ev.start === null ? "" : `, ${hour(ev.start)}`}` };
    }
    for (const list of inp.lists) {
      for (const e of list.entries) {
        if (e.from < end || e.level === "board" || (next && e.from >= next.at)) continue;
        const d = dayOf(e.from);
        next = { at: e.from, day: d, text: `${d === addDays(day, 1) ? "Tomorrow" : dayText(d).split(",")[0]} · ${e.reason}` };
      }
    }
  }

  return { day, title: `Today · ${dayText(day)}`, now, events, sections, weather: inp.signals["weather.hours"]?.data ?? null, empty, next };
}
