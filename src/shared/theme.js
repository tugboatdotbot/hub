// A household's own colors and type for the wall (Settings, "Colors and type"). The brain and the settings page both
// use this file: the brain to validate a theme and serve /kit/theme.css, the page to preview it as it's chosen.
//
// Adapted from Known's brand setup: one main
// color becomes a 100-900 ramp built in OKLCH; a second color comes from a named turn round the color wheel; the
// background is one of eight light neutrals leaned toward the main color; ready-made palettes are the first choice.
// What's Meadow's own is the mapping onto src/kit/tokens.css, a night version of every color, and the eight people.
//
// 🚨 EVERY COLOR THE WALL SETS TEXT IN IS WORKED OUT, NOT PICKED: each role walks the lightness of its own hue until
// it reaches its contrast against every ground it sits on (text 4.5:1, body text 7:1 for a wall read from across
// the kitchen, things to touch 3:1), by day and by night. So any color a household types becomes a wall that reads;
// `checkTheme` measures the pairs, and tests/theme.test.ts runs every preset, background and harmony through it.
//
// A theme is { colors: null | { primary, second, neutral }, fonts: null | pair key }. null keeps Meadow's own.

import { THEME_FACES } from "./theme-faces.js";
import { FONT_PAIRS, THEME_FONTS, customPairKey, fontOf, fontPairOf } from "./theme-fonts.js";

export { FONT_PAIRS, THEME_FONTS, customPairKey, fontOf, fontPairOf };

// ---- color arithmetic ---------------------------------------------------------------------------------------------

