// Meadow's screen program. It shows what the core decides, draws cards from their templates, runs
// applets in sealed-off frames and passes their requests on, and sets the meadow's frame budget.

import { ring } from "./hub-chime.js";
import { renderCard, tickLive, agoText, fill, drawing } from "./cards.js";
import { LEVELS, LOOK, START, STILL_FPS, judge } from "./levels.js";
import { createHost } from "./applet-host.js";
import { renderToday, familyCard, pairShort } from "./today.js";
import { askPin, callWithPin } from "./pinpad.js";
import { createLook } from "./look.js";
import "/kit/qr.js";
import { follow, clearScan } from "./connection.js";
clearScan();

import { libraryPanel } from "./library-view.js";
const library=libraryPanel({state:()=>state,call,show:showSlide,disconnected:()=>Boolean(away)});
const TOKEN = window.MEADOW_TOKEN;
const $ = (id) => document.getElementById(id);
const stage = $("stage"), sceneFrame = $("scene");
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const params = new URLSearchParams(location.search);
// Only the home computer embeds the full editor from Hub's Today panel.
// A paired wall keeps its own layout, including its existing permissions.
const hubApplet = parent !== window && !window.MEADOW_FILES ? params.get("hub") : null;
const hubEditor = ["lists", "meals", "chores", "stars", "note"].includes(hubApplet) ? hubApplet : null;
const NO_BUDGET = params.get("budget") === "off"; // for speed checks: the meadow always at full speed

// Android Chrome can reopen a saved copy with the scripts removed. Leave
// that copy a plain link to a fresh local URL, without any pairing data.
if (location.pathname === "/" && ["127.0.0.1", "localhost"].includes(location.hostname)) {
  const next = new URL("/", location.origin);
  for (const key of ["check", "picture"]) if (params.has(key)) next.searchParams.set(key, params.get(key));
  next.searchParams.set("resume", String(Date.now()));
  const saved = document.createElement("aside");
  saved.id = "saved-wall";
  saved.textContent = "This is a saved copy.";
  const open = document.createElement("a");
  open.href = next.href;
  open.textContent = "Open live Meadow";
  saved.append(open);
  stage.before(saved);
}

let registry = null;
let state = null;
let stateAt = 0; // when the last state arrived (performance.now)
let boot = null;
let version = null; // the Meadow this page came from: its first state's version
const clockNow = () => (state ? state.now + (performance.now() - stateAt) : Date.now());

// A wide window gets a two-column composition. Follow Android's browser bars too.
function fit() {
  const shape = innerWidth / innerHeight;
  const wide = shape > 1;
  let h = 1920, w = 1080;
  if (wide) {
    w = Math.max(1440, Math.min(1920, Math.round(innerWidth * 1.8)), Math.round(900 * shape));
    h = Math.round(w / shape);
  } else if (shape > 1080 / 1920) {
    w = Math.round(h * shape);
  }
  stage.toggleAttribute("data-wide", wide);
  stage.style.setProperty("--stage-w", w + "px");
  stage.style.setProperty("--wall-height", h + "px");
  stage.style.setProperty("--fit", String(Math.min(innerWidth / w, innerHeight / h)));
  if (state) {
    shownData = "";
    renderSlide();
    if (place === "today") { drawToday(); fitToday(); }
  }
}
addEventListener("resize", fit);
fit();

// ---- talking to the core ---------------------------------------------------------------------------------------
async function call(method, params = {}, caller = "shell") {
  let res;
  try {
    res = await fetch("/api/call", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Meadow-Token": TOKEN },
      body: JSON.stringify({ method, params, caller }),
    });
  } catch {
    // The brain is away for a moment (a restart): said as "lost", as on a phone, so an applet logs a quiet line.
    throw Object.assign(new Error("Can't reach Meadow just now."), { code: "lost" });
  }
  if (res.status === 401) location.reload();
  const out = await res.json().catch(() => ({ ok: false, error: `Meadow answered ${res.status}.` }));
  if (!out.ok) throw Object.assign(new Error(out.error ?? "That didn't work."), { code: out.code, status: res.status });
  return out.result;
}

