// Checks for a household's own colors and type (src/shared/theme.js, Settings "Colors and type").
// Run: node --test tests/theme.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FONT_PAIRS, HARMONIES, NEUTRAL_KEYS, PALETTE_PRESETS, THEME_FONTS, THEME_KEYS,
  checkTheme, cleanTheme, colorAdvice, contrast, customPairKey, fontPairOf, harmonize, paletteSuggestion, presetColors,
  secondAdvice, themeCss, themeTokens, toHex, toOklch, tokenDefaults,
} from "../src/shared/theme.js";
import { THEME_FACES } from "../src/shared/theme-faces.js";
import { openDatabase } from "../src/core/db.ts";
import { getSettings, updateSettings } from "../src/core/settings.ts";
import { describeChanges } from "../src/core/signals.ts";

const OS = fileURLToPath(new URL("../src", import.meta.url));
const TOKENS = readFileSync(join(OS, "kit", "tokens.css"), "utf8");

/** Every pair that fails, as text, so a failure says which theme and which pair. */
function failures(colors: { primary: string; second: string | null; neutral: string }): string[] {
  return checkTheme(themeTokens(colors)).filter((c) => !c.ok)
    .map((c) => `${colors.primary}/${colors.second}/${colors.neutral}: ${c.label} (${c.when}) ${c.ratio.toFixed(2)} < ${c.minimum}`);
}

test("every ready-made palette, with every background and every second color, reads by day and at night", () => {
  const bad: string[] = [];
  let n = 0;
  for (const p of PALETTE_PRESETS) {
    for (const neutral of NEUTRAL_KEYS) {
      for (const second of [null, ...HARMONIES.map((h) => harmonize(p.primary, h.key))]) {
        bad.push(...failures({ primary: p.primary, second, neutral }));
        n++;
      }
    }
  }
  assert.equal(n, 16 * 8 * 9);
  assert.deepEqual(bad, []);
});

test("any color somebody types reads too: 2,000 colors, with harmonies and with colors of their own", () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const any = () => toHex([rnd() * 255, rnd() * 255, rnd() * 255]);
  const bad: string[] = [];
  // The corners too: black, white, pure red, a mid gray.
  for (const primary of ["#000000", "#ffffff", "#ff0000", "#808080", "#ffff00", ...Array.from({ length: 2000 }, any)]) {
    const neutral = NEUTRAL_KEYS[Math.floor(rnd() * 8)];
    const second = rnd() < 0.5 ? harmonize(primary, HARMONIES[Math.floor(rnd() * 8)].key) : any();
    bad.push(...failures({ primary, second, neutral }));
  }
  assert.deepEqual(bad.slice(0, 10), []);
});

test("the eight people stay as far apart as in Meadow's own colors, in every ready-made palette", () => {
  // Meadow's own closest two (blue and indigo) are 0.063 apart by day and 0.051 at night, in OKLab.
  const lab = (hex: string) => { const [l, c, h] = toOklch(hex); return [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)]; };
  const apart = (a: string, b: string) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]));
  for (const p of PALETTE_PRESETS) {
    const t = themeTokens(presetColors(p));
    for (const [when, set, least] of [["day", t.day, 0.06], ["night", t.night, 0.05]] as const) {
      const people = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => set[`--person-${i}`]);
      let min = Infinity;
      for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) min = Math.min(min, apart(people[i], people[j]));
      assert.ok(min >= least, `${p.name} ${when}: two people are only ${min.toFixed(3)} apart`);
    }
  }
});

test("the main button is the chosen color itself when it reads, and the people keep their hues", () => {
  const forest = themeTokens(presetColors(PALETTE_PRESETS[0]));
  assert.equal(forest.day["--action"], "#155546");
  const blue = toOklch(forest.day["--person-1"])[2], rust = toOklch(forest.day["--person-2"])[2];
  assert.ok(Math.abs(blue - toOklch("#2a6592")[2]) < 4 && Math.abs(rust - toOklch("#9f4a17")[2]) < 4, "people's hues moved");
  // A pale color becomes a darker shade of itself on the button, never a refusal.
  const pale = themeTokens({ primary: "#f4d8e0", second: null, neutral: "white" });
  assert.ok(contrast(pale.day["--action"], pale.day["--paper"]) >= 3);
  assert.ok(Math.abs(toOklch(pale.day["--action"])[2] - toOklch("#f4d8e0")[2]) < 12, "the button kept the hue");
});

