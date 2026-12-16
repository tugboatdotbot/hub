import test from "node:test";
import assert from "node:assert/strict";
import { validate, pack, unpack, identity, defaults, configure, picks, recipe } from "../src/core/blueprint.ts";
import { checkEntry, example, operate, view } from "../src/core/library-runtime.ts";

const t = new Date(2026, 11, 13, 7, 2).getTime();
test("built-ins use the public recipe checks, even offline", () => {
  assert.equal(new Set(picks.map(identity)).size, picks.length);
  for (const recipe of picks) {
    const entry = checkEntry({ recipe, config: defaults(recipe) });
    assert.deepEqual(unpack(JSON.parse(JSON.stringify(pack(recipe)))).recipe, recipe);
    assert.ok(view(entry, t, {}).title);
  }
});
test("only known fields and capabilities survive an import", () => {
  const good = pack(picks[0]);
  for (const bad of [
    { ...good, prompt: "private" },
    { ...good, checksum: "" },
    { ...good, recipe: { ...good.recipe, js: "code" } },
    { ...good, recipe: { ...good.recipe, topic: "constructor" } },
    null,
    { recipe: {} },
  ])
    assert.throws(() => unpack(bad));
  for (const extra of [
    { kind: "write" },
    { tool: "shell" },
    { feeds: ["weather", "weather"] },
    { feeds: ["phone"] },
    { topic: "__proto__" },
    { when: "rain" },
    { scene: "aurora" },
    { version: 0 },
  ]) {
    assert.throws(() => validate({ ...picks[0], ...extra }));
  }
  for (const c of [{ title: "" }, { time: "24:05" }, { items: ["a", "A"] }, { items: [] }, { title: "\u202eword" }])
    assert.throws(() => configure(picks[0], c));
});
test("household labels and times never appear in a reusable bundle", () => {
  const e = checkEntry({ recipe: picks[0], config: { title: "My Waffles", time: "13:17", items: ["Call Maddie"] } });
  assert.doesNotMatch(JSON.stringify(pack(e.recipe)), /Waffles|13:17|Maddie/);
  assert.equal(view(e, t, {}).active, false);
  assert.equal(view(e, new Date(2026, 11, 13, 13, 18).getTime(), {}).active, true);
});
test("weekly reminders appear only on the chosen days and stop at midnight", () => {
  const e = checkEntry({ recipe: picks[0], config: { title: "Weekly", time: "23:45", days: [2, 5] } });
  assert.equal(view(e, new Date(2026, 11, 14, 23, 50).getTime(), {}).active, false);
  assert.equal(view(e, new Date(2026, 11, 15, 23, 50).getTime(), {}).active, true);
  assert.equal(view(e, new Date(2026, 11, 16, 0, 1).getTime(), {}).active, false);
  for (const days of [[], [2, 2], [7], ["Monday"], [-1]]) assert.throws(() => configure(picks[0], { days }));
});
test("a second screen cannot replay a tap or overwrite a new day", () => {
  const entry = { recipe: picks[0], config: { title: "Check", time: "07:00", items: ["A"] } };
  const a = view(entry, t, {});
  assert.equal(a.active, true);
  const change = { op: "toggle", index: 0, day: a.day, revision: a.revision };
  const p = operate(entry, undefined, change, t);
  assert.equal(view(entry, t, {}, p).active, false);
  assert.throws(() => operate(entry, p, change, t));
  assert.throws(() => operate(entry, p, { ...change, revision: 1 }, t + 86400000));
  assert.equal(view(entry, t + 86400000, {}, p).tasks[0].done, false);
  assert.equal(view(entry, t + 3600000, {}).active, false);
});
test("absent or stale data cannot trigger a comparison, rule or light change", () => {
  const windows = { recipe: picks[2], config: defaults(picks[2]) };
  const e = example(t);
  assert.match(view(windows, t, e).text, /Cooler/);
  e.air!.status = "stale";
  assert.match(view(windows, t, e).text, /Waiting/);
  assert.equal(view(windows, t, e).active, false);
  const lights = { recipe: recipe("lights", "brief", ["lights"], "automation", "lights-on"), config: { title: "Room" } };
  assert.equal(view(lights, t, e).active, true);
  assert.equal(view(lights, t, {}).active, false);
  assert.throws(() => operate(lights, undefined, { day: view(lights, t, e).day, revision: 0, op: "plus" }, t));
  assert.equal(identity({ ...lights.recipe, version: 2 }), identity(lights.recipe));
  assert.notEqual(identity({ ...lights.recipe, feeds: ["lights", "air"] }), identity(lights.recipe));
});
