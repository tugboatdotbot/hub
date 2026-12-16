// Whole-wall check. Starts Meadow's brain on a spare port with a fresh data file and a saved forecast,
// opens the wall in headless Edge at 1080 x 1920 on the GPU, walks through an afternoon,
// measures the meadow's frame rate, and saves screenshots to previews/os/.
// The one check that draws the real painting (the others show a still picture in its place).
//
//   node tests/wall.e2e.mjs            (needs the scene built: node tools/prepare.mjs)

import { runCheck } from "./harness.mjs";

const speed = {};
await runCheck({
  id: "wall", shots: "previews/os", painting: true,
  brain: { weather: "rain", tick: 30, lan: false },
  summary: (x) => `Speed: ${JSON.stringify(x.speed)}`,
}, async (t) => {
  t.extra.speed = speed;
  const { check, state, call, waitFor, waitPick } = t;
  let page;
  const applet = () => t.applet();
  const pause = (ms) => page.waitForTimeout(ms); // only to measure frame rates over real time
  const turn = () => t.advance();
  const shot = (name) => t.shot(name);
  async function tapPainting() {
    const ok = await t.tapPainting();
    if (!ok) {
      const what = await page.evaluate(() => { const e = document.elementFromPoint(540, 640); return `${e?.tagName}#${e?.id}.${e?.className}`; });
      console.log(`  (the tap didn't open Today; under the finger: ${what}; scene frames ${await page.evaluate(() => window.__shell.scene()?.frames)})`);
    }
    return ok;
  }
  async function fps(seconds = 5) {
    const a = await page.evaluate(() => window.__shell.scene()?.frames ?? 0);
    await pause(seconds * 1000);
    const b = await page.evaluate(() => window.__shell.scene()?.frames ?? 0);
    return Math.round(((b - a) / seconds) * 10) / 10;
  }
  /** Let the painting draw a few frames (after the sun has moved, say). */
  const drawn = async (n = 3) => waitFor((f) => (window.__shell.scene()?.frames ?? 0) >= f, (await page.evaluate(() => window.__shell.scene()?.frames ?? 0)) + n, 10_000);
  /** Draw a stroke on the note sheet, in sheet coordinates (0..1). */
  async function stroke(points) {
    const box = await applet().locator("#pad").boundingBox();
    const at = ([x, y]) => [box.x + x * box.width, box.y + y * box.height];
    await page.mouse.move(...at(points[0]));
    await page.mouse.down();
    for (let i = 1; i < points.length; i++) {
      const [x0, y0] = points[i - 1], [x1, y1] = points[i];
      for (let k = 1; k <= 6; k++) await page.mouse.move(...at([x0 + ((x1 - x0) * k) / 6, y0 + ((y1 - y0) * k) / 6]));
    }
    await page.mouse.up();
  }
  const circle = (cx, cy, rx, ry, from = 0, to = Math.PI * 2, n = 16) =>
    Array.from({ length: n + 1 }, (_, i) => { const a = from + ((to - from) * i) / n; return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]; });

  try {
    const t0 = Date.now();
    page = await t.openWall({ ready: false });
    const ready = await waitFor(() => window.__shell?.scene()?.ready, null, 180_000);
    check("the meadow loads inside the wall", ready, `${((Date.now() - t0) / 1000).toFixed(1)} s`);
    speed.load = Math.round((Date.now() - t0) / 100) / 10;
    // Hold the picture level, so Automatic doesn't change it while speeds are measured (it starts at Balanced too).
    await call("settings.set", { quality: "balanced" });
    const gpu = await page.frameLocator("#scene").locator("canvas").evaluate((c) => {
      const g = c.getContext("webgl2"); const e = g?.getExtension("WEBGL_debug_renderer_info");
      return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : "unknown";
    }).catch(() => "unknown");
    speed.gpu = gpu;

    // The household, as entered on the settings page.
    const tomorrow = new Date((await state()).now + 86_400_000).getDay();
    await call("settings.set", { members: ["Sam", "Alex"], collection: [{ bin: "Recycling", weekday: tomorrow, time: "07:00" }] });

    // 2. Something worth knowing: rain is coming.
    await t.setTime(14, 40);
    await turn(); // new weather is weighed at the next turn
    const walk = await waitPick("walk");
    const s1 = await state();
    check("rain coming picks the walk slide, with its reason", walk && /rain is likely/.test(s1.pick.reason), s1.pick.reason);
    const sun = s1.sun;
    check("the sun is placed for the town and time", sun.el > 5 && sun.el < 30 && !sun.night, `elevation ${sun.el.toFixed(1)}°`);
    await shot("01-walk");

    // 3. Most of the time, just the painting: slides vary turn by turn.
    const seen = [];
    for (let i = 0; i < 8; i++) {
      await turn();
      const p = (await state()).pick.slide;
      seen.push(p);
      if (p === "meadow-alone" && !seen.slice(0, -1).includes("meadow-alone")) await shot("02-just-the-meadow");
    }
    const alone = seen.filter((x) => x === "meadow-alone").length;
    check("slides rotate, and the painting shows alone part of the time", alone >= 2 && new Set(seen).size >= 2, seen.join(" "));

    // Not now hides a slide for half an hour.
    for (let i = 0; i < 6 && (await state()).pick.slide !== "walk"; i++) await turn();
    await page.click("#not-now");
    await waitFor(() => window.__shell.state().pick.slide !== "walk", null, 5000);
    let hidden = true;
    for (let i = 0; i < 4; i++) { await turn(); if ((await state()).pick.slide === "walk") hidden = false; }
    check("Not now hides the slide", hidden && (await state()).pick.slide !== "walk");

    // 4. Leave a note: touch the painting, choose, draw, name, post.
    const sheet = await tapPainting();
    check("touching the painting opens Today: the day, and everything that can be opened", sheet);
    const today = await page.evaluate(() => ({
      applets: [...document.querySelectorAll("#dock [data-applet]")].map((b) => b.dataset.applet),
      back: document.getElementById("home").textContent, board: document.getElementById("today-board").innerText.replace(/\s+/g, " "),
    }));
    check("Today lists the day, a button for each applet, and one back button that says where it goes",
      ["note", "cook", "timer"].every((x) => today.applets.includes(x)) && today.back === "‹ Meadow" && today.board.length > 0, `${today.applets.join(" ")}; ${today.back}; ${today.board.slice(0, 60)}`);
    await shot("03-today");
    await t.openApplet("note");
    await applet().getByRole("button", { name: "Sam" }).waitFor(); // the applet's script has run
    // The frame may still be moving or covered. Unlike raw mouse coordinates,
    // hover waits for a stable, hit-testable canvas before the first stroke.
    await applet().locator("#pad").hover();
    await stroke([[0.12, 0.30], [0.12, 0.62], [0.16, 0.66], [0.21, 0.63]]); // t
    await stroke([[0.07, 0.40], [0.19, 0.40]]);
    await stroke(circle(0.30, 0.55, 0.06, 0.10, -Math.PI / 2, Math.PI * 1.5)); // o
    await stroke([[0.42, 0.44], [0.42, 0.86]]); // p
    await stroke(circle(0.47, 0.55, 0.055, 0.10, Math.PI, Math.PI * 3));
    await stroke([[0.62, 0.40], [0.66, 0.66], [0.70, 0.40]]); // a little roof-like mark: the shelf
    await stroke([[0.80, 0.86], [0.82, 0.30]]); // an arrow pointing up
    await stroke([[0.74, 0.42], [0.82, 0.30], [0.90, 0.42]]);
    await applet().getByRole("button", { name: "Sam" }).click();
    await applet().getByRole("button", { name: "Take the library books" }).click();
    await applet().locator("#ready button.on").evaluate((b) => Promise.all(b.getAnimations().map((x) => x.finished))); // the chosen chip has taken its color
    await shot("04-note-app");
    await applet().getByRole("button", { name: "Post note" }).click();
    const noteUp = await waitPick("note");
    const s2 = await state();
    check("the posted note goes up at once, with who and why", noteUp && /Sam left a note just now/.test(s2.pick.reason), s2.pick.reason);
    const strokes = s2.signals["notes.latest"]?.data.strokes?.length ?? 0;
    check("the note keeps its drawing", strokes === 8, `${strokes} strokes`);
    await shot("05-note-card");

    // 5. Someone else finds it: between its turns the note stays pinned in the corner of the wall.
    const pinMatches = () => waitFor(() => {
      const s = window.__shell.state();
      const up = s.pick.cards.some((c) => c.data === "notes.latest");
      return document.getElementById("pin").hidden === up;
    }, null, 3000);
    const withPin = [];
    let pinRight = true, pinShot = false, prev = (await state()).pick.slide;
    for (let i = 0; i < 16 && (withPin.length < 2 || !pinShot); i++) {
      await turn();
      if (!(await pinMatches())) pinRight = false;
      const p = (await state()).pick;
      if (p.slide !== prev && p.slide !== "note") {
        withPin.push(p.slide);
        if (p.cards.length && !pinShot) { await shot("11-note-pinned"); pinShot = true; }
      }
      prev = p.slide;
    }
    if (!pinShot && !(await page.isHidden("#pin"))) await shot("11-note-pinned");
    check("a waiting note stays pinned on the wall between its turns", pinRight && withPin.length >= 2, `pinned over: ${withPin.join(" ")}`);

    // Tapping the pin brings the note up now.
    for (let i = 0; i < 6 && (await state()).pick.slide === "note"; i++) await turn();
    await page.click("#pin");
    const pinTap = await waitPick("note", 5000);
    const s3 = await state();
    check("tapping the pinned note brings it up", pinTap && /^Shown because you asked/.test(s3.pick.reason) && (await pinMatches()), s3.pick.reason);

    // Mark done clears it for everyone, with a few seconds to take it back.
    await page.getByRole("button", { name: "Mark done" }).click();
    const offered = await waitFor(() => !document.getElementById("undo").hidden && window.__shell.state().slices.notes.length === 0);
    check("Mark done clears the note and offers Undo", offered && (await state()).pick.slide !== "note", await page.locator("#undo-text").textContent());
    await shot("12-note-undo");
    await page.click("#undo-btn");
    const restored = await waitFor(() => window.__shell.state().slices.notes.length === 1 && window.__shell.state().pick.slide === "note");
    const s4 = await state();
    check("Undo puts the note back, drawing and all", restored && s4.signals["notes.latest"]?.data.strokes?.length === 8 && (await page.isHidden("#undo")));
    await page.getByRole("button", { name: "Mark done" }).click();
    await waitFor(() => window.__shell.state().slices.notes.length === 0);
    check("Mark done clears the note", (await state()).slices.notes.length === 0 && (await state()).pick.slide !== "note" && (await page.isHidden("#pin")));
    check("the Undo offer goes away by itself", await waitFor(() => document.getElementById("undo").hidden, null, 13_000));

    // 6. Cook: open the recipe, go to the roasting step, start its timer, go back to the meadow.
    await tapPainting();
    await t.openApplet("cook");
    await applet().getByRole("button", { name: "Roasted carrot salad" }).click();
    await applet().locator("#title", { hasText: "Heat the oven" }).waitFor();
    await applet().getByRole("button", { name: "Next step" }).click();
    await applet().locator("#title", { hasText: "Prepare the carrots" }).waitFor();
    await applet().getByRole("button", { name: "Next step" }).click();
    await applet().locator("#title", { hasText: "Roast the carrots" }).waitFor();
    const startBtn = applet().getByRole("button", { name: "Start 20-minute carrots timer" });
    await startBtn.click();
    await applet().locator(".timerbox").waitFor();
    check("the recipe's timer starts once, tied to its step", (await state()).slices.timers.length === 1 && (await state()).slices.timers[0].stepId === "roast-carrots");
    await shot("06-cook");
    await t.home();
    let kitchen = false;
    for (let i = 0; i < 8 && !kitchen; i++) { kitchen = (await state()).pick.slide === "kitchen"; if (!kitchen) await turn(); }
    check("back on the meadow, a card keeps the recipe's place", kitchen, (await state()).pick.reason);
    if (kitchen) await shot("07-kitchen-card");

    // 8. Restart the brain: the recipe step and the timer's deadline come back.
    const before = await state();
    await t.brain.restart();
    const back = await waitFor((b) => window.__shell.state()?.boot !== b, before.boot, 20_000);
    const after = await state();
    check("after a restart the wall reconnects by itself", back);
    check("after a restart the recipe step and the timer come back",
      after.slices.cooking.session?.stepId === "roast-carrots" && after.slices.timers[0]?.dueAt === before.slices.timers[0]?.dueAt);

    // Resume from Today, then let the timer come due over the open applet.
    await tapPainting();
    await t.openApplet("cook");
    await applet().locator("#title", { hasText: "Roast the carrots" }).waitFor();
    check("Resume opens the recipe at the same step", true);
    await call("test.clock", { byMs: after.slices.timers[0].dueAt - (await state()).now + 3000 });
    const alert = await waitFor(() => document.querySelectorAll("#alerts .alert").length === 1);
    check("a due timer shows on top of an open applet", alert && (await state()).focus === "cook", await page.locator("#alerts .t").textContent().catch(() => ""));
    await shot("08-timer-alert");
    await page.getByRole("button", { name: "Got it" }).click();
    check("Got it clears the alert", await waitFor(() => document.querySelectorAll("#alerts .alert").length === 0));
    await t.home();

    // 9. Bins, the evening before pickup.
    await t.setTime(18, 30);
    const bins = await waitPick("bins");
    check("the evening before pickup, the bins card shows", bins, (await state()).signals["collection.next"]?.data.title);
    if (bins) await shot("09-bins");

    // 3. Night: only the meadow, slowed down.
    await t.setTime(23, 15);
    const night = await waitPick("meadow-alone");
    const b = await page.evaluate(() => window.__shell.budget());
    check("at night only the meadow shows, slowed down", night && b.fps <= 12, JSON.stringify(b));
    await drawn(); // the painting has taken the night light
    await shot("10-night");

    // A note left at night stays pinned, dimmed, so it's found in the morning.
    await call("notes.post", { text: "Milk for the morning", by: "Alex" });
    const nightPin = await waitFor(() => { const p = document.getElementById("pin"); return !p.hidden && p.classList.contains("quiet"); });
    check("a note left at night stays pinned, dimmed, over the painting alone", nightPin && (await state()).pick.slide === "meadow-alone");
    await shot("13-note-at-night");
    const nightNote = (await state()).slices.notes[0];
    await call("notes.done", { id: nightNote.id, revision: nightNote.revision });

    // Speed: the meadow's frame rate alone, under cards and under an applet.
    await t.setTime(14, 10);
    await call("settings.set", { collection: [] });
    for (let i = 0; i < 10 && (await state()).pick.cards.length; i++) await turn();
    if (!(await state()).pick.cards.length) speed.alone = await fps();
    await page.evaluate(() => window.__shell.call("notes.post", { text: "Back soon", by: "Alex" }));
    await waitPick("note");
    speed.budgetUnderCards = (await page.evaluate(() => window.__shell.budget())).fps;
    speed.underCards = await fps();
    await tapPainting();
    await t.openApplet("timer");
    await applet().locator("#start").waitFor();
    speed.underApplet = await fps(3);
    await t.home();
    await t.openWall({ path: "/?budget=off", ready: false });
    await waitFor(() => window.__shell?.scene()?.ready, null, 180_000);
    await waitPick("note");
    speed.underCardsNoBudget = await fps();
    // When this PC can draw faster than the 30 fps cap, the cap must show; when it can't (a busy PC), the
    // meadow must at least stay at or under the cap. Under an applet it stops either way.
    // A full 20% reduction is possible at 30 fps only from 37.5 fps up.
    // Below that point, still require the actual cap and a full stop.
    const headroom = speed.underCardsNoBudget > 36;
    const expected = Math.max(speed.budgetUnderCards, speed.underCardsNoBudget * 0.8);
    check("the frame budget caps the meadow under cards and stops it under applets",
      speed.budgetUnderCards === 30 && speed.underCards <= 33 && speed.underApplet < 1 && (!headroom || speed.underCards <= expected),
      JSON.stringify(speed) + (headroom ? "" : " · less than 20% headroom at this cap"));

    const real = t.errors.filter((e) => !/ERR_CONNECTION_(RESET|REFUSED)|ERR_INCOMPLETE_CHUNKED_ENCODING/.test(e)); // expected while the brain restarts (Linux words it the third way)
    check("no errors on the page", real.length === 0, real.slice(0, 3).join(" | "));
  } catch (e) {
    check("the walk-through ran to the end", false, e.message.split("\n").slice(0, 4).join(" "));
    if (page) await t.shot("zz-failure").catch(() => {});
    const s = page ? await state().catch(() => null) : null;
    console.log("state at failure:", JSON.stringify({ pick: s?.pick?.slide, focus: s?.focus, cooking: s?.slices?.cooking?.session, errors: t.errors }));
    if (page) console.log("applet error text:", await applet().locator("#error").textContent({ timeout: 2000 }).catch(() => "-"));
  }
});
