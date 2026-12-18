// A loopback model and sample readings drive a disposable brain, catalog and
// widget. Never let a developer's provider or sharing settings reach them.
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { runCheck } from "./harness.mjs";

const idea = "Every Tuesday and Thursday at 4:15 remind us to pack the green towel, goggles and bottle for swimming, and show weather and sunset.";
const ambiguous = "Remove the towel, add a snack and move it to 4:30.";
const followUp = "Change goggles to blue goggles, remove the bottle, add a snack and move it to Mondays and Fridays at 4:30.";
const recipe = {
  supported: true, title: "Swim practice", kind: "collection", topic: "leaving", tool: "check",
  when: "daily", time: "16:15", days: [2, 4], feeds: ["weather", "daylight"], scene: "meadow",
  items: ["Green towel", "Goggles", "Water bottle"], steps: ["bag", "bottle"],
};
const edit = { supported: true, addItems: ["Pack a snack"], time: "04:30", keepPeriod: true, days: [], addFeeds: [] };
const calls = [];
const provider = createServer(async (req, res) => {
  let raw = "";
  for await (const part of req) raw += part;
  const body = JSON.parse(raw);
  const contract = body.response_format?.json_schema;
  calls.push({ body, path: req.url, method: req.method });
  const answer = body.messages.at(-1).content === "Show live train arrivals" ? { supported: false }
    : contract?.name === "meadow_recipe" ? recipe
    : body.messages.at(-1).content === ambiguous ? { ...edit, removeItems: ["towel"], renameItems: [] }
    : { ...edit, days: [1, 5], removeItems: ["bottle"], renameItems: [{ from: "goggles", to: "Blue goggles" }] };
  // Model latency spans the existing 3-second guard between requests.
  if (calls.length <= 2) await delay(3050);
  res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(answer) } }] }));
});
provider.listen(0, "127.0.0.1");
await once(provider, "listening");
for (const key of Object.keys(process.env)) {
  if (/^MEADOW_(AI_|CATALOG_|SUBMISSION_|FEEDS_)/i.test(key)) delete process.env[key];
}
process.env.MEADOW_AI_BASE = "http://127.0.0.1:" + provider.address().port + "/v1";
process.env.MEADOW_AI_MODEL = "synthetic";
const brain = { test: false, lan: false, weather: "dry", space: "calm", args: ["--photo", "--calendar-sample"] };
await runCheck({ id: "catalog-builder", brain }, async t => {
  const ctx = await t.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", e => t.errors.push(e.message));
  const button = name => page.getByRole("button", { name, exact: true });
  const label = name => page.getByLabel(name, { exact: true });
  const api = (action, params = {}) => page.evaluate(async ([method, p]) =>
    (await import("/shell/library-api.js")).request(method, p), [action, params]);
  const list = () => api("list");
  const sample = page.frameLocator("iframe");
  const tasks = label("List items, one per line");
  const change = label("What would you change?");
  const clock = label("Time");
  const form = label("Describe your idea");
  await page.goto(t.brain.url + "catalog#create");
  const before = await list();
  const miss = "  Show live train arrivals\nfor the station  ";
  await form.fill(miss);
  await button("Counter Count cups of tea").click();
  await label("Title").waitFor();
  t.check("a template ignores the idea and never calls a provider", !calls.length && await label("Title").inputValue() === "Cups of tea");
  await page.getByRole("link", { name: "Back to creator" }).click();
  await form.waitFor();
  await button("Use an AI chat").click();
  await page.getByRole("dialog").getByText("Import", { exact: true }).click();
  await label("Recipe JSON").fill(JSON.stringify({ ...recipe, script: "reject" }));
  await button("Review import").click();
  await page.getByRole("alert").waitFor();
  await page.getByRole("link", { name: "Back to your idea" }).click();
  t.check("failed import preserves the exact unmatched idea with no model call",
    await form.inputValue() === miss && !calls.length);
  await form.fill(idea);
  t.check("typing an idea makes no request", !calls.length);
  await button("Create with AI").click();
  await sample.getByText("Green towel").waitFor();
  t.check("a model draft combines chosen days, exact tasks, weather and sunset",
    await clock.inputValue() === "16:15" && await tasks.inputValue() === recipe.items.join("\n") &&
    await sample.getByText(/Tue Thu.*4:15 PM/).isVisible() && await sample.getByText(/Sunset at/).isVisible() &&
    await sample.getByText("Forecast").isVisible() && (await page.locator(".reason").innerText()).includes("synthetic"));
  await t.shot("preview", page);
  t.check("the draft explains when the reminder appears and where to find the widget",
    /Today → Widgets.*Tue, Thu at 4:15 PM.*painting.*hour/.test(await page.locator(".placement").textContent()));
  await label("Title").fill("Pool bag");
  await label("Title").press("Enter");
  t.check("finishing a title cannot trigger installation", !(await list()).items.some(x => x.installed && !x.builtin));
  await tasks.fill("Green towel\nBlue goggles\nWater bottle");
  const newTasks = "Green towel\nBlue goggles\nWater bottle\nPack a snack";
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByText("Revise in an AI chat", { exact: true }).click();
  await button("Copy edit instructions").waitFor();
  await page.waitForFunction(() => document.querySelector(".manual-revision textarea").value);
  const brief = await label("AI edit instructions").inputValue();
  t.check("manual chat instructions contain no setup or original idea",
    brief.includes("keepPeriod") && !/goggles|Pool bag|swimming|Swim practice|16:15/i.test(brief));
  await label("Paste the JSON change").fill(JSON.stringify({ ...edit, addFeeds: ["calendar"] }));
  await button("Preview imported change").click();
  await page.getByRole("alert").waitFor();
  t.check("unsupported edits preserve the preview", await clock.inputValue() === "16:15" && !!await label("Paste the JSON change").inputValue());
  await label("Paste the JSON change").fill(JSON.stringify(edit));
  await button("Preview imported change").click();
  await sample.getByText("Pack a snack").waitFor();
  t.check("the same change works by manual import with no further model use",
    calls.length === 1 && await tasks.inputValue() === newTasks && await clock.inputValue() === "16:30" &&
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button("Undo revision").click();
  t.check("undo keeps the manual edits", await clock.inputValue() === "16:15" &&
    (await tasks.inputValue()).includes("Blue goggles") && await label("Title").inputValue() === "Pool bag");
  await page.setViewportSize({ width: 1280, height: 900 });
  const manualTasks = "Green towel\nSwim goggles\nWater bottle\nSpare towel";
  const finalTasks = "Green towel\nBlue goggles\nSpare towel\nPack a snack";
  await tasks.fill(manualTasks);
  await change.fill(ambiguous);
  await button("Revise with AI").click();
  await page.getByRole("alert").filter({ hasText: "More than one item matches" }).waitFor();
  await button("Edit change").click();
  t.check("an ambiguous removal changes nothing and returns to the exact request without a retry",
    await tasks.inputValue() === manualTasks && await clock.inputValue() === "16:15" && await change.inputValue() === ambiguous &&
    await change.evaluate(f => f === document.activeElement) && !await button("Try again").count() && calls.length === 2);
  await button("Clear change").click();
  t.check("clearing the request keeps manual edits", !await change.inputValue() && await tasks.inputValue() === manualTasks);
  await change.fill(followUp);
  await button("Install").click();
  await page.getByRole("alert").waitFor();
  t.check("pending changes require review before install", calls.length === 2 && !(await list()).items.some(x => x.installed && !x.builtin));
  await button("Revise with AI").click();
  await sample.getByText("Pack a snack").waitFor();
  t.check("a corrected mixed change preserves manual edits, afternoon and readings",
    await tasks.inputValue() === finalTasks && await label("Title").inputValue() === "Pool bag" &&
    await clock.inputValue() === "16:30" && await sample.getByText(/Mon Fri.*4:30 PM/).isVisible() &&
    await sample.getByText(/Sunset at/).isVisible() && await sample.getByText("Forecast").isVisible());
  t.check("the change summary includes replacements, removals, additions and schedule",
    /Removed “Swim goggles”.*Removed “Water bottle”.*Added “Blue goggles”.*Added “Pack a snack”.*4:30 PM.*Mon, Fri/.test(await page.locator(".revision strong").innerText()));
  t.check("strict requests contain only the new words and public contract",
    calls.length === 3 && calls.every(({ body, path, method }, i) =>
      path === "/v1/chat/completions" && method === "POST" && body.store === false && body.model === "synthetic" &&
      body.messages.length === 2 && body.messages[1].content === [idea, ambiguous, followUp][i] &&
      body.response_format.json_schema.strict && !body.response_format.json_schema.schema.additionalProperties) &&
    calls.slice(1).every(({ body }) => {
      const schema = body.response_format.json_schema.schema;
      return schema.required.includes("removeItems") && schema.required.includes("renameItems") &&
        schema.properties.renameItems.items.required.join() === "from,to" && !schema.properties.renameItems.items.additionalProperties &&
        !/Spare towel|Swim goggles|Pool bag|swimming|Swim practice|16:15|Sunset at|Water bottle/i.test(JSON.stringify(body));
    }));
  await t.shot("revised", page);
  await label("Title").fill("Pool bag for practice");
  await page.getByRole("link", { name: "Edit request" }).click();
  await button("Counter Count cups of tea").click();
  await button("Keep draft").click();
  await page.getByRole("link", { name: /Resume draft · Pool bag for practice/ }).click();
  await sample.getByText("Pack a snack").waitFor();
  t.check("cancelling a template replacement restores the revised draft and its undo history",
    await label("Title").inputValue() === "Pool bag for practice" && await clock.inputValue() === "16:30" &&
    await tasks.inputValue() === finalTasks && await button("Undo revision").isVisible() && calls.length === 3);
  await button("Undo revision").click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  t.check("undo protects subsequent edits", await label("Title").inputValue() === "Pool bag for practice");
  await label("Title").fill("Pool bag");
  t.check("both previews stayed private", !(await list()).items.some(x => x.installed && !x.builtin));
  await button("Install").click();
  await page.waitForURL("**#installed");
  const after = await list();
  const installed = after.items.filter(x => x.installed && !x.builtin);
  const widget = installed[0];
  const added = page.locator(".open-added");
  t.check("installation confirms the reviewed title, revised schedule and exact Hub destination",
    await added.locator("h2").innerText() === "Pool bag" && (await added.innerText()).includes("Mon, Fri at 4:30 PM") &&
    (await added.innerText()).includes("Pin on this screen") &&
    await added.getByRole("link", {name:"Find in Widgets"}).getAttribute("href") === "/hub#widget=" + encodeURIComponent(widget.id));
  await t.shot("confirmation", page);
  t.check("explicit install creates one previously unlisted combination with sharing off",
    installed.length === 1 && !before.items.some(x => x.id === widget.id) && !after.autoShare && !after.queue.length &&
    widget.config.days.join() === "1,5" && widget.config.time === "16:30" && widget.config.items.join("\n") === finalTasks &&
    widget.requires.join() === "daylight,weather");
  const bundle = await api("export", { id: widget.id });
  t.check("no prompts, edits or private schedule in exports",
    !/goggles|Pool bag|swimming|snack|towel|16:30|days|prompt/i.test(JSON.stringify(bundle)));
  await page.getByRole("link", { name: "Open now", exact: true }).click();
  const installedView = page.locator(".lv-dialog[open]");
  await installedView.getByText("Pack a snack", { exact: true }).waitFor();
  t.check("Open now has a labeled sample forecast and sunset",
    await installedView.getByText(/Sample.*Sunset/).isVisible() && await installedView.getByText(/Sample.*°C/).isVisible());
  await t.shot("installed", page);
  await page.setViewportSize({ width: 1097, height: 900 });
  const open = async () => {
    await page.locator('#dock [data-open="today"]').click();
    await page.locator("#open-widgets").click();
    await page.locator("#widgets").getByText("Pool bag", { exact: true }).waitFor();
  };
  await page.goto(t.brain.url + "hub");
  await open();
  const snack = page.getByRole("checkbox", { name: "Pack a snack" });
  await snack.click();
  await page.locator('#widgets [aria-checked="true"]').waitFor();
  await page.reload();
  await open();
  t.check("the installed widget saves a checkmark and identifies both sources after reload",
    await snack.isChecked() && await page.locator("#widgets").getByText(/Weather/).isVisible() &&
    await page.locator("#widgets").getByText(/Daylight/).isVisible() && calls.length === 3);
  const widgets = page.locator("#widgets");
  t.check("the home computer labels sample readings", await widgets.getByText(/Sample.*Sunset/).isVisible() &&
    await widgets.getByText(/Sample.*°C/).isVisible());
  await t.shot("widget", page);
  const opened = ctx.waitForEvent("page", {timeout: 5000});
  await widgets.getByRole("link", { name: "Create with AI" }).click();
  const editor = await opened;
  await editor.waitForURL("**/catalog#create", {timeout: 5000});
  t.check("the full editor opens separately without changing the widget or starting a model request",
    await editor.evaluate(() => !window.opener) && await snack.isChecked() && calls.length === 3);
  await editor.close();
  // Incomplete custom settings must not look like a working connection
  // or silently switch this home to another provider.
  await page.goto("about:blank");
  delete process.env.MEADOW_AI_MODEL;
  process.env.MEADOW_AI_KEY = "fictional-config-key";
  await t.brain.restart();
  await page.goto(t.brain.url + "catalog#create");
  const setup = page.locator(".ai-panel");
  await setup.getByText("AI setup is incomplete").waitFor();
  const invalid = await list();
  t.check("bad settings explain the fix before typing without exposing keys or contacting a model",
    invalid.modelIssue && !invalid.chatGptSetup && !JSON.stringify(invalid).includes("fictional-config-key") &&
    /model name and key/.test(await setup.innerText()) && !await form.count() && calls.length === 3);
  await button("Checklist Make a checklist with keys and wallet").click();
  await tasks.waitFor();
  t.check("a setup problem leaves the templates usable", await tasks.inputValue() === "keys\nwallet" && calls.length === 3);
  delete process.env.MEADOW_AI_KEY;
  // An offline host can review a full chat reply and a second reply without
  // a connector, a shared transcript, or a change to the installed widget.
  delete process.env.MEADOW_AI_BASE;
  await page.goto("about:blank");
  await t.brain.restart();
  await page.goto(t.brain.url + "catalog#import");
  await label("Recipe JSON").fill(JSON.stringify(recipe));
  await button("Review import").click();
  await page.getByText("Revise in an AI chat", { exact: true }).click();
  await page.waitForFunction(() => document.querySelector(".manual-revision textarea").value);
  await label("Paste the JSON change").fill(JSON.stringify(edit));
  await button("Preview imported change").click();
  await sample.getByText("Pack a snack").waitFor();
  const offline = await list();
  t.check("AI off supports both manual chat imports with no automatic requests or installs",
    offline.provider === "Offline templates" && !await change.count() && calls.length === 3 &&
    await clock.inputValue() === "16:30" && offline.items.filter(x => x.installed && !x.builtin).length === 1);
  await page.setViewportSize({ width: 340, height: 740 });
  await label("Title").fill(widget.title);
  await button("Install").click();
  await page.waitForURL("**#installed");
  const second = (await list()).items.find(x => x.installed && x.title === widget.title && x.id !== widget.id);
  t.check("a same-name copy links to the newly installed edition, including on narrow screens",
    !!second && await added.getByRole("link", {name:"Find in Widgets"}).getAttribute("href") === "/hub#widget=" + encodeURIComponent(second.id) &&
    await added.locator("h2").evaluate(n => document.activeElement === n && document.documentElement.scrollWidth <= innerWidth));
  await t.shot("second", page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("about:blank");
  process.env.MEADOW_AI_BASE = "http://127.0.0.1:" + provider.address().port + "/v1";
  process.env.MEADOW_AI_MODEL = "synthetic";
  await t.brain.restart();
  await page.goto(t.brain.url + "catalog#create");
  await form.fill("Show live train arrivals");
  await button("Create with AI").click();
  await button("Edit idea").click();
  t.check("an unsupported idea invites editing without retrying or offering an unrelated draft",
    calls.length === 4 && await form.inputValue() === "Show live train arrivals" &&
    await form.evaluate(field => field === document.activeElement) && !await button("Try again").count() &&
    !await page.locator("iframe").count());
  t.check("no page exceptions", !t.errors.length, t.errors.join(" "));
});