test("advice is advice: a very light, very dark or very bright color gets a nearby better one, a good one gets none", () => {
  assert.equal(colorAdvice("#155546"), null);
  assert.match(colorAdvice("#f8f0f4")!.reason, /very light/);
  assert.match(colorAdvice("#050a08")!.reason, /almost black/);
  assert.match(colorAdvice("#ff0000")!.reason, /very bright/);
  assert.equal(secondAdvice("#155546", harmonize("#155546", "soft")), null);
  assert.equal(secondAdvice("#155546", "#155546")?.harmony !== undefined, true);
  assert.deepEqual(paletteSuggestion("#1f5f9e"), { second: "contrast", neutral: "metal" });
});

test("Meadow's own tokens are read from tokens.css, and the stylesheet always sets every theme token, by day and at night", () => {
  const d = tokenDefaults(TOKENS);
  assert.deepEqual(THEME_KEYS.filter((k) => !(k in d.day) || !(k in d.night)), []);
  assert.equal(d.day["--action"], "#2d503c");
  assert.equal(d.night["--paper"], "#18211c");
  assert.equal(d.night["--card-accent"], "#2d503c", "a token with no night value keeps the day's");
  for (const theme of [null, { colors: presetColors(PALETTE_PRESETS[1]), fonts: "warm" }]) {
    const css = themeCss(theme, d);
    const [day, night] = css.split(":root:root[data-night]");
    for (const k of THEME_KEYS) {
      assert.ok(day.includes(`${k}:`), `day lacks ${k}`);
      assert.ok(night.includes(`${k}:`), `night lacks ${k}`);
    }
  }
  // Meadow's own is Meadow's own, value for value.
  assert.match(themeCss(null, d), /--action: #2d503c;/);
});

test("every font pair names bundled fonts, and every file and license the stylesheet names is in src/shell/fonts", () => {
  assert.equal(FONT_PAIRS.length, 36);
  for (const p of FONT_PAIRS) assert.ok(fontPairOf(p.key), `${p.key} names a font that isn't listed`);
  for (const f of THEME_FONTS) {
    assert.ok(THEME_FACES[f.slug]?.length, `${f.family} has no files`);
    for (const x of THEME_FACES[f.slug]) assert.ok(existsSync(join(OS, "shell", "fonts", x.file)), `${x.file} is missing`);
    assert.match(readFileSync(join(OS, "shell", "fonts", `t-${f.slug}-OFL.txt`), "utf8"), /SIL OPEN FONT LICENSE/i);
  }
  const css = themeCss({ colors: null, fonts: "warm" }, tokenDefaults(TOKENS));
  assert.match(css, /font-family: "Meadow Heading"; font-weight: 600;.*t-fraunces-600-latin\.woff2/);
  assert.match(css, /font-family: "Meadow Text"; font-weight: 400;.*t-nunito-400-latin\.woff2/);
  assert.match(css, /--font-heading: "Meadow Heading", Georgia, serif;/);
  // Your own pair: any heading font with any font made for text; a display face can't set text.
  assert.ok(fontPairOf(customPairKey("bebas", "lora")));
  assert.equal(fontPairOf(customPairKey("lora", "bebas")), null);
  assert.equal(fontPairOf("comic"), null);
});

test("a theme is checked before it's saved, kept in settings, and said in the list of changes", () => {
  const dir = mkdtempSync(join(tmpdir(), "meadow-theme-"));
  try {
    const db = openDatabase(join(dir, "m.sqlite3"));
    assert.deepEqual(getSettings(db).theme, { colors: null, fonts: null });
    assert.throws(() => updateSettings(db, { theme: { colors: { primary: "green", neutral: "paper" } } }), /main color/);
    assert.throws(() => updateSettings(db, { theme: { colors: { primary: "#155546", neutral: "plaid" } } }), /background/);
    assert.throws(() => updateSettings(db, { theme: { fonts: "comic" } }), /fonts from the list/);
    const before = getSettings(db);
    const after = updateSettings(db, { theme: { colors: { primary: "#1F5F9E", second: null, neutral: "metal" }, fonts: "clear" } });
    assert.deepEqual(after.theme, { colors: { primary: "#1f5f9e", second: null, neutral: "metal" }, fonts: "clear" });
    assert.deepEqual(getSettings(db).theme, after.theme);
    assert.deepEqual(describeChanges(before, after, Date.now()), ["The wall's panels use the Ocean colors, Montserrat with Open Sans."]);
    // A saved theme this Meadow can't read (an older list) is read as Meadow's own, never an error.
    db.prepare("UPDATE kv SET value = ? WHERE key = 'settings'").run(JSON.stringify({ ...after, theme: { fonts: "gone-now" } }));
    assert.deepEqual(getSettings(db).theme, { colors: null, fonts: null });
    assert.deepEqual(cleanTheme(undefined), { colors: null, fonts: null });
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
