// The shared parts of a screen check. A whole applet check looks like this (copy it to tests/<id>.e2e.mjs):
//
//   import { runCheck } from "./harness.mjs";
//
//   await runCheck({ id: "chores" }, async (t) => {
//     await t.openWall();                              // a brain on free ports; the wall at 1080 x 1920
//     const [ana, dad, mia, sam] = await t.sampleFamily(); // people as the brain saved them (ids, colors)
//     await t.call("records.add", { kind: "chore", id: "c1",  // put data in directly, as the applet would
//       data: { title: "Feed the cat", who: sam.id, repeat: { every: "day" } } }, { as: "applet:chores" });
//     await t.setTime(16, 0);                          // "it is 4:00 PM" today, on the test clock
//     await t.openApplet("chores");                    // touch the painting, pick Chores, wait for it to rise
//     const app = t.applet();                          // the applet's sealed frame (a playwright FrameLocator)
//     await app.getByRole("button", { name: "Feed the cat" }).click();
//     t.check("ticking a chore saves it", await t.waitFor(() => window.__shell.state().recordRevs?.chores?.done > 0));
//     await t.shot("wall-ticked");                     // saved to previews/v0.1/chores/ if every check passes
//     await t.home();                                  // back to the painting
//     t.check("the painting says who has chores left", await t.waitPick("chores"));
//
//     const phone = await t.openPhone({ whose: "Sam" }); // 390 x 844, paired with the wall's code
//     await phone.getByText("Chores").click();
//     await phone.getByText("Feed the cat").waitFor(); // wait for the thing, never for seconds
//     t.check("the phone shows Sam's chore", true);
//     await t.shot("phone-chores", phone);
//   });
//
// runCheck starts the brain (throwaway database, test clock on, phone server on), opens one hidden browser, runs
// the body, prints a PASS/FAIL line per check and a total, saves the pictures, then stops the browser and the brain
// even if the body throws. Instead of the live meadow the wall shows a still picture
// (assets/previews/painting.jpg), so the check doesn't wait for the scene. { painting: true } draws the real
// meadow (only wall.e2e.mjs asks); so does --painting on the command line, for any check.
// Run it: node tests/chores.e2e.mjs. Every check: node tests/all.mjs (or --only chores).

import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const OS = fileURLToPath(new URL("../src", import.meta.url));
export const REPO = resolve(OS, "..");
// Local regression runs can leave the tracked design archive untouched.
export const OUTPUT = process.env.MEADOW_CHECK_OUTPUT ? resolve(process.env.MEADOW_CHECK_OUTPUT) : REPO;
export const WALL_SIZE = { width: 1080, height: 1920 };
export const PHONE_SIZE = { width: 390, height: 844 };

// Fresh Chromium profiles can probe an empty Windows password and lock the local account.
// Disable the two Autofill triggers in test browsers until upstream fixes the probe:
// https://issues.chromium.org/issues/541310282
export const browserAuthArgs = process.platform === "win32"
  ? ["--disable-features=AutofillAiWalletPrivatePasses,AutofillAmbientAutofill"] : [];

/**
 * How every check starts its hidden browser: chromium.launch(browserLaunch()). On Windows it is the PC's own Edge,
 * drawing on the graphics chip. Anywhere else (a Linux box, GitHub's machines) it is the Chromium that Playwright
 * downloads (npx playwright install chromium, in graphics), which draws without a graphics chip.
 * That download holds two browsers. The checks use the small one ("headless shell"): in the full one, taps inside an
 * applet's sealed frame sometimes never arrive on GitHub's two-core machines (tried 2026-12-12, five settings).
 * { full: true } asks for the full one: the kit's check needs it, because the small one doesn't pass the Escape key
 * into a sealed frame. On Windows the two are the same Edge.
 */
export function browserLaunch(args = [], { full = false } = {}) {
  const windows = process.platform === "win32";
  return {
    headless: true, ...(windows ? { channel: "msedge" } : full ? { channel: "chromium" } : {}),
    args: [...browserAuthArgs, ...(windows ? ["--use-angle=d3d11"] : []), ...args],
  };
}

