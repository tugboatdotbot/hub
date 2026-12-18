// Run with node tests/catalog-ui.e2e.mjs. Only the Catalog UI is under
// test. All library requests and the separate preview document are intercepted.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OS, runCheck } from "./harness.mjs";

const item = (id, title, description, kind, category, more = {}) => ({
  id, title, description, kind, category, author: "Meadow", version: 1,
  builtin: false, installed: false, enabled: true, update: false, rollback: false,
  shareable: true, editable: true, permissions: [], requires: [], config: { title }, recipe: { id }, ...more,
});
const fixture = () => ({
  autoShare: false, remote: false, provider: "Cloud · Sample model",
  items: [
    item("pet", "Pet care", "See who last fed the dog and when the next meal is due.", "applet", "Routines", { permissions: ["Save check-ins in this home"] }),
    item("air", "Open the windows", "Find a good time to let in fresh air based on the forecast.", "card", "Weather", { requires: ["weather"], permissions: ["Read the local forecast"] }),
    item("plant", "Water the plants", "A gentle reminder to give your houseplants a drink.", "automation", "Routines", { config: { title: "Water the plants", time: "18:00" } }),
    item("valley", "Golden meadow", "Warm afternoon light falls across the meadow.", "scene", "Art", { editable: false }),
    item("pack", "Packing list", "Check off the essentials as you pack for a trip.", "applet", "Travel", { config: { title: "Packing list", items: ["Books","Keys"] } }),
    item("night", "Good night", "Wind down with tomorrow’s first event and a quiet sky.", "slide", "Routines"),
    item("week", "Weekly planner", "Calendar, shopping and menus together for the week.", "collection", "Planning"),
    item("food", "Dinner plans", "Keep tonight’s meal in view.", "card", "Kitchen", { installed: true, update: true }),
    item("calendar", "Calendar", "Read the household’s shared schedule.", "applet", "Planning", { installed: true, builtin: true, shareable: false, editable: false, requires: ["calendar"] }),
    item("weather", "Weather", "Sample station", "feed", "Weather", { installed: true }),
  ],
  queue: [],
  feeds: [
    { id: "weather", name: "Weather", summary: "Hourly conditions for your town.", status: "fresh", asOf: Date.UTC(2026, 11, 14, 12) },
    { id: "calendar", name: "Calendar", summary: "Waiting for a shared calendar.", status: "missing", asOf: null },
    { id: "sky", name: "Sky", summary: "The last saved observation is still available.", status: "stale", asOf: Date.UTC(2026, 11, 13, 12) },
    { id: "sun", name: "Daylight", summary: "Times for a sample town.", status: "sample", asOf: null },
    { id: "rain", name: "Rain", summary: "Check your connection.", status: "error", asOf: null },
  ],
});
const sample = `<!doctype html><html data-layout="phone" lang="en">
<link rel="stylesheet" href="/shell/fonts.css"><link rel="stylesheet" href="/kit/tokens.css">
<style>*{box-sizing:border-box}body{margin:0;background:linear-gradient(#24442533,#24442544),url('/scene/meadow/preview.jpg') center/cover;
display:flex;flex-direction:column;align-items:start;justify-content:space-between;padding:5%;height:100vh;font:1.25rem var(--font-body)}
time{font:4rem var(--font-heading);color:white}article{border-radius:18px;background:var(--paper);width:100%;padding:22px;color:var(--ink)}
h1{font:2.3rem var(--font-heading);margin:0}</style><time>7:30</time><article><h1></h1><div></div></article>
<script>addEventListener("message", e => {
  if (e.data.type !== "meadow:preview" || e.origin !== location.origin) return;
  const { config, mode } = e.data;
  document.querySelector("h1").textContent = config.title;
  document.querySelector("div").textContent = mode === "missing" ? "Data unavailable" : config.time || config.items?.join(", ") || "Sample reading";
  document.body.dataset.mode = mode;
})</script></html>`;
const api = `export async function request(action, params={}) {
  const res = await fetch("/mock-library", {method:"POST", body:JSON.stringify({action,params})});
  const data = await res.json(); if(!res.ok) throw new Error(data.error); return data;
}`;

