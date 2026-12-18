// Settings, "Colors and type": the household's own colors and lettering for the wall's panels, buttons and people.
// Known's brand setup, brought to Meadow (src/shared/theme.js has the arithmetic and where it came from):
//
//   1. Start from a ready-made palette, or Meadow's own.
//   2. A main color, typed or picked. Advice when it is very light, very dark or very bright, never a refusal.
//   3. A second color: a named turn round the color wheel from the main one, none, or your own.
//   4. A background: eight light neutrals, each leaned a little toward the main color.
//   5. Type: Known's 36 font pairs, Meadow's own, or any heading font with any text font. All bundled (src/shell/fonts).
//
// A preview shows the choice as a panel by day and at night, with how every pair of colors reads. Nothing changes on
// the wall until Save (src/shell/settings.js asks this file for the theme with window.meadowTheme.value()).

import {
  HARMONIES, NEUTRALS, NEUTRAL_KEYS, PALETTE_PRESETS, FONT_PAIRS, THEME_FONTS, THEME_KEYS,
  checkTheme, cleanHex, colorAdvice, customPairKey, fontOf, fontPairOf, harmonize, neutralRamp, paletteSuggestion,
  presetColors, secondAdvice, themeTokens, tokenDefaults,
} from "/shared/theme.js";

const box = document.getElementById("theme");
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) n.append(k);
  return n;
};
/** A node, after `fn` has styled it or given it a listener. */
const tap = (node, fn) => { fn(node); return node; };
const swatch = (hex, label = "") => tap(el("span", { className: "sw", title: label }), (s) => { s.style.background = hex; });

// Every family under its own name, for the samples (a browser fetches only the files of the letters it draws).
document.head.append(el("link", { rel: "stylesheet", href: "/shell/fonts/theme-fonts.css" }));
const FALLBACK = { serif: "Georgia, serif", slab: "Georgia, serif", sans: "system-ui, sans-serif", display: "system-ui, sans-serif", script: "Georgia, serif", mono: "monospace" };
const familyOf = (f) => `"${f.family}", ${FALLBACK[f.kind]}`;
const MEADOW_FONTS = { heading: 'Georgia, "DM Serif Text", serif', body: '"Segoe UI", "DM Sans", system-ui, sans-serif' };

// Meadow's own values, from the kit's own file, so "Meadow's own" previews exactly what the wall shows.
let meadow = { day: {}, night: {} };
const meadowReady = fetch("/kit/tokens.css").then((r) => r.text()).then((css) => { meadow = tokenDefaults(css); }).catch(() => {});

const MEADOW_GREEN = "#2d503c";
let theme = { colors: null, fonts: null };
let secondMode = "none"; // a harmony's key, "none", or "own"
let shown = ""; // the theme as the wall has it, to say when this differs

// ---- the parts of the section -------------------------------------------------------------------------------------

const presets = el("div", { className: "tiles palettes" });
const primaryPick = el("input", { type: "color", id: "theme-primary-pick", value: MEADOW_GREEN });
primaryPick.setAttribute("aria-label", "Main color");
const primaryHex = el("input", { type: "text", id: "theme-primary", value: MEADOW_GREEN, maxLength: 7, spellcheck: false, className: "hex" });
primaryHex.setAttribute("aria-label", "Main color, as a code like #2d503c");
const primaryAdvice = el("p", { className: "advice", role: "status" });
const seconds = el("div", { className: "chips" });
const secondPick = el("input", { type: "color", id: "theme-second-pick", value: "#c0602a" });
secondPick.setAttribute("aria-label", "Your own second color");
const secondAdviceLine = el("p", { className: "advice", role: "status" });
const grounds = el("div", { className: "chips" });
const pairs = el("div", { className: "tiles pairs" });
const headingSelect = el("select", { id: "theme-heading" });
headingSelect.setAttribute("aria-label", "Heading font");
const bodySelect = el("select", { id: "theme-body" });
bodySelect.setAttribute("aria-label", "Text font");
const previewDay = el("div", { className: "tp", ariaLabel: "By day" });
const previewNight = el("div", { className: "tp", ariaLabel: "At night" });
const reads = el("p", { className: "reads", role: "status" });
const changed = el("p", { className: "hint", id: "theme-changed" });
const colorParts = el("div", { className: "color-parts" });

