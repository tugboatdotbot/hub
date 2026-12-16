// Checks for the calendar reader. Run: node --test tests/calendar.test.ts
//
// No network and no waiting: every "provider" here is a saved file in fixtures/calendars/, the
// clock is a number the test moves, and each test has its own database in memory. The wall is in
// New York and it is Monday, March 8, 2027, 10:00 AM: the week before American clocks change
// (March 14) and three weeks before European ones do (March 28).
//
// Calendar check 7 (the three
// cards) belongs to the applet, which is built on top of this.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
  readCalendar, NotACalendar, cleanText, clockIn, momentOf, placeZone, knownZone, OUTLOOK_ZONES, addDays, isDay,
  type FileEvent,
} from "../src/core/ics.ts";
import {
  openCalendars, makeCalendarTables, checkLink, linkFrom, personInTitle, httpFetch, savedFetch, sampleCalendars, ownAddress, CalendarRefusal, CALENDAR_RULES,
  type CalendarFetch, type Person, type WallEvent,
} from "../src/core/calendar.ts";

const FIX = join(resolve(fileURLToPath(new URL(".", import.meta.url))), "fixtures", "calendars");
const fixture = (name: string): string => readFileSync(join(FIX, name), "utf8");

const ZONE = "America/New_York";
const NOW = momentOf(ZONE, 2027, 3, 8, 10, 0);
const WINDOW = { fromDay: "2027-02-01", toDay: "2027-07-31", zone: ZONE };
const MIN = 60_000, HOUR = 60 * MIN;

const PEOPLE: Person[] = [
  { id: "p1", name: "Ana", color: 1 }, { id: "p2", name: "Ben", color: 2 },
  { id: "p3", name: "Mia", color: 3 }, { id: "p4", name: "Sam", color: 4 },
];

// These synthetic calendar identifiers exercise redaction without embedding tokens.
const FAMILY_SECRET = "01".repeat(16);
const FAMILY = `https://calendar.google.com/calendar/ical/family%40group.calendar.google.com/private-${FAMILY_SECRET}/basic.ics`;
const DAD_SECRET = "sample_".repeat(5) + "sampleTI";
const DAD = `https://p42-caldav.icloud.com/published/2/${DAD_SECRET}/dad`;
const WORK_SECRET = ["00000000", "0000", "4000", "8000", "1".repeat(12)].join("-");
const WORK = `https://outlook.live.com/owa/calendar/00000000-0000-0000-0000-000000000000/${WORK_SECRET}/cid-ABCDEF0123456789/calendar.ics`;
const KIDS = "https://calendar.google.com/calendar/ical/kids/private-ffeeddccbbaa99887766554433221100/basic.ics";

const two = (n: number): string => String(n).padStart(2, "0");
/** The wall's clock time of a moment, "16:00". */
const hm = (t: number | null, zone = ZONE): string => {
  if (t == null) return "--:--";
  const c = clockIn(zone, t);
  return `${two(c.h)}:${two(c.mi)}`;
};
/** One line per event: "2027-03-09 08:30-09:30 Dentist". */
const lines = (events: (FileEvent | WallEvent)[]): string[] =>
  events.map((e) => `${e.day} ${e.allDay ? "all day" : `${hm(e.start)}-${hm(e.end)}`} ${e.title}`);

const calendarFile = (name: string) => (): Response =>
  new Response(fixture(name), { headers: { "content-type": "text/calendar; charset=utf-8" } });

/** A pretend network: addresses that answer with saved files. */
function makeNet() {
  const net = {
    routes: new Map<string, () => Response | Promise<Response>>(),
    asked: [] as string[],
    down: false,
    fetch: (async (url, init) => {
      net.asked.push(url);
      assert.equal(init.redirect, "manual");
      assert.ok(init.signal instanceof AbortSignal);
      // A real failure often carries the address in its message. It must not reach a page.
      if (net.down) throw new TypeError(`fetch failed: getaddrinfo ENOTFOUND ${url}`);
      const route = net.routes.get(url);
      return route ? route() : new Response("Not found", { status: 404 });
    }) as CalendarFetch,
  };
  net.routes.set(FAMILY, calendarFile("google-family.ics"));
  net.routes.set(DAD, calendarFile("apple-dad.ics"));
  net.routes.set(WORK, calendarFile("outlook-work.ics"));
  net.routes.set(KIDS, calendarFile("shared-names.ics"));
  return net;
}

function open(opts: { db?: DatabaseSync; answerMs?: number } = {}) {
  const db = opts.db ?? new DatabaseSync(":memory:");
  const net = makeNet();
  const clock = { t: NOW };
  const changes: string[] = [];
  const cal = openCalendars({
    db, now: () => clock.t, fetch: net.fetch, people: () => PEOPLE, zone: ZONE,
    onChange: (what) => changes.push(what), answerMs: opts.answerMs,
  });
  return { cal, db, net, clock, changes };
}

/** Everything in the database, as text, to search for what must not be there. */
function dump(db: DatabaseSync): string {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
  return JSON.stringify(tables.map((t) => [t.name, db.prepare(`SELECT * FROM "${t.name}"`).all()]));
}

async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof CalendarRefusal, `expected a plain-words refusal, got ${e}`);
    return e.message;
  }
  assert.fail("expected a refusal");
}

// ---------------------------------------------------------------------------------------------
// Reading calendar files (ics.ts)
// ---------------------------------------------------------------------------------------------

test("1. a Google calendar gives exactly its events, on the right local days and times", () => {
  const r = readCalendar(fixture("google-family.ics"), WINDOW);
  assert.deepEqual(lines(r.events), [
    "2027-02-02 16:00-17:00 Soccer practice",
    "2027-02-09 16:00-17:00 Soccer practice",
    "2027-02-16 16:00-17:00 Soccer practice",
    "2027-02-23 16:00-17:00 Soccer practice",
    "2027-03-02 16:00-17:00 Soccer practice",
    "2027-03-09 08:30-09:30 Dentist",
    "2027-03-09 16:00-17:00 Soccer practice",
    `2027-03-11 12:00-13:00 ${r.events.find((e) => e.day === "2027-03-11")!.title}`,
    "2027-03-12 all day School closed",
    "2027-03-13 10:00-11:00 ",
    "2027-03-18 18:00-19:30 School recital",
    "2027-03-19 all day Grandma visits",
    "2027-03-24 17:30-18:30 Soccer practice (moved)",
    "2027-04-06 16:00-17:00 Soccer practice",
    "2027-04-13 16:00-17:00 Soccer practice",
    "2027-04-20 16:00-17:00 Soccer practice",
    "2027-04-27 16:00-17:00 Soccer practice",
  ]);
  assert.equal(r.inFile, 9);
  assert.equal(r.name, "Family");
  assert.equal(r.skipped, 0);
  assert.deepEqual(r.unplaced, { zones: [], events: 0 });
  const dentist = r.events.find((e) => e.title === "Dentist")!;
  assert.equal(dentist.place, "Maple Street Dental, 14 Maple St");
  assert.equal(dentist.start, Date.UTC(2027, 2, 9, 13, 30)); // 8:30 in winter time is 13:30 in world time
  // Several days, all day: listed from its first day to its last.
  const visit = r.events.find((e) => e.title === "Grandma visits")!;
  assert.deepEqual([visit.day, visit.endDay, visit.start, visit.end], ["2027-03-19", "2027-03-21", null, null]);
  // Cancelled, and too long ago to keep.
  assert.ok(!r.events.some((e) => e.title === "Book club"));
  assert.ok(!r.events.some((e) => e.title.startsWith("Parent evening")));
});

test("1. the same file with Windows line endings reads the same", () => {
  const a = readCalendar(fixture("google-family.ics").replace(/\r\n/g, "\n"), WINDOW);
  const b = readCalendar("\uFEFF" + fixture("google-family.ics").replace(/\r\n/g, "\n").replace(/\n/g, "\r\n"), WINDOW);
  assert.deepEqual(b.events, a.events);
});