async function loadRegistry() {
  for (;;) {
    try {
      const res = await fetch("/api/registry", { cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (res.status === 401) { location.reload(); return; }
      if (res.ok) { registry = await res.json(); return; }
    } catch { /* the core is starting; try again */ }
    connectionLost(true);
    await new Promise((r) => setTimeout(r, 1500));
  }
}

let away = 0, recoveries = 0;
const openedAt = Date.now();
const checking = params.has("check");
const checkKey = "meadow.wall.check";
let checkStart = openedAt, reloads = 0, remember = checking;

// Only the optional overnight check survives a reload. Opening a fresh URL
// starts a new check. Keep three numbers in this tab, never a code or URL.
function saveCheck() {
  if (!remember) return;
  try {
    sessionStorage.setItem(checkKey, JSON.stringify([checkStart, reloads, recoveries]));
  } catch { remember = false; }
}
if (checking) {
  try {
    if (performance.getEntriesByType("navigation")[0]?.type === "reload") {
      const saved = JSON.parse(sessionStorage.getItem(checkKey));
      if (Array.isArray(saved) && saved.length === 3 && saved.every(x => Number.isSafeInteger(x) && x >= 0) &&
          saved[0] > 0 && saved[0] <= openedAt) {
        [checkStart, reloads, recoveries] = saved;
        reloads++;
      }
    }
  } catch { /* Private browsing or unreadable counters. Start with this page. */ }
  saveCheck();
}
function connectionLost(lost) {
  if (!lost) {
    if (away) { clearTimeout(away); away = 0; recoveries++; saveCheck(); note("conn", null); }
    return;
  }
  if (away) return;
  closeConnect();
  note("conn", "Reconnecting to Meadow…");
  away = setTimeout(() => note("conn", window.MEADOW_FILES
    ? "Check the home Wi-Fi. If the address changed, scan the wall code again."
    : "Waiting for Meadow to start…"), 20_000);
  library.draw();
  if (morningPhase || state?.pick?.slide?.startsWith("library-")) renderSlide();
}

function connect() {
  follow(`/api/events?token=${encodeURIComponent(TOKEN)}`, onState, connectionLost, "/api/registry");
}

// ---- each new state from the core ------------------------------------------------------------------------------
/**
 * The household's colors and type (Settings, src/shared/theme.js). The page was opened with them (/kit/theme.css,
 * after the kit's tokens); when they change, the newer stylesheet is read on top, and it sets every token whole.
 * While someone chooses ("Colors and type", src/shell/look.js) this screen shows their choice instead: `previewTheme`.
 */
let themeKey = null;
let previewTheme; // undefined: the household's; otherwise the theme being chosen on this screen
const shownTheme = () => JSON.stringify((previewTheme === undefined ? state?.settings?.theme : previewTheme) ?? null);
function followTheme() {
  const key = shownTheme();
  if (themeKey === null || key === themeKey) { themeKey = key; return; }
  themeKey = key;
  // The theme by name (its JSON, base64url): the brain makes any theme's stylesheet, saved or not.
  const name = btoa(unescape(encodeURIComponent(key))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const link = Object.assign(document.createElement("link"), { rel: "stylesheet", href: `/kit/theme-${name}.css` });
  link.dataset.theme = "";
  link.addEventListener("load", () => { for (const old of document.querySelectorAll("link[data-theme]")) if (old !== link) old.remove(); });
  document.head.append(link);
}

async function onState(s) {
  // Another version of Meadow (an update) has other files: load the page again, once, for them. (Today an update
  // also makes a new token, so the page is refused first and reloads in connect(); this is the same rule, should
  // a later Meadow keep the token.)
  if (version && s.version !== version) return void location.reload();
  connectionLost(false);
  version = s.version;
  if (boot && s.boot !== boot) {
    closeConnect();
    // The core restarted (an update, a power cut); its extensions may have changed. The new core has no applet open,
    // but someone may be in the middle of one here: it stays, and the core is told so.
    await loadRegistry();
    host.forget();
    if (!hubApplet && appletId && registry.applets[appletId] && s.focus !== appletId) {
      pending = { id: appletId, until: performance.now() + 4000 };
      call("wall.focus", { applet: appletId }).catch(() => { pending = null; });
    }
  }
  boot = s.boot;
  const first = !state;
  state = s;
  library.draw();
  stateAt = performance.now();
  if (previewTheme !== undefined && !look.isOpen && shownTheme() === JSON.stringify(s.settings?.theme ?? null)) previewTheme = undefined; // saved: the household's now
  followTheme();
  renderNight(!first);
  renderScene();
  renderSlide();
  renderPin();
  renderApplet();
  // An embedded applet belongs to this Hub tab. Opening it must neither
  // interrupt another screen nor drop a draft when a wall changes focus.
  if (hubApplet) {
    if (!registry.applets[hubApplet]?.launcher || state.library?.hidden.includes(hubApplet)) {
      hideApplet(false);
      parent.postMessage("hub:closed", location.origin);
      return;
    }
    if (first) void openApplet(hubApplet, {
      view: hubEditor === "lists" && params.get("view") === "pinned" ? "pinned"
          : hubEditor === "stars" && params.get("view") === "rewards" ? "rewards" : "",
    });
  }
  if (place === "today" && !appletId) drawToday();
  if (!$("connect").hidden) drawConnect();
  renderAlerts();
  host.relay();
  if (!state.focus && !appletId) host.refresh(state.stale); // stale applets hand in what matters, unseen
  tick();
}

// ---- night: the panels' night colors --------------------------------------------------------------------------
/**
 * The brain says when it's night (state.sun.night, src/core/signals.ts); the page then carries data-night and the
 * kit's tokens (src/kit/tokens.css) turn every panel dark. Each applet's frame hears it too (applet-host.js). A
 * change while the wall is showing fades over --night-fade, never a flash; the first state switches at once.
 */
let nightOn = false;
let previewNight; // undefined: the brain's night; true or false while "Colors and type" shows the other hour
const nightShown = () => (previewNight !== undefined ? previewNight : Boolean(state?.sun?.night));
function renderNight(fade) {
  const on = nightShown();
  if (on === nightOn) return;
  nightOn = on;
  // Reads nightOn when it runs, so a fade cut short by a newer one can't leave the old look behind.
  const flip = () => document.documentElement.toggleAttribute("data-night", nightOn);
  if (fade && !calm.matches && document.startViewTransition && document.visibilityState === "visible") quietly(document.startViewTransition(flip));
  else flip();
}
/** A fade that another one cuts short rejects its promises ("Transition was skipped"); that's expected, not an error. */
function quietly(t) {
  for (const p of [t?.ready, t?.finished, t?.updateCallbackDone]) p?.catch?.(() => {});
}

// ---- 1. the scene ----------------------------------------------------------------------------------------------
// The trial changes only this page on this screen. A deliberate Still setting
// wins. An old Automatic reading for the large tree does not apply here.
const tabletPicture = params.get("picture") === "tablet";
const tabletEntry = "/scene/meadow/tablet/meadow2.html";
const compactMeadow = () => sceneNow?.id === "meadow" && (tabletPicture || sceneNow.entry === tabletEntry);
let sceneStarted = 0;

/** The picture level now: the household's pick, or the one Automatic settled on for this computer. */
function level() {
  const q = state.settings.quality ?? "auto";
  if (compactMeadow() && q !== "still") return "tablet";
  if (q !== "auto") return LEVELS.includes(q) ? q : START;
  // A touch tablet draws the scene itself. Keep the first GPU allocation
  // small, before Automatic has enough frames to make a judgement.
  const first = matchMedia("(pointer: coarse)").matches ? "lighter" : START;
  return LEVELS.includes(state.screen?.level) ? state.screen.level : first;
}
let sceneKey = "", sceneReady = false, lastBudget = "", lastSun = null, lastData = "", sceneNow = null;
const sceneDown = new Set(); // scenes this screen can't draw (no WebGPU, say): the meadow stands in

$("preview").addEventListener("click", () => { touched(); openToday(); });

let graphicsLost = false;
function usePhoto() {
  graphicsLost = true;
  renderScene();
}

function renderScene() {
  if (graphicsLost || registry.photo || params.get("picture") === "photo") {
    if (sceneKey !== "photo") {
      sceneFrame.classList.remove("ready");
      sceneFrame.hidden = true;
      sceneFrame.removeAttribute("src");
      sceneNow = null;
      sceneKey = "photo";
      sceneReady = false;
      $("scene-missing").hidden = true;
    }
    return;
  }
  let scene = registry.scenes[state.pick.scene] ?? Object.values(registry.scenes)[0];
  if (scene && sceneDown.has(scene.id)) scene = registry.scenes.meadow ?? scene;
  if (!scene) return;
  sceneNow = scene;
  const compact = compactMeadow();
  const quality = level();
  const key = `${scene.id}:${quality}`;
  if (key !== sceneKey) {
    sceneKey = key;
    sceneReady = false;
    lastBudget = "";
    lastSun = null;
    lastData = "";
    sceneFrame.classList.remove("ready");
    const look = compact ? { grass: 75_000, scale: 0.4, noshadow: true, still: quality === "still" } : LOOK[quality];
    const q = new URLSearchParams({ os: "1", quality, grass: String(look.grass), az: state.sun.sceneAz.toFixed(2), el: state.sun.sceneEl.toFixed(2) });
    if (look.noshadow) q.set("noshadow", "1");
    if (look.scale) q.set("scale", String(look.scale));
    if (look.still) q.set("still", "1");
    const entry = compact ? tabletEntry : scene.entry;
    $("scene-missing").hidden = true;
    sceneStarted = performance.now();
    fetch(entry, { method: "HEAD" }).then((r) => {
      if (key !== sceneKey || sceneReady || r.ok) return;
      if (compact) usePhoto();
      else $("scene-missing").hidden = false;
    }).catch(() => {});
    sceneFrame.hidden = false;
    sceneFrame.src = `${entry}?${q}`;
  }
  sendBudget();
  sendSun();
  sendData();
}

/** The signal a scene follows (the aurora's space weather), when it changes. */
function sendData() {
  if (!sceneReady || !state || !sceneNow?.data) return;
  const data = state.signals[sceneNow.data]?.data ?? null;
  const key = JSON.stringify(data);
  if (key === lastData) return;
  lastData = key;
  sceneFrame.contentWindow?.postMessage({ type: "meadow:data", data }, location.origin);
}

function budget() {
  if (NO_BUDGET) return { fps: 60, paused: false };
  if (state.focus) return { fps: 60, paused: true }; // under an applet: still
  if (level() === "still") return { fps: STILL_FPS, paused: false }; // the still picture: a frame a minute
  if (state.quiet || state.sun.night) return { fps: 12, paused: false }; // night: slow, to save power
  if (compactMeadow()) return { fps: 15, paused: false };
  if (state.pick.cards.length || place === "today") return { fps: 30, paused: false }; // under cards: lighter
  return { fps: 60, paused: false }; // alone: full speed
}

function sendBudget() {
  if (!sceneReady || !state) return;
  const b = budget();
  const key = JSON.stringify(b);
  if (key === lastBudget) return;
  lastBudget = key;
  sceneFrame.contentWindow?.postMessage({ type: "meadow:budget", ...b }, location.origin);
}

function sendSun() {
  if (!sceneReady || !state) return;
  const { sceneAz: az, sceneEl: el } = state.sun;
  if (lastSun && Math.abs(lastSun.az - az) < 0.02 && Math.abs(lastSun.el - el) < 0.02) return;
  lastSun = { az, el };
  sceneFrame.contentWindow?.postMessage({ type: "meadow:sun", az, el }, location.origin);
}

// A touch in the painting iframe can send meadow:tap on pointerup, then a
// synthetic click to the newly opened Today. A new press is always a new tap.
let sceneTap = false;
addEventListener("pointerdown", () => { sceneTap = false; }, true);
addEventListener("click", (e) => {
  if (!sceneTap || !e.detail || place !== "today") return;
  sceneTap = false;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

function fromScene(m) {
  if (m === "meadow:ready") {
    if (sceneKey === "photo") return;
    // A lost WebGL context can keep reporting frames while rendering white.
    // Watch only the current meadow canvas. Other scenes may use WebGPU.
    if (sceneNow?.id === "meadow") {
      const canvas = sceneFrame.contentDocument?.querySelector("canvas");
      if (canvas) {
        const gl = canvas.getContext("webgl2");
        if (!gl || gl.isContextLost()) return usePhoto();
        canvas.addEventListener("webglcontextlost", () => {
          if (canvas.ownerDocument === sceneFrame.contentDocument) usePhoto();
        }, { once: true });
      }
    }
    sceneReady = true;
    sceneFrame.classList.add("ready");
    sendBudget();
    sendSun();
    sendData();
  } else if (m?.type === "meadow:tap") {
    touched();
    openToday();
    sceneTap = true;
  } else if (m?.type === "meadow:unavailable" && sceneNow && sceneNow.id !== "meadow") {
    console.warn(`The ${sceneNow.name} painting can't be drawn here (${m.why}); showing the meadow.`);
    sceneDown.add(sceneNow.id);
    sceneKey = "";
    renderScene();
  }
}

// ---- Automatic picture level: watch how fast the painting really draws, and step down when it can't keep up ----
const watch = { bad: 0, good: 0, samples: [], key: "", since: 0, busy: false };
setInterval(() => {
  if (compactMeadow()) {
    // A failed texture or a stalled renderer may never post meadow:ready.
    // Drop the frame to release memory. Never retry with the desktop tree.
    if (!sceneReady && !document.hidden &&
        (sceneFrame.contentDocument?.defaultView?.__meadow?.error || performance.now() - sceneStarted > 20_000)) usePhoto();
    return; // do not write trial measurements to the regular automatic level
  }
  if (!state || NO_BUDGET || (state.settings.quality ?? "auto") !== "auto" || !sceneReady || watch.busy) return;
  const b = budget();
  const key = `${sceneKey}|${b.fps}|${b.paused}`;
  if (key !== watch.key) { watch.key = key; watch.samples = []; watch.since = performance.now(); return; } // a new picture or pace
  if (b.paused || document.hidden) return;
  const lvl = level();
  if (lvl !== "still") {
    if (performance.now() - watch.since < 15_000) return; // let it settle: shaders compile, the first light is captured
    const fps = Number(sceneFrame.contentWindow?.__meadow?.fps);
    if (!(fps > 0)) return;
    if (fps < 2 && !document.hasFocus()) return; // a window in the background, held back by the browser, not by the computer
    watch.samples.push(fps);
    if (watch.samples.length < 5) return; // one window: five readings, two seconds apart
  }
  const fps = watch.samples.length ? watch.samples.reduce((a, x) => a + x, 0) / watch.samples.length : 0;
  watch.samples = [];
  const change = judge(watch, { level: lvl, fps, budgetFps: b.fps, downAt: state.screen?.downAt ?? 0, now: clockNow() });
  if (!change) return;
  watch.busy = true;
  call("screen.level", change).catch((e) => console.warn(e.message)).finally(() => { watch.busy = false; });
}, 2000);

// ---- 2. the slide: cards and why -------------------------------------------------------------------------------
let shownKey = null, shownData = "";
let incoming = null;
let dropped = 0; // family cards left off because three were taller than the lower half
const CARDS_MAX = 796; // the cards never rise past the middle of the wall: 1920 / 2, less the room under them

const people = () => state?.settings?.people ?? [];

// Opt in on the home computer. A test screen can preview without changing the home.
const previewMorning = params.get("morning") === "preview";
let morningDay = "", morningPhase = "", morningUntil = 0;

function morningSlide() {
  const now = clockNow();
  const summary = state.morning;
  if (!summary || now >= summary.until || away || state.focus || appletId || place !== "meadow") {
    morningPhase = "";
    return null;
  }
  if (morningDay !== state.day) {
    morningDay = state.day;
    morningPhase = "overview";
    morningUntil = now + 30_000;
  }
  if (morningPhase === "overview" && now >= morningUntil) {
    morningPhase = "painting";
    morningUntil += 30_000;
  }
  if (now >= morningUntil) morningPhase = "";
  if (!morningPhase) return null;
  return { slide: "morning-" + morningPhase, reason: "Good morning", cards: morningPhase === "overview" ? summary.cards : [] };
}

function renderSlide() {
  const enabled = state.morningOn || (previewMorning && state.test);
  const preview = enabled ? morningSlide() : null;
  const pick = preview ?? state.pick;
  if (enabled || morningPhase || stage.dataset.morning) {
    if (!enabled) morningPhase = "";
    if (morningPhase) stage.dataset.morning = morningPhase;
    else delete stage.dataset.morning;
    $("not-now").textContent = preview ? "Done" : "Not now";
  }
  const cards = pick.cards
    .filter(c => !away || !c.card.startsWith("library-"))
    .map((c) => ({ def: registry.cards[c.card] ?? (c.card.startsWith("library-") ? {
      id:c.card,data:c.data,layout:[{part:"eyebrow",text:"{{heading}}"},{part:"title",text:"{{title}}"},{part:"detail",text:"{{detail}}"}]
    } : null), data: preview ? c.data : state.signals[c.data]?.data }))
    .filter((c) => c.def && c.data);
  const key = `${pick.slide}:${cards.map((c) => c.def.id).join(",")}`;
  const dataKey = JSON.stringify([cards.map((c) => c.data), people()]);
  const box = $("cards");

  if (key === shownKey) {
    // The previous slide may still be leaving. Update the queued cards so
    // an arriving calendar or second note doesn't wait for another broadcast.
    if (dataKey !== shownData) {
      shownData = dataKey;
      if (incoming) incoming.cards = cards;
      else putCards(cards, false);
    }
  } else {
    // A new slide: the old cards sink, then the new ones rise. If slides change quickly,
    // only the latest change puts its cards up.
    shownKey = key;
    shownData = dataKey;
    const slide = incoming = { cards };
    for (const n of box.children) n.classList.add("leaving");
    const enter = () => {
      if (slide !== incoming) return;
      incoming = null;
      putCards(slide.cards, true);
    };
    if (box.childElementCount) setTimeout(enter, 320);
    else enter();
  }

  $("why").hidden = !cards.length;
  $("why-text").textContent = pick.reason;
  sayMore();
}

/**
 * Put the slide's cards up. The family's cards (an applet's or the calendar's) are shorter in company: two rows and
 * "+N more". If they would still rise past the middle of the wall, the last is left off, then the next, and the
 * line under them says how many more there are.
 */
function putCards(cards, animate) {
  const box = $("cards");
  const now = clockNow();
  let n = cards.length;
  for (;;) {
    const company = cards.slice(0, n).filter((c) => c.def.applet).length > 1;
    const nodes = cards.slice(0, n).map((c, i) => {
      const node = c.def.applet
        ? familyCard(c.def, c.data, now, people(), { rows: company ? 2 : 4 })
        : renderCard(c.def, c.data, now, (a, p) => cardAction(c.def, a, p, node), people());
      if(c.def.id.startsWith("library-")){
        node.dataset.library=c.def.id.slice(8);
        node.style.pointerEvents="auto";
        node.style.cursor="pointer";
        node.tabIndex=0;
        node.setAttribute("role","button");
        node.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();library.open(node.dataset.library);}});
      }
      node.style.setProperty("--i", String(i));
      if (!animate) node.style.animation = "none";
      if (c.def.data === "setup.wall") withCode(node, c.data);
      return node;
    });
    pairShort(nodes.filter((x) => x.dataset.open));
    // Share the lower row when there are three cards in the morning.
    if (morningPhase === "overview" && n === 3) {
      nodes[0].classList.remove("half");
      for (const node of nodes.slice(1)) node.classList.add("half");
    }
    box.replaceChildren(...nodes);
    if (n <= 1 || (!morningPhase && !cards[n - 1].def.applet) || box.offsetHeight <= Math.min(CARDS_MAX, stage.offsetHeight - 200)) break;
    n--;
  }
  dropped = cards.length - n;
  sayMore();
}

function sayMore() {
  const more = morningPhase ? 0 : (state?.pick.more ?? 0) + dropped;
  $("all-today").textContent = more > 0 ? `+${more} more · All of today ›` : "All of today ›";
}

/** The setup card carries the code a phone's camera reads: one scan opens Meadow and pairs the phone. */
function withCode(node, data) {
  const text = scanText(String(data.code ?? "").replace(/\D/g, ""));
  if (!text) return;
  const qr = document.createElement("meadow-qr");
  qr.setAttribute("text", text);
  qr.setAttribute("label", "Point a phone's camera here to open Meadow");
  node.classList.add("with-code");
  node.prepend(qr);
}

/** What the code to scan holds: the brain's address on the home network and the six digits. Nothing is typed. */
function scanText(code, urls = state?.phone?.urls ?? []) {
  const url = urls.find((u) => !u.includes(".local")) ?? urls[0]; // a number works on every phone; a name doesn't
  return url && /^\d{6}$/.test(code) ? `${url}/#${code}` : "";
}

// A card that belongs to an applet opens it, at what the card was about. Any other touch on a card is a touch on
// the painting: it opens Today.
$("cards").addEventListener("click", (e) => {
  if (e.target.closest("button")) return;
  const card = e.target.closest(".card");
  if (card?.dataset.library){library.open(card.dataset.library);return;}
  if (card?.dataset.open) void openApplet(card.dataset.open, { view: card.dataset.view ?? "", from: "meadow", el: card });
  else openToday();
});
$("all-today").addEventListener("click", openToday);

async function cardAction(card, action, params, node) {
  try {
    if (action.call) {
      const out = await call(action.call, params, `card:${card.id}`);
      if (out?.undo) offerUndo(out.undo); // the core says how to take it back
    } else if (action.open) await openApplet(action.open, { view: action.view ?? "", from: "meadow", el: node });
  } catch (e) {
    say(e.message);
  }
}

// ---- the pinned note: while a note waits, it stays on the wall between its turns ----------------------------
const NOTE_DATA = "notes.latest";
let pinKey = "";

function noteSlide() {
  return Object.values(registry.slides ?? {}).find((s) => s.cards.some((c) => c.required && registry.cards[c.card]?.data === NOTE_DATA))?.id ?? null;
}

function renderPin() {
  const pin = $("pin");
  const waiting = state.slices.notes ?? [];
  const noteUp = state.pick.cards.some((c) => c.data === NOTE_DATA);
  if (!waiting.length || state.focus || noteUp || !noteSlide()) {
    pin.hidden = true;
    pinKey = "";
    return;
  }
  pin.classList.toggle("quiet", Boolean(state.quiet));
  const n = waiting[0];
  const key = `${n.id}:${n.revision}:${waiting.length}`;
  if (key === pinKey && !pin.hidden) return;
  pinKey = key;
  const paper = document.createElement("div");
  paper.className = "pin-paper";
  if (n.strokes?.length) paper.append(cropped(drawing(n.strokes), n.strokes));
  if (n.text) {
    const t = document.createElement("div");
    t.className = `pin-text${n.strokes?.length ? " under" : ""}`;
    t.textContent = n.text;
    paper.append(t);
  }
  const by = document.createElement("div");
  by.className = "pin-by";
  by.append(n.by === "Someone" ? "A note · " : `From ${n.by} · `, fill("{{postedAt|ago}}", n, clockNow()));
  pin.replaceChildren(paper, by);
  if (waiting.length > 1) {
    const more = document.createElement("span");
    more.className = "pin-more";
    more.textContent = `+${waiting.length - 1}`;
    pin.append(more);
  }
  const who = n.by === "Someone" ? "A note" : `A note from ${n.by}`;
  pin.setAttribute("aria-label", `${who}${waiting.length > 1 ? ` and ${waiting.length - 1} more` : ""}. Tap to read.`);
  pin.hidden = false;
}

/** Frame a drawing around its marks, so a small scribble still reads in a small pin. */
function cropped(svg, strokes) {
  const W = 1000, H = 750;
  let x0 = W, y0 = H, x1 = 0, y1 = 0, wide = 0;
  for (const s of strokes) {
    wide = Math.max(wide, (s.w ?? 0.008) * W);
    for (const [x, y] of s.pts ?? []) { x0 = Math.min(x0, x * W); y0 = Math.min(y0, y * H); x1 = Math.max(x1, x * W); y1 = Math.max(y1, y * H); }
  }
  if (x1 < x0) return svg;
  const pad = wide + 30;
  let w = Math.max(x1 - x0 + 2 * pad, 360), h = Math.max(y1 - y0 + 2 * pad, 270);
  if (w / h > 4 / 3) h = (w * 3) / 4; else w = (h * 4) / 3; // keep the pin's 4:3 shape
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  svg.setAttribute("viewBox", `${(cx - w / 2).toFixed(1)} ${(cy - h / 2).toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}`);
  return svg;
}

$("pin").addEventListener("click", async () => {
  const slide = noteSlide();
  if (!slide) return;
  try { await call("wall.show", { slide }); } catch (e) { say(e.message); }
});

// ---- Undo: one place, for eight seconds, after anything that removed or changed something ----------------------
let undoTimer = 0;

/** Show the Undo bar. `again` runs if it is tapped. */
function showUndo(label, again) {
  $("undo-text").textContent = label;
  const b = $("undo-btn");
  b.disabled = false;
  b.onclick = async () => {
    b.disabled = true;
    hideUndo();
    try { await again(); } catch (e) { say(e.message); }
  };
  $("undo").hidden = false;
  stage.classList.add("undoing");
  clearTimeout(undoTimer);
  undoTimer = setTimeout(hideUndo, 8000);
}

/** The brain said how to take something back: { label, call, params }. */
function offerUndo(u) {
  showUndo(u.label, () => call(u.call, u.params ?? {}));
}

function hideUndo() {
  clearTimeout(undoTimer);
  $("undo").hidden = true;
  stage.classList.remove("undoing");
}

$("not-now").addEventListener("click", async () => {
  if (morningPhase === "overview") {
    morningUntil = clockNow();
    renderSlide();
    return;
  }
  try { await call("wall.notNow", { slide: state.pick.slide }); } catch (e) { say(e.message); }
});

// ---- 3. the four places: the painting, Today, an applet, a sheet ---------------
// Today is this screen's own (two walls can look at different things); the open applet is the brain's (`focus`),
// so every screen of the wall shows the same one. A sheet belongs to its applet and is drawn inside it.
let place = "meadow"; // "meadow" or "today": what is under an applet, and where its back button leads
let appletId = null;
let cameFrom = "meadow"; // where the open applet was opened from: the back button says so and goes there
let origin = null; // the card or button that was touched: the applet grows from it and shrinks back into it
let pending = null; // a focus this screen has asked for and the brain hasn't confirmed yet
let lastTouch = performance.now();
const TODAY_IDLE_MS = 2 * 60_000; // Today gives the painting back after two minutes untouched
const APPLET_IDLE_MS = 10 * 60_000; // an applet after ten
const MOVE_MS = 240; // moving between places: about a quarter of a second
const EASE = "cubic-bezier(.2, .7, .3, 1)";
const touched = () => { lastTouch = performance.now(); };

const host = createHost({
  box: $("applet-frames"),
  layout: "wall",
  editor: hubEditor,
  files: window.MEADOW_FILES ?? "", // set on a tablet showing the wall through the phone server
  call,
  applets: () => registry?.applets ?? {},
  state: () => state,
  address: () => (state?.phone?.urls?.[0] ?? "").replace(/^http:\/\//, ""),
  // The embedded host uses the physical viewport for the keyboard and pad.
  askPin: () => askPin(call, hubEditor ? { modal: true } : { root: stage }),
  onClose: () => void closeApplet({ home: true, keep: false }), // the applet is done (a note posted): show the painting
  onActive: touched,
  onSaving: editorSaving,
  onUndo: (label, tapped) => { showUndo(label, tapped); return true; },
  onSheet: () => showPlace(),
  // An applet's "Connect a phone" button (the kit's <meadow-connect>): the same screen Today's button opens.
  onConnect: () => void openConnect(),
  canConnect: () => Boolean(state?.phone),
  // While "Colors and type" is open, the frames show the theme and the hour being chosen, not the household's.
  theme: () => shownTheme(),
  night: () => nightShown(),
});

// -- "Colors and type": the household's look, chosen with the real screens behind it (src/shell/look.js) --
const look = createLook({
  parent: $("system"),
  layout: "wall",
  // Today, then the family's applets, in Today's order: the screens the colors are seen on.
  screens: () => [{ id: "today", label: "Today" }, ...Object.values(registry?.applets ?? {})
    .filter((a) => a.launcher && (a.records?.length || a.cards?.length)).sort((a, b) => a.launcher.order - b.launcher.order)
    .slice(0, 5).map((a) => ({ id: a.id, label: a.name }))],
  current: () => appletId ?? "today",
  go: (id) => {
    if (id === "today") { if (appletId) void closeApplet(); else openToday(); }
    else void openApplet(id, { from: "today" });
  },
  night: {
    get: nightShown,
    set: (v) => { previewNight = v; if (state) renderNight(false); host.relay(); },
  },
  preview: (theme) => { previewTheme = theme; followTheme(); host.relay(); },
  save: (theme) => callWithPin(call, "settings.set", { theme }, { root: stage }),
  touched,
});
function openLook() {
  if (!state) return;
  closeConnect();
  if (appletId) void closeApplet();
  else if (place !== "today") openToday();
  look.open(state.settings.theme);
  touched();
}

/** Where an element is on the 1080 x 1920 stage, whatever the window's size. */
function onStage(el) {
  const s = stage.getBoundingClientRect(), r = el.getBoundingClientRect();
  const k = s.width / stage.offsetWidth || 1;
  return { x: (r.left - s.left) / k, y: (r.top - s.top) / k, w: r.width / k, h: r.height / k };
}

/** Say where we are: on the stage (for its styles), and on the one back button. */
function showPlace() {
  const now = appletId ? "applet" : place;
  stage.dataset.place = now;
  const back = $("home");
  back.hidden = now === "meadow";
  const editor = !!hubEditor && appletId === hubEditor;
  stage.toggleAttribute("data-hub-editor", editor);
  const toToday = appletId && (cameFrom === "today" || hubApplet);
  const target = editor && host.sheet ? registry.applets[appletId].name : toToday ? "Today" : "Meadow";
  back.textContent = "‹ " + target;
  back.setAttribute("aria-label", "Back to " + (target === "Meadow" ? "the meadow" : target));
  $("clock-weather").textContent = now === "today" ? state?.today?.weather?.title ?? "" : "";
  sendBudget();
}

// -- Today --
let dockKey = "";

function openToday() {
  if (!state || !registry || appletId || place === "today") return;
  place = "today";
  if (morningPhase) renderSlide();
  hideUndo();
  drawToday();
  const today = $("today");
  today.getAnimations().forEach((a) => a.cancel());
  today.classList.remove("closing");
  today.hidden = false;
  today.classList.add("opening"); // its cards rise once, when the place opens; later changes are drawn in place
  setTimeout(() => today.classList.remove("opening"), 400);
  $("today-scroll").scrollTop = 0;
  touched();
  showPlace();
  fitToday();
}

function closeToday() {
  if (place !== "today") return;
  place = "meadow";
  closeConnect();
  const today = $("today");
  showPlace();
  if (today.hidden) return;
  today.classList.add("closing"); // fading: it can't be touched any more
  const a = today.animate([{ opacity: 1 }, { opacity: 0 }], { duration: calm.matches ? 100 : 160, easing: "ease-out", fill: "forwards" });
  a.finished.then(() => { if (place !== "today") today.hidden = true; today.classList.remove("closing"); a.cancel(); }, () => {});
}

function drawToday() {
  renderToday($("today-board"), {
    today: state.today, cards: registry.cards, applets: registry.applets, people: people(), now: clockNow(), me: null,
    onOpen: (id, { view, from }) => { if (place === "today") void openApplet(id, { view, from: "today", el: from }); },
  });
  // Everything that can be opened, always in the same order and the same place: one button per applet.
  const applets = Object.values(registry.applets).filter((a) => a.launcher && !state.library?.hidden.includes(a.id)).sort((a, b) => a.launcher.order - b.launcher.order || a.id.localeCompare(b.id));
  const asks = Object.values(registry.slides).filter((s) => s.launcher && !sceneDown.has(s.scene) && state.signals[registry.cards[s.cards[0]?.card]?.data]?.data)
    .sort((a, b) => (a.launcher.order ?? 99) - (b.launcher.order ?? 99));
  const full = document.fullscreenEnabled && !document.fullscreenElement && matchMedia("(pointer: coarse)").matches && innerHeight < screen.height - 40;
  const key = JSON.stringify([applets.map((a) => [a.id, a.launcher.activeWhen && state.signals[a.launcher.activeWhen] ? 1 : 0]), asks.map((s) => s.id), full, Boolean(state.phone), state.localSettings, !!state.library?.cards.length]);
  if (key !== dockKey) {
    dockKey = key;
    const pill = (label, data, go) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pill";
      b.textContent = label;
      Object.assign(b.dataset, data);
      b.addEventListener("click", () => go(b));
      return b;
    };
    const button = (a) => {
      const active = a.launcher.activeWhen ? state.signals[a.launcher.activeWhen] : null;
      const b = pill(active ? a.launcher.activeLabel ?? a.launcher.label : a.launcher.label, { applet: a.id }, (el) => void openApplet(a.id, { from: "today", el }));
      if (active) b.classList.add("active");
      if (a.launcher.hint) b.title = a.launcher.hint;
      return b;
    };
    // The family's applets (they keep records or have cards) on the first line; the kitchen's tools on the next.
    const family = applets.filter((a) => a.records?.length || a.cards?.length);
    const row = (list, name) => { const r = document.createElement("div"); r.className = "dock-row"; r.setAttribute("aria-label", name); r.append(...list.map(button)); return r; };
    $("dock").replaceChildren(...[row(family, "The family"), row(applets.filter((a) => !family.includes(a)), "Kitchen")].filter((r) => r.childElementCount));
    const quiet = [];
    // Paintings someone can ask for (the northern lights): each stays up a while, then the wall carries on.
    for (const s of asks) quiet.push(pill(s.launcher.label, { slide: s.id }, () => void showSlide(s.id)));
    quiet.push(pill("Just the meadow", { slide: "meadow-alone" }, () => void showSlide("meadow-alone")));
    if (state.phone) quiet.push(pill(state.phone.encrypted ? "Link a screen" : "Connect a phone or tablet", { action: "connect" }, () => void openConnect()));
    quiet.push(pill("Colors and type", { action: "look" }, () => openLook()));
    // On a tablet's browser, hide its bars. (A kiosk wall is full screen already; a PC window keeps its frame.)
    if (full) quiet.push(pill("Full screen", { action: "fullscreen" }, () => { closeToday(); document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {}); }));
    if (!state.phone && state.localSettings) {
      const where = document.createElement("span");
      where.className = "where";
      where.textContent = `Settings: open ${state.localSettings} on this device`;
      quiet.push(where);
    }
    quiet.push(pill("Home", {action:"hub"}, () => location.assign("/hub")));
    if(state.library)quiet.push(pill(state.library.cards.length?"My applets":"Catalog",{action:"library"},()=>{
      if(state.library.cards.length)library.open();
      else window.open("/catalog","_blank","noopener");
    }));
    $("today-quiet").replaceChildren(...quiet);
    fitToday();
  }
}

/** The long list scrolls above the bottom rows, which stay where they are. */
function fitToday() {
  $("today").style.setProperty("--low", `${$("today-low").offsetHeight + 164 + 16}px`);
}

async function showSlide(slide) {
  closeToday();
  try { await call("wall.show", { slide }); } catch (e) { say(e.message); }
}

// -- connecting a phone: the code to scan, with the address and the six digits in words beside it --
let connectInfo = null;
let tablet = false, byName = false;

async function openConnect() {
  if (!state?.phone || away) return;
  if (state.phone.encrypted) { location.assign("/hub#access"); return; }
  tablet = byName = false;
  connectInfo = state.phone;
  if (state.phone.locked) {
    try { connectInfo = await callWithPin(call, "phone.code", {}, { root: stage }); }
    catch (e) { if (e.code !== "pin") say(e.message); return; }
  }
  $("connect").hidden = false;
  drawConnect();
  touched();
}

function drawConnect() {
  const info = state.phone;
  if (!connectInfo || !info || away || connectInfo.generation !== info.generation ||
      (info.locked && state.lock.may !== "yes")) return closeConnect();
  const name = info.urls.find((u) => u.includes(".local:"));
  const number = info.urls.find((u) => !u.includes(".local:"));
  const base = (byName && name) || number || name;
  const url = base ? base + (tablet ? "/wall" : "/") : "";
  const box = $("connect-code");
  if (box.dataset.key === url && url) return;
  box.dataset.key = url;
  $("connect-phone").setAttribute("aria-pressed", String(!tablet));
  $("connect-wall").setAttribute("aria-pressed", String(tablet));
  $("connect-address").hidden = !name || !number;
  $("connect-address").textContent = base === name ? "Use IP address" : "Use computer name";
  box.replaceChildren();
  if (!url) {
    $("connect-words").textContent = "Connect this computer to your home Wi-Fi first.";
    $("connect-more").textContent = "";
    return;
  }
  const qr = document.createElement("meadow-qr");
  qr.setAttribute("text", url + "#" + connectInfo.code);
  qr.setAttribute("label", tablet ? "Scan to open the wall" : "Scan to open Meadow on a phone");
  box.append(qr);
  const bold = (t) => Object.assign(document.createElement("b"), { textContent: t });
  const address = url.replace(/^http:\/\//, "").replace(/\/$/, "");
  $("connect-words").replaceChildren("Or open ", bold(address), " on this Wi-Fi and enter ", bold(connectInfo.code.slice(0, 3) + " " + connectInfo.code.slice(3)), ".");
  $("connect-more").textContent = base === name && number
    ? "The name can stay the same when the IP changes. If it won’t open, use the IP address."
    : tablet ? "The tablet will show the whole wall. Keep this computer on." : "This code works once. Only share it at home.";
}

function closeConnect() {
  $("connect").hidden = true;
  $("connect-code").replaceChildren();
  $("connect-code").dataset.key = "";
  $("connect-words").replaceChildren();
  connectInfo = null;
}
$("connect-phone").onclick = () => { tablet = false; drawConnect(); };
$("connect-wall").onclick = () => { tablet = true; drawConnect(); };
$("connect-address").onclick = () => { byName = !byName; drawConnect(); };
$("connect-done").addEventListener("click", closeConnect);
$("connect").addEventListener("click", (e) => { if (e.target === $("connect")) closeConnect(); });

// -- an applet --
/** Open an applet at once, where it was touched; the brain is told after. `from`: "meadow" or "today". */
async function openApplet(id, { view = "", from = "meadow", el = null } = {}) {
  if (!registry.applets[id] || state.library?.hidden.includes(id)) return;
  touched();
  closeConnect();
  cameFrom = place === "today" ? from : "meadow"; // back goes one step, to the place that is really underneath
  origin = el ? { el, rect: onStage(el), place } : null;
  showApplet(id, view);
  if (hubApplet) return;
  pending = { id, until: performance.now() + 4000 };
  try {
    await call("wall.focus", { applet: id });
  } catch (e) {
    pending = null;
    hideApplet(false);
    say(e.message);
  }
}

// A single edit may need several writes. Keep the editor mounted while
// the user goes back. If a write fails, leave the error and draft in view.
let saving = false, leaving = 0;
function editorSaving(busy, ok) {
  saving = busy;
  if (busy || !leaving) return;
  clearTimeout(leaving);
  leaving = 0;
  if (!host.frame) return;
  host.frame.inert = false;
  $("home").disabled = false;
  showPlace();
  if (ok) void closeApplet({ home: true });
  else $("home").focus();
}

/** Back one step (to Today if it came from there), or with `home` straight to the painting. */
async function closeApplet({ home = false, keep = true } = {}) {
  if (!appletId) return;
  if (appletId === hubEditor && saving) {
    if (leaving) return;
    host.frame.inert = true;
    const back = $("home");
    back.textContent = "Saving…";
    back.setAttribute("aria-label", back.textContent);
    back.disabled = true;
    // A crashed frame must never trap the household on this screen.
    leaving = setTimeout(() => {
      editorSaving(false, false);
      say("Couldn't confirm the save. Check your changes before leaving.");
    }, 12000);
    return;
  }
  if (home && place === "today") { place = "meadow"; $("today").hidden = true; }
  hideApplet(keep);
  if (hubApplet) return parent.postMessage("hub:closed", location.origin);
  pending = { id: null, until: performance.now() + 4000 };
  try { await call("wall.focus", { applet: null }); } catch (e) { pending = null; say(e.message); }
}

let moving = null; // the applet panel's animation, while it grows or shrinks

function showApplet(id, view) {
  const applet = registry.applets[id];
  moving?.cancel();
  hideUndo();
  appletId = id;
  host.open(id, { view, from: cameFrom });
  $("applet-name").textContent = applet.name;
  const section = $("applet"), panel = section.querySelector(".panel");
  section.hidden = false;
  stage.classList.remove("covered");
  showPlace();
  moving = grow(panel, origin?.rect ?? null, false);
  const mine = moving;
  mine.finished.then(() => { if (moving === mine) { moving = null; stage.classList.add("covered"); } }, () => {});
}

function hideApplet(keep) {
  if (!appletId) return;
  const section = $("applet"), panel = section.querySelector(".panel");
  moving?.cancel();
  closeConnect(); // it may have been opened from this applet
  appletId = null;
  host.close({ keep });
  stage.classList.remove("covered");
  showPlace();
  // Back into the card or button it came from, if that is still where we are going.
  const back = origin && origin.place === place && origin.el.isConnected ? onStage(origin.el) : null;
  moving = grow(panel, back, true);
  const mine = moving;
  mine.finished.then(() => { if (moving === mine) { moving = null; section.hidden = true; mine.cancel(); } }, () => {});
  if (place === "today") { drawToday(); touched(); }
}

/** The panel grows from where it was touched (or rises, if nothing was), and goes back the same way. */
function grow(panel, from, reverse) {
  const o = { duration: MOVE_MS, easing: EASE, direction: reverse ? "reverse" : "normal", fill: reverse ? "forwards" : "none" };
  if (calm.matches) return panel.animate([{ opacity: 0 }, { opacity: 1 }], { ...o, duration: 120 }); // less motion: a short fade
  if (!from) return panel.animate([{ transform: "translateY(140px)", opacity: 0 }, { transform: "none", opacity: 1 }], o);
  const x = panel.offsetLeft, y = panel.offsetTop, w = panel.offsetWidth, h = panel.offsetHeight;
  return panel.animate([
    { transformOrigin: "0 0", transform: `translate(${from.x - x}px, ${from.y - y}px) scale(${from.w / w}, ${from.h / h})`, opacity: 0.3 },
    { transformOrigin: "0 0", transform: "none", opacity: 1 },
  ], o);
}

/** The brain says which applet is open: follow it, unless this screen has just asked for something else. */
function renderApplet() {
  if (hubApplet) return;
  const want = state.focus;
  if (pending) {
    if (want === pending.id || performance.now() > pending.until) pending = null;
    else return;
  }
  if (want === appletId) return;
  if (want && registry.applets[want]) {
    // Another screen (or a check) opened it: it rises over the painting.
    if (place === "today") { place = "meadow"; $("today").hidden = true; }
    cameFrom = "meadow";
    origin = null;
    showApplet(want, "");
  } else {
    hideApplet(true);
  }
}

// The one way back: one step, to where you came from. It never asks anything.
$("home").addEventListener("click", () => {
  touched();
  if (look.isOpen) return look.close();
  if (appletId) {
    if (!$("connect").hidden) return closeConnect(); // opened from the applet: back to the applet
    if (host.back()) return; // a sheet was open: it closes, the applet stays
    void closeApplet({ home: cameFrom !== "today" });
  } else if (!$("connect").hidden) closeConnect();
  else closeToday();
});
// Straight home from anywhere: the strip of painting above whatever is open.
$("strip").addEventListener("click", () => { if (!look.isOpen) void closeApplet({ home: true }); });
$("today-shade").addEventListener("click", (e) => { if (!look.isOpen && e.clientY - stage.getBoundingClientRect().top < 300 * (stage.getBoundingClientRect().height / 1920)) closeToday(); });

// The painting's own messages (applets' messages are the host's business).
addEventListener("message", (e) => {
  if (hubApplet && e.source === parent && e.origin === location.origin && e.data === "hub:back") {
    const cancel = document.querySelector("dialog.pinpad[open] .pinpad-cancel");
    if (cancel) cancel.click();
    else if (appletId) $("home").click();
    else parent.postMessage("hub:closed", location.origin);
  }
  if (e.source === sceneFrame.contentWindow && e.origin === location.origin) fromScene(e.data);
});

// ---- 4. system: alerts, status ---------------------------------------------------------------------------------
let shownAlerts = "";
let alertStarted = 0;

function renderAlerts() {
  const ids = state.alerts.map((a) => a.id).join(",");
  if (ids === shownAlerts) return;
  if (!shownAlerts && ids) alertStarted = performance.now();
  shownAlerts = ids;
  const box = $("alerts");
  box.replaceChildren(...state.alerts.map((a) => {
    const div = document.createElement("div");
    div.className = "alert";
    div.dataset.alert = a.id;
    const words = document.createElement("div");
    words.className = "words";
    const t = document.createElement("div");
    t.className = "t";
    t.textContent = a.title;
    const d = document.createElement("div");
    d.className = "d";
    d.append("Ready ", fill("{{since|ago}}", a, clockNow()));
    words.append(t, d);
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = "Got it";
    b.addEventListener("click", async () => {
      b.disabled = true;
      try { await call("timers.ack", { id: a.id }); } catch (e) { say(e.message); b.disabled = false; }
    });
    div.append(words, b);
    return div;
  }));
  // An open applet moves down to make room, so the alert never hides its header or the way home.
  stage.style.setProperty("--alert-room", ids ? `${box.offsetTop + box.offsetHeight + 24}px` : "0px");
  if (ids) chime();
}

// A soft two-note chime, made in the browser (no sound file). Often at first, then now and then.
let audio = null, lastChime = 0;
function chime() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    ring(audio);
    lastChime = performance.now();
  } catch { /* no sound device */ }
}
addEventListener("pointerdown", () => { if (audio?.state === "suspended") void audio.resume(); }, { capture: true });