await runCheck({ id: "catalog-ui", shots: "previews/v0.2/catalog", brain: { lan: false } }, async (t) => {
  const { check } = t;
  const state = fixture(), calls = [], errors = [];
  let fail, holdDraft, paired = true, login = "missing";
  const ctx = await t.newContext({ viewport: { width: 1366, height: 900 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(4500);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (e) => { if (e.type() === "error" && !e.text().includes("Failed to load resource")) errors.push(e.text()); });
  await ctx.route("**/catalog", r => r.fulfill({ contentType: "text/html", body: readFileSync(join(OS, "shell", "catalog.html"), "utf8").replace('window.MEADOW_TOKEN = "__MEADOW_TOKEN__";', "window.MEADOW_PHONE=" + paired + ";") }));
  await ctx.route("**/shell/library-api.js", r => r.fulfill({ contentType: "text/javascript", body: api }));
  await ctx.route("**/catalog-preview", r => r.fulfill({ contentType: "text/html", body: sample }));
  const recipe = item("garden", "Plant care", "A daily prompt to check your plants.", "automation", "Routines",
    { config: { title: "Plant care", time: "18:00", items: ["Fern", "Basil"] }, permissions: ["Show a timed reminder"] });
  const bundle = { kind: "automation", version: 1, recipe: { type: "reminder" } };
  await ctx.route("**/mock-library", async (r) => {
    const { action, params } = JSON.parse(r.request().postData());
    calls.push({ action, params });
    if (action === "draft" && holdDraft) await holdDraft;
    if (fail === action) { fail = null; return r.fulfill({ status: 400, json: { error: "Try again in a moment." } }); }
    const chosen = state.items.find((i) => i.id === params.id);
    switch (action) {
      case "list": break;
      case "chatGptSetup": {
        const enabled = login === "ready" && (params.enabled ?? (params.open || state.provider.includes("ChatGPT")));
        state.provider = enabled ? "Cloud · ChatGPT via Codex on this PC" : "Offline templates";
        return r.fulfill({ json: { enabled, provider: state.provider, status: params.enabled === false ? "off" : login } });
      }
      case "starter": case "draft": case "import":
        return r.fulfill({ json: { item: recipe, similar: ["plant"], checks: ["Uses local time", "No external access"], why: "A timed card fits your daily routine." } });
      case "install": {
        const i = chosen ?? structuredClone(recipe);
        if (!chosen) state.items.unshift(i);
        i.config = params.config; i.title = i.config.title; i.installed = true; break;
      }
      case "configure": chosen.title = params.config.title; chosen.config = params.config; break;
      case "enable": chosen.enabled = params.enabled; break;
      case "remove": chosen.installed = false; break;
      case "update": chosen.update = false; chosen.rollback = true; chosen.version++; break;
      case "rollback": chosen.rollback = false; chosen.version--; break;
      case "autoShare": state.autoShare = params.enabled; break;
      case "submit": state.queue.push({ id: "sub", title: "Daily reminder", summary: "A reusable timed card.", kind: "automation", status: "pending", version: 1 }); break;
      case "review": case "export": return r.fulfill({ json: bundle });
      case "withdraw": state.queue = state.queue.filter((e) => e.id !== params.id); break;
      case "send": state.queue.find((e) => e.id === params.id).status = "sent"; break;
      case "refresh": break;
      default: errors.push("Unexpected request " + action);
    }
    return r.fulfill({ json: state });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const link = (name) => page.getByRole("link", { name, exact: true });
  const heading = (name) => page.getByRole("heading", { name, exact: true }).first().waitFor();
  const click = async (name) => { await button(name).click(); await idle(); };
  const idle = () => page.waitForFunction(() => !document.querySelector("main").hasAttribute("aria-busy"));
  const confirm = async (name) => { await page.locator("dialog").getByRole("button", { name, exact: true }).click(); await idle(); };
  const open = async (name) => {
    await page.locator(".item").filter({ hasText: name }).first().click();
    await page.getByRole("heading", { name, level: 1, exact: true }).waitFor();
  };
  const fit = async (note) => {
    // Rotation changes the preview scale through ResizeObserver after layout.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const issues = await page.evaluate(() => {
      const width = innerWidth;
      const bad = [...document.querySelectorAll("a:not(.skip),button,input,select,textarea,iframe")].filter((el) => {
        const b = el.getBoundingClientRect();
        return b.width && (b.left < -1 || b.right > width + 1 || b.height < 43);
      }).map((el) => el.textContent || el.tagName);
      if (document.documentElement.scrollWidth > width) bad.push("page scroll");
      return bad;
    });
    check(note + " fits with reachable controls", !issues.length, issues.join(", "));
  };
  await page.goto(t.brain.url + "catalog");
  await heading("Applet catalog");
  await page.evaluate(() => document.fonts.ready);
  for (const [name, width, height] of [["desktop",1366,900], ["landscape",1097,686], ["portrait",686,1097], ["phone",390,844], ["compact",320,650], ["short",1097,518]]) {
    await page.setViewportSize({ width, height });
    await fit(name);
    if (!["compact", "short"].includes(name)) await t.shot(name, page);
  }
  check("no feed controls among applets", !(await page.locator('.item[href="#item/weather"]').count()));
  await page.setViewportSize({ width: 1097, height: 686 });
  await link("Installed").press("Enter");
  await heading("Installed");
  await page.keyboard.press("Tab");
  check("keyboard reaches the search box after navigation", await page.getByRole("searchbox").evaluate((n) => document.activeElement === n));
  await t.shot("installed", page);
  await link("Browse").press("Enter");
  await heading("Applet catalog");
  const search = page.getByRole("searchbox");
  await search.fill("dog");
  check("search uses the description", await page.locator(".item").count() === 1);
  await page.getByLabel("All types").selectOption("card");
  await heading("No matches");
  await click("Clear filters");
  await page.getByLabel("All categories").selectOption("Travel");
  check("clear resets other filters", await page.locator(".item").count() === 1);
  await click("Clear filters");
  await link("Create an applet").tap();
  await heading("Create with AI");
  const prompt = page.getByLabel("Describe your idea");
  await prompt.fill("Remind me to water my plants at 6 pm");
  check("cloud disclosure by the prompt, no request while typing", /cloud AI/.test(await page.locator("#prompt-note").innerText()) &&
    calls.length === 1 && (await prompt.inputValue()).endsWith("6 pm"));
  await t.shot("create", page);
  fail = "draft";
  await click("Create with AI");
  await page.getByText("No new draft was created").waitFor();
  check("a failed request keeps the prompt without falling back to a template", await page.getByRole("alert").isVisible() &&
    Boolean(await prompt.inputValue()) && calls.at(-1).params.via === "ai" && !calls.some(c => c.action === "starter"));
  await click("Try again");
  await heading("Plant care");
  const frame = page.frameLocator("iframe");
  await frame.getByText("Plant care").waitFor();
  check("draft checks and alternatives appear before installation", (await link("Water the plants").isVisible()) && !calls.some((c) => c.action === "install"));
  await fit("draft");
  await t.shot("draft", page);
  await page.setViewportSize({ width: 1097, height: 518 });
  await fit("short landscape draft");
  await button("Missing data").scrollIntoViewIfNeeded();
  await button("Missing data").press("Enter");
  await frame.getByText("Data unavailable").waitFor();
  check("keyboard changes preview data in short landscape", await button("Missing data").getAttribute("aria-pressed") === "true");
  await click("Sample");
  await page.setViewportSize({ width: 1097, height: 686 });
  await page.getByLabel("Title", { exact: true }).fill("Our plants");
  await page.getByLabel("Time", { exact: true }).fill("17:45");
  await page.getByLabel("List items, one per line").fill("Rose\nMint");
  await frame.getByText("Our plants").waitFor();
  await frame.getByText("17:45").waitFor();
  await link("Water the plants").click();
  await heading("Water the plants");
  await page.goBack();
  await heading("Plant care");
  check("checking an alternative keeps the draft edits", await page.getByLabel("Title", { exact: true }).inputValue() === "Our plants");
  await click("Landscape");
  await click("Missing data");
  await frame.getByText("Data unavailable").waitFor();
  check("preview supports landscape and unavailable data", await page.locator("iframe").evaluate((f) => f.width > f.height));
  await t.shot("landscape-preview", page);
  await page.setViewportSize({ width: 390, height: 844 });
  await fit("phone draft");
  await t.shot("phone-preview", page);
  await click("Sample");
  await button("Install").tap();
  await idle();
  await heading("Installed");
  check("installation includes the reviewed edits", calls.at(-1).params.config.items.join() === "Rose,Mint" && calls.at(-1).params.config.time === "17:45");
  await open("Our plants");
  await page.getByLabel("Title", { exact: true }).fill("Fern care");
  check("management actions cannot discard pending edits", await button("Remove").isDisabled() && await button("Disable").isDisabled());
  await click("Save changes");
  await heading("Fern care");
  await click("Disable");
  await click("Enable");
  check("item can be edited, disabled and re-enabled", calls.slice(-3).map((c) => c.action).join() === "configure,enable,enable");
  await click("Export recipe");
  const download = page.waitForEvent("download");
  await link("Download JSON").click();
  const json = JSON.parse(readFileSync(await (await download).path(), "utf8"));
  check("download is the exact reusable bundle", JSON.stringify(json) === JSON.stringify(bundle));
  await page.keyboard.press("Escape");
  check("Escape returns focus to Export recipe", await button("Export recipe").evaluate((b) => b === document.activeElement));
  await click("Submit for review");
  await confirm("Submit for review");
  await heading("Sharing");
  await page.locator(".submission").click();
  await page.locator(".bundle").waitFor();
  check("local review displays the exact submission without send", !(await button("Send for review").count()) &&
    JSON.stringify(JSON.parse(await page.locator(".bundle").textContent())) === JSON.stringify(bundle));
  await confirm("Withdraw");
  check("withdrawal clears the queue", state.queue.length === 0);
  await click("Turn on");
  await confirm("Cancel");
  check("automatic contributions need consent", !state.autoShare);
  await click("Turn on");
  await confirm("Turn on local review");
  check("local opt-in works", state.autoShare && !calls.some((c) => c.action === "send"));
  await click("Turn off");
  await link("Installed").click();
  await open("Calendar");
  check("built-in items are permanent and have no export option", !(await button("Remove").count()) && !(await button("Export recipe").count()) && await button("Disable").isVisible());
  await click("Disable");
  await click("Enable");
  check("a built-in item can be turned off and on again", calls.slice(-2).every((c) => c.action === "enable" && c.params.id === "calendar"));
  await link("Installed").click();
  await open("Dinner plans");
  await click("Update");
  await confirm("Update");
  await click("Roll back");
  await confirm("Roll back");
  check("update and rollback", calls.slice(-2).map((c) => c.action).join() === "update,rollback");
  await link("Installed").click();
  await open("Fern care");
  await click("Remove");
  await confirm("Remove");
  await heading("Installed");
  check("removed item leaves Installed", !(await page.locator(".item").filter({ hasText: "Fern care" }).count()));
  await link("Sources").click();
  await heading("Sources");
  check("source health covers all statuses", await page.locator(".source").count() === 5);
  await t.shot("sources", page);
  await link("Browse").click();
  await link("Import").click();
  await page.locator("textarea").fill("bad json");
  await click("Review import");
  check("invalid imports stay local", !calls.some((c) => c.action === "import"));
  await page.locator("input[type=file]").setInputFiles({ name: "sample.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(bundle)) });
  await page.waitForFunction(() => document.querySelector("textarea").value.includes("reminder"));
  await click("Review import");
  await heading("Plant care");
  check("file import goes to review", calls.at(-1).action === "import");
  state.remote = true;
  state.provider = "Offline templates";
  state.queue = [{ id: "s1", title: "Plant reminder", kind: "automation", version: 1, summary: "Check the plants.", status: "pending" }];
  await page.goto(t.brain.url + "catalog#sharing");
  await page.reload(); // model a new session on a home with a community catalog
  await heading("Sharing");
  await t.shot("sharing", page);
  await click("Turn on");
  await confirm("Turn on automatic sending");
  check("remote opt-in uses the configured destination", state.remote && state.autoShare);
  await page.locator(".submission").click();
  await confirm("Send for review");
  check("only explicitly confirmed mock submission sent", state.queue[0].status === "sent" && calls.filter((c) => c.action === "send").length === 1);
  await link("Browse").click();
  await click("Refresh community catalog");
  check("manual refresh is available when connected", calls.at(-1).action === "refresh");
  await page.setViewportSize({ width: 320, height: 650 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await fit("offline templates on a small phone");
  await link("Create an applet").tap();
  await heading("Create an applet");
  await fit("small phone creator");
  check("offline mode is identified before an idea can be typed", await page.getByText("AI unavailable here").isVisible() &&
    !await prompt.count() && !await button("Create draft").count());
  await page.setViewportSize({ width: 375, height: 760 });
  await page.evaluate(() => window.scrollTo(0, 0));
  check("first phone view includes both choices and a template", await page.locator(".example").first().evaluate(b =>
    b.getBoundingClientRect().bottom <= innerHeight && document.querySelector(".ai-panel").getBoundingClientRect().top < innerHeight));
  await t.shot("phone-create", page);
  const beforeEmpty = calls.length;
  await click("Daily reminder Remind me to stretch at 4 pm");
  await page.waitForURL("**#draft");
  check("template selection needs one request with a fixed ID", calls.length === beforeEmpty+1 &&
    calls.at(-1).action === "starter" && JSON.stringify(calls.at(-1).params) === '{"id":"reminder"}');
  await link("Back to creator").click();
  await heading("Create an applet");
  await click("Counter Count cups of tea");
  await page.waitForURL("**#draft");
  check("switching starters never reuses the previous one", calls.at(-1).params.id === "counter");
  await link("Sources").click();
  await heading("Sources");
  state.provider = "Local model · Sample";
  state.items.push(item("custom", "<i>My list</i>", "A household list with a very long name.", "applet", "Planning"));
  fail = "list";
  await page.reload();
  await click("Try again");
  await link("Browse").click();
  await heading("<i>My list</i>");
  check("retry loads catalog names as text", !await page.locator("h3 i").count());
  await link("Create an applet").click();
  await heading("Create with AI");
  check("local provider needs no cloud disclosure", /Local model/.test(await page.locator(".provider").innerText()) && /locally/.test(await page.locator("#prompt-note").innerText()));
  let release;
  holdDraft = new Promise((resolve) => { release = resolve; });
  await prompt.fill("Feed the dog");
  await button("Create with AI").click();
  await page.locator("main[aria-busy=true]").waitFor();
  check("pending request keeps a stable input", await prompt.evaluate(field => field.readOnly));
  await link("Sources").click();
  await heading("Sources");
  release();
  await idle();
  check("late draft cannot interrupt another page", await page.getByRole("heading", { name: "Sources" }).isVisible());
  await link("Browse").tap();
  await heading("Applet catalog");
  await page.locator('.item[href="#item/air"]').tap();
  await heading("Open the windows");
  await button("Landscape").tap();
  await frame.getByText("Open the windows").waitFor();
  check("a touch opens a card with its source reading and permission", await page.locator(".source").isVisible() && await page.getByText("Read the local forecast").isVisible());
  await button("Install").tap();
  await heading("Installed");
  check("standard card installs from its touch preview", calls.at(-1).params.id === "air" && state.items.find((i) => i.id === "air").installed);
  state.provider = "Cloud · ChatGPT via Codex on this PC";
  state.chatGptSetup = true;
  await page.goto(t.brain.url + "catalog#create");
  await page.reload();
  await heading("Create an applet");
  check("a linked phone sees only templates for a personal PC connection", await page.getByText("AI unavailable here").isVisible());
  check("a linked screen cannot check PC sign-in or trigger personal creation",
    !await button("Check again").count() && !await prompt.count() && !calls.some(c=>c.action==="chatGptSetup"));
  await click("Counter Count cups of tea");
  await page.waitForURL("**#draft");
  check("the linked form sends only a template ID", calls.at(-1).action === "starter" && calls.at(-1).params.id === "counter");
  paired = false;
  state.provider = "Offline templates";
  const before = calls.length;
  await page.goto(t.brain.url + "catalog#create");
  await page.reload();
  await heading("Create with AI");
  const panel=page.locator(".ai-panel");
  await button("Check again").waitFor();
  check("missing Codex gives a local next step before typing",
    /couldn’t find Codex/.test(await panel.innerText()) && !await prompt.count());
  await page.setViewportSize({ width: 1280, height: 850 });
  await t.shot("chatgpt-off", page);
  for (const [status, message] of [["api-key", /API key/], ["unavailable", /couldn’t check/], ["signed-out", /sign in with ChatGPT/]]) {
    login = status;
    await click("Check again");
    await panel.getByText(message).waitFor();
    check(status + " offers manual templates only",
      await button("Counter Count cups of tea").isVisible() && !await prompt.count() && !await button("Create with ChatGPT").count());
  }
  await t.shot("chatgpt-help", page);
  await page.setViewportSize({ width: 320, height: 650 });
  await fit("ChatGPT sign-in help");
  login = "ready";
  await page.evaluate(() => Object.defineProperty(navigator, "onLine", { value: false, configurable: true }));
  await click("Check again");
  await panel.getByText(/Reconnect this PC/).waitFor();
  check("a local sign-in alone cannot start a cloud draft when the PC is offline",
    !await prompt.count() && !await button("Create with ChatGPT").count() && await button("Counter Count cups of tea").isVisible());
  await page.evaluate(() => { delete navigator.onLine; });
  await click("Check again");
  await button("Create with ChatGPT").waitFor();
  check("successful recheck needs no enable step", !await button("Use ChatGPT").count() && await prompt.isVisible());
  await fit("ChatGPT controls");
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.reload();
  await button("Create with ChatGPT").waitFor();
  const exact = "  Make a garden checklist\nfor Saturday  ";
  await prompt.fill(exact);
  check("opening and typing send no user text", calls.slice(before).every(c => c.action==="list" ||
    (c.action==="chatGptSetup" && JSON.stringify(c.params)==='{"open":true}')));
  check("the user sees where the idea goes and which plan is used", /plan’s limits/.test(await panel.innerText()));
  await t.shot("chatgpt-on", page);
  await click("Counter Count cups of tea");
  await page.waitForURL("**#draft");
  check("template selection with a signed-in account is still local",
    calls.at(-1).action === "starter" && !calls.at(-1).params.via && !calls.at(-1).params.prompt);
  await link("Back to creator").click();
  check("an example preserves the typed idea", await prompt.inputValue()===exact);
  const start=calls.length;
  fail="draft";
  await click("Create with ChatGPT");
  await page.getByText("No new draft was created").waitFor();
  check("service failure preserves text and makes no automatic second request", await prompt.inputValue()===exact &&
    calls.length===start+1 && calls.at(-1).params.via==="chatgpt" && !await page.locator("iframe").count());
  login = "signed-out";
  await click("Check sign-in");
  await button("Check again").waitFor();
  check("a lost sign-in preserves the exact idea while explaining the next step",
    await page.getByLabel("Your idea", {exact:true}).inputValue()===exact && /sign in with ChatGPT/.test(await panel.innerText()) &&
    !await button("Create with ChatGPT").count() && calls.length===start+2);
  login = "ready";
  await click("Check again");
  await button("Create with ChatGPT").waitFor();
  check("recovering a sign-in does not send the idea", await prompt.inputValue()===exact && calls.length===start+3);
  fail="draft";
  await click("Create with ChatGPT");
  await page.getByText("No new draft was created").waitFor();
  await click("Try again");
  await page.waitForURL("**#draft");
  check("retry explicitly uses the same account and prompt", calls.at(-1).params.via==="chatgpt" && calls.at(-1).params.prompt===exact.trim());
  await page.getByLabel("What would you change?").fill("Add a pot");
  const beforeRevision = calls.length;
  fail = "draft";
  await click("Revise with ChatGPT");
  await page.getByText("Your draft is unchanged").waitFor();
  check("failed revision retains the draft and never retries by itself",
    calls.length === beforeRevision+1 && calls.at(-1).params.revise &&
    await page.getByLabel("What would you change?").inputValue() === "Add a pot" && await button("Try again").isVisible());
  await fit("revision error and retry");
  await link("Check sign-in").click();
  await button("Create with ChatGPT").waitFor();
  await page.locator("a.resume").click();
  check("checking the account never resends the change", calls.length === beforeRevision+2 &&
    calls.at(-1).action === "chatGptSetup" && await page.getByLabel("What would you change?").inputValue() === "Add a pot");
  await link("Edit request").click();
  await click("Turn off ChatGPT");
  await button("Use ChatGPT").waitFor();
  check("turning off sends no idea and keeps the text", calls.at(-1).params.enabled===false &&
    await page.getByLabel("Your idea",{exact:true}).inputValue()===exact && !await button("Create with ChatGPT").count());
  await page.locator("a.resume").click();
  check("an unsent revision is recoverable after turning off", await page.getByLabel("What would you change?").inputValue()==="Add a pot" &&
    !await button("Revise with ChatGPT").count());
  await link("Edit request").click();
  await click("Counter Count cups of tea");
  await click("Replace draft");
  await click("Install");
  await page.waitForURL("**#installed");
  await link("Browse").click();
  await link("Create an applet").click();
  check("installing a template keeps the unrelated idea", await prompt.inputValue() === exact);
  check("no page errors", !errors.length, errors.join(" "));
});