/**
 * MEADOW_NO_PAINTING=1 says this machine can't draw the real meadow (no graphics chip: GitHub's machines). A check
 * that needs the painting then says SKIPPED with the reason and does nothing, instead of failing or passing falsely.
 */
export const NO_PAINTING = Boolean(process.env.MEADOW_NO_PAINTING && process.env.MEADOW_NO_PAINTING !== "0");

/**
 * How every check saves a picture: JPEG at quality 82. A wall picture with the painting behind it is about 3 MB as
 * PNG and a few hundred KB as JPEG, still sharp enough to judge a screen by. Pass it to any screenshot() you save.
 */
export const JPEG = Object.freeze({ type: "jpeg", quality: 82 });

// ---- where things are: this copy first, then the main checkout (a fresh worktree has no node_modules) ----------
let mainCheckout;
/** The main checkout's folder (the one that holds .git), or null when this copy is the main one. */
export function mainFolder() {
  if (mainCheckout !== undefined) return mainCheckout;
  try {
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: REPO, encoding: "utf8" }).trim();
    const root = dirname(common);
    mainCheckout = resolve(root) === resolve(REPO) ? null : root;
  } catch { mainCheckout = null; }
  return mainCheckout;
}
/** The first of these places (relative to the repository) that exists here or in the main checkout. */
export function findShared(...parts) {
  for (const root of [REPO, mainFolder()].filter(Boolean)) {
    const p = join(root, ...parts);
    if (existsSync(p)) return p;
  }
  return null;
}
/** Playwright's chromium, from graphics/node_modules here or in the main checkout. */
export function playwright() {
  const found = findShared("graphics", "node_modules", "playwright");
  if (!found) throw new Error("Playwright isn't installed: run npm install in graphics (here or in the main checkout).");
  return createRequire(join(dirname(dirname(found)), "package.json"))("playwright");
}

/** A port nobody is using right now, so several checks can run at the same moment. */
export function freePort() {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.on("error", fail);
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); });
  });
}

// ---- the brain ----------------------------------------------------------------------------------------------------
/**
 * Start Meadow's brain on free ports with a throwaway database in a temp folder.
 * opts: test (default true: the test clock, and no setup card), weather ("dry" | "rain" saved forecast, or false for
 * none; default "dry"), space ("calm" | "storm" | null; default "calm" when weather is on, so nothing reaches NOAA),
 * tick (seconds, default 30), lan (default true: the phone server too, on 127.0.0.1), args (more flags).
 * Gives { port, url, lanPort, phoneUrl, db, dir, output(), start(), stop(), restart(more flags?), remove() }.
 */
