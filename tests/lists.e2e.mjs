// Lists: the shopping list and other lists, on the wall and on a paired phone, with the page's
// eight numbered checks, Today, the Shoulds, and pictures of every screen and state at both sizes.
// Everything goes through the real screens: the wall's page (its Today, its back button, its Undo bar, the cards on
// the painting) and the phone's page (Home, Lists at /a/lists under the phone's own bar, its Undo bar).
// Pictures go to previews/v0.1/lists/.
//
//   node tests/lists.e2e.mjs

import { execFileSync } from "node:child_process";
import { runCheck, REPO } from "./harness.mjs";

const LONG = "Ask the school office about the permission slip for Thursday's museum trip in Ma"; // 80 letters
const CAMPING = ["Tent", "Sleeping bags", "Head torches", "Matches", "Water jugs", "Camp stove", "Gas canisters", "Pots", "Mugs", "Coffee",
  "Oatmeal", "Marshmallows", "Firewood", "Rain jackets", "Wool socks", "First aid kit", "Sunscreen", "Bug spray", "Trash bags", "Paper towels",
  "Cooler", "Ice packs", "Hot dogs", "Buns", "Ketchup", "Mustard", "Apples", "Trail mix", "Granola bars", "Map",
  "Compass", "Pocket knife", "Rope", "Tarp", "Camp chairs", "Lantern", "Spare batteries", "Playing cards", "Pillows", "Dish soap"];
// A button an applet must not draw: the wall and the phone draw the one way back.
const OWN_BACK = /^(‹|<|back$|back to|close|home$|done$)/i;