test("1. an Apple calendar: second Tuesday of the month, a yearly birthday, daily for five days, a weekend away", () => {
  const r = readCalendar(fixture("apple-dad.ics"), WINDOW);
  assert.deepEqual(lines(r.events), [
    "2027-02-09 all day Glass recycling",
    "2027-03-08 08:00-08:15 Antibiotics",
    "2027-03-09 all day Glass recycling",
    "2027-03-09 08:00-08:15 Antibiotics",
    "2027-03-10 08:00-08:15 Antibiotics",
    "2027-03-11 08:00-08:15 Antibiotics",
    "2027-03-12 08:00-08:15 Antibiotics",
    "2027-03-18 18:00-19:00 Plumber",
    "2027-03-18 18:00-19:30 School recital",
    "2027-03-20 21:00-01:00 Jo's 40th",
    "2027-04-13 all day Glass recycling",
    "2027-04-16 15:00-11:00 Camping",
    "2027-05-11 all day Glass recycling",
    "2027-05-20 all day Sam's birthday",
    "2027-06-08 all day Glass recycling",
    "2027-07-13 all day Glass recycling",
  ]);
  // A timed event of a day or more is listed on each of its days; a party past midnight only on its own.
  const camping = r.events.find((e) => e.title === "Camping")!;
  assert.deepEqual([camping.day, camping.endDay], ["2027-04-16", "2027-04-18"]);
  const party = r.events.find((e) => e.title === "Jo's 40th")!;
  assert.deepEqual([party.day, party.endDay], ["2027-03-20", "2027-03-20"]);
});

test("1. an Outlook calendar: its own zone names, a repeat three days a week, an all-day event written as midnight to midnight", () => {
  const r = readCalendar(fixture("outlook-work.ics"), WINDOW);
  assert.deepEqual(lines(r.events), [
    "2027-03-01 09:15-09:30 Team standup",
    "2027-03-03 09:15-09:30 Team standup",
    "2027-03-05 09:15-09:30 Team standup",
    "2027-03-08 09:15-09:30 Team standup",
    "2027-03-09 10:00-11:30 Quarterly review - CONFIDENTIAL",
    "2027-03-10 09:15-09:30 Team standup",
    "2027-03-11 16:00-17:00 Call with Seattle", // 1:00 PM Pacific, a zone this file names but doesn't define
    "2027-03-12 09:15-09:30 Team standup",
    "2027-03-15 09:15-09:30 Team standup",
    "2027-03-17 09:15-09:30 Team standup",
    "2027-03-19 09:15-09:30 Team standup",
    "2027-03-25 all day Offsite (Project Heron)",
  ]);
  assert.deepEqual(r.unplaced, { zones: [], events: 0 });
});

test("2. a weekly event with one date moved and one cancelled shows the moved date and not the cancelled one", () => {
  const r = readCalendar(fixture("google-family.ics"), WINDOW);
  const soccer = r.events.filter((e) => e.title.startsWith("Soccer practice"));
  const days = soccer.map((e) => e.day);
  assert.equal(soccer.length, 11);
  assert.ok(!days.includes("2027-03-16"), "the date taken out of the series (EXDATE) is gone");
  assert.ok(!days.includes("2027-03-23"), "the moved date no longer shows on its old day");
  assert.ok(!days.includes("2027-03-30"), "the cancelled date is gone");
  const moved = soccer.find((e) => e.day === "2027-03-24")!;
  assert.deepEqual([hm(moved.start), hm(moved.end), moved.title, moved.place], ["17:30", "18:30", "Soccer practice (moved)", "Field 3"]);
  // Across the wall's own clock change the event stays at 4:00 PM, an hour earlier in world time.
  assert.equal(soccer.find((e) => e.day === "2027-03-09")!.start, Date.UTC(2027, 2, 9, 21));
  assert.equal(soccer.find((e) => e.day === "2027-04-06")!.start, Date.UTC(2027, 3, 6, 20));
  assert.ok(soccer.every((e) => e.day === "2027-03-24" || hm(e.start) === "16:00"));
});

test("3. 9:00 in Berlin shows at the wall's right hour, before and after both clock changes, however the file names the zone", () => {
  // March 1 and 8: both on winter time, six hours apart. March 15 and 22: New York has changed,
  // Berlin hasn't, five hours. March 29 and April 5: both on summer time, six hours again.
  const expected = [
    "2027-03-01 03:00-03:30 Call with Oma", "2027-03-08 03:00-03:30 Call with Oma",
    "2027-03-15 04:00-04:30 Call with Oma", "2027-03-22 04:00-04:30 Call with Oma",
    "2027-03-29 03:00-03:30 Call with Oma", "2027-04-05 03:00-03:30 Call with Oma",
  ];
  const moments = [8, 8, 8, 8, 7, 7].map((h, i) => Date.UTC(2027, 2, 1 + 7 * i, h));
  for (const file of ["zone-defined.ics", "zone-named-only.ics", "zone-outlook-name.ics"]) {
    const r = readCalendar(fixture(file), WINDOW);
    assert.deepEqual(lines(r.events), expected, file);
    assert.deepEqual(r.events.map((e) => e.start), moments, file);
    assert.deepEqual(r.unplaced, { zones: [], events: 0 }, file);
  }
  // The last date is there too: "repeats until" is written in world time, which ical.js alone
  // gets wrong for a zone it doesn't know.
  // And on a wall in Berlin, it is simply 9:00 every week.
  const berlin = readCalendar(fixture("zone-named-only.ics"), { ...WINDOW, zone: "Europe/Berlin" });
  assert.deepEqual(berlin.events.map((e) => hm(e.start, "Europe/Berlin")), Array(6).fill("09:00"));
});

test("3. a zone that can't be placed is kept as the wall's time and counted", () => {
  const r = readCalendar(fixture("zone-unknown.ics"), WINDOW);
  assert.deepEqual(lines(r.events), ["2027-03-10 18:30-20:00 Chess club", "2027-03-17 18:30-20:00 Chess club finals"]);
  assert.deepEqual(r.unplaced, { zones: ["Kitchen Time"], events: 1 }); // the second event names no zone: that is not a fault
});

test("3. zone names: the standard ones, Outlook's, and the long forms", () => {
  assert.equal(placeZone("Europe/Berlin"), "Europe/Berlin");
  assert.equal(placeZone("Eastern Standard Time"), "America/New_York");
  assert.equal(placeZone('"W. Europe Standard Time"'), "Europe/Berlin");
  assert.equal(placeZone("/mozilla.org/20070129_1/Europe/Berlin"), "Europe/Berlin");
  assert.equal(placeZone("/freeassociation.sourceforge.net/America/Argentina/Buenos_Aires"), "America/Argentina/Buenos_Aires");
  assert.equal(placeZone("Kitchen Time"), null);
  assert.equal(placeZone("Customized Time Zone"), null);
  assert.equal(placeZone(""), null);
  for (const [outlook, place] of Object.entries(OUTLOOK_ZONES)) assert.ok(knownZone(place), `${outlook} -> ${place}`);
});

test("3. clock times that don't exist or happen twice still give one moment", () => {
  // 2:30 AM on March 14, 2027 doesn't exist in New York: it is moved on by the hour.
  assert.equal(momentOf(ZONE, 2027, 3, 14, 2, 30), Date.UTC(2027, 2, 14, 7, 30));
  assert.equal(momentOf(ZONE, 2027, 3, 14, 1, 59), Date.UTC(2027, 2, 14, 6, 59));
  assert.equal(momentOf(ZONE, 2027, 3, 14, 3, 0), Date.UTC(2027, 2, 14, 7, 0));
  // 1:30 AM on November 7, 2027 happens twice: one of the two, and it reads back as 1:30.
  assert.equal(hm(momentOf(ZONE, 2027, 11, 7, 1, 30)), "01:30");
  assert.equal(addDays("2027-02-28", 1), "2027-03-01");
  assert.ok(isDay("2028-02-29") && !isDay("2027-02-29") && !isDay("27-2-9"));
});

