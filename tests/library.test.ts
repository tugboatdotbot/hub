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
import { draft, remote, configuredModel, reviseEntry, starterEntry } from "../src/core/studio.ts";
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
test("a description never selects a template, even for a previously recognized phrase", async t => {
  const home = house(t);
  for (const prompt of [
    "Make a shopping list for milk and eggs", "Make a shopping list for eggs", "Put milk and eggs on a shopping list",
    "Make a swim checklist with goggles and a towel for Tuesdays and Thursdays at 4:15 pm and show the weather and sunset",
    "Show train times", "Make me a gardening applet",
    "Make a packing checklist with keys and wallet", "Count rainy days", "Did we feed the dog?",
    "Remind me to water my plants at 6 pm", "Swim on Tuesdays at 4 pm: goggles, towel",
  ]) {
    await assert.rejects(draft(prompt), { code: "ai-unavailable" });
    await assert.rejects(home.request("draft", { prompt }), { code: "ai-unavailable" });
    await assert.rejects(home.request("draft", { prompt, offline: true }), /choose a template/i);
  }
  await assert.rejects(draft("Make a widget to control the lights"), /cannot operate/);
  await assert.rejects(draft("Make a checklist: https://private.example"), /private/);
  assert.deepEqual(home.live(Date.now()).cards, []);
});