await runCheck({ id: "lists", label: "Lists checks" }, async (t) => {
  const { check } = t;
  const as = { as: "applet:lists" };
  const recs = async (kind) => (await t.call("records.list", { kind }, as)).records;
  const wall = await t.openWall();
  const app = t.applet();
  const PHONE = t.brain.phoneUrl;
  const place = () => wall.evaluate(() => window.__shell.place());
  const waitPlace = (p) => t.waitFor((x) => window.__shell.place() === x, p, 5000);
  // A picture once the applet's own frame has stopped moving too (a sheet rising, a list redrawing).
  const still = (frame) => frame.locator("body").evaluate(() => new Promise((ok) => {
    const quiet = () => (document.getAnimations().some((a) => a.playState === "running") ? requestAnimationFrame(quiet) : requestAnimationFrame(() => ok()));
    quiet();
  })).catch(() => {});
  const shotWall = async (name) => { await still(app); await t.shot(name); };
  const shotPhone = async (name) => { await still(papp); await t.shot(name, phone); };
  // The pad the wall or a shared phone shows before a grown-up thing.
  const pads = async () => (await wall.locator(".pinpad").count()) + (await phone.locator(".pinpad").count());

  // ---- before anyone opens it: the wall loads Lists unseen, to hear what shows on Today; that page makes nothing --
  const firstUnseen = await t.waitFor(() => Boolean(window.__shell.host().lastUnseen.lists) && window.__shell.host().unseen !== "lists" && !window.__shell.state().stale.includes("lists"), null, 20_000);
  const madeUnseen = (await recs("list")).length;
  check("the wall loads Lists unseen when it starts, and that page changes nothing", firstUnseen && madeUnseen === 0, `handed in ${firstUnseen}; ${madeUnseen} lists made`);

  // ---- 1. first open makes Shopping and To do once, even when two screens open at the same moment ----------------
  const phone = await t.openPhone(); // paired with the wall's code; "It's shared"
  const pready = () => phone.waitForFunction(() => window.__phone?.ready, null, { timeout: 10_000 });
  await pready();
  const papp = t.applet(phone);
  await Promise.all([t.openApplet("lists"), phone.click('#applets [data-applet="lists"]')]);
  await app.locator("#name", { hasText: "Shopping" }).waitFor();
  await papp.locator("#switch-name", { hasText: "Shopping" }).waitFor();
  let lists = await recs("list");
  check("1. first open makes Shopping and To do once, with a wall and a phone opening at the same moment",
    lists.length === 2 && lists.map((l) => l.id).sort().join() === "shopping,todo" && lists.find((l) => l.id === "todo").data.name === "To do",
    lists.map((l) => `${l.id}:${l.data.name}`).join(", "));
  const bar = await phone.evaluate(() => ({ path: location.pathname, back: document.getElementById("home").textContent, name: document.getElementById("applet-name").textContent }));
  check("on the phone, Lists opens at /a/lists under the phone's own bar (‹ Home, Lists)", bar.path === "/a/lists" && bar.back === "‹ Home" && bar.name === "Lists", JSON.stringify(bar));
  const ownBack = (await app.getByRole("button", { name: OWN_BACK }).count()) + (await papp.getByRole("button", { name: OWN_BACK }).count());
  check("Lists draws no back or close button of its own, on the wall or the phone", ownBack === 0 && (await wall.locator("#home").textContent()) === "‹ Today");
  const chips0 = await app.locator("#chips button").allTextContents();
  check("a brand-new Shopping list offers the twelve starter things", chips0.length === 12 && chips0[0] === "Milk" && chips0.includes("Toilet paper"), chips0.join(", "));
  const quiet = await app.locator("#hint").innerText();
  check("the wall's quiet line says to type on a phone and has a Connect a phone button, never a bare address", /To type, open Meadow on a phone/.test(quiet) && /Connect a phone/.test(quiet) && !quiet.includes(`:${t.brain.lanPort}`), quiet.replace(/\s+/g, " "));
  await shotWall("wall-empty");
  await shotPhone("phone-empty");

  // ---- 2. on the wall: a usual thing adds; a tap ticks; Clear ticked removes; Undo brings it back ----------------
  await app.locator("#chips").getByRole("button", { name: "Milk", exact: true }).click();
  const milkRow = app.getByRole("checkbox", { name: "Milk" });
  await milkRow.waitFor({ timeout: 3000 });
  let items = await recs("item");
  check("2a. on the wall, tapping a usual thing adds it", items.length === 1 && items[0].data.text === "Milk" && items[0].data.list === "shopping" && !(await app.locator("#chips").getByRole("button", { name: "Milk", exact: true }).count()));
  await app.locator("#chips").getByRole("button", { name: "Bread", exact: true }).click();
  await app.getByRole("checkbox", { name: "Bread" }).waitFor({ timeout: 3000 });
  // Another screen renames To do while the finger is down. Shopping hasn't
  // changed, so lifting the finger must still tick Milk exactly once.
  await milkRow.hover();
  await wall.mouse.down();
  try {
    await t.call("records.change", { kind: "list", id: "todo", data: { name: "Tasks" } }, as);
    await app.getByRole("tab", { name: "Tasks", exact: true }).waitFor({ timeout: 5000 });
  } finally { await wall.mouse.up(); }
  const ticked = await waitRecs(t, "item", (r) => r.some((i) => i.data.text === "Milk" && i.data.done && i.data.doneAt > 0));
  const order = await app.locator("meadow-checklist .tick-row .text").allTextContents();
  check("2b. tapping it in the list ticks it, and ticked things go below", ticked && (await milkRow.getAttribute("aria-checked")) === "true" && order.join() === "Bread,Milk", order.join());
  await t.call("records.change", { kind: "list", id: "todo", data: { name: "To do" } }, as);
  await app.getByRole("tab", { name: "To do", exact: true }).waitFor({ timeout: 5000 });
  await shotWall("wall-ticked");
  await app.getByRole("button", { name: "Clear ticked" }).click();
  const cleared = await waitRecs(t, "item", (r) => !r.some((i) => i.data.text === "Milk"));
  const gone = await milkRow.waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false);
  // Undo is the wall's own: in the bar under the applet, beside the back button. The applet draws none.
  const offered = await t.waitFor(() => !document.getElementById("undo").hidden && document.getElementById("undo-text").textContent === "Cleared Milk", null, 3000);
  const ownUndo = await app.locator('body > [role="status"]').count();
  await t.shot("wall-undo");
  await wall.click("#undo-btn");
  const back = await waitRecs(t, "item", (r) => r.some((i) => i.data.text === "Milk" && i.data.done));
  await milkRow.waitFor({ timeout: 3000 });
  check("2c. Clear ticked removes it, and Undo in the wall's own bar brings it back", cleared && gone && offered && ownUndo === 0 && back, `cleared ${cleared}, gone from the screen ${gone}, the wall's bar said "Cleared Milk" ${offered}, the applet's own bars ${ownUndo}, back ${back}`);
  await app.getByRole("button", { name: "Clear ticked" }).click();
  await waitRecs(t, "item", (r) => !r.some((i) => i.data.text === "Milk"));
  await papp.getByRole("checkbox", { name: "Milk" }).waitFor({ state: "detached", timeout: 3000 });

  // ---- 3. on the phone: "milk, eggs" adds two; "Milk" again adds nothing --------------------------------------------
  const field = papp.locator("#field input");
  await field.fill("milk, eggs");
  await field.press("Enter");
  const two = await waitRecs(t, "item", (r) => r.filter((i) => i.data.list === "shopping").length === 3);
  items = await recs("item");
  const texts = items.map((i) => i.data.text);
  check("3a. on the phone, typing \"milk, eggs\" adds two, and the box is ready for the next", two && texts.includes("Milk") && texts.includes("Eggs") && (await field.inputValue()) === "", texts.join(", "));
  const flashesBefore = await papp.locator("body").evaluate(() => window.__listsFlashed ?? 0);
  await field.fill("Milk");
  await field.press("Enter");
  const flashedRow = await papp.locator(".tick-row.flash", { hasText: "Milk" }).waitFor({ timeout: 2000 }).then(() => true, () => false);
  const flashes = (await papp.locator("body").evaluate(() => window.__listsFlashed ?? 0)) - flashesBefore;
  const flashed = flashes === 1 && flashedRow;
  const milks = (await recs("item")).filter((i) => i.data.text.toLowerCase() === "milk").length;
  check("3b. adding \"Milk\" again adds nothing; the one there flashes", flashed && milks === 1, `flashed ${flashes} time(s), row seen flashing ${flashedRow}, ${milks} Milk saved; phone shows ${(await papp.locator("meadow-checklist .tick-row").allTextContents()).join(", ")}`);
  await shotPhone("phone-added");

  // ---- 4. the phone and the wall agree within two seconds ------------------------------------------------------------
  await field.fill("Oat milk");
  await field.press("Enter");
  const t0 = Date.now();
  const onWall = await app.getByRole("checkbox", { name: "Oat milk" }).waitFor({ timeout: 2000 }).then(() => true, () => false);
  check("4a. something added on the phone is on the wall within two seconds", onWall, `${Date.now() - t0} ms`);
  await app.getByRole("checkbox", { name: "Oat milk" }).click();
  const t1 = Date.now();
  const onPhone = await papp.locator(".tick-row.done", { hasText: "Oat milk" }).waitFor({ timeout: 2000 }).then(() => true, () => false);
  check("4b. a tick on the wall shows on the phone", onPhone, `${Date.now() - t1} ms`);

  // ---- 5. added three times: among the usual things when it isn't on the list --------------------------------------
  for (let i = 0; i < 3; i++) {
    await field.fill("Lemons");
    await field.press("Enter");
    const row = papp.getByRole("checkbox", { name: "Lemons" });
    await papp.locator(".tick-row:not(.done)", { hasText: "Lemons" }).waitFor({ timeout: 3000 });
    await row.click();
    await papp.locator(".tick-row.done", { hasText: "Lemons" }).waitFor({ timeout: 3000 });
    await waitRecs(t, "item", (r) => r.some((x) => x.data.text === "Lemons" && x.data.done));
  }
  await papp.getByRole("button", { name: /^Clear/ }).click();
  await waitRecs(t, "item", (r) => !r.some((x) => x.data.text === "Lemons"));
  const phoneUndo = await phone.locator("#undo:not([hidden])").waitFor({ timeout: 3000 }).then(() => phone.locator("#undo-text").textContent(), () => "");
  // The item and its usage count are separate writes. Clear and Undo
  // can already be visible while the third count is queued on the phone.
  await waitRecs(t, "usual", (r) => r.some((u) => u.data.text === "Lemons" && u.data.count >= 3), 3000);
  const usual = (await recs("usual")).find((u) => u.data.text === "Lemons");
  const lemonChip = await app.locator("#chips").getByRole("button", { name: "Lemons", exact: true }).waitFor({ timeout: 2000 }).then(() => true, () => false);
  const wallChips = await app.locator("#chips button").allTextContents();
  check("5. after three adds it's among the usual things, first, while it isn't on the list", lemonChip && usual?.data.count === 3 && wallChips[0] === "Lemons" && !wallChips.includes("Eggs"), `count ${usual?.data.count}; ${wallChips.join(", ")}`);
  check("Clear ticked on the phone offers Undo in the phone page's own bar", /^Cleared (2 ticked things|Lemons)$/.test(phoneUndo) && (await papp.locator('body > [role="status"]').count()) === 0, phoneUndo);
  await app.getByRole("checkbox", { name: "Lemons" }).waitFor({ state: "detached", timeout: 3000 });
  await shotWall("wall-some");
  await shotPhone("phone-some");

  // ---- two phones add the same thing at the same moment: one thing on the list, and both adds counted --------------
  const phone2 = await t.openPhone();
  await phone2.waitForFunction(() => window.__phone?.ready, null, { timeout: 10_000 });
  await phone2.click('#applets [data-applet="lists"]');
  const papp2 = t.applet(phone2);
  await papp2.locator("#switch-name", { hasText: "Shopping" }).waitFor();
  const field2 = papp2.locator("#field input");
  const flashedOn = (frame) => frame.locator("body").evaluate(() => window.__listsFlashed ?? 0);
  const countOf = async (text) => (await recs("usual")).find((u) => u.data.text.toLowerCase() === text.toLowerCase())?.data.count ?? 0;
  // A screen that has already heard of the other's add flashes the thing and adds nothing (as in 3b), so each word
  // counts once for every screen that really added it: two when both pressed before either heard.
  const both = async (text) => {
    const before = { count: await countOf(text), flashes: (await flashedOn(papp)) + (await flashedOn(papp2)) };
    await field.fill(text);
    await field2.fill(text);
    await Promise.all([field.press("Enter"), field2.press("Enter")]);
    await papp.locator(".tick-row", { hasText: text }).first().waitFor({ timeout: 3000 }).catch(() => {});
    await papp2.locator(".tick-row", { hasText: text }).first().waitFor({ timeout: 3000 }).catch(() => {});
    const flashed = async () => (await flashedOn(papp)) + (await flashedOn(papp2)) - before.flashes;
    await waitRecs(t, "usual", async (r) => (r.find((u) => u.data.text.toLowerCase() === text.toLowerCase())?.data.count ?? 0) - before.count >= 2 - await flashed(), 3000);
    await new Promise((ok) => setTimeout(ok, 300)); // a count too many would arrive now
    return {
      saved: (await recs("item")).filter((i) => i.data.list === "shopping" && i.data.text.toLowerCase() === text.toLowerCase()).length,
      counted: (await countOf(text)) - before.count, added: 2 - await flashed(),
      rows: [await papp.locator(".tick-row", { hasText: text }).count(), await papp2.locator(".tick-row", { hasText: text }).count()],
    };
  };
  // Plums and Pears are new to the household (both screens make the usual record); Lemons is a usual thing already.
  const twice = { Plums: await both("Plums"), Lemons: await both("Lemons"), Pears: await both("Pears") };
  check("two phones adding the same thing at the same moment put it on the list once, and its usual count goes up by one for each of them",
    Object.values(twice).every((x) => x.saved === 1 && x.counted === x.added && x.rows.join() === "1,1") && Object.values(twice).some((x) => x.added === 2),
    JSON.stringify(twice));
  await t.call("records.remove", { kind: "item", ids: (await recs("item")).filter((i) => /^(plums|lemons|pears)$/i.test(i.data.text)).map((i) => i.id) }, as);
  await papp.locator(".tick-row", { hasText: "Plums" }).waitFor({ state: "detached", timeout: 3000 }).catch(() => {});
  await phone2.context().close();

  // ---- 6. lists of 0, 1, 40 and 200 things, and an 80-letter thing, at both sizes ----------------------------------
  const now = (await t.state()).now;
  const newList = (id, name, order) => t.call("records.add", { kind: "list", id, data: { name, order } }, as);
  await newList("party", "Party", 2);
  await newList("camping", "Camping trip", 3);
  await newList("pantry", "Pantry", 4);
  await t.call("records.add", { kind: "item", id: "party-1", data: { list: "party", text: "Balloons", done: false } }, as);
  for (const [i, text] of CAMPING.entries()) {
    await t.call("records.add", { kind: "item", id: `camp-${i}`, data: { list: "camping", text, done: i % 4 === 3, ...(i % 4 === 3 ? { doneAt: now } : {}) } }, as);
  }
  for (let i = 0; i < 200; i++) {
    await t.call("records.add", { kind: "item", id: `pantry-${i}`, data: { list: "pantry", text: `${["Flour", "Rice", "Beans", "Lentils", "Oats", "Sugar", "Salt", "Tea"][i % 8]} ${Math.floor(i / 8) + 1}`, done: false } }, as);
  }
  await t.call("records.add", { kind: "usual", id: "u-pantry-flour", data: { list: "pantry", text: "Baking soda", count: 4, last: now } }, as);
  await t.call("records.add", { kind: "item", id: "todo-long", data: { list: "todo", text: LONG, done: false } }, as);
  await t.call("records.add", { kind: "item", id: "todo-2", data: { list: "todo", text: "Call the plumber", done: false } }, as);
  await t.call("records.add", { kind: "item", id: "todo-3", data: { list: "todo", text: "Return library books", done: true, doneAt: now } }, as);
  check("an 80-letter thing is 80 letters", LONG.length === 80, String(LONG.length));

  const wallList = async (name) => {
    const tab = app.locator("meadow-tabs").getByRole("tab", { name, exact: true });
    if (await tab.count()) await tab.click();
    else { await app.locator("meadow-tabs").getByRole("tab", { name: /^More/ }).click(); await app.locator("#more-lists").getByRole("button", { name: new RegExp(`^${name}`) }).click(); }
    await app.locator("#name", { hasText: name }).waitFor({ timeout: 3000 });
  };
  const phoneList = async (name) => {
    await papp.locator("#switch").click();
    await papp.locator("#switch-lists").getByRole("button", { name: new RegExp(`^${name}`) }).click();
    await papp.locator("#switch-name", { hasText: name }).waitFor({ timeout: 3000 });
    await papp.locator("#switch-sheet .panel").waitFor({ state: "hidden", timeout: 3000 });
  };
  const sizes = {};
  // Wait for the rows, not for a moment: with every check running at once, the last few things put in just above can
  // still be on their way to the page when its list is opened.
  const rowsOf = async (frame, n) => {
    const rows = frame.locator("meadow-checklist .tick-row");
    await rows.nth(n - 1).waitFor({ timeout: 10_000 }).catch(() => {});
    return rows.count();
  };
  for (const [label, name, n] of [["1", "Party", 1], ["40", "Camping trip", 40], ["200", "Pantry", 200], ["long", "To do", 3]]) {
    await wallList(name);
    const rows = await rowsOf(app, n);
    await shotWall(`wall-${label}`);
    await phoneList(name);
    const prow = await rowsOf(papp, n);
    await shotPhone(`phone-${label}`);
    sizes[label] = [rows, prow, n];
  }
  check("6a. lists of 1, 40 and 200 things show every thing at both sizes", Object.values(sizes).every(([w, p, n]) => w === n && p === n), JSON.stringify(sizes));
  // The 80-letter thing wraps inside its row and nothing runs off the screen.
  const fits = async (frame) => frame.locator("body").evaluate(() => {
    const row = [...document.querySelectorAll("meadow-checklist .tick-row")].find((r) => r.textContent.includes("permission slip"));
    const box = row?.getBoundingClientRect();
    return Boolean(box) && box.right <= innerWidth + 0.5 && document.documentElement.scrollWidth <= innerWidth + 0.5 && row.querySelector(".text").getBoundingClientRect().height > 0;
  });
  await wallList("To do");
  const longWall = await fits(app);
  const longPhone = await fits(papp);
  check("6b. an 80-letter thing wraps and fits at both sizes", longWall && longPhone);
  // Nothing of the applet sits under the wall's bar or past the phone's edge: its page ends where its frame does.
  const inside = async (page, frame) => {
    const box = await page.locator("#applet-frame").boundingBox();
    const fit = await frame.locator("body").evaluate(() => {
      const last = [...document.querySelectorAll(".screen > header, .screen > nav, .screen > main, .screen > footer")].filter((n) => n.getClientRects().length && getComputedStyle(n).display !== "none");
      return { bottom: Math.max(...last.map((n) => n.getBoundingClientRect().bottom)), height: innerHeight, width: document.documentElement.scrollWidth, innerWidth };
    });
    return { ok: fit.bottom <= fit.height + 0.5 && fit.width <= fit.innerWidth + 0.5 && Math.abs(box.height - fit.height) < 2, frame: Math.round(box.height), ...fit };
  };
  const wallFit = await inside(wall, app);
  const phoneFit = await inside(phone, papp);
  const barTop = await wall.evaluate(() => Math.round(document.getElementById("applet-bar").getBoundingClientRect().top));
  check("everything of Lists ends above the wall's bar and inside the phone's screen", wallFit.ok && phoneFit.ok, `wall ${JSON.stringify(wallFit)} (bar at ${barTop}); phone ${JSON.stringify(phoneFit)}`);

  // Nothing on a list without usual things: a welcome, not a blank.
  await t.call("records.remove", { kind: "item", ids: ["todo-long", "todo-2", "todo-3"] }, as);
  await app.locator("#empty:not([hidden])").waitFor({ timeout: 3000 });
  const welcome = await app.locator("#empty h2").textContent();
  check("6c. an empty list says what goes there and how to start", welcome === "Nothing on To do" && /from a phone/.test(await app.locator("#empty p").textContent()), welcome);
  await shotWall("wall-0");
  await papp.locator("#empty:not([hidden])").waitFor({ timeout: 3000 });
  await shotPhone("phone-0");
  await t.call("records.restore", { kind: "item", ids: ["todo-long", "todo-2", "todo-3"] }, as);

  // Past five lists: four tabs and More. And something wrong: a full list says so, and what to do.
  await newList("garden", "Garden", 5);
  await newList("gifts", "Christmas gifts for the family", 6);
  await app.locator("meadow-tabs").getByRole("tab", { name: /^More/ }).waitFor({ timeout: 3000 });
  const tabNames = await app.locator("meadow-tabs [role=tab]").allTextContents();
  check("past five lists, four tabs and a More tab", tabNames.length === 5 && /^More/.test(tabNames[4]), tabNames.join(" | "));
  await app.locator("meadow-tabs").getByRole("tab", { name: /^More/ }).click();
  await app.locator("#more-sheet.shown").waitFor();
  await shotWall("wall-more");
  await app.locator("#more-lists").getByRole("button", { name: /^Pantry/ }).click();
  await app.locator("#name", { hasText: "Pantry" }).waitFor();
  await app.locator("#chips").getByRole("button", { name: "Baking soda" }).click();
  const full = await app.locator("#wrong:not([hidden])").waitFor({ timeout: 3000 }).then(() => app.locator("#wrong").textContent(), () => "");
  check("something wrong: a full list says so, and what to do", /200 things/.test(full) && /clear them to make room/.test(full) && (await recs("item")).filter((i) => i.data.list === "pantry").length === 200, full);
  await shotWall("wall-wrong");
  await phoneList("Pantry");
  await field.fill("Cornmeal");
  await field.press("Enter");
  const pfull = await papp.locator("#wrong:not([hidden])").waitFor({ timeout: 3000 }).then(() => true, () => false);
  await shotPhone("phone-wrong");
  check("on the phone too", pfull);

  // ---- On the phone: make, rename, remove lists; change and remove things -------------------------------------------
  await papp.locator("#switch").click();
  await papp.locator("#switch-sheet.shown").waitFor();
  await shotPhone("phone-switch");
  await papp.getByRole("button", { name: "New list" }).click();
  await papp.locator("#name-field input").fill("Hardware store");
  await shotPhone("phone-new-list");
  await papp.locator("#name-save").click();
  const made = await waitRecs(t, "list", (r) => r.some((l) => l.data.name === "Hardware store"));
  await papp.locator("#switch-name", { hasText: "Hardware store" }).waitFor({ timeout: 3000 });
  await papp.locator("#options").click();
  await papp.locator("#opt-rename").click();
  await papp.locator("#name-field input").fill("Hardware");
  await papp.locator("#name-save").click();
  const renamed = await waitRecs(t, "list", (r) => r.some((l) => l.data.name === "Hardware"));
  await field.fill("Screws, sandpaper");
  await field.press("Enter");
  await papp.getByRole("button", { name: "Sandpaper" }).click(); // the words open the change sheet
  await papp.locator("#item-sheet.shown").waitFor();
  await papp.locator("#item-field input").fill("Fine sandpaper");
  await shotPhone("phone-change");
  await papp.locator("#item-save").click();
  const changedItem = await waitRecs(t, "item", (r) => r.some((i) => i.data.text === "Fine sandpaper"));
  await papp.getByRole("button", { name: "Screws" }).click();
  await papp.locator("#item-remove").click();
  const removedItem = await waitRecs(t, "item", (r) => !r.some((i) => i.data.text === "Screws"));
  await phone.locator("#undo-btn").click({ timeout: 3000 }); // the phone page's own Undo bar
  const undoneItem = await waitRecs(t, "item", (r) => r.some((i) => i.data.text === "Screws"));
  check("on the phone: make and rename a list; change a thing; remove it, and Undo", made && renamed && changedItem && removedItem && undoneItem);
  // Twelve lists at most.
  for (let i = 9; i <= 12; i++) await newList(`extra-${i}`, `Extra ${i}`, i);
  await papp.locator("#switch").click();
  await papp.locator("#switch-lists button").nth(11).waitFor({ timeout: 3000 }).catch(() => {});
  await papp.locator("#switch-sheet").evaluate((s) => s.close());
  await papp.locator("#switch").click();
  const noNew = await papp.getByRole("button", { name: "New list" }).isHidden();
  await papp.locator("#switch-sheet").evaluate((s) => s.close());
  check("up to twelve lists: no New list past twelve", noNew && (await recs("list")).length === 12);
  for (let i = 9; i <= 12; i++) await t.call("records.remove", { kind: "list", ids: [`extra-${i}`] }, as);
  // Remove a list, with Undo; Shopping and To do can't be removed.
  await papp.locator("#options").click();
  await papp.locator("#options-sheet.shown").waitFor();
  await shotPhone("phone-options");
  await papp.locator("#opt-remove").click();
  const listGone = await waitRecs(t, "list", (r) => !r.some((l) => l.data.name === "Hardware"));
  const listUndo = await phone.locator("#undo:not([hidden])").waitFor({ timeout: 3000 }).then(() => phone.locator("#undo-text").textContent(), () => "");
  await shotPhone("phone-undo");
  await phone.locator("#undo-btn").click({ timeout: 3000 });
  const listBack = await waitRecs(t, "list", (r) => r.some((l) => l.data.name === "Hardware"));
  const itemsBack = await waitRecs(t, "item", (r) => r.some((i) => i.data.text === "Fine sandpaper"));
  await phoneList("Shopping");
  await papp.locator("#options").click();
  const fixed = await papp.locator("#opt-remove").isHidden() && await papp.locator("#opt-fixed").isVisible();
  await papp.locator("#options-sheet").evaluate((s) => s.close());
  check("on the phone: remove a list and Undo brings it back with its things; Shopping can't be removed", listGone && listUndo === "Removed Hardware" && listBack && itemsBack && fixed, listUndo);

  // ---- Should: copy the list -------------------------------------------------------------------------------------
  await papp.locator("#options").click();
  await papp.locator("#opt-copy").click();
  await papp.locator("#copy-sheet.shown").waitFor();
  const copied = await papp.locator("#copy-text").inputValue();
  const doneLooks = await papp.locator("#copy-sheet .actions button").evaluate((b) => { const c = getComputedStyle(b); return { color: c.color, back: c.backgroundColor, main: b.classList.contains("primary") }; });
  check("Copy list's Done is the sheet's main button, dark with light words", doneLooks.main && doneLooks.color !== doneLooks.back && /^rgb\((\d+), (\d+), (\d+)\)$/.test(doneLooks.back) && doneLooks.back.match(/\d+/g).every((v) => Number(v) < 128), JSON.stringify(doneLooks));
  check("Copy list gives the unticked things as plain text", /^Shopping\n- /.test(copied) && copied.includes("- Eggs") && !copied.includes("Oat milk"), copied.replace(/\n/g, " / "));
  await shotPhone("phone-copy");
  // One sheet took the other's place, so the phone's own back button closes it in one step and stays in Lists.
  const sheetPlace = await phone.evaluate(() => window.__phone.place());
  await phone.goBack();
  const closedByBack = await papp.locator("#copy-sheet.shown").waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false);
  await phone.waitForFunction(() => window.__phone.place() === "applet", null, { timeout: 3000 }).catch(() => {});
  check("a sheet that replaces another stays open, and the phone's back button closes it and stays in Lists", sheetPlace === "sheet" && closedByBack && (await phone.evaluate(() => window.__phone.place())) === "applet" && new URL(phone.url()).pathname === "/a/lists", `${sheetPlace} → ${await phone.evaluate(() => window.__phone.place())} at ${new URL(phone.url()).pathname}`);

  // ---- Today: one card, a line for each list with something on it, on the wall and on the phone ---------------------
  await t.home();
  await t.tapPainting();
  const summary = wall.locator('#today-board [data-card="lists.summary"]');
  const onToday = await summary.waitFor({ timeout: 5000 }).then(() => true, () => false);
  const lines = onToday ? (await summary.locator(".row").allInnerTexts()).map((r) => r.replace(/\s+/g, " ").trim()) : [];
  const level = (await t.state()).today.sections.find((s) => s.applet === "lists")?.cards.find((c) => c.card === "lists.summary")?.level;
  const moreLine = onToday ? await summary.locator(".detail").allInnerTexts() : [];
  check("Today on the wall shows Lists as one card: a line per list with something on it (\"Shopping 3 things\"), four at most, then how many more",
    onToday && level === "board" && /^Shopping \d+ things?$/.test(lines[0] ?? "") && lines.length === 4 && lines.includes("Camping trip 30 things") && !lines.some((l) => /^Garden/.test(l)) && moreLine.join() === "And 2 more lists", `${lines.join(" / ")} / ${moreLine.join()}`);
  check("Lists puts nothing on the painting by itself", !Object.keys((await t.state()).signals).some((k) => k.startsWith("lists.")));
  await t.shot("wall-today");
  await summary.click();
  const fromToday = (await waitPlace("applet")) && await t.waitFor(() => window.__shell.state().focus === "lists", null, 5000);
  await app.locator("#name").waitFor();
  await t.settle();
  const backSays = await wall.locator("#home").textContent();
  await wall.click("#home");
  const backToToday = await waitPlace("today");
  check("touching the card opens Lists, and the wall's back button says ‹ Today and goes there", fromToday && backSays === "‹ Today" && backToToday, `opened ${fromToday}; back says ${backSays}; went to Today ${backToToday}`);
  await t.home();
  await phone.click("#home");
  await phone.waitForFunction(() => window.__phone.place() === "home");
  const psummary = phone.locator('#today-board [data-card="lists.summary"]');
  const plines = await psummary.waitFor({ timeout: 5000 }).then(async () => (await psummary.locator(".row").allInnerTexts()).map((r) => r.replace(/\s+/g, " ").trim()), () => []);
  check("Today on the phone shows the same lines", plines.join() === lines.join(), plines.join(" / "));
  await t.shot("phone-today", phone);
  await psummary.click();
  await papp.locator("#switch-name").waitFor();
  check("and touching it there opens Lists at /a/lists", new URL(phone.url()).pathname === "/a/lists");

  // ---- the grown-ups' PIN: Lists marks nothing for grown-ups, so with a PIN set nothing in it asks ------------------
  await t.call("lock.setPin", { pin: "4821" });
  await t.call("lock.close");
  await t.openApplet("lists");
  await wallList("Shopping");
  // Hold the add on its way to the home, then tick the new row while it is still local.
  const addingButter = (req) => req.url().endsWith("/api/call") && req.postDataJSON()?.method === "records.add"
    && req.postDataJSON().params.data.text === "Butter";
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const delay = async (route) => {
    if (addingButter(route.request())) await held;
    await route.continue();
  };
  await wall.route("**/api/call", delay);
  const butter = app.getByRole("checkbox", { name: "Butter" });
  try {
    await Promise.all([
      wall.waitForRequest(addingButter, { timeout: 5000 }),
      app.locator("#chips").getByRole("button", { name: "Butter", exact: true }).click(),
    ]);
    await butter.click();
    const beforeSave = await app.locator("body").evaluate(() => window.Meadow.records("item").list());
    check("a quick tick shows immediately while the new grocery is still on its way",
      !beforeSave.some((i) => i.data.text === "Butter") && await butter.getAttribute("aria-checked") === "true");
  } finally { release(); }
  const butterSaved = await waitRecs(t, "item", (r) => r.some((i) => i.data.text === "Butter" && i.data.done));
  await wall.unroute("**/api/call", delay);
  check("a new shopping item stays ticked through the background refresh with a PIN set",
    butterSaved && await butter.getAttribute("aria-checked") === "true" && await app.locator("#wrong").isHidden());
  await app.getByRole("button", { name: /^Clear/ }).click();
  const wallDid = await waitRecs(t, "item", (r) => !r.some((i) => i.data.text === "Butter"));
  await phoneList("Party");
  await field.fill("Candles");
  await field.press("Enter");
  await papp.getByRole("button", { name: "Candles" }).click();
  await papp.locator("#item-remove").click();
  const phoneDid = await waitRecs(t, "item", (r) => r.some((i) => i.data.text === "Balloons") && !r.some((i) => i.data.text === "Candles"));
  const lock = (await t.state()).lock;
  check("with a PIN set, adding, ticking, clearing and removing in Lists never brings up the number pad, on the wall or a shared phone", lock.pin && wallDid && phoneDid && (await pads()) === 0, JSON.stringify({ pin: lock.pin, wallDid, phoneDid }));
  await t.call("test.forgetPin");
  await phoneList("Shopping");

  // ---- 7. the brain restarts; everything is still there --------------------------------------------------------------
  const saved = async () => JSON.stringify(await Promise.all(["list", "item", "usual"].map(async (k) => (await recs(k)).map((r) => [r.id, r.data]))));
  await t.home();
  // What is saved, once nothing is still on its way from the screens (the same twice, a moment apart).
  let before = await saved();
  for (let i = 0, again; i < 10 && before !== (again = await new Promise((ok) => setTimeout(ok, 300)).then(saved)); i++) before = again;
  await phone.evaluate(() => { window.__beforeRestart = true; });
  const bootWas = (await t.state()).boot;
  await t.brain.restart();
  await t.openWall();
  const after = await saved();
  const at = [...before].findIndex((c, i) => c !== after[i]);
  await t.openApplet("lists");
  await app.locator("#name", { hasText: "Shopping" }).waitFor({ timeout: 5000 });
  const kept = await app.getByRole("checkbox", { name: "Bread" }).waitFor({ timeout: 5000 }).then(() => 1, () => 0);
  // The phone open on Lists does not reload when the brain is back (that would lose what someone is typing): it hears
  // the new brain, stays on the same page and stays on Lists.
  const phoneBack = await phone.waitForFunction((b) => window.__beforeRestart === true && window.__phone?.state()?.boot !== b && document.getElementById("lost").hidden, bootWas, { timeout: 30_000 }).then(() => true, () => false);
  await papp.locator("#switch-name", { hasText: "Shopping" }).waitFor({ timeout: 10_000 });
  check("7. the brain restarts; everything is still there, and the phone stays on Lists", before === after && kept === 1 && phoneBack && new URL(phone.url()).pathname === "/a/lists", `${before.length} bytes before, ${after.length} after${before === after ? "" : ` (they part at ${at}: ${before.slice(at - 60, at + 40)} | ${after.slice(at - 60, at + 40)})`}; Bread on the wall ${kept}; the phone heard the new brain without reloading ${phoneBack}, at ${new URL(phone.url()).pathname}`);

  // ---- Should: show a list on the wall today, until midnight -------------------------------------------------------
  // Camping trip is shown; then the phone goes back to Shopping, so the card (not the list open last) says which.
  await t.setTime(10, 0); // daytime: in quiet hours only the painting shows
  await phoneList("Camping trip");
  await papp.locator("#options").click();
  await papp.locator("#opt-pin").click();
  await phoneList("Shopping");
  await t.home();
  const pinnedSignal = await t.waitFor(() => window.__shell.state().signals["lists.pinned"]?.level === "today", null, 5000);
  let family = false;
  for (let i = 0; i < 8 && !family; i++) {
    family = (await t.state()).pick.slide === "family" && (await t.state()).pick.cards.some((c) => c.card === "lists.pinned");
    if (!family) await t.advance();
  }
  const card = wall.locator('#cards [data-card="lists.pinned"]');
  const shown = await card.waitFor({ timeout: 5000 }).then(() => card.evaluate((n) => ({ role: n.getAttribute("role"), open: n.dataset.open, view: n.dataset.view, buttons: n.querySelectorAll("button").length, text: n.innerText.replace(/\s+/g, " ") })), () => null);
  check("Show on the wall today puts the list on the painting", pinnedSignal && family && /Camping trip/i.test(shown?.text ?? "") && /30 things/.test(shown?.text ?? "") && /Tent · Sleeping bags · Head torches · Water jugs · Camp stove/.test(shown?.text ?? ""), JSON.stringify(shown));
  check("on the painting it is one button, with no button row of its own", shown?.role === "button" && shown.buttons === 0 && shown.open === "lists" && shown.view === "pinned");
  await t.shot("wall-pinned");
  await card.click();
  const fromCard = (await waitPlace("applet")) && await app.locator("#name", { hasText: "Camping trip" }).waitFor({ timeout: 5000 }).then(() => true, () => false);
  check("touching it opens Lists at that list, and the back button says ‹ Meadow", fromCard && (await wall.locator("#home").textContent()) === "‹ Meadow");
  await shotWall("wall-from-card");
  await t.home();
  check("and back goes to the painting", (await place()) === "meadow");
  await t.setTime(0, 5, 1);
  const offAtMidnight = await t.waitFor(() => !window.__shell.state().signals["lists.pinned"], null, 5000);
  check("it comes down at midnight", offAtMidnight);

  // ---- unseen: closed everywhere, Lists is loaded unseen when what it said runs out, and changes nothing ---------
  await phone.goto(PHONE); // the phone's Home, fresh: no Lists page kept on it
  await pready();
  await t.openWall(); // a fresh wall page: no Lists page kept on it either
  await t.waitFor(() => !window.__shell.host().unseen, null, 20_000);
  const loadedAtStart = await wall.evaluate(() => Boolean(window.__shell.host().lastUnseen.lists));
  const revs = JSON.stringify((await t.state()).recordRevs.lists);
  await t.setTime(9, 0, 1); // the next morning: what Lists handed in ran out at midnight
  if (loadedAtStart) await t.openWall(); // (each applet is loaded unseen at most once a minute per page)
  const refreshed = await t.waitFor(() => Boolean(window.__shell.host().lastUnseen.lists) && window.__shell.host().unseen !== "lists" && !window.__shell.state().stale.includes("lists"), null, 30_000);
  const s9 = await t.state();
  const line = s9.today.sections.find((x) => x.applet === "lists")?.cards.find((c) => c.card === "lists.summary");
  check("closed on every screen, Lists is loaded unseen the next morning and hands in Today's lines without changing anything",
    refreshed && line?.current === true && line.from >= s9.now - 120_000 && JSON.stringify(s9.recordRevs.lists) === revs && !s9.focus && (await wall.evaluate(() => document.getElementById("applet").hidden)),
    `refreshed ${refreshed}; line from ${line ? new Date(line.from).toISOString() : "none"}; revs ${revs} → ${JSON.stringify(s9.recordRevs.lists)}`);

  // ---- tidying: ticked things more than seven days old go when Lists is next opened ------------------------------
  const tickedBefore = (await recs("item")).filter((i) => i.data.done).length;
  await t.setTime(10, 0, 8);
  await t.openApplet("lists");
  const tidied = await waitRecs(t, "item", (r) => !r.some((i) => i.data.done));
  check("ticked things more than seven days old are tidied away when Lists is opened", tickedBefore > 0 && tidied, `${tickedBefore} ticked before`);
  await t.home();

  // ---- 8. no file in src/core changed for Lists ------------------------------------------------------------------------
  // Compare changes with their parent. The opening snapshot has no parent.
  if (git("rev-parse", "--is-shallow-repository").trim() !== "false") throw Error("Check Lists in a full Git clone.");
  const mine = git("log", "--format=%H", "--", "src/extensions/applets/lists", "tests/lists.e2e.mjs").split("\n").filter(Boolean);
  const touched = mine.flatMap((c) => git("diff-tree", "-r", "--no-commit-id", "--name-only", c, "--", "src/core").split("\n")).filter(Boolean);
  check("8. no file in src/core/ changed for Lists", mine.length > 0 && touched.length === 0, `${mine.length} commits looked at${touched.length ? `; ${touched.join(", ")}` : ""}`);

  // Not counted: a refused request (the browser logs every 4xx), the brain's own restart above, and a page handing in
  // a list for a day the test clock has just jumped past (it is asked again at once).
  const pageErrors = t.errors.filter((e) => !/status of 4\d\d|ERR_CONNECTION_RESET|ERR_CONNECTION_REFUSED|ERR_INCOMPLETE_CHUNKED_ENCODING|goodUntil is already past/.test(e));
  check("no errors on the wall or the phone", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
});

/** Wait until the applet's records of a kind pass a test (the brain's own answer, not the screen's). */
async function waitRecs(t, kind, ok, timeout = 4000) {
  const end = Date.now() + timeout;
  for (;;) {
    const r = (await t.call("records.list", { kind }, { as: "applet:lists" })).records;
    if (await ok(r)) return true;
    if (Date.now() > end) return false;
    await new Promise((res) => setTimeout(res, 100));
  }
}

function git(...args) {
  return execFileSync("git", args, { cwd: REPO, encoding: "utf8" });
}