for (const f of THEME_FONTS) headingSelect.append(new Option(f.family, f.slug));
for (const f of THEME_FONTS.filter((x) => x.body)) bodySelect.append(new Option(f.family, f.slug));

colorParts.append(
  el("h3", {}, "Second color"),
  el("p", { className: "hint" }, "For small labels and the keyboard's ring. Each is a turn round the color wheel from the main color, so the two look chosen together."),
  seconds, secondAdviceLine,
  el("h3", {}, "Background"),
  el("p", { className: "hint" }, "The panels' paper. Each is leaned a little toward the main color. At night the paper goes dark in the same hue."),
  grounds,
);

box.append(
  el("h3", {}, "Color palettes"),
  presets,
  el("h3", {}, "Main color"),
  el("p", { className: "hint" }, "Buttons, ticks and anything that is on. Type a code or pick one; any color works, because each part takes the shade of it that reads."),
  el("div", { className: "row" }, primaryPick, primaryHex),
  primaryAdvice,
  colorParts,
  el("h3", {id:"font-pairs",tabIndex:-1}, "Type"),
  el("p", { className: "hint" }, "A heading font and a text font. All of them are kept on the wall, so nothing is fetched from the internet."),
  pairs,
  el("details", { className: "own-pair" },
    el("summary", {}, "Choose your own pair"),
    el("div", { className: "grid" },
      el("div", {}, el("label", { htmlFor: "theme-heading" }, "Headings"), headingSelect),
      el("div", {}, el("label", { htmlFor: "theme-body" }, "Text"), bodySelect)),
  ),
  el("h3", {id:"theme-preview",tabIndex:-1}, "How it looks"),
  el("div", { className: "previews" }, el("figure", {}, previewDay, el("figcaption", {}, "By day")), el("figure", {}, previewNight, el("figcaption", {}, "At night"))),
  reads,
  changed,
);

// ---- drawing ------------------------------------------------------------------------------------------------------

function presetTile(name, colors, on, pick) {
  const ground = colors ? neutralRamp(colors.neutral, colors.primary)[100] : "#f7f5ee";
  const b = el("button", { type: "button", className: `tile${on ? " on" : ""}` },
    el("span", { className: "sws" },
      swatch(colors ? colors.primary : MEADOW_GREEN), colors?.second ? swatch(colors.second) : null, swatch(ground)),
    el("span", { className: "name" }, name));
  b.setAttribute("aria-pressed", String(on));
  b.addEventListener("click", pick);
  return b;
}

function drawPresets() {
  const c = theme.colors;
  const tiles = [presetTile("Meadow's own", null, c === null, () => { theme.colors = null; secondMode = "none"; draw(); })];
  for (const p of PALETTE_PRESETS) {
    const colors = presetColors(p);
    const on = c !== null && c.primary === colors.primary && c.neutral === colors.neutral && (c.second ?? null) === (colors.second ?? null);
    tiles.push(presetTile(p.name, colors, on, () => { theme.colors = colors; secondMode = p.second ?? "none"; draw(); }));
  }
  presets.replaceChildren(...tiles);
}

function chip(label, hint, hex, on, pick) {
  const b = el("button", { type: "button", className: `chip${on ? " on" : ""}`, title: hint }, hex ? swatch(hex) : el("span", { className: "sw none" }), el("span", {}, label));
  b.setAttribute("aria-pressed", String(on));
  b.addEventListener("click", pick);
  return b;
}

function drawColors() {
  const c = theme.colors;
  const primary = c?.primary ?? MEADOW_GREEN;
  if (document.activeElement !== primaryHex) primaryHex.value = primary;
  primaryPick.value = primary;
  const advice = c ? colorAdvice(primary) : null;
  primaryAdvice.replaceChildren(...(advice ? [advice.reason, " ", tap(el("button", { type: "button", className: "link" }, `Use ${advice.better} instead`), (b) => b.addEventListener("click", () => setPrimary(advice.better)))] : []));
  colorParts.hidden = c === null;
  if (c === null) return;
  seconds.replaceChildren(
    chip("None", "One color only: labels are the main color, darker", null, secondMode === "none", () => setSecond("none")),
    ...HARMONIES.map((h) => chip(h.name, h.hint, harmonize(primary, h.key), secondMode === h.key, () => setSecond(h.key))),
    el("label", { className: `chip own${secondMode === "own" ? " on" : ""}` }, secondPick, el("span", {}, "Your own")),
  );
  const near = secondMode === "own" && c.second ? secondAdvice(primary, c.second) : null;
  secondAdviceLine.replaceChildren(...(near ? [`This sits between the named turns round the wheel; ${near.name} is close and looks more chosen.`, " ",
    tap(el("button", { type: "button", className: "link" }, `Use ${near.name}`), (b) => b.addEventListener("click", () => setSecond(near.harmony)))] : []));
  grounds.replaceChildren(...NEUTRAL_KEYS.map((k) => chip(NEUTRALS[k].name, NEUTRALS[k].hint, neutralRamp(k, primary)[100], c.neutral === k, () => { theme.colors = { ...theme.colors, neutral: k }; draw(); })));
}

