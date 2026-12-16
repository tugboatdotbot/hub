// "Colors and type", inside Meadow itself: the household makes the wall its own while looking at it.
//
// A sheet rises from the bottom of the wall (or a phone) and asks one thing at a time: the colors (a ready-made
// palette or your own), a second color, the paper, the lettering. Above it is the real screen, Today or an applet
// with the household's own things in it, drawn in the colors being chosen; the tabs at the top of the sheet (or a
// swipe along them) change which screen, and on the wall Day and Night show it at either hour. Only the screen in
// use shows the choice: every other screen keeps the household's look until "Use this". Settings has the same
// choice in full (exact color codes, your own font pair): src/shell/settings-theme.js. The arithmetic and where it
// came from (Known's brand setup): src/shared/theme.js.
//
//   const look = createLook({
//     parent,                 where the sheet goes (the wall's #system, the phone's body)
//     layout,                 "wall" or "phone"
//     screens: () => [{ id, label }], current: () => id, go: (id) => void   the screens to see it on
//     night: { get: () => bool, set: (bool | undefined) => void } | null   Day and Night (the wall only)
//     preview: (theme | undefined) => void   show this theme on this screen (undefined: the household's again)
//     save: (theme) => Promise               keep it (asks for the grown-ups' PIN where needed)
//     touched: () => void                    someone is using the screen (so it doesn't go back to the painting)
//   });
//   look.open(savedTheme); look.close(); look.isOpen

import {
  HARMONIES, NEUTRALS, NEUTRAL_KEYS, PALETTE_PRESETS, FONT_PAIRS,
  checkTheme, cleanHex, colorAdvice, fontOf, fontPairOf, harmonize, neutralRamp, paletteSuggestion, presetColors, themeTokens,
} from "/shared/theme.js";

const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) n.append(k);
  return n;
};
const tap = (node, fn) => { fn(node); return node; };
const button = (text, cls, on) => tap(el("button", { type: "button", className: cls }, text), (b) => b.addEventListener("click", on));
const swatch = (hex) => tap(el("span", { className: "look-sw" }), (s) => { s.style.background = hex; });

const MEADOW_GREEN = "#2d503c";
const MEADOW_PAPER = "#f7f5ee";
const FALLBACK = { serif: "Georgia, serif", slab: "Georgia, serif", sans: "system-ui, sans-serif", display: "system-ui, sans-serif", script: "Georgia, serif", mono: "monospace" };
const familyOf = (f) => `"${f.family}", ${FALLBACK[f.kind]}`;
const MEADOW_FONTS = { heading: 'Georgia, "DM Serif Text", serif', body: '"Segoe UI", "DM Sans", system-ui, sans-serif' };

let styled = false;
function addStyles() {
  if (styled) return;
  styled = true;
  // Its own look, and every family under its own name for the lettering samples (only the letters drawn are fetched).
  document.head.append(el("link", { rel: "stylesheet", href: "/shell/look.css" }), el("link", { rel: "stylesheet", href: "/shell/fonts/theme-fonts.css" }));
}

