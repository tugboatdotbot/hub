// Checks for Meadow's core rules. Run: node --test tests/core.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { openDatabase, type DB } from "../src/core/db.ts";
import { getOffset, now, setOffset } from "../src/core/clock.ts";
import { loadRegistry } from "../src/core/registry.ts";
import { startTimer, cancelTimer, acknowledgeTimer, runningTimers } from "../src/core/timers.ts";
import { postNote, finishNote, openNotes, reopenNote } from "../src/core/notes.ts";
import { openRecipe, goToStep, finishCooking, getSession } from "../src/core/cooking.ts";
import { computeContext, spanText, nextPickup, readyTitle } from "../src/core/signals.ts";
import { choose } from "../src/core/chooser.ts";
import { parseHourly, weatherSignal, refreshWeather, lastForecast } from "../src/core/weather.ts";
import { getSettings, updateSettings, inQuietHours } from "../src/core/settings.ts";
import { sunTimes } from "../src/core/sun.ts";
import { startOfDay } from "../src/core/clock.ts";
import { sampleFetcher } from "../src/core/sample-weather.ts";
import { Wall, Refusal } from "../src/core/wall.ts";
import { searchPlaces } from "../src/core/places.ts";
import { Pairing } from "../src/core/phone.ts";
import { screenToken } from "../src/core/server.ts";
import { refreshSpace, lastSpace, sampleSpaceFetcher, spaceSignal } from "../src/core/space.ts";
import { LEVELS } from "../src/core/settings.ts";
import { judge, needed, LEVELS as SCREEN_LEVELS } from "../src/shell/levels.js";

const OS = fileURLToPath(new URL("../src", import.meta.url));
const EXT = join(OS, "extensions");
const FIX = join(OS, "..", "tests", "fixtures");
const reg = loadRegistry(EXT);
const tmp = mkdtempSync(join(tmpdir(), "meadow-test-"));
let n = 0;
const opened: DB[] = [];
const fresh = (): { db: DB; file: string } => {
  const file = join(tmp, `t${++n}.sqlite3`);
  const db = openDatabase(file);
  opened.push(db);
  return { db, file };
};
/** Set the core's clock to a local time today (or another day). */
function at(h: number, m = 0, dayOffset = 0): number {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  d.setHours(h, m, 0, 0);
  setOffset(d.getTime() - Date.now());
  return d.getTime();
}

test.after(() => {
  setOffset(0);
  for (const db of opened) { try { db.close(); } catch { /* already closed */ } }
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows may still hold a file; it's a temp folder */ }
});