function pairTile(label, heading, body, on, pick) {
  const b = el("button", { type: "button", className: `tile pair${on ? " on" : ""}` },
    tap(el("span", { className: "h" }, "Today"), (s) => { s.style.fontFamily = heading.css; s.style.fontWeight = heading.weight; }),
    tap(el("span", { className: "b" }, "Bins go out tonight"), (s) => { s.style.fontFamily = body; }),
    el("span", { className: "name" }, label));
  b.setAttribute("aria-pressed", String(on));
  b.addEventListener("click", pick);
  return b;
}

function drawFonts() {
  const tiles = [pairTile("Meadow's own", { css: MEADOW_FONTS.heading, weight: 400 }, MEADOW_FONTS.body, theme.fonts === null, () => { theme.fonts = null; draw(); })];
  for (const p of FONT_PAIRS) {
    const h = fontOf(p.heading), b = fontOf(p.body);
    tiles.push(pairTile(p.label, { css: familyOf(h), weight: h.heading }, familyOf(b), theme.fonts === p.key, () => { theme.fonts = p.key; draw(); }));
  }
  pairs.replaceChildren(...tiles);
  const pair = fontPairOf(theme.fonts);
  headingSelect.value = pair?.heading.slug ?? "fraunces";
  bodySelect.value = pair?.body.slug ?? "nunito";
}

/** The tokens the preview is drawn with: the theme's, over Meadow's own. */
function previewTokens() {
  const t = theme.colors ? themeTokens(theme.colors) : null;
  const pair = fontPairOf(theme.fonts);
  const fonts = pair
    ? { "--font-heading": familyOf(pair.heading), "--font-body": familyOf(pair.body), "--heading-weight": String(pair.heading.heading) }
    : { "--font-heading": MEADOW_FONTS.heading, "--font-body": MEADOW_FONTS.body, "--heading-weight": "400" };
  return {
    day: { ...meadow.day, ...(t?.day ?? {}), ...fonts },
    night: { ...meadow.night, ...(t?.night ?? {}), ...fonts },
    checked: t,
  };
}

const PEOPLE = ["Sam", "Ada", "Lee", "Mo"];
function panel(node, vars) {
  for (const k of [...THEME_KEYS, "--heading-weight"]) if (vars[k] !== undefined) node.style.setProperty(k, vars[k]);
  const row = (text, who, done) => el("li", { className: done ? "done" : "" },
    el("span", { className: "tick" }, done ? "✓" : ""), el("span", { className: "t" }, text),
    tap(el("span", { className: "who" }, PEOPLE[who][0]), (s) => { s.style.background = `var(--person-${who + 1})`; s.style.color = `var(--on-person-${who + 1})`; }));
  node.replaceChildren(
    el("p", { className: "eyebrow" }, "Chores"),
    el("h4", {}, "Today"),
    el("ul", {}, row("Feed the cat", 0, true), row("Empty the dishwasher", 1, false), row("Water the basil", 2, false), row("Take out recycling", 3, false)),
    el("p", { className: "quiet" }, "1 of 4 done", el("span", { className: "star" }, " ★ 12")),
    el("div", { className: "people" }, ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => tap(el("span"), (s) => { s.style.background = `var(--person-${i})`; }))),
    el("div", { className: "buttons" }, el("span", { className: "action" }, "Add chore"), el("span", { className: "soft" }, "Not now")),
  );
}