const notes = new Map();
function note(kind, text) {
  if (text) notes.set(kind, text); else notes.delete(kind);
  const s = $("status");
  s.textContent = [...notes.values()].join(" · ");
  s.hidden = !notes.size;
  stage.classList.toggle("has-status", notes.size > 0); // the pinned note moves down, out of its way
}
let sayTimer = 0;
function say(text) {
  note("say", text);
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => note("say", null), 6000);
}

// ---- once a second: the clock, countdowns, chimes, idle applets --------------------------------------------------
function tick() {
  if (!state) return;
  const now = clockNow();
  if (morningPhase && (now >= morningUntil || !state.morning || now >= state.morning.until)) renderSlide();
  const d = new Date(now);
  const timeZone = previewMorning && state.test ? state.tz : undefined;
  $("clock-time").textContent = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone }).replace(/\s?[AP]M$/, "");
  $("clock-date").textContent = d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone });
  tickLive($("cards"), now);
  tickLive($("alerts"), now);
  tickLive($("pin"), now);
  if (state.alerts.length) {
    const since = performance.now() - alertStarted;
    if (performance.now() - lastChime > (since < 120_000 ? 6000 : 30_000)) chime();
  }
  if ($("today").hidden === false && !appletId) tickLive($("today-board"), now);
  // By itself: an applet goes back to the painting after ten minutes untouched, Today after two. No countdown.
  const idle = performance.now() - lastTouch;
  if(library.visible()){
    if(idle<=APPLET_IDLE_MS)return;
    library.close();
  }
  if (look.isOpen) { if (idle > APPLET_IDLE_MS) { look.close(); touched(); } return; } // "Colors and type": ten minutes, like an applet
  if (appletId && idle > APPLET_IDLE_MS) { touched(); void closeApplet({ home: true }); }
  else if (!appletId && place === "today" && idle > TODAY_IDLE_MS) closeToday();
}
setInterval(tick, 1000);
addEventListener("pointerdown", touched, { capture: true });

