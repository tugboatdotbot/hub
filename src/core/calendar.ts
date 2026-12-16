// The household's calendars: asking each sharing link for its file, keeping what it says, and
// answering "what's on between these days" from what was kept, so the wall works with no network.
//
// This file needs nothing else of Meadow's. It is handed the open database, a clock, a way to
// fetch, and the household's people, and it makes its own two tables. The brain calls
// openCalendars() once at start and start() to begin the 15-minute reads.
//
// Two promises are kept here and nowhere else:
//   - A calendar's link is a secret. It goes into the database and out to the calendar's provider.
//     Nothing this file gives back (a list, a reply, an error) ever carries it, only its last six
//     characters.
//   - A private calendar ("Busy") never has its titles or places stored: they are dropped while the
//     file is read (ics.ts), before anything is written.

import { appointmentEvents, changeAppointment, createAppointments, hasAppointments } from "./appointments.ts";
import type { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { hostname, networkInterfaces } from "node:os";
import { now as meadowNow } from "./clock.ts";
import {
  readCalendar, NotACalendar, addDays, cleanText, clockIn, dayIn, dayText, isDay, knownZone, momentOf, systemZone,
  type FileEvent, type ReadResult,
} from "./ics.ts";

type DB = DatabaseSync;

/** The numbers on the calendar page, in one place. */
export const CALENDAR_RULES = {
  /** The most calendars a household can link. */
  most: 12,
  /** How often each calendar is asked for again. */
  everyMs: 15 * 60_000,
  /** "Refresh now" does something at most this often. */
  refreshNowGapMs: 60_000,
  /** How long a provider has to answer. */
  answerMs: 15_000,
  /** The biggest calendar file read. */
  biggestBytes: 5 * 1024 * 1024,
  /** How many times an address may pass Meadow along to another. */
  redirects: 3,
  /** What is kept: from the first day of last month to the last day of the fourth month ahead. */
  monthsBack: 1,
  monthsAhead: 4,
  /** After this long without a successful read, the wall says so. */
  oldAfterMs: 2 * 3_600_000,
  /** The most days one request for events may span. */
  mostDaysAsked: 93,
};

const DAY = 86_400_000;
const OWN = "That address is this Meadow itself. Paste the calendar's sharing link.";
const NOT_A_CALENDAR = "That address didn't give a calendar. In Google it's the one called Secret address in iCal format.";

/** A person of the household, as the calendar needs them. `color` is a place in the kit's palette, 1 to 8. */
export type Person = { id: string; name: string; color: number };

/** What a settings page sends to add a calendar. */
export type CalendarInput = {
  name: string;
  /** The sharing link. Kept by the brain and never given back. */
  link: string;
  /** Whose it is: person ids. Empty (or left out) means everyone. */
  who?: string[];
  /** Show only "Busy": titles and places are never stored. Off to start with. */
  busy?: boolean;
  /** Names in titles ("Mia: dentist" is Mia's). Only matters when the calendar isn't one person's. On to start with. */
  names?: boolean;
  /** Shown and read, or switched off. On to start with. */
  on?: boolean;
};

/** A calendar as any page may see it. There is no link in here, only its end. */
export type CalendarInfo = {
  id: string;
  name: string;
  /** "…" and the link's last six characters. Sent back in place of the link, it means "keep the link". */
  linkEnd: string;
  /** Where the link leads, in words: "“Family” from Google Calendar", or "the link to “School”". Never any of the link. */
  linkFrom: string;
  who: string[];
  /** The palette places of the people in `who`, in order (0 for someone who was removed). Empty: everyone, the ink color. */
  colors: number[];
  on: boolean;
  busy: boolean;
  names: boolean;
  /** When it was last read successfully, and last tried. */
  readAt: number | null;
  triedAt: number | null;
  /** What went wrong on the last try, in plain words. Null when the last try worked. */
  error: string | null;
  /** When it started failing. Null while it works. */
  failingSince: number | null;
  /** How many dated events are kept from it. */
  events: number;
  /** Events whose time zone couldn't be placed; they are shown as the wall's own time. */
  unplaced: { zones: string[]; events: number };
  /** One line for its row in Settings: "Updated 4 minutes ago", or the last error. */
  line: string;
  /** More to say on its row, if anything (an unknown time zone, events that couldn't be read). */
  notes: string[];
};

/** What a first read found, for "214 events. Next: Dentist, tomorrow 8:30 AM." */
export type Found = {
  /** Dated events kept, a repeating event counted once per date. */
  events: number;
  /** Events in the file (a repeating event counts once). */
  inFile: number;
  /** The calendar's own name from the file, to offer as its name. Text from outside. */
  name: string | null;
  next: { title: string; day: string; start: number | null; allDay: boolean } | null;
  /** The sentence to show. */
  text: string;
};

/** An event as a page gets it. All text in it came from outside and is only ever text. */
export type WallEvent = {
  local?: boolean;
  time?: string;
  minutes?: number;
  revision?: number;
  /** The same for the same event on the same date, whichever calendars carry it. */
  id: string;
  /** The local day this entry is listed under (YYYY-MM-DD). An event over several days comes once per day. */
  day: string;
  /** The first and last day the whole event is listed under. */
  firstDay: string;
  lastDay: string;
  /** Moments (ms). Null when all day. */
  start: number | null;
  end: number | null;
  allDay: boolean;
  /** "Busy" when the calendar is private or the event has no title. */
  title: string;
  place: string | null;
  /** True when only "Busy" is known. */
  busy: boolean;
  /** Person ids. Empty means everyone. */
  who: string[];
  /** Palette places, one per person in `who` (0 for someone who was removed). Empty: the ink color. */
  colors: number[];
  /** The calendars that carry it. */
  calendars: string[];
};

export type RefreshReport = {
  /** False when "Refresh now" was asked again within a minute: nothing was fetched. */
  refreshed: boolean;
  /** When it may be asked again. */
  againAt: number;
  calendars: CalendarInfo[];
};

export type CalendarFetch = (
  url: string,
  init: { headers: Record<string, string>; redirect: "manual"; signal: AbortSignal },
) => Promise<Response>;

export type CalendarDeps = {
  /** The open database (node:sqlite). The calendar makes its own tables in it. */
  db: DB;
  /** Meadow's clock. Left out: src/core/clock.ts. */
  now?: () => number;
  /** How to ask an address. Left out: the real network (httpFetch). Tests hand in saved files. */
  fetch?: CalendarFetch;
  /** The household's people, asked each time they are needed. Left out: nobody. */
  people?: () => Person[];
  /** The wall's time zone, an IANA name. Left out: this computer's. */
  zone?: string;
  /** Called after anything a page could see has changed: "events", "calendars" (the list) or "status" (read times, errors). */
  onChange?: (what: "events" | "calendars" | "status") => void;
  /** How long a provider has to answer. Left out: 15 seconds. */
  answerMs?: number;
};

/** Something the household asked for that can't be done, said in plain words. Safe to show. */
export class CalendarRefusal extends Error {
  status = 400;
}

// ---------------------------------------------------------------------------------------------
// The tables
// ---------------------------------------------------------------------------------------------

/** Make the calendar's tables if they aren't there. Safe to call at every start. */
export function makeCalendarTables(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS calendars (
      id TEXT PRIMARY KEY, position INTEGER NOT NULL, name TEXT NOT NULL,
      link TEXT NOT NULL,                              -- the secret; never leaves the brain
      who TEXT NOT NULL DEFAULT '[]',                  -- person ids as JSON; [] means everyone
      busy INTEGER NOT NULL DEFAULT 0, names INTEGER NOT NULL DEFAULT 1, is_on INTEGER NOT NULL DEFAULT 1,
      read_at INTEGER, tried_at INTEGER, error TEXT, failing_since INTEGER,
      events INTEGER NOT NULL DEFAULT 0, unplaced TEXT NOT NULL DEFAULT '{"zones":[],"events":0}',
      skipped INTEGER NOT NULL DEFAULT 0, digest TEXT,
      file_name TEXT);                                 -- the name the calendar's file gives itself
    CREATE TABLE IF NOT EXISTS calendar_events (
      source TEXT NOT NULL, id TEXT NOT NULL,          -- which calendar; the event and which occurrence
      day TEXT NOT NULL, end_day TEXT NOT NULL,        -- the first and last local day it is listed under
      start INTEGER, "end" INTEGER,                    -- moments, or NULL when all day
      all_day INTEGER NOT NULL, title TEXT NOT NULL, place TEXT,   -- title '' means "Busy"
      PRIMARY KEY (source, id));
  `);
  // A table made to the page's first sketch has no end_day: add it.
  const cols = db.prepare("PRAGMA table_info(calendar_events)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "end_day")) {
    db.exec("ALTER TABLE calendar_events ADD COLUMN end_day TEXT NOT NULL DEFAULT ''; UPDATE calendar_events SET end_day = day;");
  }
  db.exec("CREATE INDEX IF NOT EXISTS calendar_events_days ON calendar_events (day, end_day)");
  // Nor does it keep the name a calendar's file gives itself.
  const calCols = db.prepare("PRAGMA table_info(calendars)").all() as { name: string }[];
  if (!calCols.some((c) => c.name === "file_name")) db.exec("ALTER TABLE calendars ADD COLUMN file_name TEXT");
}

type Row = {
  id: string; position: number; name: string; link: string; who: string[];
  busy: boolean; names: boolean; on: boolean;
  readAt: number | null; triedAt: number | null; error: string | null; failingSince: number | null;
  events: number; unplaced: { zones: string[]; events: number }; skipped: number; digest: string | null;
  fileName: string | null;
};

type Settings = { name: string; link: string; who: string[]; busy: boolean; names: boolean; on: boolean };

/** Open the household's calendars. Makes the tables; fetches nothing until start(), tick() or a change. */
export function openCalendars(deps: CalendarDeps): Calendars {
  return new Calendars(deps);
}

export class Calendars {
  /** The wall's time zone. */
  readonly zone: string;
  /** Moves each time the events a page would get have changed. */
  revision: number;

  private db: DB;
  private now: () => number;
  private fetch: CalendarFetch;
  private people: () => Person[];
  private onChange: (what: "events" | "calendars" | "status") => void;
  private answerMs: number;
  private reading = new Map<string, Promise<void>>();
  private lastRefreshNow: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(deps: CalendarDeps) {
    this.db = deps.db;
    this.now = deps.now ?? meadowNow;
    this.fetch = deps.fetch ?? httpFetch;
    this.people = deps.people ?? (() => []);
    this.onChange = deps.onChange ?? (() => {});
    this.answerMs = deps.answerMs ?? CALENDAR_RULES.answerMs;
    this.zone = deps.zone ?? systemZone();
    if (!knownZone(this.zone)) throw new Error(`Unknown time zone for the wall: ${this.zone}`);
    makeCalendarTables(this.db);
    createAppointments(this.db);
    this.revision = Math.floor(this.now() / 1000); // differs after a restart, so pages ask again
  }

  // -------------------------------------------------------------------------------------------
  // The list of calendars
  // -------------------------------------------------------------------------------------------

  /** Every calendar, in the household's order, as a page may see it. No links. */
  list(): CalendarInfo[] {
    const t = this.now();
    const people = this.people();
    return this.rows().map((r) => this.info(r, t, people));
  }

  /** What went wrong with each calendar: the same list, for whoever only wants `error`, `line` and `notes`. */
  status(): CalendarInfo[] {
    return this.list();
  }

  hasLocal(){return hasAppointments(this.db);}
  changeLocal(input:Record<string,unknown>){
    const result=changeAppointment(this.db,input,this.zone,this.now());
    this.revision++;
    this.onChange("events");
    return result;
  }

  /**
   * What the state every screen gets carries for the calendar applet: each calendar's name,
   * color, on/off and last read; a counter that moves when events change; and the quiet line for
   * the bottom of a view.
   */
  state(): { calendars: { id: string; name: string; colors: number[]; on: boolean; readAt: number | null }[]; revision: number; line: string } {
    return {
      calendars: [
        ...this.list().map((c) => ({ id: c.id, name: c.name, colors: c.colors, on: c.on, readAt: c.readAt })),
        ...(this.hasLocal()?[{id:"hub",name:"Hub household",colors:[],on:true,readAt:null}]:[]),
      ],
      revision: this.revision,
      line: this.statusLine(),
    };
  }

  /**
   * Add a calendar. Reads the link at once: on success the calendar is saved with its events and
   * `found` says what was there; on failure nothing is saved and a CalendarRefusal says why.
   */
  async add(input: CalendarInput): Promise<{ calendar: CalendarInfo; found: Found }> {
    const out = await this.setAllInner(null, [{ ...input, id: undefined }]);
    const calendar = out.calendars[out.calendars.length - 1];
    return { calendar, found: out.found[calendar.id] };
  }

  /**
   * Change a calendar: any of name, link, who, busy, names, on. A new link is read first and
   * refused if it gives no calendar; the old link and its events then stay. Leave `link` out (or
   * send "" or the "…abc123" end a page was given) to keep the link.
   */
  async change(id: string, change: Partial<CalendarInput>): Promise<{ calendar: CalendarInfo; found: Found | null }> {
    if (!this.rows().some((r) => r.id === id)) throw new CalendarRefusal("That calendar isn't in the list any more.");
    const out = await this.setAllInner(id, [{ ...change, id }]);
    const calendar = out.calendars.find((c) => c.id === id)!;
    return { calendar, found: out.found[id] ?? null };
  }

  /** Remove a calendar and everything kept from it. */
  remove(id: string): CalendarInfo[] {
    const had = this.rows().some((r) => r.id === id);
    this.step(() => {
      this.db.prepare("DELETE FROM calendar_events WHERE source = ?").run(id);
      this.db.prepare("DELETE FROM calendars WHERE id = ?").run(id);
    });
    if (had) { this.revision++; this.onChange("calendars"); this.onChange("events"); }
    return this.list();
  }

  /**
   * The whole list at once, as `settings.set` with `calendars` sends it. An entry with a known
   * `id` is changed (link left out, "" or its "…abc123" end: the link is kept); an entry without
   * one is added; a calendar that isn't in the list is removed; the list's order becomes the
   * order. New links are all read first: if any is refused, nothing at all is changed.
   */
  async setAll(list: (Partial<CalendarInput> & { id?: string })[]): Promise<{ calendars: CalendarInfo[]; found: Record<string, Found> }> {
    if (!Array.isArray(list)) throw new CalendarRefusal("Send the calendars as a list.");
    return this.setAllInner("all", list);
  }

  /** scope: null = add these; an id = change that one; "all" = this is the whole list. */
  private async setAllInner(
    scope: string | null,
    list: (Partial<CalendarInput> & { id?: string })[],
  ): Promise<{ calendars: CalendarInfo[]; found: Record<string, Found> }> {
    const before = this.rows();
    const byId = new Map(before.map((r) => [r.id, r]));
    const people = this.people();

    // 1. Check everything that can be checked without the network.
    type Plan = { id: string; old: Row | null; next: Settings; read: boolean };
    const plans: Plan[] = [];
    const seen = new Set<string>();
    for (const entry of list) {
      if (!entry || typeof entry !== "object") throw new CalendarRefusal("Each calendar needs a name and a link.");
      const old = typeof entry.id === "string" ? byId.get(entry.id) ?? null : null;
      if (entry.id != null && !old) throw new CalendarRefusal("That calendar isn't in the list any more.");
      if (old && seen.has(old.id)) throw new CalendarRefusal("The same calendar is in the list twice.");
      if (old) seen.add(old.id);
      const next = checkSettings(entry, old, people);
      const read = !old || next.link !== old.link;
      if (read && [...before, ...plans.map((p) => ({ id: p.id, link: p.next.link }))].some((r) => r.link === next.link && r.id !== old?.id)) {
        throw new CalendarRefusal("That calendar is already in the list.");
      }
      plans.push({ id: old?.id ?? `cal-${randomBytes(5).toString("hex")}`, old, next, read });
    }
    const kept = scope === "all" ? plans.length : before.length + plans.filter((p) => !p.old).length;
    if (kept > CALENDAR_RULES.most) {
      throw new CalendarRefusal(`Meadow shows up to ${CALENDAR_RULES.most} calendars. Remove one to add another.`);
    }

    // 2. Read every new link. Any refusal stops here, with nothing changed.
    const t = this.now();
    const reads = new Map<string, ReadResult>();
    await Promise.all(plans.filter((p) => p.read).map(async (p) => {
      try {
        reads.set(p.id, await this.read(p.next.link, p.next.busy, t));
      } catch (e) {
        const why = e instanceof CalendarRefusal ? e.message : "That calendar couldn't be read.";
        throw new CalendarRefusal(plans.filter((x) => x.read).length > 1 ? `${p.next.name}: ${why}` : why);
      }
    }));

    // 3. Save it all in one step.
    const again: string[] = []; // calendars that need a read afterwards (switched on, or no longer private)
    let eventsChanged = false;
    this.step(() => {
      if (scope === "all") {
        for (const r of before) {
          if (seen.has(r.id)) continue;
          this.db.prepare("DELETE FROM calendar_events WHERE source = ?").run(r.id);
          this.db.prepare("DELETE FROM calendars WHERE id = ?").run(r.id);
          eventsChanged = true;
        }
      }
      let position = scope === "all" ? 0 : before.reduce((m, r) => Math.max(m, r.position + 1), 0);
      for (const p of plans) {
        const n = p.next;
        const args = [n.name, n.link, JSON.stringify(n.who), n.busy ? 1 : 0, n.names ? 1 : 0, n.on ? 1 : 0];
        if (p.old) {
          this.db.prepare("UPDATE calendars SET name = ?, link = ?, who = ?, busy = ?, names = ?, is_on = ? WHERE id = ?").run(...args, p.id);
          if (scope === "all") this.db.prepare("UPDATE calendars SET position = ? WHERE id = ?").run(position++, p.id);
          if (n.busy && !p.old.busy) {
            // Now private: what was stored of its titles and places goes at once.
            this.db.prepare("UPDATE calendar_events SET title = '', place = NULL WHERE source = ?").run(p.id);
            this.db.prepare("UPDATE calendars SET digest = NULL WHERE id = ?").run(p.id);
          }
          if (!p.read && ((!n.busy && p.old.busy) || (n.on && !p.old.on))) again.push(p.id);
          if (n.on !== p.old.on || n.busy !== p.old.busy || n.names !== p.old.names || JSON.stringify(n.who) !== JSON.stringify(p.old.who)) eventsChanged = true;
        } else {
          this.db.prepare("INSERT INTO calendars (name, link, who, busy, names, is_on, id, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(...args, p.id, position++);
        }
        const result = reads.get(p.id);
        if (result) { this.keep(p.id, result, t); eventsChanged = true; }
      }
    });
    if (eventsChanged) { this.revision++; this.onChange("events"); }
    this.onChange("calendars");

    // 4. A calendar switched back on, or no longer private, is read now. If that fails the change
    //    still stands: its line says what went wrong, and the next read mends it.
    await Promise.all(again.map((id) => this.refreshOne(id)));

    const found: Record<string, Found> = {};
    for (const [id, result] of reads) found[id] = this.found(result, t);
    return { calendars: this.list(), found };
  }

  // -------------------------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------------------------

  /** The local day (YYYY-MM-DD) a moment falls on at the wall. Left out: today. */
  dayOf(t: number = this.now()): string {
    return dayIn(this.zone, t);
  }

  /** The days Meadow keeps events for, around now. */
  keptDays(t: number = this.now()): { fromDay: string; toDay: string } {
    const c = clockIn(this.zone, t);
    const first = new Date(Date.UTC(c.y, c.mo - 1 - CALENDAR_RULES.monthsBack, 1));
    const last = new Date(Date.UTC(c.y, c.mo + CALENDAR_RULES.monthsAhead, 0));
    return {
      fromDay: dayText(first.getUTCFullYear(), first.getUTCMonth() + 1, first.getUTCDate()),
      toDay: dayText(last.getUTCFullYear(), last.getUTCMonth() + 1, last.getUTCDate()),
    };
  }

  /**
   * Events between two local days, both included, at most 93 days apart, from what was kept (no
   * network). In order: by day, all-day first, then by start. An event in two calendars comes
   * once. An event over several days comes once per day it is listed under.
   */
  eventsBetween(from: string, to: string): WallEvent[] {
    if (!isDay(from) || !isDay(to) || to < from) throw new CalendarRefusal("Ask for days like 2027-03-08, the first no later than the last.");
    if ((Date.parse(to) - Date.parse(from)) / DAY > CALENDAR_RULES.mostDaysAsked) {
      throw new CalendarRefusal(`Ask for at most ${CALENDAR_RULES.mostDaysAsked} days at a time.`);
    }
    const people = this.people();
    const calendars = new Map(this.rows().filter((r) => r.on).map((r) => [r.id, r]));
    const rows = this.db.prepare(
      `SELECT e.source, e.id, e.day, e.end_day, e.start, e."end", e.all_day, e.title, e.place
       FROM calendar_events e JOIN calendars c ON c.id = e.source
       WHERE c.is_on = 1 AND e.day <= ? AND e.end_day >= ? ORDER BY c.position, e.id`,
    ).all(to, from) as { source: string; id: string; day: string; end_day: string; start: number | null; end: number | null; all_day: number; title: string; place: string | null }[];

    // One event, shown once: the same id and start in two calendars is one event, belonging to
    // everyone those calendars belong to. If either shows its title, the title shows.
    type Merged = Omit<WallEvent, "day" | "colors" | "busy"> & { everyone: boolean };
    const merged = new Map<string, Merged>();
    for (const r of rows) {
      const cal = calendars.get(r.source);
      if (!cal) continue;
      const who = this.whose(cal, r.title, people);
      const m = merged.get(r.id);
      if (!m) {
        merged.set(r.id, {
          id: r.id, firstDay: r.day, lastDay: r.end_day || r.day, start: r.start, end: r.end, allDay: Boolean(r.all_day),
          title: r.title, place: r.place, who: [...who], everyone: who.length === 0, calendars: [r.source],
        });
        continue;
      }
      m.calendars.push(r.source);
      if (who.length === 0) m.everyone = true;
      for (const p of who) if (!m.who.includes(p)) m.who.push(p);
      if (!m.title && r.title) { m.title = r.title; m.place = r.place; }
      else if (m.title && !m.place && r.place) m.place = r.place;
      if ((r.end_day || r.day) > m.lastDay) m.lastDay = r.end_day || r.day;
      if (r.end != null && (m.end == null || r.end > m.end)) m.end = r.end;
    }

    const color = new Map(people.map((p) => [p.id, p.color]));
    const out: WallEvent[] = appointmentEvents(this.db,from,to);
    for (const m of merged.values()) {
      const who = m.everyone ? [] : m.who;
      const event = {
        id: m.id, firstDay: m.firstDay, lastDay: m.lastDay, start: m.start, end: m.end, allDay: m.allDay,
        title: m.title || "Busy", place: m.title ? m.place : null, busy: !m.title,
        who, colors: who.map((p) => color.get(p) ?? 0), calendars: m.calendars,
      };
      const first = m.firstDay < from ? from : m.firstDay, last = m.lastDay > to ? to : m.lastDay;
      for (let day = first; day <= last; day = addDays(day, 1)) out.push({ ...event, day });
    }
    return out.sort((a, b) =>
      (a.day < b.day ? -1 : a.day > b.day ? 1 : 0) || Number(b.allDay) - Number(a.allDay) ||
      (a.start ?? 0) - (b.start ?? 0) || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0) || (a.id < b.id ? -1 : 1));
  }

  /** One day's events. */
  eventsOn(day: string): WallEvent[] {
    return this.eventsBetween(day, day);
  }

  /** Whose an event is: its calendar's people, or the person its title starts with. */
  private whose(cal: Row, title: string, people: Person[]): string[] {
    if (cal.who.length !== 1 && cal.names && !cal.busy && title) {
      const p = personInTitle(title, people);
      if (p) return [p.id];
    }
    return cal.who;
  }

  // -------------------------------------------------------------------------------------------
  // Fetching
  // -------------------------------------------------------------------------------------------

  /**
   * Begin the regular reads: now, and then every 15 minutes for each calendar that is on. The
   * timer doesn't keep the program alive. Call stop() at shutdown.
   */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), 60_000);
    this.timer.unref();
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Read every calendar that is on and hasn't been tried for 15 minutes. start() calls this once
   * a minute; the brain may call it from its own tick instead. Never throws: what goes wrong is
   * kept on each calendar's line.
   */
  async tick(): Promise<void> {
    const t = this.now();
    const due = this.rows().filter((r) => r.on && (r.triedAt == null || t - r.triedAt >= CALENDAR_RULES.everyMs || r.triedAt > t));
    await Promise.all(due.map((r) => this.refreshOne(r.id)));
  }

  /**
   * "Refresh now": read every calendar that is on, at once. Asked again within a minute it
   * fetches nothing and says when it may be asked again. Never throws for a calendar that fails.
   */
  async refreshNow(): Promise<RefreshReport> {
    const t = this.now();
    const last = this.lastRefreshNow;
    if (last != null && t >= last && t - last < CALENDAR_RULES.refreshNowGapMs) {
      return { refreshed: false, againAt: last + CALENDAR_RULES.refreshNowGapMs, calendars: this.list() };
    }
    this.lastRefreshNow = t;
    await Promise.all(this.rows().filter((r) => r.on).map((r) => this.refreshOne(r.id)));
    return { refreshed: true, againAt: t + CALENDAR_RULES.refreshNowGapMs, calendars: this.list() };
  }

  /**
   * Would "Refresh now" fetch anything if asked this moment, and when may it be asked again? The
   * brain's requests answer at once, so they ask this first and let refreshNow() run behind.
   */
  refreshNowDue(t: number = this.now()): { due: boolean; againAt: number } {
    const last = this.lastRefreshNow;
    if (last != null && t >= last && t - last < CALENDAR_RULES.refreshNowGapMs) return { due: false, againAt: last + CALENDAR_RULES.refreshNowGapMs };
    return { due: true, againAt: t + CALENDAR_RULES.refreshNowGapMs };
  }

  /** Read one calendar now. A failed read keeps what was saved and notes what went wrong. */
  refreshOne(id: string): Promise<void> {
    const going = this.reading.get(id);
    if (going) return going;
    const p = this.refreshInner(id).catch(() => {}).finally(() => this.reading.delete(id));
    this.reading.set(id, p);
    return p;
  }

  private async refreshInner(id: string, again = true): Promise<void> {
    const cal = this.rows().find((r) => r.id === id);
    if (!cal || !cal.on) return;
    const t = this.now();
    let result: ReadResult | null = null;
    let error: string | null = null;
    try {
      result = await this.read(cal.link, cal.busy, t);
    } catch (e) {
      error = e instanceof CalendarRefusal ? e.message : "That calendar couldn't be read.";
    }
    // The calendar may have been changed or removed while its provider was answering. Then this
    // answer is for a calendar that no longer is: drop it, and read once more as it is now.
    const nowCal = this.rows().find((r) => r.id === id);
    if (!nowCal) return;
    if (nowCal.link !== cal.link || nowCal.busy !== cal.busy) return again ? this.refreshInner(id, false) : undefined;
    if (result) {
      const good = result;
      let changed = false;
      this.step(() => { changed = this.keep(id, good, t); });
      if (changed) { this.revision++; this.onChange("events"); }
    } else {
      this.db.prepare("UPDATE calendars SET tried_at = ?, error = ?, failing_since = COALESCE(failing_since, ?) WHERE id = ?").run(t, error, t, id);
    }
    this.onChange("status");
  }

  /** Fetch a link and turn its file into dated events for the days Meadow keeps. */
  private async read(link: string, busy: boolean, t: number): Promise<ReadResult> {
    const text = await this.fetchText(link);
    if (!text.trim()) throw new CalendarRefusal("That address gave nothing back. Copy the calendar's link again.");
    try {
      return readCalendar(text, { ...this.keptDays(t), zone: this.zone, busy });
    } catch (e) {
      if (e instanceof NotACalendar) throw new CalendarRefusal(NOT_A_CALENDAR);
      throw new CalendarRefusal("That calendar couldn't be read.");
    }
  }

  /** Replace a calendar's rows in one step. Says whether what a page would get has changed. */
  private keep(id: string, result: ReadResult, t: number): boolean {
    const rows = result.events.map((e) => ({ ...e, id: eventId(e) }));
    const digest = createHash("sha1").update(JSON.stringify(rows.map((r) => [r.id, r.day, r.endDay, r.start, r.end, r.title, r.place]))).digest("hex");
    const old = this.db.prepare("SELECT digest FROM calendars WHERE id = ?").get(id) as { digest: string | null } | undefined;
    const changed = !old || old.digest !== digest;
    if (changed) {
      this.db.prepare("DELETE FROM calendar_events WHERE source = ?").run(id);
      const put = this.db.prepare(
        `INSERT OR IGNORE INTO calendar_events (source, id, day, end_day, start, "end", all_day, title, place) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rows) put.run(id, r.id, r.day, r.endDay, r.start, r.end, r.allDay ? 1 : 0, r.title, r.place);
    }
    this.db.prepare(
      "UPDATE calendars SET read_at = ?, tried_at = ?, error = NULL, failing_since = NULL, events = ?, unplaced = ?, skipped = ?, digest = ?, file_name = ? WHERE id = ?",
    ).run(t, t, rows.length, JSON.stringify(result.unplaced), result.skipped, digest, result.name, id);
    return changed;
  }

  /**
   * Ask an address for its file, as text. 15 seconds in all; 5 MB at most; three redirects at
   * most, each checked like the first address. Every way this can fail becomes a plain sentence
   * that never contains the address.
   */
  private async fetchText(link: string): Promise<string> {
    const signal = AbortSignal.timeout(this.answerMs);
    const slow = new CalendarRefusal("That address took too long to answer. Meadow will try again.");
    const init = { headers: { "User-Agent": "Meadow (household wall display)", Accept: "text/calendar, text/plain;q=0.8, */*;q=0.5" }, redirect: "manual" as const, signal };
    let url = link;
    for (let hop = 0; ; hop++) {
      url = checkLink(url);
      let res: Response;
      try {
        res = await orAbort(this.fetch(url, init), signal);
      } catch (e) {
        if (e instanceof CalendarRefusal) throw e;
        throw signal.aborted ? slow : new CalendarRefusal("Couldn't reach that address. Check the link, and that Meadow is online.");
      }
      const s = res.status;
      if (s >= 300 && s < 400 && s !== 304) {
        const to = res.headers.get("location");
        void res.body?.cancel().catch(() => {});
        if (!to) throw new CalendarRefusal(`That address answered with an error (${s}).`);
        if (hop >= CALENDAR_RULES.redirects) throw new CalendarRefusal("That address passes Meadow along too many times. Copy the calendar's link again.");
        try { url = new URL(to, url).href; } catch { throw new CalendarRefusal("That address passes Meadow along to nowhere. Copy the calendar's link again."); }
        continue;
      }
      if (s < 200 || s >= 300) {
        void res.body?.cancel().catch(() => {});
        if (s === 401 || s === 403) throw new CalendarRefusal(`The calendar's service won't open that link (${s}). Copy the link again; it may have been reset.`);
        if (s === 404 || s === 410) throw new CalendarRefusal(`There's no calendar at that address (${s}). Copy the link again.`);
        if (s === 429 || s >= 500) throw new CalendarRefusal(`The calendar's service isn't answering right now (${s}). Meadow will try again.`);
        throw new CalendarRefusal(`That address answered with an error (${s}).`);
      }
      const big = new CalendarRefusal("That calendar is too big for Meadow (over 5 MB).");
      if (Number(res.headers.get("content-length")) > CALENDAR_RULES.biggestBytes) {
        void res.body?.cancel().catch(() => {});
        throw big;
      }
      if (!res.body) return "";
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await orAbort(reader.read(), signal);
          if (done) break;
          size += value.byteLength;
          if (size > CALENDAR_RULES.biggestBytes) throw big;
          chunks.push(value);
        }
      } catch (e) {
        void reader.cancel().catch(() => {});
        if (e instanceof CalendarRefusal) throw e;
        throw signal.aborted ? slow : new CalendarRefusal("The calendar stopped arriving partway. Meadow will try again.");
      }
      return new TextDecoder("utf-8").decode(Buffer.concat(chunks));
    }
  }

  // -------------------------------------------------------------------------------------------
  // Words
  // -------------------------------------------------------------------------------------------

  /**
   * The quiet line at the bottom of every view: "Updated 4 minutes ago", or after two hours
   * without a successful read, "Couldn't reach Mia's school since 2:00 PM. Showing what was
   * saved." Empty when no calendar is on.
   */
  statusLine(t: number = this.now()): string {
    const on = this.rows().filter((r) => r.on);
    if (!on.length) return "";
    const lost = on
      .filter((r) => r.error && t - (r.readAt ?? r.failingSince ?? t) >= CALENDAR_RULES.oldAfterMs)
      .sort((a, b) => (a.readAt ?? a.failingSince ?? 0) - (b.readAt ?? b.failingSince ?? 0));
    if (lost.length) {
      const r = lost[0];
      const more = lost.length > 1 ? ` and ${lost.length - 1} more` : "";
      return `Couldn't reach ${r.name}${more} since ${this.sinceText(r.readAt ?? r.failingSince ?? t, t)}. Showing what was saved.`;
    }
    const read = on.map((r) => r.readAt).filter((x): x is number => x != null);
    if (!read.length) return "Not read yet.";
    return `Updated ${agoText(Math.min(...read), t)}`;
  }

  private info(r: Row, t: number, people: Person[]): CalendarInfo {
    const color = new Map(people.map((p) => [p.id, p.color]));
    const notes: string[] = [];
    if (r.unplaced.events) {
      const n = r.unplaced.events;
      notes.push(`${n} ${n === 1 ? "event uses" : "events use"} a time zone Meadow doesn't know (${r.unplaced.zones.join(", ")}). ${n === 1 ? "It is" : "They are"} shown as if in this home's time.`);
    }
    if (r.skipped) notes.push(`${r.skipped} ${r.skipped === 1 ? "event" : "events"} couldn't be read and ${r.skipped === 1 ? "was" : "were"} left out.`);
    const line = r.error ?? (r.readAt == null ? "Not read yet." : `Updated ${agoText(r.readAt, t)}`);
    return {
      id: r.id, name: r.name, linkEnd: linkEnd(r.link), linkFrom: linkFrom(r.link, r.fileName), who: r.who, colors: r.who.map((p) => color.get(p) ?? 0),
      on: r.on, busy: r.busy, names: r.names, readAt: r.readAt, triedAt: r.triedAt, error: r.error,
      failingSince: r.failingSince, events: r.events, unplaced: r.unplaced, line, notes,
    };
  }

  private found(result: ReadResult, t: number): Found {
    const today = this.dayOf(t);
    const e = result.events.find((x) => (x.allDay ? x.day >= today : (x.start ?? 0) >= t)) ?? null;
    const n = result.events.length;
    const next = e ? { title: e.title || "Busy", day: e.day, start: e.start, allDay: e.allDay } : null;
    let text: string;
    if (!n) text = "No events between last month and four months from now.";
    else {
      const count = `${n.toLocaleString("en-US")} ${n === 1 ? "event" : "events"}.`;
      text = next ? `${count} Next: ${next.title}, ${this.whenText(e!, t)}.` : `${count} None still to come.`;
    }
    return { events: n, inFile: result.inFile, name: result.name, next, text };
  }

  /** "today 8:30 AM", "tomorrow", "Saturday 9:00 AM", "March 24 5:30 PM". */
  private whenText(e: FileEvent, t: number): string {
    const today = this.dayOf(t);
    const gap = Math.round((Date.parse(e.day) - Date.parse(today)) / DAY);
    const noon = Date.parse(e.day) + DAY / 2;
    const day = gap === 0 ? "today" : gap === 1 ? "tomorrow"
      : gap > 1 && gap < 7 ? new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(noon)
      : new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" }).format(noon);
    return e.allDay || e.start == null ? day : `${day} ${this.timeText(e.start)}`;
  }

  private timeText(t: number): string {
    return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: this.zone }).format(t).replace(/\s/g, " ");
  }

  /** "2:00 PM" today; "Tuesday 2:00 PM" this week; "March 2" before that. */
  private sinceText(since: number, t: number): string {
    const gap = Math.round((Date.parse(this.dayOf(t)) - Date.parse(this.dayOf(since))) / DAY);
    if (gap <= 0) return this.timeText(since);
    if (gap < 7) return `${new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: this.zone }).format(since)} ${this.timeText(since)}`;
    return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: this.zone }).format(since);
  }

  // -------------------------------------------------------------------------------------------
  // The database
  // -------------------------------------------------------------------------------------------

  private rows(): Row[] {
    const raw = this.db.prepare("SELECT * FROM calendars ORDER BY position, id").all() as Record<string, any>[];
    return raw.map((r) => ({
      id: r.id, position: r.position, name: r.name, link: r.link, who: list(r.who),
      busy: Boolean(r.busy), names: Boolean(r.names), on: Boolean(r.is_on),
      readAt: r.read_at ?? null, triedAt: r.tried_at ?? null, error: r.error ?? null, failingSince: r.failing_since ?? null,
      events: r.events, unplaced: unplacedOf(r.unplaced), skipped: r.skipped, digest: r.digest ?? null,
      fileName: r.file_name ?? null,
    }));
  }

  /** Do several writes as one step: all of them, or none. Works inside a wider step too. */
  private step(fn: () => void): void {
    this.db.exec("SAVEPOINT meadow_calendar");
    try {
      fn();
      this.db.exec("RELEASE meadow_calendar");
    } catch (e) {
      this.db.exec("ROLLBACK TO meadow_calendar; RELEASE meadow_calendar");
      throw e;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The three cards on the painting
// ---------------------------------------------------------------------------------------------

/** When each card shows, and how much. Kept in one place, to be tuned after living with them. */
export const CARD_RULES = {
  /** Today: from the end of quiet hours until this time, if today has events. */
  todayUntil: "09:30",
  todayRows: 4,
  /** Soon: from this many minutes before a timed event until this many after it starts. */
  soonBeforeMin: 60,
  soonAfterMin: 10,
  /** Tomorrow: from this time until quiet hours, if tomorrow has events. */
  tomorrowFrom: "19:00",
  tomorrowRows: 3,
  /** How much each level matters to the chooser (the same numbers applets' own cards get). */
  relevance: { now: 0.85, today: 0.6 },
};

/** A card's signal, in the shape the brain's signals take (src/core/signals.ts). */
export type CardSignal = { data: Record<string, unknown>; relevance: number; reason: string; level: "now" | "today"; since: number };

/** A title without the name it starts with: "Sam: soccer" is "Soccer" once Sam's color and name are beside it. */
export function plainTitle(title: string, who: string[], people: Person[]): string {
  const rest = afterName(title, who, people);
  return rest ? rest[0].toUpperCase() + rest.slice(1) : title;
}

/** What follows "Name:" or "Name -" in a title that names its one person; null for any other title ("Mia's recital" stays whole). */
function afterName(title: string, who: string[], people: Person[]): string | null {
  if (who.length !== 1) return null;
  const p = people.find((x) => x.id === who[0]);
  if (!p || personInTitle(title, [p]) !== p) return null;
  const m = /^\s*[:\-\u2013\u2014]\s*(.+)$/u.exec(title.trimStart().slice(p.name.trim().length));
  return m ? m[1] : null;
}

/**
 * The calendar's cards for this moment, named as the brain's signals are: `calendar.today` (the
 * morning), `calendar.soon` (an hour before a timed event) and `calendar.tomorrow` (the evening).
 * None in quiet hours. Reads only what was kept, so it works with no network.
 */
export function calendarSignals(inp: {
  /** Events between two days, as Calendars.eventsBetween gives them. */
  events: (from: string, to: string) => WallEvent[];
  people: Person[];
  quietHours: { start: string; end: string };
  /** Is it quiet hours now? */
  quiet: boolean;
  t: number;
  zone: string;
}): Record<string, CardSignal> {
  const out: Record<string, CardSignal> = {};
  if (inp.quiet) return out;
  const { t, zone, people } = inp;
  const c = clockIn(zone, t);
  const minute = c.h * 60 + c.mi;
  const mins = (hhmm: string): number => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
  const at = (day: string, minutes: number): number => { const [y, mo, d] = day.split("-").map(Number); return momentOf(zone, y, mo, d, Math.floor(minutes / 60), minutes % 60); };
  const time = (ms: number): string => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone }).format(ms).replace(/\s/g, " ");
  const today = dayIn(zone, t), tomorrow = addDays(today, 1);
  let all: WallEvent[];
  try { all = inp.events(today, tomorrow); } catch { return out; }
  const name = (id: string): string => people.find((p) => p.id === id)?.name ?? "";
  const names = (e: WallEvent): string => (e.who.length ? e.who.map(name).filter(Boolean).join(", ") : "");
  // A row of a card: "4:00 PM · Soccer · Mia", with a dot in Mia's color. The name goes with the color, always.
  const row = (e: WallEvent) => {
    const title = plainTitle(e.title, e.who, people), name = names(e);
    return {
      id: e.id, time: e.allDay || e.start == null ? "All day" : time(e.start), title, name, label: name ? `${title} \u00b7 ${name}` : title,
      color: e.colors.find((n) => n >= 1 && n <= 8) ?? 0, ...(e.who.length === 1 ? { who: e.who[0] } : {}),
    };
  };
  // In a sentence: "Sam: soccer" is "Sam's soccer"; any other title stays as it was written.
  const said = (e: WallEvent): string => { const rest = afterName(e.title, e.who, people); return rest ? `${name(e.who[0])}'s ${rest}` : e.title; };
  const list = (day: string, shown: number, word: string) => {
    const events = all.filter((e) => e.day === day);
    if (!events.length) return null;
    const more = events.length - shown;
    return { events, data: { day, word, count: events.length, rows: events.slice(0, shown).map(row), more: more > 0 ? `+${more} more` : "" } };
  };

  // Today: in the morning, from the end of quiet hours until 9:30.
  const until = mins(CARD_RULES.todayUntil), quietEnd = mins(inp.quietHours.end);
  const from = quietEnd <= until ? quietEnd : 0;
  if (minute >= from && minute < until) {
    const l = list(today, CARD_RULES.todayRows, "Today");
    if (l) {
      const n = l.events.length;
      out["calendar.today"] = { data: l.data, reason: n === 1 ? `${said(l.events[0])} is today` : `there are ${n} things on the calendar today`, relevance: CARD_RULES.relevance.today, level: "today", since: at(today, from) };
    }
  }

  // Tomorrow: in the evening, from 7:00 PM until quiet hours.
  const evening = mins(CARD_RULES.tomorrowFrom);
  if (minute >= evening) {
    const l = list(tomorrow, CARD_RULES.tomorrowRows, "Tomorrow");
    if (l) {
      const first = l.events.find((e) => !e.allDay) ?? l.events[0];
      const when = first.allDay || first.start == null ? "" : ` at ${time(first.start)}`;
      out["calendar.tomorrow"] = { data: l.data, reason: `tomorrow starts with ${said(first)}${when}`.slice(0, 120), relevance: CARD_RULES.relevance.today, level: "today", since: at(today, evening) };
    }
  }

  // Soon: from an hour before a timed event until ten minutes after it starts. Never an all-day event.
  const near = all
    .filter((e) => !e.allDay && e.start != null && t >= e.start - CARD_RULES.soonBeforeMin * 60_000 && t < e.start + CARD_RULES.soonAfterMin * 60_000)
    .sort((a, b) => (a.start! - b.start!) || (a.title < b.title ? -1 : 1));
  // The next one still to start comes first; one that has just started only while nothing else is near.
  const e = near.find((x) => x.start! > t) ?? near[near.length - 1];
  if (e) {
    const what = plainTitle(e.title, e.who, people);
    const left = Math.ceil((e.start! - t) / 60_000);
    const inWords = left > 1 ? `in ${left === 60 ? "an hour" : `${left} minutes`}` : left === 1 ? "in a minute" : "now";
    const title = left > 0 ? `${what} ${inWords}` : `${what} has started`;
    const detail = [time(e.start!), names(e), e.place ?? ""].filter(Boolean).join(" \u00b7 ");
    out["calendar.soon"] = {
      data: { id: e.id, day: e.day, start: e.start, title, detail, color: e.colors.find((n) => n >= 1 && n <= 8) ?? 0, more: near.length > 1 ? `and ${near.length - 1} more within the hour` : "" },
      relevance: CARD_RULES.relevance.now, level: "now", since: e.start! - CARD_RULES.soonBeforeMin * 60_000,
      reason: (left > 0 ? `${said(e)} starts ${inWords}` : `${said(e)} has just started`).slice(0, 120),
    };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Small parts
// ---------------------------------------------------------------------------------------------

/**
 * The person a title starts with, if it does: the whole name, then a colon, a dash, a space, 's
 * or the end. "Mia: dentist", "Mia - dentist" and "Mia's recital" are Mia's; "Miami trip" isn't.
 * Capital letters don't matter. The longest name wins ("Mia Rose" before "Mia").
 */
export function personInTitle(title: string, people: Person[]): Person | null {
  const text = title.trimStart();
  const byLength = people.filter((p) => p.name && p.name.trim()).sort((a, b) => b.name.trim().length - a.name.trim().length);
  for (const p of byLength) {
    const name = p.name.trim().replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
    if (new RegExp(`^${name}(?:$|[\\s:\\-\u2013\u2014]|['\u2019]s(?![\\p{L}\\p{N}]))`, "iu").test(text)) return p;
  }
  return null;
}

/** The id a dated event has, the same in every calendar that carries it. The file's own id is hashed. */
function eventId(e: FileEvent): string {
  const uid = createHash("sha256").update(e.uid).digest("base64url").slice(0, 16);
  return `${uid}@${e.allDay ? e.day : e.start}`;
}

function linkEnd(link: string): string {
  return `…${link.slice(-6)}`;
}

/** The services most homes use, by the end of the link's host name. */
const PROVIDERS: [string, string][] = [
  ["google.com", "Google Calendar"], ["icloud.com", "iCloud"], ["outlook.com", "Outlook"],
  ["office365.com", "Outlook"], ["office.com", "Outlook"], ["live.com", "Outlook"], ["yahoo.com", "Yahoo Calendar"],
];

/**
 * Where a link leads, in words a person knows: the service, when it is one most homes use, and the
 * name the calendar's file gives itself once it has been read. No part of the link itself, not even
 * a host name: any other host is left unsaid.
 */
export function linkFrom(link: string, fileName: string | null): string {
  let host = "";
  try {
    host = new URL(link).hostname.toLowerCase().replace(/^www\./, "");
  } catch { /* an old row with a bad link: say nothing of where */ }
  const provider = PROVIDERS.find(([end]) => host === end || host.endsWith(`.${end}`))?.[1];
  if (fileName) return provider ? `“${fileName}” from ${provider}` : `the link to “${fileName}”`;
  return provider ? `the ${provider} link` : "the link you gave";
}

function list(json: unknown): string[] {
  try {
    const x = JSON.parse(String(json));
    return Array.isArray(x) ? x.filter((s) => typeof s === "string") : [];
  } catch {
    return [];
  }
}

function unplacedOf(json: unknown): { zones: string[]; events: number } {
  try {
    const x = JSON.parse(String(json));
    return { zones: Array.isArray(x.zones) ? x.zones.map(String) : [], events: Number(x.events) || 0 };
  } catch {
    return { zones: [], events: 0 };
  }
}

function agoText(from: number, to: number): string {
  const m = Math.floor((to - from) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} ${m === 1 ? "minute" : "minutes"} ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} ${h === 1 ? "hour" : "hours"} ago`;
  const d = Math.floor(h / 24);
  return `${d} ${d === 1 ? "day" : "days"} ago`;
}

/** Wait for a promise, but give up the moment the signal fires. */
function orAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) { p.catch(() => {}); return Promise.reject(new Error("aborted")); }
  return new Promise<T>((resolve, reject) => {
    const stop = (): void => reject(new Error("aborted"));
    signal.addEventListener("abort", stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** Check what a page sent for one calendar, against what it was (if it existed). Throws in plain words. */
function checkSettings(entry: Partial<CalendarInput>, old: Row | null, people: Person[]): Settings {
  const name = entry.name === undefined && old ? old.name : cleanText(entry.name, 40);
  if (!name) throw new CalendarRefusal("Give the calendar a name, up to 40 letters.");

  let link = old?.link ?? "";
  const sent = typeof entry.link === "string" ? entry.link.trim() : "";
  if (sent && !(old && sent === linkEnd(old.link))) link = checkLink(sent);
  if (!link) throw new CalendarRefusal("Paste the calendar's sharing link.");

  let who = old?.who ?? [];
  if (entry.who !== undefined) {
    if (!Array.isArray(entry.who) || entry.who.length > 8 || entry.who.some((p) => typeof p !== "string" || !/^[\w.-]{1,40}$/.test(p))) {
      throw new CalendarRefusal("Pick who the calendar belongs to: one or more people, or everyone.");
    }
    who = [...new Set(entry.who)];
    const known = new Set(people.map((p) => p.id));
    const before = new Set(old?.who ?? []);
    // Someone who has since been removed may stay on a calendar they were already on.
    if (who.some((p) => !known.has(p) && !before.has(p))) throw new CalendarRefusal("Pick who the calendar belongs to from the household's people.");
  }
  const flag = (x: unknown, was: boolean, what: string): boolean => {
    if (x === undefined) return was;
    if (typeof x !== "boolean") throw new CalendarRefusal(`${what} is either on or off.`);
    return x;
  };
  return {
    name, link, who,
    busy: flag(entry.busy, old?.busy ?? false, 'Show only "Busy"'),
    names: flag(entry.names, old?.names ?? true, "Names in titles"),
    on: flag(entry.on, old?.on ?? true, "The calendar's switch"),
  };
}

/**
 * Check an address and give it back in the form Meadow asks for it. A `webcal://` link is read as
 * `https://`. Only http and https are accepted, and never this device's own address.
 */
export function checkLink(raw: string): string {
  const text = String(raw).trim().replace(/^webcals?:\/\//i, "https://");
  if (text.length > 2000) throw new CalendarRefusal("That link is too long to be a calendar's sharing link.");
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw new CalendarRefusal("That isn't a link. A calendar's sharing link starts with https://");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new CalendarRefusal("A calendar's sharing link starts with https://");
  if (u.username || u.password) throw new CalendarRefusal("Meadow can't use a link with a name and password in it. Use the calendar's sharing link.");
  if (ownAddress(u.hostname)) throw new CalendarRefusal(OWN);
  u.hash = "";
  return u.href;
}

/** True for this device itself, by any of its names or numbers. */
export function ownAddress(host: string): boolean {
  let h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h); // an IPv4 number written the IPv6 way
  if (mapped) {
    const a = parseInt(mapped[1], 16), b = parseInt(mapped[2], 16);
    h = `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
  } else if (h.startsWith("::ffff:")) h = h.slice(7);
  if (!h || h === "localhost" || h.endsWith(".localhost") || h === hostname().toLowerCase()) return true;
  if (/^127\./.test(h) || h === "0.0.0.0" || h === "::1" || h === "::") return true;
  for (const addresses of Object.values(networkInterfaces())) {
    for (const a of addresses ?? []) if (a.address.toLowerCase() === h) return true;
  }
  return false;
}

/**
 * The real network. Before asking, it looks the name up: a name that leads back to this device
 * is refused, like its number would be.
 */
export const httpFetch: CalendarFetch = async (url, init) => {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  if (!isIP(host)) {
    let found: { address: string }[] = [];
    try {
      found = await lookup(host, { all: true });
    } catch {
      // No such name, or no network: the fetch below says so.
    }
    if (found.some((a) => ownAddress(a.address))) throw new CalendarRefusal(OWN);
  }
  return fetch(url, init);
};

/**
 * A pretend network, for screen checks and a sample family: each link answers with the calendar
 * text given for it (or made by the function given for it), and any other address isn't there.
 * Nothing leaves this computer.
 */
export function savedFetch(files: Record<string, string | (() => string)>): CalendarFetch {
  return async (url) => {
    const file = Object.hasOwn(files, url) ? files[url] : undefined;
    if (file === undefined) return new Response("Not found", { status: 404 });
    return new Response(typeof file === "function" ? file() : file, { headers: { "content-type": "text/calendar; charset=utf-8" } });
  };
}

/**
 * A made-up family's three calendars, always around today: for screen checks, and for looking at
 * Meadow before any real link is added. Gives the calendars to add and a pretend network that
 * answers for them (nothing leaves this computer; the links end in `.invalid`, which is no real
 * place). The files are written afresh at every read, so "today" stays today.
 *
 *   - Family: everyone's, with names in titles. Today it has an all-day note, "<child>: soccer" at
 *     4:00 PM at Field 3 and a dinner at 6:30 PM; then a dentist, weekly swimming and piano, a day
 *     off school, a two-day visit, a party, and glass recycling every second Tuesday.
 *   - <first adult>'s work: private ("Busy"). A standup every weekday at 9:00, a meeting today at 1:00 PM.
 *   - <second adult>: gym on Tuesdays and Thursdays, a plumber tomorrow, a book club.
 *   - A school recital in three days is in both adults' calendars: one event, two colors, and its
 *     title shows because one of the two calendars shows titles.
 *
 * `people` may carry `kind` ("adult" or "child") as the brain's people do; without it everyone
 * counts as an adult and the children are called Sam and Mia.
 */
export function sampleCalendars(
  now: () => number,
  zone: string,
  people: () => (Person & { kind?: string })[],
): { calendars: CalendarInput[]; fetch: CalendarFetch } {
  const cast = () => {
    const all = people();
    const kids = all.filter((p) => p.kind === "child"), adults = all.filter((p) => p.kind !== "child");
    return { a1: adults[0], a2: adults[1], k1: kids[0]?.name ?? "Sam", k2: kids[1]?.name ?? "Mia" };
  };
  const stamp = (day: string, time?: string): string => day.replace(/-/g, "") + (time ? `T${time.replace(":", "")}00` : "");
  const text = (s: string): string => s.replace(/[\\;,]/g, "\\$&");
  const head = (id: string, title: string, place?: string, rule?: string): string[] => [
    "BEGIN:VEVENT", `UID:sample-${id}@meadow.invalid`, "DTSTAMP:20260101T000000Z", `SUMMARY:${text(title)}`,
    ...(place ? [`LOCATION:${text(place)}`] : []), ...(rule ? [rule] : []),
  ];
  // Times carry no zone: they are the wall's own clock, wherever the wall is.
  const timed = (id: string, day: string, from: string, to: string, title: string, place?: string, rule?: string): string[] =>
    [...head(id, title, place, rule), `DTSTART:${stamp(day, from)}`, `DTEND:${stamp(day, to)}`, "END:VEVENT"];
  const allDay = (id: string, day: string, days: number, title: string, rule?: string): string[] =>
    [...head(id, title, undefined, rule), `DTSTART;VALUE=DATE:${stamp(day)}`, `DTEND;VALUE=DATE:${stamp(addDays(day, days))}`, "END:VEVENT"];
  const file = (name: string, events: string[][]): string =>
    ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Meadow//Sample family//EN", `X-WR-CALNAME:${text(name)}`, ...events.flat(), "END:VCALENDAR", ""].join("\r\n");

  const days = () => {
    const today = dayIn(zone, now());
    const d = (n: number): string => addDays(today, n);
    const weekday = (day: string): number => new Date(Date.parse(day)).getUTCDay(); // 0 is Sunday
    const monday = addDays(d(-28), -((weekday(d(-28)) + 6) % 7));
    const c = clockIn(zone, now());
    const first = new Date(Date.UTC(c.y, c.mo - 3, 1)); // the first of the month, two months back
    const firstDay = dayText(first.getUTCFullYear(), first.getUTCMonth() + 1, 1);
    const secondTuesday = addDays(firstDay, ((2 - weekday(firstDay) + 7) % 7) + 7);
    return { d, monday, secondTuesday };
  };
  const recital = (d: (n: number) => string): string[] => timed("recital", d(3), "18:00", "19:30", "School recital", "Lincoln Elementary, Gym");

  const links = { family: "https://sample.invalid/family.ics", work: "https://sample.invalid/work.ics", home: "https://sample.invalid/home.ics" };
  const fetch = savedFetch({
    [links.family]: () => {
      const { k1, k2 } = cast();
      const { d, secondTuesday } = days();
      return file("Family", [
        allDay("books", d(0), 1, "Library books due"),
        timed("soccer", d(0), "16:00", "17:00", `${k1}: soccer`, "Field 3"),
        timed("dinner", d(0), "18:30", "19:30", "Dinner with Grandma", "Rosa's Kitchen, 8 Mill Lane"),
        timed("dentist", d(1), "08:30", "09:15", `${k2}: dentist`, "Maple Street Dental"),
        timed("swimming", d(-27), "15:30", "16:15", `${k1}: swimming`, "Town pool", "RRULE:FREQ=WEEKLY"),
        timed("piano", d(-26), "17:00", "17:45", `${k2} - piano`, undefined, "RRULE:FREQ=WEEKLY"),
        allDay("closed", d(2), 1, "School closed"),
        allDay("visit", d(5), 2, "Grandma visits"),
        timed("party", d(9), "10:00", "12:00", `${k2}'s birthday party`, "Jump Zone"),
        allDay("glass", secondTuesday, 1, "Glass recycling", "RRULE:FREQ=MONTHLY;BYDAY=2TU"),
      ]);
    },
    [links.work]: () => {
      const { d, monday } = days();
      return file("Work", [
        timed("standup", monday, "09:00", "09:30", "Standup", "Video call", "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"),
        timed("review", d(0), "13:00", "14:00", "Budget review", "Room 4B"),
        timed("client", d(1), "11:00", "12:00", "Client call"),
        allDay("offsite", d(7), 1, "Offsite"),
        recital(d),
      ]);
    },
    [links.home]: () => {
      const { d, monday } = days();
      return file("Home", [
        timed("gym", addDays(monday, 1), "07:00", "08:00", "Gym", undefined, "RRULE:FREQ=WEEKLY;BYDAY=TU,TH"),
        timed("plumber", d(1), "12:00", "13:00", "Plumber"),
        timed("bookclub", d(4), "19:30", "21:00", "Book club"),
        recital(d),
      ]);
    },
  });
  const { a1, a2 } = cast();
  return {
    fetch,
    calendars: [
      { name: "Family", link: links.family, who: [] },
      { name: a1 ? `${a1.name}'s work` : "Work", link: links.work, who: a1 ? [a1.id] : [], busy: true },
      { name: a2 ? a2.name : "Home", link: links.home, who: a2 ? [a2.id] : [] },
    ],
  };
}