export function createLook(o) {
  let open = false;
  let theme = { colors: null, fonts: null };
  let saved = "";
  let secondMode = "none"; // a harmony's key, or "none"
  let step = 0;
  let hidden = false; // the choices folded away, to see the whole screen
  let busy = false;

  const sheet = el("section", { className: `look look-${o.layout}`, hidden: true, role: "dialog", ariaLabel: "Colors and type" });
  const tabs = el("div", { className: "look-tabs", role: "tablist", ariaLabel: "See it on" });
  const hours = el("div", { className: "look-hours", role: "group", ariaLabel: "Time of day" });
  const fold = button("Hide choices", "look-fold", () => { hidden = !hidden; draw(); o.touched?.(); });
  const top = el("div", { className: "look-top" }, tabs, o.night ? hours : null, fold);
  const eyebrow = el("p", { className: "look-eyebrow" });
  const title = el("h2", { className: "look-title" });
  const hint = el("p", { className: "look-hint" });
  const body = el("div", { className: "look-body" });
  const reads = el("p", { className: "look-reads", role: "status" });
  const said = el("p", { className: "look-said", role: "alert" });
  const back = button("‹ Back", "look-soft", () => { step = Math.max(0, step - 1); draw(); });
  const next = button("Next ›", "look-soft", () => { step = Math.min(steps().length - 1, step + 1); draw(); });
  const use = button("Use this", "look-main", () => void keep());
  const cancel = button("Keep what we had", "look-quiet", () => close());
  const foot = el("div", { className: "look-foot" }, cancel, el("span", { className: "look-gap" }), back, next, use);
  const main = el("div", { className: "look-main-part" }, el("header", {}, eyebrow, title, hint), body, reads, said);
  sheet.append(top, main, foot);
  o.parent.append(sheet);

  // Someone touching the sheet is using the screen. A swipe along the tabs moves to the next screen or the last.
  sheet.addEventListener("pointerdown", () => o.touched?.());
  let swipe = null;
  top.addEventListener("pointerdown", (e) => { swipe = { x: e.clientX, y: e.clientY }; });
  top.addEventListener("pointerup", (e) => {
    if (!swipe) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    swipe = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const list = o.screens(), i = list.findIndex((s) => s.id === o.current());
    const to = list[Math.max(0, Math.min(list.length - 1, (i < 0 ? 0 : i) + (dx < 0 ? 1 : -1)))];
    if (to && to.id !== o.current()) { o.go(to.id); setTimeout(drawTop, 50); }
  });

  /** The questions, in order. Meadow's own colors have no second color or paper to choose. */
  const steps = () => (theme.colors ? ["colors", "second", "paper", "type"] : ["colors", "type"]);

  function show() { o.preview(JSON.parse(JSON.stringify(theme))); }

  function setPrimary(hex) {
    const primary = cleanHex(hex);
    if (!primary) return;
    if (!theme.colors) {
      const s = paletteSuggestion(primary);
      secondMode = s.second ?? "none";
      theme.colors = { primary, second: s.second ? harmonize(primary, s.second) : null, neutral: s.neutral };
    } else {
      theme.colors = { ...theme.colors, primary, second: secondMode === "none" ? null : harmonize(primary, secondMode) };
    }
    show();
    draw();
  }

  // ---- each question ----

  function tile(on, pick, ...kids) {
    const b = button("", `look-tile${on ? " on" : ""}`, () => { pick(); show(); draw(); o.touched?.(); });
    b.replaceChildren(...kids);
    b.setAttribute("aria-pressed", String(on));
    return b;
  }
  const chip = (label, sub, hex, on, pick) => tap(tile(on, pick, hex ? swatch(hex) : el("span", { className: "look-sw none" }), el("span", { className: "look-name" }, label, sub ? el("small", {}, sub) : null)), (b) => b.classList.add("look-chip"));

  function colorsStep() {
    const c = theme.colors;
    const list = el("div", { className: "look-grid" });
    list.append(tile(!c, () => { theme.colors = null; secondMode = "none"; },
      el("span", { className: "look-sws" }, swatch(MEADOW_GREEN), swatch(MEADOW_PAPER)), el("span", { className: "look-name" }, "Meadow's own")));
    for (const p of PALETTE_PRESETS) {
      const colors = presetColors(p);
      const on = Boolean(c) && c.primary === colors.primary && c.neutral === colors.neutral && (c.second ?? null) === (colors.second ?? null);
      list.append(tile(on, () => { theme.colors = colors; secondMode = p.second ?? "none"; },
        el("span", { className: "look-sws" }, swatch(colors.primary), colors.second ? swatch(colors.second) : null, swatch(neutralRamp(colors.neutral, colors.primary)[100])),
        el("span", { className: "look-name" }, p.name)));
    }
    // Your own: the screen's color picker. (Exact codes can be typed in Settings.)
    const own = c && !PALETTE_PRESETS.some((p) => p.primary === c.primary);
    const picker = el("input", { type: "color", value: c?.primary ?? MEADOW_GREEN, className: "look-picker" });
    picker.setAttribute("aria-label", "Your own main color");
    picker.addEventListener("input", () => setPrimary(picker.value));
    list.append(el("label", { className: `look-tile look-own${own ? " on" : ""}` }, picker, el("span", { className: "look-name" }, "Your own color")));
    const advice = own ? colorAdvice(c.primary) : null;
    return [list, advice ? el("p", { className: "look-advice" }, advice.reason, " ", button(`Use ${advice.better.toUpperCase()} instead`, "look-link", () => setPrimary(advice.better))) : null];
  }

  function secondStep() {
    const p = theme.colors.primary;
    return el("div", { className: "look-chips" },
      chip("None", "Labels in your main color", null, secondMode === "none", () => { secondMode = "none"; theme.colors = { ...theme.colors, second: null }; }),
      ...HARMONIES.map((h) => chip(h.name, h.hint, harmonize(p, h.key), secondMode === h.key, () => { secondMode = h.key; theme.colors = { ...theme.colors, second: harmonize(p, h.key) }; })));
  }

  function paperStep() {
    const p = theme.colors.primary;
    return el("div", { className: "look-chips" }, ...NEUTRAL_KEYS.map((k) => chip(NEUTRALS[k].name, NEUTRALS[k].hint, neutralRamp(k, p)[100], theme.colors.neutral === k, () => { theme.colors = { ...theme.colors, neutral: k }; })));
  }

  function typeStep() {
    const pair = (label, heading, weight, text, on, pick) => tile(on, pick,
      tap(el("span", { className: "look-h" }, "Today"), (s) => { s.style.fontFamily = heading; s.style.fontWeight = weight; }),
      tap(el("span", { className: "look-b" }, "Bins go out tonight"), (s) => { s.style.fontFamily = text; }),
      el("span", { className: "look-name" }, label));
    const list = el("div", { className: "look-grid look-pairs" }, pair("Meadow's own", MEADOW_FONTS.heading, 400, MEADOW_FONTS.body, theme.fonts === null, () => { theme.fonts = null; }));
    for (const p of FONT_PAIRS) {
      const h = fontOf(p.heading), b = fontOf(p.body);
      list.append(pair(p.label, familyOf(h), h.heading, familyOf(b), theme.fonts === p.key, () => { theme.fonts = p.key; }));
    }
    // A pair chosen in Settings that isn't one of these is shown as itself, chosen.
    const own = fontPairOf(theme.fonts);
    if (own && !FONT_PAIRS.some((p) => p.key === theme.fonts)) list.prepend(pair(`${own.heading.family} with ${own.body.family}`, familyOf(own.heading), own.heading.heading, familyOf(own.body), true, () => {}));
    return list;
  }

  const QUESTIONS = {
    colors: { title: "Pick your colors", hint: "A palette, or your own main color. Each part of the screen takes the shade of it that reads.", draw: colorsStep },
    second: { title: "A second color", hint: "For small labels and the ring around what's chosen. Each one goes with your main color.", draw: secondStep },
    paper: { title: "The paper", hint: "What the panels are drawn on. At night it goes dark in the same hue.", draw: paperStep },
    type: { title: "The lettering", hint: "A heading font and a text font. They all come with Meadow.", draw: typeStep },
  };

  // ---- drawing ----

  function drawTop() {
    const now = o.current();
    tabs.replaceChildren(...o.screens().map((s) => tap(button(s.label, `look-tab${s.id === now ? " on" : ""}`, () => { o.go(s.id); o.touched?.(); setTimeout(drawTop, 50); }), (b) => { b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(s.id === now)); })));
    if (o.night) {
      const night = o.night.get();
      hours.replaceChildren(
        tap(button("Day", `look-tab${night ? "" : " on"}`, () => { o.night.set(false); drawTop(); }), (b) => b.setAttribute("aria-pressed", String(!night))),
        tap(button("Night", `look-tab${night ? " on" : ""}`, () => { o.night.set(true); drawTop(); }), (b) => b.setAttribute("aria-pressed", String(night))));
    }
    // A phone's row is narrow: one word, with the whole phrase for a screen reader.
    fold.textContent = o.layout === "phone" ? (hidden ? "Show" : "Hide") : (hidden ? "Show choices" : "Hide choices");
    fold.setAttribute("aria-label", hidden ? "Show choices" : "Hide choices");
  }

  function draw() {
    if (!open) return;
    const list = steps();
    step = Math.min(step, list.length - 1);
    const q = QUESTIONS[list[step]];
    sheet.classList.toggle("folded", hidden);
    drawTop();
    eyebrow.textContent = `Colors and type · ${step + 1} of ${list.length}`;
    title.textContent = q.title;
    hint.textContent = q.hint;
    body.replaceChildren(...[q.draw()].flat().filter(Boolean));
    back.hidden = step === 0;
    next.hidden = step === list.length - 1;
    use.disabled = busy;
    if (theme.colors) {
      const all = checkTheme(themeTokens(theme.colors));
      const bad = all.filter((x) => !x.ok);
      reads.textContent = bad.length ? `${bad.length} of ${all.length} pairs of colors are hard to read: ${bad.map((x) => `${x.label.toLowerCase()} (${x.when})`).join(", ")}.` : "Every word reads, by day and at night.";
      reads.classList.toggle("bad", bad.length > 0);
    } else {
      reads.textContent = "Meadow's own colors.";
      reads.classList.remove("bad");
    }
  }

  async function keep() {
    if (busy) return;
    busy = true;
    said.textContent = "";
    draw();
    try {
      await o.save(JSON.parse(JSON.stringify(theme)));
      saved = JSON.stringify(theme);
      finish(false);
    } catch (e) {
      if (e?.code !== "pin") said.textContent = e?.message ?? "That didn't save.";
    } finally {
      busy = false;
      draw();
    }
  }

  /** Close the sheet. `undo`: go back to the household's look (kept: the screen keeps showing it until the brain says it's saved). */
  function finish(undo) {
    open = false;
    sheet.hidden = true;
    o.night?.set(undefined);
    if (undo) o.preview(undefined);
  }
  function close() { finish(true); }

  return {
    get isOpen() { return open; },
    open(current) {
      addStyles();
      theme = { colors: current?.colors ?? null, fonts: current?.fonts ?? null };
      saved = JSON.stringify(theme);
      secondMode = theme.colors?.second ? (HARMONIES.find((h) => harmonize(theme.colors.primary, h.key) === theme.colors.second)?.key ?? "none") : "none";
      step = 0;
      hidden = false;
      said.textContent = "";
      open = true;
      sheet.hidden = false;
      draw();
      show();
    },
    close,
    redraw: drawTop,
  };
}