function drawPreview() {
  const v = previewTokens();
  panel(previewDay, v.day);
  panel(previewNight, v.night);
  if (!v.checked) {
    reads.textContent = "Meadow's own colors: every word reads by day and at night.";
    reads.className = "reads";
  } else {
    const all = checkTheme(v.checked);
    const bad = all.filter((x) => !x.ok);
    reads.className = `reads${bad.length ? " bad" : ""}`;
    reads.textContent = bad.length
      ? `${bad.length} of ${all.length} pairs fall short: ${bad.map((x) => `${x.label.toLowerCase()} (${x.when}, ${x.ratio.toFixed(1)}:1, needs ${x.minimum}:1)`).join("; ")}.`
      : `Every word reads by day and at night: all ${all.length} pairs of colors pass, with the wall's text at 7:1 or more.`;
  }
  changed.textContent = JSON.stringify(theme) === shown ? "" : "Not on the wall yet: press Save.";
}

function draw() {
  const active = document.activeElement;
  const group = active.closest(".tiles,.chips");
  const index = group ? [...group.children].indexOf(active) : -1;
  drawPresets();
  drawColors();
  drawFonts();
  drawPreview();
  const chosen = group => group.querySelector(".on .name")?.textContent;
  const colors = chosen(presets) ?? "Custom";
  const fonts = chosen(pairs) ?? "Custom";
  document.getElementById("theme-current").textContent = colors === fonts && colors === "Meadow's own" ?
    "Meadow’s original colors and type" : colors + " colors · " + fonts + " type";
  if (index >= 0) group.children[index]?.focus({ preventScroll:true });
  box.dispatchEvent(new Event("themechange"));
}

// ---- choosing -----------------------------------------------------------------------------------------------------

function setPrimary(hex) {
  const primary = cleanHex(hex);
  if (!primary) return;
  if (theme.colors === null) {
    // Starting from Meadow's own: suggest the rest the way Known does (a ready-made color brings its own palette).
    const s = paletteSuggestion(primary);
    secondMode = s.second ?? "none";
    theme.colors = { primary, second: s.second ? harmonize(primary, s.second) : null, neutral: s.neutral };
  } else {
    const second = secondMode === "none" ? null : secondMode === "own" ? theme.colors.second : harmonize(primary, secondMode);
    theme.colors = { ...theme.colors, primary, second };
  }
  draw();
}

function setSecond(mode) {
  secondMode = mode;
  const primary = theme.colors.primary;
  const second = mode === "none" ? null : mode === "own" ? cleanHex(secondPick.value) : harmonize(primary, mode);
  theme.colors = { ...theme.colors, second };
  draw();
}

primaryPick.addEventListener("input", () => setPrimary(primaryPick.value));
primaryHex.addEventListener("input", () => { if (cleanHex(primaryHex.value) && /^#?[0-9a-f]{6}$/i.test(primaryHex.value.trim())) setPrimary(primaryHex.value); });
primaryHex.addEventListener("change", () => { if (!cleanHex(primaryHex.value)) primaryHex.value = theme.colors?.primary ?? MEADOW_GREEN; else setPrimary(primaryHex.value); });
secondPick.addEventListener("input", () => setSecond("own"));
const ownPair = () => { theme.fonts = customPairKey(headingSelect.value, bodySelect.value); draw(); };
headingSelect.addEventListener("change", ownPair);
bodySelect.addEventListener("change", ownPair);

/** Which harmony a saved second color is (so its chip shows chosen), "own" for any other, "none" for none. */
function modeOf(colors) {
  if (!colors?.second) return "none";
  return HARMONIES.find((h) => harmonize(colors.primary, h.key) === colors.second)?.key ?? "own";
}

window.meadowTheme = {
  /** The theme to save. */
  value: () => JSON.parse(JSON.stringify(theme)),
  /** The wall's theme, as settings.js read it: shown unless someone is in the middle of choosing. */
  show(saved) {
    const next = { colors: saved?.colors ?? null, fonts: saved?.fonts ?? null };
    const dirty = shown && JSON.stringify(theme) !== shown;
    shown = JSON.stringify(next);
    if (dirty) return drawPreview();
    theme = next;
    secondMode = modeOf(theme.colors);
    if (secondMode === "own") secondPick.value = theme.colors.second;
    draw();
  },
};
await meadowReady;
draw();
if (window.meadowSettingsTheme !== undefined) window.meadowTheme.show(window.meadowSettingsTheme);
