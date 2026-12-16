// Stars' checks: stars counted from chore check-offs, rewards, giving one with Undo,
// two screens at once, the "enough stars" card with Stars closed, what Stars may not touch, and every screen at
// wall and phone size. Pictures go to previews/v0.1/stars/.
//
//   node tests/stars.e2e.mjs
//
// Everything here is the real thing: the bundled Chores and Stars, the wall's page (Today, the applet under the
// wall's own bar, its Undo bar, the family slide, the number pad) and a paired phone's page (/a/stars, /a/chores).
// Records are put in directly only to set a scene quickly (rewards, chores, ticks on earlier days).

import { runCheck } from "./harness.mjs";
import * as days from "../src/shared/days.js";
import { events, totals, enoughSince, spendStands, mattersList, whoShows } from "../src/extensions/applets/stars/count.js";

await runCheck({ id: "stars" }, async (t) => {
  const { check } = t;

  // ---- the sums, in Node ----------------------------------------------------------------------------------------
  {
    const rec = (id, at, data) => ({ id, at, data });
    const evs = events({
      done: [rec("a", 1, { by: "p4", stars: 2, at: 10, on: "2026-12-11", chore: "c1" }), rec("b", 2, { by: "p4", at: 11, on: "2026-12-11", chore: "c2" }), rec("c", 3, { stars: 3, at: 12, on: "2026-12-11", chore: "c3" })],
      gifts: [rec("g", 20, { who: "p4", stars: 5, on: "2026-12-11" })],
      spent: [rec("s1", 30, { who: "p4", stars: 6, title: "Ice cream", reward: "r1", on: "2026-12-11" }), rec("s2", 30, { who: "p4", stars: 6, title: "Ice cream", reward: "r2", on: "2026-12-11" })],
    });
    const sum = totals(evs).get("p4");
    check("sums: check-offs (with stars and a person) plus gifts minus spends", sum.stars === 2 + 5 - 12 && sum.earned === 2 && sum.given === 5, JSON.stringify(sum));
    check("sums: of two spends at once that overspend, exactly the later one goes back", spendStands("s1", evs) && !spendStands("s2", evs));
    check("sums: 'enough' starts when the count rises past the price", enoughSince("p4", 7, evs.filter((e) => e.kind !== "spent")) === 20 && enoughSince("p4", 8, evs) === null);
    const day = "2026-12-11", at = (hhmm, d = day) => days.momentAt(d, hhmm);
    const late = events({ done: [rec("x", 0, { by: "p4", stars: 3, at: at("22:30"), on: day, chore: "c1" })] });
    const m = mattersList({ people: [{ id: "p4", name: "Sam", kind: "child" }], rewards: [rec("r", 0, { title: "Movie night", cost: 3 })], evs: late },
      { now: at("22:31"), today: day, at, addDays: days.addDays, dayOf: (x) => days.dayOf(x) });
    const card = m.entries.find((e) => e.level === "today");
    check("sums: past 9:00 PM the card waits for 7:00 AM, for two hours", card && card.from === at("07:00", "2026-12-12") && card.until === at("09:00", "2026-12-12") && card.data.title === "Sam has enough stars for Movie night");
    check("sums: who gets a panel (children first; grown-ups only with stars or their own reward)",
      whoShows([{ id: "a", kind: "adult" }, { id: "k", kind: "child" }, { id: "b", kind: "adult" }], [rec("r", 0, { title: "x", cost: 5 }), rec("r2", 0, { title: "y", cost: 5, who: "b" })], new Map()).map((p) => p.id).join() === "k,b");
  }

  // ---- the wall, the family, two phones -------------------------------------------------------------------------
  const wall = await t.openWall();
  const [ana, dad, mia, sam] = await t.sampleFamily();
  await t.setTime(16, 0);
  const asChores = { as: "applet:chores" }, asStars = { as: "applet:stars" };
  const now = async () => (await t.state()).now;
  const today = async () => (await t.state()).day;
  const appReady = (page = wall) => t.applet(page).locator("html[data-ready]").waitFor({ timeout: 10_000 });
  const PHONE = t.brain.phoneUrl;

  /** How an applet sits in its screen: nothing wider than the frame, the heading and foot whole, no way back of its own, the wall's text big enough. */
  async function fits(frame) {
    const out = await frame.locator("body").evaluate(() => {
      const wrong = [];
      const vw = innerWidth, vh = innerHeight;
      if (document.documentElement.scrollWidth > vw + 1) wrong.push(`wider than its frame (${document.documentElement.scrollWidth} > ${vw})`);
      for (const sel of ["body > header", "body > nav:not([hidden])", "body > footer:not([hidden])"]) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.top < -1 || r.bottom > vh + 1) wrong.push(`${sel} cut off (${Math.round(r.top)} to ${Math.round(r.bottom)} of ${vh})`);
      }
      // The smallest text that shows (outside a closed sheet).
      let least = Infinity, where = "";
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const el = n.parentElement;
        if (!n.textContent.trim() || !el || el.closest("meadow-sheet:not([open])") || el.closest("[hidden]")) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || r.bottom < 0 || r.top > vh) continue;
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size < least) { least = size; where = n.textContent.trim().slice(0, 30); }
      }
      return { wrong, least, where, layout: document.documentElement.dataset.layout };
    });
    const own = await frame.getByRole("button", { name: /^(‹|<|back$|back to|close|home$)/i }).count();
    if (own) out.wrong.push(`${own} back or close button(s) of its own`);
    if (out.layout === "wall" && out.least < 26) out.wrong.push(`text of ${out.least} px ("${out.where}")`);
    return out.wrong;
  }

  // Stars on the wall, opened from Today: under the wall's own bar, with its name and the way back.
  await t.openApplet("stars");
  await appReady();
  const app = t.applet();
  await app.locator("meadow-empty").waitFor({ timeout: 5000 });
  const bar = await wall.evaluate(() => {
    const f = document.getElementById("applet-frame").getBoundingClientRect(), b = document.getElementById("applet-bar").getBoundingClientRect();
    const k = document.getElementById("stage").getBoundingClientRect().height / 1920;
    return { frameBottom: Math.round(f.bottom / k), barTop: Math.round(b.top / k), name: document.getElementById("applet-name").textContent, back: document.getElementById("home").textContent };
  });
  const wallFit = await fits(app);
  check("Stars opens from Today under the wall's own bar (its name, ‹ Today), and fits above it", bar.frameBottom <= bar.barTop && bar.name === "Stars" && bar.back === "‹ Today" && !wallFit.length, `${JSON.stringify(bar)} ${wallFit.join("; ")}`);
  const nobody = (await app.locator("meadow-empty").innerText()).replace(/\s+/g, " ");
  check("an empty Stars on the wall has a Connect a phone button", /Stars come from chores/.test(nobody) && /Connect a phone/.test(nobody), nobody);
  await t.shot("wall-nobody");

  // Ana's phone shows Stars at its own address; Dad's phone has Chores open, where the ticks happen.
  const phone = await t.openPhone({ whose: "Ana" });
  await phone.goto(`${PHONE}a/stars`);
  await appReady(phone);
  const papp = t.applet(phone);
  await papp.locator("meadow-empty").waitFor({ timeout: 5000 });
  const phoneBar = await phone.evaluate(() => ({ place: window.__phone.place(), name: document.getElementById("applet-name").textContent, back: document.getElementById("home").textContent }));
  const phoneFit = await fits(papp);
  check("a paired phone opens Stars at /a/stars under its own bar, and it fits", phoneBar.place === "applet" && phoneBar.name === "Stars" && phoneBar.back === "‹ Home" && !phoneFit.length, `${JSON.stringify(phoneBar)} ${phoneFit.join("; ")}`);
  await t.shot("phone-nobody", phone);

  await t.call("records.add", { kind: "chore", id: "c1", data: { title: "Homework", who: sam.id, repeat: { every: "day" }, stars: 2 } }, asChores);
  const dadPhone = await t.openPhone({ whose: "Dad" });
  await dadPhone.goto(`${PHONE}a/chores`);
  const chores = t.applet(dadPhone);
  const tickOn = (frame, id) => frame.locator(`.tick-row[data-id="${id}"] button.tick`);
  await tickOn(chores, "c1").waitFor({ timeout: 10_000 });

  /** The count a screen shows for a person (null: no panel for them). */
  const countOn = (frame, pid) => frame.locator(`section.panel[data-person="${pid}"] meadow-stars .n`).textContent({ timeout: 300 }).then(Number, () => null);
  async function waitCount(frame, pid, want, ms = 2000) {
    const until = Date.now() + ms;
    let got;
    do { got = await countOn(frame, pid); if (got === want) return true; await new Promise((ok) => setTimeout(ok, 50)); } while (Date.now() < until);
    return false;
  }

  // 1. A chore worth two stars, ticked by Sam: two stars on the wall and the phone within two seconds; unticked, none.
  let t0 = Date.now();
  await tickOn(chores, "c1").click();
  const [wall2, phone2] = await Promise.all([waitCount(app, sam.id, 2), waitCount(papp, sam.id, 2)]);
  const ms1 = Date.now() - t0;
  const doneRec = (await t.call("records.read", { from: "chores.done" }, asStars)).records[0]?.data ?? {};
  check("1. a two-star chore ticked by Sam in Chores (Dad's phone): 2 stars on the wall and on Ana's phone within two seconds", wall2 && phone2 && doneRec.by === sam.id && doneRec.stars === 2, `${ms1} ms; the check-off: ${JSON.stringify(doneRec)}`);
  await t.shot("wall-one-child");
  await t.shot("phone-one-child", phone);
  await tickOn(chores, "c1").click();
  const [wall0, phone0] = await Promise.all([waitCount(app, sam.id, null), waitCount(papp, sam.id, null)]);
  check("1. unticked: Sam has no stars on either screen", wall0 && phone0);

  // 2. The chore is removed afterwards: Sam keeps what was earned.
  await tickOn(chores, "c1").click();
  await waitCount(app, sam.id, 2);
  await t.call("records.remove", { kind: "chore", ids: ["c1"] }, asChores);
  await phone.reload(); // a fresh page reads everything again
  await appReady(phone);
  check("2. the chore removed afterwards: Sam keeps the 2 stars", await waitCount(papp, sam.id, 2, 4000) && await waitCount(app, sam.id, 2));

  // 3. A 20-star reward: at 14 a bar, at 20 "Give reward"; giving leaves 0, and the wall's Undo bar gives 20 back.
  await t.call("records.add", { kind: "reward", id: "movie", data: { title: "Movie night", cost: 20 } }, asStars);
  await t.call("records.add", { kind: "chore", id: "c2", data: { title: "Feed the cat", who: sam.id, repeat: { every: "day" }, stars: 3 } }, asChores);
  const earlier = (await now()) - 3 * 86_400_000;
  const back = async (n) => { const d = days.addDays(await today(), -n); await t.call("test.record", { applet: "chores", kind: "done", id: `c2-${d}`, data: { chore: "c2", on: d, by: sam.id, at: earlier + n } }); }; // (a tick is for today: only a check's brain takes one for a day gone by)
  for (let n = 1; n <= 4; n++) await back(n); // 2 + 12 = 14
  const samMovie = app.locator(`section.panel[data-person="${sam.id}"] .aim[data-reward="movie"]`);
  await waitCount(app, sam.id, 14);
  const bar14 = (await samMovie.locator(".of").textContent()) === "14 of 20" && (await samMovie.locator(".track").count()) === 1 && (await samMovie.locator("button").count()) === 0;
  check("3. at 14 of 20: a bar, no Give reward", bar14);
  await t.shot("wall-a-little");
  await waitCount(papp, sam.id, 14);
  await t.shot("phone-a-little", phone);
  for (let n = 5; n <= 6; n++) await back(n); // 20
  await waitCount(app, sam.id, 20);
  const give = samMovie.getByRole("button", { name: "Give reward" });
  check("3. at 20: Give reward", await give.isVisible());
  await t.shot("wall-enough");
  await give.click();
  const gave = await waitCount(app, sam.id, 0, 3000);
  const offered = await t.waitFor(() => !document.getElementById("undo").hidden && /Movie night given to Sam/.test(document.getElementById("undo-text").textContent), null, 3000);
  const ownBar = await app.locator('[role="status"]').count();
  await t.shot("wall-given-undo");
  await wall.click("#undo-btn");
  const backTo20 = await waitCount(app, sam.id, 20, 3000);
  check("3. giving it leaves 0; the wall's own Undo bar (not one in the applet) gives the 20 back", gave && offered && ownBar === 0 && backTo20, `given: ${gave}; undo offered: ${offered}; bars inside Stars: ${ownBar}; back to 20: ${backTo20} (shows ${await countOn(app, sam.id)})`);

  // 4. Two screens tap Give reward at once: it's given once.
  const pgive = papp.locator(`section.panel[data-person="${sam.id}"] .aim[data-reward="movie"]`).getByRole("button", { name: "Give reward" });
  await pgive.waitFor({ timeout: 3000 });
  await give.waitFor({ timeout: 3000 });
  // Whichever lands first redraws the other screen, so its button can be gone before its tap: that is the point.
  await Promise.all([give.click({ timeout: 3000 }).catch(() => {}), pgive.click({ timeout: 3000 }).catch(() => {})]);
  await waitCount(app, sam.id, 0, 3000);
  await waitCount(papp, sam.id, 0, 3000);
  const spentNow = (await t.call("records.list", { kind: "spent" }, asStars)).records;
  check("4. two screens tap Give reward at once: given once", spentNow.length === 1 && spentNow[0].data.stars === 20 && await countOn(app, sam.id) === 0 && await countOn(papp, sam.id) === 0, `${spentNow.length} spent`);

  // 5. With Stars closed everywhere, ticks in Chores on the wall take Sam to 21. The brain marks Stars stale; the
  // wall loads it unseen as soon as nothing is open, and stars.enough comes up on the painting. Giving takes it down.
  await phone.goto("about:blank"); // Ana's phone lets go of Stars
  for (let i = 3; i <= 9; i++) await t.call("records.add", { kind: "chore", id: `c${i}`, data: { title: `Chore ${i}`, who: sam.id, repeat: { every: "day" }, stars: 3 } }, asChores);
  await t.home(); // Stars closed on the wall too, so the fresh page below doesn't open it again
  await t.openWall(); // a fresh wall page: no Stars page kept warm from before
  await t.waitFor(() => !window.__shell.host().unseen, null, 20_000);
  await t.openApplet("chores");
  for (let i = 3; i <= 9; i++) {
    const rev = (await t.state()).recordRevs?.chores?.done ?? 0;
    await tickOn(t.applet(), `c${i}`).click();
    await t.waitFor((r) => (window.__shell.state().recordRevs?.chores?.done ?? 0) > r, rev, 5000);
  }
  const s5 = await t.state();
  const unseenBefore = await wall.evaluate(() => window.__shell.host().lastUnseen.stars ?? 0);
  check("5. seven ticks in Chores on the wall: Stars, closed, is marked as needing a refresh, and nothing has raised its card yet", s5.stale.includes("stars") && !s5.signals["stars.enough"], `stale: ${s5.stale.join(" ")}`);
  const home0 = Date.now();
  await t.home();
  let raised = false;
  for (let i = 0; i < 10 && !raised; i++) { // within a minute or two; each turn of the clock lets the wall look again
    raised = await t.waitFor(() => Boolean(window.__shell.state().signals["stars.enough"]), null, 12_000);
    if (!raised) await t.advance();
  }
  const secs = Math.round((Date.now() - home0) / 100) / 10;
  const peek = await wall.evaluate(() => window.__shell.host());
  const byWall = (peek.lastUnseen.stars ?? 0) > unseenBefore && peek.open === null && !peek.kept.includes("stars");
  const sig = (await t.state()).signals["stars.enough"];
  check("5. stars.enough says Sam has enough for Movie night, handed in by the wall loading Stars unseen", raised && byWall && sig?.data?.title === "Sam has enough stars for Movie night" && sig.level === "today",
    `${byWall ? "by the wall" : "not by the wall"}, ${secs} s after the wall was left alone; ${JSON.stringify(sig?.data ?? null)}`);
  // The family slide takes turns with the others (here the sunset), so give the chooser a few turns.
  let onSlide = false, turns = 0;
  for (; turns < 16 && !onSlide; turns++) {
    await t.advance();
    onSlide = await t.waitFor(() => { const p = window.__shell.state().pick; return p.slide === "family" && p.cards.some((c) => c.card === "stars.enough"); }, null, 2500);
  }
  await t.settle();
  const onPainting = await wall.evaluate(() => {
    const c = document.querySelector('#cards .card[data-card="stars.enough"]');
    return c ? { open: c.dataset.open, role: c.getAttribute("role"), buttons: c.querySelectorAll("button").length, text: c.innerText.replace(/\s+/g, " ") } : null;
  });
  check("5. the card comes up on the painting as one button that opens Stars", onSlide && onPainting?.open === "stars" && onPainting.role === "button" && onPainting.buttons === 0 && /Sam has enough stars for Movie night/.test(onPainting.text), `after ${turns} turns of the chooser; ${JSON.stringify(onPainting)}`);
  await t.shot("wall-painting-enough");
  await t.tapPainting();
  const line = await wall.locator('#today-board [data-card="stars.enough"]').innerText({ timeout: 3000 }).catch(() => "");
  const todayLine = ((await t.state()).today?.sections ?? []).flatMap((s) => s.cards).find((c) => c.card === "stars.enough");
  check("5. Today has Stars' line: who has enough for what", todayLine?.data?.title === "Sam has enough stars for Movie night" && /Sam has enough stars for Movie night/.test(line), line.replace(/\s+/g, " "));
  await t.shot("wall-today-enough");
  await t.home();
  await t.call("wall.show", { slide: "family" });
  await t.waitPick("family");
  await wall.locator('#cards .card[data-card="stars.enough"]').waitFor({ timeout: 5000 });
  await t.settle();
  await wall.locator('#cards .card[data-card="stars.enough"]').click();
  const opened = await t.waitFor(() => window.__shell.state().focus === "stars" && window.__shell.place() === "applet", null, 5000);
  await appReady();
  const backWords = await wall.locator("#home").textContent();
  await waitCount(app, sam.id, 21);
  // Wait for Stars to finish rising out of the card. Playwright only sees movement inside the frame, so a tap made
  // while the wall's panel is still growing lands beside the button.
  await t.settle();
  await samMovie.getByRole("button", { name: "Give reward" }).click();
  await waitCount(app, sam.id, 1, 3000);
  check("5. tapping the card opens Stars (‹ Meadow), and giving the reward takes the card down", opened && backWords === "‹ Meadow" && await t.waitFor(() => !window.__shell.state().signals["stars.enough"], null, 8000), backWords);

  // 6. Stars can't change or remove a chore or a check-off by any request.
  const tries = [
    ["records.remove", { kind: "done", ids: [`c3-${await today()}`] }],
    ["records.change", { kind: "done", id: `c3-${await today()}`, data: { stars: 30 } }],
    ["records.add", { kind: "done", id: "x1", data: { chore: "c3", on: await today(), by: sam.id, at: await now(), stars: 3 } }],
    ["records.remove", { kind: "chores.done", ids: [`c3-${await today()}`] }],
    ["records.change", { kind: "chore", id: "c3", data: { stars: 3 } }],
    ["records.remove", { kind: "chore", ids: ["c3"] }],
    ["records.remove", { applet: "chores", kind: "done", ids: [`c3-${await today()}`] }],
    ["records.read", { from: "chores.chore" }],
  ];
  const outcomes = [];
  for (const [m, p] of tries) outcomes.push(await t.call(m, p, asStars).then(() => `${m} ${JSON.stringify(p)} was allowed`, () => ""));
  const doneAfter = (await t.call("records.read", { from: "chores.done" }, asStars)).records;
  const inPage = await app.locator("body").evaluate(() => { const r = window.Meadow.records("chores.done"); return ["add", "change", "remove", "restore"].filter((k) => k in r); });
  check("6. Stars can't change or remove a chore or a check-off", outcomes.every((x) => !x) && doneAfter.length === 14 && doneAfter.every((r) => r.data.stars === 3 || r.data.stars === 2) && inPage.length === 0, outcomes.filter(Boolean).join("; ") + (inPage.length ? ` page has ${inPage}` : ""));

  // 7. Screens: four children, six rewards, the rewards tab, the sheets, something wrong.
  const people = (await t.state()).settings.people;
  await t.call("settings.set", { people: [...people, { name: "Leo", kind: "child" }, { name: "Josephine-Alexandra", kind: "child" }] });
  await t.waitFor(() => window.__shell.state().settings.people.length === 6, null, 5000);
  const all = (await t.state()).settings.people;
  const leo = all.find((p) => p.name === "Leo"), jo = all.find((p) => p.name === "Josephine-Alexandra");
  for (const [who, n, why] of [[mia.id, 9, "Helping with the groceries"], [leo.id, 4, ""], [jo.id, 17, "Reading every night"]]) {
    await t.call("records.add", { kind: "gift", id: `g-${who}`, data: { who, stars: n, on: await today(), ...(why ? { why } : {}) } }, asStars);
  }
  await waitCount(app, jo.id, 17);
  check("7. four children each get a panel, children first", (await app.locator("section.panel").evaluateAll((els) => els.map((e) => e.dataset.person))).join() === [mia.id, sam.id, leo.id, jo.id].join(), "");
  await t.waitFor(() => document.getElementById("undo").hidden, null, 9000); // the last give's Undo bar
  const fit4 = await fits(app);
  check("7. four children fit the wall's frame", !fit4.length, fit4.join("; "));
  await t.shot("wall-four-children");
  for (const [id, title, cost, who] of [["pick", "Pick dinner", 10], ["late", "Stay up 30 minutes late", 15], ["ice", "An ice cream", 5], ["friend", "A friend over", 25], ["lego", "A new Lego set", 120, mia.id]]) {
    await t.call("records.add", { kind: "reward", id, data: { title, cost, ...(who ? { who } : {}) } }, asStars);
  }
  await app.locator(`section.panel[data-person="${mia.id}"] .aim`).nth(5).waitFor({ timeout: 3000 });
  const fit6 = await fits(app);
  check("7. six rewards: Mia aims for all six (one is just hers), Sam for five, and it fits", await app.locator(`section.panel[data-person="${mia.id}"] .aim`).count() === 6 && await app.locator(`section.panel[data-person="${sam.id}"] .aim`).count() === 5 && !fit6.length, fit6.join("; "));
  await t.shot("wall-six-rewards");
  await app.locator("main").evaluate((m) => { m.scrollTop = m.scrollHeight; });
  await t.shot("wall-six-rewards-end");
  await app.locator("main").evaluate((m) => { m.scrollTop = 0; });

  await phone.goto(`${PHONE}a/stars`);
  await appReady(phone);
  await papp.locator(`section.panel[data-person="${jo.id}"]`).waitFor({ timeout: 5000 });
  const pfit = await fits(papp);
  check("7. on the phone, six rewards and four children fit its frame", !pfit.length, pfit.join("; "));
  await t.shot("phone-six-rewards", phone);
  await papp.locator("main").evaluate((m) => { m.scrollTop = m.scrollHeight; });
  await t.shot("phone-six-rewards-end", phone);

  // The rewards tab on the phone: add one with the chips, change it, remove it with Undo (the phone's own bar).
  await papp.getByRole("tab", { name: "Rewards" }).click();
  await papp.locator(".reward-row").nth(5).waitFor({ timeout: 3000 });
  await t.shot("phone-rewards", phone);
  await papp.getByRole("button", { name: "Add reward" }).click();
  const addSheet = papp.locator("meadow-sheet");
  await addSheet.getByRole("button", { name: "Movie night", exact: true }).click();
  const chipWorks = (await addSheet.locator("meadow-field input, meadow-field textarea").first().inputValue()) === "Movie night";
  await addSheet.locator("meadow-field input, meadow-field textarea").first().fill("Bike ride");
  await addSheet.getByRole("button", { name: "30", exact: true }).click();
  await t.shot("phone-add-reward", phone);
  await papp.locator("meadow-sheet .actions").getByRole("button", { name: "Add" }).click();
  let added = null;
  for (let i = 0; i < 30 && !added; i++) { const r = (await t.call("records.list", { kind: "reward" }, asStars)).records; if (r.length === 7) added = r; else await new Promise((ok) => setTimeout(ok, 100)); }
  check("7. a reward added on the phone (a name chip fills the name; a price chip sets the price)", chipWorks && Boolean(added && added.some((r) => r.data.title === "Bike ride" && r.data.cost === 30 && !r.data.who)));
  // Hold the actual remove request until an unrelated reward edit has redrawn the phone.
  // The earlier snapshot still contains the removed row. It must stay hidden until Undo.
  const friend = papp.locator('.reward-row[data-reward="friend"]');
  await friend.click();
  const removing = (request) => request.url().endsWith("/api/call") && request.postDataJSON()?.method === "records.remove";
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const delay = async (route) => {
    if (removing(route.request())) await held;
    await route.continue();
  };
  await phone.route("**/api/call", delay);
  try {
    await Promise.all([
      phone.waitForRequest(removing, { timeout: 5000 }),
      papp.locator("meadow-sheet").getByRole("button", { name: "Remove" }).click(),
    ]);
    await t.call("records.change", { kind: "reward", id: "pick", data: { title: "Pick dinner tonight" } }, asStars);
    await papp.locator('.reward-row[data-reward="pick"]', { hasText: "Pick dinner tonight" }).waitFor({ timeout: 5000 });
    check("7. a redraw during removal cannot bring back a pending reward", await friend.count() === 0);
  } finally {
    release();
  }
  const savedFriends = async () => (await t.call("records.list", { kind: "reward" }, asStars)).records.filter(r => r.id === "friend");
  await phone.locator("#undo").waitFor({ timeout: 5000 });
  await phone.unroute("**/api/call", delay); // the held request has reached the server
  const phoneUndo = await phone.locator("#undo-text").textContent();
  const removed = (await savedFriends()).length === 0;
  const hidden = await friend.count() === 0;
  const ownBars = await papp.locator('[role="status"]').count();
  check("7. the saved reward and the phone row are both gone while the phone offers Undo",
    removed && hidden && !ownBars && phoneUndo === "Removed A friend over", JSON.stringify({removed, hidden, ownBars, phoneUndo}));
  await t.shot("phone-undo", phone);
  await phone.click("#undo-btn");
  const visible = await friend.waitFor({ timeout: 5000 }).then(() => true, () => false);
  const broughtBack = await savedFriends();
  const shown = await friend.count();
  check("7. Undo restores the original reward exactly once on the phone and in the home",
    visible && shown === 1 && broughtBack.length === 1 && broughtBack[0].data.title === "A friend over" && broughtBack[0].data.cost === 25,
    JSON.stringify({ visible, shown, saved: broughtBack.length }));

  // Give stars by hand (a Should), and what happened.
  await papp.getByRole("tab", { name: "Stars", exact: true }).click();
  await papp.getByRole("button", { name: "Give stars" }).click();
  await papp.locator("meadow-sheet meadow-people").getByRole("button", { name: "Sam" }).click();
  await papp.locator("meadow-sheet").getByRole("button", { name: "2 stars" }).click();
  await t.shot("phone-give-stars", phone);
  await papp.locator("meadow-sheet .actions").getByRole("button", { name: "Give stars" }).click();
  const t2 = Date.now();
  const onPhone = await waitCount(papp, sam.id, 3, 3000), tPhone = Date.now() - t2;
  const onWall = await waitCount(app, sam.id, 3, 3000), tWall = Date.now() - t2;
  check("Should: 2 stars given by hand to Sam on the phone", onPhone && onWall, `phone ${await countOn(papp, sam.id)} after ${tPhone} ms; wall ${await countOn(app, sam.id)} after ${tWall} ms; gifts saved ${(await t.call("records.list", { kind: "gift" }, asStars)).records.length}`);
  await phone.waitForFunction(() => document.getElementById("undo").hidden, null, { timeout: 9000 }).catch(() => {}); // its Undo bar sits over the foot for a moment
  const seeLooks = async (frame) => frame.locator(`section.panel[data-person="${sam.id}"] button.history`).evaluate((b) => { const c = getComputedStyle(b); return { words: b.textContent, edge: c.borderTopColor, wide: parseFloat(c.borderTopWidth), ink: c.color }; });
  const see = [await seeLooks(app), await seeLooks(papp)];
  check("the way into a person's history looks like a button and says what it does: See what happened, in a frame",
    see.every((s) => s.words === "See what happened" && s.wide >= 1 && !/rgba\(.*, 0\)|transparent/.test(s.edge)), JSON.stringify(see));
  const mains = await papp.locator("body").evaluate(() => [...document.querySelectorAll("main button.primary, .foot button.primary")].filter((b) => b.getClientRects().length).map((b) => b.textContent));
  check("on the phone's Stars screen only one button is in the action color", mains.length === 1 && mains[0] === "Give stars" && await papp.getByRole("button", { name: "Give reward" }).count() > 0, mains.join(", "));
  await papp.locator(`section.panel[data-person="${sam.id}"]`).getByRole("button", { name: "See what happened" }).click();
  await papp.locator(".history-list li").first().waitFor({ timeout: 3000 });
  check("Should: what happened lists earned, given and spent", await papp.locator(".history-list li.earned").count() > 0 && await papp.locator(".history-list li.given").count() === 1 && await papp.locator(".history-list li.spent").count() > 0);
  await t.shot("phone-history", phone);

  // With a PIN set, Give reward is a grown-up thing: the wall's number pad comes up, and the right PIN gives it.
  await t.call("lock.setPin", { pin: "4321" });
  await t.call("lock.close", {});
  await t.home();
  await t.openApplet("stars");
  await appReady();
  const joGive = app.locator(`section.panel[data-person="${jo.id}"] .aim`).first().getByRole("button", { name: "Give reward" });
  await joGive.click();
  const pad = await wall.locator(".pinpad meadow-pin").waitFor({ timeout: 5000 }).then(() => true, () => false);
  await t.settle();
  await t.shot("wall-pin-needed");
  await wall.locator(".pinpad-cancel").click();
  const refused = await app.locator("meadow-notice[tone=wrong]").waitFor({ timeout: 4000 }).then(() => true, () => false);
  const words = refused ? await app.locator("meadow-notice[tone=wrong]").textContent() : "";
  check("with a PIN set, Give reward on the wall brings up the number pad; cancelled, nothing is spent and Stars says why", pad && refused && /PIN|grown-up/i.test(words) && await waitCount(app, jo.id, 17), words);
  await t.shot("wall-pin-cancelled");
  await joGive.click();
  await wall.locator(".pinpad meadow-pin").waitFor({ timeout: 5000 });
  const key = (d) => wall.locator(".pinpad meadow-pin").getByRole("button", { name: d, exact: true }).click();
  for (const d of "1111") await key(d);
  const wrongPin = await wall.locator(".pinpad meadow-pin").getByText(/not/i).waitFor({ timeout: 3000 }).then(() => true, () => false);
  for (const d of "4321") await key(d);
  const padGone = await wall.locator(".pinpad").waitFor({ state: "detached", timeout: 5000 }).then(() => true, () => false);
  const spent5 = await waitCount(app, jo.id, 12, 4000);
  const undone = await t.waitFor(() => !document.getElementById("undo").hidden && /An ice cream given to Josephine-Alexandra/.test(document.getElementById("undo-text").textContent), null, 3000);
  await wall.click("#undo-btn");
  check("with the right PIN the reward is given (a wrong one is refused), and Undo still takes it back", wrongPin && padGone && spent5 && undone && await waitCount(app, jo.id, 17, 4000) && await app.locator("meadow-notice[tone=wrong]").count() === 0);
  await t.call("test.forgetPin", {});

  const errs = t.errors.filter((e) => !/status of 4\d\d/.test(e));
  check("no errors on the pages", errs.length === 0, errs.slice(0, 3).join(" | "));
});