// Optional, local-only field check. No household content or identifiers.
function health() {
  const fps = sceneReady ? Number(sceneFrame.contentWindow?.__meadow?.fps) : 0;
  return {
    minutes: Math.max(0, Math.floor((Date.now() - checkStart) / 60_000)),
    reloads: remember ? reloads : null,
    picture: sceneKey === "photo" ? "photo" : sceneReady ? sceneKey : "loading",
    fps: fps > 0 ? Math.round(fps) : 0,
    connected: Boolean(state) && !away, recoveries,
  };
}
if (checking) {
  setInterval(() => {
    const h = health();
    const picture = h.picture.replace(/^meadow:/, "");
    const count = (n, name) => n + " " + name + (n === 1 ? "" : "s");
    const counts = [h.minutes + " min", count(h.recoveries, "reconnect"), h.reloads === null ? "page only" : count(h.reloads, "reload")];
    note("check", h.connected ? [picture, h.fps && h.fps + " fps", ...counts].filter(Boolean).join(" · ") : null);
  }, 2000);
}

// For automatic checks and speed measurements.
window.__shell = {
  health,
  state: () => state,
  call,
  openToday,
  openSheet: openToday, // its old name: the choices sheet became Today
  place: () => (appletId ? (host.sheet ? "sheet" : "applet") : place),
  /** "Colors and type": open it as Today's button does; whether it's open. */
  openLook,
  looking: () => look.isOpen,
  host: () => host.peek(),
  /** Pretend nobody has touched the wall for this long, and let the idle rules act. */
  idle: (ms) => { lastTouch = performance.now() - ms; tick(); },
  budget: () => (state ? budget() : null),
  scene: () => sceneFrame.contentWindow?.__meadow ?? null,
  agoText,
};

await loadRegistry();
connect();
