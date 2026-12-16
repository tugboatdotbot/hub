// Turns a calendar file (.ics) into plain dated events in the wall's own time.
//
// The hard parts (repeats, exceptions, time zones the file defines) are done by ical.js, the reader
// Thunderbird uses, copied unchanged into vendor/. This file does three things around it:
//   1. Works out every moment itself, from the event's clock time and its zone's NAME, with Node's
//      built-in zone data. ical.js alone treats a zone the file names but doesn't define as the
//      wall's own time (some Outlook calendars do this), which is wrong by the difference.
//   2. Keeps only what the wall shows: a window of days, cancelled events dropped, text cleaned and cut.
//   3. Never trusts the file: one bad event is skipped and counted, not allowed to lose the rest.

import ICAL from "./vendor/ical.js";

/** One event on one date, as read from one file. */
export type FileEvent = {
  /** The event's own id in the file (UID). The same event in two people's calendars has the same one. */
  uid: string;
  allDay: boolean;
  /** Moments (ms). Both null when all day. */
  start: number | null;
  end: number | null;
  /** The first and last local day (YYYY-MM-DD) it is listed under. See daysOf() for the rule. */
  day: string;
  endDay: string;
  /** Text from outside, cleaned and cut. "" when the event has no title, or the calendar is private. */
  title: string;
  place: string | null;
};

export type ReadOptions = {
  /** Keep events that touch these local days, both included. */
  fromDay: string;
  toDay: string;
  /** The wall's time zone, as an IANA name ("America/New_York"). */
  zone: string;
  /** A private calendar: titles and places are dropped here, before anything else sees them. */
  busy?: boolean;
};

export type ReadResult = {
  events: FileEvent[];
  /** How many events the file holds in all (a repeating event counts once). */
  inFile: number;
  /** The calendar's own name, if the file gives one. Text from outside. */
  name: string | null;
  /** Zones the file names that couldn't be placed; that many kept events were read as the wall's time. */
  unplaced: { zones: string[]; events: number };
  /** Events that couldn't be read and were left out. */
  skipped: number;
  /** True when the file had more events in the window than Meadow keeps (MAX_KEPT). */
  cut: boolean;
};

/** The file isn't a calendar at all (a web page, nothing, something else). */
export class NotACalendar extends Error {
  constructor() { super("That isn't a calendar file."); }
}

export const TITLE_MAX = 200;
/** The most dated events kept from one calendar. A family calendar has a few hundred in the window. */
export const MAX_KEPT = 5000;
/** The most steps taken through one repeating event (a daily event since 1999 is about 10,000). */
const MAX_STEPS = 40_000;
const DAY = 86_400_000;

// ---------------------------------------------------------------------------------------------
// Time zones, from Node's own data
// ---------------------------------------------------------------------------------------------