test("the bundled extensions load and pass their checks", () => {
  // What is bundled is read from the folders, so the next applet (Meals) doesn't break this: every applet folder is
  // an applet, and the cards are the built-in ones plus each applet's own, named "<applet>.<card>".
  const folders = (dir: string) => readdirSync(join(EXT, dir), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  const applets = folders("applets").sort();
  const appletCards = applets.flatMap((id) => ((JSON.parse(readFileSync(join(EXT, "applets", id, "applet.json"), "utf8")).cards ?? []) as string[]).map((c) => `${id}.${c}`));
  assert.deepEqual([...reg.cards.keys()].sort(), [...folders("cards"), ...appletCards].sort());
  for (const card of ["collection", "daylight", "note", "recipe", "setup", "space", "timers", "weather", "calendar.soon", "calendar.today", "calendar.tomorrow", "chores.left", "lists.summary", "stars.enough"]) assert.ok(reg.cards.has(card), `the ${card} card is bundled`);
  for (const [id, card] of reg.cards) if (id.includes(".")) assert.equal(card.applet, id.split(".")[0], `${id} belongs to its applet`);
  assert.deepEqual([...reg.scenes.keys()].sort(), ["aurora", "meadow"]);
  assert.equal(reg.scenes.get("aurora")!.data, "space.weather");
  assert.ok(reg.slides.has("meadow-alone") && reg.slides.get("meadow-alone")!.cards.length === 0);
  assert.deepEqual([...reg.applets.keys()].sort(), applets);
  for (const id of ["calendar", "chores", "cook", "lists", "note", "stars", "timer"]) assert.ok(reg.applets.has(id), `the ${id} applet is bundled`);
  assert.ok(reg.recipes.has("carrot-salad"));
});

test("an applet may not ask for the wall's own abilities", () => {
  const root = join(tmp, "bad-ext");
  cpSync(EXT, root, { recursive: true });
  const file = join(root, "applets", "timer", "applet.json");
  const applet = JSON.parse(readFileSync(file, "utf8"));
  applet.abilities.push("wall.control");
  writeFileSync(file, JSON.stringify(applet));
  assert.throws(() => loadRegistry(root), /belongs to Meadow's own screen/);
});

test("a card may not use a part the screen doesn't know", () => {
  const root = join(tmp, "bad-card");
  cpSync(EXT, root, { recursive: true });
  mkdirSync(join(root, "cards", "odd"), { recursive: true });
  writeFileSync(join(root, "cards", "odd", "card.json"), JSON.stringify({ id: "odd", version: 1, name: "Odd", data: "x", layout: [{ part: "script" }] }));
  assert.throws(() => loadRegistry(root), /unknown part "script"/);
});

test("timers: a double tap starts one timer, and it survives a restart", () => {
  const { db, file } = fresh();
  at(15, 0);
  const a = startTimer(db, { requestId: "cook:s1:roast", label: "Carrots", seconds: 1200 }, "applet:cook");
  const b = startTimer(db, { requestId: "cook:s1:roast", label: "Carrots", seconds: 1200 }, "applet:cook");
  assert.equal(a.id, b.id);
  assert.equal(runningTimers(db).length, 1);
  db.close();
  const again = openDatabase(file);
  const [t] = runningTimers(again);
  assert.equal(t.label, "Carrots");
  assert.equal(t.dueAt - t.startedAt, 1_200_000);
  again.close();
});

test("timers: due timers become alerts; cancel only before due, acknowledge only after", () => {
  const { db } = fresh();
  at(15, 0);
  const t = startTimer(db, { requestId: "timer-abc1", label: "Pasta", seconds: 600 }, "applet:timer");
  assert.throws(() => acknowledgeTimer(db, t.id), /isn't due yet/);
  assert.equal(computeContext(db, getSettings(db), reg.recipes, now()).alerts.length, 0);
  at(15, 11); // a minute past due (exactly at 15:10 the result depends on milliseconds)
  const ctx = computeContext(db, getSettings(db), reg.recipes, now());
  assert.deepEqual(ctx.alerts.map((a) => a.title), ["Pasta is ready"]);
  assert.equal(readyTitle("Carrots"), "Carrots are ready");
  assert.equal(readyTitle("Timer"), "Time's up");
  assert.throws(() => cancelTimer(db, t.id), /already due/);
  assert.equal(acknowledgeTimer(db, t.id).status, "acknowledged");
  assert.equal(acknowledgeTimer(db, t.id).status, "acknowledged"); // a repeated tap changes nothing
  assert.equal(computeContext(db, getSettings(db), reg.recipes, now()).alerts.length, 0);
});

test("timers: bad requests are refused in plain words", () => {
  const { db } = fresh();
  assert.throws(() => startTimer(db, { label: "Tea", seconds: 60 }, "shell"), /request id/);
  assert.throws(() => startTimer(db, { requestId: "tea-0001", label: "", seconds: 60 }, "shell"), /Name the timer/);
  assert.throws(() => startTimer(db, { requestId: "tea-0001", label: "Tea", seconds: 0 }, "shell"), /1 second to 24 hours/);
});

test("notes: posting twice makes one note; finishing is safe to repeat; a stale view can't finish a changed note", () => {
  const { db } = fresh();
  at(16, 0);
  const strokes = [{ w: 0.009, pts: [[0.1, 0.2], [0.3, 0.4], [2, -1]] }];
  const a = postNote(db, { strokes, by: "Sam", requestId: "note-00000001" });
  const b = postNote(db, { strokes, by: "Sam", requestId: "note-00000001" });
  assert.equal(a.id, b.id);
  assert.deepEqual(a.strokes![0].pts[2], [1, 0], "points are kept on the sheet");
  assert.throws(() => finishNote(db, { id: a.id, revision: 5 }), /changed/);
  const done = finishNote(db, { id: a.id, revision: 0 });
  assert.equal(done.status, "done");
  assert.equal(finishNote(db, { id: a.id, revision: 0 }).status, "done"); // second tap: nothing to do
  assert.equal(openNotes(db).length, 0);
  assert.throws(() => postNote(db, {}), /Write or draw/);
});

test("notes: Undo puts a cleared note back once; a stale or late Undo is refused", () => {
  const { db } = fresh();
  at(16, 0);
  const a = postNote(db, { text: "Top shelf", by: "Sam" });
  const done = finishNote(db, { id: a.id, revision: 0 });
  const back = reopenNote(db, { id: a.id, revision: done.revision });
  assert.equal(back.status, "open");
  assert.equal(back.revision, done.revision + 1);
  assert.equal(reopenNote(db, { id: a.id, revision: done.revision }).revision, back.revision, "a second Undo changes nothing");
  assert.equal(openNotes(db).length, 1);
  // Cleared again: the first clearing's Undo is out of date now.
  const again = finishNote(db, { id: a.id, revision: back.revision });
  assert.throws(() => reopenNote(db, { id: a.id, revision: done.revision }), /changed/);
  // Too late: Undo lasts a few minutes.
  at(16, 10);
  assert.throws(() => reopenNote(db, { id: a.id, revision: again.revision }), /too late/);
  assert.throws(() => reopenNote(db, { id: "nope", revision: 0 }), /gone/);
  assert.equal(openNotes(db).length, 0);
});

test("notes: at most six on the wall", () => {
  const { db } = fresh();
  for (let i = 0; i < 6; i++) postNote(db, { text: `Note ${i}` });
  assert.throws(() => postNote(db, { text: "one more" }), /six notes/);
});

test("cooking: the place is kept, reopening resumes, and an old view can't move the step", () => {
  const { db, file } = fresh();
  const s = openRecipe(db, reg.recipes, { recipeId: "carrot-salad" });
  goToStep(db, reg.recipes, { sessionId: s.id, stepId: "roast-carrots" });
  assert.equal(openRecipe(db, reg.recipes, { recipeId: "carrot-salad" }).id, s.id);
  assert.throws(() => goToStep(db, reg.recipes, { sessionId: "old-view", stepId: "heat" }), /out of date/);
  assert.throws(() => goToStep(db, reg.recipes, { sessionId: s.id, stepId: "nope" }), /isn't in this recipe/);
  db.close();
  const again = openDatabase(file);
  assert.equal(getSession(again)!.stepId, "roast-carrots");
  finishCooking(again, { sessionId: s.id });
  assert.notEqual(openRecipe(again, reg.recipes, { recipeId: "carrot-salad" }).id, s.id);
  again.close();
});

test("weather: the saved reply parses, and dry and rainy hours read plainly", async () => {
  const json = JSON.parse(readFileSync(join(FIX, "nws-hourly.json"), "utf8"));
  const t = Date.parse(json.properties.periods[0].startTime) + 60_000;
  const f = parseHourly(json, 38.8894, -77.0352, t);
  assert.equal(f.hours.length, 24);
  assert.equal(f.hours[0].temp, 39);
  const sunset = t + 6 * 3600_000;
  const dry = weatherSignal(f, t, sunset, (x) => new Date(x).getHours() + ":00")!;
  assert.equal(dry.data.title, "Dry for the next few hours");
  assert.equal(dry.relevance, 0.55);
  const mixed=structuredClone(f);
  mixed.hours[0].pop=35;
  const possible=weatherSignal(mixed,t,sunset,String)!;
  assert.equal(possible.data.title,"Rain possible now");
  assert.equal(possible.dryUntil,null,"never promise dry weather until an hour that has already started");
  mixed.hours[0].pop=null;
  mixed.hours[1].pop=35;
  assert.equal(weatherSignal(mixed,t,sunset,String),null,"an unknown hour cannot be called dry");
  assert.equal(weatherSignal(f, t + 4 * 3600_000, sunset, String), null, "a forecast over three hours old isn't shown");
  assert.equal(weatherSignal(f, t, sunset, String, t + 3600_000)!.relevance, 0.3, "before sunrise, dry weather is only a quiet fact");

  const { db } = fresh();
  const t0 = at(13, 30);
  await refreshWeather(db, 38.8894, -77.0352, sampleFetcher(FIX, "rain"), t0);
  const wet = weatherSignal(lastForecast(db), t0, t0 + 4 * 3600_000, (x) => new Date(x).toLocaleTimeString("en-US", { hour: "numeric" }))!;
  assert.match(wet.data.title, /^Rain likely around 3 PM$/);
  assert.equal(wet.relevance, 0.75);
  assert.equal(wet.data.hours.length, 12);
});

test("the chooser: the painting alone when nothing matters, and at night", () => {
  const { db } = fresh();
  const t = at(11, 0);
  const ctx = computeContext(db, getSettings(db), reg.recipes, t);
  const pick = choose({ registry: reg, signals: ctx.signals, quiet: false, recent: [], notNow: {}, t });
  assert.equal(pick.slide, "meadow-alone");
  const night = choose({ registry: reg, signals: { "notes.latest": { data: {}, relevance: 0.9, reason: "x" } }, quiet: true, recent: [], notNow: {}, t });
  assert.equal(night.slide, "meadow-alone");
  assert.equal(night.reason, "Quiet hours");
});

test("the chooser: a fresh note wins, says why, and Not now hides it", () => {
  const { db } = fresh();
  const t = at(16, 0);
  postNote(db, { text: "Top shelf", by: "Sam" });
  setOffset(t + 20 * 60_000 - Date.now());
  const ctx = computeContext(db, getSettings(db), reg.recipes, now());
  const pick = choose({ registry: reg, signals: ctx.signals, quiet: false, recent: [], notNow: {}, t: now() });
  assert.equal(pick.slide, "note");
  assert.equal(pick.reason, "Picked because Sam left a note 20 min ago");
  const hidden = choose({ registry: reg, signals: ctx.signals, quiet: false, recent: [], notNow: { note: now() + 1000 }, t: now() });
  assert.notEqual(hidden.slide, "note");
});

test("the chooser: rain soon picks the walk slide; showing it again and again gives way to the painting", async () => {
  const { db } = fresh();
  const t = at(13, 30);
  await refreshWeather(db, 38.8894, -77.0352, sampleFetcher(FIX, "rain"), t);
  const ctx = computeContext(db, getSettings(db), reg.recipes, t);
  const inp = { registry: reg, signals: ctx.signals, quiet: false, notNow: {}, t };
  const first = choose({ ...inp, recent: [] });
  assert.equal(first.slide, "walk");
  assert.match(first.reason, /rain is likely around 3 PM/);
  const later = choose({ ...inp, recent: ["walk", "walk", "walk"] });
  assert.equal(later.slide, "meadow-alone");
});

test("the wall: abilities are checked for every caller", () => {
  const { db } = fresh();
  at(15, 0);
  const wall = new Wall(db, reg, { tickMs: 30_000, test: false, weather: false });
  const refuse = (caller: string, method: string, params = {}) =>
    assert.throws(() => wall.call(caller, method, params), (e: unknown) => e instanceof Refusal && e.status === 403);
  refuse("applet:note", "timers.start", { requestId: "x-0001", label: "Tea", seconds: 60 });
  refuse("applet:cook", "notes.post", { text: "hi" });
  refuse("applet:cook", "wall.focus", { applet: null });
  refuse("applet:timer", "settings.set", { members: [] });
  refuse("card:note", "notes.post", { text: "hi" });
  refuse("card:weather", "notes.done", { id: "x" });
  refuse("shell", "test.clock", { byMs: 1 }); // only in test mode
  assert.equal((wall.call("applet:timer", "timers.start", { requestId: "tea-0001", label: "Tea", seconds: 60 }) as { label: string }).label, "Tea");
  const note = wall.call("applet:note", "notes.post", { text: "Back soon" }) as { id: string };
  assert.equal(wall.pick.slide, "note", "a posted note goes up at once");
  wall.call("card:note", "notes.done", { id: note.id, revision: 0 });
  assert.notEqual(wall.pick.slide, "note", "a finished note's slide ends");
  wall.stop();
});

test("the wall: nothing rotates while an applet is open", () => {
  const { db } = fresh();
  at(15, 0);
  const wall = new Wall(db, reg, { tickMs: 30_000, test: true, weather: false });
  wall.call("shell", "wall.focus", { applet: "cook" });
  const before = wall.pick.slide;
  wall.call("applet:note", "notes.post", { text: "Back soon" }); // would normally jump to the note
  assert.equal(wall.pick.slide, before);
  wall.call("shell", "wall.focus", { applet: null });
  assert.equal(wall.pick.slide, "note");
  wall.stop();
});

test("the wall: Mark done offers Undo, and Undo brings the note back up", () => {
  const { db } = fresh();
  at(15, 0);
  const wall = new Wall(db, reg, { tickMs: 30_000, test: false, weather: false });
  const note = wall.call("applet:note", "notes.post", { text: "Back soon", by: "Sam" }) as { id: string };
  const out = wall.call("card:note", "notes.done", { id: note.id, revision: 0 }) as { undo?: { call: string; params: Record<string, unknown>; label: string } };
  assert.equal(out.undo?.label, "Note cleared");
  assert.notEqual(wall.pick.slide, "note");
  const repeat = wall.call("card:note", "notes.done", { id: note.id, revision: 0 }) as { undo?: unknown };
  assert.equal(repeat.undo, undefined, "only the tap that cleared it offers Undo");
  wall.call("shell", out.undo!.call, out.undo!.params);
  assert.equal(wall.ctx.signals["notes.latest"]?.data.id, note.id);
  assert.equal(wall.pick.slide, "note", "the note goes straight back up");
  wall.stop();
});

test("the wall: tapping the pinned note shows its slide for one turn, even in quiet hours", () => {
  const { db } = fresh();
  at(15, 0);
  const wall = new Wall(db, reg, { tickMs: 30_000, test: true, weather: false });
  const refuse = (caller: string) => assert.throws(() => wall.call(caller, "wall.show", { slide: "note" }), (e: unknown) => e instanceof Refusal && e.status === 403);
  refuse("applet:note");
  refuse("card:note");
  assert.throws(() => wall.call("shell", "wall.show", { slide: "note" }), /nothing to show/);
  postNote(db, { text: "Milk for the morning", by: "Alex" });
  at(23, 30); // quiet hours: only the painting
  wall.heartbeat();
  wall.call("shell", "test.clock", { byMs: 0, tick: true });
  assert.equal(wall.pick.slide, "meadow-alone");
  wall.call("shell", "wall.show", { slide: "note" });
  assert.equal(wall.pick.slide, "note");
  assert.match(wall.pick.reason, /^Shown because you asked · Alex left a note/);
  wall.heartbeat(); // a second later: it stays up
  assert.equal(wall.pick.slide, "note");
  wall.call("shell", "test.clock", { byMs: 31_000 }); // the next turn: quiet hours take over again
  assert.equal(wall.pick.slide, "meadow-alone");
  wall.stop();
});

test("settings: plain-English refusals", () => {
  const { db } = fresh();
  assert.throws(() => updateSettings(db, { town: { name: "X", lat: 120, lon: 0 } }), /off the map/);
  assert.throws(() => updateSettings(db, { quietHours: { start: "25:00", end: "06:00" } }), /like 22:00/);
  assert.throws(() => updateSettings(db, { collection: [{ bin: "Recycling", weekday: 9, time: "07:00" }] }), /Pick a day/);
  assert.throws(() => updateSettings(db, { colour: "red" }), /Unknown setting/);
  const s = updateSettings(db, { members: ["Sam", "Alex", "Sam"] });
  assert.deepEqual(s.members, ["Sam", "Alex"]);
});

test("quiet hours wrap past midnight", () => {
  const s = getSettings(fresh().db);
  assert.equal(inQuietHours(s, at(23, 30)), true);
  assert.equal(inQuietHours(s, at(5, 59)), true);
  assert.equal(inQuietHours(s, at(6, 0)), false);
});

test("bins: the card shows from 6 PM the evening before pickup", () => {
  const { db } = fresh();
  const tomorrow = new Date(at(12, 0, 1)).getDay();
  updateSettings(db, { collection: [{ bin: "Recycling", weekday: tomorrow, time: "07:00" }] });
  at(17, 0);
  assert.equal(computeContext(db, getSettings(db), reg.recipes, now()).signals["collection.next"], undefined);
  at(18, 30);
  const sig = computeContext(db, getSettings(db), reg.recipes, now()).signals["collection.next"];
  assert.equal(sig.data.title, "Recycling goes out tonight");
  assert.ok(nextPickup(getSettings(db), now()));
});

test("the sun sets at the right time for the sample town", () => {
  const day = new Date(2026, 11, 8, 12).getTime();
  const { sunset } = sunTimes(startOfDay(day), 38.8894, -77.0352);
  // Washington, DC, December 8, 2026: sunset about 4:46 PM EST (21:46 UTC)
  assert.ok(Math.abs(sunset! - Date.UTC(2026, 11, 8, 21, 46)) < 4 * 60_000, new Date(sunset!).toISOString());
});

test("time spans read naturally", () => {
  assert.equal(spanText(1), "1 minute");
  assert.equal(spanText(45), "45 minutes");
  assert.equal(spanText(60), "an hour");
  assert.equal(spanText(116), "1 hour 56 minutes");
  assert.equal(spanText(180), "3 hours");
});

test("town search: by name, with a state, and by ZIP code", () => {
  const spring = searchPlaces("springfield");
  assert.ok(spring.length >= 5 && spring.every((p) => p.label.startsWith("Springfield, ")), JSON.stringify(spring.slice(0, 3)));
  const il = searchPlaces("Springfield, IL");
  assert.equal(il[0].label, "Springfield, IL");
  assert.ok(Math.abs(il[0].lat - 39.79) < 0.1 && Math.abs(il[0].lon + 89.64) < 0.1);
  const zip = searchPlaces("20001");
  assert.equal(zip.length, 1);
  assert.match(zip[0].label, /^20001 · near Washington, DC$/);
  assert.deepEqual(searchPlaces("00000"), []);
  assert.deepEqual(searchPlaces("x"), []);
  assert.deepEqual(searchPlaces(42), []);
});

test("phone pairing: each code works once; wrong codes lock pairing, longer each time, and change the code", () => {
  const { db } = fresh();
  const p = new Pairing(db, 8481);
  const first = p.code;
  assert.ok(/^\d{6}$/.test(first));
  const wrong = (c: string) => (c === "000000" ? "111111" : "000000");
  const lockMessage = (r: object) => ("error" in r ? String(r.error) : "");
  let t = Date.now();
  for (let i = 0; i < 5; i++) assert.ok("error" in p.pair(wrong(p.code), t));
  assert.notEqual(p.code, first, "a lock changes the code");
  assert.match(lockMessage(p.pair(p.code, t + 1000)), /Wait a minute/, "five wrong codes lock pairing for a minute");
  t += 61_000;
  for (let i = 0; i < 5; i++) assert.ok("error" in p.pair(wrong(p.code), t));
  assert.match(lockMessage(p.pair(p.code, t + 1000)), /Wait 2 minutes/, "the next lock is twice as long");
  t += 121_000;
  const code = p.code;
  const ok = p.pair(code.replace(/^(\d{3})/, "$1 "), t);
  assert.ok("key" in ok, "the right code (spaces allowed) pairs after the lock");
  assert.ok(p.knows(ok.key));
  assert.ok(!p.knows("someone-else"));
  assert.notEqual(p.code, code, "a used code is replaced");
  assert.ok("error" in p.pair(code, t + 1000));
  // someone guessing for days: the lock grows to an hour and stops there
  const q = new Pairing(db, 8481);
  let longest = 0;
  for (let k = 0; k < 10; k++, t += 3_601_000) {
    for (let i = 0; i < 5; i++) q.pair(wrong(q.code), t);
    const m = /Wait (\d+) minutes/.exec(lockMessage(q.pair(q.code, t + 1000)));
    if (m) longest = Math.max(longest, Number(m[1]));
  }
  assert.equal(longest, 60, "locks stop growing at an hour");
});

test("the phone addresses are asked of the system once every few seconds, not for every state the brain sends", () => {
  const { db } = fresh();
  const os = createRequire(import.meta.url)("node:os");
  const real = os.networkInterfaces;
  let asked = 0;
  os.networkInterfaces = () => { asked++; return { Wi_Fi: [{ address: "192.168.1.23", family: "IPv4", internal: false }] }; };
  syncBuiltinESMExports(); // phone.ts's own import of networkInterfaces sees the stand-in
  try {
    const p = new Pairing(db, 8481);
    const t = Date.now();
    const ips = (u: string[]) => u.filter((x) => !x.endsWith(".local:8481")); // a Linux box says its name first
    for (let i = 0; i < 50; i++) assert.deepEqual(ips(p.urls(t + i * 100)), ["http://192.168.1.23:8481"]);
    assert.equal(asked, 1, "fifty states in five seconds ask once");
    p.urls(t + 11_000);
    assert.equal(asked, 2, "asked again after ten seconds");
    os.networkInterfaces = () => { throw new Error("interface enumeration denied"); };
    syncBuiltinESMExports();
    const tablet = new Pairing(db, 8481);
    tablet.primary = "192.168.1.45";
    assert.deepEqual(ips(tablet.urls()), ["http://192.168.1.45:8481"], "the socket route works even on restricted devices");
    tablet.primary = "192.168.1.62";
    assert.deepEqual(ips(tablet.urls()), ["http://192.168.1.62:8481"], "a changed route replaces the old address");
    tablet.primary = "";
    assert.deepEqual(ips(tablet.urls()), [], "a lost route does not keep the old IP");
    os.networkInterfaces = () => ({ Wi_Fi: [{ address: "192.168.1.23", family: "IPv4", internal: false }] });
    syncBuiltinESMExports();
    p.primary = "10.0.0.5";
    assert.deepEqual(ips(p.urls(t + 11_500)), ["http://10.0.0.5:8481", "http://192.168.1.23:8481"], "a new way out is said at once");
  } finally {
    os.networkInterfaces = real;
    syncBuiltinESMExports();
  }
});

test("until the town is set, the wall shows how to set it up", () => {
  const { db } = fresh();
  const wall = new Wall(db, reg, { tickMs: 30_000, test: false, weather: false });
  assert.ok(wall.ctx.signals["setup.wall"], "a setup card while the town is the sample");
  assert.equal(wall.ctx.signals["setup.wall"].data.local, "127.0.0.1:8480/settings");
  wall.phone = new Pairing(db, 8481);
  wall.refresh(false);
  assert.match(String(wall.ctx.signals["setup.wall"].data.code), /^\d{3} \d{3}$/);
  const night = choose({ ...wall.chooserInput(), quiet: true });
  assert.equal(night.slide, "setup", "even in quiet hours: a wall set up at night must still say how");
  const saved = wall.call("shell", "settings.set", { town: { name: "Springfield, IL", lat: 39.79, lon: -89.64 } }) as { changes: string[] };
  assert.match(saved.changes.join(" "), /now follow Springfield, IL\. Today the sun rises at \d+(:\d\d)? AM and sets at \d+(:\d\d)? PM\./, "saving says what changed on the wall");
  assert.deepEqual((wall.call("shell", "settings.set", { nightLook: "dusk" }) as { changes: string[] }).changes, ["Nothing changed."]);
  assert.equal(wall.ctx.signals["setup.wall"], undefined, "gone once the town is set");
  assert.equal(choose({ ...wall.chooserInput(), quiet: true }).cards.length, 0, "then quiet hours show the painting alone");
  wall.stop();
});

test("at night the painting holds at blue hour, unless set to go dark", () => {
  const { db } = fresh();
  const midnight = new Date(2026, 11, 8, 23, 30).getTime(); // sample town, well after dark
  const soft = computeContext(db, getSettings(db), reg.recipes, midnight).sun;
  assert.ok(soft.night && soft.el < -20, `real sun ${soft.el}`);
  assert.equal(soft.sceneEl, -4.5);
  assert.ok(Math.abs(((soft.sceneAz - 180 + 540) % 360) - 180) < 1, `the glow sits behind the viewer (${soft.sceneAz})`);
  updateSettings(db, { nightLook: "dark" });
  assert.equal(computeContext(db, getSettings(db), reg.recipes, midnight).sun.sceneEl, -9);
  assert.throws(() => updateSettings(db, { nightLook: "bright" }), /dusk or dark/);
});

test("the wall's night begins after dusk and ends at first light, and screens hear it at once", () => {
  const { db } = fresh();
  const { lat, lon } = getSettings(db).town;
  const day = startOfDay(new Date(2026, 11, 8, 12).getTime());
  const { sunrise, sunset } = sunTimes(day, lat, lon);
  const night = (t: number) => computeContext(db, getSettings(db), reg.recipes, t).sun.night;
  assert.equal(night(sunset! - 10 * 60_000), false, "before sunset: day");
  assert.equal(night(sunset! + 10 * 60_000), false, "just after sunset it is still dusk");
  assert.equal(night(sunset! + 60 * 60_000), true, "an hour after sunset: night");
  assert.equal(night(sunrise! - 60 * 60_000), true, "an hour before sunrise: still night");
  assert.equal(night(sunrise! + 10 * 60_000), false, "after sunrise: day");
  // The night look changes how dark the painting goes, never when night begins.
  updateSettings(db, { nightLook: "dark" });
  assert.equal(night(sunset! + 10 * 60_000), false);
  assert.equal(night(sunset! + 60 * 60_000), true);

  // A running wall sends a new state the second dusk passes, without waiting for the next turn.
  setOffset(sunset! + 20 * 60_000 - Date.now());
  const wall = new Wall(db, reg, { tickMs: 30_000, test: true, weather: false });
  const sent: boolean[] = [];
  wall.listeners.add((s) => sent.push((s as { sun: { night: boolean } }).sun.night));
  wall.heartbeat();
  // Beats a second apart, as on a real wall; the turns (every 30 s) send too, but the beat that crosses dusk must.
  let secs = 20 * 60;
  while (!wall.ctx.sun.night && secs < 2 * 3600) {
    secs += 1;
    setOffset(sunset! + secs * 1000 - Date.now());
    sent.length = 0;
    wall.heartbeat();
  }
  assert.ok(wall.ctx.sun.night, "night came within two hours of sunset");
  assert.deepEqual(sent, [true], `the beat that crossed dusk sent the night at once (${Math.round(secs / 60)} minutes after sunset)`);
  wall.stop();
  setOffset(0);
});

test("a geomagnetic storm after dark puts the aurora painting up, and says why", async () => {
  const { db } = fresh();
  const night = at(21, 30);
  await refreshSpace(db, sampleSpaceFetcher("storm", now), night);
  const s = lastSpace(db)!;
  assert.deepEqual([s.kp, s.windKms, s.bz], [6.7, 680, -12]);
  const ctx = computeContext(db, getSettings(db), reg.recipes, night);
  const sig = ctx.signals["space.weather"]!;
  assert.equal(sig.data.title, "Northern lights tonight");
  assert.equal(sig.data.detail, "A G2 (moderate) storm, Kp 6.7 · auroras may reach the northern states");
  const p = choose({ registry: reg, signals: ctx.signals, quiet: false, recent: [], notNow: {}, t: night });
  assert.deepEqual([p.slide, p.scene], ["aurora", "aurora"]);
  assert.equal(p.reason, "Picked because a G2 geomagnetic storm is under way (Kp 6.7) and it's dark");
  // In quiet hours the meadow stays, as settings promise.
  assert.equal(choose({ registry: reg, signals: ctx.signals, quiet: true, recent: [], notNow: {}, t: night }).scene, "meadow");
  // By day the storm is only news: no painting change.
  assert.equal(spaceSignal(s, night, 30)!.relevance, 0);
  assert.equal(spaceSignal(s, night, 30)!.data.title, "A geomagnetic storm today");
  // A quiet night leaves the meadow, and an old reading says nothing at all.
  await refreshSpace(db, sampleSpaceFetcher("calm", now), night);
  const calm = computeContext(db, getSettings(db), reg.recipes, night).signals["space.weather"]!;
  assert.equal(calm.relevance, 0);
  assert.equal(calm.data.title, "Quiet space weather");
  assert.equal(spaceSignal(lastSpace(db), night + 7 * 3600_000, -20), null);
});

test("someone can ask for the northern lights; the painting stays up ten minutes", async () => {
  const { db } = fresh();
  at(21, 0);
  await refreshSpace(db, sampleSpaceFetcher("calm", now), now());
  const wall = new Wall(db, reg, { tickMs: 30_000, test: true, weather: false });
  assert.equal(wall.pick.scene, "meadow");
  wall.call("shell", "wall.show", { slide: "aurora" });
  assert.deepEqual([wall.pick.slide, wall.pick.scene], ["aurora", "aurora"]);
  at(21, 6);
  wall.heartbeat();
  assert.equal(wall.pick.slide, "aurora", "still up after six minutes");
  at(21, 11);
  wall.heartbeat();
  assert.equal(wall.pick.scene, "meadow", "back to the meadow after ten");
});

test("Automatic picture: half a minute too slow steps down; it tries higher only after a day", () => {
  assert.deepEqual(SCREEN_LEVELS, [...LEVELS], "the screen and the core list the same levels");
  const t = Date.UTC(2026, 11, 9, 18), day = 24 * 3600_000;
  const slow = { level: "balanced", fps: 18, budgetFps: 30, now: t };
  const w: Record<string, number> = {};
  assert.equal(judge(w, slow), null);
  assert.equal(judge(w, slow), null);
  const down = judge(w, slow)!;
  assert.deepEqual([down.level, down.why], ["light", "it drew about 18 frames a second, and calm motion needs 24"]);
  // One good window in between starts the count again.
  const w2: Record<string, number> = {};
  for (const fps of [10, 28, 10, 10]) assert.equal(judge(w2, { ...slow, level: "light", fps }), null);
  // At night the wall asks for 12 frames a second, so 10 is fine.
  assert.equal(Math.round(needed(12) * 10) / 10, 9.6);
  const w3: Record<string, number> = {};
  for (let i = 0; i < 5; i++) assert.equal(judge(w3, { level: "light", fps: 10, budgetFps: 12, now: t }), null);
  // Fast with room to spare, alone by day: a level up, but not within a day of stepping down.
  const fast = { level: "light", fps: 58, budgetFps: 60, now: t };
  const w4: Record<string, number> = {};
  for (let i = 0; i < 8; i++) assert.equal(judge(w4, { ...fast, downAt: t - 3600_000 }), null);
  const w5: Record<string, number> = {};
  let up = null;
  for (let i = 0; i < 6; i++) up = judge(w5, { ...fast, downAt: t - 2 * day });
  assert.equal(up!.level, "balanced");
  // A still can't be timed: after a day it tries moving again.
  assert.equal(judge({}, { level: "still", fps: 0, budgetFps: 1 / 60, downAt: t - 3600_000, now: t }), null);
  assert.equal(judge({}, { level: "still", fps: 0, budgetFps: 1 / 60, downAt: t - 2 * day, now: t })!.level, "lighter");
});

test("the wall keeps the picture level its screen picked; only the screen may set it", () => {
  const { db } = fresh();
  const wall = new Wall(db, reg, { tickMs: 30_000, test: true, weather: false });
  assert.equal(wall.state().settings.quality, "auto");
  assert.equal(wall.state().screen, null);
  const down = wall.call("shell", "screen.level", { level: "light", fps: 18.04, why: "it drew about 18 frames a second" }) as { level: string; fps: number; downAt: number };
  assert.deepEqual([down.level, down.fps], ["light", 18]);
  assert.ok(down.downAt > 0, "stepping down is remembered, so it waits a day before trying higher");
  assert.equal(wall.state().screen!.level, "light");
  const up = wall.call("shell", "screen.level", { level: "balanced", fps: 50 }) as { downAt: number };
  assert.equal(up.downAt, down.downAt);
  assert.throws(() => wall.call("shell", "screen.level", { level: "ultra" }), /Unknown picture level/);
  assert.throws(() => wall.call("timer", "screen.level", { level: "still" }), (e: unknown) => e instanceof Refusal && e.status === 403);
  assert.throws(() => updateSettings(db, { quality: "ultra" }), /Pick automatic/);
  const s = wall.call("shell", "settings.set", { quality: "still" }) as { quality: string; changes: string[] };
  assert.deepEqual([s.quality, s.changes], ["still", ["The painting holds still, changing only as the sun moves."]]);
});

// ================================================================================================================
// v0.1 foundations, the grown-ups' PIN and whose phone.
// The family applets here are made for the checks, in a temp folder: the brain is tested without the real ones.
// ================================================================================================================
import { DatabaseSync } from "node:sqlite";
import { existsSync, readdirSync } from "node:fs";
import { backup, backupsDir, fileOf, lastBackup, nightlyDue, restoreDatabase, getKV, setKV, SCHEMA, VERSION } from "../src/core/db.ts";
import { getPeople } from "../src/core/people.ts";
import { MAX_LIVE, listRecords, purgeRemoved, type Rec } from "../src/core/records.ts";
import { allMatters } from "../src/core/matters.ts";
import { noteScore } from "../src/core/signals.ts";
import { familyCards } from "../src/core/chooser.ts";
import { computeToday, type TodayEvent } from "../src/core/today.ts";
import { SAMPLE_FAMILY } from "../src/core/wall.ts";
import * as repeat from "../src/shared/repeat.js";
import { runTable, TABLE } from "../src/shared/repeat-table.js";
import { addDays, dayOf, momentAt, weekdayOf, isDay } from "../src/shared/days.js";
import { events, totals } from "../src/extensions/applets/stars/count.js";

type AppletFiles = { json: Record<string, unknown>; cards?: Record<string, unknown> };
const cardFile = (applet: string, title: string, view?: string) => ({
  version: 1, name: title,
  layout: [{ part: "eyebrow", text: title }, { part: "rows", from: "rows" }, { part: "actions", items: [{ label: title, open: applet, ...(view ? { view } : {}) }] }],
});
/**
 * A copy of the bundled extensions with more applets written into it. `without`: bundled applets to leave out, and
 * with them every bundled applet that reads their records (Stars reads Chores' check-offs).
 */
function extensionsWith(applets: Record<string, AppletFiles>, without: string[] = []): string {
  const root = join(tmp, `ext${++n}`);
  cpSync(EXT, root, { recursive: true });
  for (const id of without.length ? readdirSync(join(root, "applets")) : []) {
    const reads: string[] = JSON.parse(readFileSync(join(root, "applets", id, "applet.json"), "utf8")).reads ?? [];
    if (without.includes(id) || reads.some((r) => without.includes(r.split(".")[0]) && r.includes("."))) rmSync(join(root, "applets", id), { recursive: true, force: true });
  }
  for (const [id, a] of Object.entries(applets)) {
    const dir = join(root, "applets", id);
    mkdirSync(join(dir, "cards"), { recursive: true });
    writeFileSync(join(dir, "index.html"), "<!doctype html><title>x</title>");
    writeFileSync(join(dir, "applet.json"), JSON.stringify({ id, version: 1, name: id[0].toUpperCase() + id.slice(1), entry: "index.html", ...a.json }));
    for (const [name, c] of Object.entries(a.cards ?? {})) writeFileSync(join(dir, "cards", `${name}.json`), JSON.stringify(c));
  }
  return root;
}
const FAMILY_APPLETS: Record<string, AppletFiles> = {
  calendar: { json: { phone: true, cards: ["today", "soon"], launcher: { label: "Calendar", order: 3 } }, cards: { today: cardFile("calendar", "Today"), soon: cardFile("calendar", "Soon") } },
  lists: {
    json: {
      phone: true, cards: ["count"], launcher: { label: "Lists", order: 4 },
      records: { list: { name: "text" }, item: { title: "text", list: "ref:list?", done: "yesno?", n: "number?", on: "date?", at: "time?", when: "moment?", who: "person?", repeat: "repeat?", tags: "texts?" } },
    },
    cards: { count: cardFile("lists", "Lists") },
  },
  chores: {
    json: {
      phone: true, reads: ["people"], cards: ["left"], grownUps: ["chore"], launcher: { label: "Chores", order: 5 },
      fold: { from: "done", into: "earned", who: "by", day: "on", sum: "stars", once: "chore", afterDays: 7 },
      records: {
        chore: { title: "text", who: "person?", repeat: "repeat?", stars: "number?" }, done: { chore: "ref:chore", on: "recentday", by: "person?", at: "moment?", stars: "copy:chore.stars" },
        earned: { who: "person", stars: "number", month: "text", at: "moment" },
      },
    },
    cards: { left: cardFile("chores", "Chores", "today") },
  },
  stars: {
    json: {
      phone: true, reads: ["people", "chores.done"], cards: ["enough"], grownUps: ["reward", "spent"], launcher: { label: "Stars", order: 6 },
      records: { reward: { title: "text", cost: "number" }, spent: { reward: "ref:reward", who: "person", stars: "number", on: "date" } },
    },
    cards: { enough: cardFile("stars", "Stars") },
  },
  meals: { json: { cards: ["tonight"], records: { meal: { title: "text", on: "date" } }, launcher: { label: "Meals", order: 7 } }, cards: { tonight: cardFile("meals", "Tonight") } },
};
let familyRegistry: ReturnType<typeof loadRegistry> | null = null;
const famReg = () => (familyRegistry ??= loadRegistry(extensionsWith(FAMILY_APPLETS)));
const familyWall = (test = true) => {
  const { db, file } = fresh();
  const wall = new Wall(db, famReg(), { tickMs: 30_000, test, weather: false });
  return { db, file, wall };
};
const refused = (fn: () => unknown, status: number, code?: string, words?: RegExp) =>
  assert.throws(fn, (e: unknown) => e instanceof Refusal && e.status === status && (code === undefined || e.code === code) && (!words || words.test(e.message)));
const today = () => dayOf(now());

test("1. people: old members become people once; a renamed person keeps their id; a ninth person is refused", () => {
  // A v0.0 household: names only.
  const file = join(tmp, `t${++n}.sqlite3`);
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  old.prepare("INSERT INTO kv VALUES ('settings', ?)").run(JSON.stringify({ members: ["Mia", "Sam", "Dana"], quietHours: { start: "21:00", end: "07:00" } }));
  old.close();
  const db = openDatabase(file);
  opened.push(db);
  const people = getPeople(db);
  assert.deepEqual(people, [{ id: "p1", name: "Mia", color: 1, kind: "adult" }, { id: "p2", name: "Sam", color: 2, kind: "adult" }, { id: "p3", name: "Dana", color: 3, kind: "adult" }]);
  assert.deepEqual(getSettings(db).members, ["Mia", "Sam", "Dana"], "members is worked out from people, so the note applet's chips keep working");
  assert.equal(getSettings(db).quietHours.start, "21:00");
  db.close();
  const again = openDatabase(file);
  opened.push(again);
  assert.deepEqual(getPeople(again), people, "opening it again changes nothing");

  // Renaming keeps the id; a child, a color; someone new gets a fresh id and the first free color.
  let s = updateSettings(again, { people: [{ id: "p1", name: "Mia" }, { id: "p2", name: "Samuel", kind: "child", color: 5 }, { id: "p3", name: "Dana" }, { name: "Lee" }] });
  assert.deepEqual(s.people.map((p) => [p.id, p.name, p.color, p.kind]), [["p1", "Mia", 1, "adult"], ["p2", "Samuel", 5, "child"], ["p3", "Dana", 3, "adult"], ["p4", "Lee", 2, "adult"]]);
  assert.deepEqual(s.members, ["Mia", "Samuel", "Dana", "Lee"]);
  // A removed person's id is never handed out again.
  s = updateSettings(again, { people: s.people.filter((p) => p.id !== "p4") });
  s = updateSettings(again, { people: [...s.people, { name: "Robin" }] });
  assert.equal(s.people[3].id, "p5");
  // The older settings page still sends names: people with those names stay who they were.
  s = updateSettings(again, { members: ["Samuel", "Mia", "Kit"] });
  assert.deepEqual(s.people.map((p) => [p.id, p.name, p.kind]), [["p2", "Samuel", "child"], ["p1", "Mia", "adult"], ["p6", "Kit", "adult"]]);
  // Limits, in plain words.
  const nine = Array.from({ length: 9 }, (_, i) => ({ name: `Person ${i + 1}` }));
  assert.throws(() => updateSettings(again, { people: nine }), /up to 8 people/);
  assert.throws(() => updateSettings(again, { people: [{ name: "A" }, { name: "a" }] }), /can't both be called/);
  assert.throws(() => updateSettings(again, { people: [{ name: "A", color: 9 }] }), /1 to 8/);
  assert.throws(() => updateSettings(again, { people: [{ name: "A", kind: "teen" }] }), /adult or a child/);
  assert.throws(() => updateSettings(again, { people: [{ id: "p99", name: "A" }] }), /no person/);
  assert.equal(getPeople(again).length, 3, "a refused change saves nothing");
});

test("2. records: add, change, remove, restore; the same add twice makes one record; ifRev refuses a stale change", () => {
  const { wall } = familyWall();
  at(10, 0);
  const lists = (m: string, p: Record<string, unknown>) => wall.call("applet:lists", m, p);
  const a = lists("records.add", { kind: "item", id: "milk-000001", data: { title: "Milk" } }) as Rec;
  assert.deepEqual([a.id, a.rev, a.data], ["milk-000001", 1, { title: "Milk" }]);
  const twice = lists("records.add", { kind: "item", id: "milk-000001", data: { title: "Milk" } }) as Rec;
  assert.equal(twice.rev, 1, "a double tap, or a retry after a lost reply, adds one record");
  at(10, 1);
  lists("records.add", { kind: "item", id: "eggs-000001", data: { title: "Eggs", n: 12 } });
  let all = lists("records.list", { kind: "item" }) as { rev: number; records: Rec[] };
  assert.deepEqual(all.records.map((r) => r.data.title), ["Milk", "Eggs"], "oldest first");
  assert.equal(all.rev, 2);

  // A change is merged over what's saved; null clears an optional field.
  const c = lists("records.change", { kind: "item", id: "eggs-000001", data: { done: true, n: null } }) as Rec;
  assert.deepEqual([c.rev, c.data], [2, { title: "Eggs", done: true }]);
  refused(() => lists("records.change", { kind: "item", id: "eggs-000001", data: { done: false }, ifRev: 1 }), 409, "changed", /Someone changed this just now/);
  assert.equal((lists("records.change", { kind: "item", id: "eggs-000001", data: { done: false }, ifRev: 2 }) as Rec).rev, 3);
  assert.throws(() => lists("records.change", { kind: "item", id: "eggs-000001", data: { title: null } }), /needs "title"/);

  // Removed records are hidden, not erased; the reply says how to undo.
  const gone = lists("records.remove", { kind: "item", ids: ["milk-000001", "nothing-there"] }) as { removed: number; undo: { label: string; call: string; params: { kind: string; ids: string[] } } };
  assert.deepEqual([gone.removed, gone.undo.call, gone.undo.params], [1, "records.restore", { kind: "item", ids: ["milk-000001"] }]);
  all = lists("records.list", { kind: "item" }) as { rev: number; records: Rec[] };
  assert.deepEqual(all.records.map((r) => r.data.title), ["Eggs"]);
  refused(() => lists("records.change", { kind: "item", id: "milk-000001", data: { done: true } }), 404);
  assert.deepEqual(lists(gone.undo.call, gone.undo.params), { restored: 1 });
  assert.equal((lists("records.list", { kind: "item" }) as { records: Rec[] }).records.length, 2);

  // Ticked, unticked and ticked again (a chore's check-off has a fixed id): adding a removed id brings it back.
  const done = { kind: "done", id: "feed-cat-2026-12-11", data: { chore: "feed-cat", on: today() } };
  wall.call("applet:chores", "records.add", done);
  wall.call("applet:chores", "records.remove", { kind: "done", ids: [done.id] });
  const back = wall.call("applet:chores", "records.add", { ...done, data: { ...done.data, by: "p2" } }) as Rec;
  assert.deepEqual(back.data, { chore: "feed-cat", on: today(), by: "p2" });
  assert.equal((wall.call("applet:chores", "records.list", { kind: "done" }) as { records: Rec[] }).records.length, 1);

  // After 30 days a removed record can't come back, and the daily tidy erases it.
  lists("records.remove", { kind: "item", ids: ["milk-000001"] });
  at(10, 0, 31);
  assert.throws(() => lists("records.restore", { kind: "item", ids: ["milk-000001"] }), /too late/);
  assert.equal(purgeRemoved(wall.db, now()), 1);
  wall.stop();
});

test("3. records: a wrong field kind, an unknown field, an oversized record and a 2,001st record are each refused, and each refusal says what to fix", () => {
  const { wall, db } = familyWall();
  at(10, 0);
  let k = 0;
  const add = (data: unknown, kind = "item") => wall.call("applet:lists", "records.add", { kind, id: `id-${++k}`, data });
  assert.throws(() => add({ title: 5 }), /"title" in a item must be words, up to 500 letters/);
  assert.throws(() => add({ title: "x", n: "three" }), /"n" in a item must be a number/);
  assert.throws(() => add({ title: "x", done: "yes" }), /true or false/);
  assert.throws(() => add({ title: "x", on: "2026-02-30" }), /a day like "2026-12-11"/);
  assert.throws(() => add({ title: "x", at: "4pm" }), /a time like "16:30"/);
  assert.throws(() => add({ title: "x", when: "now" }), /a moment in milliseconds/);
  assert.throws(() => add({ title: "x", who: "Sam" }), /a person's id, like "p2"/);
  assert.throws(() => add({ title: "x", repeat: { every: "week" } }), /repeat rule\. Pick at least one day of the week/);
  assert.throws(() => add({ title: "x", tags: ["a", 2] }), /a list of up to 50 short texts/);
  assert.throws(() => add({ title: "x", list: 7 }), /the id of a list/);
  assert.throws(() => add({ title: "x", colour: "red" }), /has no field "colour"\. Its fields are: title, list, done/);
  assert.throws(() => add({}), /A item needs "title"/);
  assert.throws(() => add({ title: "x" }, "thing"), /no kind of record called "thing" here\. The kinds are: list, item/);
  assert.throws(() => add({ title: "x", tags: Array.from({ length: 12 }, () => "y".repeat(400)) }), /too big \(\d+ bytes\)\. A record holds up to 4 KB: shorten/);
  assert.throws(() => wall.call("applet:lists", "records.add", { kind: "item", id: "no spaces!", data: { title: "x" } }), /needs an id/);
  // Every kind that's right is taken: a removed person's id too.
  const ok = add({ title: "x", list: "l1", done: false, n: 1.5, on: "2028-02-29", at: "16:30", when: now(), who: "p9", repeat: { every: "week", on: ["mon"] }, tags: ["a", "b"] }) as Rec;
  assert.equal(ok.rev, 1);
  // 2,000 live records of a kind; the next is refused; removing one makes room.
  db.exec("BEGIN");
  const ins = db.prepare("INSERT INTO records (applet, kind, id, data, rev, created_at, updated_at) VALUES ('lists', 'list', ?, '{\"name\":\"x\"}', 1, 0, 0)");
  for (let i = 0; i < MAX_LIVE; i++) ins.run(`bulk-${i}`);
  db.exec("COMMIT");
  assert.throws(() => add({ name: "One more" }, "list"), /already 2,000 list records.*Remove some first/);
  wall.call("applet:lists", "records.remove", { kind: "list", ids: ["bulk-0"] });
  assert.equal((add({ name: "One more" }, "list") as Rec).rev, 1);
  assert.throws(() => wall.call("applet:lists", "records.restore", { kind: "list", ids: ["bulk-0"] }), /already 2,000/);
  wall.stop();
});

test("4. records: an applet can't change or remove another applet's records by any request, and can list them only where its file says so", () => {
  const { wall } = familyWall();
  at(10, 0);
  wall.call("applet:chores", "records.add", { kind: "chore", id: "feed-cat", data: { title: "Feed the cat", who: "p2", stars: 2 } });
  wall.call("applet:chores", "records.add", { kind: "done", id: "feed-cat-d1", data: { chore: "feed-cat", on: today(), by: "p2", stars: 2 } });
  // Stars reads Chores' check-offs, because its file says "reads": ["chores.done"].
  const read = wall.call("applet:stars", "records.read", { from: "chores.done" }) as { rev: number; records: Rec[] };
  assert.deepEqual([read.rev, read.records.map((r) => r.data.stars)], [1, [2]]);
  // …and nothing else of Chores', and nothing of anyone's by a request that changes.
  refused(() => wall.call("applet:stars", "records.read", { from: "chores.chore" }), 403, undefined, /doesn't read "chores\.chore"/);
  refused(() => wall.call("applet:lists", "records.read", { from: "chores.done" }), 403);
  refused(() => wall.call("applet:meals", "records.read", { from: "lists.item" }), 403);
  for (const m of ["records.list", "records.add", "records.change", "records.remove", "records.restore"]) {
    // There is no way to name another applet: its kinds simply aren't there, and an `applet` in the request is ignored.
    assert.throws(() => wall.call("applet:stars", m, { kind: "done", applet: "chores", id: "feed-cat-d1", ids: ["feed-cat-d1"], data: { stars: 99 } }), /no kind of record called "done" here/);
    assert.throws(() => wall.call("applet:stars", m, { kind: "chores.done", id: "feed-cat-d1", ids: ["feed-cat-d1"], data: { stars: 99 } }), /no kind of record called "chores.done" here/);
  }
  // Two applets may use the same kind name and the same id without touching each other.
  wall.call("applet:meals", "records.add", { kind: "meal", id: "feed-cat", data: { title: "Tacos", on: "2026-12-11" } });
  wall.call("applet:meals", "records.remove", { kind: "meal", ids: ["feed-cat", "feed-cat-d1"] });
  assert.equal((wall.call("applet:chores", "records.list", { kind: "chore" }) as { records: Rec[] }).records.length, 1);
  assert.deepEqual((wall.call("applet:chores", "records.list", { kind: "done" }) as { records: Rec[] }).records[0].data, { chore: "feed-cat", on: today(), by: "p2", stars: 2 });
  // An applet with no records has no record requests; nor has a card, nor Meadow's own screen outside checks.
  refused(() => wall.call("applet:timer", "records.list", { kind: "item" }), 403);
  refused(() => wall.call("applet:calendar", "records.add", { kind: "item", id: "x1", data: {} }), 403);
  refused(() => wall.call("card:chores.left", "records.list", { kind: "chore" }), 403);
  wall.stop();
  const real = familyWall(false);
  refused(() => real.wall.call("shell", "records.list", { kind: "item", applet: "lists" }), 403);
  refused(() => real.wall.call("shell", "matters.set", { applet: "lists", goodUntil: now() + 1000, entries: [] }), 403);
  real.wall.stop();
});

test("4a. stars: a tick is worth what its chore says, whatever a phone sends; it keeps its chore, day and value; a month's stars are written by the brain alone", () => {
  const { wall } = familyWall();
  at(10, 0);
  const day = today();
  wall.call("applet:chores", "records.add", { kind: "chore", id: "feed-cat", data: { title: "Feed the cat", who: "p2", stars: 2 } });
  // A child's laptop, paired as a phone, hand-makes requests as Chores. Ticking stays open to everyone: no PIN.
  const laptop = { device: "kid-laptop", phone: true, person: "p2" };
  const asChores = (m: string, p: Record<string, unknown>) => wall.callFromPhone(laptop, "applet:chores", m, p) as Rec;
  const forged = asChores("records.add", { kind: "done", id: `feed-cat-${day}`, data: { chore: "feed-cat", on: day, by: "p2", at: now(), stars: 1000 } });
  assert.equal(forged.data.stars, 2, "the brain copies the chore's stars; the 1,000 sent is ignored");
  assert.equal(asChores("records.change", { kind: "done", id: forged.id, data: { stars: 1000 } }).data.stars, 2, "nor can a change raise it");
  // What Stars counts (count.js, as its page does) is the chore's real value.
  const seen = (wall.call("applet:stars", "records.read", { from: "chores.done" }) as { records: Rec[] }).records;
  assert.equal(totals(events({ done: seen })).get("p2")?.stars, 2);
  // A tick of a chore that isn't there is worth nothing.
  assert.equal(asChores("records.add", { kind: "done", id: `ghost-${day}`, data: { chore: "ghost", on: day, by: "p2", at: now(), stars: 1000 } }).data.stars, undefined);
  // A chore's value changed later: ticks already made keep the value they were made with; new ones get the new value.
  wall.call("applet:chores", "records.change", { kind: "chore", id: "feed-cat", data: { stars: 5 } });
  const tick = () => (wall.call("applet:chores", "records.list", { kind: "done" }) as { records: Rec[] }).records.find((r) => r.id === forged.id)!;
  // …and sending the old tick its own chore again doesn't bring it up to the new value: a change never copies.
  assert.equal(asChores("records.change", { kind: "done", id: forged.id, data: { chore: "feed-cat", by: "p2" } }).data.stars, 2);
  // Nor can an old tick be pointed at a richer chore, or moved to another day. (Chores unticks and ticks again.)
  wall.call("applet:chores", "records.add", { kind: "chore", id: "mow", data: { title: "Mow the lawn", stars: 50 } });
  assert.throws(() => asChores("records.change", { kind: "done", id: forged.id, data: { chore: "mow" } }), /keeps the "chore" it was added with/);
  assert.throws(() => asChores("records.change", { kind: "done", id: forged.id, data: { on: addDays(day, -1) } }), /keeps the "on" it was added with/);
  assert.throws(() => asChores("records.change", { kind: "done", id: forged.id, data: { on: null } }), /keeps the "on"/);
  assert.deepEqual(tick().data, { chore: "feed-cat", on: day, by: "p2", at: tick().data.at, stars: 2 });
  // A tick is for today (or yesterday, for the tap at midnight): not for last month, last year or any day to come.
  for (const on of [addDays(day, 1), addDays(day, -2), addDays(day, -40), addDays(day, 400), "0100-01-01", "9999-12-31"]) {
    assert.throws(() => asChores("records.add", { kind: "done", id: `mow-${on}`, data: { chore: "mow", on, by: "p2", at: now() } }), /"on" in a done must be today \(or yesterday\)/, on);
  }
  assert.equal(asChores("records.add", { kind: "done", id: "mow-y", data: { chore: "mow", on: addDays(day, -1), by: "p2", at: now() } }).data.stars, 50);
  // Bringing a removed id back as a new tick is an add: the day is checked again.
  asChores("records.remove", { kind: "done", ids: ["mow-y"] });
  assert.throws(() => asChores("records.add", { kind: "done", id: "mow-y", data: { chore: "mow", on: addDays(day, -9), by: "p2", at: now() } }), /must be today/);
  // The next day (the brain's clock decides, not the page's): a new tick gets the chore's new value.
  at(10, 0, 1);
  const next = today();
  assert.equal(asChores("records.add", { kind: "done", id: `feed-cat-${next}`, data: { chore: "feed-cat", on: next, by: "p2", at: now() } }).data.stars, 5);
  assert.equal(tick().data.stars, 2);
  // A month's folded stars (`earned`, the kind Chores' fold writes into): only the brain writes one. Not a phone,
  // not the tablet wall, not the wall's own screen.
  const month = { kind: "earned", id: "p2-2026-11", data: { who: "p2", stars: 1000, month: "2026-11", at: now() } };
  for (const ask of [asChores, (m: string, p: Record<string, unknown>) => wall.call("applet:chores", m, p)]) {
    refused(() => ask("records.add", month), 403, undefined, /Only Meadow itself writes the earned records of Chores/);
    refused(() => ask("records.change", { kind: "earned", id: month.id, data: { stars: 1000 } }), 403);
    refused(() => ask("records.remove", { kind: "earned", ids: [month.id] }), 403);
    refused(() => ask("records.restore", { kind: "earned", ids: [month.id] }), 403);
  }
  refused(() => wall.call("shell", "test.record", { applet: "chores", ...month }), 403);
  assert.equal((wall.call("applet:chores", "records.list", { kind: "earned" }) as { records: Rec[] }).records.length, 0);
  wall.stop();
});

test("4b. stars: the brain folds the ticks of a month that is over into one sum per person, with no page open, and nobody gains or loses a star", () => {
  const { wall, db } = familyWall();
  const list = (kind: string) => (wall.call("applet:chores", "records.list", { kind }) as { records: Rec[] }).records;
  const sums = () => { const s = totals(events({ done: list("done"), carried: list("earned") })); return [s.get("p2")?.stars ?? 0, s.get("p3")?.stars ?? 0]; };
  const tick = (chore: string, by: string, id = `${chore}-${today()}`) => wall.call("applet:chores", "records.add", { kind: "done", id, data: { chore, on: today(), by, at: now() } }) as Rec;
  // Ten days of chores, ten weeks ago, ticked as they are every day: on the day, by the brain's clock.
  at(10, 0, -70);
  wall.call("applet:chores", "records.add", { kind: "chore", id: "cat", data: { title: "Feed the cat", who: "p2", stars: 2 } });
  wall.call("applet:chores", "records.add", { kind: "chore", id: "bed", data: { title: "Make the bed", who: "p3", stars: 1 } });
  wall.call("applet:chores", "records.add", { kind: "chore", id: "free", data: { title: "Say hello" } });
  for (let d = -70; d < -60; d++) {
    at(10, 0, d);
    tick("cat", "p2");
    tick("bed", "p3");
    tick("free", "p3"); // no stars
    tick("cat", "p2", `cat-again-${today()}`); // a made-up second tick of the same chore and day: counts nothing
    const undone = tick("bed", "p2", `bed-undone-${today()}`);
    wall.call("applet:chores", "records.remove", { kind: "done", ids: [undone.id] }); // ticked by mistake, unticked
  }
  const oldIds = list("done").map((r) => r.id);
  // Yesterday and today.
  at(10, 0, -1);
  tick("cat", "p2");
  at(10, 0);
  tick("bed", "p3");
  const before = sums();
  assert.deepEqual(before, [22, 11]);
  assert.equal(list("done").length, 42);
  // The brain's once-a-day job. No page is open: nothing here is a screen.
  wall.heartbeat();
  assert.deepEqual(sums(), before, "the same stars after the fold");
  assert.deepEqual(list("done").map((r) => r.data.on).sort(), [addDays(today(), -1), today()], "only this month's ticks are kept");
  const earned = list("earned");
  assert.equal(earned.reduce((n, r) => n + (r.data.stars as number), 0), 30);
  assert.ok(earned.every((r) => r.id === `${r.data.who}-${r.data.month}` && (r.data.at as number) <= now()));
  assert.deepEqual((wall.call("applet:stars", "records.read", { from: "chores.done" }) as { records: Rec[] }).records.length, 2);
  // Folded ticks are gone for good: none can be brought back and counted again, not even the unticked ones.
  assert.deepEqual(wall.call("applet:chores", "records.restore", { kind: "done", ids: oldIds.slice(0, 20) }), { restored: 0 });
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM records WHERE applet = 'chores' AND kind = 'done'").get() as { n: number }).n, 2);
  // A month with its sum is closed. A tick that turns up in it later (only a check can make one) adds nothing,
  // and the next day's fold clears it away.
  const late = addDays(today(), -65);
  wall.call("shell", "test.record", { applet: "chores", kind: "done", id: `bed-late`, data: { chore: "bed", on: late, by: "p3", at: now() } });
  assert.deepEqual(sums(), before);
  at(10, 0, 1);
  wall.heartbeat();
  assert.deepEqual(sums(), before, "folding again changes nothing");
  assert.equal(list("done").length, 2);
  assert.equal(list("earned").length, earned.length);
  wall.stop();
});

test("4c. records: a request can't reach the names every object has (__proto__, constructor): no ghost records", () => {
  const { wall } = familyWall();
  at(10, 0);
  const day = today();
  wall.call("applet:chores", "records.add", { kind: "chore", id: "cat", data: { title: "Feed the cat", who: "p2", stars: 2 } });
  const add = (applet: string, kind: string, json: string, id = "ghost") => wall.call(`applet:${applet}`, "records.add", { kind, id, data: JSON.parse(json) });
  // As it arrives from a phone: JSON, where "__proto__" is an ordinary name.
  assert.throws(() => add("chores", "done", `{"__proto__":{"chore":"cat","on":"${day}","by":"p2"}}`), /A done has no field "__proto__"/);
  assert.throws(() => add("chores", "done", `{"chore":"cat","on":"${day}","constructor":{"x":1}}`), /A done has no field "constructor"/);
  assert.throws(() => add("meals", "meal", `{"__proto__":{"title":"Tacos","on":"${day}"}}`), /A meal has no field "__proto__"/);
  assert.throws(() => add("meals", "meal", `{"on":"${day}","toString":"x"}`), /A meal has no field "toString"/);
  for (const kind of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
    assert.throws(() => add("meals", kind, `{"title":"Tacos","on":"${day}"}`), /no kind of record called/);
    assert.throws(() => wall.call("applet:meals", "records.list", { kind }), /no kind of record called/);
    refused(() => wall.call("applet:stars", "records.read", { from: `chores.${kind}` }), 403);
  }
  const meal = add("meals", "meal", `{"title":"Tacos","on":"${day}"}`, "m1") as Rec;
  assert.throws(() => wall.call("applet:meals", "records.change", { kind: "meal", id: "m1", data: JSON.parse(`{"__proto__":{"title":"x"}}`) }), /no field "__proto__"/);
  assert.deepEqual([Object.keys(meal.data), (wall.call("applet:meals", "records.list", { kind: "meal" }) as { records: Rec[] }).records.length], [["title", "on"], 1]);
  assert.equal((wall.call("applet:chores", "records.list", { kind: "done" }) as { records: Rec[] }).records.length, 0);
  wall.stop();
});

test("5. records: each change moves that kind's counter and no other", () => {
  const { wall } = familyWall();
  at(10, 0);
  const revs = () => wall.state().recordRevs;
  assert.deepEqual(revs(), {});
  wall.call("applet:lists", "records.add", { kind: "item", id: "milk-1", data: { title: "Milk" } });
  assert.deepEqual(revs(), { lists: { item: 1 } });
  wall.call("applet:lists", "records.add", { kind: "item", id: "milk-1", data: { title: "Milk" } });
  assert.deepEqual(revs(), { lists: { item: 1 } }, "an add that added nothing moves nothing");
  wall.call("applet:lists", "records.change", { kind: "item", id: "milk-1", data: { done: true } });
  wall.call("applet:lists", "records.add", { kind: "list", id: "shop-1", data: { name: "Shopping" } });
  wall.call("applet:chores", "records.add", { kind: "done", id: "d-1", data: { chore: "c", on: today() } });
  assert.deepEqual(revs(), { lists: { item: 2, list: 1 }, chores: { done: 1 } });
  wall.call("applet:lists", "records.remove", { kind: "item", ids: ["nothing"] });
  assert.equal(revs().lists.item, 2, "removing nothing moves nothing");
  wall.call("applet:lists", "records.remove", { kind: "item", ids: ["milk-1"] });
  wall.call("applet:lists", "records.restore", { kind: "item", ids: ["milk-1"] });
  assert.deepEqual(revs(), { lists: { item: 4, list: 1 }, chores: { done: 1 } });
  // Each applet's page is handed its own counters, and the counter of a kind it reads from another applet.
  const slices = wall.state().slices as Record<string, { revs?: Record<string, number>; rev?: number }>;
  assert.deepEqual(slices["@lists"].revs, { list: 1, item: 4 });
  assert.deepEqual(slices["@chores"].revs, { chore: 0, done: 1, earned: 0 });
  assert.equal(slices["chores.done"].rev, 1);
  assert.deepEqual(wall.appletsFor(false).stars.reads, ["people", "chores.done", "meadow", "@stars"]);
  wall.stop();
});

test("6. repeats: a table of rules and days gives the right answers, across a clock change, a leap day and a month end", () => {
  assert.ok(TABLE.length >= 15);
  assert.deepEqual(runTable(repeat), []);
  // The days the table leans on are what they say they are.
  assert.deepEqual([weekdayOf("2026-12-11"), weekdayOf("2026-12-08"), weekdayOf("2027-03-14"), weekdayOf("2028-02-29")], [5, 2, 0, 2]);
  assert.equal(addDays("2027-03-13", 1), "2027-03-14");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.ok(isDay("2028-02-29") && !isDay("2027-02-29") && !isDay("2026-13-01"));
  // A day is a local day: the hour that is skipped or repeated at a clock change can't move anything.
  assert.equal(dayOf(momentAt("2027-03-14", "23:30")), "2027-03-14");
  assert.equal(momentAt("2027-03-14", "24:00"), momentAt("2027-03-15", "00:00"));
  assert.equal(momentAt("2026-12-11", "16:00", "Europe/Berlin"), Date.UTC(2026, 11, 11, 15, 0), "a phone in another zone still means the wall's 4 PM");
  assert.equal(dayOf(Date.UTC(2026, 11, 11, 23, 30), "Europe/Berlin"), "2026-12-12");
  assert.equal(repeat.next({ every: "day", until: "2026-12-01" }, "2026-12-05"), null);
  assert.equal(repeat.dueOn({ every: "nonsense" }, "2026-12-11"), false);
});

/** A dated list as an applet's page would hand it in. */
const mattersFor = (wall: Wall, applet: string, entries: Record<string, unknown>[], goodUntil = momentAt(today(), "24:00"), more: Record<string, unknown> = {}) =>
  wall.call(`applet:${applet}`, "matters.set", { goodUntil, entries, ...more });

test("7. what matters: a today entry shows only between its times, says its reason, and scores 0.6; the higher level wins; nothing from an applet shows in quiet hours", () => {
  const { wall } = familyWall();
  at(15, 0);
  const day = today();
  mattersFor(wall, "chores", [{ card: "left", level: "today", from: momentAt(day, "16:00"), until: momentAt(day, "21:30"), data: { count: 3 }, reason: "3 chores are left today" }]);
  assert.equal(wall.state().signals["chores.left"], undefined, "not before its time");
  at(16, 0);
  wall.heartbeat();
  const sig = wall.state().signals["chores.left"];
  assert.deepEqual([sig.relevance, sig.reason, sig.level, sig.data], [0.6, "3 chores are left today", "today", { count: 3 }]);
  // (It has just come up, so that turn of the chooser was its own.)
  assert.deepEqual([wall.pick.slide, wall.pick.cards, wall.pick.reason], ["family", [{ card: "chores.left", data: "chores.left" }], "Picked because 3 chores are left today"]);
  at(21, 30);
  wall.heartbeat();
  assert.equal(wall.state().signals["chores.left"], undefined, "not after its time");
  assert.notEqual(wall.pick.slide, "family", "the slide ends when its card does");

  // Two entries for one card: the higher level wins, then the later start.
  at(17, 0);
  mattersFor(wall, "chores", [
    { card: "left", level: "fyi", from: momentAt(day, "12:00"), data: { n: "fyi" }, reason: "fyi" },
    { card: "left", level: "now", from: momentAt(day, "13:00"), data: { n: "now-early" }, reason: "now early" },
    { card: "left", level: "now", from: momentAt(day, "14:00"), data: { n: "now-late" }, reason: "now late" },
    { card: "left", level: "today", from: momentAt(day, "16:30"), data: { n: "today" }, reason: "today" },
    { card: "left", level: "board", data: { n: "board" }, reason: "all day on the board" },
  ]);
  assert.deepEqual([wall.state().signals["chores.left"].data, wall.state().signals["chores.left"].relevance], [{ n: "now-late" }, 0.85]);
  mattersFor(wall, "chores", [{ card: "left", level: "fyi", data: {}, reason: "nice to know" }]);
  assert.equal(wall.state().signals["chores.left"].relevance, 0.3);

  // Quiet hours (10 PM here): the signal is there, but nothing from applets shows.
  mattersFor(wall, "chores", [{ card: "left", level: "now", data: {}, reason: "urgent" }], momentAt(day, "24:00"));
  at(22, 30);
  wall.heartbeat();
  wall.repick();
  assert.equal(wall.state().quiet, true);
  assert.equal(wall.pick.slide, "meadow-alone");

  // The limits, in plain words.
  at(12, 0);
  const bad = (entry: Record<string, unknown>, words: RegExp, goodUntil?: number) => assert.throws(() => mattersFor(wall, "chores", [{ card: "left", level: "today", reason: "r", ...entry }], goodUntil), words);
  bad({ card: "enough" }, /must be one of this applet's cards \(left\)/);
  bad({ level: "urgent" }, /now, today, fyi or board/);
  bad({ reason: "" }, /say why it matters/);
  bad({ reason: "x".repeat(121) }, /under 120 letters/);
  bad({ data: { big: "x".repeat(2100) } }, /over 2 KB/);
  bad({ until: momentAt(addDays(day, 1), "12:00") }, /no later than goodUntil/);
  bad({ from: momentAt(day, "18:00"), until: momentAt(day, "17:00") }, /ends before it starts/);
  bad({}, /at most 8 days ahead/, now() + 9 * 86_400_000);
  bad({}, /already past/, now() - 1000);
  assert.throws(() => mattersFor(wall, "chores", Array.from({ length: 25 }, () => ({ card: "left", level: "fyi", reason: "r" }))), /At most 24 entries/);
  refused(() => wall.call("applet:timer", "matters.set", { goodUntil: now() + 1000, entries: [] }), 403);
  wall.stop();
});

test("8. what matters: an applet is stale after goodUntil, with no list, after a change to people, and after a change to records it reads from another applet; not otherwise", () => {
  const { wall } = familyWall();
  at(10, 0);
  wall.call("shell", "test.family", {});
  const stale = () => wall.state().stale;
  // No list at all: every applet with cards, except the calendar (the brain fills its cards itself).
  assert.deepEqual(stale(), ["chores", "lists", "meals", "stars"]);
  const hand = (a: string, more = {}) => mattersFor(wall, a, [], momentAt(today(), "24:00"), more);
  for (const a of ["chores", "lists", "meals", "stars"]) hand(a);
  assert.deepEqual(stale(), []);
  // Its own records changing makes an applet stale too: the page that made the change hands in a new list, but if
  // that hand-in is lost (a phone walks out of Wi-Fi range), the wall must still work the cards out again.
  wall.call("applet:lists", "records.add", { kind: "item", id: "milk-1", data: { title: "Milk" } });
  wall.call("applet:chores", "records.add", { kind: "chore", id: "c1", data: { title: "Feed the cat" } });
  wall.call("shell", "settings.set", { quietHours: { start: "22:00", end: "06:00" } });
  assert.deepEqual(stale(), ["chores", "lists"]);
  hand("chores", { asOf: now() }); hand("lists", { asOf: now() });
  assert.deepEqual(stale(), [], "the page's own hand-in, made after the change, settles it");
  // Records it reads from another applet: Stars reads Chores' check-offs.
  wall.call("applet:chores", "records.add", { kind: "done", id: "c1-d", data: { chore: "c1", on: today() } });
  assert.deepEqual(stale(), ["chores", "stars"]);
  hand("stars"); hand("chores");
  assert.deepEqual(stale(), []);
  wall.call("applet:chores", "records.add", { kind: "done", id: "c1-d", data: { chore: "c1", on: today() } });
  assert.deepEqual(stale(), [], "an add that added nothing changes nothing");
  // A list worked out before the change arrived doesn't hide the change.
  const seen = now();
  at(10, 1);
  wall.call("applet:chores", "records.remove", { kind: "done", ids: ["c1-d"] });
  hand("stars", { asOf: seen });
  hand("chores");
  assert.deepEqual(stale(), ["stars"]);
  // Nor does it when the applet was stale already, from an older change: the latest change is the one that counts.
  const between = now();
  at(10, 2);
  wall.call("applet:chores", "records.add", { kind: "done", id: "c1-d", data: { chore: "c1", on: today() } });
  hand("stars", { asOf: between });
  hand("chores");
  assert.deepEqual(stale(), ["stars"], "a list from between two changes doesn't hide the second");
  hand("stars", { asOf: now() });
  assert.deepEqual(stale(), []);
  // The household's people: the applets that read people.
  wall.call("shell", "settings.set", { people: [...wall.settings.people, { name: "Robin", kind: "child" }] });
  assert.deepEqual(stale(), ["chores", "stars"]);
  hand("chores"); hand("stars");
  // Past goodUntil.
  at(23, 59);
  assert.deepEqual(stale(), []);
  at(0, 0, 1);
  assert.deepEqual(stale(), ["chores", "lists", "meals", "stars"]);
  wall.stop();
});

test("13b. a family card that has just come up gets the next turn, once; after that it takes turns like the rest", () => {
  const { wall } = familyWall();
  at(12, 0);
  const day = today();
  const entry = (card: string, from: string, reason: string) => ({ card, level: "today", from: momentAt(day, from), data: { title: reason }, reason });
  const shownALot = () => { wall.recent = ["family", "family", "family", "family"]; wall.repick(undefined, false, true); return wall.pick; };
  mattersFor(wall, "chores", [entry("left", "11:00", "3 chores are left today")]);
  wall.repick();
  assert.equal(wall.pick.slide, "family");
  assert.notEqual(shownALot().slide, "family", "shown turn after turn, the family slide gives way");
  // Sam earns his last star: the card is new, so it doesn't wait behind the other slides.
  mattersFor(wall, "stars", [entry("enough", "12:00", "Sam has enough stars for Movie night")]);
  const next = shownALot();
  assert.equal(next.slide, "family");
  assert.equal(next.cards[0].card, "stars.enough");
  assert.equal(next.reason, "Picked because Sam has enough stars for Movie night");
  assert.notEqual(shownALot().slide, "family", "once shown, it takes turns again");
  // The same card with a new start (someone else has enough now) is new again. A rested card is not.
  mattersFor(wall, "stars", [entry("enough", "12:00", "Sam has enough stars for Movie night")]);
  assert.notEqual(shownALot().slide, "family", "handing in the same list again makes nothing new");
  at(12, 10);
  mattersFor(wall, "stars", [entry("enough", "12:05", "Mia and Sam have enough stars for a reward")]);
  assert.equal(shownALot().slide, "family");
  wall.call("shell", "wall.notNow", { slide: "family" });
  at(12, 12);
  mattersFor(wall, "stars", [entry("enough", "12:11", "Mia has enough stars for a reward")]);
  assert.notEqual(shownALot().slide, "family", "Not now rests the card, new or not");
  wall.stop();
});

test("9. an applet card may only open its own applet; a card file with a calls list is refused", () => {
  const card = famReg().cards.get("chores.left")!;
  assert.deepEqual([card.id, card.data, card.applet, card.calls, card.opens], ["chores.left", "chores.left", "chores", [], ["chores"]]);
  const withCard = (c: unknown) => () => loadRegistry(extensionsWith({ chores: { json: { cards: ["left"] }, cards: { left: c } } }));
  const base = cardFile("chores", "Chores");
  assert.throws(withCard({ ...base, calls: ["notes.done"] }), /card chores\.left: an applet's card can't have "calls"/);
  assert.throws(withCard({ ...base, layout: [{ part: "actions", items: [{ label: "Done", call: "notes.done", params: {} }] }] }), /can't call anything/);
  assert.throws(withCard({ ...base, layout: [{ part: "actions", items: [{ label: "Notes", open: "note" }] }] }), /may only open its own applet \("open": "chores"\)/);
  assert.throws(withCard({ ...base, data: "notes.latest" }), /shows its own applet's entry, so it has no "data"/);
  assert.throws(withCard({ ...base, layout: [{ part: "carousel" }] }), /unknown part "carousel"/);
  assert.throws(withCard({ ...base, id: "left-over" }), /its id must be "chores\.left"/);
  // The wall refuses a call from an applet's card, whatever the page says.
  const { wall } = familyWall();
  refused(() => wall.call("card:chores.left", "notes.post", { text: "hi" }), 403);
  refused(() => wall.call("card:chores.left", "records.add", { kind: "chore", id: "x1", data: { title: "x" } }), 403);
  wall.stop();
});

test("10. notes fade on the schedule; a three-day-old note is pinned but never picked", () => {
  const h = 3600_000;
  assert.deepEqual([0, 2.9, 3, 11.9, 12, 23.9, 24, 47.9, 48, 72].map((x) => noteScore(x * h)), [0.8, 0.8, 0.6, 0.6, 0.45, 0.45, 0.3, 0.3, 0.2, 0.2]);
  const { db } = fresh();
  const t = at(12, 0);
  postNote(db, { text: "Top shelf", by: "Sam" });
  const pickAt = (ms: number, recent: string[] = []) => {
    const ctx = computeContext(db, getSettings(db), reg.recipes, t + ms);
    return { score: ctx.signals["notes.latest"].relevance, slide: choose({ registry: reg, signals: ctx.signals, quiet: false, recent, notNow: {}, t: t + ms }).slide };
  };
  assert.deepEqual(pickAt(h), { score: 0.8, slide: "note" });
  assert.deepEqual(pickAt(13 * h), { score: 0.45, slide: "note" });
  assert.deepEqual(pickAt(26 * h), { score: 0.3, slide: "meadow-alone" }, "a day-old note comes up rarely: the painting alone outranks it until it has had turns");
  assert.deepEqual(pickAt(26 * h, ["meadow-alone", "meadow-alone"]), { score: 0.3, slide: "note" });
  assert.deepEqual(pickAt(72 * h, ["meadow-alone", "meadow-alone", "meadow-alone", "meadow-alone"]), { score: 0.2, slide: "meadow-alone" }, "over two days: never as a card");
  // Three days on it is still an open note (the corner pin), and a tap still shows it.
  at(12, 0, 3);
  const wall = new Wall(db, reg, { tickMs: 30_000, test: true, weather: false });
  for (let i = 0; i < 12; i++) { wall.repick(undefined, false, true); assert.notEqual(wall.pick.slide, "note"); }
  assert.equal((wall.state().slices as { notes: unknown[] }).notes.length, 1);
  wall.call("shell", "wall.show", { slide: "note" });
  assert.equal(wall.pick.slide, "note");
  wall.stop();
});

test("11. a v0.0 database opens in v0.1 with its notes, timers and settings intact; a newer one is refused; copies before the upgrade and each night; --restore brings one back", () => {
  // A v0.0 database, as the first alpha made it.
  const dir = join(tmp, `house${++n}`);
  mkdirSync(dir);
  const file = join(dir, "meadow.sqlite3");
  const old = new DatabaseSync(file);
  old.exec(`
    CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE notes (id TEXT PRIMARY KEY, text TEXT, strokes TEXT, by TEXT NOT NULL, posted_at INTEGER NOT NULL, status TEXT NOT NULL, done_at INTEGER, revision INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE timers (id TEXT PRIMARY KEY, request_id TEXT UNIQUE NOT NULL, label TEXT NOT NULL, duration_ms INTEGER NOT NULL, started_at INTEGER NOT NULL, due_at INTEGER NOT NULL, status TEXT NOT NULL, source TEXT NOT NULL, session_id TEXT, step_id TEXT, ended_at INTEGER);
    CREATE TABLE cooking (id INTEGER PRIMARY KEY CHECK (id = 1), session_id TEXT, recipe_id TEXT, recipe_revision INTEGER, step_id TEXT, status TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE picks (at INTEGER NOT NULL, slide TEXT NOT NULL, score REAL NOT NULL, reason TEXT NOT NULL);
    INSERT INTO cooking (id, status, updated_at) VALUES (1, 'idle', 0);
  `);
  const t0 = at(14, 0);
  old.prepare("INSERT INTO kv VALUES ('settings', ?)").run(JSON.stringify({ town: { name: "Ithaca, NY", lat: 42.44, lon: -76.5, sample: false }, members: ["Mia", "Sam"], collection: [{ bin: "Recycling", weekday: 2, time: "07:00" }] }));
  old.prepare("INSERT INTO kv VALUES ('phone.devices', ?)").run(JSON.stringify([{ hash: "abc123abc123abc123", pairedAt: 5 }]));
  old.prepare("INSERT INTO notes VALUES ('note-0001', 'Top shelf', NULL, 'Sam', ?, 'open', NULL, 0)").run(t0);
  old.prepare("INSERT INTO timers VALUES ('tm-1', 'req-00000001', 'Pasta', 600000, ?, ?, 'running', 'applet:timer', NULL, NULL, NULL)").run(t0, t0 + 600_000);
  old.close();

  const db = openDatabase(file, { at: t0 });
  opened.push(db);
  assert.equal(fileOf(db), file);
  assert.deepEqual([getKV(db, "meadow.schema", 0), getKV(db, "meadow.version", "")], [SCHEMA, VERSION]);
  assert.equal(VERSION, JSON.parse(readFileSync(join(OS,"version.json"),"utf8")).version);
  const s = getSettings(db);
  assert.deepEqual([s.town.name, s.members, s.collection.length, s.people.map((p) => p.id)], ["Ithaca, NY", ["Mia", "Sam"], 1, ["p1", "p2"]]);
  assert.equal(openNotes(db)[0].text, "Top shelf");
  assert.equal(runningTimers(db)[0].label, "Pasta");
  assert.equal(new Pairing(db, 8481).devices()[0].id, "abc123abc123", "a phone paired before v0.1 stays paired");
  assert.ok(db.prepare("SELECT COUNT(*) AS n FROM records").get() && db.prepare("SELECT COUNT(*) AS n FROM matters").get());
  // A copy was made before the upgrade step, and it is the v0.0 file.
  const copies = () => readdirSync(backupsDir(file)).sort();
  assert.equal(copies().length, 1);
  assert.match(copies()[0], /^upgrade-\d{4}-\d\d-\d\d-\d{6}-from-v0\.sqlite3$/);
  const copy = new DatabaseSync(join(backupsDir(file), copies()[0]), { readOnly: true });
  assert.equal(copy.prepare("SELECT 1 AS x FROM sqlite_master WHERE name = 'records'").get(), undefined);
  assert.match((copy.prepare("SELECT value FROM kv WHERE key = 'settings'").get() as { value: string }).value, /"members":\["Mia","Sam"\]/);
  copy.close();
  // Opening it again makes no second copy; a brand-new database makes none at all.
  db.close();
  const again = openDatabase(file);
  opened.push(again);
  assert.equal(copies().length, 1);
  const newFile = join(tmp, `house${++n}`, "meadow.sqlite3");
  opened.push(openDatabase(newFile));
  assert.ok(!existsSync(backupsDir(newFile)), "nothing to copy before a first start");

  // Each night from 3 AM, once; the last seven are kept.
  const wall = new Wall(again, reg, { tickMs: 30_000, test: true, weather: false });
  const night = (day: number, hour: number) => { at(hour, 0, day); wall.heartbeat(); };
  const nightCopies = () => copies().filter((f) => f.startsWith("night-"));
  night(1, 2);
  assert.equal(nightCopies().length, 0, "not before 3 AM");
  night(1, 3);
  const first = nightCopies();
  assert.deepEqual(first, [`night-${today()}.sqlite3`]);
  assert.ok(Math.abs(lastBackup(again)!.at - now()) < 5000);
  assert.equal(wall.state().backup!.file, join(backupsDir(file), first[0]), "Settings can say when the last copy was made");
  night(1, 15);
  assert.equal(nightCopies().length, 1, "once a night");
  postNote(again, { text: "Written on day two", by: "Mia" });
  for (let d = 2; d <= 8; d++) night(d, 3);
  const nights = nightCopies();
  assert.equal(nights.length, 7, "an eighth night's copy removes the oldest");
  assert.ok(!nights.includes(first[0]));
  assert.equal(copies().filter((f) => f.startsWith("upgrade-")).length, 1);
  assert.equal(nightlyDue(again, now()), false);
  // Only the last three copies made before upgrades are kept.
  for (let i = 1; i <= 4; i++) backup(again, "upgrade", now() + i * 1000, "from-v0");
  assert.equal(copies().filter((f) => f.startsWith("upgrade-")).length, 3);
  wall.stop();

  // Going back: the current file is copied aside, and the copy is put in its place.
  postNote(again, { text: "Written after the last copy", by: "Sam" });
  again.close();
  const from = join(backupsDir(file), nights[nights.length - 1]);
  const { aside } = restoreDatabase(file, from, now());
  const back = openDatabase(file);
  opened.push(back);
  assert.deepEqual(openNotes(back).map((x) => x.text).sort(), ["Top shelf", "Written on day two"]);
  const kept = new DatabaseSync(aside!, { readOnly: true });
  assert.equal((kept.prepare("SELECT COUNT(*) AS n FROM notes").get() as { n: number }).n, 3, "what was there before going back is kept aside");
  kept.close();
  assert.throws(() => restoreDatabase(file, join(dir, "no-such-file.sqlite3")), /no copy at/);
  writeFileSync(join(dir, "not-a-database.sqlite3"), "hello");
  assert.throws(() => restoreDatabase(file, join(dir, "not-a-database.sqlite3")), /isn't a copy of Meadow's data/);

  // A database from a newer Meadow is refused, in plain words, and left as it was.
  setKV(back, "meadow.schema", SCHEMA + 1);
  setKV(back, "meadow.version", "0.9.0");
  back.close();
  assert.throws(() => openDatabase(file), (e: Error) => e.message.includes(`saved by a newer Meadow (0.9.0); this is Meadow ${VERSION}`));
  const untouched = new DatabaseSync(file, { readOnly: true });
  assert.equal((untouched.prepare("SELECT value FROM kv WHERE key = 'meadow.version'").get() as { value: string }).value, "\"0.9.0\"");
  untouched.close();
});

test("the screen's token stays across restarts; another version (an update) makes a new one, so wall pages from before load again", () => {
  const { db } = fresh();
  const token = screenToken(db);
  assert.equal(screenToken(db), token, "a restart of the same version keeps it");
  // A v0.0 household's token has no version beside it.
  db.prepare("DELETE FROM kv WHERE key = 'server.token.version'").run();
  const updated = screenToken(db);
  assert.notEqual(updated, token, "the first start of v0.1 makes a new one");
  assert.equal(getKV(db, "server.token.version", ""), VERSION);
  assert.equal(screenToken(db), updated);
  setKV(db, "server.token.version", "0.0.9");
  assert.notEqual(screenToken(db), updated, "so does any other version");
});

test("12. applet.json with an unknown key, an unknown field kind or a missing card file is refused in plain words", () => {
  const withApplet = (json: Record<string, unknown>, cards?: Record<string, unknown>) => () => loadRegistry(extensionsWith({ lists: { json, cards } }));
  assert.throws(withApplet({ colour: "green" }), /applet lists: applet\.json has an unknown key "colour"\. The keys are: id, version, name, entry, phone/);
  assert.throws(withApplet({ records: { item: { title: "string" } } }), /applet lists: item\.title: unknown field kind "string"\. Use one of text, number, yesno/);
  assert.throws(withApplet({ records: { item: { list: "ref:list" } } }), /item\.list points at "list", which isn't one of its kinds/);
  assert.throws(withApplet({ records: { item: {} } }), /needs at least one field/);
  assert.throws(withApplet({ records: Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`kind${i}`, { title: "text" }])) }), /at most 12 kinds of record \(it has 13\)/);
  assert.throws(withApplet({ cards: ["count"] }), /its card "count" has no file\. Expected applets\/lists\/cards\/count\.json/);
  assert.throws(withApplet({ records: { item: { title: "text" } }, grownUps: ["reward"] }), /grownUps names "reward", which isn't one of its kinds/);
  // (a household without Chores: the bundle has one now, so this case builds its extensions without it)
  assert.throws(() => loadRegistry(extensionsWith({ lists: { json: { reads: ["chores.done"] } } }, ["chores"])), /it reads "chores\.done", but there is no applet "chores"/);
  assert.throws(withApplet({ reads: ["timer.minutes"] }), /timer has no kind of record "minutes"/);
  assert.throws(withApplet({ reads: ["weather"] }), /unknown read weather/);
  assert.throws(withApplet({ abilities: ["records.write"] }), /isn't listed by hand; declare "records" instead/);
  assert.throws(withApplet({ phone: "yes" }), /"phone" is true or false/);
  assert.throws(withApplet({ records: { item: { title: "text" } }, grownUps: ["constructor"] }), /grownUps names "constructor", which isn't one of its kinds/);
  assert.throws(withApplet({ records: { constructor: { title: "text" } } }), /a kind of record needs a short name/);
  assert.throws(withApplet({ records: { item: { prototype: "text" } } }), /item\.prototype: a field needs a short name/);
  // A fold: old records of one kind become a sum per person and month in another, which only the brain writes.
  const folding = (fold: Record<string, unknown>, sum: Record<string, string> = { who: "person", n: "number", month: "text", at: "moment" }) =>
    withApplet({ records: { item: { title: "text", who: "person?", on: "recentday", n: "number?" }, sum }, fold: { from: "item", into: "sum", who: "who", day: "on", sum: "n", afterDays: 7, ...fold } });
  assert.doesNotThrow(folding({}));
  assert.throws(folding({ into: "total" }), /fold goes from one of its kinds of record into another/);
  assert.throws(folding({ who: "title" }), /fold\.who names "title", which isn't a person field of a item/);
  assert.throws(folding({ day: "title" }), /fold\.day names "title", which isn't a date or recentday field/);
  assert.throws(folding({ sum: "title" }), /fold\.sum names "title", which isn't a number field/);
  assert.throws(folding({ once: "chore" }), /fold\.once names "chore", which isn't a field of a item/);
  assert.throws(folding({ afterDays: -1 }), /fold\.afterDays is a whole number of days/);
  assert.throws(folding({ every: "week" }), /fold has an unknown key "every"/);
  assert.throws(folding({}, { who: "person", n: "number", month: "text" }), /fold\.into names "sum", which must be exactly/);
  assert.throws(withApplet({ records: { item: { title: "text", n: "copy:title.n" } } }), /item\.n copies through "title", which isn't a ref field/);
  assert.throws(withApplet({ records: { list: { name: "text" }, item: { list: "ref:list", n: "copy:list.size" } } }), /item\.n copies "size", which isn't a field of a list/);
  // The full description from the foundations page loads, and says what it says.
  const chores = famReg().applets.get("chores")!;
  assert.deepEqual([chores.phone, chores.reads, chores.cards, chores.grownUps, Object.keys(chores.records)], [true, ["people"], ["left"], ["chore"], ["chore", "done", "earned"]]);
  assert.deepEqual(chores.records.done.chore, { kind: "ref", ref: "chore", optional: false });
  assert.equal(famReg().applets.get("timer")!.phone, false, "an applet opens on phones only if its file says so");
});

test("13. the family slide: with five things current it carries the top three, now before today before fyi; a board entry never comes up; Not now rests the cards that were showing, and a new now card still comes up", () => {
  const { wall } = familyWall();
  at(16, 0);
  const day = today();
  const entry = (card: string, level: string, from: string, reason: string) => ({ card, level, from: momentAt(day, from), data: { title: reason }, reason });
  mattersFor(wall, "chores", [entry("left", "today", "15:00", "3 chores are left today")]);
  mattersFor(wall, "stars", [entry("enough", "today", "15:30", "Sam has enough stars for Movie night")]);
  mattersFor(wall, "meals", [entry("tonight", "fyi", "12:00", "tacos tonight")]);
  mattersFor(wall, "lists", [entry("count", "board", "08:00", "Shopping has 6 things")]);
  // The calendar's cards come from the brain, as signals with a level: here "soccer in 40 minutes" and this morning's list.
  wall.refresh = function (this: Wall, push = true) {
    Wall.prototype.refresh.call(this, false);
    this.ctx.signals["calendar.soon"] = { data: { title: "Soccer in 40 minutes" }, relevance: 0.85, reason: "soccer starts in 40 minutes", level: "now", since: momentAt(day, "15:20") };
    this.ctx.signals["calendar.today"] = { data: { title: "Today" }, relevance: 0.6, reason: "there are 2 things on today", level: "today", since: momentAt(day, "06:00") };
    if (push) this.broadcast();
  };
  wall.repick();
  // Five things current (the board entry isn't one): now first, then today's by the latest start.
  assert.deepEqual(familyCards(wall.chooserInput()).map((x) => x.card.id), ["calendar.soon", "stars.enough", "chores.left", "calendar.today", "meals.tonight"]);
  assert.equal(wall.pick.slide, "family");
  assert.deepEqual(wall.pick.cards.map((c) => c.card), ["calendar.soon", "stars.enough", "chores.left"]);
  assert.deepEqual([wall.pick.reason, wall.pick.more, wall.pick.score], ["Picked because soccer starts in 40 minutes", 2, 0.85]);
  assert.equal(wall.state().signals["lists.count"], undefined, "a board entry is no signal: it never comes up on the painting by itself");
  assert.equal(famReg().slides.get("family")!.scene, "meadow");

  // It takes turns with the wall's other slides, as slides do.
  const seen = new Set<string>();
  for (let i = 0; i < 8; i++) { wall.repick(undefined, false, true); seen.add(wall.pick.slide); }
  assert.ok(seen.has("family") && seen.has("meadow-alone"), [...seen].join(", "));

  // "Not now" rests the cards that were showing; the others come up, and so does a card that wasn't there.
  wall.recent = [];
  wall.repick();
  wall.call("shell", "wall.notNow", { slide: "family" });
  assert.deepEqual(familyCards(wall.chooserInput()).map((x) => x.card.id), ["calendar.today", "meals.tonight"]);
  assert.deepEqual(Object.keys(wall.notNow).sort(), ["card:calendar.soon", "card:chores.left", "card:stars.enough"]);
  mattersFor(wall, "lists", [entry("count", "now", "16:00", "the shop closes in an hour")]);
  wall.recent = [];
  wall.repick();
  assert.deepEqual(wall.pick.cards.map((c) => c.card), ["lists.count", "calendar.today", "meals.tonight"]);
  assert.equal(wall.pick.reason, "Picked because the shop closes in an hour");
  // Half an hour on, the rested cards are back.
  at(16, 31);
  wall.recent = [];
  wall.repick();
  assert.deepEqual(wall.pick.cards.map((c) => c.card), ["lists.count", "calendar.soon", "stars.enough"]);
  // Someone asks for it (wall.show): rested cards and turn-taking don't apply.
  wall.call("shell", "wall.notNow", { slide: "family" });
  wall.call("shell", "wall.show", { slide: "family" });
  assert.equal(wall.pick.cards.length, 3);
  // Quiet hours: nothing from applets.
  at(23, 0);
  wall.heartbeat();
  assert.equal(wall.pick.slide, "meadow-alone");
  wall.stop();
});

test("14. Today: what's current and what starts later today, one line of cards per applet, in the launcher's order, with every calendar event of the day; nothing from yesterday", () => {
  const { wall } = familyWall();
  at(15, 0);
  const day = today(), yesterday = addDays(day, -1), tomorrow = addDays(day, 1);
  const ev = (id: string, d: string, start: string | null, end: string | null, title: string, who: string[] = []): TodayEvent =>
    ({ id, day: d, start: start ? momentAt(d, start) : null, end: end ? momentAt(d, end) : null, allDay: !start, title, who });
  const events = [ev("e3", day, "16:00", "17:00", "Soccer", ["p2"]), ev("e1", day, "08:30", "09:30", "Dentist", ["p1"]), ev("e2", day, null, null, "Book fair"), ev("e0", yesterday, "18:00", "19:00", "Recital"), ev("e4", tomorrow, "08:15", "08:45", "School photo"), ev("e5", day, "14:30", "15:30", "Piano", ["p1"])];
  wall.events = (from, to) => events.filter((e) => e.day >= from && e.day <= to);
  // Handed in yesterday (the list covers two days), so "nothing from yesterday" is tested for real.
  at(15, 0, -1);
  const y = today();
  mattersFor(wall, "chores", [
    { card: "left", level: "today", from: momentAt(y, "16:00"), until: momentAt(y, "21:00"), data: { rows: ["yesterday's"] }, reason: "2 chores were left yesterday" },
    { card: "left", level: "board", from: momentAt(day, "00:00"), until: momentAt(day, "24:00"), data: { rows: ["Sam · 2 left"] }, reason: "2 chores are left today" },
    { card: "left", level: "today", from: momentAt(day, "16:00"), until: momentAt(day, "21:00"), data: { rows: ["Sam · 2 left"] }, reason: "2 chores are left today" },
    { card: "left", level: "today", from: momentAt(tomorrow, "16:00"), until: momentAt(tomorrow, "21:00"), data: { rows: ["tomorrow's"] }, reason: "tomorrow's chores" },
  ], momentAt(tomorrow, "24:00"));
  at(15, 0);
  mattersFor(wall, "meals", [{ card: "tonight", level: "fyi", from: momentAt(day, "17:00"), data: { title: "Tacos" }, reason: "tacos tonight" }]);
  mattersFor(wall, "lists", [{ card: "count", level: "board", data: { title: "Shopping · 6 things" }, reason: "Shopping has 6 things" }]);
  mattersFor(wall, "stars", [{ card: "enough", level: "now", from: momentAt(day, "14:55"), data: { title: "Sam has enough stars for Movie night" }, reason: "Sam has enough stars for Movie night" }]);
  const t = wall.state().today;
  assert.equal(t.day, day);
  assert.match(t.title, /^Today · \w+, \w+ \d+$/);
  // Every event of the day: all-day first, then in time order; what's over is marked, and what's on now.
  assert.deepEqual(t.events.map((e) => [e.title, e.over, e.on]), [["Book fair", false, false], ["Dentist", true, false], ["Piano", false, true], ["Soccer", false, false]]);
  assert.deepEqual(t.events[1].who, ["p1"]);
  // One section per applet with something for today, in the launcher's order (Lists 4, Chores 5, Stars 6, Meals 7).
  assert.deepEqual(t.sections.map((s) => [s.applet, s.name, s.cards.map((c) => c.card)]), [["lists", "Lists", ["lists.count"]], ["chores", "Chores", ["chores.left"]], ["stars", "Stars", ["stars.enough"]], ["meals", "Meals", ["meals.tonight"]]]);
  const chores = t.sections[1].cards[0];
  assert.deepEqual([chores.level, chores.current, chores.data], ["board", true, { rows: ["Sam · 2 left"] }], "one card per applet card: today's, not yesterday's or tomorrow's");
  const meals = t.sections[3].cards[0];
  assert.deepEqual([meals.current, meals.from, meals.reason], [false, momentAt(day, "17:00"), "tacos tonight"], "what starts later today is there, marked as not yet");
  assert.deepEqual(t.now.map((c) => c.card), ["stars.enough"], "anything at level now is at the top");
  assert.deepEqual([t.empty, t.next], [false, null]);
  // At 4 PM the chores card is the one that matters now.
  at(16, 0);
  wall.heartbeat();
  assert.equal(wall.state().today.sections[1].cards[0].level, "today");
  assert.deepEqual(wall.state().today.events.map((e) => e.over), [false, true, true, false]);
  // The same thing for the wall and for a phone.
  assert.deepEqual(wall.phoneState({ device: "d1", phone: true, person: null }).today, wall.state().today);

  // An empty day says so, and names the next thing coming.
  const empty = computeToday({ registry: famReg(), lists: [], signals: {}, events: [ev("e4", tomorrow, "08:15", "08:45", "School photo")], t: now() });
  assert.deepEqual([empty.empty, empty.events, empty.sections, empty.next?.text], [true, [], [], "Tomorrow · School photo, 8:15 AM"]);
  const nothing = computeToday({ registry: famReg(), lists: [], signals: {}, events: [], t: now() });
  assert.deepEqual([nothing.empty, nothing.next], [true, null]);
  // After the 9 PM card ends, the all-day board entry is the chores line again.
  const late = computeToday({ registry: famReg(), lists: allMatters(wall.db, famReg()).filter((l) => l.applet === "chores"), signals: {}, events: [], t: momentAt(day, "22:00") });
  assert.deepEqual([late.sections.map((s) => s.cards[0].level), late.empty], [["board"], false]);
  wall.stop();
});

// ---- who can do what ----------------------------------------------------

/** A wall with the sample family (p1 Mia and p2 Sam are children; p3 Dana and p4 Lee adults) and three paired phones. */
function household() {
  const { wall, db, file } = familyWall();
  at(10, 0);
  wall.call("shell", "test.family", {});
  const pairing = new Pairing(db, 8481);
  wall.phone = pairing;
  const pair = () => {
    const out = pairing.pair(pairing.code, now());
    if ("error" in out) throw new Error(out.error);
    return { key: out.key, asker: () => { const d = pairing.device(out.key)!; return { device: d.id, phone: true, person: d.person }; } };
  };
  const mum = pair(), kid = pair(), shared = pair();
  wall.callFromPhone(mum.asker(), "shell", "phone.whose", { person: "p3" });
  wall.callFromPhone(kid.asker(), "shell", "phone.whose", { person: "p2" });
  wall.callFromPhone(shared.asker(), "shell", "phone.whose", { person: null });
  return { wall, db, file, pairing, mum, kid, shared, pair };
}

test("whose phone: a pairing remembers whose it is; a shared phone is accepted; the answer is asked once", () => {
  const { wall, pairing, mum, kid, shared, pair } = household();
  assert.deepEqual([mum.asker().person, kid.asker().person, shared.asker().person], ["p3", "p2", null]);
  assert.deepEqual(pairing.devices().map((d) => d.person), [null, "p2", "p3"]);
  const fresh1 = pair();
  assert.equal(fresh1.asker().person, undefined);
  assert.deepEqual(wall.phoneState(fresh1.asker()).me, { device: fresh1.asker().device, person: null, asked: false });
  assert.throws(() => wall.callFromPhone(fresh1.asker(), "shell", "phone.whose", { person: "p77" }), /Pick one of the household's people/);
  assert.deepEqual(wall.callFromPhone(fresh1.asker(), "shell", "phone.whose", { person: "p1" }), { device: fresh1.asker().device, person: "p1" });
  const st = wall.phoneState(fresh1.asker());
  assert.deepEqual(st.me, { device: fresh1.asker().device, person: "p1", asked: true });
  assert.equal((st.slices.meadow as { me: string }).me, "p1", "an applet's page is told whose phone it is on");
  assert.equal((wall.state().slices.meadow as { me: unknown }).me, null, "the wall doesn't know who is tapping");
  // With no PIN the answer can be changed freely.
  wall.callFromPhone(fresh1.asker(), "shell", "phone.whose", { person: null });
  assert.equal(fresh1.asker().person, null);
  // The wall's own screen isn't a phone.
  refused(() => wall.call("shell", "phone.whose", { person: "p1" }), 403);
  // With a PIN set, a phone that was paired long ago and never said whose it is can't be made "Mum's" by whoever holds it.
  // The wall clock above is set to 10 am. Pairing at 7 am looked recent
  // whenever the real PC clock was near 7. Make the fixture old on both.
  const old = pairing.pair(pairing.code, Math.min(now(), Date.now()) - 3 * 3_600_000) as { key: string };
  const oldAsker = () => { const d = pairing.device(old.key)!; return { device: d.id, phone: true, person: d.person }; };
  wall.callFromPhone(mum.asker(), "shell", "lock.setPin", { pin: "2468" });
  refused(() => wall.callFromPhone(oldAsker(), "shell", "phone.whose", { person: "p3" }), 403, "pin");
  const fresh2 = pair();
  assert.equal((wall.callFromPhone(fresh2.asker(), "shell", "phone.whose", { person: "p4" }) as { person: string }).person, "p4", "a phone just paired answers once without the PIN");
  refused(() => wall.callFromPhone(kid.asker(), "shell", "phone.whose", { person: "p3" }), 403, "grownup"); // a child's phone can't become a grown-up's
  wall.callFromPhone(mum.asker(), "shell", "lock.clearPin", {});
  // A removed person's phone is a shared phone.
  wall.call("shell", "settings.set", { people: wall.settings.people.filter((p) => p.id !== "p2") });
  assert.equal(wall.phoneState(kid.asker()).me.person, null);
  wall.stop();
});

test("phones: Settings lists the paired phones; Remove is a grown-up thing; a 13th pairing is refused in plain words, never a silent drop", () => {
  const { wall, pairing, mum, kid, shared, pair } = household();
  type Row = { id: string; person: string | null; said: boolean; pairedAt: number; seenAt: number; here: boolean };
  const list = (who = mum) => wall.callFromPhone(who.asker(), "shell", "phone.devices", {}) as { phones: Row[]; most: number };
  assert.deepEqual(list().phones.map((p) => [p.person, p.here]), [[null, false], ["p2", false], ["p3", true]], "newest first, with whose each is and which one is asking");
  assert.equal((wall.call("shell", "phone.devices", {}) as { phones: Row[] }).phones.some((p) => p.here), false, "the wall's own settings page is none of them");
  assert.ok(!JSON.stringify(list()).includes(mum.key) && !/hash/.test(JSON.stringify(list())), "never a phone's key");
  // Last seen: kept with the pairing, written at most every ten minutes.
  const t0 = Date.now();
  pairing.device(mum.key, t0 + 3 * 86_400_000);
  assert.equal(list().phones[2].seenAt, t0 + 3 * 86_400_000);
  // The limit: the 13th is told where to look, and nobody is dropped.
  for (let i = 0; i < 9; i++) pair();
  assert.equal(list().phones.length, list().most);
  const code = pairing.code;
  const full = pairing.pair(code, now());
  assert.match("error" in full ? full.error : "", /12 phones are connected.*Settings.*Phones/);
  assert.notEqual(pairing.code, code, "each code works once, here too");
  assert.ok(pairing.device(mum.key), "the oldest phone is still paired");
  assert.equal(list().phones.length, 12);
  // Remove: anyone while no PIN is set; with one, an adult's phone is never asked, the wall and a shared phone are asked, a child's is refused.
  wall.callFromPhone(mum.asker(), "shell", "lock.setPin", { pin: "4821" });
  const sharedId = shared.asker().device;
  refused(() => wall.call("shell", "phone.remove", { device: sharedId }), 403, "pin");
  refused(() => wall.callFromPhone(shared.asker(), "shell", "phone.remove", { device: sharedId }), 403, "pin");
  refused(() => wall.callFromPhone(kid.asker(), "shell", "phone.remove", { device: mum.asker().device }), 403, "grownup");
  assert.deepEqual(wall.callFromPhone(mum.asker(), "shell", "phone.remove", { device: sharedId }), { removed: true });
  assert.equal(pairing.device(shared.key), null, "a removed phone is not paired any more");
  assert.equal(list().phones.length, 11);
  refused(() => wall.callFromPhone(mum.asker(), "shell", "phone.remove", { device: sharedId }), 404);
  assert.ok("key" in pairing.pair(pairing.code, now()), "and there is room for another");
  wall.stop();
});

test("a paired phone: its own pages change settings and nothing else; applets marked for phones work as on the wall; no pairing code in its stream", () => {
  const { wall, mum, pairing } = household();
  const phone = (caller: string, m: string, p: Record<string, unknown> = {}) => wall.callFromPhone(mum.asker(), caller, m, p);
  // Its own pages.
  assert.equal((phone("shell", "settings.set", { quietHours: { start: "21:00", end: "06:30" } }) as { quietHours: { start: string } }).quietHours.start, "21:00");
  for (const m of ["timers.start", "notes.post", "wall.show", "wall.focus", "wall.notNow", "screen.level", "test.clock", "test.family", "records.list", "matters.set"]) refused(() => phone("shell", m, { applet: "lists", kind: "item" }), 403);
  // As an applet marked "phone": true: exactly what that applet may do on the wall.
  const milk = phone("applet:lists", "records.add", { kind: "item", id: "milk-1", data: { title: "Milk", who: "p3" } }) as Rec;
  assert.equal(milk.data.title, "Milk");
  assert.equal((wall.call("applet:lists", "records.list", { kind: "item" }) as { records: Rec[] }).records.length, 1, "the wall sees what the phone added");
  refused(() => phone("applet:lists", "notes.post", { text: "hi" }), 403);
  refused(() => phone("applet:lists", "settings.set", { quietHours: { start: "21:00", end: "06:30" } }), 403);
  refused(() => phone("applet:lists", "records.read", { from: "chores.done" }), 403);
  // Not as an applet that isn't marked for phones, not as a card, not as an applet that doesn't exist.
  refused(() => phone("applet:timer", "timers.start", { requestId: "tea-00001", label: "Tea", seconds: 60 }), 403, undefined, /doesn't open on a phone/);
  refused(() => phone("applet:meals", "records.list", { kind: "meal" }), 403, undefined, /doesn't open on a phone/);
  refused(() => phone("card:note", "notes.done", { id: "x" }), 403);
  refused(() => phone("applet:nope", "records.list", { kind: "item" }), 403);
  // What a phone's stream carries, and what it doesn't.
  const st = wall.phoneState(mum.asker());
  assert.deepEqual(Object.keys(st.applets).sort(), ["calendar", "chores", "lists", "stars"], "only the applets marked for phones");
  assert.deepEqual([st.recordRevs, st.settings.people.length, st.day, st.version], [{ lists: { item: 1 } }, 4, today(), VERSION]);
  const text = JSON.stringify(st);
  assert.ok(!text.includes(pairing.code), "no pairing code");
  for (const k of ["pick", "signals", "screen", "phone", "focus"]) assert.ok(!(k in st), `no "${k}" in a phone's state`);
  for (const k of ["timers", "cooking", "notes"]) assert.ok(!(k in st.slices), `no ${k} for a phone's applets`);
  assert.ok(!("quality" in st.settings) && !("nightLook" in st.settings), "not the picture settings");
  wall.stop();
});

test("the PIN: with none set, nothing is asked anywhere", () => {
  const { wall, mum, kid, shared } = household();
  assert.deepEqual(wall.state().lock, { pin: false, may: "yes", open: false, openUntil: 0, waitUntil: 0 });
  for (const who of [mum, kid, shared]) {
    assert.equal(wall.phoneState(who.asker()).lock.may, "yes");
    wall.callFromPhone(who.asker(), "shell", "settings.set", { quietHours: { start: "22:00", end: "06:00" } });
    wall.callFromPhone(who.asker(), "applet:chores", "records.add", { kind: "chore", id: `c-${who.asker().device}`, data: { title: "Feed the cat" } });
    wall.callFromPhone(who.asker(), "applet:stars", "records.add", { kind: "reward", id: `r-${who.asker().device}`, data: { title: "Movie night", cost: 20 } });
  }
  wall.call("shell", "settings.set", { quietHours: { start: "22:00", end: "06:00" } });
  wall.call("applet:chores", "records.remove", { kind: "chore", ids: [`c-${kid.asker().device}`] });
  assert.match(String((wall.call("shell", "phone.code", {}) as { code: string }).code), /^\d{6}$/);
  assert.match(wall.state().phone!.code, /^\d{6}$/);
  assert.deepEqual(wall.call("shell", "lock.unlock", { pin: "0000" }), { open: true, openUntil: 0 }, "with no PIN the pad has nothing to ask");
  wall.stop();
});

test("the lock around pairing: a child's phone can't rename itself, an old code dies with a new PIN, and wrong PINs wait longer each round", () => {
  const { wall, pairing, mum, kid, shared } = household();
  // No PIN yet. A phone that said "Mia's" three days ago can't now say it is Mum's (and then set the PIN first).
  const old = pairing.pair(pairing.code, now() - 72 * 3_600_000) as { key: string };
  const oldKid = () => { const d = pairing.device(old.key)!; return { device: d.id, phone: true, person: d.person }; };
  pairing.setPerson(oldKid().device, "p2");
  refused(() => wall.callFromPhone(oldKid(), "shell", "phone.whose", { person: "p3" }), 403, "grownup", /Ask a grown-up/);
  refused(() => wall.callFromPhone(oldKid(), "shell", "phone.whose", { person: null }), 403, "grownup");
  assert.equal(oldKid().person, "p2");
  refused(() => wall.callFromPhone(oldKid(), "shell", "lock.setPin", { pin: "1111" }), 403, "grownup");
  // A wrong name tapped a moment ago can still be put right, as before (whoever paired it is still holding it).
  assert.equal((wall.callFromPhone(kid.asker(), "shell", "phone.whose", { person: "p2" }) as { person: string }).person, "p2");
  // A code someone saw on the wall before the PIN was set is no key afterwards.
  const seen = pairing.code;
  wall.callFromPhone(mum.asker(), "shell", "lock.setPin", { pin: "2468" });
  assert.notEqual(pairing.code, seen);
  assert.ok("error" in pairing.pair(seen, now()), "the old code no longer pairs a phone");
  const seen2 = pairing.code;
  wall.callFromPhone(mum.asker(), "shell", "lock.setPin", { pin: "1357" });
  assert.notEqual(pairing.code, seen2, "a changed PIN: a new code");
  const seen3 = pairing.code;
  wall.callFromPhone(mum.asker(), "shell", "lock.clearPin", {});
  assert.notEqual(pairing.code, seen3, "a removed PIN: a new code");
  // Wrong PINs: a minute's wait after five, then two minutes, then four (as wrong pairing codes do).
  wall.callFromPhone(mum.asker(), "shell", "lock.setPin", { pin: "2468" });
  const guess = (pin: string) => wall.callFromPhone(shared.asker(), "shell", "lock.unlock", { pin });
  const round = () => { for (let i = 0; i < 4; i++) refused(() => guess("0000"), 403, "wrong"); refused(() => guess("0000"), 429, "wait"); };
  round();
  setOffset(getOffset() + 61_000);
  round();
  setOffset(getOffset() + 61_000);
  refused(() => guess("2468"), 429, "wait", /Wait 1 minute|Wait a minute/);
  setOffset(getOffset() + 60_000);
  round();
  setOffset(getOffset() + 3 * 60_000 + 1000);
  refused(() => guess("2468"), 429, "wait");
  setOffset(getOffset() + 60_000);
  assert.equal((guess("2468") as { open: boolean }).open, true, "the right PIN, after the wait");
  round(); // a right PIN starts the count again: one minute
  setOffset(getOffset() + 61_000);
  assert.equal((guess("2468") as { open: boolean }).open, true);
  wall.stop();
});

test("a local Hub owner changes or removes a PIN with fresh proof, even when the screen is already open", () => {
  const { wall } = familyWall(false);
  const manage = (params: Record<string, unknown>) => wall.call("shell", "lock.managePin", params);
  const change = { action: "change", current: "4319", pin: "6730" };
  const remove = { action: "remove", current: "6730" };
  refused(() => manage(change), 409);
  wall.call("shell", "lock.setPin", { pin: "4319" });
  wall.call("shell", "lock.unlock", { pin: "4319" });
  refused(() => manage({ action: "remove" }), 403, "wrong");
  refused(() => manage({ ...change, current: "1234" }), 403, "wrong");
  refused(() => manage({ ...change, action: "misspelled" }), 400);
  refused(() => manage({ ...change, pin: "12" }), 400);
  refused(() => wall.call("applet:lists", "lock.managePin", change), 403);
  assert.equal(wall.state().lock.pin, true);
  assert.deepEqual(manage(change), { pin: true });
  assert.equal(wall.state().lock.open, false);
  refused(() => wall.call("shell", "lock.unlock", { pin: "4319" }), 403, "wrong");
  refused(() => manage(change), 403, "wrong");
  assert.equal(wall.state().lock.open, false);
  assert.deepEqual(manage(remove), { pin: false });
  assert.equal(wall.state().lock.pin, false);
  refused(() => manage(remove), 409);
  wall.stop();
});

test("PIN management shares the existing wait and excludes applets, phones and the original phone server", () => {
  const { wall, mum, kid, shared } = household();
  const remove = { action: "remove", current: "3587" };
  wall.call("shell", "lock.setPin", { pin: remove.current });
  for (const phone of [mum, kid, shared]) {
    refused(() => wall.callFromPhone(phone.asker(), "shell", "lock.managePin", remove), 403);
    refused(() => wall.call("shell", "lock.managePin", remove, phone.asker()), 403);
  }
  refused(() => wall.call("shell", "lock.managePin", remove), 403);
  assert.equal(wall.state().lock.pin, true);
  wall.stop();
  const { wall: local } = familyWall(false);
  local.call("shell", "lock.setPin", { pin: remove.current });
  const manage = (current: string) => local.call("shell", "lock.managePin", { ...remove, current });
  for (let i = 0; i < 4; i++) refused(() => manage("7824"), 403, "wrong");
  refused(() => local.call("shell", "lock.unlock", { pin: "7824" }), 429, "wait");
  refused(() => manage(remove.current), 429, "wait");
  assert.equal(local.state().lock.pin, true);
  setOffset(getOffset() + 61_000);
  assert.deepEqual(manage(remove.current), { pin: false });
  local.stop();
});

test("the PIN: set from an adult's phone or the wall while none exists; then the wall and a shared phone are asked, a child's phone is refused, an adult's phone never is", () => {
  const { wall, db, mum, kid, shared } = household();
  type Call = (caller: string, m: string, p?: Record<string, unknown>) => unknown;
  const from = (who: typeof mum): Call => (caller, m, p = {}) => wall.callFromPhone(who.asker(), caller, m, p);
  // A child's phone can't set it; the digits must be four.
  refused(() => from(kid)("shell", "lock.setPin", { pin: "1234" }), 403, "grownup", /Ask a grown-up/);
  assert.throws(() => wall.call("shell", "lock.setPin", { pin: "12345" }), /four digits/);
  assert.throws(() => wall.call("shell", "lock.setPin", { pin: 1234 }), /four digits/);
  // On the wall, with the number pad, only while no PIN exists.
  assert.deepEqual(wall.call("shell", "lock.setPin", { pin: "4321" }), { pin: true });
  refused(() => wall.call("shell", "lock.setPin", { pin: "0000" }), 403, "grownup", /Only a grown-up's phone can change the PIN/);
  refused(() => from(shared)("shell", "lock.setPin", { pin: "0000" }), 403, "grownup");
  refused(() => from(shared)("shell", "lock.clearPin"), 403, "grownup");
  refused(() => from(kid)("shell", "lock.clearPin"), 403, "grownup");
  // An adult's phone changes it without knowing the old one.
  assert.deepEqual(from(mum)("shell", "lock.setPin", { pin: "2468" }), { pin: true });

  // The digits are in no state, reply or file: only a scrambled form.
  const saved = JSON.stringify(getKV(db, "lock.pin", null));
  assert.ok(saved.includes("hash") && !saved.includes("2468"));
  for (const text of [JSON.stringify(wall.state()), JSON.stringify(wall.phoneState(mum.asker())), JSON.stringify(wall.phoneState(kid.asker()))]) assert.ok(!text.includes("2468") && !text.includes(saved.slice(10, 30)));
  assert.equal((wall.state().slices.meadow as { pin: boolean }).pin, true, "pages are told only that a PIN exists");

  // The grown-up things: settings, and the record kinds an applet marks (chores; rewards and giving one).
  const grownUpThings = (call: Call, tag: string) => [
    () => call("shell", "settings.set", { quietHours: { start: "22:00", end: "06:00" } }),
    () => call("shell", "settings.set", { people: wall.settings.people }),
    () => call("applet:chores", "records.add", { kind: "chore", id: `chore-${tag}`, data: { title: "Feed the cat" } }),
    () => call("applet:chores", "records.change", { kind: "chore", id: "chore-0", data: { title: "Feed the dog" } }),
    () => call("applet:chores", "records.remove", { kind: "chore", ids: ["chore-0"] }),
    () => call("applet:chores", "records.restore", { kind: "chore", ids: ["chore-0"] }),
    () => call("applet:stars", "records.add", { kind: "reward", id: `reward-${tag}`, data: { title: "Movie night", cost: 20 } }),
    () => call("applet:stars", "records.add", { kind: "spent", id: `spent-${tag}`, data: { reward: "reward-0", who: "p2", stars: 20, on: "2026-12-11" } }),
  ];
  const neverLocked = (call: Call, tag: string) => {
    call("applet:chores", "records.add", { kind: "done", id: `done-${tag}`, data: { chore: "chore-0", on: today(), by: "p2" } }); // ticking a chore
    call("applet:chores", "records.remove", { kind: "done", ids: [`done-${tag}`] }); // unticking it
    call("applet:lists", "records.add", { kind: "item", id: `milk-${tag}`, data: { title: "Milk" } }); // anyone may add milk
    call("applet:chores", "records.list", { kind: "chore" }); // looking at everything
    call("applet:stars", "records.read", { from: "chores.done" });
    call("applet:chores", "matters.set", { goodUntil: now() + 60_000, entries: [] });
  };
  from(mum)("applet:chores", "records.add", { kind: "chore", id: "chore-0", data: { title: "Feed the cat" } });

  // An adult's phone: everything, never asked. The phone is the key.
  assert.equal(wall.phoneState(mum.asker()).lock.may, "yes");
  for (const thing of grownUpThings(from(mum), "mum")) thing();
  neverLocked(from(mum), "mum");

  // A child's phone: everything except the grown-up things, refused by the brain itself: "Ask a grown-up."
  assert.equal(wall.phoneState(kid.asker()).lock.may, "no");
  for (const thing of grownUpThings(from(kid), "kid")) refused(thing, 403, "grownup", /Ask a grown-up/);
  neverLocked(from(kid), "kid");
  refused(() => from(kid)("shell", "lock.unlock", { pin: "0000" }), 403, "grownup"); // it can't even try the pad: no guessing the PIN from a child's phone
  refused(() => from(kid)("shell", "lock.unlock", { pin: "2468" }), 403, "grownup");
  // …and it can't make itself a grown-up's phone.
  refused(() => from(kid)("shell", "phone.whose", { person: "p3" }), 403, "grownup");
  assert.equal(kid.asker().person, "p2");

  // The wall, and a shared phone: a number pad before a grown-up thing.
  const wallCall: Call = (caller, m, p = {}) => wall.call(caller, m, p);
  const screens: [Call, string, () => { may: string; open: boolean }][] = [[wallCall, "wall", () => wall.state().lock], [from(shared), "shared", () => wall.phoneState(shared.asker()).lock]];
  for (const [call, tag, lock] of screens) {
    assert.equal(lock().may, "pin");
    for (const thing of grownUpThings(call, tag)) refused(thing, 403, "pin", /needs the grown-ups' PIN/);
    neverLocked(call, tag);
    refused(() => call("shell", "lock.unlock", { pin: "4321" }), 403, "wrong", /That's not the PIN/);
    const opened1 = call("shell", "lock.unlock", { pin: "2468" }) as { open: boolean; openUntil: number };
    assert.ok(opened1.open && Math.abs(opened1.openUntil - (now() + 5 * 60_000)) < 5000, "open for five minutes");
    assert.deepEqual([lock().may, lock().open], ["yes", true]);
    for (const thing of grownUpThings(call, tag)) thing();
    // Open for five minutes of use: each grown-up thing keeps it open; five untouched minutes close it.
    at(10, 4);
    call("shell", "settings.set", { quietHours: { start: "22:00", end: "06:00" } });
    at(10, 8);
    call("shell", "settings.set", { quietHours: { start: "22:00", end: "06:00" } });
    at(10, 14);
    assert.equal(lock().may, "pin");
    refused(() => call("shell", "settings.set", { quietHours: { start: "22:00", end: "06:00" } }), 403, "pin");
    // Closing it by hand (leaving Settings).
    call("shell", "lock.unlock", { pin: "2468" });
    assert.deepEqual(call("shell", "lock.close"), { open: false });
    assert.equal(lock().may, "pin");
    at(10, 0);
  }
  // One screen's opening is not another's.
  wall.call("shell", "lock.unlock", { pin: "2468" });
  assert.equal(wall.phoneState(shared.asker()).lock.may, "pin");

  // The pairing code: left out of the state, and showing it needs the PIN.
  assert.deepEqual([wall.state().phone!.code, wall.state().phone!.locked], ["", true]);
  assert.match((wall.call("shell", "phone.code", {}) as { code: string }).code, /^\d{6}$/);
  wall.call("shell", "lock.close", {});
  refused(() => wall.call("shell", "phone.code", {}), 403, "pin");
  // A phone's Settings can show the code too, to connect another phone: an adult's own phone is never asked,
  // a shared phone needs the PIN, a child's phone can't. It is still in no phone's stream.
  assert.match((from(mum)("shell", "phone.code") as { code: string }).code, /^\d{6}$/);
  refused(() => from(shared)("shell", "phone.code"), 403, "pin");
  refused(() => from(kid)("shell", "phone.code"), 403, "grownup");
  assert.ok(!JSON.stringify(wall.phoneState(mum.asker())).includes(wall.phone!.code), "the code is asked for, never streamed");

  // An adult's phone removes it; then nothing is asked again.
  assert.deepEqual(from(mum)("shell", "lock.clearPin"), { pin: false });
  assert.equal(wall.state().lock.pin, false);
  assert.match((from(kid)("shell", "phone.code") as { code: string }).code, /^\d{6}$/, "with no PIN set, any phone can show the code");
  wall.call("shell", "settings.set", { quietHours: { start: "22:00", end: "06:00" } });
  from(kid)("applet:chores", "records.add", { kind: "chore", id: "chore-kid-2", data: { title: "Anything" } });
  wall.stop();
});

test("the PIN: five wrong tries make the pad wait a minute; a restart keeps the PIN; --forget-pin removes it", () => {
  const { wall, db } = household();
  wall.call("shell", "lock.setPin", { pin: "1357" });
  for (let i = 0; i < 4; i++) refused(() => wall.call("shell", "lock.unlock", { pin: "0000" }), 403, "wrong");
  refused(() => wall.call("shell", "lock.unlock", { pin: "0000" }), 429, "wait", /Wait a minute/);
  refused(() => wall.call("shell", "lock.unlock", { pin: "1357" }), 429, "wait");
  assert.ok(wall.state().lock.waitUntil > now());
  at(10, 2);
  assert.equal(wall.state().lock.waitUntil, 0);
  assert.equal((wall.call("shell", "lock.unlock", { pin: "1357" }) as { open: boolean }).open, true);
  // A right PIN starts the count again.
  for (let i = 0; i < 4; i++) refused(() => wall.call("shell", "lock.unlock", { pin: "0000" }), 403, "wrong");
  wall.call("shell", "lock.unlock", { pin: "1357" });
  refused(() => wall.call("shell", "lock.unlock", { pin: "0000" }), 403, "wrong");
  // A restart keeps the PIN and closes every screen.
  const again = new Wall(db, famReg(), { tickMs: 30_000, test: true, weather: false });
  assert.deepEqual([again.state().lock.pin, again.state().lock.may], [true, "pin"]);
  // Started once with --forget-pin (no adult's phone is paired).
  again.lock.forget();
  assert.deepEqual([again.state().lock.pin, again.state().lock.may], [false, "yes"]);
  again.stop();
  wall.stop();
});

test("checks can set the clock to a time of day and add a sample family", () => {
  const { wall } = familyWall();
  const people = wall.call("shell", "test.family", {}) as { id: string; name: string; kind: string }[];
  assert.deepEqual(people.map((p) => [p.id, p.name, p.kind]), [["p1", "Mia", "child"], ["p2", "Sam", "child"], ["p3", "Dana", "adult"], ["p4", "Lee", "adult"]]);
  assert.equal(SAMPLE_FAMILY.length, 4);
  wall.call("shell", "test.clock", { at: "16:00" });
  assert.deepEqual([new Date(now()).getHours(), new Date(now()).getMinutes(), wall.state().day], [16, 0, dayOf(Date.now())]);
  wall.call("shell", "test.clock", { at: "07:10", day: "2027-03-14", tick: true });
  assert.deepEqual([wall.state().day, new Date(wall.state().now).getHours()], ["2027-03-14", 7]);
  assert.equal(wall.state().tz, Intl.DateTimeFormat().resolvedOptions().timeZone);
  // In checks, Meadow's own screen may fill an applet's records and hand in its list (it names the applet).
  wall.call("shell", "records.add", { applet: "lists", kind: "item", id: "milk-1", data: { title: "Milk" } });
  assert.equal((wall.call("applet:lists", "records.list", { kind: "item" }) as { records: Rec[] }).records.length, 1);
  wall.call("shell", "matters.set", { applet: "lists", goodUntil: now() + 3600_000, entries: [{ card: "count", level: "today", data: {}, reason: "1 thing to buy" }] });
  assert.equal(wall.state().signals["lists.count"].reason, "1 thing to buy");
  wall.call("shell", "lock.setPin", { pin: "1111" });
  assert.deepEqual(wall.call("shell", "test.forgetPin", {}), { pin: false });
  assert.equal(wall.state().lock.pin, false);
  wall.stop();
  const real = familyWall(false);
  refused(() => real.wall.call("shell", "test.family", {}), 403);
  refused(() => real.wall.call("shell", "test.forgetPin", {}), 403);
  real.wall.stop();
});

test("over the home Wi-Fi: an unpaired phone gets nothing; a paired one gets its state and stream, and asks as its applets", async () => {
  const { startPhoneServer } = await import("../src/core/phone-server.ts");
  const { wall, pairing } = household();
  const paths = { shell: join(OS, "shell"), extensions: EXT, sceneBuild: join(OS, "..", "build", "meadow"), art: join(OS, "..", "assets", "source", "polyhaven") };
  const server = await startPhoneServer(wall, pairing, paths, 0, "127.0.0.1", "screen-token");
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const get = (path: string, cookie = "") => fetch(base + path, { headers: cookie ? { Cookie: cookie } : {} });
  const post = (path: string, body: unknown, cookie = "") => fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: base, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
  try {
    // Unpaired: the code page, and nothing from the applets' files, the shared files or either stream.
    assert.match(await (await get("/")).text(), /Enter the six-digit code/);
    for (const path of ["/api/phone/state", "/api/phone/events", "/api/state", "/api/events", "/api/registry", "/ext/applets/note/index.html", "/shared/repeat.js", "/shell/applet-client.js", "/shell/settings-calendars.js"]) assert.equal((await get(path)).status, 401, path);
    assert.equal((await post("/api/call", { method: "phone.whose", params: { person: "p3" } })).status, 401);
    // Paired, then "Whose phone is this?" once.
    const code = pairing.code;
    const paired = await post("/pair", { code });
    const cookie = paired.headers.get("set-cookie")!.split(";")[0];
    // The settings page and its parts, the Calendars section among them: also from a phone server that wasn't given the wall's files.
    const bare = await startPhoneServer(wall, pairing, paths, 0, "127.0.0.1");
    try {
      for (const b of [base, `http://127.0.0.1:${(bare.address() as { port: number }).port}`]) {
        assert.match(await (await fetch(b + "/settings", { headers: { Cookie: cookie } })).text(), /<script src="\/shell\/settings-calendars\.js">/);
        for (const path of ["/shell/settings.js", "/shell/settings-calendars.js", "/shell/pinpad.js"]) {
          const got = await fetch(b + path, { headers: { Cookie: cookie } });
          assert.deepEqual([got.status, got.headers.get("content-type")], [200, "text/javascript; charset=utf-8"], path);
        }
      }
    } finally { bare.close(); }
    let st = await (await get("/api/phone/state", cookie)).json() as { me: { person: string | null; asked: boolean }; applets: Record<string, unknown>; lock: { may: string } };
    assert.deepEqual([st.me.person, st.me.asked], [null, false]);
    assert.equal((await post("/api/call", { method: "phone.whose", params: { person: "p1" } }, cookie)).status, 200);
    st = await (await get("/api/phone/state", cookie)).json() as typeof st;
    assert.deepEqual([st.me.person, st.me.asked, Object.keys(st.applets).sort()], ["p1", true, ["calendar", "chores", "lists", "stars"]]);
    // As an applet marked for phones; not as one that isn't, not as the wall's own screen, not as a card.
    const add = await post("/api/call", { caller: "applet:lists", method: "records.add", params: { kind: "item", id: "milk-1", data: { title: "Milk" } } }, cookie);
    assert.deepEqual([add.status, ((await add.json()) as { result: Rec }).result.data], [200, { title: "Milk" }]);
    assert.equal((await post("/api/call", { caller: "applet:timer", method: "timers.start", params: { requestId: "tea-00001", label: "Tea", seconds: 60 } }, cookie)).status, 403);
    assert.equal((await post("/api/call", { caller: "shell", method: "wall.show", params: { slide: "meadow-alone" } }, cookie)).status, 403);
    assert.equal((await post("/api/call", { caller: "card:note", method: "notes.done", params: { id: "x" } }, cookie)).status, 403);
    assert.equal((await fetch(base + "/api/call", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://evil.example", Cookie: cookie }, body: JSON.stringify({ caller: "applet:lists", method: "records.list", params: { kind: "item" } }) })).status, 403, "another site can't ask, even with the phone's cookie");
    // With a PIN set, a child's phone (p1 is Mia) is refused the grown-up things by the brain, with a code the page can act on.
    wall.call("shell", "lock.setPin", { pin: "2468" });
    const refusedChore = await post("/api/call", { caller: "applet:chores", method: "records.add", params: { kind: "chore", id: "c-1", data: { title: "Feed the cat" } } }, cookie);
    assert.deepEqual([refusedChore.status, await refusedChore.json()], [403, { ok: false, error: "Ask a grown-up.", code: "grownup" }]);
    assert.equal((await post("/api/call", { caller: "applet:chores", method: "records.add", params: { kind: "done", id: "c-1-d", data: { chore: "c-1", on: today() } } }, cookie)).status, 200, "ticking is never locked");
    // The stream: the phone's state, with no pairing code in it; the applets' files and the shared files are served.
    const stream = await get("/api/phone/events", cookie);
    const reader = stream.body!.getReader();
    let text = "";
    while (!text.includes("\n\ndata:") && !/data: .*\n\n/.test(text)) text += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    const first = JSON.parse(text.slice(text.indexOf("data: ") + 6).split("\n\n")[0]) as { me: { person: string }; recordRevs: unknown; lock: { may: string } };
    assert.deepEqual([first.me.person, first.recordRevs, first.lock.may], ["p1", { lists: { item: 1 }, chores: { done: 1 } }, "no"]);
    assert.ok(!text.includes(pairing.code));
    assert.equal((await get("/shared/repeat.js", cookie)).headers.get("access-control-allow-origin"), "*", "a sealed applet frame can load the shared files");
    assert.equal((await get("/ext/applets/note/index.html", cookie)).status, 200);
    // Save a copy to a phone: an adult's phone only. The file opens as the household's database.
    assert.equal((await get("/api/phone/backup")).status, 401);
    const no = await get("/api/phone/backup", cookie); // Mia's phone
    assert.deepEqual([no.status, ((await no.json()) as { code: string }).code], [403, "grownup"]);
    const paired2 = await post("/pair", { code: pairing.code });
    const dana = paired2.headers.get("set-cookie")!.split(";")[0];
    assert.equal((await post("/api/call", { method: "phone.whose", params: { person: "p3" } }, dana)).status, 200);
    const copy = await get("/api/phone/backup", dana);
    assert.equal(copy.status, 200);
    assert.match(copy.headers.get("content-disposition")!, /^attachment; filename="meadow-\d{4}-\d\d-\d\d\.sqlite3"$/);
    const saved = join(tmp, `from-phone-${++n}.sqlite3`);
    writeFileSync(saved, Buffer.from(await copy.arrayBuffer()));
    const opened = openDatabase(saved);
    assert.deepEqual(listRecords(opened, famReg().applets.get("lists")!.records, "lists", "item").records.map((r) => r.data), [{ title: "Milk" }]);
    opened.close();
    assert.deepEqual(readdirSync(backupsDir(fileOf(wall.db))).filter((f) => f.endsWith(".tmp")), [], "nothing is left behind beside the database");
  } finally {
    wall.stop();
    server.closeAllConnections();
    server.close();
  }
});

// ---- The calendar, wired into the brain. The reader's own checks are in calendar.test.ts. ----
// These use the sample family's calendars from saved files (`calendarSample`), so nothing leaves this computer.

type Job = { done: boolean; ok?: boolean; result?: any; error?: string };
/** Wait for work the brain does behind (reading a calendar's link), as a settings page does with `calendar.result`. */
async function calendarJob(wall: Wall, job: string): Promise<Job> {
  for (let i = 0; i < 400; i++) {
    const out = wall.call("shell", "calendar.result", { job }) as Job;
    if (out.done) return out;
    await new Promise((ok) => setTimeout(ok, 5));
  }
  throw new Error("the calendar job never finished");
}
/** A wall with the real applets, the sample family (Mia p1, Sam p2, Dana p3, Lee p4) and their three sample calendars, at a time of day. */
async function calendarWall(hhmm = "07:40", day?: string) {
  const { db } = fresh();
  const wall = new Wall(db, reg, { tickMs: 30_000, test: true, weather: false, calendarSample: true });
  wall.call("shell", "test.family", {});
  wall.call("shell", "test.clock", { at: hhmm, day });
  const { job } = wall.call("shell", "test.calendars", { add: true }) as { job: string };
  const out = await calendarJob(wall, job);
  assert.equal(out.ok, true, out.error);
  return { db, wall };
}
const signalsAt = (wall: Wall, hhmm: string) => { wall.call("shell", "test.clock", { at: hhmm }); return wall.state().signals; };

test("calendar: the brain hands pages events, its part of the state and Today's events, and never a link", async () => {
  const { wall } = await calendarWall();
  try {
    const day = today();
    const s = wall.state();
    const slice = s.slices.calendar as { calendars: { name: string; colors: number[]; on: boolean; readAt: number | null }[]; revision: number; line: string };
    assert.deepEqual(slice.calendars.map((c) => [c.name, c.colors, c.on]), [["Family", [], true], ["Dana's work", [3], true], ["Lee", [4], true]]);
    assert.equal(slice.line, "Updated just now");
    assert.ok(reg.applets.get("calendar")!.reads.includes("calendar"), "the Calendar applet's file reads the calendar, so the screen hands it this part");

    // The applet asks for events; so may no applet whose file doesn't read the calendar.
    const got = wall.call("applet:calendar", "calendar.events", { from: day, to: addDays(day, 1) }) as { events: { day: string; title: string; who: string[]; colors: number[]; place: string | null; busy: boolean }[]; revision: number };
    const soccer = got.events.find((e) => e.title === "Mia: soccer")!;
    assert.deepEqual([soccer.day, soccer.who, soccer.colors, soccer.place], [day, ["p1"], [1], "Field 3"], "names in titles: Mia's color");
    assert.ok(got.events.some((e) => e.title === "Busy" && e.busy && e.place === null && e.who.join() === "p3"), "a private calendar gives Busy, the time and the person");
    assert.equal(got.revision, slice.revision);
    refused(() => wall.call("applet:timer", "calendar.events", { from: day, to: day }), 403);
    refused(() => wall.call("applet:calendar", "calendar.events", { from: day, to: addDays(day, 200) }), 400, undefined, /at most 93 days/);
    refused(() => wall.call("applet:calendar", "calendar.list", {}), 403); // the list of calendars is for Meadow's own settings pages
    refused(() => wall.call("applet:calendar", "settings.set", { calendars: [] }), 403);

    // Today's board gets the day's events, all-day first, each with its people.
    assert.equal(s.today.events[0].title, "Library books due");
    assert.ok(s.today.events.every((e) => e.day === day));
    assert.deepEqual(s.today.events.find((e) => e.title === "Mia: soccer")!.who, ["p1"]);

    // The link is a secret: not in the state, a phone's state, the list, the events, or what a save answers.
    const list = wall.callFromPhone({ device: "d1", person: "p3" }, "shell", "calendar.list", {}) as { calendars: { linkEnd: string }[]; most: number };
    assert.equal(list.most, 12);
    assert.deepEqual(list.calendars.map((c) => c.linkEnd), ["…ly.ics", "…rk.ics", "…me.ics"]);
    const everything = JSON.stringify([s, wall.phoneState({ device: "d1", person: "p3" }), list, got]);
    assert.ok(!everything.includes("sample.invalid") && !everything.includes("Budget review"), "no link, and no private title, reaches a page");

    // Refresh now: answered at once, read behind, at most once a minute.
    const first = wall.call("applet:calendar", "calendar.refresh", {}) as { refreshed: boolean; job: string; calendars: unknown[] };
    assert.deepEqual([first.refreshed, first.calendars.length], [true, 3]);
    assert.equal((await calendarJob(wall, first.job)).ok, true);
    assert.equal((wall.call("applet:calendar", "calendar.refresh", {}) as { refreshed: boolean }).refreshed, false);
  } finally { wall.stop(); setOffset(0); }
});

test("calendar: settings.set with calendars reads links behind and says what it found or what went wrong; a thirteenth is refused", async () => {
  const { wall } = await calendarWall();
  try {
    const have = (wall.call("shell", "calendar.list", {}) as { calendars: { id: string; name: string }[] }).calendars;
    const keep = have.map((c) => ({ id: c.id }));
    // A link that gives a web page: refused in plain words, and what was saved stays.
    let out = wall.call("shell", "settings.set", { calendars: [...keep, { name: "School", link: "https://sample.invalid/page.html" }] }) as { calendarJob: string };
    let done = await calendarJob(wall, out.calendarJob);
    assert.deepEqual([done.ok, done.error], [false, "That address didn't give a calendar. In Google it's the one called Secret address in iCal format."]);
    assert.equal((wall.state().slices.calendar as { calendars: unknown[] }).calendars.length, 3);
    // A thirteenth calendar.
    const many = Array.from({ length: 10 }, (_, i) => ({ name: `Extra ${i}`, link: `https://sample.invalid/extra${i}.ics` }));
    out = wall.call("shell", "settings.set", { calendars: [...keep, ...many] }) as { calendarJob: string };
    done = await calendarJob(wall, out.calendarJob);
    assert.deepEqual([done.ok, done.error], [false, "Meadow shows up to 12 calendars. Remove one to add another."]);
    // Other settings in the same save still save; a calendar left out is removed, one made private loses its titles.
    const lee = have.find((c) => c.name === "Lee")!, work = have.find((c) => c.name === "Dana's work")!;
    out = wall.call("shell", "settings.set", { quietHours: { start: "21:00", end: "06:30" }, calendars: [{ id: lee.id, busy: true }, { id: work.id }] }) as { calendarJob: string; quietHours: unknown };
    assert.deepEqual(out.quietHours, { start: "21:00", end: "06:30" });
    done = await calendarJob(wall, out.calendarJob);
    assert.equal(done.ok, true, done.error);
    assert.deepEqual(done.result.calendars.map((c: { name: string; busy: boolean }) => [c.name, c.busy]), [["Lee", true], ["Dana's work", true]]);
    const events = (wall.call("applet:calendar", "calendar.events", { from: today(), to: addDays(today(), 7) }) as { events: { title: string }[] }).events;
    assert.ok(events.length > 0 && events.every((e) => e.title === "Busy"), "only private calendars are left: every title is Busy");
    assert.ok(!wall.state().today.events.some((e) => e.title === "Library books due"), "the removed calendar's events are gone from Today");
    // With a PIN set, changing the calendars is a grown-up thing like any other setting.
    wall.call("shell", "lock.setPin", { pin: "2468" });
    wall.call("shell", "lock.close", {});
    refused(() => wall.call("shell", "settings.set", { calendars: [] }), 403, "pin");
  } finally { wall.stop(); setOffset(0); }
});

test("calendar: Soon rises 60 minutes before a timed event and never for an all-day one; Today only in the morning; Tomorrow only after 7:00 PM; none in quiet hours", async () => {
  // Sunday: Monday starts with the dentist. The sample gym repeats on Tuesdays and Thursdays.
  const { wall } = await calendarWall("07:40", "2026-12-13");
  try {
    const cards = (hhmm: string) => Object.keys(signalsAt(wall, hhmm)).filter((k) => k.startsWith("calendar.")).sort().join();
    // Quiet hours are 10 PM to 6 AM.
    assert.equal(cards("05:59"), "", "quiet hours: nothing");
    assert.equal(cards("06:00"), "calendar.today");
    assert.equal(cards("07:40"), "calendar.today");
    assert.equal(cards("09:30"), "", "Today is over at 9:30");
    assert.equal(cards("10:45"), "", "an all-day event (Library books due) is never Soon");
    assert.equal(cards("14:59"), "");
    assert.equal(cards("15:00"), "calendar.soon", "60 minutes before soccer at 4:00 PM");
    let s = signalsAt(wall, "15:20");
    assert.deepEqual([s["calendar.soon"].data.title, s["calendar.soon"].data.detail, s["calendar.soon"].level, s["calendar.soon"].reason],
      ["Soccer in 40 minutes", "4:00 PM · Mia · Field 3", "now", "Mia's soccer starts in 40 minutes"]);
    assert.equal(signalsAt(wall, "16:05")["calendar.soon"].data.title, "Soccer has started");
    assert.equal(cards("16:10"), "", "ten minutes after it starts, Soon is over");
    assert.equal(cards("18:35"), "calendar.soon", "dinner at 6:30 PM has just started");
    assert.equal(cards("18:59"), "", "Tomorrow not yet");
    assert.equal(cards("19:00"), "calendar.tomorrow");
    s = signalsAt(wall, "19:30");
    const tomorrow = s["calendar.tomorrow"].data as { rows: { time: string; label: string; color: number }[]; more: string; day: string };
    assert.deepEqual([tomorrow.day, tomorrow.rows.length, tomorrow.rows[0]], [addDays(today(), 1), 3, { ...tomorrow.rows[0], time: "8:30 AM", title: "Dentist", name: "Sam", label: "Dentist · Sam", color: 2, who: "p2" }]);
    assert.match(s["calendar.tomorrow"].reason, /^tomorrow starts with Sam's dentist at 8:30 AM$/);
    assert.equal(cards("21:59"), "calendar.tomorrow");
    assert.equal(cards("22:00"), "", "quiet hours: nothing");

    // The cards join the family's cards on the painting, and Today's board has Soon at its top.
    signalsAt(wall, "15:20");
    wall.call("shell", "wall.show", { slide: "family" });
    assert.deepEqual(wall.state().pick.cards, [{ card: "calendar.soon", data: "calendar.soon" }]);
    assert.match(wall.state().pick.reason, /Mia's soccer starts in 40 minutes/);
    assert.deepEqual(wall.state().today.now.map((c) => c.card), ["calendar.soon"]);
    assert.ok(!wall.state().stale.includes("calendar"), "the brain fills the calendar's cards itself: the applet is never asked to");
    const today4 = signalsAt(wall, "07:40")["calendar.today"].data as { rows: unknown[]; more: string; count: number };
    assert.ok(today4.rows.length <= 4 && (today4.count <= 4 ? today4.more === "" : today4.more === `+${today4.count - 4} more`));
  } finally { wall.stop(); setOffset(0); }
});

test("calendar: on Monday evening tomorrow starts with Tuesday's recurring gym, before the dentist", async () => {
  const { wall } = await calendarWall("07:40", "2026-12-14");
  try {
    const card = signalsAt(wall, "19:30")["calendar.tomorrow"];
    const rows = (card.data as { rows: { title: string; time: string }[] }).rows;
    assert.deepEqual(rows.slice(0, 2).map(r => [r.time, r.title]), [["7:00 AM", "Gym"], ["8:30 AM", "Dentist"]]);
    assert.match(card.reason, /gym at 7:00 AM/i);
  } finally { wall.stop(); setOffset(0); }
});

test("calendar: with the network off, what was saved still fills the views and the cards, also after a restart", async () => {
  const { wall, db } = await calendarWall("15:20");
  try {
    wall.call("shell", "test.calendars", { down: ["family", "work", "home"] });
    const { job } = wall.call("shell", "calendar.refresh", {}) as { job: string };
    await calendarJob(wall, job);
    const list = (wall.call("shell", "calendar.list", {}) as { calendars: { error: string | null }[] }).calendars;
    assert.ok(list.every((c) => /isn't answering right now/.test(c.error ?? "")), "each calendar's line says what went wrong");
    assert.ok(wall.state().signals["calendar.soon"], "Soon still shows");
    assert.ok(wall.state().today.events.some((e) => e.title === "Mia: soccer"));
    // A new brain on the same database (a restart with no network) has the same events.
    const again = new Wall(db, reg, { tickMs: 30_000, test: true, weather: false, calendarFetch: async () => { throw new Error("offline"); } });
    assert.ok(again.state().today.events.some((e) => e.title === "Mia: soccer"));
    assert.equal(again.state().signals["calendar.soon"].data.title, "Soccer in 40 minutes");
    again.stop();
    // Two hours on, the quiet line says so.
    wall.call("shell", "test.clock", { at: "18:00" });
    wall.call("shell", "test.calendars", { down: ["work"] });
    await calendarJob(wall, (wall.call("shell", "calendar.refresh", {}) as { job: string }).job);
    assert.equal((wall.state().slices.calendar as { line: string }).line, "Couldn't reach Dana's work since 3:20 PM. Showing what was saved.");
  } finally { wall.stop(); setOffset(0); }
});

test("an applet's page is sealed whatever the letter case of its address (Windows finds the file either way)", async () => {
  const { codeFile } = await import("../src/core/server.ts");
  const { Writable } = await import("node:stream");
  const paths = { shell: join(OS, "shell"), extensions: join(OS, "extensions"), sceneBuild: "", art: "" };
  const asked = (path: string, prefix = "") => new Promise<{ status: number; policy: string }>((ok) => {
    const res = Object.assign(new Writable({ write: (_c, _e, cb) => cb() }), {
      writeHead: (status: number, headers: Record<string, string>) => { ok({ status, policy: headers["Content-Security-Policy"] ?? "" }); },
    });
    codeFile(res as never, paths, path, prefix);
  });
  const usual = await asked("/ext/applets/chores/index.html");
  assert.equal(usual.status, 200);
  assert.match(usual.policy, /connect-src 'none'/);
  for (const path of ["/ext/Applets/chores/index.html", "/ext/applets/chores/index.HTML", "/ext/APPLETS/Chores/Index.Html"]) {
    const other = await asked(path);
    // Found (Windows, macOS): the same rules. Not found (Linux): nothing is served, so nothing is unsealed.
    assert.ok(other.status === 404 || other.policy === usual.policy, `${path}: ${other.status} with ${other.policy || "no sealing rules"}`);
    const underKey = await asked(path, "/f/key");
    assert.ok(underKey.status === 404 || underKey.policy === usual.policy, `${path} under the phone's files key`);
  }
});

test("files: a fingerprint, \"not modified\", and compression", async () => {
  const { createServer } = await import("node:http");
  const { gunzipSync } = await import("node:zlib");
  const { utimesSync } = await import("node:fs");
  const { file } = await import("../src/core/server.ts");
  const dir = mkdtempSync(join(tmpdir(), "meadow-files-"));
  const code = "export const hello = 'Meadow';\n".repeat(200);
  writeFileSync(join(dir, "big.js"), code);
  writeFileSync(join(dir, "tiny.css"), "a{}");
  writeFileSync(join(dir, "mesh.bin"), Buffer.alloc(5000, 7));
  const server = createServer((req, res) => {
    const prefix = req.url!.startsWith("/f/") ? "/f" : "";
    const rel = req.url!.slice(prefix.length + 1);
    file(res, dir, rel, prefix ? { rewrite: (text) => text.replace("Meadow", "Phone") } : {});
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  // Node's fetch unpacks gzip by itself; ask by hand, as a browser does, to see what is sent.
  const get = (path: string, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }>((ok, fail) => {
      import("node:http").then(({ request }) => {
        const req = request({ host: "127.0.0.1", port, path, headers }, (res) => {
          const parts: Buffer[] = [];
          res.on("data", (c) => parts.push(c));
          res.on("end", () => ok({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts) }));
        });
        req.on("error", fail);
        req.end();
      });
    });
  try {
    const plain = await get("/big.js");
    assert.equal(plain.status, 200);
    assert.equal(plain.body.toString(), code, "a browser that doesn't take gzip gets the file as it is");
    assert.equal(plain.headers["content-encoding"], undefined);
    assert.equal(plain.headers["cache-control"], "no-cache", "every load still asks first");
    assert.ok(plain.headers.etag);

    const packed = await get("/big.js", { "Accept-Encoding": "gzip, deflate, br" });
    assert.equal(packed.headers["content-encoding"], "gzip");
    assert.equal(packed.headers.vary, "Accept-Encoding");
    assert.equal(gunzipSync(packed.body).toString(), code);
    assert.ok(packed.body.length < code.length / 4, `compressed to ${packed.body.length} of ${code.length}`);
    assert.notEqual(packed.headers.etag, plain.headers.etag, "the compressed copy has its own fingerprint");

    const again = await get("/big.js", { "Accept-Encoding": "gzip", "If-None-Match": String(packed.headers.etag) });
    assert.equal(again.status, 304, "an unchanged file is not sent again");
    assert.equal(again.body.length, 0);
    assert.equal((await get("/big.js", { "Accept-Encoding": "gzip;q=0", "If-None-Match": String(packed.headers.etag) })).status, 200);

    // Changed: the old fingerprint no longer matches, so the new file goes out at once.
    writeFileSync(join(dir, "big.js"), code + "// changed\n");
    const changed = await get("/big.js", { "Accept-Encoding": "gzip", "If-None-Match": String(packed.headers.etag) });
    assert.equal(changed.status, 200);
    assert.ok(gunzipSync(changed.body).toString().endsWith("// changed\n"));

    // A phone's frame gets its own rewritten copy, with a fingerprint of what it was sent.
    const phone = await get("/f/big.js");
    assert.ok(phone.body.toString().startsWith("export const hello = 'Phone'"));
    assert.notEqual(phone.headers.etag, (await get("/big.js")).headers.etag);

    // Tiny text isn't worth compressing; a mesh is streamed, fingerprinted by size and time.
    assert.equal((await get("/tiny.css", { "Accept-Encoding": "gzip" })).headers["content-encoding"], undefined);
    const mesh = await get("/mesh.bin", { "Accept-Encoding": "gzip" });
    assert.equal(mesh.headers["content-encoding"], undefined);
    assert.equal(mesh.body.length, 5000);
    assert.equal((await get("/mesh.bin", { "If-None-Match": String(mesh.headers.etag) })).status, 304);
    utimesSync(join(dir, "mesh.bin"), new Date(), new Date(Date.now() + 60_000));
    assert.equal((await get("/mesh.bin", { "If-None-Match": String(mesh.headers.etag) })).status, 200, "a mesh written again is sent again");

    assert.equal((await get("/nothing.js")).status, 404);
    assert.equal((await get("/../core.test.ts")).status, 404);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
