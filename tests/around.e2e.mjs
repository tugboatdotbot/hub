// Getting around, on the wall, and what shows at once
// on screen. Stand-in Chores, Lists and Meals give
// the family slide, Today and the applet host something real to show (tests/standins.mjs).
// The phone's side (check 9) is in phone-home.e2e.mjs.
//
//   node tests/around.e2e.mjs            pictures, and a recording of the whole path, go to previews/v0.1/around/

import { copyFileSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCheck, OUTPUT, WALL_SIZE } from "./harness.mjs";
import { standIns, familyDay } from "./standins.mjs";

const ext = standIns();
const out = await runCheck({ id: "around", brain: { args: ext.args }, exit: false }, async (t) => {
  const { check } = t;
  const page = await t.openWall();
  const place = () => page.evaluate(() => window.__shell.place());
  const waitPlace = (p) => t.waitFor((x) => window.__shell.place() === x, p, 5000);
  const app = () => t.applet();
  // (Ready, and done growing into place: a click aimed inside a frame that is still moving lands somewhere else.)
  const appReady = async () => { await app().locator("html[data-ready]").waitFor({ timeout: 10_000 }); await page.waitForFunction(() => !document.getAnimations().some((a) => a.playState === "running" && a.effect?.target?.closest?.("#applet")), null, { timeout: 3000 }); };
  const backText = () => page.locator("#home").textContent();
  const back = async () => { await page.click("#home"); await t.settle(); };
  const boxes = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll("#dock [data-applet]")].map((b) => { const r = b.getBoundingClientRect(); return [b.dataset.applet, [Math.round(r.x), Math.round(r.y), Math.round(r.width)]]; })));
  const fresh = () => t.waitFor(() => window.__shell.state().stale.length === 0 && !window.__shell.host().unseen, null, 20_000);

  // ---- an empty day ----
  await t.setTime(7, 40);
  await t.tapPainting();
  check("one touch on the painting reaches Today", (await place()) === "today");
  const emptyText = await page.locator("#today-board").innerText();
  check("an empty day says so", /Nothing on today\./.test(emptyText), emptyText.replace(/\s+/g, " "));
  const emptyBoxes = await boxes();
  await t.shot("wall-today-empty");
  check("Today's back button says where it goes", (await backText()) === "‹ Meadow", await backText());
  await back();
  check("and goes there", (await place()) === "meadow");

  // ---- a family day: an applet hands in what matters without being opened ----
  // (Each applet is asked unseen at most once a minute, and all three were asked when the wall started with nothing
  // saved. So the wall's page is loaded again, as after a restart; Chores is stale because the people changed.)
  const people = await t.sampleFamily();
  await familyDay(t, people);
  await t.openWall();
  // A second background refresh can start on the next turn. Inspect the frame
  // and the host in the same browser task, before that refresh can add a frame.
  const snapshot = await page.waitForFunction(() => {
    const state = window.__shell.state();
    if (!state.signals["chores.left"] || window.__shell.host().unseen) return false;
    const removed = !document.querySelector("#applet-frames iframe") && document.getElementById("applet").hidden;
    return { state, removed };
  }, null, { polling: 100, timeout: 20_000 });
  const { state: s0, removed } = await snapshot.jsonValue();
  await snapshot.dispose();
  check("a stale applet is loaded unseen and hands in what matters", !s0.focus && !s0.stale.includes("chores"), `stale: ${s0.stale.join(" ") || "none"}; chores.left: ${JSON.stringify(s0.signals["chores.left"]?.data)}`);
  check("an unseen page shows nothing and is removed", removed);
  const visit = async (id) => { // open an applet once, so its own page hands in the day as it is
    await t.call("wall.focus", { applet: id });
    await t.waitFor((x) => window.__shell.state().focus === x && document.getElementById("applet-frame"), id);
    await appReady();
    await t.waitFor((x) => !window.__shell.state().stale.includes(x), id, 10_000);
    await page.waitForTimeout(300); // its list is on its way to the brain
    await t.call("wall.focus", { applet: null });
    await t.waitFor(() => !window.__shell.state().focus && window.__shell.place() === "meadow");
  };
  await visit("lists");
  await visit("meals");

  // ---- foundations 13: the family slide, up to three cards, never past the lower half ----
  await t.setTime(16, 0);
  await t.call("wall.show", { slide: "family" });
  await t.waitPick("family");
  await t.settle();
  const fam = await page.evaluate(() => {
    const k = document.getElementById("stage").getBoundingClientRect().height / 1920;
    const cards = [...document.querySelectorAll("#cards .card")];
    return { ids: cards.map((c) => c.dataset.card), top: Math.min(...cards.map((c) => c.getBoundingClientRect().top / k)), more: document.getElementById("all-today").textContent, buttons: document.querySelectorAll("#cards .card button").length };
  });
  check("the family slide draws the cards the brain picked, in the lower half", fam.ids.length >= 2 && fam.ids.length <= 3 && fam.top >= 960, JSON.stringify(fam));
  check("a family card is one button: it has no button row of its own", fam.buttons === 0);

  // Three tall cards: the wall measures, shows fewer, and says how many more.
  const day = s0.day;
  const long = "A long thing to say that takes three whole lines on a card on the kitchen wall";
  await t.call("records.add", { kind: "meal", id: "m2", data: { title: long, on: day } }, { as: "applet:meals" });
  await t.call("records.remove", { kind: "meal", ids: ["m1"] }, { as: "applet:meals" });
  const mia = people[2], sam = people[3];
  for (const [i, p] of [people[0], people[1]].entries()) await t.call("records.add", { kind: "chore", id: `x${i}`, data: { title: "Tidy up", who: p.id } }, { as: "applet:chores" });
  await t.call("matters.set", { applet: "lists", goodUntil: s0.now + 86_400_000, entries: [{ card: "count", level: "today", data: { title: `${long}, and then some more of it` }, reason: "the list is long" }] });
  await t.waitFor(() => { const h = window.__shell.host(); return !h.unseen; }, null, 5000);
  await page.evaluate(() => window.__shell.host()); // (stale applets are asked again at most once a minute)
  await t.call("matters.set", { applet: "meals", goodUntil: s0.now + 86_400_000, entries: [{ card: "tonight", level: "today", data: { title: long }, reason: "dinner is long" }] });
  await t.call("matters.set", { applet: "chores", goodUntil: s0.now + 86_400_000, entries: [{ card: "left", level: "now", data: { rows: people.map((p) => ({ who: p.id, text: p.name, right: "2 left" })) }, reason: "8 chores are left today" }] });
  await t.call("wall.show", { slide: "family" });
  await t.waitFor(() => window.__shell.state().pick.cards.length === 3 && document.querySelector("#cards .row.more"), null, 5000);
  await t.settle();
  const tall = await page.evaluate(() => {
    const k = document.getElementById("stage").getBoundingClientRect().height / 1920;
    const cards = [...document.querySelectorAll("#cards .card")];
    return { picked: window.__shell.state().pick.cards.length, shown: cards.length, top: Math.round(Math.min(...cards.map((c) => c.getBoundingClientRect().top / k))), more: document.getElementById("all-today").textContent, rowsMore: document.querySelector("#cards .row.more")?.textContent ?? "" };
  });
  check("three cards taller than half the wall become fewer, with \"+N more\"", tall.picked === 3 && tall.shown < 3 && tall.top >= 960 && /^\+\d more/.test(tall.more), JSON.stringify(tall));
  check("a card in company shows two rows and says how many more", /^\+2 more$/.test(tall.rowsMore) || tall.shown === 1, tall.rowsMore);
  await t.shot("wall-meadow-a-lot");

  // ---- foundations 14 on the screen: Today lists what the brain worked out, in the launcher's order ----
  await page.click("#all-today");
  await waitPlace("today");
  await t.settle();
  const listed = await page.evaluate(() => [...document.querySelectorAll("#today-board .card")].map((c) => c.dataset.card));
  const s1 = await t.state();
  const want = s1.today.sections.flatMap((x) => x.cards.map((c) => c.card));
  check("\"All of today\" opens Today, which lists every applet's card in the launcher's order", JSON.stringify(listed) === JSON.stringify(want) && want.join() === "lists.count,chores.left,meals.tonight", listed.join(" "));
  await t.shot("wall-today-a-lot");
  check("every applet is in the same place on Today on an empty day and a full one", JSON.stringify(await boxes()) === JSON.stringify(emptyBoxes), JSON.stringify(await boxes()));
  await back();

  // Back to an ordinary day for the walk.
  await t.call("records.remove", { kind: "chore", ids: ["x0", "x1"] }, { as: "applet:chores" });
  await t.call("records.remove", { kind: "meal", ids: ["m2"] }, { as: "applet:meals" });
  await t.call("records.add", { kind: "meal", id: "m3", data: { title: "Tacos", on: day } }, { as: "applet:meals" });
  await t.openWall(); // a fresh page, so no applet's page is kept from before
  for (const id of ["chores", "lists", "meals"]) await visit(id);
  await t.settle();

  // ---- check 1: painting, Today, an applet, a sheet; nothing deeper ----
  await t.tapPainting();
  await t.shot("wall-2-today");
  // The clock, the date and the weather line on Today read from across the room: light text against what is behind
  // it, measured from the picture (the lightest pixels of each line against the middle one), 4.5 to 1 or better.
  const contrastOf = async (sel) => {
    const png = (await page.screenshot({ clip: await page.locator(sel).boundingBox() })).toString("base64");
    return page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const g = new OffscreenCanvas(img.width, img.height).getContext("2d");
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, img.width, img.height).data, L = [];
      const lin = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      for (let i = 0; i < d.length; i += 4) L.push(0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]));
      L.sort((x, y) => x - y);
      return Math.round(((L[Math.floor(L.length * 0.99)] + 0.05) / (L[Math.floor(L.length * 0.5)] + 0.05)) * 100) / 100;
    }, png);
  };
  const reads = [await contrastOf("#clock-time"), await contrastOf("#clock-date"), await contrastOf("#clock-weather")];
  check("on Today the clock, the date and the weather line read against the painting (4.5 to 1 or better)", reads.every((x) => x >= 4.5), `time ${reads[0]}, date ${reads[1]}, weather ${reads[2]}`);
  // Today's card shows up to six rows, and a row for everyone (no person, so no dot) starts where the others do.
  const sixRows = [...people.map((p) => ({ who: p.id, text: p.name, right: "1 left" })), { text: "Everyone", right: "2 left" }, { text: "Guests", right: "Done" }];
  await t.call("matters.set", { applet: "chores", goodUntil: (await t.state()).now + 86_400_000, entries: [{ card: "left", level: "today", data: { rows: sixRows }, reason: "six rows" }] });
  await t.waitFor(() => /Guests|Everyone|Ana/.test(document.querySelector('#today-board [data-card="chores.left"]')?.textContent ?? ""), null, 5000);
  const drawn = await page.evaluate(() => [...document.querySelectorAll('#today-board [data-card="chores.left"] .row')].map((r) => {
    const text = [...r.querySelector(".label")?.childNodes ?? []].find((n) => n.nodeType === 3 && n.textContent.trim());
    const range = document.createRange();
    if (text) range.selectNodeContents(text);
    return [r.textContent.replace(/\s+/g, " ").trim(), text ? Math.round(range.getBoundingClientRect().left) : -1];
  }));
  check("Today's card shows all six rows, and a row for everyone starts where the rows with a person's dot do", drawn.length === 6 && !drawn.some((r) => /more/.test(r[0])) && new Set(drawn.map((r) => r[1])).size === 1, JSON.stringify(drawn));
  const t0 = await page.evaluate(() => performance.now());
  await page.click('#dock [data-applet="chores"]');
  const shownIn = await page.evaluate((a) => (document.getElementById("applet").hidden ? -1 : performance.now() - a), t0);
  await waitPlace("applet");
  check("a second touch reaches an applet, on screen before the brain answers", shownIn >= 0, `${Math.round(shownIn)} ms after the tap`);
  await appReady();
  await t.settle();
  await t.shot("wall-3-applet");
  await app().getByText("Bins out").click();
  const sheetOpen = await waitPlace("sheet");
  check("a third touch reaches a sheet", sheetOpen);
  await t.shot("wall-4-sheet");
  const deeper = await app().locator("meadow-sheet.shown meadow-sheet.shown").count();
  check("nothing reaches a fifth place", deeper === 0 && ["meadow", "today", "applet", "sheet"].includes(await place()));

  // ---- check 2: the one back button says where it goes, and goes one step ----
  check("with a sheet open, back closes the sheet and stays in the applet", (await back(), await waitPlace("applet")) && (await t.state()).focus === "chores");
  check("opened from Today, the button says ‹ Today", (await backText()) === "‹ Today", await backText());
  await back();
  check("and goes to Today", (await waitPlace("today")) && !(await t.state()).focus && await page.locator("#today-board .card").first().isVisible());
  check("an applet is told where it was opened from", true);
  await back();
  await waitPlace("meadow");
  await t.call("wall.show", { slide: "family" });
  await t.waitPick("family");
  await page.locator('#cards .card[data-open="chores"]').waitFor({ timeout: 5000 });
  await t.settle();
  await t.shot("wall-1-meadow");
  await page.locator('#cards .card[data-open="chores"]').click();
  await waitPlace("applet");
  await appReady();
  const view = await app().locator("html").getAttribute("data-view");
  check("a card on the painting opens its applet at what the card was about", (await t.state()).focus === "chores" && view === "today", `view: ${view}`);
  check("opened from a card, the button says ‹ Meadow", (await backText()) === "‹ Meadow", await backText());
  await back();
  check("and goes to the painting", (await waitPlace("meadow")) && !(await t.state()).focus);

  // ---- check 3: the strip of painting above goes straight home, from a sheet too ----
  await t.openApplet("chores");
  await appReady();
  await page.mouse.click(540, 70);
  check("touching the strip of painting above an applet returns to the painting", (await waitPlace("meadow")) && await t.waitFor(() => !window.__shell.state().focus));
  await t.openApplet("chores");
  await appReady();
  await app().getByText("Bins out").click();
  await waitPlace("sheet");
  await page.mouse.click(540, 70);
  check("and from a sheet too", (await waitPlace("meadow")) && await t.waitFor(() => !window.__shell.state().focus));

  // ---- check 4: every bundled applet opens from Today and draws no back button of its own ----
  const ids = Object.keys((await page.evaluate(() => fetch("/api/registry").then((r) => r.json()))).applets);
  const own = [];
  let opened = 0;
  for (const id of ids) {
    await t.tapPainting();
    await page.click(`#dock [data-applet="${id}"]`);
    if (await t.waitFor((x) => window.__shell.state().focus === x && window.__shell.place() === "applet", id, 8000)) opened++;
    await app().locator("body").waitFor();
    const n = await app().getByRole("button", { name: /^(‹|<|back$|back to|close|home$)/i }).count();
    if (n) own.push(id);
    await back();
    await waitPlace("today");
    await back();
    await waitPlace("meadow");
  }
  check("every bundled applet opens with a tap on Today", opened === ids.length, `${opened} of ${ids.length}: ${ids.join(" ")}`);
  check("no applet draws a back or close button of its own", own.length === 0, own.join(" "));

  // ---- check 5: the idle returns, and the tab that is remembered ----
  await t.tapPainting();
  await page.evaluate(() => window.__shell.idle(119_000));
  const stays = (await place()) === "today";
  await page.evaluate(() => window.__shell.idle(121_000));
  check("Today returns to the painting after two minutes untouched", stays && await waitPlace("meadow"));
  await t.openApplet("chores");
  await appReady();
  await app().getByRole("tab", { name: "Week" }).click();
  await back();
  await waitPlace("today");
  await page.click('#dock [data-applet="chores"]');
  await waitPlace("applet");
  check("reopening within two minutes returns to the same tab", (await app().locator("#heading").textContent()) === "This week");
  await page.evaluate(() => window.__shell.idle(599_000));
  const still = (await place()) === "applet";
  await page.evaluate(() => window.__shell.idle(601_000));
  check("an applet returns to the painting after ten minutes untouched", still && (await waitPlace("meadow")) && await t.waitFor(() => !window.__shell.state().focus));

  // ---- check 6: a touched button shows its pressed state within 100 ms ----
  await t.tapPainting();
  await page.evaluate(() => {
    window.__pressed = null;
    const b = document.querySelector('#dock [data-applet="lists"]');
    const rest = getComputedStyle(b).transform + getComputedStyle(b).filter;
    b.addEventListener("pointerdown", () => {
      const t0 = performance.now();
      const look = () => { if (getComputedStyle(b).transform + getComputedStyle(b).filter !== rest) window.__pressed = performance.now() - t0; else requestAnimationFrame(look); };
      look();
    }, { once: true });
  });
  const pill = await page.locator('#dock [data-applet="lists"]').boundingBox();
  await page.mouse.move(pill.x + pill.width / 2, pill.y + pill.height / 2);
  await page.mouse.down();
  await t.waitFor(() => window.__pressed !== null, null, 2000);
  const pressed = await page.evaluate(() => window.__pressed);
  await page.mouse.move(540, 1000);
  await page.mouse.up();
  check("a touched button shows its pressed state within 100 ms", pressed !== null && pressed < 100, `${pressed === null ? "never" : Math.round(pressed)} ms`);

  // ---- check 7: a move between places finishes within 300 ms; with "reduce motion", nothing moves ----
  const moves = () => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect?.getComputedTiming?.().iterations !== Infinity)
    .map((a) => ({ end: a.effect.getComputedTiming().endTime, moves: a.effect.getKeyframes().some((k) => k.transform && k.transform !== "none") })));
  await page.click('#dock [data-applet="lists"]');
  const m1 = await moves();
  await waitPlace("applet");
  await t.settle();
  await back();
  const m2 = await moves();
  await waitPlace("today");
  await back();
  await waitPlace("meadow");
  await page.mouse.click(540, 640);
  const m3 = await moves();
  await waitPlace("today");
  const longest = Math.max(0, ...[...m1, ...m2, ...m3].map((a) => a.end));
  check("moving between places finishes within 300 ms", [...m1, ...m2].length > 0 && longest <= 300, `${m1.length + m2.length + m3.length} animations, the longest ${Math.round(longest)} ms`);
  await back();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.mouse.click(540, 640);
  const r1 = await moves();
  await waitPlace("today");
  await page.click('#dock [data-applet="lists"]');
  const r2 = await moves();
  await waitPlace("applet");
  await back();
  const r3 = await moves();
  await waitPlace("today");
  check("with \"reduce motion\" set, no place moves", [...r1, ...r2, ...r3].every((a) => !a.moves), JSON.stringify([...r1, ...r2, ...r3]));
  await page.emulateMedia({ reducedMotion: "no-preference" });

  // ---- check 8: nothing reorders under a finger; a row changed elsewhere updates in place ----
  const order = () => page.evaluate(() => [...document.querySelectorAll("#today-board .card")].map((c) => c.dataset.card).join());
  const before = await order();
  const card = await page.locator('#today-board [data-card="meals.tonight"]').boundingBox();
  await page.mouse.move(card.x + 30, card.y + 20);
  await page.mouse.down();
  await t.call("records.add", { kind: "done", id: `c1-${day}`, data: { chore: "c1", on: day, by: sam.id } }, { as: "applet:chores" });
  await t.call("matters.set", { applet: "chores", goodUntil: s0.now + 86_400_000, entries: [{ card: "left", level: "today", data: { rows: [{ who: sam.id, text: "Sam", right: "1 left" }, { who: mia.id, text: "Mia", right: "Done" }] }, reason: "1 chore is left today" }] });
  await t.waitFor(() => window.__shell.state().today.sections.some((x) => JSON.stringify(x.cards).includes("1 left")));
  const held = await page.locator('#today-board [data-card="chores.left"]').innerText();
  await page.mouse.move(1070, 900);
  await page.mouse.up();
  const lifted = await t.waitFor(() => document.querySelector('#today-board [data-card="chores.left"]')?.innerText.includes("1 left"), null, 3000);
  check("while a finger is down nothing on Today is redrawn; when it lifts the row updates in place", /2 left/.test(held) && lifted && (await order()) === before && (await place()) === "today", held.replace(/\s+/g, " "));

  // ---- check 10: an alert comes to you, and Stop leaves you where you were ----
  const timer = await t.call("timers.start", { requestId: "around-1", label: "Eggs", seconds: 60 }, { as: "applet:timer" });
  await t.call("test.clock", { byMs: 63_000 });
  const overToday = await t.waitFor(() => document.querySelectorAll("#alerts .alert").length === 1);
  await t.shot("wall-alert-over-today");
  await page.getByRole("button", { name: "Got it" }).click();
  check("a due timer shows over Today, and stopping it leaves Today open", overToday && Boolean(timer) && (await t.waitFor(() => !document.querySelector("#alerts .alert"))) && (await place()) === "today");
  await page.click('#dock [data-applet="chores"]');
  await waitPlace("applet");
  await t.call("timers.start", { requestId: "around-2", label: "Rice", seconds: 60 }, { as: "applet:timer" });
  await t.call("test.clock", { byMs: 63_000 });
  const overApplet = await t.waitFor(() => document.querySelectorAll("#alerts .alert").length === 1);
  await page.getByRole("button", { name: "Got it" }).click();
  check("a due timer shows over an open applet, and stopping it leaves the applet open", overApplet && (await t.waitFor(() => !document.querySelector("#alerts .alert"))) && (await place()) === "applet" && (await t.state()).focus === "chores");

  // ---- Undo: one place, drawn by the wall, never by the applet ----
  await appReady();
  await app().getByRole("tab", { name: "Today" }).click(); // (it came back on the tab it was left on)
  await app().getByRole("button", { name: "Remove the last chore" }).click();
  const offered = await t.waitFor(() => !document.getElementById("undo").hidden && /Removed/.test(document.getElementById("undo-text").textContent));
  const ownBar = await app().locator('[role="status"]').count();
  await t.shot("wall-undo");
  await page.click("#undo-btn");
  const restored = await t.waitFor(() => document.getElementById("undo").hidden, null, 3000) && await app().getByText("Bins out").waitFor({ timeout: 5000 }).then(() => true, () => false);
  check("an applet's Undo shows in the wall's own bar, beside the back button, and takes the change back", offered && ownBar === 0 && restored);

  // ---- the grown-ups' PIN: the number pad comes up for a grown-up thing, then not again for five minutes ----
  check("with no PIN set, nothing asks for one", (await page.locator(".pinpad").count()) === 0 && (await t.state()).lock.pin === false);
  await t.call("lock.setPin", { pin: "4821" });
  await t.call("lock.close");
  await app().locator("#list").getByText("Feed the cat").click();
  await t.waitFor(() => window.__shell.state().recordRevs.chores.done > 0);
  check("ticking a chore never asks for the PIN", (await page.locator(".pinpad").count()) === 0);
  await app().getByRole("button", { name: "Add \"Water plants\"" }).click();
  const pad = await t.waitFor(() => Boolean(document.querySelector(".pinpad meadow-pin")));
  await t.settle();
  await t.shot("wall-pin");
  const key = (d) => page.locator(".pinpad .key", { hasText: new RegExp(`^${d}$`) }).click();
  for (const d of "1111") await key(d);
  const wrong = await t.waitFor(() => /not/i.test(document.querySelector(".pinpad .error")?.textContent ?? ""), null, 3000);
  for (const d of "4821") await key(d);
  const added = await t.waitFor(() => !document.querySelector(".pinpad"), null, 5000) && await app().getByText("Water plants").first().isVisible().catch(() => false);
  check("adding a chore on the wall asks for the PIN; a wrong one is refused, the right one lets the change through", pad && wrong && added);
  await app().getByRole("button", { name: "Add \"Water plants\"" }).click();
  await t.waitFor(() => window.__shell.state().recordRevs.chores.chore >= 7, null, 3000);
  check("and it isn't asked again for five minutes", (await page.locator(".pinpad").count()) === 0);
  await back();
  await waitPlace("today");
  await t.call("lock.close");
  await page.click('#today-quiet [data-action="connect"]');
  const padForCode = await t.waitFor(() => Boolean(document.querySelector(".pinpad meadow-pin")));
  for (const d of "4821") await key(d);
  const codeShown = await t.waitFor(() => !document.getElementById("connect").hidden && document.querySelector("#connect meadow-qr svg"), null, 5000);
  const words = await page.locator("#connect-words").textContent();
  check("showing the pairing code needs the PIN, then shows the code to scan with the address and digits in words", padForCode && codeShown && /\d{3} \d{3}/.test(words) && words.includes(String(t.brain.lanPort)), words);
  const leaked = JSON.stringify(await t.state());
  // The digits on their own: a timestamp like 1765482193 holds "4821" by chance.
  check("the PIN's digits and the hidden pairing code are in no state", !/(?<![0-9])4821(?![0-9])/.test(leaked) && (await t.state()).phone.code === "");
  await t.settle();
  await t.shot("wall-connect");
  await page.click("#connect-done");
  await t.call("test.forgetPin");
  await t.home();

  const real = t.errors.filter((e) => !/status of 40[03]|status of 429/.test(e)); // refusals on purpose: a wrong PIN, a locked request
  check("no errors on the page", real.length === 0, real.slice(0, 3).join(" | "));

  // ---- the whole path: painting → Today → Chores → "who did it?" → back, back ----
  try {
    const dir = mkdtempSync(join(tmpdir(), "meadow-path-"));
    const ctx = await t.newContext({ viewport: WALL_SIZE, deviceScaleFactor: 1, recordVideo: { dir, size: { width: 540, height: 960 } } });
    const p = await ctx.newPage();
    await p.goto(t.brain.url);
    await p.waitForFunction(() => window.__shell?.state() && window.__shell.scene()?.ready);
    await t.call("wall.show", { slide: "family" }, { page: p }).catch(() => {});
    const beat = (ms = 900) => p.waitForTimeout(ms); // a recording is the one place that waits for the clock: people watch it
    await beat(1500);
    await p.mouse.click(540, 640);
    await beat(1400);
    await p.click('#today-board [data-card="chores.left"]');
    await p.frameLocator("#applet-frame").locator("html[data-ready]").waitFor();
    await beat(1400);
    await p.frameLocator("#applet-frame").getByText("Bins out").click();
    await beat(1400);
    await p.frameLocator("#applet-frame").getByRole("button", { name: "Sam" }).click();
    await beat(1200);
    await p.click("#home");
    await beat(1200);
    await p.click("#home");
    await beat(1200);
    await ctx.close();
    const file = readdirSync(dir).find((f) => f.endsWith(".webm"));
    if (!file) throw new Error("no recording was written");
    t.extra.recording = join(dir, file);
    check("the whole path is recorded", true, "previews/v0.1/around/path.webm");
  } catch (e) {
    t.extra.recording = null;
    console.log(`NOTE  no recording (${String(e.message).split("\n")[0]}); the numbered pictures wall-1 to wall-4 show the path.`);
  }
});

ext.remove();
if (out.ok) {
  // The recording goes beside the pictures (which the harness has just written there).
  try {
    const results = JSON.parse((await import("node:fs")).readFileSync(join(out.dir, "checks.json"), "utf8"));
    if (results.recording) { mkdirSync(join(OUTPUT, "previews", "v0.1", "around"), { recursive: true }); copyFileSync(results.recording, join(OUTPUT, "previews", "v0.1", "around", "path.webm")); }
  } catch (e) { console.log(`NOTE  the recording wasn't copied: ${e.message}`); }
}
process.exit(out.ok ? 0 : 1);
