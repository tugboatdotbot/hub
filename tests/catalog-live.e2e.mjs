// No API stand-ins. One actual household, shared between the wall, catalog
// and a paired phone. No external services or personal household files.
import { readFileSync } from "node:fs";
import { runCheck } from "./harness.mjs";
await runCheck({ id: "catalog-live", shots: "previews/v0.2/library", brain: { lan: true, weather: "rain" } }, async (t) => {
  const wall = await t.openWall();
  await t.setTime(18, 5);
  await t.call("test.family");
  const phone = await t.openPhone({ whose: "Sam" });
  const ctx = await t.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) console.log("HTTP", r.status(), new URL(r.url()).pathname);
  });
  const btn = (name) => page.getByRole("button", { name, exact: true }).click();
  const api = (action, params = {}) =>
    page.evaluate(async ({ action, params }) => (await import("/shell/library-api.js")).request(action, params), {
      action,
      params,
    });
  await page.goto(t.brain.url + "settings");
  await page.locator("#catalog-link").click();
  await page.locator(".item").first().waitFor();
  const list = await api("list");
  t.check(
    "all native applets and the source library",
    list.feeds.length === 7 && list.items.filter((i) => i.builtin).length === 8
  );
  t.check("sharing starts off", !list.autoShare && !list.remote);
  await t.shot("catalog", page);
  await page.goto(t.brain.url + "catalog#create");
  await btn("Plant care Check the soil and water plants");
  const sample = page.frameLocator("iframe");
  await sample.getByText("Plant care", { exact: true }).waitFor();
  await page.getByLabel("Title", { exact: true }).fill("Kitchen herbs");
  await page.getByLabel("Time", { exact: true }).fill("18:00");
  await page.getByLabel("List items, one per line").fill("Check the basil\nWater the mint");
  await sample.getByText("Kitchen herbs", { exact: true }).waitFor();
  t.check("preview is private until confirmed", !(await t.state()).library.cards.length);
  await t.shot("draft", page);
  await btn("Landscape");
  await btn("Missing data");
  await sample.getByText("Missing data", { exact: true }).waitFor();
  t.check("missing sources are labeled", (await sample.getByText("Not connected").count()) === 2);
  await btn("Sample");
  await btn("Install");
  await page.waitForURL("**#installed");
  await wall.waitForFunction(() => window.__shell.state().library.cards.length === 1, null, { timeout: 6000 });
  const x = (await t.state()).library.cards[0];
  t.check(
    "one install reaches the active wall",
    x.title === "Kitchen herbs" && x.tasks.length === 2 && x.time === "18:00" && x.active
  );
  await t.call("wall.show", { slide: "library-" + x.id });
  await wall.locator("#cards [data-library]").waitFor({ timeout: 5000 });
  await t.shot("wall", wall);
  await wall.locator("#cards [data-library]").click();
  await wall.locator(".lv-task").first().click();
  await phone.locator("#library-open").click({ timeout: 5000 });
  await phone.locator(".lv-choice").first().click();
  await phone.locator(".lv-task[aria-pressed=true]").waitFor({ timeout: 5000 });
  t.check("a wall tap reaches the linked phone", (await phone.locator(".lv-task[aria-pressed=true]").count()) === 1);
  await t.shot("phone", phone);
  await phone.context().setOffline(true);
  await phone.locator(".lv-offline").waitFor({ timeout: 5000 });
  t.check(
    "a disconnected phone cannot display old readings or accept a tap",
    (await phone.locator(".lv-feed,.lv-task").count()) === 0
  );
  await phone.context().setOffline(false);
  await phone.locator(".lv-task[aria-pressed=true]").waitFor({ timeout: 8000 });
  t.check(
    "reconnecting restores the open list and its progress",
    (await phone.locator(".lv-task[aria-pressed=true]").count()) === 1
  );
  await phone.locator(".lv-task").last().click();
  await wall.locator(".lv-total").filter({ hasText: "2 of 2 done" }).first().waitFor({ timeout: 5000 });
  t.check("the linked phone can finish the same list", (await t.state()).library.cards[0].finished);
  await wall.locator(".lv-bar button").last().click();
  await wall.evaluate(() => window.__shell.openToday());
  await wall.locator('[data-action="library"]').click({ timeout: 4500 });
  await wall.locator(".lv-choice").first().click();
  t.check("Today can reopen an installed applet", await wall.getByText("Kitchen herbs", { exact: true }).last().isVisible());
  await t.shot("reopened", wall);
  await wall.locator(".lv-bar button").last().click();
  const submitted = await api("submit", { id: x.id });
  const bundle = await api("review", { id: submitted.queue[0].id });
  t.check("no setup or progress in a submission", !/Kitchen herbs|basil|mint|18:00|done/.test(JSON.stringify(bundle)));
  await api("enable", { id: x.id, enabled: false });
  await wall.waitForFunction(() => !window.__shell.state().library.cards.length, null, { timeout: 5000 });
  await api("enable", { id: x.id, enabled: true });
  await wall.waitForFunction(() => window.__shell.state().library.cards[0]?.finished, null, { timeout: 5000 });
  t.check("disabling preserves progress", true);
  const restricted = await phone.evaluate(async () =>
    fetch("/api/library", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "autoShare", params: { enabled: true } }),
    }).then((r) => r.status)
  );
  t.check(
    "a child can tick a task but cannot opt the household into sharing",
    restricted === 403 && !(await api("list")).autoShare
  );
  const adult = await t.openPhone({ whose: "Dana" });
  const mobile = await adult.context().newPage();
  mobile.setDefaultTimeout(6000);
  await mobile.goto(t.brain.phoneUrl + "catalog#sources");
  await mobile.getByRole("heading", { name: "Sources", exact: true }).first().waitFor();
  await t.shot("sources", mobile);
  const postHeaders = { "content-type": "application/json", origin: new URL(t.brain.url).origin };
  const request = { method: "POST", headers: postHeaders, body: JSON.stringify({ action: "list", params: {} }) };
  t.check("no access without the local screen token", (await fetch(t.brain.url + "api/library", request)).status === 403);
  t.check(
    "unpaired requests refused",
    (
      await fetch(t.brain.phoneUrl + "api/library", {
        ...request,
        headers: { ...postHeaders, origin: new URL(t.brain.phoneUrl).origin },
      })
    ).status === 401
  );
  await api("remove", { id: x.id });
  await wall.waitForFunction(() => !window.__shell.state().library.cards.length, null, { timeout: 5000 });
  t.check("removal clears Today and the scheduled card", !(await t.state()).signals["library-" + x.id]);
  const idea = "  Show live train arrivals\nfor the station  ";
  await page.evaluate(async words => (await import("/shell/hub-voice.js")).sendIdea(words), idea);
  await page.waitForURL("**/catalog#create");
  const field = page.getByLabel("Your idea", { exact:true });
  t.check("an offline handoff shows the exact idea and explains why AI is unavailable",
    await field.inputValue() === idea && await page.getByText("AI unavailable here").isVisible() &&
    !await page.getByRole("button", { name:"Create draft" }).count());
  await btn("Checklist Make a checklist with keys and wallet");
  t.check("an example opens an editable preview without installing", await page.getByLabel("List items, one per line").inputValue() === "keys\nwallet" &&
    !(await t.state()).library.cards.length);
  await page.getByRole("link", { name: "Back to creator" }).click();
  t.check("returning from a preview restores the exact idea", await field.inputValue() === idea);
  await btn("Daily reminder Remind me to stretch at 4 pm");
  t.check("the explicit reminder starter reaches review", await page.getByLabel("Time", { exact: true }).inputValue() === "16:00");
  const edited = page.getByLabel("Title", { exact: true });
  await edited.fill("Afternoon stretch");
  await btn("Friday");
  await page.getByRole("link", { name: "Back to creator" }).click();
  await btn("Counter Count cups of tea");
  await btn("Keep draft");
  await page.getByRole("link", { name: "Resume draft · Afternoon stretch" }).click();
  t.check("backing out of replacement keeps title and weekday edits",
    await edited.inputValue() === "Afternoon stretch" &&
    await page.getByRole("button", { name: "Friday" }).getAttribute("aria-pressed") === "false");
  await page.getByRole("link", { name: "Back to creator" }).click();
  await btn("Checklist Make a checklist with keys and wallet");
  await btn("Replace draft");
  const items = page.getByLabel("List items, one per line");
  t.check("replacement uses the chosen template without parsing the idea", await items.inputValue() === "keys\nwallet");
  await items.fill("milk\neggs");
  await sample.getByText("eggs", {exact:true}).waitFor();
  t.check("editing the checklist preserves both items without installing",
    await items.inputValue() === "milk\neggs" && !(await t.state()).library.cards.length);
  await page.getByRole("link", { name: "Back to creator" }).click();
  await field.fill("Show train times");
  t.check("train times never become a counter", await field.inputValue() === "Show train times" && !await page.locator("iframe").count());
  await field.fill(idea);
  await btn("Use an AI chat");
  const guide = await page.getByLabel("Instructions for an AI chat").inputValue();
  t.check("chat instructions have the contract only", guide.includes("Schema") && !guide.includes("train arrivals"));
  await page.getByRole("dialog").getByText("Import", { exact: true }).click();
  await page.getByLabel("Recipe JSON").fill('{"invalid":true}');
  await btn("Review import");
  await btn("Replace draft");
  await page.getByRole("alert").waitFor();
  await page.getByRole("link", { name: "Back to your idea" }).click();
  t.check("failed import restores the exact idea and clears the old error",
    await field.inputValue() === idea && !await page.getByRole("alert").isVisible());
  await btn("Use an AI chat");
  await page.getByRole("dialog").getByText("Import", { exact: true }).click();
  const raw = readFileSync(new URL("../src/core/garden.json", import.meta.url), "utf8");
  await page.getByLabel("Recipe JSON").fill("```json\n" + raw + "```");
  await btn("Review import");
  await btn("Replace draft");
  await sample.getByText("Evening garden walk", { exact: true }).waitFor();
  t.check(
    "an AI chat draft can be imported, customized and previewed without a key",
    (await page.getByText("Pick ripe produce", { exact: true }).isVisible()) &&
      (await sample.getByText("Pick ripe tomatoes", { exact: true }).isVisible())
  );
  await t.shot("garden", page);
  await btn("Install");
  await page.waitForURL("**#installed");
  await wall.waitForFunction(() => window.__shell.state().library.cards[0]?.title === "Evening garden walk", null, {
    timeout: 5000,
  });
  t.check("the real garden draft opens on the shared wall", (await t.state()).library.cards[0].tasks.length === 4);
  await page.getByRole("link", { name: "Open now", exact: true }).click();
  await page.locator(".lv-dialog[open]").getByText("Evening garden walk", { exact: true }).waitFor({ timeout: 6000 });
  t.check("one tap opens the installed garden applet and clears its temporary link", !page.url().includes("library="));
  const tablet = await ctx.newPage();
  await tablet.setViewportSize({ width: 1097, height: 518 });
  await tablet.goto(t.brain.url + "catalog#garden");
  const tap = (n) => tablet.getByRole("button", { name: n, exact: true }).click({ timeout: 5000 });
  await tap("Tuesday");
  await tablet
    .frameLocator("iframe")
    .getByText(/Sun Mon Wed Thu Fri Sat/)
    .waitFor({ timeout: 5000 });
  t.check(
    "weekly controls change the preview without installing anything",
    (await tablet.getByRole("button", { name: "Tuesday" }).getAttribute("aria-pressed")) === "false"
  );
  await tap("Landscape");
  await tap("Enlarge preview");
  const enlarged = tablet.frameLocator(".big-preview iframe");
  await enlarged.getByText("Evening garden walk", { exact: true }).waitFor({ timeout: 5000 });
  t.check(
    "a short landscape tablet can enlarge the garden example",
    await tablet.locator(".big-preview iframe").evaluate((el) => el.getBoundingClientRect().width > 540)
  );
  await tap("Missing data");
  await enlarged.getByText("Missing data", { exact: true }).waitFor({ timeout: 5000 });
  await tablet.keyboard.press("Escape");
  await tablet.frameLocator(".editor iframe").getByText("Missing data", { exact: true }).waitFor({ timeout: 5000 });
  t.check(
    "closing an enlarged preview keeps the layout and sample selection",
    (await tablet.getByRole("button", { name: "Landscape" }).getAttribute("aria-pressed")) === "true"
  );
  t.check("no catalog page exceptions", errors.length === 0, errors.join(" "));
});