test("the weekly schedule on a manually edited template stays private", async t => {
  const home = house(t);
  const { item } = await home.request("starter", { id: "reminder" });
  item.config = { title: "Tuesday bins", items: ["Bins"], time: "19:00", days: [2] };
  await home.request("install", item);
  assert.deepEqual(home.data.installs[item.id].config, item.config);
  assert.doesNotMatch(JSON.stringify(pack(item.recipe)), /Tuesday|days|19:00/);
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
  const prior=home.tabletAppletSignal;
  assert.equal(prior.aborted,false);
  await home.request("chatGptSetup",{enabled:false},true);
  assert.equal(prior.aborted,true);
  assert.equal((await open()).status,"off");
  assert.equal(checks,3);
  assert.equal((await make().request("chatGptSetup",{open:true},true)).enabled,true);
  assert.equal((await home.request("chatGptSetup",{enabled:true},true)).enabled,true);
  assert.equal(prior.aborted,true);
  assert.equal(home.tabletAppletSignal.aborted,false);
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
  await assert.rejects(c.request("draft", { prompt: "Make a checklist with pen and paper", offline: true }, true), /template/);
  const local = await c.request("starter", { id: "checklist" }, true);
  assert.equal(local.library.chatGptSetup, true);
  assert.match(local.why, /Local template/);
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
  await assert.rejects(c.request("draft", { prompt: "Did someone feed the dog?", offline: true }), /template/);
  await assert.rejects(c.request("draft", { prompt: "Show train times", via: "offline" }), /template/);
  await c.request("starter", { id: "checklist" });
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
  assert.throws(() => configuredModel({ MEADOW_AI_MODEL: "x", MEADOW_AI_KEY: " " }));
  assert.throws(() => configuredModel({ MEADOW_AI_BASE: base }), /model name/);
  assert.equal(configuredModel({}), undefined);
});
test("an AI refusal, bad credentials, missing model and service limits give different recovery steps", async t => {
  let status = 200;
  const s = createServer((_, res) => {
    res.writeHead(status);
    res.end(status === 200 ? JSON.stringify({ choices: [{ message: { content: '{"supported":false}' } }] }) : "private service detail");
  });
  const model = configuredModel({ MEADOW_AI_MODEL: "fixture", MEADOW_AI_BASE: await listen(s) })!;
  t.after(() => s.close());
  const make = () => draft("Show live train arrivals", model);
  await assert.rejects(make(), { code: "unsupported-idea", message: /checklist/ });
  for (const [response, help] of [[401, /denied access/], [403, /denied access/], [404, /model or address/],
    [429, /usage limit/], [503, /local AI/]] as const) {
    status = response;
    await assert.rejects(make(), (error: any) => {
      assert.equal(error.code, "ai-unavailable");
      assert.match(error.message, help);
      assert.doesNotMatch(error.message, /private service detail/);
      return true;
    });
  }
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
test("named edits resolve locally and atomically, including manual imports", async t => {
  const home = house(t);
  const entry = starterEntry("reminder");
  entry.config = {
    title: "Edited kit", time: "16:15", days: [2, 4],
    items: ["Green towel", "Pack goggles", "Water bottle", "Red towel", "Hat (small)"],
  };
  const original = structuredClone(entry);
  const edit = {
    supported: true, addItems: ["Snack"], addFeeds: [], time: "04:30", keepPeriod: true, days: [6, 1],
    removeItems: ["BOTTLE"], renameItems: [{ from: "goggles", to: "Blue goggles" }],
  };
  const revised = reviseEntry(entry, edit);
  assert.deepEqual(revised.config, {
    title: "Edited kit", items: ["Green towel", "Blue goggles", "Red towel", "Hat (small)", "Snack"],
    days: [1, 6], time: "16:30",
  });
  assert.deepEqual(revised.recipe, entry.recipe);
  const { item } = await home.request("import", { revise: entry, bundle: edit });
  assert.deepEqual({ recipe: item.recipe, config: item.config }, revised);
  const change = (patch: object) => reviseEntry(entry, { ...edit, ...patch });
  for (const [target, expected] of [
    ["towel", /more than one/i], ["goggle", /no item/i], [".*", /no item/i], ["Pack goggles", /only once/i],
  ] as const) assert.throws(() => change({ removeItems: [target] }), expected);
  assert.throws(() => change({ addItems: [" green  towel "] }), /same name/);
  assert.throws(() => change({ removeItems: entry.config.items, renameItems: [], addItems: [] }), /one to ten/);
  assert.throws(() => reviseEntry(starterEntry("counter"), edit), /Only checklists/);
  for (const patch of [
    { removeItems: [null] }, { removeItems: undefined }, { renameItems: null }, { renameItems: [{}] },
    { renameItems: [{ from: "Green towel", to: "Cap", execute: true }] },
    ...["", "x".repeat(65), "<script>", "Turn the lights off", "https://example.com", "RED towel"]
      .map(to => ({ renameItems: [{ from: "green towel", to }] })),
  ]) assert.throws(() => change(patch));
  assert.deepEqual(entry, original);
  assert.deepEqual(change({
    removeItems: ["Hat (small)"], addItems: ["Bottle"],
    renameItems: [{ from: "Green towel", to: "Red towel" }, { from: "Red towel", to: "Green towel" }],
  }).config.items, ["Red towel", "Pack goggles", "Water bottle", "Green towel", "Bottle"]);
  const exact = { ...entry, config: { ...entry.config, items: ["Bottle", "Water bottle", "Green towel"] } };
  assert.deepEqual(reviseEntry(exact, { ...edit, renameItems: [] }).config.items, ["Water bottle", "Green towel", "Snack"]);
  assert.deepEqual(home.data.queue, {});
});
test("refusals, partial responses and invalid or unsupported edits cannot replace a preview", async (t) => {
  let response = "", calls = 0;
  const s = createServer((_, res) => { calls++; res.end(response); });
  const model = configuredModel({ MEADOW_AI_MODEL: "fixture", MEADOW_AI_BASE: await listen(s) })!;
  t.after(() => s.close());
  const home = house(t);
  const revise = { recipe: recipe("routine", "check", [], "automation", "daily"),
    config: { title: "Travel checklist", items: ["Badge", "Map"], time: "08:00" } };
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
  const a = await c.request("starter", { id: "reminder" });
  a.item.config.items = ["Call Lucy"];
  await c.request("install", a.item);
  assert.equal((await c.request("autoShare", { enabled: true })).queue.length, 0);
  const b = await c.request("starter", { id: "plants" });
  b.item.config.items = ["Lucy", "books"];
  // A built-in template has no new contribution.
  const catalog = await c.request("install", b.item);
  assert.equal(catalog.queue.length, 0);
  const id = a.item.id;
  const { queue } = await c.request("submit", { id });
  assert.equal(queue.length, 1);
  assert.doesNotMatch(JSON.stringify(await c.request("review", queue[0])), /Lucy|16:00|books/);
  assert.equal((await c.request("submit", { id })).queue.length, 1);
  assert.equal((await c.request("withdraw", queue[0])).queue.length, 0);
  const d = await c.request("starter", { id: "checklist" });
  d.item.config.items = ["peaches", "pears"];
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
  const a = (await c.request("starter", { id: "checklist" })).item;
  await c.request("install", a);
  await c.request("submit", a);
  await c.request("autoShare", { enabled: true });
  await c.request("install", { ...a, config: { ...a.config, title: "A different setup" } });
  const b = (await c.request("starter", { id: "counter" })).item;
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
  const d = await c.request("starter", { id: "checklist" });
  d.item.config.items = ["peaches", "pears"];
  const result = await c.request("install", d.item);
  assert.equal(result.queue[0].status, "pending");
  assert.equal(c.live(Date.now()).cards.length, 1);
  const other = new Library(c.db, registry, () => {}, { catalog: remote(base + "/new", key) });
  assert.equal((await other.request("list")).autoShare, false);
});
