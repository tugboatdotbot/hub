import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { openDatabase } from "../src/core/db.ts";
import { loadRegistry } from "../src/core/registry.ts";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { draft, remote, configuredModel } from "../src/core/studio.ts";
import { Community, communityServer, ticket } from "../src/core/community.ts";
import { Library } from "../src/core/library.ts";
import type { ChatGptStatus } from "../src/core/codex-draft.ts";
import { defaults, identity, pack, picks, recipe } from "../src/core/blueprint.ts";

const registry = loadRegistry(fileURLToPath(new URL("../src/extensions", import.meta.url)));
async function listen(s: Server) {
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  const a = s.address();
  assert.ok(a && typeof a !== "string");
  return "http://127.0.0.1:" + a.port;
}
const key = "temporary-review-key-for-tests";
function house(t: any, cfg: any = {}) {
  const db = openDatabase(":memory:");
  const home = new Library(db, registry, () => {}, cfg);
  t.after(() => {
    home.stop();
    db.close();
  });
  return home;
}
test("offline requests yield editable, deterministic, tested plans", async () => {
  assert.equal((await draft("When is it a good time to open the windows?")).recipe.tool, "windows");
  assert.equal((await draft("Did we feed the dog?")).recipe.topic, "pets");
  assert.equal((await draft("Remind me to water my plants at 6 pm")).config.time, "18:00");
  assert.deepEqual((await draft("Out the door checklist: cap, shoes, bag")).config.items, ["cap", "shoes", "bag"]);
  assert.equal((await draft("Build a garden applet")).recipe.topic, "garden");
  await assert.rejects(draft("invent a spaceship"), /offline template/i);
  await assert.rejects(draft("turn on the lights"), /cannot operate/);
  await assert.rejects(draft("Make a widget to control the lights"), /cannot operate/);
  await assert.rejects(draft("Make a checklist: https://private.example"), /private/);
});
test("offline drafts recognize everyday wording and distinguish a miss from a blocked request", async (t) => {
  const reminder = await draft("Make a reminder to stretch at 4 pm");
  assert.deepEqual(reminder, await draft("Remind me to stretch at 4 pm"));
  assert.deepEqual(reminder.config, { title: "Stretch", time: "16:00", items: ["Stretch"] });
  const todo = await draft("Make a to-do with floss and stretch");
  assert.deepEqual(todo.config.items, ["floss", "stretch"]);
  assert.deepEqual(todo.recipe.feeds, []);

  const home = house(t);
  await assert.rejects(home.request("draft", { prompt: "Show live train arrivals", offline: true }), (err: any) => {
    assert.equal(err.code, "no-template");
    assert.match(err.message, /offline template/i);
    assert.doesNotMatch(err.message, /connect|model|train/i);
    return true;
  });
  await assert.rejects(draft("Set a reminder to turn on the lights at 4 pm"), /cannot operate/);
  assert.deepEqual(home.live(Date.now()).cards, []);
});
test("an ordinary list keeps the supplied entries instead of a stock routine", async () => {
  for (const [prompt, expected] of [
    ["Make a shopping list for milk and eggs", ["milk", "eggs"]],
    ["Make a shopping list for eggs", ["eggs"]],
    ["Make a shopping checklist for eggs", ["eggs"]],
    ["Make a grocery check list for oat milk", ["oat milk"]],
    ["Put milk and eggs on a shopping list", ["milk", "eggs"]],
    ["Add apples to the grocery list", ["apples"]],
    ["Make me a list of milk, eggs, and bread", ["milk", "eggs", "bread"]],
    ["Create a grocery list with milk", ["milk"]],
    ["Make a checklist for travel with my passport and tickets", ["my passport", "tickets"]],
    ["School packing list\nLunch\nThursday folder", ["Lunch", "Thursday folder"]],
    ["Bedtime checklist with read and check calendar", ["read", "check calendar"]],
    ["Make a to do list with water plants and check lights", ["water plants", "check lights"]],
  ] as const) {
    const { config, recipe } = await draft(prompt);
    assert.deepEqual(config.items, expected, prompt);
    assert.equal(recipe.tool, "check");
    assert.equal(recipe.when, "manual");
    assert.deepEqual(recipe.feeds, []);
  }
  assert.equal((await draft("Count rainy days")).recipe.tool, "count");
  assert.equal((await draft("How many times did we practice?")).recipe.tool, "count");
  const early = await draft("Set a reminder for 8 am to stretch");
  assert.deepEqual(early.config, { title: "Stretch", time: "08:00", items: ["Stretch"] });
});
test("a quick checklist never buries days, times or requested readings inside task labels", async () => {
  for (const prompt of [
    "Make a swim checklist with goggles and a towel for Tuesdays and Thursdays at 4:15 pm and show the weather and sunset",
    "Make a list with milk and eggs at 5 pm",
    "Make a checklist for keys and wallet every day at 4pm",
    "Make a packing list with keys and wallet. Show tomorrow's weather.",
    "Make a checklist with sunglasses, towel and weather at 4pm",
    "Make a checklist with goggles and show sunset",
  ]) await assert.rejects(draft(prompt), /offline template/i, prompt);
});
test("unavailable travel data and one-off reminders never become unrelated recurring drafts", async () => {
  for (const prompt of ["Show train times", "Show live train arrivals tomorrow morning",
    "Make a checklist for bus times", "Build a widget showing weather in London",
    "Make a widget that shows sunrise for Paris",
    "Show live train arrivals\nfor the station", "Remind me tomorrow at 4 pm to stretch",
    "Remind me to check dinner in five minutes"]) {
    await assert.rejects(draft(prompt), { code: "no-template" });
  }
});
test("spoken widgets keep their own names and tasks without inferring feeds from list items",async()=>{
  const packing=await draft("Make me a packing checklist with keys, wallet and phone.");
  assert.deepEqual(packing.config.items,["keys","wallet","phone"]);
  assert.equal(packing.config.title,"Packing checklist");
  assert.deepEqual(packing.recipe.feeds,[]);
  const home=await draft("Create a checklist called home with check the calendar, get cards, and water plants");
  assert.deepEqual(home.config.items,["check the calendar","get cards","water plants"]);
  assert.equal(home.config.title,"Home");
  assert.equal(home.recipe.kind,"applet");
  assert.deepEqual(home.recipe.feeds,[]);
  const drinks=await draft("Build a widget that counts cups of coffee");
  assert.equal(drinks.recipe.tool,"count");
  assert.equal(drinks.config.title,"Cups of coffee");
});
test("weekly requests stay private, respect the brain clock and ignore days in task labels", async () => {
  const bin = await draft("Bins every Tuesday at 7 pm");
  assert.deepEqual(bin.config.days, [2]);
  assert.equal(bin.config.time, "19:00");
  assert.equal(bin.recipe.topic, "pickup");
  assert.doesNotMatch(JSON.stringify(pack(bin.recipe)), /Tuesday|days|19:00/);
  assert.deepEqual((await draft("School bag every weekday at 7 am: Lunch, Thursday folder")).config.days, [1, 2, 3, 4, 5]);
  assert.equal((await draft("My list: Saturday paper, lunch")).config.days, undefined);
  assert.deepEqual((await draft("Check plants Tuesday through Friday")).config.days, [2, 3, 4, 5]);
  assert.deepEqual((await draft("Remind me to check plants Tuesday and Friday")).config.days, [2, 5]);
  assert.deepEqual((await draft("Check plants Friday to Monday")).config.days, [0, 1, 5, 6]);
});
test("template selection has no language or model dependency and cannot include user text", async t => {
  const home = house(t, { model: { chatgpt: true } });
  for (const [id, tool] of Object.entries({ checklist:"check", reminder:"check", counter:"count", morning:"brief", windows:"windows", plants:"check" })) {
    const result = await home.request("starter", { id });
    assert.equal(result.item.recipe.tool, tool);
    assert.match(result.why, /Local template/);
  }
  const first = await home.request("starter", { id: "checklist" });
  first.item.config.items.push("extra");
  assert.deepEqual((await home.request("starter", { id:"checklist" })).item.config.items, ["keys","wallet"]);
  assert.equal((await home.request("starter", { id:"reminder" })).item.config.time, "16:00");
  await assert.rejects(home.request("starter", { id:"checklist", prompt:"milk" }), /Unexpected fields/);
  await assert.rejects(home.request("starter", { id:"toString" }), /Choose a template/);
  assert.deepEqual(home.live(Date.now()).cards, []);
  const offline = house(t);
  for (const via of ["ai", "chatgpt"])
    await assert.rejects(offline.request("draft", { prompt:"Make a shopping list for eggs", via }, true), /off|unavailable/);
});
test("opening Create with AI checks readiness without storing consent or overriding Turn off", async t => {
  const dir = mkdtempSync(join(tmpdir(), "hub-ready-"));
  const db = openDatabase(join(dir, "home.sqlite3"));
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  let checks = 0;
  let status: ChatGptStatus = "ready";
  const make = () => new Library(db, registry, () => assert.fail("no household changes"), {
    chatGptStatus: async () => { checks++; return status; },
  });
  const home = make();
  const open = () => home.request("chatGptSetup", {open:true}, true);
  await home.request("list", {}, true);
  assert.equal(checks, 0);
  await assert.rejects(home.request("chatGptSetup",{open:true},false), /saved/);
  await assert.rejects(home.request("chatGptSetup",{open:true, enabled:true},true));
  assert.equal((await open()).enabled,true);
  assert.equal(checks,1);
  status = "signed-out";
  assert.equal((await open()).enabled,false);
  status = "ready";
  assert.equal((await open()).enabled,true);
  await home.request("chatGptSetup",{enabled:false},true);
  assert.equal((await open()).status,"off");
  assert.equal(checks,3);
  assert.equal((await make().request("chatGptSetup",{open:true},true)).enabled,true);
  assert.equal((await home.request("chatGptSetup",{enabled:true},true)).enabled,true);
});
test("only the saved host can enable ChatGPT, and its choice stays out of the home", async t => {
  const dir = mkdtempSync(join(tmpdir(), "hub-setup-"));
  const db = openDatabase(join(dir, "home.sqlite3"));
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const snapshot = () => db.prepare("SELECT * FROM kv ORDER BY key").all();
  const original = snapshot();
  let calls = 0;
  let result: ChatGptStatus = "missing";
  const cfg = { chatGptStatus: async () => { calls++; return result; } };
  const saved = () => new Library(db, registry, () => assert.fail("setup is private"), cfg);
  const c = saved();
  const host = (params = {}) => c.request("chatGptSetup", params, true);
  const list = () => c.request("list", {}, true);
  const blocked = (error: any) => error.status === 403;
  assert.equal((await list()).chatGptSetup, true);
  assert.equal((await list()).provider, "Offline templates");
  assert.equal((await c.request("list")).chatGptSetup, undefined);
  for (const params of [{}, { enabled: true, localHost: true }, { enabled: false }])
    await assert.rejects(c.request("chatGptSetup", params, false), blocked);
  for (const denied of [
    new Library(db, registry, () => {}, {}),
    new Library(db, registry, () => {}, { ...cfg, model: { chatgpt: true } }),
    house(t, cfg),
  ]) {
    assert.equal((await denied.request("list", {}, true)).chatGptSetup, undefined);
    await assert.rejects(denied.request("chatGptSetup", { enabled: true }, true), blocked);
  }
  await assert.rejects(host({ enabled: "true" }));
  await assert.rejects(host({ enabled: true, prompt: "do not send" }));
  await assert.rejects(host({ enabled: true, status: "ready" }));
  assert.equal(calls, 0);
  for (result of ["missing", "signed-out", "api-key", "unavailable"] as const) {
    assert.deepEqual(await host({ enabled: true }), { status: result, enabled: false, provider: "Offline templates" });
  }
  result = "ready";
  assert.deepEqual(await host(), { status: "ready", enabled: false, provider: "Offline templates" });
  assert.equal((await host({ enabled: true })).enabled, true);
  assert.match((await list()).provider, /ChatGPT via Codex/);
  assert.equal((await c.request("list")).provider, "Offline templates");
  const offline = await c.request("draft", { prompt: "Make a checklist with pen and paper", offline: true }, true);
  assert.equal(offline.library.chatGptSetup, true);
  assert.match(offline.why, /offline/);
  await assert.rejects(c.request("draft", { prompt: "Idea", via: "chatgpt", localHost: true }, false), /off/);
  await assert.rejects(c.request("draft", { prompt: "Idea" }, true), /host PC/);
  assert.equal(calls, 6);
  assert.deepEqual(snapshot(), original);
  assert.equal((await saved().request("list", {}, true)).provider, "Offline templates");
  assert.equal((await host({ enabled: false })).enabled, false);
  assert.equal(calls, 6);
  await assert.rejects(c.request("draft", { prompt: "Idea", via: "chatgpt" }, true), /off/);
  await host({ enabled: true });
  result = "signed-out";
  assert.equal((await host()).enabled, false);
  c.config.chatGptStatus = async () => { throw Error("private CLI detail"); };
  assert.deepEqual(await host({ enabled: true }), { status: "unavailable", enabled: false, provider: "Offline templates" });
  const pending = Promise.withResolvers<"ready">();
  c.config.chatGptStatus = () => pending.promise;
  const enable = host({ enabled: true });
  await host({ enabled: false });
  pending.resolve("ready");
  await assert.rejects(enable, /changed/);
  assert.equal((await list()).provider, "Offline templates");
  await host({ enabled: true });
  c.stop();
  assert.equal((await list()).provider, "Offline templates");
  assert.deepEqual(snapshot(), original);
});
test("model transport sends only the prompt and recipe contract, refuses executable responses", async (t) => {
  let modelReply: any = { ...picks[0], supported: true, title: "Feed the dog", items: ["Fill bowl"], time: "12:00" };
  delete modelReply.version;
  let calls = 0,
    payload = "",
    path = "",
    authorization = "";
  const s = createServer(async (req, res) => {
    calls++;
    path = req.url!;
    authorization = req.headers.authorization!;
    payload = "";
    for await (const c of req) payload += c;
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(modelReply) } }] }));
  });
  const base = await listen(s);
  t.after(() => s.close());
  const model = configuredModel({ MEADOW_AI_BASE: base + "/v1", MEADOW_AI_MODEL: "fake", MEADOW_AI_KEY: "local-fixture" })!;
  const c = house(t, { model });
  await c.request("install", { id: identity(picks[5]), recipe: picks[5], config: { title: "Secret household title" } });
  const fallback = await c.request("draft", { prompt: "Did someone feed the dog?", offline: true });
  assert.match(fallback.why, /offline/);
  assert.equal(calls, 0);
  const result = await c.request("draft", { prompt: "Did someone feed the dog?" });
  assert.equal(path, "/v1/chat/completions");
  assert.equal(authorization, "Bearer local-fixture");
  assert.doesNotMatch(payload, /Secret household title|local-fixture/);
  assert.equal(JSON.parse(payload).store, false);
  assert.equal(JSON.parse(payload).response_format.type, "json_schema");
  assert.equal(result.item.config.title, "Feed the dog");
  assert.ok(result.similar.includes(identity(picks[0])));
  assert.equal((await c.request("list")).items.filter((i: any) => i.installed && !i.builtin).length, 1);
  modelReply.js = "run";
  await assert.rejects(draft("daily check", model), /Unexpected/);
  delete modelReply.js;
  modelReply.feeds = ["unknown"];
  await assert.rejects(draft("daily check", model), /supported data/);
  await assert.rejects(draft("send me a message", model), /cannot/);
  assert.equal(calls, 3);
  assert.throws(() => remote("http://example.com"));
  assert.throws(() => remote("https://key@example.com"));
  assert.throws(() => configuredModel({ MEADOW_AI_MODEL: "x" }));
});
test("model edits merge into the edited preview locally, keeping the original intent private", async (t) => {
  const calls: any[] = [];
  let reply: any;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    calls.push(JSON.parse(body));
    res.end(JSON.stringify(reply));
  });
  const base = await listen(server);
  t.after(() => server.close());
  const model = configuredModel({ MEADOW_AI_BASE: base, MEADOW_AI_MODEL: "fixture", MEADOW_AI_FORMAT: "json" })!;
  const home = house(t, { model });
  const idea = "Every Friday at 8 pm help us pack for astronomy club and check the sky";
  const answer = (value: any) => ({ choices: [{ message: { content: JSON.stringify(value) } }] });
  reply = answer({
    supported: true, title: "Star night", tool: "check", topic: "sky", kind: "collection", when: "daily",
    time: "20:00", days: [5], scene: "meadow", items: ["Tripod"], steps: ["bag"], feeds: ["space"],
  });
  const { recipe, config } = await draft(idea, model);
  const item = { recipe, config };
  item.config.title = "Orion club";
  item.config.items!.push("Red torch");
  item.config.days = [3, 5];
  const edit = { supported: true, addItems: ["Star chart"], addFeeds: ["daylight"], time: "08:45", keepPeriod: true, days: [] };
  reply = answer(edit);
  const prompt = "Include sunset and a star chart and push it back to 8:45";
  const { item: result } = await home.request("draft", { prompt, revise: item });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].store, false);
  assert.equal(calls[1].response_format.type, "json_object");
  assert.match(calls[1].messages[0].content, /addItems/);
  assert.deepEqual(calls[1].messages.slice(1), [{ role: "user", content: prompt }]);
  assert.doesNotMatch(JSON.stringify(calls[1]), /astronomy club|Orion club|Red torch|Tripod|20:00/);
  assert.deepEqual(result.config, {
    title: "Orion club", items: ["Tripod", "Red torch", "Star chart"], days: [3, 5], time: "20:45",
  });
  assert.deepEqual(result.recipe, { ...item.recipe, feeds: ["daylight", "space"] });
  assert.deepEqual(item.config.items, ["Tripod", "Red torch"]);
  assert.deepEqual(home.live(Date.now()).cards, []);
  assert.deepEqual(home.data.queue, {});
  assert.match(await home.request("brief", { revise: true }), /addItems/);
  const manual = await home.request("import", { revise: item, bundle: edit });
  assert.deepEqual(manual.item, result);
  assert.equal(calls.length, 2);
  const { added, queue } = await home.request("install", result);
  assert.deepEqual(queue, []);
  const night = new Date(2026, 11, 16, 20, 45);
  assert.equal(home.live(+night).cards[0].active, true);
  assert.equal(home.live(+night - 60_000).cards[0].active, false);
  assert.equal(home.live(+night + 86_400_000).cards[0].active, false);
  const exported = await home.request("export", { id: added });
  assert.doesNotMatch(JSON.stringify(exported), /Orion|torch|chart|20:45|days|Tripod|prompt/);
  assert.deepEqual((await home.request("import", { bundle: exported })).item.config, {
    title: "Night sky", time: "07:00", items: ["Bag"],
  });
});
test("refusals, partial responses and invalid or unsupported edits cannot replace a preview", async (t) => {
  let response = "", calls = 0;
  const s = createServer((_, res) => { calls++; res.end(response); });
  const model = configuredModel({ MEADOW_AI_MODEL: "fixture", MEADOW_AI_BASE: await listen(s) })!;
  t.after(() => s.close());
  const home = house(t);
  const entry = await draft("Travel checklist at 8 am: Badge, Map");
  const revise = { recipe: entry.recipe, config: entry.config };
  const prompt = "Add a pencil";
  const orig = structuredClone(revise);
  const edit = { supported: true, addItems: ["Pencil"], time: "", keepPeriod: false, days: [], addFeeds: [] };
  const content = JSON.stringify(edit);
  for (const bad of [
    "broken", "{}", JSON.stringify({ choices: [{ message: { refusal: "No", content } }] }),
    JSON.stringify({ choices: [{ message: { content }, finish_reason: "length" }] }),
    JSON.stringify({ choices: [{ message: { content, tool_calls: [{}] } }] }),
    JSON.stringify({ choices: [{ message: { content: "not JSON" } }] }),
    ...[{ supported: false }, { addItems: ["Map"] }, { addItems: ["<script>"] }, { addItems: ["https://private.example"] },
      { addItems: ["Turn the lights on"] }, { addFeeds: ["calendar"] }, { time: "32:01" }, { days: [8] },
      { title: "Replace title" }, { js: "run" }, { keepPeriod: true }, { addItems: [] }, { days: undefined }]
      .map(extra => JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ...edit, ...extra }) } }] })),
  ]) {
    response = bad;
    await assert.rejects(draft(prompt, model, revise));
    assert.deepEqual(revise, orig);
  }
  const count = calls;
  await assert.rejects(draft("Turn the lights on", model, revise), /cannot operate/);
  await assert.rejects(draft("Add password: private", model, revise), /private/);
  await assert.rejects(draft(prompt, model, { ...revise, config: { title: "", time: "25:99" } }));
  await assert.rejects(home.request("draft", { prompt, revise }), /AI is off/);
  const pc = house(t, { model: { chatgpt: true } });
  await assert.rejects(pc.request("draft", { prompt, via: "chatgpt", revise }, false), /host PC/);
  await assert.rejects(pc.request("draft", { prompt, revise }, true), /host PC/);
  assert.equal(count, calls);
  assert.deepEqual(home.live(Date.now()).cards, []);
});
test("catalog lifecycle is durable and preserves private progress across updates", async (t) => {
  let c = house(t);
  const list = await c.request("list");
  assert.equal(list.autoShare, false);
  assert.ok(list.items.filter((x: any) => x.builtin).length >= 8);
  await c.request("enable", { id: "meals", enabled: false });
  assert.ok(c.hidden("meals"));
  await c.request("enable", { id: "meals", enabled: true });
  await assert.rejects(c.request("remove", { id: "meals" }));
  const r = recipe("counter", "count", [], "card");
  const item = { id: identity(r), recipe: r, config: { title: "Only here" } };
  const id = item.id;
  await c.request("install", item);
  await assert.rejects(c.request("install", item), /Already/);
  const first = c.live(Date.now()).cards[0];
  assert.equal(c.interact({ ...first, op: "plus" }).count, 1);
  assert.throws(() => c.interact({ ...first, op: "plus" }));
  c = new Library(c.db, registry, () => {}, {});
  assert.equal(c.live(Date.now()).cards[0].count, 1);
  assert.equal((await c.request("list")).queue.length, 0);
  await c.request("configure", { id, config: { title: "Revised" } });
  await c.request("rollback", { id });
  assert.equal(c.live(Date.now()).cards[0].title, "Only here");
  await c.request("enable", { id, enabled: false });
  assert.throws(() => c.interact({ ...first, op: "plus" }), /enabled/);
  assert.equal(c.live(Date.now()).cards.length, 0);
  const packet = await c.request("export", { id });
  assert.doesNotMatch(JSON.stringify(packet), /Only here|Revised/);
  assert.equal((await c.request("import", { bundle: packet })).item.config.title, "Daily count");
  await c.request("remove", { id });
  assert.equal(c.live(Date.now()).cards.length, 0);
});
test("local contribution queue stays local, opt-in is forward only, withdrawal is explicit", async (t) => {
  const c = house(t);
  const a = await c.request("draft", { prompt: "Remind me to call Lucy at 4 pm" });
  await c.request("install", a.item);
  assert.equal((await c.request("autoShare", { enabled: true })).queue.length, 0);
  const b = await c.request("draft", { prompt: "Packing list: Lucy, books" });
  // A built-in template has no new contribution.
  const catalog = await c.request("install", b.item);
  assert.equal(catalog.queue.length, 0);
  const id = a.item.id;
  const { queue } = await c.request("submit", { id });
  assert.equal(queue.length, 1);
  assert.doesNotMatch(JSON.stringify(await c.request("review", queue[0])), /Lucy|16:00|books/);
  assert.equal((await c.request("submit", { id })).queue.length, 1);
  assert.equal((await c.request("withdraw", queue[0])).queue.length, 0);
  const d = await c.request("draft", { prompt: "Weekend checklist: peaches, pears" });
  assert.equal((await c.request("install", d.item)).queue[0].status, "pending");
});
test("assistant drafts are checked and only generic task codes cross households", async (t) => {
  const c = house(t);
  const raw = JSON.parse(readFileSync(new URL("../src/core/garden.json", import.meta.url), "utf8"));
  const { item } = await c.request("import", { bundle: raw });
  assert.equal(item.config.title, "Evening garden walk");
  assert.equal(item.config.items.length, 4);
  await c.request("install", item);
  const brief = await c.request("brief");
  assert.match(brief, /Schema/);
  assert.doesNotMatch(brief, /tomatoes|herb pots|18:30/);
  const bundle = await c.request("export", item);
  assert.doesNotMatch(JSON.stringify(bundle), /tomatoes|herb pots|18:30/);
  assert.deepEqual((await c.request("import", { bundle })).item.config.items, [
    "Check the soil",
    "Water if needed",
    "Pick ripe produce",
    "Put the tools away",
  ]);
  for (const extra of [
    { steps: ["herb pots"] },
    { steps: ["weeds", "weeds"] },
    { steps: [["soil"]] },
    { js: "alert()" },
    { title: "<tag>" },
    { items: ["https://example.org"] },
    { supported: false },
  ]) {
    await assert.rejects(c.request("import", { bundle: { ...raw, ...extra } }));
  }
});
test("a screen with stale settings cannot overwrite or remove another adult’s changes", async (t) => {
  const c = house(t);
  const recipe = picks[0],
    id = identity(recipe);
  const first = await c.request("install", { id, recipe });
  assert.equal(first.added, id);
  const expected = first.items.find((x: any) => x.id === id).edit;
  const action = { id, expected, config: { title: "Edited" } };
  await c.request("configure", action);
  for (const op of ["enable", "remove", "rollback", "configure"]) await assert.rejects(c.request(op, action), /Another screen/);
  assert.equal(c.live(Date.now()).cards[0].title, "Edited");
});
test("copies have independent progress and stale taps never reach a replacement", async (t) => {
  const c = house(t);
  const recipe = picks[0],
    id = identity(recipe);
  const add = (title: string) => c.request("install", { id, recipe, config: { title } });
  await add("Dog");
  await add("Cat");
  const [dog, cat] = c.live(Date.now()).cards;
  assert.notEqual(dog.id, cat.id);
  c.interact({ ...cat, op: "toggle", index: 0 });
  assert.deepEqual(
    c.live(Date.now()).cards.map((c) => c.tasks[0].done),
    [false, true]
  );
  assert.deepEqual(await c.request("export", cat), await c.request("export", dog));
  await assert.rejects(add("Cat"), /Already added/);
  await c.request("configure", { id: cat.id, config: { title: "Kitten" } });
  await c.request("rollback", cat);
  await c.request("remove", dog);
  await add("Puppy");
  assert.throws(() => c.interact({ ...dog, op: "toggle", index: 0 }), /changed/);
  assert.deepEqual(
    c.live(Date.now()).cards.map((c) => c.title),
    ["Cat", "Puppy"]
  );
});
test("automatic retries never send manual drafts or revive cancelled consent", async (t) => {
  let requests = 0;
  const s = createServer((req, res) => {
    requests++;
    res.writeHead(503);
    res.end();
  });
  const base = await listen(s);
  t.after(() => s.close());
  const config = { catalog: remote(base, key) };
  const c = house(t, config);
  const a = (await c.request("draft", { prompt: "Routine: Monday, Tuesday" })).item;
  await c.request("install", a);
  await c.request("submit", a);
  await c.request("autoShare", { enabled: true });
  await c.request("install", { ...a, config: { ...a.config, title: "A different setup" } });
  const b = (await c.request("draft", { prompt: "Count how many cups" })).item;
  await c.request("install", b);
  assert.equal(requests, 1);
  await c.request("autoShare", { enabled: false });
  await c.request("autoShare", { enabled: true });
  c.start();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(requests, 1);
  assert.equal((await c.request("list")).queue.length, 2);
});
test("real review service separates submission, approval, import, upgrades and rollback", async (t) => {
  const hub = new Community(":memory:");
  const server = communityServer(hub, key);
  const base = await listen(server);
  t.after(() => {
    server.close();
    hub.close();
  });
  const a = house(t, { catalog: remote(base, key) }),
    b = house(t, { catalog: remote(base, key) });
  const r = {
    ...recipe("garden", "check", ["daylight", "indoor"], "collection", "daily"),
    steps: ["pots" as const, "soil" as const],
  };
  const id = identity(r),
    item = { recipe: r, id, config: { title: "Amy’s gazebo", items: ["Plant carrots"], time: "06:41" } };
  const packet = pack(r);
  const sent = async (token: string, body: any) =>
    fetch(base + "/v1/submissions", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  assert.equal((await sent("incorrect", packet)).status, 401);
  assert.equal((await sent(key, { ...packet, private: "leak" })).status, 400);
  await a.request("autoShare", { enabled: true });
  const result = await a.request("install", item);
  assert.equal(result.queue[0].status, "sent");
  assert.doesNotMatch(JSON.stringify(hub.pending()), /Amy|carrots|06:41/);
  assert.equal(hub.page(0).items.length, 0);
  await sent(key, packet);
  assert.equal(hub.pending().length, 1);
  assert.equal(
    (await b.request("refresh")).items.some((x: any) => x.id === id),
    false
  );
  hub.review(ticket(packet), "approved");
  assert.equal((await a.request("refresh")).queue[0].status, "approved");
  const found = (await b.request("refresh")).items.find((x: any) => x.id === id);
  assert.deepEqual(found.config, defaults(r));
  await b.request("install", found);
  const before = b.live(Date.now()).cards[0];
  b.interact({ ...before, op: "toggle", index: 0 });
  const copy = { ...found, config: { ...found.config, title: "Custom round", items: ["My plants"] } };
  const local = (await b.request("install", copy)).added;
  const v2 = pack({ ...r, version: 2, revisedSteps: ["weeds", "pots", "tools"] });
  hub.revise(ticket(packet), ["weeds", "pots", "tools"]);
  assert.throws(() => hub.revise(ticket(packet), ["pick"]), /already uses/);
  assert.throws(() => hub.revise(ticket(v2), ["pick"]), /approved/);
  hub.review(ticket(v2), "approved");
  assert.equal((await b.request("refresh")).items.find((x: any) => x.id === id).update, true);
  await assert.rejects(b.request("update", { id, version: 3 }), /changed/);
  assert.equal((await b.request("update", { id, version: 2 })).items.find((x: any) => x.id === id).version, 2);
  assert.deepEqual(
    b.live(Date.now()).cards[0].tasks.map((t) => t.text),
    ["Pull weeds", "Check the pots", "Put the tools away"]
  );
  assert.deepEqual(
    b.live(Date.now()).cards[0].tasks.map((t) => t.done),
    [false, true, false]
  );
  await b.request("update", { id: local });
  assert.deepEqual(
    b.live(Date.now()).cards[1].tasks.map((t) => t.text),
    ["My plants"]
  );
  assert.equal((await b.request("rollback", { id })).items.find((x: any) => x.id === id).version, 1);
  assert.deepEqual(
    b.live(Date.now()).cards[0].tasks.map((t) => t.done),
    [true, false]
  );
  hub.review(ticket(v2), "rejected");
  assert.equal(hub.page(0).items.length, 1);
});
test("sharing failure leaves the applet usable, changing servers requires fresh consent", async (t) => {
  const s = createServer((_, res) => {
    res.writeHead(503);
    res.end();
  });
  const base = await listen(s);
  t.after(() => s.close());
  const c = house(t, { catalog: remote(base, key) });
  await c.request("autoShare", { enabled: true });
  const d = await c.request("draft", { prompt: "Weekend checklist: peaches, pears" });
  const result = await c.request("install", d.item);
  assert.equal(result.queue[0].status, "pending");
  assert.equal(c.live(Date.now()).cards.length, 1);
  const other = new Library(c.db, registry, () => {}, { catalog: remote(base + "/new", key) });
  assert.equal((await other.request("list")).autoShare, false);
});