export async function startBrain(opts = {}) {
  const o = { test: true, weather: "dry", tick: 30, lan: true, args: [], ...opts };
  if (o.space === undefined) o.space = o.weather ? "calm" : null;
  const dir = mkdtempSync(join(tmpdir(), "meadow-check-"));
  const brain = { dir, db: join(dir, "meadow.sqlite3"), port: 0, lanPort: 0, url: "", phoneUrl: "", proc: null };
  let out = "";
  const flags = () => {
    const f = [join(OS, "core", "main.ts"), "--port", String(brain.port), "--db", brain.db, "--tick", String(o.tick)];
    if (o.test) f.push("--test");
    if (o.weather) f.push("--weather-sample", o.weather); else f.push("--no-weather");
    if (o.space) f.push("--space-sample", o.space);
    if (o.lan) f.push("--lan", "--lan-port", String(brain.lanPort), "--lan-host", "127.0.0.1");
    return [...f, ...o.args];
  };
  const launch = (more = []) => new Promise((ok, fail) => {
    const p = spawn(process.execPath, [...flags(), ...more], { stdio: ["ignore", "pipe", "pipe"] });
    brain.proc = p;
    let mine = "";
    const timer = setTimeout(() => fail(new Error(`the brain didn't start in 20 s:\n${mine}`)), 20_000);
    p.stdout.on("data", (d) => { out += d; mine += d; if (mine.includes("Meadow is on")) { clearTimeout(timer); ok(); } });
    p.stderr.on("data", (d) => { out += d; mine += d; if (!/EADDRINUSE/.test(mine)) process.stderr.write(d); });
    p.once("exit", (code) => { clearTimeout(timer); fail(Object.assign(new Error(`the brain stopped (exit ${code}):\n${mine}`), { inUse: /EADDRINUSE/.test(mine) })); });
  });
  brain.start = async () => {
    for (let attempt = 0; ; attempt++) {
      if (!brain.port || attempt) {
        brain.port = await freePort();
        if (o.lan) brain.lanPort = await freePort();
      }
      brain.url = `http://127.0.0.1:${brain.port}/`;
      brain.phoneUrl = o.lan ? `http://127.0.0.1:${brain.lanPort}/` : "";
      try { return await launch(); } catch (e) {
        if (!e.inUse || attempt >= 4) throw e; // another check took the port in the moment between: try new ones
      }
    }
  };
  brain.stop = () => new Promise((ok) => {
    const p = brain.proc;
    if (!p || p.exitCode !== null || p.signalCode) return ok();
    p.once("exit", () => ok());
    p.kill();
  });
  /**
   * Stop and start again on the same ports and database (the saved data and the moved clock come back). `more`:
   * flags for this start only, such as ["--test-version", "0.1.99"] for a brain that says it is another version.
   */
  brain.restart = async (more = []) => { await brain.stop(); await launch(more); };
  brain.output = () => out;
  brain.remove = () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may hold it a moment */ } };
  await brain.start();
  return brain;
}

// ---- the still picture in the painting's place -----------------------------------------------------------------
const SCENE_PAGE = (u) => /^\/scene\/[^/]+\/[^/]+\.html$/.test(u.pathname) || /^\/ext\/scenes\/[^/]+\/[^/]+\.html$/.test(u.pathname);
const STILL_IMAGE = "/__harness/painting.jpg";
// Talks to src/shell/shell.js as the meadow does: window.__meadow { ready, frames, fps }, "meadow:ready" once drawn,
// { type: "meadow:tap" } for a short tap. fps stays 0, so the wall's Automatic picture level never acts on it.
const STILL_HTML = (hasImage) => `<!doctype html><html><head><meta charset="utf-8"><title>The meadow (still)</title><style>
html,body{margin:0;height:100%;overflow:hidden;background:linear-gradient(#a9c4d6,#e8dcb8 55%,#6f8f4e 56%,#3f5f33)}
img{position:fixed;inset:0;width:100%;height:100%;object-fit:cover;user-select:none;-webkit-user-drag:none}
</style></head><body>${hasImage ? `<img src="${STILL_IMAGE}" alt="">` : ""}<script>
const stats = { ready: false, fps: 0, frames: 0, still: true, grass: 0, error: "" };
window.__meadow = stats;
const inside = window.parent !== window;
const done = () => { stats.ready = true; stats.frames = 6; if (inside) parent.postMessage("meadow:ready", location.origin); };
const img = document.querySelector("img");
if (img) img.decode().catch(() => {}).then(done); else requestAnimationFrame(done);
const taps = new Map();
addEventListener("pointerdown", (e) => taps.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() }));
addEventListener("pointerup", (e) => {
  const tap = taps.get(e.pointerId); taps.delete(e.pointerId);
  if (inside && tap && performance.now() - tap.t < 450 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 16)
    parent.postMessage({ type: "meadow:tap", x: e.clientX / innerWidth, y: e.clientY / innerHeight }, location.origin);
});
</script></body></html>`;

/** Make every page of this browser context show a still picture where the painting would be. */
export async function stillPainting(context) {
  const image = findShared("assets", "previews", "painting.jpg");
  const bytes = image ? readFileSync(image) : null;
  await context.route((u) => u.pathname === STILL_IMAGE, (r) => bytes ? r.fulfill({ status: 200, contentType: "image/jpeg", body: bytes }) : r.fulfill({ status: 404, body: "" }));
  await context.route(SCENE_PAGE, (r) => r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: STILL_HTML(Boolean(bytes)) }));
}