/** Outlook's own names for zones, and the place each one means. */
export const OUTLOOK_ZONES: Record<string, string> = {
  "Dateline Standard Time": "Etc/GMT+12", "UTC-11": "Etc/GMT+11", "Aleutian Standard Time": "America/Adak",
  "Hawaiian Standard Time": "Pacific/Honolulu", "Alaskan Standard Time": "America/Anchorage",
  "Pacific Standard Time": "America/Los_Angeles", "Pacific Standard Time (Mexico)": "America/Tijuana",
  "US Mountain Standard Time": "America/Phoenix", "Mountain Standard Time": "America/Denver",
  "Mountain Standard Time (Mexico)": "America/Mazatlan", "Central Standard Time": "America/Chicago",
  "Central Standard Time (Mexico)": "America/Mexico_City", "Canada Central Standard Time": "America/Regina",
  "Central America Standard Time": "America/Guatemala", "Eastern Standard Time": "America/New_York",
  "US Eastern Standard Time": "America/Indiana/Indianapolis", "SA Pacific Standard Time": "America/Bogota",
  "Atlantic Standard Time": "America/Halifax", "Venezuela Standard Time": "America/Caracas",
  "SA Western Standard Time": "America/La_Paz", "Newfoundland Standard Time": "America/St_Johns",
  "E. South America Standard Time": "America/Sao_Paulo", "Argentina Standard Time": "America/Argentina/Buenos_Aires",
  "SA Eastern Standard Time": "America/Cayenne", "Pacific SA Standard Time": "America/Santiago",
  "Greenland Standard Time": "America/Godthab", "Azores Standard Time": "Atlantic/Azores",
  "Cape Verde Standard Time": "Atlantic/Cape_Verde", "UTC": "Etc/UTC", "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik", "Morocco Standard Time": "Africa/Casablanca",
  "W. Europe Standard Time": "Europe/Berlin", "Central Europe Standard Time": "Europe/Budapest",
  "Romance Standard Time": "Europe/Paris", "Central European Standard Time": "Europe/Warsaw",
  "W. Central Africa Standard Time": "Africa/Lagos", "GTB Standard Time": "Europe/Bucharest",
  "E. Europe Standard Time": "Europe/Chisinau", "FLE Standard Time": "Europe/Kiev",
  "Egypt Standard Time": "Africa/Cairo", "South Africa Standard Time": "Africa/Johannesburg",
  "Israel Standard Time": "Asia/Jerusalem", "Jordan Standard Time": "Asia/Amman",
  "Middle East Standard Time": "Asia/Beirut", "Turkey Standard Time": "Europe/Istanbul",
  "Arabic Standard Time": "Asia/Baghdad", "Arab Standard Time": "Asia/Riyadh",
  "Russian Standard Time": "Europe/Moscow", "E. Africa Standard Time": "Africa/Nairobi",
  "Iran Standard Time": "Asia/Tehran", "Arabian Standard Time": "Asia/Dubai",
  "Azerbaijan Standard Time": "Asia/Baku", "Georgian Standard Time": "Asia/Tbilisi",
  "Caucasus Standard Time": "Asia/Yerevan", "Afghanistan Standard Time": "Asia/Kabul",
  "West Asia Standard Time": "Asia/Tashkent", "Pakistan Standard Time": "Asia/Karachi",
  "India Standard Time": "Asia/Kolkata", "Sri Lanka Standard Time": "Asia/Colombo",
  "Nepal Standard Time": "Asia/Kathmandu", "Central Asia Standard Time": "Asia/Almaty",
  "Bangladesh Standard Time": "Asia/Dhaka", "Myanmar Standard Time": "Asia/Rangoon",
  "SE Asia Standard Time": "Asia/Bangkok", "China Standard Time": "Asia/Shanghai",
  "Singapore Standard Time": "Asia/Singapore", "W. Australia Standard Time": "Australia/Perth",
  "Taipei Standard Time": "Asia/Taipei", "Tokyo Standard Time": "Asia/Tokyo",
  "Korea Standard Time": "Asia/Seoul", "Cen. Australia Standard Time": "Australia/Adelaide",
  "AUS Central Standard Time": "Australia/Darwin", "E. Australia Standard Time": "Australia/Brisbane",
  "AUS Eastern Standard Time": "Australia/Sydney", "Tasmania Standard Time": "Australia/Hobart",
  "West Pacific Standard Time": "Pacific/Port_Moresby", "Central Pacific Standard Time": "Pacific/Guadalcanal",
  "New Zealand Standard Time": "Pacific/Auckland", "Fiji Standard Time": "Pacific/Fiji",
  "Tonga Standard Time": "Pacific/Tongatapu", "Samoa Standard Time": "Pacific/Apia",
};
const OUTLOOK_LOWER = new Map(Object.entries(OUTLOOK_ZONES).map(([k, v]) => [k.toLowerCase(), v]));

const formats = new Map<string, Intl.DateTimeFormat | null>();
function formatFor(zone: string): Intl.DateTimeFormat | null {
  let f = formats.get(zone);
  if (f === undefined) {
    try {
      f = new Intl.DateTimeFormat("en-US", {
        timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
      });
    } catch {
      f = null; // Node doesn't know a zone by this name
    }
    formats.set(zone, f);
  }
  return f;
}

/** True when Node's zone data knows this name. */
export function knownZone(zone: string): boolean {
  return Boolean(zone) && formatFor(zone) !== null;
}

/** This computer's own zone, which is the wall's unless the brain says otherwise. */
export function systemZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

