import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { morningOverview } from "../src/core/morning.ts";
import { openDatabase } from "../src/core/db.ts";
import { loadRegistry } from "../src/core/registry.ts";
import { hubRequest } from "../src/core/hub.ts";
import { WALL } from "../src/core/lock.ts";
import { Wall } from "../src/core/wall.ts";
import { momentAt } from "../src/shared/days.js";

const day = "2026-12-14";
const at = (hhmm: string) => momentAt(day, hhmm);
const input = (): Parameters<typeof morningOverview>[0] => ({
  t: at("07:30"), people: [], weatherFailed: false,
  ctx: { quiet: false, signals: {}, alerts: [] },
  feeds: [{ on: true, readAt: at("07:25"), error: null }],
  today: { day, title: "Today", now: [], events: [], sections: [], weather: null, empty: true, next: null },
});
const signal = (data = {}) => ({ data, reason: "sample", relevance: 1 });

test("a regular brain sends no morning data by default", () => {
  const db = openDatabase(":memory:");
  try {
    const reg = loadRegistry(fileURLToPath(new URL("../src/extensions", import.meta.url)));
    const wall = new Wall(db, reg, { tickMs: 30_000, test: false, weather: false });
    assert.equal("morning" in wall.state(), false);
    hubRequest(wall,WALL,"morning",{enabled:true});
    const next=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
    assert.equal(next.state().morningOn,true);
    hubRequest(next,WALL,"morning",{enabled:false});
    assert.equal("morning" in next.state(),false);
  } finally { db.close(); }
});

test("the local morning window respects quiet hours, cooking, timers and alerts", () => {
  const x = input();
  for (const time of ["05:59", "09:30", "20:00"]) assert.equal(morningOverview({ ...x, t: at(time) }), null);
  for (const time of ["06:00", "09:29"]) assert.equal(morningOverview({ ...x, t: at(time) })?.until, at("09:30"));
  x.ctx.quiet = true;
  assert.equal(morningOverview(x), null);
  x.ctx.quiet = false;
  for (const s of ["timers.running", "cooking.session"]) {
    x.ctx.signals = { [s]: signal() };
    assert.equal(morningOverview(x), null);
  }
  x.ctx.signals = {};
  x.ctx.alerts = [{ id: "1", kind: "timer", title: "Eggs", since: x.t }];
  assert.equal(morningOverview(x), null);
});

test("an empty day, missing calendar, failed read and old data are distinct", () => {
  const x = input();
  const status = () => morningOverview(x)!.cards[0].data.more;
  assert.equal(status(), "No more events today");
  x.feeds = [];
  assert.equal(status(), "No calendar connected");
  x.feeds = null;
  assert.equal(status(), "Calendar unavailable");
  x.feeds = [{ on: false, readAt: null, error: null }];
  assert.equal(status(), "Calendars are off");
  x.feeds[0].on = true;
  assert.equal(status(), "Calendar may be out of date");
  x.feeds[0].readAt = at("05:30");
  assert.equal(status(), "Calendar may be out of date");
});

test("show a current event and an all-day reminder without changing Today or adding private details", () => {
  const x = input();
  const event = { id: "1", day, title: "Busy", who: [], place: "Private", start: at("07:00"), end: at("08:00"), allDay: false, on: true, over: false };
  x.today.events = [
    { ...event, id: "2", title: "Bring books", allDay: true, on: false, start: null, end: null },
    { ...event, id: "3", title: "Past", on: false, over: true },
    event,
    { ...event, id: "4", title: "Later", on: false, start: at("10:00") },
  ];
  const data = morningOverview(x)!.cards[0].data;
  assert.deepEqual(JSON.parse(JSON.stringify(data.rows)), [{ time: "Now", label: "Busy" }, { time: "All day", label: "Bring books" }]);
  assert.equal(data.more, "+1 more event");
  assert.equal(x.today.events[0].title, "Bring books");
});

test("missing weather makes no forecast, and a failed refresh marks cached weather", () => {
  const x = input();
  const weather = () => morningOverview(x)!.cards[1].data;
  assert.deepEqual(weather(), { title: "Forecast unavailable" });
  x.today.weather = { title: "Rain likely", hours: [1,2], asOf: x.t, stale: false };
  assert.equal(weather().stale, false);
  assert.equal("hours" in weather(), false);
  x.weatherFailed = true;
  assert.equal(weather().stale, true);
  x.today.weather.stale = true;
  x.weatherFailed = false;
  assert.equal(weather().stale, true);
});

test("one extra item, prioritizing pickup, current chores, pinned items, then planned dinner", () => {
  const x = input();
  const extra = () => morningOverview(x)!.cards.slice(2).map((c) => c.card);
  assert.deepEqual(extra(), []);
  x.today.sections = [{ applet: "meals", name: "Meals", cards: [{ applet: "meals", card: "meals.tonight", level: "board",
    from: at("00:00"), until: at("24:00"), current: true, data: { meal: "Pasta" }, reason: "Dinner" }] }];
  x.ctx.signals["lists.pinned"] = signal({ first: "" });
  assert.deepEqual(extra(), ["meals.tonight"]);
  for (const [key, card] of [["lists.pinned", "lists.pinned"], ["chores.left", "chores.left"], ["collection.next", "collection"]]) {
    x.ctx.signals[key] = signal({ first: "Books" });
    assert.deepEqual(extra(), [card]);
  }
});