// ---- the sample family ----------------------------------------------------------------------------------------
/** Ana and Dad (adults), Mia and Sam (children), with their colors from assets/previews/. */
export const FAMILY = [
  { name: "Ana", kind: "adult", hex: "#8a4f7d" },
  { name: "Dad", kind: "adult", hex: "#2d6a4f" },
  { name: "Mia", kind: "child", hex: "#2f6f9f" },
  { name: "Sam", kind: "child", hex: "#c0652b" },
];
/** Each family member's place (1-8) in the kit's person palette: the nearest unused --person-N in src/kit/tokens.css. */
export function familyColors() {
  const file = join(OS, "kit", "tokens.css");
  const css = existsSync(file) ? readFileSync(file, "utf8") : "";
  const rgb = (h) => { h = h.replace("#", ""); if (h.length === 3) h = [...h].map((c) => c + c).join(""); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
  const palette = new Map();
  for (const m of css.matchAll(/--person-([1-8])\s*:\s*(#[0-9a-f]{3,6})\b/gi)) if (!palette.has(Number(m[1]))) palette.set(Number(m[1]), rgb(m[2]));
  const used = new Set();
  return FAMILY.map((p, i) => {
    if (!palette.size) return i + 1;
    const want = rgb(p.hex);
    let best = 0, bestD = Infinity;
    for (const [n, c] of palette) {
      const d = c.reduce((a, x, k) => a + (x - want[k]) ** 2, 0);
      if (!used.has(n) && d < bestD) { best = n; bestD = d; }
    }
    used.add(best);
    return best;
  });
}

// ---- one check file -------------------------------------------------------------------------------------------
/**
 * Run one screen check. opts:
 *   id        the check's name; pictures go to previews/v0.1/<id>/ (required)
 *   shots     another folder for the pictures, relative to the repository (wall and phone keep previews/os)
 *   painting  true: the real meadow; default false: a still picture in its place
 *   brain     options for startBrain (above)
 *   label     the word in the total line: "<n> of <m> <label> passed." (default "checks")
 *   results   the file the results are written to, beside the pictures (default "checks.json")
 *   exit      false: return the summary instead of ending the process (default true)
 * body(t) gets the toolkit below. A throw is reported as a failed check; the browser and the brain stop either way.
 */
export async function runCheck(opts, body) {
  if (!opts?.id) throw new Error("runCheck needs an id.");
  // `node tests/<id>.e2e.mjs --painting` draws the real meadow for any check, to see a screen over it.
  opts = { ...opts, painting: Boolean(opts.painting || process.argv.includes("--painting")) };
  if (opts.painting && NO_PAINTING) {
    console.log(`SKIPPED  ${opts.id}: it draws the real painting, which needs a graphics chip (MEADOW_NO_PAINTING is set). Run it on a PC: node tests/${opts.id}.e2e.mjs`);
    if (opts.exit === false) return { ok: true, skipped: true, passed: 0, failed: 0, total: 0, seconds: 0, dir: null, failure: null };
    process.exit(0);
  }
  const started = Date.now();
  const results = [];
  const pictures = []; // [name, png bytes]: written at the end, only if every check passed
  const errors = []; // errors from every page this check opened
  const extra = {}; // anything the check wants kept in its results file (the wall check's speeds)
  const label = opts.label ?? "checks";
  const shotsDir = opts.shots ? resolve(OUTPUT, opts.shots) : join(OUTPUT, "previews", "v0.1", opts.id);
  let brain = null, browser = null, wall = null, wallCtx = null;
  const contexts = [];
  // In Windows Edge a sandboxed frame at DPR 2 got 195 CSS pixels inside
  // a 390-pixel phone. Match the process scale to the emulated screen's
  // scale. Keep the frame sandbox and the high-resolution screenshots.
  const browsers = new Map();
  function atScale(dpr = 1) {
    const scale = process.platform === "win32" ? dpr : 1;
    if (!browsers.has(scale)) {
      const { chromium } = playwright();
      const args = ["--enable-gpu", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"];
      if (process.platform === "win32") args.push("--force-device-scale-factor=" + scale);
      browsers.set(scale, chromium.launch(browserLaunch(args)));
    }
    return browsers.get(scale);
  }

  const check = (name, ok, detail = "") => {
    detail = String(detail ?? "").replace(/\x1b\[[0-9;]*m/g, ""); // no terminal colors from playwright errors
    results.push({ name, ok: Boolean(ok), detail });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
    return Boolean(ok);
  };

  /** A new browser context (its own cookies), with the still picture unless the check asked for the painting. */
  async function newContext(o = {}) {
    const ctx = await (await atScale(o.deviceScaleFactor)).newContext(o);
    if (!opts.painting) await stillPainting(ctx);
    contexts.push(ctx);
    return ctx;
  }
  function watch(page) {
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    return page;
  }
  const wallPage = () => { if (!wall) throw new Error("Open the wall first (t.openWall())."); return wall; };
  async function waitFor(fn, arg, timeout = 15_000, page = wallPage()) {
    try { await page.waitForFunction(fn, arg, { timeout, polling: 100 }); return true; } catch { return false; }
  }
  const state = (page = wallPage()) => page.evaluate(() => window.__shell.state());
  /** A request to the brain from the wall's screen; { as: "applet:lists" } makes it as that applet (or "card:<id>"). */
  const call = (method, params = {}, { as = "shell", page = wallPage() } = {}) =>
    page.evaluate(([m, p, c]) => window.__shell.call(m, p, c), [method, params, as]).catch((e) => {
      throw new Error(String(e.message).replace(/^page\.evaluate: (Error: )?/, "").split("\n")[0]); // the brain's words only
    });

  const t = {
    opts, errors, extra, results, check,
    get brain() { return brain; },
    get browser() { return browser; },
    get wall() { return wall; },
    newContext,
    /** Open the wall at 1080 x 1920 (once), wait for the brain's first state and for the painting (or the still). */
    async openWall({ path = "", ready = true, timeout } = {}) {
      if (!wall) {
        wallCtx = await newContext({ viewport: WALL_SIZE, deviceScaleFactor: 1 });
        wall = watch(await wallCtx.newPage());
      }
      await wall.goto(new URL(path, brain.url).href);
      if (ready) {
        const ok = await waitFor(() => window.__shell?.state() && window.__shell.scene()?.ready, null, timeout ?? (opts.painting ? 180_000 : 15_000));
        if (!ok) throw new Error(opts.painting ? "The meadow didn't finish loading." : "The wall didn't start.");
      }
      return wall;
    },
    /**
     * Open a phone at 390 x 844 in its own context (its own cookies). pair (default true) pairs it with the wall's
     * current code, as a person would: the code page, the six digits, Pair. whose: a person's name to answer
     * "Whose phone is this?" if the phone asks (v0.1); otherwise "It's shared" is tapped. Its errors join t.errors.
     * Needs the phone server (on unless brain: { lan: false }).
     */
    async openPhone({ pair = true, whose, setup = false, size = PHONE_SIZE } = {}) {
      if (!brain.phoneUrl) throw new Error("A phone needs the phone server: runCheck({ brain: { lan: true } }).");
      const ctx = await newContext({ viewport: size, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      const phone = watch(await ctx.newPage());
      await phone.goto(brain.phoneUrl);
      if (pair) await t.pair(phone, { whose, setup });
      return phone;
    },
    /** Pair a page that shows the code page, with the code the wall shows now. */
    async pair(page, { whose, setup = false } = {}) {
      if (!wall) await t.openWall();
      const code = (await state()).phone?.code;
      if (!code) throw new Error("The wall has no pairing code (is the brain started with lan: true?).");
      await page.locator("#code").fill(code);
      await page.locator("button[type=submit]").click();
      await page.locator("#code").waitFor({ state: "detached", timeout: 10_000 });
      await page.waitForLoadState();
      // What follows the code page: the phone's home (window.__phone), the settings page, or the wall on a tablet.
      await page.waitForFunction(() => window.__phone?.ready || window.__shell?.state() || document.getElementById("save"), null, { timeout: 10_000 }).catch(() => {});
      // v0.1 asks once whose phone it is. Answer it if it's there.
      const ask = page.getByText("Whose phone is this?");
      if (await ask.isVisible().catch(() => false)) {
        await page.getByRole("button", { name: whose ?? "It's shared", exact: true }).click();
        await ask.waitFor({ state: "hidden", timeout: 10_000 });
      }
      // A new household's phone then offers a few steps (where are you, who lives here, a calendar). Each has
      // "Later"; a check that is about those steps passes { setup: true } and answers them itself.
      if (!setup) {
        for (let i = 0; i < 4; i++) {
          if (!(await page.evaluate(() => window.__phone?.place?.() === "ask").catch(() => false))) break;
          await page.getByRole("button", { name: "Later", exact: true }).click();
          await page.waitForTimeout(50);
        }
      }
      return page;
    },
    state, call, waitFor,
    /** Wait until the wall shows this slide. */
    waitPick: (slide, timeout = 15_000) => waitFor((s) => window.__shell.state()?.pick.slide === s, slide, timeout),
    /** Move the test clock to a local time today (or `day` days on), let the chooser turn, fetch the forecast again. */
    async setTime(h, m = 0, day = 0) {
      const s = await state();
      const d = new Date(s.now);
      d.setDate(d.getDate() + day);
      d.setHours(h, m, 0, 0);
      await call("test.clock", { byMs: d.getTime() - s.now, tick: true, weather: true });
      await waitFor((at) => Math.abs(window.__shell.state().now - at) < 20_000, d.getTime());
    },
    /** Move the test clock on by ms (default one turn, 30 s), with a turn of the chooser, and wait for the wall. */
    async advance(ms = 30_000) {
      const before = (await state()).now;
      await call("test.clock", { byMs: ms, tick: true });
      await waitFor((at) => window.__shell.state().now >= at, before + ms - 1000);
    },
    /** The open applet's sealed frame, as a playwright FrameLocator (on the wall, or on a phone's page). */
    applet: (page = wallPage()) => page.frameLocator("#applet-frame"),
    /** Touch the painting until Today opens (the one menu: the day, and everything that can be opened). */
    async tapPainting(page = wallPage()) {
      const open = () => waitFor(() => window.__shell.place?.() === "today" || document.getElementById("today")?.hidden === false, null, 3000, page);
      if (await page.evaluate(() => window.__shell.place?.() === "today")) return true;
      for (let i = 0; i < 3; i++) {
        await page.mouse.click(540, 640);
        if (await open()) { await t.settle(page); return true; }
      }
      return false;
    },
    /**
     * Open an applet the way a person does: touch the painting, tap its button on Today (any element with
     * data-applet="<id>"). If Today has no such button, it is opened with wall.focus. Waits until it is in front and
     * has stopped moving.
     */
    async openApplet(id, page = wallPage()) {
      const entry = page.locator(`[data-applet="${id}"]:visible`).first();
      if (await page.evaluate(() => Boolean(window.__shell.state()?.focus))) await t.home(page); // one applet at a time
      await t.tapPainting(page); // (does nothing if Today is open already)
      if (await entry.count()) await entry.click();
      else await call("wall.focus", { applet: id }, { page });
      if (!(await waitFor((x) => window.__shell.state()?.focus === x && document.getElementById("applet-frame"), id, 15_000, page))) throw new Error(`The ${id} applet didn't open.`);
      await t.settle(page);
    },
    /** Back to the painting from wherever the wall is: the back button, step by step (an applet, then Today). */
    async home(page = wallPage()) {
      for (let i = 0; i < 4; i++) {
        const where = await page.evaluate(() => window.__shell.place?.() ?? (window.__shell.state()?.focus ? "applet" : "meadow"));
        if (where === "meadow") break;
        if (await page.locator("#home").isVisible()) await page.click("#home");
        else await call("wall.focus", { applet: null }, { page });
        await waitFor((w) => (window.__shell.place?.() ?? "meadow") !== w, where, 5000, page);
      }
      await waitFor(() => !window.__shell.state()?.focus, null, 15_000, page);
      await t.settle(page);
    },
    /**
     * Wait until nothing is moving on the page (cards rising, a panel opening), nor inside the open applet's frame
     * (a sheet sliding up). Gives false if something was still moving when the time ran out.
     */
    async settle(page = wallPage(), timeout = 5000) {
      const still = () => {
        const busy = document.querySelector("#cards .leaving") ||
          document.getAnimations().some((a) => a.playState === "running" && a.effect?.getComputedTiming?.().iterations !== Infinity);
        const t = performance.now();
        if (busy) { window.__harnessQuiet = 0; return false; }
        window.__harnessQuiet ||= t;
        return t - window.__harnessQuiet > 150;
      };
      const quiet = (where) => where.waitForFunction(still, null, { timeout, polling: 50 }).then(() => true, () => false);
      if (!(await quiet(page))) return false;
      // The applet's frame is sealed, so the page can't see into it: ask the frame itself.
      const frame = await page.$("#applet-frame").then((el) => el?.contentFrame(), () => null).catch(() => null);
      return frame ? quiet(frame) : true;
    },
    /** Take a picture now; it is saved as <name>.jpg when the whole check passes. */
    async shot(name, page = wallPage(), o = {}) {
      await t.settle(page);
      pictures.push([name, await page.screenshot({ ...JPEG, ...o })]);
    },
    /** Give the brain the sample family (settings.set with `people`). Gives back the people as the brain saved them. */
    async sampleFamily() {
      const colors = familyColors();
      const people = FAMILY.map((p, i) => ({ name: p.name, color: colors[i], kind: p.kind }));
      // New people have no id: the brain makes them (p1, p2, ...). If this brain wants them from the caller, give them.
      const saved = await call("settings.set", { people }).catch((e) => {
        if (!/\bids?\b/i.test(e.message)) throw e;
        return call("settings.set", { people: people.map((p, i) => ({ id: `p${i + 1}`, ...p })) });
      });
      await waitFor((n) => window.__shell.state()?.settings?.people?.length === n, people.length, 5000);
      return (await state()).settings?.people ?? saved?.people ?? people;
    },
  };

  let failure = null;
  try {
    brain = await startBrain(opts.brain);
    browser = await atScale();
    await body(t);
  } catch (e) {
    failure = e;
    check("the check ran to the end", false, String(e?.message ?? e).split("\n").slice(0, 10).join(" "));
    for (const ctx of contexts) for (const [i, p] of ctx.pages().entries()) {
      const jpg = await p.screenshot({ ...JPEG, timeout: 5000 }).catch(() => null);
      if (jpg) pictures.push([`zz-failure-${contexts.indexOf(ctx)}-${i}`, jpg]);
    }
    if (brain && !/Meadow is on/.test(brain.output())) console.log(brain.output());
  } finally {
    await Promise.allSettled([...browsers.values()].map(async (b) => (await b).close()));
    await brain?.stop();
    brain?.remove();
  }

  const failed = results.filter((r) => !r.ok);
  const passed = results.length - failed.length;
  const ok = failed.length === 0 && results.length > 0;
  // Pictures and the results file go to the check's folder when it passes; to a temp folder when it doesn't.
  const dir = ok ? shotsDir : mkdtempSync(join(tmpdir(), `meadow-${opts.id}-failed-`));
  mkdirSync(dir, { recursive: true });
  for (const [name, jpg] of pictures) writeFileSync(join(dir, `${name}.jpg`), jpg);
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  writeFileSync(join(dir, opts.results ?? "checks.json"), JSON.stringify({ when: new Date().toISOString(), seconds, passed, failed: failed.length, results, ...extra }, null, 2) + "\n");
  if (!ok) console.log(`Pictures and results of this run: ${dir}`);
  console.log(`\n${passed} of ${results.length} ${label} passed.${opts.summary ? ` ${opts.summary(extra)}` : ""}`);
  const summary = { ok, passed, failed: failed.length, total: results.length, seconds, dir, failure };
  if (opts.exit === false) return summary;
  process.exit(ok ? 0 : 1);
}