const placed = new Map<string, string | null>();
/**
 * The zone a file's zone name means, or null when it can't be placed. Knows the standard names
 * ("Europe/Berlin"), Outlook's ("W. Europe Standard Time"), and the long forms some programs
 * write ("/mozilla.org/20070129_1/Europe/Berlin").
 */
export function placeZone(name: string): string | null {
  const key = String(name).trim().replace(/^"+|"+$/g, "");
  if (!key || key.length > 120) return null;
  let z = placed.get(key);
  if (z !== undefined) return z;
  z = null;
  const outlook = OUTLOOK_LOWER.get(key.toLowerCase());
  if (outlook && knownZone(outlook)) z = outlook;
  else if (/^[A-Za-z0-9_+\-/]+$/.test(key) && knownZone(key)) z = key;
  else if (key.includes("/")) {
    const parts = key.split("/").filter(Boolean);
    for (const n of [3, 2]) {
      const tail = parts.slice(-n).join("/");
      if (parts.length > n && /^[A-Za-z0-9_+\-/]+$/.test(tail) && knownZone(tail)) { z = tail; break; }
    }
  }
  if (placed.size < 2000) placed.set(key, z);
  return z;
}

export type Clock = { y: number; mo: number; d: number; h: number; mi: number; s: number };

/** The date and clock time a moment has in a zone. `mo` is 1 to 12. */
export function clockIn(zone: string, t: number): Clock {
  const f = formatFor(zone);
  if (!f) throw new Error(`Unknown time zone: ${zone}`);
  // "12/11/2026, 09:00:00"
  const m = /(\d+)\/(\d+)\/(-?\d+), (\d+):(\d+):(\d+)/.exec(f.format(t));
  if (!m) throw new Error("Couldn't read a date.");
  return { y: +m[3], mo: +m[1], d: +m[2], h: +m[4] % 24, mi: +m[5], s: +m[6] };
}

function offsetAt(zone: string, t: number): number {
  const c = clockIn(zone, t);
  return Date.UTC(c.y, c.mo - 1, c.d, c.h, c.mi, c.s) - Math.floor(t / 1000) * 1000;
}

/**
 * The moment a clock time in a zone means. A time that doesn't exist (the hour skipped when
 * clocks go forward) is moved on by that hour.
 */
export function momentOf(zone: string, y: number, mo: number, d: number, h = 0, mi = 0, s = 0): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const first = offsetAt(zone, guess);
  const t = guess - first;
  const second = offsetAt(zone, t);
  if (second === first) return t;
  const other = guess - second;
  return offsetAt(zone, other) === second ? other : t; // neither fits: the skipped hour
}

