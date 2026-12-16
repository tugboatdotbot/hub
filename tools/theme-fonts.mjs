// Fetches the fonts a household may choose for its wall (src/shared/theme-fonts.js) into src/shell/fonts/, once, so
// the wall never asks Google for them. Run it again after changing that list; it skips files it already has.
//
//   node tools/theme-fonts.mjs
//
// Writes, for each family: its Latin and Latin Extended files (t-<slug>-<weight>-<subset>.woff2, one file for every
// weight of a variable font) and its license (t-<slug>-OFL.txt). Then three lists made from them:
//   src/shared/theme-faces.js           which file draws which weight and which letters, for the theme's stylesheet
//   src/shell/fonts/theme-fonts.css     every family under its own name, for the settings page's samples
//   assets/manifests/theme-fonts.md    where each came from and its license
// 🚨 Refuses a family whose license on Google Fonts is not the SIL Open Font License.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { THEME_FONTS } from "../src/shared/theme-fonts.js";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FONTS = join(REPO, "src", "shell", "fonts");
const SUBSETS = ["latin", "latin-ext"];
// Google sends woff2 to a current browser and older formats to anything else.
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

async function get(url, binary = false) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (res.ok) return binary ? Buffer.from(await res.arrayBuffer()) : res.text();
    if (res.status === 404 || attempt === 3) throw Object.assign(new Error(`${url} answered ${res.status}`), { status: res.status });
    await new Promise((r) => setTimeout(r, 1000 * attempt));
  }
}

mkdirSync(FONTS, { recursive: true });
const faces = {};
const rows = [];
let bytes = 0;
for (const f of THEME_FONTS) {
  const weights = [...new Set([f.heading, ...(f.body ?? [])])].sort((a, b) => a - b);
  const name = f.family.replace(/ /g, "+");
  const css = await get(`https://fonts.googleapis.com/css2?family=${weights.length === 1 && weights[0] === 400 ? name : `${name}:wght@${weights.join(";")}`}&display=swap`);
  const byUrl = new Map();
  faces[f.slug] = [];
  for (const [, subset, block] of css.matchAll(/\/\*\s*([\w-]+)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g)) {
    if (!SUBSETS.includes(subset) || !/font-style:\s*normal/.test(block)) continue;
    const weight = Number(/font-weight:\s*(\d+)/.exec(block)[1]);
    const url = /src:\s*url\(([^)]+)\)/.exec(block)[1];
    const range = /unicode-range:\s*([^;]+);/.exec(block)?.[1].trim() ?? "";
    let file = byUrl.get(url);
    if (!file) {
      file = `t-${f.slug}-${weight}-${subset}.woff2`;
      byUrl.set(url, file);
      const path = join(FONTS, file);
      if (!existsSync(path)) writeFileSync(path, await get(url, true));
      bytes += statSync(path).size;
    }
    faces[f.slug].push({ weight, subset, file, range });
  }
  for (const w of weights) {
    if (!faces[f.slug].some((x) => x.weight === w && x.subset === "latin")) throw new Error(`${f.family} has no Latin file at weight ${w}.`);
  }
  // The license, from the family's folder in Google's own repository: ofl/ holds the SIL Open Font License ones.
  const dir = f.family.toLowerCase().replace(/[^a-z0-9]/g, "");
  const license = join(FONTS, `t-${f.slug}-OFL.txt`);
  if (!existsSync(license)) {
    let text;
    try { text = await get(`https://raw.githubusercontent.com/google/fonts/main/ofl/${dir}/OFL.txt`); } catch (e) {
      if (e.status === 404) throw new Error(`${f.family} is not in Google's ofl/ folder: check its license before bundling it.`);
      throw e;
    }
    if (!/SIL OPEN FONT LICENSE/i.test(text)) throw new Error(`${f.family}'s OFL.txt doesn't read as the SIL Open Font License.`);
    writeFileSync(license, text);
  }
  rows.push(`| ${f.family} | ${f.kind} | ${weights.join(", ")} | ${[...byUrl.values()].join(", ")} | https://fonts.google.com/specimen/${name} (https://github.com/google/fonts/tree/main/ofl/${dir}) | SIL Open Font License 1.1 ([t-${f.slug}-OFL.txt](../../src/shell/fonts/t-${f.slug}-OFL.txt)) |`);
  process.stdout.write(`${f.family} `);
}

const day = new Date().toISOString().slice(0, 10);
writeFileSync(join(REPO, "src", "shared", "theme-faces.js"),
  `// Made by tools/theme-fonts.mjs on ${day}; don't edit by hand. Which file in src/shell/fonts/ draws each weight\n` +
  `// and which letters of each family in src/shared/theme-fonts.js (Latin, then Latin Extended).\n\n` +
  `export const THEME_FACES = ${JSON.stringify(faces, null, 0).replace(/\],"/g, '],\n  "').replace(/^\{/, "{\n  ").replace(/\}$/, "\n}")};\n`);

const face = (family, x) => `@font-face { font-family: "${family}"; font-weight: ${x.weight}; font-display: swap; src: url("/shell/fonts/${x.file}") format("woff2"); unicode-range: ${x.range}; }`;
writeFileSync(join(FONTS, "theme-fonts.css"),
  `/* Made by tools/theme-fonts.mjs on ${day}. Every family a household may choose, under its own name, for the\n` +
  `   settings page's samples. A browser fetches only the files of the letters it draws. */\n` +
  THEME_FONTS.flatMap((f) => faces[f.slug].map((x) => face(f.family, x))).join("\n") + "\n");

writeFileSync(join(REPO, "assets", "manifests", "theme-fonts.md"),
  `# Fonts a household may choose (src/shell/fonts/t-*)\n\n` +
  `Settings, "Colors and type", offers Known's 36 font pairs, or any heading font with any text font below. They are\n` +
  `bundled so the wall never asks Google for them: \`node tools/theme-fonts.mjs\` fetched them from\n` +
  `Google Fonts on ${day}, Latin and Latin Extended letters only, unmodified. The list is \`src/shared/theme-fonts.js\`.\n\n` +
  `Every family is under the SIL Open Font License 1.1 (the script refuses any other): commercial use and\n` +
  `redistribution with software are allowed, and each license file travels with its font.\n\n` +
  `| Font | Kind | Weights | Files | Source | License |\n|---|---|---|---|---|---|\n` + rows.join("\n") +
  `\n\nTotal: ${(bytes / 1024 / 1024).toFixed(1)} MB in ${THEME_FONTS.length} families.\n`);

console.log(`\n${THEME_FONTS.length} families, ${(bytes / 1024 / 1024).toFixed(1)} MB.`);
