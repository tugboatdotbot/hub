// The phone's home page: Today, then the applets that have a phone view, then Settings. An applet opens under the
// page's own slim bar, in the same sealed frame as on the wall (applet-host.js). Each place has an address
// (/ and /a/<applet>), so the phone's own back button and a reload do what a person expects.
// It listens to the brain's phone stream (/api/phone/events) and is current within a second or two.

import { createHost } from "/shell/applet-host.js";
import { renderToday, listed } from "/shell/today.js";
import { askPin } from "/shell/pinpad.js";
import { createLook } from "/shell/look.js";

const $ = (id) => document.getElementById(id);
const el = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; n.append(...kids.filter((k) => k != null)); return n; };
import { follow, clearScan } from "./connection.js";
clearScan();
import { libraryPanel } from "./library-view.js";
const library=libraryPanel({state:()=>state,call,disconnected:()=>lost});
$("library-open").onclick=()=>library.open();
const FILES = window.MEADOW_FILES && !window.MEADOW_FILES.startsWith("__") ? window.MEADOW_FILES : "";

let state = null, stateAt = 0, cards = null, boot = null, lost = false;
let newer = false; // the brain restarted since this page loaded: its files may be newer (see restarted())
const clockNow = () => (state ? state.now + (performance.now() - stateAt) : Date.now());

// ---- asking the brain ------------------------------------------------------------------------------------------
async function call(method, params = {}, caller = "shell") {
  let res;
  try {
    res = await fetch("/api/call", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ method, params, caller }) });
  } catch {
    setLost(true);
    throw Object.assign(new Error("Can't reach Meadow. Are you on the home Wi-Fi?"), { code: "lost" });
  }
  const out = await res.json().catch(() => ({ ok: false, error: `Meadow answered ${res.status}.` }));
  if (res.status === 401) { location.reload(); throw new Error("This phone isn't paired any more."); } // the code page
  if (!out.ok) throw Object.assign(new Error(out.error), { code: out.code, status: res.status });
  return out.result;
}
/** A grown-up thing from this page: the number pad first if the brain asks for it (a shared phone, with a PIN set). */
async function grownUp(method, params) {
  try { return await call(method, params); } catch (e) {
    if (e.code === "pin" && await askPin(call)) return call(method, params);
    throw e;
  }
}

