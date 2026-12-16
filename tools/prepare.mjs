// Makes a fresh copy of Meadow ready to run, on Windows or Linux. Safe to run again: it skips what's done.
//
//   node tools/prepare.mjs            fetch the painting's art if missing, install the build tools, build the scene
//   node tools/prepare.mjs --force    rebuild the scene even if it looks current
//
// 1. The tree and grass come from Poly Haven (CC0, https://polyhaven.com/license). They aren't in Git because the
//    tree's mesh alone is about 200 MB. Only the 2k sets the scene loads are fetched, into
//    assets/source/polyhaven/<id>/, with an _asset.json recording source, authors and licence.
// 2. The scene is built with Vite from graphics into build/meadow (also not in Git).

import { spawnSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, statSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join, resolve, basename } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ART = join(REPO, "assets", "source", "polyhaven");
const SCENE_SRC = join(REPO, "graphics");
const SCENE_OUT = join(REPO, "build", "meadow");
const UA = { "User-Agent": "meadow-prepare/1.0" };
const force = process.argv.includes("--force");

// The art the meadow scene loads (graphics/src/meadow2/main.ts).
const ASSETS = [
  { id: "jacaranda_tree", kind: "model", res: "2k" },
  { id: "leafy_grass", kind: "texture", res: "2k" },
];

const say = (s) => console.log(`[prepare] ${s}`);

async function getJSON(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
      return await r.json();
    } catch (e) {
      if (attempt >= 3) throw new Error(`Couldn't read ${url}: ${e.message}`);
      await new Promise((res) => setTimeout(res, 2000 * attempt));
    }
  }
}

async function save(url, dest, size) {
  if (existsSync(dest) && statSync(dest).size > 0 && (!size || statSync(dest).size === size)) return false;
  mkdirSync(dirname(dest), { recursive: true });
  const part = dest + ".part";
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (!r.ok || !r.body) throw new Error(`${r.status} ${r.statusText}`);
      await pipeline(Readable.fromWeb(r.body), createWriteStream(part));
      if (size && statSync(part).size !== size) throw new Error(`got ${statSync(part).size} bytes, expected ${size}`);
      renameSync(part, dest);
      say(`  saved ${basename(dest)} (${Math.round(statSync(dest).size / 1024)} KB)`);
      return true;
    } catch (e) {
      rmSync(part, { force: true });
      if (attempt >= 3) throw new Error(`Couldn't download ${url}: ${e.message}`);
      say(`  retrying ${basename(dest)} (${e.message})`);
      await new Promise((res) => setTimeout(res, 3000 * attempt));
    }
  }
}

async function fetchArt() {
  for (const a of ASSETS) {
    const out = join(ART, a.id);
    // _asset.json is written only after every file of the set has arrived, so it marks a complete set.
    const marker = join(out, "_asset.json");
    if (existsSync(marker) && !force) { say(`${a.id}: already here`); continue; }
    const files = await getJSON(`https://api.polyhaven.com/files/${a.id}`);
    const entry = files.gltf?.[a.res]?.gltf;
    if (!entry) throw new Error(`Poly Haven has no ${a.res} glTF for ${a.id}`);
    const jobs = [[entry.url, join(out, basename(new URL(entry.url).pathname)), entry.size]];
    for (const [rel, inc] of Object.entries(entry.include ?? {})) jobs.push([inc.url, join(out, ...rel.split("/")), inc.size]);
    const missing = jobs.filter(([, dest, size]) => !(existsSync(dest) && statSync(dest).size > 0 && (!size || statSync(dest).size === size)));
    if (missing.length === 0 && existsSync(marker)) { say(`${a.id}: already here`); continue; }
    const mb = Math.round(missing.reduce((n, [, , s]) => n + (s || 0), 0) / 1048576);
    say(`${a.id}: fetching ${missing.length} file(s)${mb ? `, about ${mb} MB` : ""} from Poly Haven (CC0)`);
    for (const [url, dest, size] of missing) await save(url, dest, size);
    const info = await getJSON(`https://api.polyhaven.com/info/${a.id}`);
    writeFileSync(marker, JSON.stringify({
      id: a.id, name: info.name, kind: a.kind, resolution: a.res,
      source: `https://polyhaven.com/a/${a.id}`, authors: info.authors,
      license: "CC0 1.0 (https://polyhaven.com/license)", commercial_use: true,
      polycount: info.polycount ?? null, dimensions_mm: info.dimensions ?? null,
    }, null, 2));
  }
}

function run(cmd, args, cwd, env = {}) {
  say(`  ${cmd} ${args.join(" ")}`);
  // The npm arguments below are fixed flags and script names. Windows ships npm as a batch file.
  const windows = process.platform === "win32";
  const r = spawnSync(windows ? "cmd.exe" : cmd, windows ? ["/d", "/c", cmd, ...args] : args,
    { cwd, stdio: "inherit", env: { ...process.env, ...env } });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (exit ${r.status ?? r.signal})`);
}

function newest(path) {
  const s = statSync(path);
  if (!s.isDirectory()) return s.mtimeMs;
  let t = s.mtimeMs;
  for (const name of readdirSync(path)) t = Math.max(t, newest(join(path, name)));
  return t;
}

function buildScene() {
  if (!existsSync(join(SCENE_SRC, "node_modules", "vite"))) {
    say("Installing the scene's build tools (once)");
    const lock = existsSync(join(SCENE_SRC, "package-lock.json"));
    // Playwright is only for screenshots during development; its browsers aren't needed to build.
    run("npm", [lock ? "ci" : "install", "--ignore-scripts", "--no-audit", "--no-fund"], SCENE_SRC, { PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "1" });
  }
  const built = join(SCENE_OUT, "meadow2.html");
  const sources = Math.max(newest(join(SCENE_SRC, "src")), statSync(join(SCENE_SRC, "meadow2.html")).mtimeMs, statSync(join(SCENE_SRC, "vite.config.ts")).mtimeMs);
  if (!force && existsSync(built) && statSync(built).mtimeMs >= sources) { say("Scene: already built"); return; }
  say("Building the meadow scene");
  run("npm", ["run", "build"], SCENE_SRC);
  if (!existsSync(built)) throw new Error("The scene build finished but build/meadow/meadow2.html is missing");
}

try {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 18)) throw new Error(`Meadow needs Node.js 22.18 or newer (this is ${process.version})`);
  // Some Linux distributions build Node without TypeScript support (Ubuntu 26.04's does), and the core is TypeScript.
  if (!process.features.typescript) throw new Error(`This Node.js (${process.execPath}) can't run TypeScript files; Meadow's core needs that. Install Node.js 24 from https://nodejs.org`);
  say("Checking the painting's art");
  await fetchArt();
  buildScene();
  say("Ready.");
} catch (e) {
  console.error(`[prepare] ${e.message}`);
  process.exit(1);
}
