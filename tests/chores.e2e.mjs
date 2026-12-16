// Chores, on the wall and on a paired phone.
// Run: node tests/chores.e2e.mjs. Pictures: previews/v0.1/chores/.
//
// Everything goes through the real pages: Chores opened from Today's button under the wall's own bar (its back
// button and name), the family card on the painting and Chores' lines on Today, a paired phone's page at /a/chores
// with its own bar and Undo, the wall loading Chores unseen to work its card out again, the grown-ups' number pad on
// a shared phone, and the real Stars counting what Chores ticked.

import { execFileSync } from "node:child_process";
import { runCheck, REPO } from "./harness.mjs";
import { events, totals } from "../src/extensions/applets/stars/count.js";

await runCheck({ id: "chores" }, async (t) => {
  const wall = await t.openWall();
  const PHONE = t.brain.phoneUrl;
  const fam = await t.sampleFamily(); // Ana, Dad, Mia, Sam
  const by = Object.fromEntries(fam.map((p) => [p.name, p]));
  const { Ana, Dad, Mia, Sam } = by;
  const as = { as: "applet:chores" };
  const add = (id, data) => t.call("records.add", { kind: "chore", id, data }, as);
  const s0 = await t.state();
  const addDays = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const weekday = (day) => new Date(`${day}T12:00:00Z`).getUTCDay();
  const nextOf = (from, wd) => { for (let i = 0; i < 7; i++) { const d = addDays(from, i); if (weekday(d) === wd) return d; } };
  const monday = nextOf(addDays(s0.day, 1), 1), tuesday = addDays(monday, 1), wednesday = addDays(monday, 2), thursday = addDays(monday, 3);

  /**
   * Wait until the wall isn't loading an applet unseen. A page loaded unseen hands in a list worked out from the day
   * it was told; moving the test clock days ahead while that list is on its way makes it arrive already past, and
   * the brain rightly refuses it. (A real clock never jumps days between a page's reckoning and the brain's.)
   */
  const quiet = () => t.waitFor(() => {
    const n = performance.now();
    if (window.__shell.host().unseen) { window.__quietSince = 0; return false; }
    window.__quietSince ||= n;
    return n - window.__quietSince > 300;
  }, null, 20_000);
  /** Set the wall's clock to a time on a day, and wait until the wall shows it. */
  async function clock(hhmm, day) {
    await quiet();
    await t.call("test.clock", { at: hhmm, day, tick: true });
    await t.waitFor(([d, hm]) => { const s = window.__shell.state(); if (s?.day !== d) return false; const n = new Date(s.now); return `${String(n.getHours()).padStart(2, "0")}:${String(n.getMinutes()).padStart(2, "0")}` === hm; }, [day, hhmm]);
  }
  const app = () => t.applet();
  const wallNow = async () => (await t.state()).now;
  /** Wait until nothing moves inside a frame (a sheet rising), then take the picture. */
  async function still(frame) {
    await frame.locator("body").evaluate(() => new Promise((ok) => {
      const end = Date.now() + 3000;
      const quiet = () => (Date.now() > end || document.getAnimations().every((a) => a.playState !== "running") ? setTimeout(ok, 80) : setTimeout(quiet, 30));
      setTimeout(quiet, 30);
    }), null, { timeout: 5000 }).catch(() => {});
  }
  async function shot(name, page = wall) {
    const open = page === wall ? (await t.state()).focus : await page.evaluate(() => window.__phone?.place?.() !== "home");
    if (open) await still(t.applet(page));
    await t.shot(name, page);
  }
  const signal = async () => (await t.state()).signals?.["chores.left"] ?? null;
  const doneRecords = async () => (await t.call("records.list", { kind: "done" }, as)).records;
  const doneFor = async (chore, ok = () => true) => { for (let i = 0; i < 50; i++) { const d = (await doneRecords()).find((r) => r.data.chore === chore && ok(r)); if (d) return d; await wall.waitForTimeout(100); } return null; };
  const counts = (frame) => frame.locator(".who-head").evaluateAll((hs) => hs.map((h) => `${h.querySelector(".name")?.textContent}|${h.querySelector(".count")?.textContent}`));
  /** Open Chores as a person does: touch the painting, then Chores on Today. */
  async function openChores() {
    await t.openApplet("chores");
    await app().locator("html[data-ready]").waitFor({ timeout: 30_000 }); // (with 2,000 ticks saved, a slow machine takes over ten seconds)
  }
  /** Open Chores on a paired phone: Home, then its row (the address becomes /a/chores). */
  async function phoneChores(page) {
    await page.waitForFunction(() => window.__phone?.ready, null, { timeout: 10_000 });
    if (await page.evaluate(() => window.__phone.place() !== "home")) { await page.click("#home"); await page.waitForFunction(() => window.__phone.place() === "home"); }
    await page.click('#applets [data-applet="chores"]');
    await t.applet(page).locator("html[data-ready]").waitFor({ timeout: 10_000 });
    return t.applet(page);
  }
  /** Nothing in the applet is cut off or under the screen's bar: the page itself never scrolls, its list ends inside it. */
  const fits = (frame) => frame.locator("body").evaluate(() => {
    const main = document.querySelector("main");
    const was = main.scrollTop;
    main.scrollTop = main.scrollHeight;
    const last = [...main.querySelectorAll(".tick-row, meadow-empty, ul.all li")].at(-1)?.getBoundingClientRect();
    const box = main.getBoundingClientRect();
    main.scrollTop = was;
    const over = document.documentElement.scrollHeight - innerHeight;
    return { ok: over <= 0 && Boolean(last) && last.bottom <= box.bottom + 1 && box.bottom <= innerHeight, over, last: Math.round(last?.bottom ?? -1), main: Math.round(box.bottom), h: innerHeight };
  });
  const ownBack = (frame) => frame.getByRole("button", { name: /^(‹|<|back$|back to|close|home$)/i }).count();

  // ---- 1. A sample family, six chores, grouped by time of day; a Monday chore only on Mondays -----------------------
  await add("c1", { title: "Make the bed", who: Sam.id, repeat: { every: "day" }, band: "morning" });
  await add("c2", { title: "Feed the cat", who: Sam.id, repeat: { every: "day" }, band: "afternoon", stars: 1 });
  await add("c3", { title: "Homework", who: Sam.id, repeat: { every: "week", on: ["mon", "tue", "wed", "thu", "fri"] }, band: "afternoon", stars: 2 });
  await add("c4", { title: "Tidy your room", who: Mia.id, repeat: { every: "day" }, band: "evening" });
  await add("c5", { title: "Water the plants", who: Mia.id, repeat: { every: "week", on: ["mon"] }, band: "afternoon", stars: 1 });
  await add("c6", { title: "Take out the trash", repeat: { every: "day" }, band: "evening", stars: 1 });
  await clock("15:00", monday);
  await openChores();
  const f = app();
  await f.locator("main").getByText("Water the plants").waitFor();
  const heads = await counts(f);
  t.check("1. Today shows each person's own, in the household's order, with For anyone last", JSON.stringify(heads) === JSON.stringify(["Mia|0 of 2", "Sam|0 of 3", "For anyone|0 of 1"]), JSON.stringify(heads));
  const bands = await f.locator(".group.by-who").nth(1).locator("h3.band").allTextContents();
  t.check("1. Sam's chores are grouped under Morning, then After school", JSON.stringify(bands) === JSON.stringify(["Morning", "After school"]), JSON.stringify(bands));
  t.check("1. the heading says the day", /^Today · Monday$/.test(await f.locator("#heading").textContent()), await f.locator("#heading").textContent());
  const wallBar = { back: await wall.locator("#home").textContent(), name: await wall.locator("#applet-name").textContent() };
  t.check("1. opened from Today's button, under the wall's own bar: ‹ Today and the applet's name", wallBar.back === "‹ Today" && wallBar.name === "Chores", JSON.stringify(wallBar));
  t.check("1. Chores draws no back or close button of its own", (await ownBack(f)) === 0);
  const frameBox = await wall.evaluate(() => { const f = document.getElementById("applet-frame").getBoundingClientRect(), b = document.getElementById("applet-bar").getBoundingClientRect(); return { frame: Math.round(f.bottom), bar: Math.round(b.top) }; });
  const fit1 = await fits(f);
  t.check("1. nothing is cut off or under the wall's bar: the list ends inside the frame, which ends where the bar starts", fit1.ok && frameBox.frame <= frameBox.bar, JSON.stringify({ ...fit1, ...frameBox }));
  await shot("wall-today-monday");
  await clock("15:00", tuesday);
  await f.locator("main").getByText("Water the plants").waitFor({ state: "detached" }).catch(() => {});
  t.check("1. a chore set for Mondays isn't there on a Tuesday", (await f.locator("main").getByText("Water the plants").count()) === 0);
  t.check("1. the rings count right on Tuesday", JSON.stringify(await counts(f)) === JSON.stringify(["Mia|0 of 1", "Sam|0 of 3", "For anyone|0 of 1"]), JSON.stringify(await counts(f)));

  // ---- 2. A tick on the wall shows on the phone within two seconds; two taps tick once; a second tap unticks -------
  const phone = await t.openPhone({ whose: "Ana" }); // a grown-up's phone
  let pf = await phoneChores(phone);
  const phoneBar = { path: new URL(phone.url()).pathname, back: await phone.locator("#home").textContent(), name: await phone.locator("#applet-name").textContent() };
  t.check("2. on a paired phone Chores opens at /a/chores under the phone's own bar, with no back button of its own", phoneBar.path === "/a/chores" && phoneBar.back === "‹ Home" && phoneBar.name === "Chores" && (await ownBack(pf)) === 0, JSON.stringify(phoneBar));
  await pf.locator("main").getByText("Feed the cat").waitFor();
  await f.getByRole("checkbox", { name: /Feed the cat/ }).click();
  const tickedAt = Date.now();
  const onPhone = await pf.locator(".tick-row.done", { hasText: "Feed the cat" }).waitFor({ timeout: 2000 }).then(() => true, () => false);
  t.check("2. a tick on the wall shows on the phone within two seconds", onPhone, `${Date.now() - tickedAt} ms`);
  const fed = (await doneRecords()).filter((d) => d.data.chore === "c2");
  t.check("2. the tick is saved as the chore plus the day, by Sam, with its star", fed.length === 1 && fed[0].id === `c2-${tuesday}` && fed[0].data.by === Sam.id && fed[0].data.stars === 1 && fed[0].data.on === tuesday, JSON.stringify(fed));
  await Promise.all([
    t.call("records.add", { kind: "done", id: `c1-${tuesday}`, data: { chore: "c1", on: tuesday, by: Sam.id, at: await wallNow() } }, as),
    t.call("records.add", { kind: "done", id: `c1-${tuesday}`, data: { chore: "c1", on: tuesday, by: Sam.id, at: await wallNow() } }, as),
  ]);
  t.check("2. two taps at once tick once", (await doneRecords()).filter((d) => d.data.chore === "c1").length === 1);
  await f.locator(".tick-row.done", { hasText: "Make the bed" }).waitFor();
  await f.getByRole("checkbox", { name: /Make the bed/ }).click();
  let unticked = false;
  for (let i = 0; i < 40 && !unticked; i++) { unticked = !(await doneRecords()).some((d) => d.data.chore === "c1"); if (!unticked) await wall.waitForTimeout(100); }
  t.check("2. a second tap unticks it", unticked);
  // Ticked on Ana's phone, Sam's homework is still Sam's: the chore's own person, with its two stars.
  await pf.getByRole("checkbox", { name: /Homework/ }).click();
  const hw = await doneFor("c3");
  t.check("2. a tick on a phone is the chore's own person's, not the phone's, with the chore's stars", hw?.data.by === Sam.id && hw?.data.stars === 2, JSON.stringify(hw?.data));
  await f.locator(".tick-row.done", { hasText: "Homework" }).waitFor();
  await pf.getByRole("checkbox", { name: /Homework/ }).click(); // and untick it again
  await f.locator(".tick-row:not(.done)", { hasText: "Homework" }).waitFor();
  await shot("wall-ticked");

  // ---- 3. A chore for anyone asks who did it; Skip still ticks it ------------------------------------------------------
  await f.getByRole("checkbox", { name: /Take out the trash/ }).click();
  const who = f.locator("#who-sheet");
  await who.getByText("Who did it?").waitFor();
  t.check("3. the question is a sheet: the wall's back button would close it first", await t.waitFor(() => window.__shell.place() === "sheet", null, 3000));
  await shot("wall-who-did-it");
  t.check("3. a chore for anyone asks who did it, with the household's people", (await who.locator("meadow-people button.who").count()) === 4);
  await who.getByRole("button", { name: "Skip" }).click();
  const skipped = await doneFor("c6");
  t.check("3. Skip still ticks it, with nobody named (so it earns nobody stars)", Boolean(skipped) && !skipped.data.by, JSON.stringify(skipped?.data));
  // Untick, then tick again and say Dad did it.
  await f.locator(".tick-row.done", { hasText: "Take out the trash" }).waitFor();
  await f.getByRole("checkbox", { name: /Take out the trash/ }).click();
  for (let i = 0; i < 40 && (await doneRecords()).some((d) => d.data.chore === "c6"); i++) await wall.waitForTimeout(100);
  await f.locator(".tick-row:not(.done)", { hasText: "Take out the trash" }).waitFor();
  await f.getByRole("checkbox", { name: /Take out the trash/ }).click();
  await who.getByText("Who did it?").waitFor();
  await who.locator("meadow-people button.who", { hasText: "Dad" }).click();
  const dadDid = await doneFor("c6", (d) => d.data.by === Dad.id);
  t.check("3. picking a person ticks it as theirs, with its star", Boolean(dadDid) && dadDid.data.stars === 1, JSON.stringify(dadDid?.data));
  await f.locator("main").getByText("Done by Dad").waitFor();
  t.check("3. the row says who did it", true);

  // ---- Stars: what Chores ticks is what Stars counts (a person in `by`, the chore's stars copied on) ---------------
  {
    const choresNow = Object.fromEntries((await t.call("records.list", { kind: "chore" }, as)).records.map((c) => [c.id, c.data]));
    const ticks = await doneRecords();
    const bad = ticks.filter((d) => d.data.by && (d.data.stars ?? 0) !== (choresNow[d.data.chore]?.stars ?? 0));
    t.check("Stars: every tick with a person carries `by` and the chore's stars", ticks.length >= 2 && ticks.every((d) => d.data.by) && bad.length === 0, JSON.stringify(ticks.map((d) => d.data)));
    const seen = (await t.call("records.read", { from: "chores.done" }, { as: "applet:stars" })).records;
    const sums = totals(events({ done: seen }));
    const got = Object.fromEntries(fam.map((p) => [p.name, sums.get(p.id)?.stars ?? 0]));
    t.check("Stars: Stars' own counting gives Sam 1 star (Feed the cat) and Dad 1 (the trash)", got.Sam === 1 && got.Dad === 1 && got.Mia === 0 && got.Ana === 0, JSON.stringify(got));
  }

  // ---- 4. At 3:59 PM on a school day no card; at 4:00 PM chores.left rises -------------------------------------------
  await t.home(); // the wall's own back button: the applet, then Today, then the painting
  await clock("15:59", tuesday);
  t.check("4. at 3:59 PM on a school day there is no card", !(await signal()));
  await clock("16:00", tuesday);
  await t.waitFor(() => Boolean(window.__shell.state().signals?.["chores.left"]));
  const sig = await signal();
  const rows = (sig?.data?.people ?? []).map((p) => `${p.name}:${p.left}`);
  t.check("4. at 4:00 PM chores.left rises with the right rows", JSON.stringify(rows) === JSON.stringify(["Mia:1 left", "Sam:2 left"]), JSON.stringify(rows));
  t.check("4. … and its reason", sig?.reason === "3 chores are left today", sig?.reason);
  const picked = await t.waitPick("family", 15_000);
  const st = await t.state();
  t.check("4. the card reaches the family slide", picked && st.pick.cards.some((c) => c.card === "chores.left"), JSON.stringify(st.pick));
  const card = wall.locator('#cards [data-card="chores.left"]');
  await card.waitFor({ timeout: 10_000 });
  await t.settle();
  const cardIs = await card.evaluate((c) => ({ role: c.getAttribute("role"), open: c.dataset.open, view: c.dataset.view, buttons: c.querySelectorAll("button").length, rows: [...c.querySelectorAll(".row")].map((r) => r.textContent.replace(/\s+/g, " ").trim()) }));
  t.check("4. on the painting the card is one button with a row per person, and no button row", cardIs.role === "button" && cardIs.open === "chores" && cardIs.buttons === 0 && cardIs.rows.length === 2 && /Mia/.test(cardIs.rows[0]) && /1 left/.test(cardIs.rows[0]), JSON.stringify(cardIs));
  await shot("wall-card-left");
  await card.click();
  await app().locator("html[data-ready]").waitFor({ timeout: 10_000 });
  const fromCard = { focus: (await t.state()).focus, view: await app().locator("html").getAttribute("data-view"), back: await wall.locator("#home").textContent() };
  t.check("4. tapping the card opens Chores on Today, and the wall's back button says ‹ Meadow", fromCard.focus === "chores" && fromCard.view === "today" && fromCard.back === "‹ Meadow", JSON.stringify(fromCard));
  await t.home();
  await t.tapPainting();
  const line = wall.locator('#today-board [data-card="chores.left"]');
  await line.waitFor({ timeout: 5000 });
  const lineText = (await line.innerText()).replace(/\s+/g, " ");
  t.check("4. Chores' lines are on Today: each person and how many are left", /Mia/.test(lineText) && /Sam/.test(lineText) && /2 left/.test(lineText), lineText);
  await t.shot("wall-today-board");
  await line.click();
  await app().locator("html[data-ready]").waitFor({ timeout: 10_000 });
  t.check("4. tapping them opens Chores, and back says ‹ Today", (await wall.locator("#home").textContent()) === "‹ Today");
  await t.home();
  // With everything ticked it doesn't rise.
  for (const id of ["c1", "c3"]) await t.call("records.add", { kind: "done", id: `${id}-${tuesday}`, data: { chore: id, on: tuesday, by: Sam.id, at: await wallNow() } }, as);
  await t.call("records.add", { kind: "done", id: `c4-${tuesday}`, data: { chore: "c4", on: tuesday, by: Mia.id, at: await wallNow() } }, as);
  await openChores();
  await f.locator("#heading", { hasText: "All done" }).waitFor();
  t.check("4. everyone done: the heading adds All done", true);
  await shot("wall-all-done");
  await t.home();
  await t.advance();
  t.check("4. with everything ticked the card doesn't rise", !(await signal()));
  const doneSig = (await t.state()).signals?.["chores.done"];
  t.check("4. the small All done card shows instead", Boolean(doneSig) && doneSig.level === "fyi", JSON.stringify(doneSig));

  // From here no page of Chores is open anywhere: the phone goes Home, and the wall's page is loaded afresh (a page
  // closed a moment ago is kept warm for two minutes, and would keep handing in what matters).
  await phone.goto(PHONE);
  await phone.waitForFunction(() => window.__phone?.ready);
  await t.openWall();
  await quiet();

  // ---- The morning card (a Should): on a school day from 7:00 to 8:30 AM, who still has morning chores ------------
  await clock("07:30", wednesday);
  await t.waitFor(() => Boolean(window.__shell.state().signals?.["chores.left"]));
  const am = await signal();
  t.check("Should: at 7:30 AM on a school day the card says who has morning chores", JSON.stringify((am?.data?.people ?? []).map((p) => `${p.name}:${p.left}`)) === JSON.stringify(["Sam:1 left"]) && am.reason === "1 morning chore is left", JSON.stringify(am?.data) + " " + am?.reason);
  await clock("08:31", wednesday);
  t.check("Should: at 8:31 AM it has gone", !(await signal()));

  // ---- 5. The next day at 4:00 PM, with the applet never opened, the card is right ----------------------------------
  await clock("16:00", wednesday);
  await t.waitFor(() => Boolean(window.__shell.state().signals?.["chores.left"]));
  const sig2 = await signal();
  const rows2 = (sig2?.data?.people ?? []).map((p) => `${p.name}:${p.left}`);
  const host2 = await wall.evaluate(() => ({ ...window.__shell.host(), focus: window.__shell.state().focus }));
  t.check("5. the next day at 4:00 PM, never opened, the card rises with the right counts (the two-day list)", JSON.stringify(rows2) === JSON.stringify(["Mia:1 left", "Sam:3 left", "Anyone:1 left"]) && sig2.reason === "5 chores are left today" && !host2.focus && !host2.open, JSON.stringify(rows2) + " " + sig2?.reason + " " + JSON.stringify(host2));
  // A day later the list handed in on Tuesday has run out: the wall loads Chores unseen, and it hands in a new one.
  // (A fresh wall page, so its once-a-minute limit on loading an applet unseen starts clean.)
  await t.openWall();
  await quiet();
  const before = await wall.evaluate(() => window.__shell.host().lastUnseen.chores ?? 0);
  await clock("16:00", thursday);
  // Take the count and frame snapshot in the same browser turn. Another
  // applet (often Stars) can begin a background refresh between two reads.
  const snapshot = await wall.waitForFunction((b) => {
    const host = window.__shell.host(), state = window.__shell.state();
    const sig3 = state.signals?.["chores.left"];
    if (!sig3 || (host.lastUnseen.chores ?? 0) <= b || host.unseen) return false;
    return { sig3, host3: { ...host, focus: state.focus,
      frames: document.querySelectorAll("#applet-frames iframe").length,
      shown: !document.getElementById("applet").hidden } };
  }, before, { timeout: 20_000 });
  const { sig3, host3 } = await snapshot.jsonValue();
  await snapshot.dispose();
  t.check("5. when its list runs out, the wall loads Chores unseen; it hands in the new day and is let go, showing nothing", JSON.stringify((sig3?.data?.people ?? []).map((p) => `${p.name}:${p.left}`)) === JSON.stringify(["Mia:1 left", "Sam:3 left", "Anyone:1 left"]) && !host3.focus && host3.frames === 0 && !host3.shown, JSON.stringify(host3) + " " + JSON.stringify(sig3?.data));
  await t.shot("wall-card-unseen");

  // ---- 6. On the phone: add a chore for weekdays; pause it; remove it and Undo -------------------------------------
  pf = await phoneChores(phone);
  await pf.getByRole("button", { name: "Add chore" }).click();
  const sheet = pf.locator("#edit");
  await sheet.getByRole("dialog").waitFor();
  await sheet.locator("meadow-field input, meadow-field textarea").first().fill("Set the table");
  await sheet.locator("meadow-people button.who", { hasText: "Mia" }).click();
  await sheet.locator("meadow-repeat button", { hasText: "Weekdays" }).click();
  await sheet.locator("#f-band button", { hasText: "Evening" }).click();
  await sheet.locator("#f-stars button", { hasText: "2" }).click();
  await shot("phone-add-chore", phone);
  const sheetFits = await pf.locator("#edit").evaluate((s) => { const b = s.querySelector(".panel")?.getBoundingClientRect(); const save = s.querySelector("#f-save").getBoundingClientRect(); return { ok: Boolean(b) && b.top >= 0 && save.bottom <= innerHeight, top: Math.round(b?.top ?? -1), save: Math.round(save.bottom), h: innerHeight }; });
  t.check("6. the sheet fits the phone under its bar: its top and its Add button are on screen", sheetFits.ok, JSON.stringify(sheetFits));
  await sheet.locator("#f-save").click();
  await sheet.getByRole("dialog").waitFor({ state: "hidden" });
  const made = (await t.call("records.list", { kind: "chore" }, as)).records.find((c) => c.data.title === "Set the table");
  t.check("6. a chore added on the phone is saved for weekdays, for Mia, worth 2 stars", Boolean(made) && made.data.who === Mia.id && made.data.repeat?.every === "week" && made.data.repeat.on.length === 5 && made.data.stars === 2 && made.data.band === "evening" && !made.data.day, JSON.stringify(made?.data));
  await openChores();
  await f.locator("main").getByText("Set the table").waitFor({ timeout: 5000 }).catch(() => {});
  t.check("6. it appears on the wall's Today (a weekday)", (await f.locator("main").getByText("Set the table").count()) === 1);
  await pf.getByRole("tab", { name: "All chores" }).click();
  await pf.locator("ul.all .chore", { hasText: "Set the table" }).click();
  await sheet.getByRole("dialog").waitFor();
  await sheet.locator("#f-pause").click();
  await sheet.getByRole("dialog").waitFor({ state: "hidden" });
  await f.locator("main").getByText("Set the table").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  t.check("6. paused, it goes from the wall's Today", (await f.locator("main").getByText("Set the table").count()) === 0);
  await pf.locator("main").getByText("Paused").first().waitFor();
  await shot("phone-all-chores", phone);
  await pf.locator("ul.all .chore", { hasText: "Set the table" }).click();
  await sheet.getByRole("dialog").waitFor();
  await sheet.locator("#f-pause").click(); // start again
  await sheet.getByRole("dialog").waitFor({ state: "hidden" });
  await f.locator("main").getByText("Set the table").waitFor({ timeout: 5000 });
  await pf.locator("ul.all .chore", { hasText: "Set the table" }).click();
  await sheet.getByRole("dialog").waitFor();
  await sheet.locator("#f-remove").click();
  await pf.locator("ul.all .chore", { hasText: "Set the table" }).waitFor({ state: "detached" });
  t.check("6. removed, it's gone", await f.locator("main").getByText("Set the table").waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false));
  const undoShown = await phone.locator("#undo").waitFor({ timeout: 3000 }).then(() => true, () => false);
  const undoWords = await phone.locator("#undo-text").textContent();
  const ownUndo = await pf.locator('[role="status"]').count();
  await shot("phone-undo", phone);
  await phone.click("#undo-btn");
  await pf.locator("ul.all .chore", { hasText: "Set the table" }).waitFor({ timeout: 5000 });
  await f.locator("main").getByText("Set the table").waitFor({ timeout: 5000 }).catch(() => {});
  t.check("6. Undo is the phone page's own bar, and brings it back on the phone and the wall", undoShown && ownUndo === 0 && /Removed Set the table/.test(undoWords) && (await f.locator("main").getByText("Set the table").count()) === 1, `${undoWords}; a bar inside the applet: ${ownUndo}`);
  // Just once: the sheet sends a day and no repeat (a chore never has both; the page sees to it).
  await pf.locator("ul.all .chore", { hasText: "Set the table" }).click();
  await sheet.getByRole("dialog").waitFor();
  await sheet.locator("meadow-repeat button", { hasText: "Never" }).click();
  await sheet.locator("#f-once").waitFor();
  await sheet.locator("#f-save").click();
  await sheet.getByRole("dialog").waitFor({ state: "hidden" });
  const once = (await t.call("records.list", { kind: "chore" }, as)).records.find((c) => c.data.title === "Set the table");
  t.check("6. changed to just once, it has a day and no repeat", once?.data.day === thursday && !once?.data.repeat, JSON.stringify(once?.data));
  await pf.getByRole("tab", { name: "Today" }).click();
  await pf.locator(".who-head").first().waitFor();
  await shot("phone-today", phone);
  const fitPhone = await fits(pf);
  t.check("6. at phone size nothing is cut off: the list ends above the Add chore button", fitPhone.ok, JSON.stringify(fitPhone));

  // ---- The grown-ups' PIN: setting chores up is for grown-ups; ticking never is ---------------------------------------
  const shared = await t.openPhone(); // "It's shared"
  const child = await t.openPhone({ whose: "Mia" });
  await t.call("lock.setPin", { pin: "4821" });
  await t.call("lock.close");
  const sf = await phoneChores(shared);
  await sf.getByRole("button", { name: "Add chore" }).click();
  await sf.locator("#edit meadow-field input, #edit meadow-field textarea").first().fill("Sweep the porch");
  await sf.locator("#edit #f-save").click();
  const pad = await shared.locator(".pinpad meadow-pin").waitFor({ timeout: 5000 }).then(() => true, () => false);
  await t.shot("phone-pinpad", shared);
  for (const d of "4821") await shared.locator(".pinpad meadow-pin").getByRole("button", { name: d, exact: true }).click();
  await sf.locator("#edit").getByRole("dialog").waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  const swept = (await t.call("records.list", { kind: "chore" }, as)).records.find((c) => c.data.title === "Sweep the porch");
  t.check("PIN: on a shared phone, adding a chore brings up the number pad by itself; the PIN lets it through", pad && Boolean(swept) && (await sf.locator("#f-error").textContent()) === "", JSON.stringify(swept?.data ?? null));
  const cf = await phoneChores(child);
  await cf.getByRole("button", { name: "Add chore" }).click();
  await cf.locator("#edit meadow-field input, #edit meadow-field textarea").first().fill("Sweets");
  await cf.locator("#edit #f-save").click();
  const told = await cf.locator("#f-error").getByText(/grown-up/i).waitFor({ timeout: 5000 }).then(() => true, () => false);
  t.check("PIN: on a child's phone it says to ask a grown-up, with no number pad", told && (await child.locator(".pinpad").count()) === 0, await cf.locator("#f-error").textContent());
  await f.getByRole("checkbox", { name: /Feed the cat/ }).click();
  const fedThursday = await doneFor("c2", (d) => d.data.on === thursday);
  t.check("PIN: ticking a chore on the wall never asks", Boolean(fedThursday) && (await wall.locator(".pinpad").count()) === 0);
  await t.call("test.forgetPin");
  await t.call("records.remove", { kind: "chore", ids: [swept?.id].filter(Boolean) }, as);
  await shared.close();
  await child.close();

  // ---- 7. A person is removed in Settings: their chores show under a grey chip, and nothing breaks -------------------
  await t.call("settings.set", { people: fam.filter((p) => p.id !== Mia.id).map(({ id, name, color, kind }) => ({ id, name, color, kind })) });
  await t.waitFor((n) => window.__shell.state().settings.people.length === n, 3);
  await f.locator(".group.by-who [data-person-color='0']").first().waitFor({ timeout: 5000 }).catch(() => {});
  const grey = await f.locator(".group.by-who").evaluateAll((gs) => gs.map((g) => `${g.dataset.personColor}|${g.querySelector(".count")?.textContent}`));
  t.check("7. a removed person's chores show under a grey chip", grey.includes("0|0 of 2"), JSON.stringify(grey));
  await shot("wall-person-removed");
  // Mia comes back as someone new (ids are never reused); her old chores stay under the grey chip.
  await t.call("settings.set", { people: [...fam.filter((p) => p.id !== Mia.id).map(({ id, name, color, kind }) => ({ id, name, color, kind })), { name: "Mia", color: Mia.color, kind: "child" }] });
  await t.waitFor((n) => window.__shell.state().settings.people.length === n, 4);
  // (A refusal on purpose, the child's, is logged by the browser as a 403; nothing else may be.)
  const real = () => t.errors.filter((e) => !/status of 40[0-9]/.test(e));
  t.check("7. nothing breaks", real().length === 0, real().join(" | "));

  // ---- 8. Screens at both sizes: one person, eight people, nothing today, all done, a 60-letter chore ---------------
  const all = (await t.call("records.list", { kind: "chore" }, as)).records.map((c) => c.id);
  await t.call("records.remove", { kind: "chore", ids: all }, as);
  await f.locator("main").getByText("No chores yet").waitFor();
  await shot("wall-no-chores");
  await pf.locator("main").getByText("No chores yet").waitFor();
  await shot("phone-no-chores", phone);
  t.check("8. no chores at all: No chores yet, set them up on a phone", (await f.locator("main").getByText(/Set them up on a phone/).count()) === 1);
  const noChores = [(await f.locator("main meadow-empty").innerText()).replace(/\s+/g, " "), (await pf.locator("main meadow-empty").innerText()).replace(/\s+/g, " ")];
  t.check("8. on the wall it also has a Connect a phone button; on a phone it doesn't", /Connect a phone/.test(noChores[0]) && !/Connect a phone|\d+\.\d+\.\d+/.test(noChores[1]) && !/:\d{4}/.test(noChores[0]), noChores.join(" | "));
  const sat = nextOf(thursday, 6);
  await add("once", { title: "Return library books", who: Ana.id, day: sat });
  await f.locator("main").getByText("Nothing to do today").waitFor();
  await pf.locator("main").getByText("Nothing to do today").waitFor();
  t.check("8. nothing today: Nothing to do today, and what's next", (await f.locator("main").getByText("Next: Return library books, Saturday.").count()) === 1, await f.locator("main").innerText());
  await shot("wall-nothing-today");
  await shot("phone-nothing-today", phone);
  // One person, with a 60-letter chore.
  const long = "Sort the recycling into paper, glass, cans and plastic bags!!"; // 60 letters
  await add("o1", { title: "Make the bed", who: Sam.id, repeat: { every: "day" }, band: "morning" });
  await add("o2", { title: long.slice(0, 60), who: Sam.id, repeat: { every: "day" }, band: "afternoon", stars: 3 });
  await add("o3", { title: "Feed the cat", who: Sam.id, repeat: { every: "day" }, stars: 1 });
  await f.locator("main").getByText("Feed the cat").waitFor();
  await pf.locator("main").getByText("Feed the cat").waitFor();
  const longFits = await f.locator(".tick-row", { hasText: "Sort the recycling" }).evaluate((r) => { const t = r.querySelector(".text").getBoundingClientRect(), s = r.getBoundingClientRect(); return t.right <= s.right + 1 && t.left >= s.left; });
  t.check("8. one person with a 60-letter chore draws, the long name wrapping inside its row", long.slice(0, 60).length === 60 && longFits);
  await shot("wall-one-person");
  await shot("phone-one-person", phone);
  // Eight people, a few chores each, some ticked.
  const eight = [...(await t.state()).settings.people.map(({ id, name, color, kind }) => ({ id, name, color, kind })),
    { name: "Alexandria-Wilhelmina Jo", color: 5, kind: "adult" }, { name: "Leo", color: 6, kind: "child" }, { name: "Noor", color: 7, kind: "child" }, { name: "Grandpa", color: 8, kind: "adult" }];
  await t.call("settings.set", { people: eight });
  await t.waitFor(() => window.__shell.state().settings.people.length === 8);
  const people8 = (await t.state()).settings.people;
  let n = 0;
  for (const p of people8) {
    for (const [title, band] of [["Make the bed", "morning"], ["Dishes", "evening"]]) {
      n++;
      await add(`e${n}`, { title, who: p.id, repeat: { every: "day" }, band });
      if (n % 3 === 0) await t.call("records.add", { kind: "done", id: `e${n}-${thursday}`, data: { chore: `e${n}`, on: thursday, by: p.id, at: await wallNow() } }, as);
    }
  }
  await add("any1", { title: "Water the plants", repeat: { every: "day" }, band: "afternoon" });
  await f.locator("main").getByText("Grandpa").first().waitFor();
  await f.locator("main").getByText("Water the plants").waitFor();
  await pf.locator("main").getByText("Grandpa").first().waitFor();
  { const g = await f.locator(".group.by-who").count(); t.check("8. eight people (and For anyone) draw", g === 9, `${g} groups`); }
  const fit8 = await fits(f);
  t.check("8. with eight people the list scrolls inside the frame and ends above the wall's bar", fit8.ok, JSON.stringify(fit8));
  await shot("wall-eight-people");
  await shot("phone-eight-people", phone);
  // All done.
  const allNow = (await t.call("records.list", { kind: "chore" }, as)).records;
  for (const c of allNow) {
    if (c.data.repeat?.every === "day") await t.call("records.add", { kind: "done", id: `${c.id}-${thursday}`, data: { chore: c.id, on: thursday, ...(c.data.who ? { by: c.data.who } : {}), at: await wallNow() } }, as);
  }
  await f.locator("#heading", { hasText: "All done" }).waitFor();
  await pf.locator("#heading", { hasText: "All done" }).waitFor();
  t.check("8. all done at both sizes", true);
  await f.locator("main").evaluate((m) => m.scrollTo(0, 0));
  await shot("wall-all-done-eight");
  await shot("phone-all-done", phone);
  await pf.getByRole("tab", { name: "All chores" }).click();
  await pf.locator("main").getByText("Alexandria-Wilhelmina Jo").first().waitFor().catch(() => {});
  await shot("phone-all-chores-eight", phone);
  t.check("8. at phone size, All chores with eight people ends above the Add chore button", (await fits(pf)).ok, JSON.stringify(await fits(pf)));

  // The card with many people: every row is handed in; the painting shows four and says how many more.
  await t.home();
  await t.call("records.remove", { kind: "done", ids: (await doneRecords()).filter((d) => d.data.on === thursday).map((d) => d.id) }, as);
  await clock("18:00", thursday); // after sunset, so the daylight card doesn't take the painting
  await t.waitFor(() => (window.__shell.state().signals?.["chores.left"]?.data?.people ?? []).length === 9);
  const big = await signal();
  t.check("8. with eight people (and anyone) the card is handed every row", big?.data?.people?.length === 9, JSON.stringify(big?.data).slice(0, 300));
  // The wall takes turns between what matters; turn until the family slide with Chores comes up.
  for (let i = 0; i < 12 && !(await t.state()).pick?.cards?.some((c) => c.card === "chores.left"); i++) await t.advance(60_000);
  const shown = await wall.locator('#cards [data-card="chores.left"]').first().waitFor({ timeout: 10_000 }).then(() => true, () => false);
  await t.settle();
  const drawn = shown ? await wall.locator('#cards [data-card="chores.left"]').first().evaluate((c) => [...c.querySelectorAll(".row")].map((r) => r.textContent.replace(/\s+/g, " ").trim())) : [];
  t.check("8. on the painting the card with eight people shows a few rows and says how many more", shown && drawn.length >= 3 && drawn.length <= 5 && /^\+\d+ more$/.test(drawn.at(-1)), JSON.stringify(drawn));
  await shot("wall-card-eight");

  // ---- 10. Ticking goes on for ever: the brain folds old ticks into each person's earned stars -------------------------
  // The brain keeps 2,000 records of a kind. Once a day it folds the ticks of months that are over into one `earned`
  // record per person and month, which Stars counts instead. No page does it, so it works whatever screens are on.
  await t.home();
  await phone.goto("about:blank"); // no phone has Chores open, and the wall is at rest: the brain folds by itself
  await quiet();
  const day10 = (await t.state()).day;
  const dayBack = (n) => { const d = new Date(`${day10}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
  await add("old1", { title: "Brush teeth", who: Sam.id, repeat: { every: "day" }, stars: 2 });
  const samStars = async () => {
    const read = async (from) => (await t.call("records.read", { from }, { as: "applet:stars" }).catch(() => ({ records: [] }))).records;
    return totals(events({ done: await read("chores.done"), carried: await read("chores.earned") })).get(Sam.id)?.stars ?? 0;
  };
  const room = 2000 - (await doneRecords()).length;
  const made10 = await wall.evaluate(async ([today, sam, count]) => {
    const add = (d) => {
      const day = new Date(`${today}T12:00:00Z`);
      day.setUTCDate(day.getUTCDate() - d);
      const on = day.toISOString().slice(0, 10);
      // (A tick is for today, so no page can add these; `test.record`, which only a check's brain has, can.)
      return window.__shell.call("test.record", { applet: "chores", kind: "done", id: `old1-${on}`, data: { chore: "old1", on, by: sam, at: day.getTime() } }).then(() => 1, () => 0);
    };
    let ok = 0;
    for (let i = 0; i < count; i += 50) ok += (await Promise.all(Array.from({ length: Math.min(50, count - i) }, (_, k) => add(40 + i + k)))).reduce((a, b) => a + b, 0);
    return ok;
  }, [day10, Sam.id, room]);
  t.check("10. set up: the brain holds 2,000 ticks, the most it keeps of one kind", made10 === room && (await doneRecords()).length === 2000, `${made10} added, ${(await doneRecords()).length} in all`);
  const starsBefore = await samStars();
  // Nobody can hand in a tick for a day gone by or to come, or a month of stars: not Chores' own page either.
  const forged = [];
  for (const on of [dayBack(3), dayBack(45), dayBack(-1), dayBack(-400)]) forged.push(await t.call("records.add", { kind: "done", id: `forged-${on}`, data: { chore: "old1", on, by: Sam.id, at: await wallNow() } }, as).then(() => `${on} taken`, (e) => (/must be today/.test(e.message) ? "" : e.message)));
  forged.push(await t.call("records.add", { kind: "earned", id: `${Sam.id}-2020-01`, data: { who: Sam.id, stars: 1000, month: "2020-01", at: await wallNow() } }, as).then(() => "a month taken", (e) => (/Only Meadow itself/.test(e.message) ? "" : e.message)));
  t.check("10. a tick for another day than today, or a made-up month of stars, is refused", forged.every((x) => x === ""), forged.filter(Boolean).join(" | "));
  // The next morning. Nobody has Chores open; the brain's once-a-day job folds the old months.
  const day11 = dayBack(-1);
  await clock("08:00", day11);
  const left10 = (await doneRecords()).length;
  t.check("10. overnight the brain folds old ticks away, with no Chores page open, so the pile never fills up", left10 < 200, `${left10} ticks kept`);
  const starsFolded = await samStars();
  t.check("10. nobody gains or loses a star in the fold", starsFolded === starsBefore, `${starsBefore} before, ${starsFolded} after`);
  await openChores();
  await app().locator("main").getByText("Brush teeth").click();
  const ticked10 = await doneFor("old1", (r) => r.data.on === day11);
  const problem10 = await app().locator("#problem").textContent({ timeout: 500 }).catch(() => "");
  t.check("10. after 2,000 ticks, a tap on the wall still ticks a chore", Boolean(ticked10) && !problem10, problem10 || "no tick saved");
  const starsAfter = await samStars();
  t.check("10. Sam has what he had, plus the two just earned", starsAfter === starsBefore + 2, `${starsBefore} before, ${starsAfter} after`);
  await t.home();

  // ---- 9. src/core has no change made for Chores ------------------------------------------------------------------------
  // Compare changes with their parent. The opening snapshot has no parent.
  const git = (...args) => execFileSync("git", args, { cwd: REPO, encoding: "utf8" });
  if (git("rev-parse", "--is-shallow-repository").trim() !== "false") throw Error("Check Chores in a full Git clone.");
  const mine = git("log", "--format=%H", "--", "src/extensions/applets/chores", "tests/chores.e2e.mjs").split("\n").filter(Boolean);
  const changed = [...new Set(mine.flatMap((c) => git("diff-tree", "-r", "--no-commit-id", "--name-only", c, "--", "src/core").split("\n")).filter(Boolean))].join(", ");
  t.check("9. src/core has no change made for Chores", mine.length > 0 && changed === "", changed);
  t.check("nothing breaks, start to end", real().length === 0, real().join(" | "));
});
