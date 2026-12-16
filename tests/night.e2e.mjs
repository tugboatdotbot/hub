// The wall at night. The brain says when it's night (sun.night, src/core/signals.ts); the wall's page and every applet's
// frame then carry data-night, and the kit's night colors (src/kit/tokens.css, [data-night]) replace the day's.
// This check moves the test clock past dusk with an applet open, then past first light, and checks both turn
// without a reload; it measures the text on Today, a card, Connect a phone, the Undo bar and every applet against
// what's behind it; it reads the code to scan back from a night picture (dark squares on a light tile, as by day);
// and it saves night pictures of Today, a card, Connect a phone, the Undo bar and four applets to
// previews/v0.1/night/.
//
//   node tests/night.e2e.mjs

import { runCheck } from "./harness.mjs";

/** Relative luminance (WCAG) of a computed CSS color, "rgb(r, g, b)". */
const lumOf = (css) => {
  const [r, g, b] = (css.match(/[\d.]+/g) ?? []).slice(0, 3).map((v) => { v = Number(v) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratioOf = (a, b) => {
  const x = lumOf(a), y = lumOf(b);
  return Math.round(((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)) * 100) / 100;
};

await runCheck({ id: "night" }, async (t) => {
  const { check, call, state, waitFor } = t;
  const page = await t.openWall();
  const fam = await t.sampleFamily();
  const { Ana, Mia, Sam } = Object.fromEntries(fam.map((p) => [p.name, p]));

  // Something to show: chores for the children, a shopping list, a note.
  const chores = { as: "applet:chores" }, lists = { as: "applet:lists" };
  await call("records.add", { kind: "chore", id: "c1", data: { title: "Feed the cat", who: Sam.id, repeat: { every: "day" }, stars: 1 } }, chores);
  await call("records.add", { kind: "chore", id: "c2", data: { title: "Set the table", who: Mia.id, repeat: { every: "day" }, band: "Evening" } }, chores);
  await call("records.add", { kind: "chore", id: "c3", data: { title: "Water the plants", who: Ana.id, repeat: { every: "day" } } }, chores);
  for (const [i, text] of ["Milk", "Eggs", "Bread", "Apples"].entries()) {
    await call("records.add", { kind: "item", id: `s${i}`, data: { list: "shopping", text, done: i === 3, ...(i === 3 ? { doneAt: (await state()).now } : {}) } }, lists);
  }

  /** Move the test clock to a moment (ms) and wait until the wall has it. */
  async function moveTo(at) {
    await call("test.clock", { byMs: at - (await state()).now, tick: true });
    await waitFor((x) => Math.abs(window.__shell.state().now - x) < 20_000, at);
  }
  const frameOf = async () => (await page.$("#applet-frame"))?.contentFrame();
  const nightIn = async (where) => where.evaluate(() => document.documentElement.hasAttribute("data-night"));
  const waitNight = async (on) => {
    const wall = await waitFor((x) => document.documentElement.hasAttribute("data-night") === x, on, 5000);
    const f = await frameOf();
    const frame = f ? await f.waitForFunction((x) => document.documentElement.hasAttribute("data-night") === x, on, { timeout: 5000, polling: 100 }).then(() => true, () => false) : false;
    return { wall, frame };
  };

  // ---- the afternoon: day colors; then past dusk with Chores open --------------------------------------------------
  await t.setTime(14, 0);
  await t.openApplet("chores");
  check("in the afternoon the wall and an applet have the day's colors", !(await nightIn(page)) && !(await nightIn(await frameOf())) && (await state()).sun.night === false);

  const { sunset, sunrise } = (await state()).signals["daylight.today"].data;
  await moveTo(sunset + 10 * 60_000);
  check("ten minutes after sunset it is still dusk: day colors", (await state()).sun.night === false && !(await nightIn(page)));
  // Watch how the wall's page turns: a fade (a view transition of the whole page) as long as --night-fade.
  await page.evaluate(() => {
    window.__fades = [];
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = (fn) => {
      const vt = start(fn);
      vt.ready.then(() => window.__fades.push(Math.max(0, ...document.getAnimations().filter((a) => a.effect?.pseudoElement?.startsWith("::view-transition")).map((a) => Number(a.effect.getTiming().duration) || 0))), () => window.__fades.push(-1));
      return vt;
    };
  });
  await moveTo(sunset + 60 * 60_000);
  const dusk = await waitNight(true);
  check("past dusk the wall turns to night colors by itself", (await state()).sun.night && dusk.wall);
  check("and so does the open applet's frame, without reopening", dusk.frame);
  // The DOM changes before the browser resolves ViewTransition.ready.
  await waitFor(() => window.__fades.length > 0, null, 5000);
  const fades = await page.evaluate(() => window.__fades);
  check("the wall fades into its night colors, once, over a second and a half (no flash)", fades.length === 1 && fades[0] === 1500, JSON.stringify(fades));
  check("the change has finished and left nothing moving", await t.settle());
  const paper = await page.evaluate(() => getComputedStyle(document.querySelector("#applet .panel")).backgroundColor);
  check("the panel behind an applet is dark at night", /rgb\((\d+), (\d+), (\d+)\)/.test(paper) && paper.match(/\d+/g).slice(0, 3).every((v) => Number(v) < 80), paper);

  // ---- how readable it is: every piece of text against the solid color behind it ----------------------------------
  // Large text (32 px and up on the 1080-wide wall) needs 3 to 1; the rest 4.5 to 1 (WCAG AA). Text straight on the
  // painting has no solid color behind it and isn't measured here; nor are things drawn faint on purpose.
  const measure = (where) => where.evaluate(() => {
    const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const rgba = (css) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = "#000"; cv.fillStyle = css; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data]; };
    const lum = (c) => { const [r, g, b] = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const out = [];
    for (const el of document.querySelectorAll("body *")) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!own || !el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight) continue;
      let faint = false, back = null;
      for (let a = el; a && a !== document.documentElement; a = a.parentElement) {
        const s = getComputedStyle(a);
        if (Number(s.opacity) < 0.9) faint = true;
        if (back) continue;
        if (s.backgroundImage !== "none") { back = "image"; continue; }
        const c = rgba(s.backgroundColor);
        if (c[3] >= 240) back = c;
      }
      if (faint || !back || back === "image") continue;
      const s = getComputedStyle(el);
      const text = rgba(s.color);
      const x = lum(text), y = lum(back);
      const ratio = (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
      const size = parseFloat(s.fontSize);
      const need = size >= 32 || (size >= 24 && Number(s.fontWeight) >= 700) ? 3 : 4.5;
      out.push({ text: el.textContent.trim().slice(0, 24), ratio: Math.round(ratio * 100) / 100, need });
    }
    return out;
  });
  /** The contrast of one element's words on its own background (both solid). */
  const contrast = (where, selector) => where.evaluate((sel) => {
    const s = getComputedStyle(document.querySelector(sel));
    return { text: s.color, back: s.backgroundColor };
  }, selector).then((x) => ({ ...x, ratio: ratioOf(x.text, x.back) }));
  const judge = (name, list) => {
    const low = list.filter((x) => x.ratio < x.need);
    const least = list.reduce((a, b) => (a && a.ratio < b.ratio ? a : b), null);
    check(`at night ${name}: every text is readable on what's behind it`, list.length > 0 && low.length === 0,
      low.length ? low.slice(0, 5).map((x) => `"${x.text}" ${x.ratio}`).join(" | ") : `${list.length} texts; the closest "${least?.text}" at ${least?.ratio}`);
  };

  judge("in Chores", await measure(await frameOf()));
  await t.shot("chores");
  await t.home();

  await t.openApplet("lists");
  check("an applet opened after dark starts in night colors", await nightIn(await frameOf()));
  judge("in Lists", await measure(await frameOf()));
  await t.shot("lists");

  // Undo at night: clearing the ticked thing offers it back in the wall's own bar, a light button on dark glass.
  await t.applet().locator("#clear").click();
  const undoShown = await waitFor(() => !document.getElementById("undo").hidden, null, 5000);
  await t.settle();
  const undo = await contrast(page, "#undo-btn");
  check("at night the Undo bar's button reads: its word on its own light paper", undoShown && undo.ratio >= 4.5, `${undo.text} on ${undo.back}: ${undo.ratio}`);
  await t.shot("undo");
  await page.click("#undo-btn");
  check("and Undo still takes it back", await waitFor(() => document.getElementById("undo").hidden, null, 3000) && await t.applet().getByRole("checkbox", { name: "Apples" }).waitFor({ timeout: 5000 }).then(() => true, () => false));
  await t.home();

  // Cook, with a step's timer running, then done.
  await t.openApplet("cook");
  const cook = t.applet();
  await cook.getByRole("button", { name: "Roasted carrot salad" }).click();
  await cook.locator("#title", { hasText: "Heat the oven" }).waitFor();
  for (const title of ["Prepare the carrots", "Roast the carrots"]) {
    await cook.getByRole("button", { name: "Next step" }).click();
    await cook.locator("#title", { hasText: title }).waitFor();
  }
  await cook.getByRole("button", { name: "Start 20-minute carrots timer" }).click();
  await cook.locator(".timerbox").waitFor();
  await t.settle();
  judge("in Cook, with a timer running", await measure(await frameOf()));
  await t.shot("cook");
  await moveTo((await state()).now + 21 * 60_000);
  await cook.locator(".timerbox.due").waitFor({ timeout: 5000 });
  await t.settle(); // the panel moves down under the wall's alert
  judge("in Cook, with the timer done", await measure(await frameOf()));
  await cook.getByRole("button", { name: "Got it" }).click();
  check("Got it in Cook stops the timer, and the wall's alert goes", await waitFor(() => !document.querySelector("#alerts .alert"), null, 5000));
  await t.home();

  // Note, with a ready-made line chosen (it shows on a strip of the note's own paper).
  await t.openApplet("note");
  await t.applet().getByRole("button", { name: "Back soon" }).click();
  await t.applet().locator("#typed").waitFor();
  // Sample both directions in the same frame as the change. Waiting for a screenshot
  // can miss a cross-fade through unreadable colors when foreground and fill swap.
  const choiceFades = await t.applet().getByRole("button", { name: "Back soon" }).evaluate((choice) => {
    const colors = [];
    for (let i = 0; i < 2; i++) {
      for (const a of choice.getAnimations()) a.finish();
      choice.click();
      for (const a of choice.getAnimations()) {
        if (["color", "background-color"].includes(a.transitionProperty)) colors.push(a.transitionProperty);
      }
    }
    return colors;
  });
  check("the note choice switches text and fill together without fading through low contrast", choiceFades.length === 0, choiceFades.join(", "));
  judge("in Note, with a ready-made line chosen", await measure(await frameOf()));
  await t.shot("note");
  await t.home();

  // The other applets, each as it opens.
  for (const [id, name] of [["meals", "Meals"], ["stars", "Stars"], ["calendar", "Calendar"], ["timer", "Timer"]]) {
    await t.openApplet(id);
    judge(`in ${name}`, await measure(await frameOf()));
    await t.home();
  }

  await t.tapPainting();
  judge("on Today", await measure(page));
  await t.shot("today");

  // Connect a phone: its words, and the code to scan. A phone's camera reads dark squares on light; many can't read
  // a code drawn the other way round, so the code keeps its day colors at night (--qr-light, --qr-dark).
  await page.click('#today-quiet [data-action="connect"]');
  const codeShown = await waitFor(() => !document.getElementById("connect").hidden && document.querySelector("#connect meadow-qr svg"), null, 5000);
  await t.settle();
  judge("on Connect a phone", await measure(page));
  const qr = await page.evaluate(() => {
    const el = document.querySelector("#connect meadow-qr");
    const fill = (sel) => getComputedStyle(el.querySelector(sel)).fill;
    return { light: fill(".light"), dark: fill(".dark"), rows: el.code.rows.map((r) => r.map((d) => (d ? 1 : 0))) };
  });
  const qrRatio = ratioOf(qr.dark, qr.light);
  check("at night the code to scan is still dark squares on a light tile", codeShown && lumOf(qr.dark) < lumOf(qr.light) && qrRatio >= 7, `${qr.dark} on ${qr.light}: ${qrRatio}`);
  // No QR reader is installed here, so the code is read back the way a camera starts: every square of the night
  // picture, dark if darker than halfway between its darkest and lightest, must be the square the encoder drew
  // (and the four-square edge around it light). The encoder itself is checked against an independent one (kit check).
  const png = await page.locator("#connect meadow-qr").screenshot({ type: "png" });
  const read = await page.evaluate(async ([b64, rows]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const cv = document.createElement("canvas");
    cv.width = img.width; cv.height = img.height;
    const g = cv.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const n = rows.length, whole = n + 8, step = img.width / whole, lum = [];
    for (let y = 0; y < whole; y++) for (let x = 0; x < whole; x++) {
      const [r, gr, b] = g.getImageData(Math.floor((x + 0.5) * step), Math.floor((y + 0.5) * step), 1, 1).data;
      lum.push(0.2126 * r + 0.7152 * gr + 0.0722 * b);
    }
    const cut = (Math.min(...lum) + Math.max(...lum)) / 2;
    let wrong = 0;
    for (let y = 0; y < whole; y++) for (let x = 0; x < whole; x++) {
      const inside = x >= 4 && y >= 4 && x < n + 4 && y < n + 4;
      if ((lum[y * whole + x] < cut) !== (inside && rows[y - 4][x - 4] === 1)) wrong++;
    }
    return { wrong, squares: whole * whole, size: img.width };
  }, [png.toString("base64"), qr.rows]);
  check("read back from the night picture, the code is the one drawn, square for square", read.wrong === 0, `${read.wrong} of ${read.squares} squares wrong, ${read.size} px wide`);
  await t.shot("connect");
  await page.click("#connect-done");
  await t.home();

  // A card on the painting: a note left at night.
  await call("notes.post", { text: "Milk for the morning", by: "Ana" });
  await t.waitPick("note");
  await t.settle();
  judge("on a card", await measure(page));
  await t.shot("note-card");
  const note = (await state()).slices.notes[0];
  await call("notes.done", { id: note.id, revision: note.revision });

  // ---- first light, with an applet open again --------------------------------------------------------------------
  await t.openApplet("chores");
  await moveTo(sunrise + 24 * 3600_000 - 60 * 60_000);
  check("an hour before sunrise it is still night", (await state()).sun.night && (await nightIn(page)));
  await moveTo(sunrise + 24 * 3600_000 + 30 * 60_000);
  const dawn = await waitNight(false);
  check("after sunrise the wall and the open applet's frame go back to day colors", !(await state()).sun.night && dawn.wall && dawn.frame);

  const real = t.errors.filter((e) => !/ERR_CONNECTION_(RESET|REFUSED)/.test(e));
  check("no errors on the page", real.length === 0, real.slice(0, 3).join(" | "));
});