test("4. a 3,000-event calendar is read in under two seconds", () => {
  const out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Meadow test//3000//EN"];
  for (let i = 0; i < 3000; i++) {
    const d = new Date(Date.UTC(2026, 5, 1 + Math.floor(i / 5.5), 0));
    const day = `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}`;
    const h = 7 + (i % 12);
    out.push("BEGIN:VEVENT", `UID:big-${i}@example.com`, `DTSTART;TZID=Europe/Berlin:${day}T${two(h)}0000`,
      `DTEND;TZID=Europe/Berlin:${day}T${two(h)}4500`, `SUMMARY:Event number ${i}`, `LOCATION:Room ${i % 40}`);
    if (i % 30 === 0) out.push("RRULE:FREQ=WEEKLY;COUNT=20");
    out.push("END:VEVENT");
  }
  out.push("END:VCALENDAR");
  const text = out.join("\r\n");
  const before = performance.now();
  const r = readCalendar(text, WINDOW);
  const took = performance.now() - before;
  assert.equal(r.inFile, 3000);
  assert.ok(r.events.length > 900, `kept ${r.events.length}`);
  assert.equal(r.skipped, 0);
  assert.ok(took < 2000, `took ${Math.round(took)} ms`);
});

test("text from outside is cleaned and cut at 200 characters, and is only ever text", () => {
  const r = readCalendar(fixture("google-family.ics"), WINDOW);
  const long = r.events.find((e) => e.day === "2027-03-11")!.title;
  assert.equal(Array.from(long).length, 200);
  assert.ok(long.startsWith("Lunch with the whole extended family at the new place on the corner of Fifth and Main"));
  assert.ok(long.endsWith("…"));
  assert.equal(r.events.find((e) => e.day === "2027-03-13")!.title, "", "no title is kept as empty, shown as Busy");
  assert.equal(cleanText("  Line one\r\nline two\ttabbed\u0000\u0007 "), "Line one line two tabbed");
  assert.equal(cleanText("abc\u202Edef\u200B"), "abcdef");
  assert.equal(cleanText('<img src=x onerror="alert(1)">'), '<img src=x onerror="alert(1)">'); // unchanged: pages show it as text
  assert.equal(cleanText(42), "");
  assert.equal(Array.from(cleanText("👨‍👩‍👧".repeat(100))).length, 200);
});

test("one broken event doesn't lose the others", () => {
  const r = readCalendar(fixture("broken-line.ics"), WINDOW);
  assert.deepEqual(lines(r.events), ["2027-03-09 12:00-13:00 Swimming", "2027-03-11 18:00-19:30 Choir"]);
  assert.equal(r.skipped, 1);
});

test("odd files: a change for this and all later dates, a lone changed date, the same event twice, extra dates, a rule that never ends", () => {
  const event = (...rows: string[]): string => ["BEGIN:VEVENT", ...rows, "END:VEVENT"].join("\n");
  const read = (...events: string[]) => readCalendar(["BEGIN:VCALENDAR", "VERSION:2.0", ...events, "END:VCALENDAR", ""].join("\n"), WINDOW);
  const NY = "TZID=America/New_York";

  // Piano moves from 9:00 to 11:00, and gets longer, from March 22 on.
  const piano = read(
    event("UID:tf@x", `DTSTART;${NY}:20270301T090000`, `DTEND;${NY}:20270301T100000`, "RRULE:FREQ=WEEKLY;COUNT=6", "SUMMARY:Piano"),
    event("UID:tf@x", `RECURRENCE-ID;RANGE=THISANDFUTURE;${NY}:20270322T090000`, `DTSTART;${NY}:20270322T110000`,
      `DTEND;${NY}:20270322T123000`, "SUMMARY:Piano (new time)"),
  );
  assert.deepEqual(lines(piano.events), [
    "2027-03-01 09:00-10:00 Piano", "2027-03-08 09:00-10:00 Piano", "2027-03-15 09:00-10:00 Piano",
    "2027-03-22 11:00-12:30 Piano (new time)", "2027-03-29 11:00-12:30 Piano (new time)", "2027-04-05 11:00-12:30 Piano (new time)",
  ]);

  // Invited to single dates of another person's series: the file has the changed dates and no main entry.
  const lone = read(
    event("UID:orph@x", "RECURRENCE-ID:20270310T140000Z", "DTSTART:20270310T150000Z", "DTEND:20270310T160000Z", "SUMMARY:Guest lecture"),
    event("UID:orph@x", "RECURRENCE-ID:20270317T140000Z", "DTSTART:20270317T140000Z", "DTEND:20270317T150000Z", "STATUS:CANCELLED", "SUMMARY:Guest lecture"),
  );
  assert.deepEqual(lines(lone.events), ["2027-03-10 10:00-11:00 Guest lecture"]);

  // The same event written twice: the newer copy is the event.
  const twice = read(
    event("UID:dup@x", "SEQUENCE:1", "DTSTART:20270310T150000Z", "DTEND:20270310T160000Z", "SUMMARY:Old time"),
    event("UID:dup@x", "SEQUENCE:3", "DTSTART:20270311T150000Z", "DTEND:20270311T160000Z", "SUMMARY:New time"),
  );
  assert.deepEqual([lines(twice.events), twice.inFile], [["2027-03-11 10:00-11:00 New time"], 1]);

  // No zone at all (the wall's own clock) with a list of extra dates; a length instead of an end,
  // with one date taken out; no id and no end; a yearly date since 1999; a rule that can't be
  // read; and one so busy that today is never reached.
  const mixed = read(
    event("UID:rd@x", "DTSTART:20270305T180000", "DTEND:20270305T190000", "RDATE:20270312T180000,20270326T180000", "SUMMARY:Extra dates"),
    event("UID:ex@x", "DTSTART;TZID=W. Europe Standard Time:20270301T090000", "DURATION:PT45M", "RRULE:FREQ=WEEKLY;COUNT=4",
      "EXDATE;TZID=W. Europe Standard Time:20270308T090000", "SUMMARY:Berlin weekly"),
    event("DTSTART;VALUE=DATE:20270401", "SUMMARY:No id, no end"),
    event("UID:yearly@x", "DTSTART;VALUE=DATE:19990704", "RRULE:FREQ=YEARLY", "SUMMARY:Fourth of July"),
    event("UID:bad-rule@x", "DTSTART:20270301T000000Z", "RRULE:FREQ=SOMETIMES", "SUMMARY:Bad rule"),
    event("UID:hourly@x", "DTSTART:20100101T000000Z", "DTEND:20100101T001000Z", "RRULE:FREQ=HOURLY", "SUMMARY:Every hour since 2010"),
  );
  assert.deepEqual(lines(mixed.events), [
    "2027-03-01 03:00-03:45 Berlin weekly",
    "2027-03-05 18:00-19:00 Extra dates",
    "2027-03-12 18:00-19:00 Extra dates",
    "2027-03-15 04:00-04:45 Berlin weekly",
    "2027-03-22 04:00-04:45 Berlin weekly",
    "2027-03-26 18:00-19:00 Extra dates",
    "2027-04-01 all day No id, no end",
    "2027-07-04 all day Fourth of July",
  ]);
  assert.equal(mixed.skipped, 2, "the two that can't be read are counted, not lost in silence");
});

test("the real network refuses a name that leads back to this device, before connecting", async () => {
  const signal = AbortSignal.timeout(5000);
  await assert.rejects(httpFetch("http://localhost:9/calendar.ics", { headers: {}, redirect: "manual", signal }), CalendarRefusal);
  assert.ok(ownAddress("LOCALHOST") && ownAddress("127.0.0.53") && ownAddress("[::1]") && ownAddress("::ffff:7f00:1"));
  assert.ok(!ownAddress("calendar.google.com") && !ownAddress("93.184.216.34"));
});