export function parseHex(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
const clamp255 = (n) => Math.max(0, Math.min(255, Math.round(n)));
export const toHex = ([r, g, b]) => `#${[r, g, b].map((n) => clamp255(n).toString(16).padStart(2, "0")).join("")}`;
/** A color written as #rrggbb in lower case, or null. */
export const cleanHex = (hex) => { const c = parseHex(hex); return c ? toHex(c) : null; };

export function luminance(hex) {
  const [r, g, b] = parseHex(hex).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** [lightness 0..1, chroma, hue in degrees] */
export function toOklch(hex) {
  const [r8, g8, b8] = parseHex(hex) ?? [0, 0, 0];
  const r = toLinear(r8 / 255), g = toLinear(g8 / 255), b = toLinear(b8 / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const H = (Math.atan2(B, A) * 180) / Math.PI;
  return [L, Math.hypot(A, B), H < 0 ? H + 360 : H];
}
function lchToRgb([L, C, H]) {
  const a = C * Math.cos((H * Math.PI) / 180), b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}
/** Back to hex, giving up chroma (never lightness or hue) until the color fits the screen. */
export function fromOklch([L, C, H]) {
  let c = C;
  const out = (rgb) => toHex(rgb.map((v) => toGamma(Math.min(1, Math.max(0, v))) * 255));
  for (let k = 0; k < 40; k += 1) {
    const rgb = lchToRgb([L, c, H]);
    if (rgb.every((v) => v >= -0.0005 && v <= 1.0005)) return out(rgb);
    c *= 0.9;
  }
  return out(lchToRgb([L, 0, H]));
}
const hueToward = (a, b, t) => { const d = ((b - a + 540) % 360) - 180; return (a + d * t + 360) % 360; };
const hueApart = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
export function mix(a, b, t) {
  const x = parseHex(a), y = parseHex(b);
  return toHex([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * t));
}

/**
 * The first color of this hue and chroma, from lightness `from` toward `to`, that passes `ok`; the end of the walk if
 * none does (it is then as far as the hue goes, and `checkTheme` says so).
 */
function walk(h, c, from, to, ok) {
  const step = from > to ? -0.005 : 0.005;
  let last = fromOklch([from, c, h]);
  for (let L = from; step < 0 ? L >= to : L <= to; L += step) {
    last = fromOklch([L, c, h]);
    if (ok(last)) return last;
  }
  return last;
}

// ---- Known's palette: a ramp, eight backgrounds, eight harmonies, sixteen ready-made palettes ---------------------

export const RAMP_STEPS = [100, 200, 300, 400, 500, 600, 700, 800, 900];

/** The 100-900 ramp round a color at 500: lighter steps rise toward paper and soften, darker ones keep their color. */
export function rampOf(base) {
  const b = cleanHex(base);
  const [l, c, h] = toOklch(b);
  const up = (t) => fromOklch([l + (0.975 - l) * t, c * (1 - 0.7 * t), h]);
  const down = (t) => fromOklch([l - (l - 0.17) * t, c * (1 - 0.3 * t), h]);
  return { 100: up(0.88), 200: up(0.68), 300: up(0.47), 400: up(0.24), 500: b, 600: down(0.22), 700: down(0.44), 800: down(0.66), 900: down(0.86) };
}

export const NEUTRALS = {
  paper: { name: "Warm paper", hint: "Creamy, like light yellow paper", hue: 88, chroma: 0.024 },
  metal: { name: "Cool metal", hint: "A light blue-gray", hue: 245, chroma: 0.02 },
  white: { name: "Clean white", hint: "Almost pure white, with a breath of color", hue: 95, chroma: 0.004, top: 0.992 },
  stone: { name: "Stone", hint: "A soft warm gray", hue: 70, chroma: 0.012 },
  sand: { name: "Sand", hint: "A warm beige, like dry sand", hue: 75, chroma: 0.038 },
  sage: { name: "Sage", hint: "A pale gray-green", hue: 150, chroma: 0.024 },
  blush: { name: "Blush", hint: "A pale warm pink", hue: 20, chroma: 0.024 },
  lavender: { name: "Lavender", hint: "A pale cool violet", hue: 300, chroma: 0.022 },
};
export const NEUTRAL_KEYS = Object.keys(NEUTRALS);
const NEUTRAL_LIGHTNESS = { 100: 0.972, 200: 0.938, 300: 0.878, 400: 0.78, 500: 0.64, 600: 0.52, 700: 0.41, 800: 0.31, 900: 0.22 };

/** A neutral ramp, lightest first: the background's own temperature, leaned a little toward the main color. */
export function neutralRamp(key, primary) {
  const n = NEUTRALS[key];
  const [, pc, ph] = toOklch(primary);
  const hue = pc > 0.04 ? hueToward(n.hue, ph, 0.18) : n.hue;
  const out = {};
  for (const s of RAMP_STEPS) out[s] = fromOklch([s === 100 ? (n.top ?? NEUTRAL_LIGHTNESS[100]) : NEUTRAL_LIGHTNESS[s], n.chroma * (s >= 600 ? 1.5 : 1), hue]);
  return out;
}

export const HARMONIES = [
  { key: "contrast", name: "Contrast", hint: "The opposite side of the color wheel", turn: 180 },
  { key: "soft", name: "Soft contrast", hint: "Just off the opposite side", turn: 150 },
  { key: "soft-other", name: "Soft contrast, other side", hint: "Just off the opposite side, the other way round", turn: 210 },
  { key: "balanced", name: "Balanced", hint: "A third of the way around the wheel", turn: 120 },
  { key: "balanced-other", name: "Balanced, other side", hint: "A third of the way around, the other way", turn: 240 },
  { key: "quarter", name: "Quarter turn", hint: "A quarter of the way around the wheel", turn: 90 },
  { key: "neighbor", name: "Neighbor", hint: "Two steps along the wheel", turn: 60 },
  { key: "close", name: "Close", hint: "A near neighbor of your color", turn: 35 },
];

/** The second color a harmony gives: turned round the wheel, at a lightness and strength that sit beside the main one. */
export function harmonize(primary, key) {
  const [l, c, h] = toOklch(primary);
  const turn = HARMONIES.find((x) => x.key === key).turn;
  return fromOklch([Math.min(0.74, Math.max(0.5, l)), c < 0.03 ? 0.11 : Math.min(0.16, Math.max(0.07, c * 0.9)), (h + turn) % 360]);
}

/** Known's ready-made palettes. Every one passes every check, by day and by night (tests/theme.test.ts). */
export const PALETTE_PRESETS = [
  { key: "forest", name: "Forest", primary: "#155546", second: "soft", neutral: "paper" },
  { key: "ocean", name: "Ocean", primary: "#1f5f9e", second: "contrast", neutral: "metal" },
  { key: "plum", name: "Plum", primary: "#6b2d6b", second: "balanced", neutral: "paper" },
  { key: "brick", name: "Brick", primary: "#a33a2a", second: "soft", neutral: "paper" },
  { key: "honey", name: "Honey", primary: "#b9770e", second: "contrast", neutral: "paper" },
  { key: "lagoon", name: "Lagoon", primary: "#127a80", second: "close", neutral: "metal" },
  { key: "slate", name: "Slate", primary: "#2f3e4e", second: null, neutral: "metal" },
  { key: "rose", name: "Rose", primary: "#b23a64", second: "close", neutral: "paper" },
  { key: "navy", name: "Navy", primary: "#1c3a5e", second: "contrast", neutral: "paper" },
  { key: "emerald", name: "Emerald", primary: "#0e7556", second: "soft", neutral: "white" },
  { key: "terracotta", name: "Terracotta", primary: "#b2532c", second: "balanced", neutral: "sand" },
  { key: "indigo", name: "Indigo", primary: "#41389a", second: "close", neutral: "lavender" },
  { key: "burgundy", name: "Burgundy", primary: "#7d2236", second: "soft-other", neutral: "blush" },
  { key: "olive", name: "Olive", primary: "#59692b", second: "neighbor", neutral: "sand" },
  { key: "coral", name: "Coral", primary: "#c4513f", second: "quarter", neutral: "white" },
  { key: "cocoa", name: "Cocoa", primary: "#6b4a37", second: "contrast", neutral: "stone" },
];

/** A preset's colors, as a theme stores them. */
export const presetColors = (p) => ({ primary: p.primary, second: p.second === null ? null : harmonize(p.primary, p.second), neutral: p.neutral });

/** Advice for a main color somebody typed: null when it's fine, else why in plain words and a nearby color that works better. */
export function colorAdvice(hex) {
  const [l, c, h] = toOklch(hex);
  let reason = null, L = l, C = c;
  if (l > 0.8) { reason = "This color is very light, so the wall's buttons would use a darker shade of it."; L = 0.58; }
  else if (l < 0.28) { reason = "This color is so dark that it looks almost black on a screen."; L = 0.38; }
  else if (c > 0.2) { reason = "This color is very bright, which is tiring to read beside."; C = 0.15; }
  if (reason === null) return null;
  const better = fromOklch([L, C, h]);
  return better === cleanHex(hex) ? null : { reason, better };
}

/** For a second color somebody typed: the named harmony nearest to it, when it isn't already close to one. */
export function secondAdvice(primary, second) {
  const [, pc, ph] = toOklch(primary);
  const [, sc, sh] = toOklch(second);
  if (pc < 0.03 || sc < 0.03) return null;
  let best = HARMONIES[0], bestApart = 360;
  for (const x of HARMONIES) {
    const apart = Math.min(hueApart(sh, (ph + x.turn) % 360), hueApart(sh, (ph - x.turn + 360) % 360));
    if (apart < bestApart) { best = x; bestApart = apart; }
  }
  return bestApart <= 12 ? null : { harmony: best.key, name: best.name, hex: harmonize(primary, best.key) };
}

/** What to suggest after a main color: a ready-made color brings its palette's; others get a soft contrast and a warm or cool ground. */
export function paletteSuggestion(primary) {
  const preset = PALETTE_PRESETS.find((p) => p.primary === cleanHex(primary));
  if (preset) return { second: preset.second, neutral: preset.neutral };
  const [, c, h] = toOklch(primary);
  const grayish = c < 0.03;
  return { second: grayish ? null : "soft", neutral: grayish || (h >= 190 && h < 300) ? "metal" : "paper" };
}

// ---- Meadow's tokens from a palette, by day and by night --------------------------------------------------------

/** Meadow's own eight people (src/kit/tokens.css): their hues are kept, so they stay told apart in any theme. */
const MEADOW_PEOPLE = ["#2a6592", "#9f4a17", "#29724a", "#84467a", "#7a6210", "#1f6f73", "#b03a4e", "#4b55a0"];
const INK = "#111111";
const BODY = 7; // body text on a wall read from across the kitchen (Meadow's own ink reaches about 10:1)
const TEXT = 4.5;
const TOUCH = 3;

const rgba = (hex, a) => { const [r, g, b] = parseHex(hex); return `rgb(${r} ${g} ${b} / ${a})`; };

/**
 * The tokens a household's colors set (the same names as src/kit/tokens.css), by day and by night. Every key is in
 * both, so the night set always replaces the whole day set.
 */
export function themeTokens(colors) {
  const primary = cleanHex(colors.primary);
  const second = colors.second ? cleanHex(colors.second) : null;
  const n = neutralRamp(colors.neutral, primary);
  const p = rampOf(primary);
  const [, pc, ph] = toOklch(primary);
  const [, nc, nh] = toOklch(n[100]);
  const [sl, sc, sh] = toOklch(second ?? primary);
  const focusSource = second ?? harmonize(primary, "contrast");
  const [, fc, fh] = toOklch(focusSource);
  // The people: Meadow's eight hues, at a strength that sits with the main color (a bright palette, brighter people),
  // never so quiet that two of them could be mistaken (tests/theme.test.ts holds them as far apart as Meadow's own).
  const peopleChroma = Math.min(0.16, Math.max(0.12, pc * 1.1));
  const peopleHues = MEADOW_PEOPLE.map((hex) => toOklch(hex)[2]);

  // ---- day
  const d = {};
  const paper = n[100];
  const paperRaised = fromOklch([Math.min(0.995, toOklch(paper)[0] + 0.018), nc * 0.5, nh]);
  const soft = n[200];
  const dayGrounds = [paper, paperRaised, soft];
  const readsDay = (min) => (c) => dayGrounds.every((g) => contrast(c, g) >= min);
  d["--paper"] = paper;
  d["--paper-raised"] = paperRaised;
  d["--soft"] = soft;
  d["--rule"] = n[300];
  d["--edge"] = n[400];
  // Ink is the background's hue leaned halfway to the main color, as Meadow's own ink is green on its warm paper.
  const inkHue = pc > 0.04 ? hueToward(nh, ph, 0.5) : nh;
  d["--ink"] = walk(inkHue, Math.min(0.035, Math.max(nc * 1.6, pc * 0.3)), 0.38, 0.1, readsDay(BODY));
  d["--ink-strong"] = walk(ph, Math.min(pc * 0.45, 0.05), toOklch(d["--ink"])[0] - 0.04, 0.08, readsDay(BODY + 2));
  d["--ink-quiet"] = walk(nh, nc * 1.6, 0.56, 0.2, readsDay(TEXT));
  d["--ink-label"] = walk(sh, Math.min(sc, 0.14), Math.min(sl, 0.52), 0.15, readsDay(TEXT));
  const words = (c) => [paperRaised, INK].sort((a, b) => contrast(b, c) - contrast(a, c))[0];
  d["--action"] = [p[500], p[600], p[700], p[800], p[900]].find((c) => contrast(c, paper) >= TOUCH && contrast(words(c), c) >= TEXT) ?? p[900];
  d["--on-action"] = words(d["--action"]);
  d["--focus"] = walk(fh, Math.min(fc, 0.16), 0.66, 0.2, (c) => contrast(c, paper) >= TOUCH);
  d["--warn"] = walk(40, 0.15, 0.52, 0.15, readsDay(TEXT));
  d["--star"] = walk(85, 0.12, 0.56, 0.15, readsDay(TEXT));
  d["--shade"] = rgba(d["--ink-strong"], 0.45);
  d["--person-0"] = d["--ink-quiet"];
  d["--on-person-0"] = paperRaised;
  peopleHues.forEach((h, i) => {
    d[`--person-${i + 1}`] = walk(h, peopleChroma, 0.58, 0.15, (c) => contrast(c, paperRaised) >= TEXT && contrast(c, paper) >= TEXT);
    d[`--on-person-${i + 1}`] = paperRaised;
  });
  d["--card-accent"] = d["--action"];
  d["--card-ink-quiet"] = d["--ink-quiet"];
  d["--card-ink-faint"] = walk(nh, nc * 1.4, 0.72, 0.3, (c) => contrast(c, paperRaised) >= TOUCH);
  d["--card-rule"] = n[300];
  d["--card-pen"] = d["--ink-strong"];
  d["--applet-bar-line"] = n[300];

  // ---- night: the paper goes dark and the ink light, in the same hues (Meadow's night set, src/kit/tokens.css)
  const g = {};
  const darkC = Math.min(0.03, nc * 1.4 + 0.006);
  const nPaper = fromOklch([0.215, darkC, nh]);
  const nRaised = fromOklch([0.255, darkC, nh]);
  const nSoft = fromOklch([0.3, darkC, nh]);
  const onNight = fromOklch([0.18, darkC, nh]);
  const nightGrounds = [nPaper, nRaised, nSoft];
  const readsNight = (min) => (c) => nightGrounds.every((x) => contrast(c, x) >= min);
  g["--paper"] = nPaper;
  g["--paper-raised"] = nRaised;
  g["--soft"] = nSoft;
  g["--rule"] = fromOklch([0.345, darkC, nh]);
  g["--edge"] = fromOklch([0.45, darkC, nh]);
  g["--ink"] = walk(nh, nc, 0.9, 1, readsNight(BODY));
  g["--ink-strong"] = walk(nh, nc * 0.8, 0.955, 1, readsNight(BODY + 2));
  g["--ink-quiet"] = walk(nh, nc * 1.5, 0.7, 1, readsNight(TEXT));
  g["--ink-label"] = walk(sh, Math.min(sc, 0.1), 0.74, 1, readsNight(TEXT));
  g["--action"] = walk(ph, Math.min(pc, 0.11), 0.78, 1, (c) => contrast(c, nPaper) >= TOUCH && contrast(onNight, c) >= TEXT);
  g["--on-action"] = onNight;
  g["--focus"] = walk(fh, Math.min(fc, 0.14), 0.74, 1, (c) => contrast(c, nPaper) >= TOUCH);
  g["--warn"] = walk(40, 0.12, 0.74, 1, readsNight(TEXT));
  g["--star"] = walk(85, 0.11, 0.8, 1, readsNight(TEXT));
  g["--shade"] = rgba(fromOklch([0.1, darkC, nh]), 0.6);
  g["--person-0"] = g["--ink-quiet"];
  g["--on-person-0"] = onNight;
  peopleHues.forEach((h, i) => {
    g[`--person-${i + 1}`] = walk(h, Math.min(peopleChroma, 0.12), 0.76, 1, (c) => contrast(c, nRaised) >= TEXT && contrast(onNight, c) >= TEXT);
    g[`--on-person-${i + 1}`] = onNight;
  });
  g["--card-accent"] = d["--action"]; // a card's color is lightened toward the ink at night by the cards' own rule
  g["--card-ink-quiet"] = g["--ink-quiet"];
  g["--card-ink-faint"] = walk(nh, nc, 0.58, 1, (c) => contrast(c, nRaised) >= TOUCH);
  g["--card-rule"] = g["--rule"];
  g["--card-pen"] = g["--ink-strong"];
  g["--applet-bar-line"] = g["--rule"];
  return { day: d, night: g };
}

/** The pairs that must read, each with the least contrast it needs. Measured on a theme's tokens, by day and by night. */
const PAIRS = [
  ["Text on the page", "--ink", ["--paper", "--paper-raised", "--soft"], BODY],
  ["Headings", "--ink-strong", ["--paper", "--paper-raised"], BODY],
  ["Quieter text", "--ink-quiet", ["--paper", "--paper-raised", "--soft"], TEXT],
  ["Labels", "--ink-label", ["--paper", "--paper-raised"], TEXT],
  ["Words on the main button", "--on-action", ["--action"], TEXT],
  ["The main button on the page", "--action", ["--paper"], TOUCH],
  ["The keyboard ring", "--focus", ["--paper"], TOUCH],
  ["Something wrong", "--warn", ["--paper", "--paper-raised"], TEXT],
  ["Stars", "--star", ["--paper-raised"], TEXT],
  ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => [i ? `Person ${i}'s color` : "Nobody's color", `--on-person-${i}`, [`--person-${i}`], TEXT]),
];

/** Each pair's contrast, day and night: [{ label, when, ratio, minimum, ok }]. */
export function checkTheme(tokens) {
  const out = [];
  for (const [when, set] of [["day", tokens.day], ["night", tokens.night]]) {
    for (const [label, fg, bgs, minimum] of PAIRS) {
      const ratio = Math.min(...bgs.map((bg) => contrast(set[fg], set[bg])));
      out.push({ label, when, ratio, minimum, ok: ratio >= minimum });
    }
  }
  return out;
}

// ---- the theme a household saves, and the stylesheet it becomes --------------------------------------------------

export const MEADOW_THEME = { colors: null, fonts: null };

/** A theme as saved, checked; throws a plain-English error for anything off. */
export function cleanTheme(v) {
  if (v === null || v === undefined) return { ...MEADOW_THEME };
  if (typeof v !== "object" || Array.isArray(v)) throw new Error("A theme is its colors and its fonts.");
  let colors = null;
  if (v.colors !== null && v.colors !== undefined) {
    const c = v.colors;
    const primary = cleanHex(c.primary);
    if (!primary) throw new Error("Give the main color as a color like #2d503c.");
    const second = c.second === null || c.second === undefined || c.second === "" ? null : cleanHex(c.second);
    if (c.second && !second) throw new Error("Give the second color as a color like #c0602a, or none.");
    if (!NEUTRAL_KEYS.includes(c.neutral)) throw new Error(`Pick a background: ${NEUTRAL_KEYS.join(", ")}.`);
    colors = { primary, second, neutral: c.neutral };
  }
  let fonts = null;
  if (v.fonts !== null && v.fonts !== undefined) {
    if (!fontPairOf(v.fonts)) throw new Error("Pick fonts from the list.");
    fonts = v.fonts;
  }
  return { colors, fonts };
}

/** A name for the theme, in a sentence: what Settings and the change list say. */
export function themeName(theme) {
  const t = cleanTheme(theme);
  const preset = t.colors && PALETTE_PRESETS.find((p) => p.primary === t.colors.primary && p.neutral === t.colors.neutral);
  const colors = !t.colors ? "Meadow's own colors" : preset ? `the ${preset.name} colors` : `the colors around ${t.colors.primary}`;
  const pair = fontPairOf(t.fonts);
  const fonts = !pair ? "Meadow's own type" : `${pair.heading.family} with ${pair.body.family}`;
  return `${colors}, ${fonts}`;
}

const FALLBACK = { serif: "Georgia, serif", slab: "Georgia, serif", sans: '"Segoe UI", system-ui, sans-serif', display: '"Segoe UI", system-ui, sans-serif', script: "Georgia, serif", mono: "ui-monospace, monospace" };

/** The faces of one family under another name, at the given weights only (src/shared/theme-faces.js has the files). */
function faces(alias, f, weights) {
  return (THEME_FACES[f.slug] ?? []).filter((x) => weights.includes(x.weight))
    .map((x) => `@font-face { font-family: "${alias}"; font-weight: ${x.weight}; font-display: swap; src: url("/shell/fonts/${x.file}") format("woff2"); unicode-range: ${x.range}; }`);
}

const block = (selector, vars) => `${selector} {\n${Object.entries(vars).map(([k, v]) => `  ${k}: ${v};`).join("\n")}\n}`;

/** Every token a theme sets: the colors (`themeTokens`) and the two fonts. */
export const THEME_KEYS = [...Object.keys(themeTokens({ primary: "#2d503c", second: null, neutral: "paper" }).day), "--font-heading", "--font-body"];

/**
 * Meadow's own values of the theme's tokens, read from src/kit/tokens.css: its `:root` block, and its `[data-night]`
 * block over that (a token with no night value keeps the day's, as it does on the wall).
 */
export function tokenDefaults(tokensCss) {
  const read = (selector) => {
    const at = tokensCss.indexOf(`${selector} {`);
    if (at < 0) return {};
    const body = tokensCss.slice(at, tokensCss.indexOf("\n}", at)).replace(/\/\*[\s\S]*?\*\//g, "");
    return Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  };
  const root = read(":root"), dark = read("[data-night]");
  const day = {}, night = {};
  for (const k of THEME_KEYS) {
    if (root[k] !== undefined) day[k] = root[k];
    if ((dark[k] ?? root[k]) !== undefined) night[k] = dark[k] ?? root[k];
  }
  return { day, night };
}

/**
 * The stylesheet a theme becomes: /kit/theme.css, read after src/kit/tokens.css everywhere the kit is.
 *
 * ⭐ It always sets every theme token, Meadow's own value where the household kept it (`defaults`, from
 * `tokenDefaults`), so a page that reads a newer one on top of an older one (a change while it's open) ends with the
 * newer one whole, even a change back to Meadow's own. Its selectors are doubled (:root:root) so it wins over
 * tokens.css whichever comes later; night is a set of its own, as in tokens.css. Phones never carry data-night.
 */
export function themeCss(theme, defaults = { day: {}, night: {} }) {
  const t = cleanTheme(theme);
  const out = [`/* The household's colors and type (Settings, "Colors and type"): ${themeName(t)}. Made by the brain from src/shared/theme.js. */`];
  const day = { ...defaults.day }, night = { ...defaults.night };
  if (t.colors) {
    const tokens = themeTokens(t.colors);
    Object.assign(day, tokens.day);
    Object.assign(night, tokens.night);
  }
  const pair = fontPairOf(t.fonts);
  if (pair) {
    // Meadow's rules ask for weight 400 in every heading. The heading face is declared at the pair's heading weight
    // only, so a browser draws every heading in it (a weight no face has is drawn with the nearest face).
    out.push(...faces("Meadow Heading", pair.heading, [pair.heading.heading]));
    out.push(...faces("Meadow Text", pair.body, pair.body.body));
    day["--font-heading"] = night["--font-heading"] = `"Meadow Heading", ${FALLBACK[pair.heading.kind]}`;
    day["--font-body"] = night["--font-body"] = `"Meadow Text", ${FALLBACK[pair.body.kind]}`;
  }
  if (Object.keys(day).length) out.push(block(":root:root", day));
  if (Object.keys(night).length) out.push(block(":root:root[data-night], [data-night][data-night]", night));
  return out.join("\n") + "\n";
}