// ---- the stream ------------------------------------------------------------------------------------------------
async function retry() {
  const res = await fetch("/api/phone/state", { signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (res?.status === 401) return location.reload(); // not paired any more: the code page says what to do
  if (res?.ok) onState(await res.json());
  if (!res?.ok || lost) reconnect();
}
function setLost(now) {
  if (lost === now) return;
  lost = now;
  library.draw();
  $("lost").hidden = !now;
  document.body.classList.toggle("lost", now);
}

/**
 * The brain restarted (an update, a power cut). Nothing a person is doing is lost: the open applet stays as it is,
 * with its sheet and whatever is half typed in it. The page loads again, for the brain's newer files, only at a
 * moment when nothing is open: now if this is Home, otherwise when the person comes back to Home.
 */
const quiet = () => ready && !appletId && $("ask").hidden;
function freshen() {
  if (newer && quiet()) location.reload();
}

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

function onState(s) {
  const again = boot && s.boot !== boot;
  if (again) { newer = true; if (quiet()) return location.reload(); }
  boot = s.boot;
  state = s;
  stateAt = performance.now();
  if (previewTheme !== undefined && !look.isOpen && shownTheme() === JSON.stringify(s.settings?.theme ?? null)) previewTheme = undefined; // saved: the household's now
  followTheme();
  setLost(false);
  draw();
  host.relay();
  if (!ready) { ready = true; route(); askNext(); }
  if (again) { host.forget(); void loadCards(); } // pages kept warm, and the cards' files, may be older than the brain's now
}

// ---- Home ------------------------------------------------------------------------------------------------------
let ready = false;
const me = () => state?.settings.people.find((p) => p.id === state.me.person) ?? null;

function draw() {
  if (!state) return;
  const who = me();
  $("me").textContent = who ? `${who.name}'s phone` : state.me.asked ? "A shared phone" : "";
  if (cards) {
    renderToday($("today-board"), {
      today: state.today, cards, applets: state.applets, people: state.settings.people, now: clockNow(), me: state.me.person, weather: true,
      onOpen: (id, { view }) => openApplet(id, { view }),
    });
  }
  library.draw();
  $("library-open").hidden=!state.library?.cards.length;
  const list = Object.values(state.applets);
  const key = JSON.stringify(list.map((a) => [a.id, a.launcher?.label ?? a.name, a.launcher?.hint]));
  if ($("applets").dataset.key !== key) { // only when the list itself changes: nothing moves under a thumb
    $("applets").dataset.key = key;
    $("applets").replaceChildren(...list.map((a) => {
      const b = el("button", "row-link", el("span", "row-name", a.launcher?.label ?? a.name), a.launcher?.hint ? el("span", "row-hint", a.launcher.hint) : null, el("span", "go", "›"));
      b.type = "button";
      b.dataset.applet = a.id;
      b.addEventListener("click", () => openApplet(a.id));
      return b;
    }));
  }
  const town = state.settings.town;
  $("foot").textContent = `${town.sample ? "No town yet" : town.name} · Connected to the wall`;
  if (appletId) $("applet-name").textContent = state.applets[appletId]?.name ?? "";
}
$("retry").addEventListener("click", () => void retry());

// ---- an applet -------------------------------------------------------------------------------------------------
let appletId = null;
let depth = 0; // how many steps this page has added to the phone's history (so back never leaves Meadow by itself)
let undoTimer = 0;
let sheetStep = 0; // a moment's wait before a closed sheet's step of history is given back
let unwinding = false; // this page asked the history to go back over a closed sheet's step

const pushSheet = () => { history.pushState({ applet: appletId, sheet: true }, "", location.pathname + location.search + "#sheet"); depth++; };

const host = createHost({
  box: $("applet-frames"),
  layout: "phone",
  files: FILES,
  call,
  applets: () => state?.applets ?? {},
  state: () => state,
  address: () => location.host,
  askPin: () => askPin(call),
  onClose: () => goHome(),
  onUndo: (label, tapped) => { showUndo(label, tapped); return true; },
  // A sheet is a step: the phone's own back button closes it and stays in the applet. A page may close one sheet
  // and open the next in the same turn, so a closed sheet's step is given back a moment later, and only if no
  // sheet is open by then (the next sheet keeps the step).
  onSheet: (open) => {
    clearTimeout(sheetStep);
    if (open) { if (!history.state?.sheet && !unwinding) pushSheet(); }
    else sheetStep = setTimeout(() => { if (!host.sheet && history.state?.sheet) { unwinding = true; history.back(); } }, 80);
  },
  // While "Colors and type" is open, the frames show the theme being chosen on this phone, not the household's.
  theme: () => shownTheme(),
});

// -- "Colors and type": the household's look, chosen with Meadow's own screens behind it (src/shell/look.js). Only this
// phone shows the choice until "Use this"; a phone has no night colors, so there is no Day and Night. --
const look = createLook({
  parent: document.body,
  layout: "phone",
  screens: () => [{ id: "home", label: "Home" }, ...Object.values(state?.applets ?? {})
    .filter((a) => a.launcher && (a.records?.length || a.cards?.length)).sort((a, b) => a.launcher.order - b.launcher.order)
    .slice(0, 4).map((a) => ({ id: a.id, label: a.name }))],
  current: () => appletId ?? "home",
  // Moving between screens here replaces the address rather than adding steps: back still leaves the way it came.
  go: (id) => {
    if (id === "home") { history.replaceState(null, "", "/"); show(null); }
    else { history.replaceState({ applet: id }, "", `/a/${id}`); show(id); }
    scrollTo(0, 0);
  },
  night: null,
  preview: (theme) => { previewTheme = theme; followTheme(); host.relay(); },
  save: (theme) => grownUp("settings.set", { theme }),
});
$("look-link").addEventListener("click", () => { if (state) look.open(state.settings.theme); });

function showUndo(label, tapped) {
  $("undo-text").textContent = label;
  $("undo-btn").onclick = () => { hideUndo(); tapped(); };
  $("undo").hidden = false;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(hideUndo, 8000);
}
function hideUndo() { clearTimeout(undoTimer); $("undo").hidden = true; }

function show(id, view) {
  const applet = id ? state?.applets[id] : null;
  if (id && !applet) { history.replaceState(null, "", "/"); id = null; }
  if (appletId && appletId !== id) { host.close({ keep: true }); hideUndo(); }
  appletId = id;
  $("applet").hidden = !id;
  $("phone-home").hidden = Boolean(id);
  if (id) {
    $("applet-name").textContent = applet.name;
    host.open(id, { view: view ?? "", from: "today" });
  }
  document.title = id ? `${applet.name} · Meadow` : "Meadow";
  if (!id) freshen();
}

function openApplet(id, { view = "" } = {}) {
  if (!state?.applets[id]) return;
  history.pushState({ applet: id }, "", `/a/${id}${view ? `?view=${encodeURIComponent(view)}` : ""}`);
  depth++;
  show(id, view);
  scrollTo(0, 0);
}
function goHome() {
  clearTimeout(sheetStep);
  if (depth > 0) { const steps = history.state?.sheet ? 2 : 1; depth -= steps; history.go(-steps); }
  else { history.replaceState(null, "", "/"); show(null); } // opened straight at an applet's address: Home is still one tap away
}
$("home").addEventListener("click", () => {
  if (host.back()) return; // a sheet was open: it closes (and takes its step of history with it)
  goHome();
});

/** Show what the address says. Called when the page loads and when the phone's back or forward button is used. */
function route() {
  if (!state) return;
  if (/^#\d{6}$/.test(location.hash)) history.replaceState(null, "", location.pathname); // scanned again by a paired phone
  const m = /^\/a\/([\w-]+)$/.exec(location.pathname);
  if (location.hash === "#sheet" && !host.sheet) history.replaceState(m ? { applet: m[1] } : null, "", location.pathname + location.search); // a sheet doesn't survive a reload
  if (host.sheet && location.hash !== "#sheet") host.back();
  show(m ? m[1] : null, new URLSearchParams(location.search).get("view") ?? "");
}
addEventListener("popstate", () => {
  depth = Math.max(0, depth - 1);
  // The step of a sheet that had closed, taken back by this page: if another sheet opened meanwhile, it gets a step.
  if (unwinding) { unwinding = false; if (host.sheet) pushSheet(); return; }
  route();
});

// ---- asked once: whose phone this is, then the few steps of a new household --------------------------------------
// Each step can be skipped; what was skipped stays skipped on this phone (Settings has all of it).
const skipped = () => { try { return JSON.parse(localStorage.getItem("meadow.setup") ?? "[]"); } catch { return []; } };
const skip = (step) => { try { localStorage.setItem("meadow.setup", JSON.stringify([...new Set([...skipped(), step])])); } catch { /* private browsing: it asks again next time */ } };

function ask(step, heading, words, ...kids) {
  const error = el("p", "error");
  error.setAttribute("role", "alert");
  const box = el("div", "ask", step ? el("p", "step", step) : null, el("h1", "", heading), words ? el("p", "", words) : null, ...kids, error);
  $("ask").replaceChildren(box);
  $("ask").hidden = false;
  return { box, fail: (e) => { error.textContent = e.message; } };
}
const button = (text, cls, on) => { const b = el("button", cls, text); b.type = "button"; b.addEventListener("click", on); return b; };
const done = () => { $("ask").hidden = true; $("ask").replaceChildren(); askNext(); };

function askNext() {
  if (!state || !$("ask").hidden) return;
  const s = state.settings, gone = skipped();
  if (!state.me.asked) return askWhose();
  const fresh = s.town.sample; // a household that hasn't said where it is: this is its first phone
  if (fresh && !gone.includes("town")) return askTown();
  if (fresh || gone.includes("town-now")) {
    if (s.people.length < 2 && !gone.includes("people")) return askPeople();
    if (state.applets.calendar && !gone.includes("calendar")) return askCalendar();
  }
}

function askWhose() {
  const people = state.settings.people;
  const say = async (person) => { try { await call("phone.whose", { person }); await retry(); done(); } catch (e) { a.fail(e); } };
  const choices = el("div", "choices", ...people.map((p) => {
    const dot = el("span", "dot");
    dot.dataset.personColor = String(p.color);
    const b = button("", "", () => say(p.id));
    b.append(dot, p.name);
    b.setAttribute("aria-label", p.name);
    return b;
  }));
  let name = null;
  if (!people.length) { // the first phone of a new household: a name typed for the first person
    name = el("input");
    Object.assign(name, { type: "text", maxLength: 24, placeholder: "Your first name", autocapitalize: "words", enterKeyHint: "done" });
    name.setAttribute("aria-label", "Your first name");
    const mine = button("This is my phone", "primary", async () => {
      const typed = name.value.trim();
      if (!typed) return name.focus();
      try {
        await grownUp("settings.set", { people: [{ name: typed }] });
        await retry();
        const p = state.settings.people.find((x) => x.name === typed);
        await say(p?.id ?? null);
      } catch (e) { a.fail(e); }
    });
    choices.append(name, mine);
  }
  choices.append(button("It's shared", "", () => say(null)));
  const a = ask("", "Whose phone is this?", people.length ? "Their things come first, and what this phone adds is marked theirs." : "Meadow puts your things first on this phone.", choices);
}

function askTown() {
  const find = el("input");
  Object.assign(find, { type: "search", placeholder: "Springfield, IL or 62701", autocomplete: "off", enterKeyHint: "search" });
  find.setAttribute("aria-label", "Town or ZIP code");
  const found = el("div", "found");
  let seq = 0;
  find.addEventListener("input", async () => {
    const q = find.value.trim(), mine = ++seq;
    if (q.length < 2) return found.replaceChildren();
    const out = await fetch(`/api/places?q=${encodeURIComponent(q)}`).then((r) => r.json()).catch(() => ({ places: [] }));
    if (mine !== seq) return;
    found.replaceChildren(...(out.places ?? []).slice(0, 6).map((p) => button(p.label, "", async () => {
      try { await grownUp("settings.set", { town: { name: p.name, lat: p.lat, lon: p.lon } }); skip("town-now"); await retry(); done(); } catch (e) { a.fail(e); }
    })));
  });
  const a = ask("Step 1 of 3", "Where are you?", "A town or ZIP code, for the weather and the daylight. US towns for now.", find, found,
    button("Later", "skip", () => { skip("town"); skip("town-now"); done(); }));
}

function askPeople() {
  const names = el("input");
  Object.assign(names, { type: "text", placeholder: "Sam, Mia, Dad", autocapitalize: "words", enterKeyHint: "done" });
  names.setAttribute("aria-label", "Names, separated by commas");
  const have = state.settings.people;
  const a = ask("Step 2 of 3", "Who lives here?", have.length ? `${have.map((p) => p.name).join(", ")} so far. Add the others; each gets a color you can change in Settings.` : "First names, separated by commas. Each gets a color you can change in Settings.", names,
    button("Add them", "primary", async () => {
      const typed = names.value.split(",").map((x) => x.trim()).filter(Boolean);
      if (!typed.length) return names.focus();
      const fresh = typed.filter((n) => !have.some((p) => p.name.toLowerCase() === n.toLowerCase())).map((name) => ({ name }));
      try { await grownUp("settings.set", { people: [...have, ...fresh] }); skip("people"); await retry(); done(); } catch (e) { a.fail(e); }
    }),
    button("Later", "skip", () => { skip("people"); done(); }));
}

function askCalendar() {
  const go = el("a", "button primary", "Add a calendar");
  go.href = "/settings#calendars";
  go.addEventListener("click", () => skip("calendar"));
  Object.assign(go.style, { display: "flex", alignItems: "center", justifyContent: "center", textDecoration: "none" });
  ask("Step 3 of 3", "Add a calendar?", "Meadow shows the family's day from a calendar's private link. It only reads; it never writes to your calendar.", go,
    button("Later", "skip", () => { skip("calendar"); done(); }));
}

// ---- start -----------------------------------------------------------------------------------------------------
function loadCards() {
  return fetch("/api/registry").then((r) => (r.ok ? r.json() : null)).then((r) => { cards = r?.cards ?? cards ?? {}; draw(); }).catch(() => { cards ??= {}; draw(); });
}
void loadCards();
const reconnect = follow("/api/phone/events", onState, setLost, "/api/phone/state");
setInterval(() => { if (state && !appletId) draw(); }, 30_000); // times on the cards move on

// For checks.
window.__phone = {
  get ready() { return ready && cards !== null; },
  state: () => state,
  call,
  place: () => (!$("ask").hidden ? "ask" : appletId ? (host.sheet ? "sheet" : "applet") : "home"),
  host: () => host.peek(),
  today: () => listed($("today-board")),
};