const two = (n: number): string => String(n).padStart(2, "0");
export function dayText(y: number, mo: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${two(mo)}-${two(d)}`;
}

/** The local day (YYYY-MM-DD) a moment falls on in a zone. */
export function dayIn(zone: string, t: number): string {
  const c = clockIn(zone, t);
  return dayText(c.y, c.mo, c.d);
}

/** A day some days later (or earlier). Days are plain dates, so clock changes can't shift them. */
export function addDays(day: string, n: number): string {
  const [y, mo, d] = day.split("-").map(Number);
  const x = new Date(Date.UTC(y, mo - 1, d + n));
  return dayText(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate());
}

export function isDay(x: unknown): x is string {
  if (typeof x !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
  return addDays(x, 0) === x;
}

/** Midnight at the start of a local day, as a moment. */
export function startOfDayIn(zone: string, day: string): number {
  const [y, mo, d] = day.split("-").map(Number);
  return momentOf(zone, y, mo, d);
}

// ---------------------------------------------------------------------------------------------
// Text from outside
// ---------------------------------------------------------------------------------------------

/**
 * A title or place, made safe to store and show as text: one line, no control or
 * direction-flipping characters, cut at `max` characters. It is still only ever text.
 */
export function cleanText(x: unknown, max = TITLE_MAX): string {
  if (typeof x !== "string") return "";
  const s = x
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
    .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const letters = Array.from(s);
  return letters.length > max ? letters.slice(0, max - 1).join("").trimEnd() + "…" : s;
}

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

type Time = any; // ICAL.Time
type Comp = any; // ICAL.Component

/** Read a calendar file. Throws NotACalendar when it isn't one. */
export function readCalendar(text: string, opts: ReadOptions): ReadResult {
  if (!knownZone(opts.zone)) throw new Error(`Unknown time zone for the wall: ${opts.zone}`);
  const src = String(text).replace(/^\ufeff/, "").trimStart();
  if (!/^BEGIN:VCALENDAR/i.test(src)) throw new NotACalendar();

  let skipped = 0;
  let roots: Comp[];
  try {
    roots = components(ICAL.parse(src));
  } catch {
    // One broken line stops ical.js. Try again event by event, and leave out the broken ones.
    // (Not for a file that stops partway: keeping half of it would quietly lose the rest.)
    if (!/^END:VCALENDAR\s*$/im.test(src)) throw new NotACalendar();
    const mended = mend(src);
    skipped += mended.dropped;
    try {
      roots = components(ICAL.parse(mended.text));
    } catch {
      throw new NotACalendar();
    }
  }
  roots = roots.filter((r) => r.name === "vcalendar");
  if (!roots.length) throw new NotACalendar();

  const out = new Map<string, FileEvent>();
  const unplacedZones = new Set<string>();
  let unplacedEvents = 0;
  let inFile = 0;
  let name: string | null = null;
  let cut = false;

  for (const root of roots) {
    name ??= cleanText(root.getFirstPropertyValue("x-wr-calname"), 60) || null;

    // Group by the event's id: a repeating event and its changed dates share one.
    const groups = new Map<string, { main: Comp | null; changed: Comp[] }>();
    const nameless = new Map<string, number>();
    for (const c of root.getAllSubcomponents("vevent")) {
      let uid = textOf(c, "uid");
      if (!uid) {
        const when = String(c.getFirstPropertyValue("dtstart") ?? "");
        const n = (nameless.get(when) ?? 0) + 1;
        nameless.set(when, n);
        uid = `no-id ${when} ${n}`;
      }
      let g = groups.get(uid);
      if (!g) groups.set(uid, (g = { main: null, changed: [] }));
      if (c.hasProperty("recurrence-id")) g.changed.push(c);
      else if (!g.main || sequence(c) >= sequence(g.main)) g.main = c; // a newer copy of the same event wins
    }
    inFile += groups.size;

    for (const [uid, g] of groups) {
      let flag: string | null = null; // the zone name the last moment() couldn't place

      const moment = (t: Time, tzid: string | null): number => {
        if (t.zone === ICAL.Timezone.utcTimezone) return Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second);
        let zone = opts.zone; // no zone named: the wall's own clock ("floating")
        if (tzid) {
          const z = placeZone(tzid);
          if (z) zone = z;
          else if (t.zone && t.zone !== ICAL.Timezone.localTimezone) return t.toUnixTime() * 1000; // the file defines it
          else flag = tzid;
        }
        return momentOf(zone, t.year, t.month, t.day, t.hour, t.minute, t.second);
      };

      /** One dated event from its start and end as moments or dates. */
      const keep = (item: Comp, a: Span): void => {
        const days = daysOf(a, opts.zone);
        if (days.endDay < opts.fromDay || days.day > opts.toDay) return;
        const key = `${uid}\n${a.allDay ? days.day : a.start}`;
        if (out.has(key)) return;
        if (out.size >= MAX_KEPT) { cut = true; return; }
        if (a.unplaced) { unplacedZones.add(cleanText(a.unplaced, 60)); unplacedEvents++; }
        const title = opts.busy ? "" : cleanText(item.getFirstPropertyValue("summary"));
        const place = opts.busy ? null : cleanText(item.getFirstPropertyValue("location")) || null;
        out.set(key, { uid, allDay: a.allDay, start: a.allDay ? null : a.start, end: a.allDay ? null : a.end, ...days, title, place });
      };

      /** The span of an event that carries its own start and end. */
      const spanOf = (c: Comp): Span | null => {
        const ev = new ICAL.Event(c, { exceptions: [], strictExceptions: true });
        const s: Time = ev.startDate, e: Time = ev.endDate;
        if (!s) return null;
        flag = null;
        const tzS = zoneName(c, "dtstart"), tzE = zoneName(c, "dtend") ?? tzS;
        if (s.isDate || outlookAllDay(c, s, e)) {
          const first = dayText(s.year, s.month, s.day);
          const after = e ? dayText(e.year, e.month, e.day) : addDays(first, 1);
          return { allDay: true, start: 0, end: 0, firstDay: first, lastDay: after > first ? addDays(after, -1) : first };
        }
        const start = moment(s, tzS);
        const end = e && !e.isDate ? Math.max(start, moment(e, tzE)) : start;
        return { allDay: false, start, end, firstDay: "", lastDay: "", unplaced: flag };
      };

      try {
        const main = g.main;
        if (!main) {
          // Changed dates of a repeating event whose main entry isn't in this file (an invitation
          // to one date of someone else's series). Each stands alone.
          for (const c of g.changed) {
            if (cancelled(c)) continue;
            const a = spanOf(c);
            if (a) keep(c, a);
          }
        } else if (!cancelled(main)) {
          const ev = new ICAL.Event(main, { exceptions: g.changed, strictExceptions: true });
          if (!ev.isRecurring()) {
            const a = spanOf(main);
            if (a) keep(main, a);
          } else {
            const base = spanOf(main);
            if (base) {
              const tz = zoneName(main, "dtstart");
              mendUntil(main, tz ? placeZone(tz) ?? opts.zone : opts.zone);
              const length = base.allDay ? dayGap(base.firstDay, base.lastDay) * DAY : base.end - base.start;
              const fromRough = Date.parse(opts.fromDay) - Math.max(32 * DAY, length + 2 * DAY);
              const toRough = Date.parse(opts.toDay) + 3 * DAY;
              // An event with only a list of extra dates: its own start is the first date, and
              // ical.js leaves that one out.
              if (!main.hasProperty("rrule")) keep(main, base);
              const it = ev.iterator();
              for (let steps = 0; ; steps++) {
                // A rule so busy or so old that the window is never reached: left out, and counted.
                if (steps >= MAX_STEPS) { skipped++; break; }
                const next: Time = it.next();
                if (!next) break;
                const rough = Date.UTC(next.year, next.month - 1, next.day);
                if (rough > toRough) break;
                if (rough < fromRough) continue;
                const d = ev.getOccurrenceDetails(next);
                const item: Comp = d.item.component;
                if (item !== main) {
                  if (cancelled(item)) continue;
                  if (d.startDate === d.item.startDate) {
                    // This one date was changed: it carries its own times.
                    const a = spanOf(item);
                    if (a) keep(item, a);
                    continue;
                  }
                }
                // An ordinary date of the series (or one after a "this and all later" change).
                const s: Time = d.startDate;
                if (base.allDay || s.isDate) {
                  const first = dayText(s.year, s.month, s.day);
                  const lastDay = addDays(first, item === main ? dayGap(base.firstDay, base.lastDay) : spanDays(spanOf(item)));
                  keep(item, { allDay: true, start: 0, end: 0, firstDay: first, lastDay });
                } else {
                  const other = item === main ? base : spanOf(item);
                  const len = other && !other.allDay ? other.end - other.start : length;
                  flag = null;
                  const start = moment(s, zoneName(item, "dtstart"));
                  keep(item, { allDay: false, start, end: start + len, firstDay: "", lastDay: "", unplaced: flag });
                }
              }
            }
          }
        }
      } catch {
        skipped++;
      }
    }
  }

  const events = [...out.values()].sort(byTime);
  return { events, inFile, name, unplaced: { zones: [...unplacedZones].slice(0, 5), events: unplacedEvents }, skipped, cut };
}

/** An event's extent: moments when timed, first and last day when all day. */
export type Span = { allDay: boolean; start: number; end: number; firstDay: string; lastDay: string; unplaced?: string | null };

/**
 * The local days an event is listed under. All-day events: every day they cover. Timed events:
 * the day they start, and the following days too only when they last a day or longer, so a party
 * that ends at 1:00 AM isn't tomorrow's first event.
 */
export function daysOf(a: Span, zone: string): { day: string; endDay: string } {
  if (a.allDay) return { day: a.firstDay, endDay: a.lastDay };
  const day = dayIn(zone, a.start);
  const endDay = a.end - a.start >= DAY ? dayIn(zone, a.end - 1) : day;
  return { day, endDay: endDay < day ? day : endDay };
}

export function byTime(a: FileEvent, b: FileEvent): number {
  if (a.day !== b.day) return a.day < b.day ? -1 : 1;
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  return (a.start ?? 0) - (b.start ?? 0) || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0) || (a.uid < b.uid ? -1 : 1);
}

function dayGap(first: string, last: string): number {
  return Math.round((Date.parse(last) - Date.parse(first)) / DAY);
}

function spanDays(a: Span | null): number {
  return a && a.allDay ? dayGap(a.firstDay, a.lastDay) : 0;
}

function components(jcal: unknown): Comp[] {
  if (!Array.isArray(jcal)) throw new NotACalendar();
  const list: unknown[] = typeof jcal[0] === "string" ? [jcal] : jcal;
  return list.map((x) => {
    if (!Array.isArray(x)) throw new NotACalendar();
    return new ICAL.Component(x);
  });
}

function textOf(c: Comp, prop: string): string {
  const v = c.getFirstPropertyValue(prop);
  return typeof v === "string" ? v : v == null ? "" : String(v);
}

function sequence(c: Comp): number {
  const n = Number(c.getFirstPropertyValue("sequence"));
  return Number.isFinite(n) ? n : 0;
}

function cancelled(c: Comp): boolean {
  return textOf(c, "status").toUpperCase() === "CANCELLED";
}

function zoneName(c: Comp, prop: string): string | null {
  const p = c.getFirstProperty(prop);
  const z = p ? p.getParameter("tzid") : null;
  return typeof z === "string" && z ? z : null;
}

/** Outlook sometimes writes an all-day event as midnight to midnight, with a flag saying so. */
function outlookAllDay(c: Comp, s: Time, e: Time | null): boolean {
  if (textOf(c, "x-microsoft-cdo-alldayevent").toUpperCase() !== "TRUE") return false;
  const midnight = (t: Time): boolean => !t.isDate && t.hour === 0 && t.minute === 0 && t.second === 0;
  return midnight(s) && (!e || midnight(e));
}

/**
 * "Repeats until" is written in world time (UTC). When ical.js doesn't know the event's zone it
 * compares that against the event's clock time as if they were the same thing, and can drop the
 * last date. So rewrite the "until" as clock time in the event's zone. (Changes only the copy in
 * memory.)
 */
function mendUntil(main: Comp, zone: string): void {
  const s: Time = main.getFirstPropertyValue("dtstart");
  if (!s || s.isDate || s.zone !== ICAL.Timezone.localTimezone) return;
  for (const p of main.getAllProperties("rrule")) {
    const rule = p.getFirstValue();
    const u: Time = rule?.until;
    if (!u || u.isDate || u.zone !== ICAL.Timezone.utcTimezone) continue;
    const c = clockIn(zone, Date.UTC(u.year, u.month - 1, u.day, u.hour, u.minute, u.second));
    rule.until = ICAL.Time.fromData({ year: c.y, month: c.mo, day: c.d, hour: c.h, minute: c.mi, second: c.s, isDate: false });
  }
}

/** Rebuild a file from the events that can each be read on their own. */
function mend(src: string): { text: string; dropped: number } {
  const lines = src.replace(/\r\n?/g, "\n");
  const zones = lines.match(/^BEGIN:VTIMEZONE$[\s\S]*?^END:VTIMEZONE$/gim) ?? [];
  const blocks = lines.match(/^BEGIN:VEVENT$[\s\S]*?^END:VEVENT$/gim) ?? [];
  const head = "BEGIN:VCALENDAR\nVERSION:2.0\n";
  const good: string[] = [];
  let dropped = 0;
  for (const b of blocks) {
    try {
      ICAL.parse(`${head}${b}\nEND:VCALENDAR`);
      good.push(b);
    } catch {
      dropped++;
    }
  }
  const safeZones = zones.filter((z) => {
    try { ICAL.parse(`${head}${z}\nEND:VCALENDAR`); return true; } catch { return false; }
  });
  return { text: `${head}${safeZones.join("\n")}\n${good.join("\n")}\nEND:VCALENDAR`, dropped };
}