test("a calendar changed while its provider is answering: the late answer is dropped, never stored", async () => {
  const db = new DatabaseSync(":memory:");
  const { cal, net, clock } = open({ db });
  const { calendar } = await cal.add({ name: "Kids", link: KIDS });
  // The next read hangs until the test lets it go.
  let letGo: () => void = () => {};
  const held = new Promise<void>((r) => { letGo = r; });
  let asked = 0;
  net.routes.set(KIDS, async () => {
    if (asked++ === 0) await held;
    return calendarFile("shared-names.ics")();
  });
  clock.t += 15 * MIN;
  const reading = cal.tick();
  // While it hangs, the calendar is made private. Its stored titles go at once.
  await cal.change(calendar.id, { busy: true });
  assert.doesNotMatch(dump(db), /dentist|recital|Miami/i);
  letGo();
  await reading;
  // The answer that was on its way had titles in it. They were not stored; it was read again as private.
  assert.doesNotMatch(dump(db), /dentist|recital|Miami/i);
  assert.equal(asked, 2);
  assert.ok(cal.eventsOn("2027-03-09").every((e) => e.title === "Busy"));

  // And one removed while its provider is answering stays removed.
  let free: () => void = () => {};
  const wait = new Promise<void>((r) => { free = r; });
  net.routes.set(KIDS, async () => { await wait; return calendarFile("shared-names.ics")(); });
  clock.t += 15 * MIN;
  const late = cal.tick();
  cal.remove(calendar.id);
  free();
  await late;
  assert.equal(cal.list().length, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM calendar_events").get() as { n: number }).n, 0);
});

test("a pretend network of saved files, for screen checks and a sample family", async () => {
  let asked = 0;
  const cal = openCalendars({
    db: new DatabaseSync(":memory:"), now: () => NOW, zone: ZONE, people: () => PEOPLE,
    fetch: savedFetch({ [FAMILY]: fixture("google-family.ics"), [DAD]: () => (asked++, fixture("apple-dad.ics")) }),
  });
  await cal.add({ name: "Family", link: FAMILY });
  await cal.add({ name: "Dad", link: DAD, who: ["p2"] });
  assert.equal(asked, 1);
  assert.equal(cal.eventsOn("2027-03-18").length, 2);
  assert.match(await refusal(cal.add({ name: "Kids", link: KIDS })), /no calendar at that address/);
});

test("the sample family's calendars are always around today", async () => {
  const family = [
    { ...PEOPLE[0], kind: "adult" }, { ...PEOPLE[1], kind: "adult" }, { ...PEOPLE[2], kind: "child" }, { ...PEOPLE[3], kind: "child" },
  ];
  const clock = { t: NOW };
  const sample = sampleCalendars(() => clock.t, ZONE, () => family);
  const cal = openCalendars({ db: new DatabaseSync(":memory:"), now: () => clock.t, zone: ZONE, people: () => family, fetch: sample.fetch });
  assert.deepEqual(sample.calendars.map((c) => [c.name, c.who, Boolean(c.busy)]), [["Family", [], false], ["Ana's work", ["p1"], true], ["Ben", ["p2"], false]]);
  for (const c of sample.calendars) await cal.add(c);

  const whose = (e: WallEvent): string => `${lines([e])[0]} [${e.who.join(",")}]`;
  assert.deepEqual(cal.eventsOn("2027-03-08").map(whose), [
    "2027-03-08 all day Library books due []",
    "2027-03-08 09:00-09:30 Busy [p1]",
    "2027-03-08 13:00-14:00 Busy [p1]",
    "2027-03-08 16:00-17:00 Mia: soccer [p3]",
    "2027-03-08 18:30-19:30 Dinner with Grandma []",
  ]);
  assert.equal(cal.eventsOn("2027-03-08")[3].place, "Field 3");
  assert.deepEqual(cal.eventsOn("2027-03-09").map(whose), [
    "2027-03-09 all day Glass recycling []",
    "2027-03-09 07:00-08:00 Gym [p2]",
    "2027-03-09 08:30-09:15 Sam: dentist [p4]",
    "2027-03-09 09:00-09:30 Busy [p1]",
    "2027-03-09 11:00-12:00 Busy [p1]",
    "2027-03-09 12:00-13:00 Plumber [p2]",
    "2027-03-09 15:30-16:15 Mia: swimming [p3]",
  ]);
  // The recital is in both adults' calendars, one of them private: once, two colors, with its title.
  const recital = cal.eventsOn("2027-03-11").filter((e) => hm(e.start) === "18:00");
  assert.deepEqual(recital.map((e) => [e.title, e.who, e.colors, e.busy]), [["School recital", ["p1", "p2"], [1, 2], false]]);
  assert.ok(cal.eventsBetween("2027-03-01", "2027-03-31").length > 40);

  // A month later, the next read gives a family whose today is that day.
  clock.t = momentOf(ZONE, 2027, 4, 8, 15, 20);
  await cal.tick();
  const then = cal.eventsOn("2027-04-08");
  assert.deepEqual(then.filter((e) => hm(e.start) === "16:00").map(whose), ["2027-04-08 16:00-17:00 Mia: soccer [p3]"]);
  assert.ok(!cal.eventsOn("2027-03-08").some((e) => e.title === "Library books due"));

  // With nobody set up yet, the calendars are everyone's and the children are Sam and Mia.
  const bare = sampleCalendars(() => NOW, ZONE, () => []);
  assert.deepEqual(bare.calendars.map((c) => [c.name, c.who]), [["Family", []], ["Work", []], ["Home", []]]);
  const empty = openCalendars({ db: new DatabaseSync(":memory:"), now: () => NOW, zone: ZONE, fetch: bare.fetch });
  for (const c of bare.calendars) await empty.add(c);
  assert.ok(empty.eventsOn("2027-03-08").some((e) => e.title === "Sam: soccer"));
});

test("a web page, nothing, and half a file are not calendars", () => {
  assert.throws(() => readCalendar(fixture("not-a-calendar.html"), WINDOW), NotACalendar);
  assert.throws(() => readCalendar(fixture("empty.ics"), WINDOW), NotACalendar);
  assert.throws(() => readCalendar("{\"error\":\"not found\"}", WINDOW), NotACalendar);
  assert.throws(() => readCalendar("BEGIN:VCALENDAR\nthis is not\n", WINDOW), NotACalendar);
  const none = readCalendar("BEGIN:VCALENDAR\nVERSION:2.0\nEND:VCALENDAR\n", WINDOW);
  assert.deepEqual([none.events.length, none.inFile], [0, 0]); // an empty calendar is still a calendar
});

test("a private calendar's titles and places are dropped while the file is read", () => {
  const r = readCalendar(fixture("outlook-work.ics"), { ...WINDOW, busy: true });
  assert.equal(r.events.length, 12);
  assert.ok(r.events.every((e) => e.title === "" && e.place === null));
  assert.doesNotMatch(JSON.stringify(r.events), /CONFIDENTIAL|Heron|Room 4B|standup|Seattle|Baltimore|Teams/i);
});

// ---------------------------------------------------------------------------------------------
// Fetching and keeping (calendar.ts)
// ---------------------------------------------------------------------------------------------

test("adding a calendar reads it at once and says what it found", async () => {
  const { cal, net, changes } = open();
  const { calendar, found } = await cal.add({ name: "Family", link: FAMILY });
  assert.equal(found.text, "17 events. Next: Dentist, tomorrow 8:30 AM.");
  assert.deepEqual([found.events, found.inFile, found.name], [17, 9, "Family"]);
  assert.deepEqual(found.next, { title: "Dentist", day: "2027-03-09", start: Date.UTC(2027, 2, 9, 13, 30), allDay: false });
  assert.deepEqual(net.asked, [FAMILY]);
  assert.deepEqual(
    { ...calendar, id: "" },
    {
      id: "", name: "Family", linkEnd: "…ic.ics", linkFrom: "“Family” from Google Calendar", who: [], colors: [], on: true, busy: false, names: true,
      readAt: NOW, triedAt: NOW, error: null, failingSince: null, events: 17, unplaced: { zones: [], events: 0 },
      line: "Updated just now", notes: [],
    },
  );
  assert.ok(changes.includes("events") && changes.includes("calendars"));
  assert.equal(cal.eventsBetween("2027-03-08", "2027-03-14").length, 5);
  assert.deepEqual(cal.keptDays(), { fromDay: "2027-02-01", toDay: "2027-07-31" });
  assert.equal(cal.dayOf(), "2027-03-08");
});

test("a webcal:// link is read as https://, and only http and https that aren't this device are accepted", async () => {
  const { cal, net } = open();
  await cal.add({ name: "Dad", link: DAD.replace("https://", "webcal://"), who: ["p2"] });
  assert.deepEqual(net.asked, [DAD]);
  assert.equal(checkLink(" webcal://example.com/a.ics "), "https://example.com/a.ics");
  for (const bad of ["ftp://example.com/a.ics", "file:///C:/Users/x/cal.ics", "javascript:alert(1)", "not a link", "",
    "http://localhost:8480/api", "http://127.0.0.1:8481/", "https://[::1]/x", "http://[::ffff:127.0.0.1]/", "http://0.0.0.0/",
    "https://user:pass@example.com/a.ics"]) {
    assert.match(await refusal(cal.add({ name: "X", link: bad })), /link|address/i, bad);
  }
  assert.deepEqual(net.asked, [DAD], "none of those was ever asked for");
  assert.equal(cal.list().length, 1);
});

test("5. a link that gives a web page, nothing, or too much is refused in plain words, and nothing is saved", async () => {
  const { cal, net, db } = open();
  const page = "https://calendar.google.com/calendar/u/0/r";
  net.routes.set(page, () => new Response(fixture("not-a-calendar.html"), { headers: { "content-type": "text/html" } }));
  const nothing = "https://example.com/nothing.ics";
  net.routes.set(nothing, () => new Response(fixture("empty.ics")));
  const huge = "https://example.com/huge.ics";
  net.routes.set(huge, () => new Response(new Uint8Array(CALENDAR_RULES.biggestBytes + 1).fill(65)));
  const hugeSaysSo = "https://example.com/huge-with-length.ics";
  net.routes.set(hugeSaysSo, () => new Response("BEGIN:VCALENDAR", { headers: { "content-length": String(50 * 1024 * 1024) } }));

  assert.equal(await refusal(cal.add({ name: "A", link: page })),
    "That address didn't give a calendar. In Google it's the one called Secret address in iCal format.");
  assert.equal(await refusal(cal.add({ name: "B", link: nothing })), "That address gave nothing back. Copy the calendar's link again.");
  assert.equal(await refusal(cal.add({ name: "C", link: huge })), "That calendar is too big for Meadow (over 5 MB).");
  assert.equal(await refusal(cal.add({ name: "D", link: hugeSaysSo })), "That calendar is too big for Meadow (over 5 MB).");
  assert.match(await refusal(cal.add({ name: "E", link: "https://example.com/gone.ics" })), /no calendar at that address \(404\)/);
  net.down = true;
  assert.equal(await refusal(cal.add({ name: "F", link: FAMILY })), "Couldn't reach that address. Check the link, and that Meadow is online.");
  assert.equal(cal.list().length, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM calendar_events").get() as { n: number }).n, 0);
  assert.match(await refusal(cal.add({ name: "", link: FAMILY })), /name/);
  assert.match(await refusal(cal.add({ name: "G", link: FAMILY, who: ["nobody"] })), /household's people/);
});

test("5. when a saved calendar's link starts giving something else, what was saved stays", async () => {
  const { cal, net, clock } = open();
  const { calendar } = await cal.add({ name: "Family", link: FAMILY, who: ["p1"] });
  const saved = cal.eventsBetween("2027-03-01", "2027-03-31");
  assert.equal(saved.length, 11);

  const answers: [() => Response | Promise<Response>, RegExp][] = [
    [() => new Response(fixture("not-a-calendar.html"), { headers: { "content-type": "text/html" } }), /didn't give a calendar/],
    [() => new Response(""), /gave nothing back/],
    [() => new Response(new Uint8Array(CALENDAR_RULES.biggestBytes + 1)), /too big/],
    [() => new Response("Service unavailable", { status: 503 }), /isn't answering right now \(503\)/],
    [() => new Response("Forbidden", { status: 403 }), /won't open that link \(403\)/],
    [() => { throw new Error(`socket hang up talking to ${FAMILY}`); }, /Couldn't reach that address/],
  ];
  for (const [answer, says] of answers) {
    clock.t += 15 * MIN;
    net.routes.set(FAMILY, answer);
    await cal.tick();
    const now = cal.list()[0];
    assert.match(now.error ?? "", says);
    assert.equal(now.line, now.error);
    assert.equal(now.readAt, NOW, "the last good read is still the first one");
    assert.equal(now.failingSince, NOW + 15 * MIN);
    assert.equal(now.events, 17);
    assert.deepEqual(cal.eventsBetween("2027-03-01", "2027-03-31"), saved);
  }

  // A new link that gives no calendar is refused, and the old link stays in use.
  const page = "https://calendar.google.com/calendar/u/0/r";
  net.routes.set(page, () => new Response(fixture("not-a-calendar.html")));
  assert.match(await refusal(cal.change(calendar.id, { link: page })), /didn't give a calendar/);
  net.routes.set(FAMILY, calendarFile("google-family.ics"));
  net.asked.length = 0;
  clock.t += 15 * MIN;
  await cal.tick();
  assert.deepEqual(net.asked, [FAMILY]);
  assert.deepEqual([cal.list()[0].error, cal.list()[0].failingSince, cal.list()[0].readAt], [null, null, clock.t]);
});

test("fetching: three redirects at most, each one checked; fifteen seconds to answer", async () => {
  const { cal, net } = open({ answerMs: 40 });
  const hop = (to: string) => (): Response => new Response(null, { status: 302, headers: { location: to } });
  net.routes.set("https://short.example/a", hop("https://short.example/b"));
  net.routes.set("https://short.example/b", hop("/c"));
  net.routes.set("https://short.example/c", hop(FAMILY));
  await cal.add({ name: "Through three", link: "https://short.example/a" });
  assert.deepEqual(net.asked, ["https://short.example/a", "https://short.example/b", "https://short.example/c", FAMILY]);

  net.routes.set("https://short.example/z", hop("https://short.example/a"));
  assert.match(await refusal(cal.add({ name: "Through four", link: "https://short.example/z" })), /too many times/);

  net.routes.set("https://short.example/inward", hop("http://127.0.0.1:8480/api/state"));
  net.asked.length = 0;
  assert.match(await refusal(cal.add({ name: "Inward", link: "https://short.example/inward" })), /this Meadow itself/);
  assert.deepEqual(net.asked, ["https://short.example/inward"], "the inside address was never asked");

  net.routes.set("https://short.example/file", hop("file:///etc/passwd"));
  assert.match(await refusal(cal.add({ name: "File", link: "https://short.example/file" })), /starts with https/);

  // A provider that never answers: given up on, without the test waiting 15 seconds.
  net.routes.set("https://slow.example/cal.ics", () => new Promise<Response>(() => {}));
  assert.match(await refusal(cal.add({ name: "Slow", link: "https://slow.example/cal.ics" })), /took too long/);
  // One that starts and never finishes.
  net.routes.set("https://slow.example/half.ics", () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("BEGIN:VCALENDAR\r\n")); } })));
  assert.match(await refusal(cal.add({ name: "Half", link: "https://slow.example/half.ics" })), /took too long/);
  assert.equal(cal.list().length, 1);
});

test("every 15 minutes, and Refresh now at most once a minute", async () => {
  const { cal, net, clock } = open();
  await cal.add({ name: "Family", link: FAMILY });
  await cal.add({ name: "Dad", link: DAD, who: ["p2"] });
  net.asked.length = 0;

  clock.t += 14 * MIN;
  await cal.tick();
  assert.deepEqual(net.asked, [], "not yet");
  clock.t += MIN;
  await cal.tick();
  assert.deepEqual(net.asked.sort(), [FAMILY, DAD].sort());
  await cal.tick();
  assert.equal(net.asked.length, 2, "and not again straight after");

  // Refresh now reads at once, whatever the 15 minutes say...
  clock.t += 2 * MIN;
  const first = await cal.refreshNow();
  assert.equal(first.refreshed, true);
  assert.equal(net.asked.length, 4);
  assert.deepEqual(first.calendars.map((c) => c.readAt), [clock.t, clock.t]);
  // ...but asked again within the minute it fetches nothing and says when it may be asked.
  clock.t += 30_000;
  const second = await cal.refreshNow();
  assert.deepEqual([second.refreshed, second.againAt], [false, clock.t + 30_000]);
  assert.equal(net.asked.length, 4);
  clock.t += 31_000;
  assert.equal((await cal.refreshNow()).refreshed, true);
  assert.equal(net.asked.length, 6);

  // A calendar that is switched off is not asked for, and its events don't show.
  const dad = cal.list()[1];
  await cal.change(dad.id, { on: false });
  net.asked.length = 0;
  clock.t += 20 * MIN;
  await cal.tick();
  assert.deepEqual(net.asked, [FAMILY]);
  assert.ok(!cal.eventsBetween("2027-03-18", "2027-03-18").some((e) => e.title === "Plumber"));
  // Switched back on, it is read at once.
  net.asked.length = 0;
  await cal.change(dad.id, { on: true });
  assert.deepEqual(net.asked, [DAD]);
  assert.ok(cal.eventsBetween("2027-03-18", "2027-03-18").some((e) => e.title === "Plumber"));
});

test("the counter moves when events change, and only then", async () => {
  const { cal, net, clock, changes } = open();
  await cal.add({ name: "Family", link: FAMILY });
  const start = cal.revision;
  changes.length = 0;
  clock.t += 15 * MIN;
  await cal.tick();
  assert.equal(cal.revision, start, "the same file again changes nothing");
  assert.deepEqual(changes, ["status"]);
  net.routes.set(FAMILY, () => new Response(fixture("google-family.ics").replace("SUMMARY:Dentist", "SUMMARY:Dentist (Dr. Okafor)")));
  clock.t += 15 * MIN;
  await cal.tick();
  assert.equal(cal.revision, start + 1);
  assert.equal(cal.eventsOn("2027-03-09")[0].title, "Dentist (Dr. Okafor)");
  assert.equal(cal.state().revision, cal.revision);
});

test("6. the link never appears in anything a page could get", async () => {
  const db = new DatabaseSync(":memory:");
  const { cal, net, clock } = open({ db });
  const seen: unknown[] = [];
  const family = await cal.add({ name: "Family", link: FAMILY });
  const dad = await cal.add({ name: "Dad", link: DAD, who: ["p2"] });
  const work = await cal.add({ name: "Work", link: WORK, who: ["p1"], busy: true });
  seen.push(family, dad, work, cal.list(), cal.status(), cal.state(), cal.statusLine());
  seen.push(await cal.change(family.calendar.id, { name: "Family calendar", who: ["p1", "p2"] }));
  seen.push(await cal.change(dad.calendar.id, { link: dad.calendar.linkEnd }), "sending back the link's end keeps the link");
  seen.push(cal.eventsBetween("2027-02-01", "2027-04-30"), await cal.refreshNow());
  seen.push(await cal.setAll(cal.list().map((c) => ({ id: c.id, name: c.name, link: c.linkEnd, who: c.who, on: c.on }))));
  // Failures too: a real network error often has the address in its message.
  net.down = true;
  clock.t += 3 * HOUR;
  await cal.tick();
  seen.push(cal.list(), cal.state(), cal.statusLine(), await cal.refreshNow());
  seen.push(await refusal(cal.add({ name: "Kids", link: KIDS })));
  seen.push(await refusal(cal.change(work.calendar.id, { link: `${WORK}?again=1` })));
  seen.push(await refusal(cal.add({ name: "Again", link: FAMILY })));
  net.down = false;
  net.routes.set(FAMILY, () => new Response(`<html><body>Moved. Try <a href="${FAMILY}">${FAMILY}</a></body></html>`));
  clock.t += 15 * MIN;
  await cal.tick();
  seen.push(cal.list(), cal.statusLine());

  const text = JSON.stringify(seen);
  for (const secret of [FAMILY, DAD, WORK, FAMILY_SECRET, DAD_SECRET, WORK_SECRET, "private-", "calendar.google.com", "icloud.com", "outlook.live.com"]) {
    assert.ok(!text.includes(secret), `a page could have seen ${secret}`);
  }
  assert.ok(text.includes("…ic.ics"), "only the last six characters");
  // The links are still in the database, where the brain needs them.
  assert.ok(dump(db).includes(FAMILY_SECRET));
  assert.deepEqual(cal.list().map((c) => c.linkEnd), ["…ic.ics", "…TI/dad", "…ar.ics"]);
  // Where each link leads, in words: the service and the calendar's own name, never the link.
  assert.deepEqual(cal.list().map((c) => c.linkFrom), ["“Family” from Google Calendar", "“Dad” from iCloud", "“Calendar” from Outlook"]);
});

test("where a link leads, in words: the service, and the calendar's own name once read", () => {
  assert.equal(linkFrom(FAMILY, null), "the Google Calendar link");
  assert.equal(linkFrom(DAD, "Dad"), "“Dad” from iCloud");
  assert.equal(linkFrom("https://outlook.office365.com/owa/calendar/x/y/calendar.ics", null), "the Outlook link");
  // Any other host is part of the link, so it isn't said.
  assert.equal(linkFrom("https://www.school.example.org/events.ics?key=abc", null), "the link you gave");
  assert.equal(linkFrom("https://school.example.org/events.ics", "Lincoln Elementary"), "the link to “Lincoln Elementary”");
  assert.equal(linkFrom("not a link", null), "the link you gave");
  // A look-alike host is not the service.
  assert.equal(linkFrom("https://evilgoogle.com/basic.ics", null), "the link you gave");
});

test("8. with the network off, yesterday's read still fills the views, and the wall says how old it is", async () => {
  const db = new DatabaseSync(":memory:");
  const { cal, net, clock } = open({ db });
  await cal.add({ name: "Family", link: FAMILY });
  await cal.add({ name: "Mia's school", link: KIDS });
  assert.equal(cal.statusLine(), "Updated just now");
  clock.t += 4 * MIN;
  assert.equal(cal.statusLine(), "Updated 4 minutes ago");
  const week = cal.eventsBetween("2027-03-08", "2027-03-14");

  net.down = true;
  clock.t = NOW + 30 * MIN;
  await cal.tick();
  assert.equal(cal.statusLine(), "Updated 30 minutes ago", "under two hours it isn't worth a warning");
  clock.t = momentOf(ZONE, 2027, 3, 8, 12, 5);
  await cal.tick();
  assert.equal(cal.statusLine(), "Couldn't reach Family and 1 more since 10:00 AM. Showing what was saved.");

  // Only one of them down.
  net.down = false;
  net.routes.delete(KIDS);
  await cal.refreshNow();
  assert.equal(cal.statusLine(), "Couldn't reach Mia's school since 10:00 AM. Showing what was saved.");

  // The next day, still down, after a restart: a new reader on the same database.
  net.down = true;
  clock.t = momentOf(ZONE, 2027, 3, 9, 7, 0);
  const again = openCalendars({ db, now: () => clock.t, fetch: net.fetch, people: () => PEOPLE, zone: ZONE });
  await again.tick();
  assert.deepEqual(again.eventsBetween("2027-03-08", "2027-03-14"), week);
  assert.deepEqual(lines(again.eventsOn("2027-03-09")), [
    "2027-03-09 08:30-09:30 Dentist", "2027-03-09 15:30-16:15 Mia: dentist", "2027-03-09 16:00-17:00 Soccer practice",
  ]);
  assert.equal(again.statusLine(), "Couldn't reach Mia's school and 1 more since Monday 10:00 AM. Showing what was saved.");
  assert.equal(again.list()[0].line, "Couldn't reach that address. Check the link, and that Meadow is online.");
});

test("9. the same event in two calendars shows once, with both people; two different events at the same time stay two", async () => {
  const { cal } = open();
  const mum = await cal.add({ name: "Ana", link: FAMILY, who: ["p1"] });
  const dad = await cal.add({ name: "Ben", link: DAD, who: ["p2"] });
  const evening = cal.eventsOn("2027-03-18");
  assert.deepEqual(lines(evening), ["2027-03-18 18:00-19:00 Plumber", "2027-03-18 18:00-19:30 School recital"]);
  const [plumber, recital] = evening;
  // Google wrote the recital in world time and Apple in New York time: it is still one event.
  assert.deepEqual([recital.who, recital.colors], [["p1", "p2"], [1, 2]]);
  assert.deepEqual(recital.calendars, [mum.calendar.id, dad.calendar.id]);
  assert.equal(recital.place, "Lincoln Elementary, Gym");
  assert.deepEqual([plumber.who, plumber.colors, plumber.calendars], [["p2"], [2], [dad.calendar.id]]);
  assert.notEqual(plumber.id, recital.id);
  // If one of the two calendars is everyone's, the event is everyone's.
  await cal.change(mum.calendar.id, { who: [] });
  const shared = cal.eventsOn("2027-03-18").find((e) => e.title === "School recital")!;
  assert.deepEqual([shared.who, shared.colors], [[], []]);
});

test("9. if either calendar shows titles, the title shows", async () => {
  const { cal, net } = open();
  const copy = "https://example.com/the-same-family-calendar.ics";
  net.routes.set(copy, calendarFile("google-family.ics"));
  const a = await cal.add({ name: "Ana (private)", link: FAMILY, who: ["p1"], busy: true });
  const dentist = (): WallEvent => cal.eventsOn("2027-03-09").find((e) => hm(e.start) === "08:30")!;
  assert.deepEqual([dentist().title, dentist().busy, dentist().place], ["Busy", true, null]);
  await cal.add({ name: "Ben", link: copy, who: ["p2"] });
  assert.deepEqual([dentist().title, dentist().busy, dentist().place, dentist().who], ["Dentist", false, "Maple Street Dental, 14 Maple St", ["p1", "p2"]]);
  assert.equal(cal.eventsBetween("2027-03-01", "2027-03-31").length, 11, "nothing is doubled");
  // With that calendar off, only the private one is left.
  await cal.change(cal.list()[1].id, { on: false });
  assert.deepEqual([dentist().title, dentist().who], ["Busy", ["p1"]]);
  assert.equal(a.found.text, "17 events. Next: Busy, tomorrow 8:30 AM.");
});

test("10. names in titles: Mia: dentist, Mia - dentist and Mia's recital are Mia's; Miami trip is nobody's; with the switch off, none are", async () => {
  const { cal } = open();
  const { calendar } = await cal.add({ name: "Kids", link: KIDS });
  const whose = (): Record<string, string[]> =>
    Object.fromEntries(cal.eventsBetween("2027-03-08", "2027-04-02").map((e) => [e.title, e.who]));
  assert.deepEqual(whose(), {
    "Mia: dentist": ["p3"], "Mia - dentist": ["p3"], "Mia's recital": ["p3"],
    "sam soccer": ["p4"], "Samosas for the bake sale": [], "Dinner with Sam": [], "Miami trip": [],
  });
  const mine = cal.eventsOn("2027-03-09")[0];
  assert.deepEqual([mine.title, mine.colors], ["Mia: dentist", [3]], "the title stays as written; the color is Mia's");

  await cal.change(calendar.id, { names: false });
  assert.ok(Object.values(whose()).every((w) => w.length === 0));

  // A calendar shared by two people works the same way; one person's calendar is all theirs.
  await cal.change(calendar.id, { names: true, who: ["p1", "p2"] });
  assert.deepEqual([whose()["Mia: dentist"], whose()["Miami trip"]], [["p3"], ["p1", "p2"]]);
  await cal.change(calendar.id, { who: ["p4"] });
  assert.ok(Object.values(whose()).every((w) => w.length === 1 && w[0] === "p4"));

  assert.equal(personInTitle("Mia’s recital", PEOPLE)?.id, "p3");
  assert.equal(personInTitle("MIA — swim", PEOPLE)?.id, "p3");
  assert.equal(personInTitle("Mia", PEOPLE)?.id, "p3");
  assert.equal(personInTitle("Mia'san party", PEOPLE), null);
  assert.equal(personInTitle("Anabel: violin", PEOPLE), null);
  const longer = [...PEOPLE, { id: "p5", name: "Mia Rose", color: 5 }];
  assert.equal(personInTitle("Mia Rose: ballet", longer)?.id, "p5");
  assert.equal(personInTitle("x", [{ id: "p9", name: "C++ (Dad)", color: 1 }]), null);
});

test("11. a calendar set to Busy gives no title or place to any page, and none is in the database", async () => {
  const db = new DatabaseSync(":memory:");
  const { cal, net, clock } = open({ db });
  const hidden = /CONFIDENTIAL|Quarterly|Heron|Offsite|Room 4B|standup|Seattle|Baltimore|Teams/i;
  const added = await cal.add({ name: "Ana's work", link: WORK, who: ["p1"], busy: true });
  const events = cal.eventsBetween("2027-03-01", "2027-03-31");
  assert.equal(events.length, 12);
  assert.ok(events.every((e) => e.title === "Busy" && e.busy && e.place === null));
  assert.deepEqual([events[4].day, hm(events[4].start), hm(events[4].end), events[4].who, events[4].colors],
    ["2027-03-09", "10:00", "11:30", ["p1"], [1]], "the times and the person are still there");
  clock.t += 15 * MIN;
  await cal.tick();
  const pages = JSON.stringify([added, events, cal.list(), cal.state(), await cal.refreshNow(), cal.eventsBetween("2027-03-01", "2027-03-31")]);
  assert.doesNotMatch(pages, hidden);
  assert.doesNotMatch(dump(db), hidden);
  assert.equal(added.found.text, "12 events. Next: Busy, tomorrow 10:00 AM.");

  // A calendar that showed titles and is then made private loses them at once, without the network.
  const kids = await cal.add({ name: "Kids", link: KIDS });
  assert.match(dump(db), /Mia: dentist/);
  net.down = true;
  await cal.change(kids.calendar.id, { busy: true });
  assert.doesNotMatch(dump(db), /dentist|recital|Miami|soccer|Samosas|Dinner/i);
  const kidsNow = cal.eventsBetween("2027-03-08", "2027-04-02").filter((e) => e.calendars.includes(kids.calendar.id));
  assert.equal(kidsNow.length, 7);
  assert.ok(kidsNow.every((e) => e.title === "Busy" && e.busy && e.who.length === 0), "and a hidden title names nobody");
  // Made public again, it is read again for its titles.
  net.down = false;
  await cal.change(kids.calendar.id, { busy: false });
  assert.equal(cal.eventsOn("2027-03-09").find((e) => e.calendars.includes(kids.calendar.id))!.title, "Mia: dentist");
});

test("12. a thirteenth calendar is refused in plain words", async () => {
  const { cal, net } = open();
  for (let i = 1; i <= 13; i++) net.routes.set(`https://example.com/cal-${i}.ics`, calendarFile("zone-named-only.ics"));
  for (let i = 1; i <= 12; i++) await cal.add({ name: `Calendar ${i}`, link: `https://example.com/cal-${i}.ics` });
  net.asked.length = 0;
  assert.equal(await refusal(cal.add({ name: "One too many", link: "https://example.com/cal-13.ics" })),
    "Meadow shows up to 12 calendars. Remove one to add another.");
  assert.deepEqual(net.asked, [], "refused before asking anyone");
  assert.equal(cal.list().length, 12);
  assert.equal(cal.eventsOn("2027-03-08").length, 1, "twelve copies of one event are one event");
  cal.remove(cal.list()[0].id);
  await cal.add({ name: "Now there's room", link: "https://example.com/cal-13.ics" });
  assert.equal(cal.list().length, 12);
});

test("settings: changing, removing, and the whole list at once", async () => {
  const db = new DatabaseSync(":memory:");
  const { cal, net } = open({ db });
  const family = (await cal.add({ name: "Family", link: FAMILY })).calendar;
  const dad = (await cal.add({ name: "Dad", link: DAD, who: ["p2"] })).calendar;
  assert.match(await refusal(cal.add({ name: "Family again", link: FAMILY })), /already in the list/);

  const changed = await cal.change(dad.id, { name: "  Ben's  calendar ", who: ["p2", "p2"] });
  assert.deepEqual([changed.calendar.name, changed.calendar.who, changed.calendar.colors, changed.found], ["Ben's calendar", ["p2"], [2], null]);
  assert.match(await refusal(cal.change("cal-nope", { name: "x" })), /isn't in the list/);
  assert.match(await refusal(cal.change(dad.id, { busy: "yes" as unknown as boolean })), /on or off/);
  assert.match(await refusal(cal.change(dad.id, { who: "p2" as unknown as string[] })), /belongs to/);

  // The whole list: Dad first, Family renamed, Kids added, in that order.
  net.asked.length = 0;
  const all = await cal.setAll([
    { id: dad.id, name: "Dad", who: ["p2"], on: true },
    { id: family.id, name: "Everyone", link: "", who: [], on: true },
    { name: "Kids", link: KIDS, who: [], on: true },
  ]);
  assert.deepEqual(all.calendars.map((c) => c.name), ["Dad", "Everyone", "Kids"]);
  assert.deepEqual(net.asked, [KIDS], "only the new link was read");
  assert.deepEqual(Object.values(all.found).map((f) => f.text), ["7 events. Next: Mia: dentist, tomorrow 3:30 PM."]);

  // If a new one in the list is refused, nothing in the list is changed.
  assert.match(await refusal(cal.setAll([
    { id: dad.id, name: "Renamed" },
    { name: "Broken", link: "https://example.com/gone.ics" },
  ])), /no calendar at that address/);
  assert.deepEqual(cal.list().map((c) => c.name), ["Dad", "Everyone", "Kids"]);

  // Leaving one out removes it and its events.
  const fewer = await cal.setAll([{ id: family.id }, { id: all.calendars[2].id }]);
  assert.deepEqual(fewer.calendars.map((c) => c.name), ["Everyone", "Kids"]);
  assert.ok(!cal.eventsOn("2027-03-18").some((e) => e.title === "Plumber"));
  assert.doesNotMatch(dump(db), /Plumber/);
  assert.deepEqual(cal.remove(family.id).map((c) => c.name), ["Kids"]);
  assert.doesNotMatch(dump(db), /Dentist|Soccer/);
  assert.equal((await cal.setAll([])).calendars.length, 0);
  assert.equal(cal.statusLine(), "");
});

test("events for a page: several days, the 93-day limit, an unknown zone said on the calendar's line", async () => {
  const { cal, net } = open();
  await cal.add({ name: "Family", link: FAMILY });
  const visit = cal.eventsBetween("2027-03-18", "2027-03-22").filter((e) => e.title === "Grandma visits");
  assert.deepEqual(visit.map((e) => [e.day, e.firstDay, e.lastDay]), [
    ["2027-03-19", "2027-03-19", "2027-03-21"], ["2027-03-20", "2027-03-19", "2027-03-21"], ["2027-03-21", "2027-03-19", "2027-03-21"],
  ]);
  assert.equal(new Set(visit.map((e) => e.id)).size, 1);
  assert.deepEqual(lines(cal.eventsOn("2027-03-20")), ["2027-03-20 all day Grandma visits"]);
  assert.deepEqual(lines(cal.eventsOn("2027-03-13")), ["2027-03-13 10:00-11:00 Busy"], "an event with no title is Busy");
  // All-day first, then by time.
  assert.deepEqual(lines(cal.eventsBetween("2027-03-11", "2027-03-12")).map((l) => l.slice(0, 22)), ["2027-03-11 12:00-13:00", "2027-03-12 all day Sch"]);

  assert.equal(cal.eventsBetween("2027-02-01", "2027-05-05").length > 0, true); // 93 days
  assert.throws(() => cal.eventsBetween("2027-02-01", "2027-05-06"), /at most 93 days/);
  assert.throws(() => cal.eventsBetween("2027-03-09", "2027-03-08"), CalendarRefusal);
  assert.throws(() => cal.eventsBetween("March 9", "2027-03-10"), CalendarRefusal);

  net.routes.set("https://example.com/club.ics", calendarFile("zone-unknown.ics"));
  net.routes.set("https://example.com/leaky.ics", calendarFile("broken-line.ics"));
  const club = (await cal.add({ name: "Chess club", link: "https://example.com/club.ics" })).calendar;
  assert.deepEqual(club.notes, ["1 event uses a time zone Meadow doesn't know (Kitchen Time). It is shown as if in this home's time."]);
  assert.deepEqual(club.unplaced, { zones: ["Kitchen Time"], events: 1 });
  const leaky = (await cal.add({ name: "Leaky", link: "https://example.com/leaky.ics" })).calendar;
  assert.deepEqual(leaky.notes, ["1 event couldn't be read and was left out."]);
});

test("the tables: made once, safe to make again, and a table from the page's first sketch is brought up to date", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE calendar_events (
    source TEXT NOT NULL, id TEXT NOT NULL, day TEXT NOT NULL, start INTEGER, end INTEGER,
    all_day INTEGER NOT NULL, title TEXT NOT NULL, place TEXT, PRIMARY KEY (source, id));`);
  makeCalendarTables(db);
  makeCalendarTables(db);
  const cols = (db.prepare("PRAGMA table_info(calendar_events)").all() as { name: string }[]).map((c) => c.name);
  assert.ok(cols.includes("end_day"));
  // A calendars table from before the file's own name was kept gets that column too.
  const db2 = new DatabaseSync(":memory:");
  db2.exec(`CREATE TABLE calendars (
    id TEXT PRIMARY KEY, position INTEGER NOT NULL, name TEXT NOT NULL, link TEXT NOT NULL,
    who TEXT NOT NULL DEFAULT '[]', busy INTEGER NOT NULL DEFAULT 0, names INTEGER NOT NULL DEFAULT 1, is_on INTEGER NOT NULL DEFAULT 1,
    read_at INTEGER, tried_at INTEGER, error TEXT, failing_since INTEGER,
    events INTEGER NOT NULL DEFAULT 0, unplaced TEXT NOT NULL DEFAULT '{"zones":[],"events":0}',
    skipped INTEGER NOT NULL DEFAULT 0, digest TEXT);`);
  makeCalendarTables(db2);
  makeCalendarTables(db2);
  assert.ok((db2.prepare("PRAGMA table_info(calendars)").all() as { name: string }[]).some((c) => c.name === "file_name"));
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
  assert.deepEqual(tables, ["calendar_events", "calendars"]);
});
