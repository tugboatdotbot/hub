// For applet pages. An applet runs sealed off: it can't fetch anything or read Meadow's data directly.
// It asks the screen (the wall's page or a phone's), which passes each request to the brain; the brain checks
// what the applet's file allows, and the screen passes back only the reads the file declares.
//
//   <script src="/shell/applet-client.js"></script>, then in the page's own script:
//
//   await Meadow.ready                 the first state has arrived; everything below can be used
//   Meadow.records("item")             .list() · .add(data, id?) · .change(id, data, ifRev?) · .remove(ids) · .restore(ids) · .onChange(fn)
//   Meadow.records("chores.done")      another applet's records, where applet.json reads them: .list() · .onChange(fn) only
//   Meadow.people() · Meadow.person(id)   the household's people, if applet.json reads "people"
//   Meadow.today()                     the wall's day, "2026-12-11" (from the wall's clock, never the phone's)
//   Meadow.at("16:00", day?)           that time on that day (today if left out), as a moment; "24:00" is the coming midnight
//   Meadow.repeat                      dueOn(rule, day) · next(rule, afterDay) · text(rule) · check(rule)
//   Meadow.days                        addDays(day, n) · weekdayOf(day) · dayOf(moment) · isDay(x) · dayText(day)
//   Meadow.whatMatters(async () => ({ goodUntil, entries }))   what should show on the painting, and when
//   Meadow.layout                      "wall" or "phone"
//   Meadow.night                       true when the wall says it's night: the page carries data-night, and the kit's
//                                      tokens turn to the night colors by themselves (an applet need do nothing)
//   Meadow.opened                      { view } when a card or a link opened the applet at a view
//   Meadow.unseen                      true when loaded only to refresh what matters: no sound, no timers, no changes
//   Meadow.me                          whose phone this is (a person's id), or null: the wall, or a shared phone
//   Meadow.pin                         true if the household has set a grown-ups' PIN
//   await Meadow.saving(promise)       keep an embedded editor open until this action finishes. Rejects on a failed save.
//   Meadow.undo(label, again)          shows the screen's Undo bar for a few seconds; `again` runs if it's tapped
//   Meadow.onState((s) => ...)         s.now, s.slices.{timers,cooking,notes,members,people,…} (as declared)
//   await Meadow.call("timers.start", { requestId, label, seconds })
//   Meadow.now()                       the wall's clock, in milliseconds
//   Meadow.close()                     back to the meadow
//   Meadow.canConnect                  true on the wall when it can show its "Connect a phone" screen; never on a phone
//   Meadow.connectPhone()              ask the wall to show that screen (the code to scan). It takes nothing and opens nothing else
//   Meadow.requestId()                 a fresh id, so a double tap can't do a thing twice
//
// How the screen talks to this file (for whoever writes a host): see the notes at the bottom of this file.

(() => {
  const waiting = new Map();
  const listeners = [];
  let seq = 0, last = null, lastActive = 0;

  // Which applet this is, from its own address: /ext/applets/<id>/index.html
  const appletId = (location.pathname.match(/\/applets\/([\w-]+)\//) ?? [])[1] ?? "";
  // The screen may say how the applet was opened in the address (?layout=phone&view=today&unseen=1), so the page
  // knows before its first state arrives. The same three may come with any state message.
  const query = new URLSearchParams(location.search);
  let layout = query.get("layout") === "phone" ? "phone" : "wall";
  let opened = query.get("view") ? { view: query.get("view") } : {};
  let unseen = query.get("unseen") === "1";
  let night = false;
  setNight(query.get("night") === "1", false); // before the first picture, so a page opened after dark never shows white

  /**
   * The night colors (src/kit/tokens.css, [data-night]) on or off. The brain decides when (its sun.night); a change
   * while the page is showing fades over --night-fade, never a flash. No fade for someone who asks for less motion.
   */
  function setNight(on, fade = true) {
    on = Boolean(on);
    if (on === night) return;
    night = on;
    // Reads `night` when it runs, so a fade cut short by a newer one can't leave the old look behind.
    const flip = () => document.documentElement.toggleAttribute("data-night", night);
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (fade && !calm && document.startViewTransition && document.visibilityState === "visible") {
      try {
        const t = document.startViewTransition(flip);
        // A fade another one cuts short rejects these ("Transition was skipped"): expected, not an error.
        for (const p of [t?.ready, t?.finished, t?.updateCallbackDone]) p?.catch?.(() => {});
        return;
      } catch { /* another change is fading: switch at once */ }
    }
    flip();
  }

  /**
   * The household's colors and type (src/shared/theme.js). The frame opened with them (kit.css reads /kit/theme.css);
   * the screen says which to show (the household's, or one being chosen), and that stylesheet is read on top: it
   * sets every token whole.
   */
  let themeKey = null;
  function followTheme(key) {
    // ⚠️ Even the first: a frame can't know whether kit.css read the theme it is told to show (the household's), or
    // the screen is showing one someone is still choosing ("Colors and type"). The second read costs one small file.
    if (key === themeKey) return;
    themeKey = key;
    // The theme by name (its JSON, base64url), so a theme someone is still choosing can be shown here too.
    const name = btoa(unescape(encodeURIComponent(key))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const link = Object.assign(document.createElement("link"), { rel: "stylesheet", href: new URL("/kit/theme-" + name + ".css", here).href });
    link.dataset.theme = "";
    link.addEventListener("load", () => { for (const old of document.querySelectorAll("link[data-theme]")) if (old !== link) old.remove(); });
    document.head.append(link);
  }

  let shared = null; // { repeat, days }: src/shared, loaded once
  let ready = false;
  let resolveReady;
  const readyPromise = new Promise((ok) => { resolveReady = ok; });
  const here = new URL(document.currentScript?.src ?? location.href);
  Promise.all([import(new URL("/shared/repeat.js", here).href), import(new URL("/shared/days.js", here).href)])
    .then(([repeat, days]) => { shared = { repeat, days }; settle(); })
    .catch((e) => console.error("Meadow couldn't load its shared files:", e));

  function settle() {
    if (ready || !shared || !last) return;
    ready = true;
    resolveReady(window.Meadow);
    if (mattersFn) void handIn();
  }

  // ---- messages from the screen ----------------------------------------------------------------------------------
  addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const m = e.data;
    if (m?.type === "meadow:state") {
      const before = last;
      last = m;
      last.receivedAt = performance.now();
      if (m.layout === "wall" || m.layout === "phone") layout = m.layout;
      if (m.opened && typeof m.opened === "object") opened = m.opened;
      if (typeof m.unseen === "boolean") unseen = m.unseen;
      if (typeof m.night === "boolean") setNight(m.night, Boolean(before));
      if (typeof m.theme === "string") followTheme(m.theme);
      settle();
      for (const fn of listeners) fn(m);
      noticeChanges(before);
    } else if (m?.type === "meadow:reply" && waiting.has(m.id)) {
      const { ok, fail, timer } = waiting.get(m.id);
      waiting.delete(m.id);
      clearTimeout(timer);
      if (m.ok) ok(m.result);
      else fail(Object.assign(new Error(m.error), { code: m.code }));
    } else if (m?.type === "meadow:hold" && waiting.has(m.id)) {
      // The screen is asking a person something first (the grown-ups' PIN): the ten seconds don't run meanwhile.
      const w = waiting.get(m.id);
      clearTimeout(w.timer);
      w.timer = m.on === false ? giveUpLater(m.id) : 0;
    } else if (m?.type === "meadow:undo-shown") {
      undos.get(m.id)?.shown();
    } else if (m?.type === "meadow:undo-tapped") {
      undos.get(m.id)?.tapped();
    }
  });

  // Tell the screen someone is using the applet, so it doesn't time out.
  addEventListener("pointerdown", () => {
    if (performance.now() - lastActive < 5000) return;
    lastActive = performance.now();
    parent.postMessage({ type: "meadow:active" }, "*");
  }, { capture: true });

  function requestId() {
    const b = crypto.getRandomValues(new Uint8Array(12));
    return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  }

  /** A request is given up after ten seconds without an answer (not counting the time a person is being asked). */
  function giveUpLater(id) {
    return setTimeout(() => { const w = waiting.get(id); if (waiting.delete(id)) w.fail(new Error("Meadow didn't answer. Try again.")); }, 10_000);
  }

  // A Hub editor is removed when the person goes back. Keep it mounted
  // until the whole gesture (sometimes several writes) has an answer.
  let savingCount = 0, saveFailed = false;
  async function saving(promise) {
    if (!last?.editor) return promise;
    if (savingCount++ === 0) {
      saveFailed = false;
      parent.postMessage({ type: "meadow:saving", busy: true }, "*");
    }
    try { return await promise; }
    catch (error) { saveFailed = true; throw error; }
    finally {
      if (--savingCount === 0) parent.postMessage({ type: "meadow:saving", busy: false, ok: !saveFailed }, "*");
    }
  }

  function call(method, params = {}) {
    const id = ++seq;
    return new Promise((ok, fail) => {
      waiting.set(id, { ok, fail, timer: giveUpLater(id) });
      parent.postMessage({ type: "meadow:call", id, method, params }, "*");
    });
  }

  const now = () => (last ? last.now + (performance.now() - last.receivedAt) : Date.now());
  const meadow = () => last?.slices?.meadow ?? {};
  const need = () => { if (!shared) throw new Error("Wait for Meadow first: await Meadow.ready"); return shared; };
  const localDay = (t) => { const d = new Date(t), p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  const today = () => meadow().day ?? localDay(now());

  // ---- records ----------------------------------------------------------------------------------------------------
  // The counter of each kind this page may see: its own kinds ("item") and kinds it reads from others ("chores.done").
  function counters(state) {
    const out = {};
    const slices = state?.slices ?? {};
    for (const [kind, rev] of Object.entries(slices[`@${appletId}`]?.revs ?? {})) out[kind] = rev;
    for (const [name, v] of Object.entries(slices)) if (name.includes(".") && v && typeof v.rev === "number") out[name] = v.rev;
    return out;
  }
  const changeFns = {}; // kind -> [fn]

  function noticeChanges(before) {
    if (!before) return;
    const was = counters(before), is = counters(last);
    let moved = false;
    for (const kind of Object.keys(is)) {
      if (is[kind] === was[kind]) continue;
      moved = true;
      for (const fn of changeFns[kind] ?? []) { try { fn(); } catch (e) { console.error(e); } }
    }
    const people = JSON.stringify(before.slices?.people) !== JSON.stringify(last.slices?.people);
    const day = before.slices?.meadow?.day !== last.slices?.meadow?.day;
    // What should show on the painting is worked out again after any change it could depend on, and when it runs out.
    if (mattersFn && ready && (moved || people || day || (goodUntil && last.now >= goodUntil))) void handIn();
  }

  function records(kind) {
    const api = {
      /** The live records, oldest first: [{ id, rev, at, changed, data }]. */
      async list() {
        const out = kind.includes(".") ? await call("records.read", { from: kind }) : await call("records.list", { kind });
        return out.records;
      },
      /** Runs when the kind has changed, from this page or any other screen or phone. List again and draw. */
      onChange(fn) { (changeFns[kind] ??= []).push(fn); },
    };
    if (kind.includes(".")) return api; // another applet's records: nothing that changes anything
    return Object.assign(api, {
      /** Add a record. The id is made here, so a double tap or a retry adds one. Give your own id to make "the same thing" one record (a chore's tick for a day). */
      add: (data, id = requestId()) => call("records.add", { kind, id, data }),
      /** Change fields: `data` is merged over what's saved; null clears an optional field. With `ifRev`, refused if someone changed it since (error.code is "changed"). */
      change: (id, data, ifRev) => call("records.change", { kind, id, data, ...(ifRev === undefined ? {} : { ifRev }) }),
      /** Remove records (kept 30 days). Gives { removed, undo }. */
      remove: (ids) => call("records.remove", { kind, ids: [].concat(ids) }),
      /** Bring removed records back. Gives { restored }. */
      restore: (ids) => call("records.restore", { kind, ids: [].concat(ids) }),
    });
  }

  // ---- what matters -----------------------------------------------------------------------------------------------
  let mattersFn = null, busy = false, again = false, goodUntil = 0;

  async function handIn() {
    if (busy) { again = true; return; }
    busy = true;
    try {
      do {
        again = false;
        // A turn that fails (the list was refused, the brain didn't answer) is said and dropped; a change that
        // arrived meanwhile still gets its own turn.
        try {
          const asOf = last.now; // what this page had seen when it began; a later change keeps the applet marked stale
          const list = await mattersFn();
          if (list && typeof list === "object") {
            await call("matters.set", { goodUntil: list.goodUntil, entries: list.entries ?? [], asOf });
            goodUntil = list.goodUntil;
          }
        } catch (e) {
          // (Out of reach of the brain for a moment is no fault of the applet's: a quiet line, not an error.)
          if (e?.code === "lost") console.warn("Meadow.whatMatters:", e.message); else console.error("Meadow.whatMatters:", e);
        }
      } while (again);
    } finally {
      busy = false;
      // Loaded only for this: tell the screen it can let the page go.
      if (unseen) parent.postMessage({ type: "meadow:done" }, "*");
    }
  }

  // ---- undo -------------------------------------------------------------------------------------------------------
  const undos = new Map();

  function undo(label, againFn) {
    const id = ++seq;
    let bar = null;
    const done = () => { undos.delete(id); bar?.remove(); };
    const tapped = () => { done(); try { Promise.resolve(againFn?.()).catch((e) => console.error(e)); } catch (e) { console.error(e); } };
    // If the screen doesn't say it is showing its own bar, draw a plain one here.
    const own = setTimeout(() => {
      bar = document.createElement("div");
      bar.setAttribute("role", "status");
      bar.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999;display:flex;gap:20px;align-items:center;padding:.7em 1em;border-radius:.6em;background:#263b30;color:#fffdf1;font:600 clamp(16px,2.4vw,28px)/1.2 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25)";
      const text = document.createElement("span");
      text.textContent = String(label);
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = "Undo";
      b.style.cssText = "font:inherit;color:inherit;background:transparent;border:1px solid currentColor;border-radius:.4em;padding:.4em .9em;min-height:0";
      b.addEventListener("click", tapped);
      bar.append(text, b);
      document.body.append(bar);
    }, 250);
    undos.set(id, { shown: () => clearTimeout(own), tapped });
    setTimeout(done, 8000);
    parent.postMessage({ type: "meadow:undo", id, label: String(label) }, "*");
  }

  window.Meadow = {
    call, saving,
    onState(fn) {
      listeners.push(fn);
      if (last) fn(last);
    },
    /** The wall's clock (it can differ from this device's, and it is moved during checks). */
    now,
    close: () => parent.postMessage({ type: "meadow:close" }, "*"),
    /** True on the wall when it can show its "Connect a phone" screen. Never on a phone: that person has one in hand. */
    get canConnect() { return layout === "wall" && last?.connect === true; },
    /** Ask the wall to show its "Connect a phone" screen. The one screen an applet can ask for; it carries nothing. */
    connectPhone: () => { parent.postMessage({ type: "meadow:connect" }, "*"); },
    requestId,
    /** Resolves when the first state has arrived and the shared files are loaded. */
    ready: readyPromise,
    records,
    people: () => last?.slices?.people ?? [],
    person: (id) => (last?.slices?.people ?? []).find((p) => p.id === id) ?? null,
    today,
    at: (hhmm, day) => need().days.momentAt(day ?? today(), hhmm, meadow().tz),
    get repeat() { return need().repeat; },
    get days() { return need().days; },
    whatMatters(fn) {
      mattersFn = fn;
      if (ready) void handIn();
    },
    get layout() { return layout; },
    get night() { return night; },
    /** Where a phone opens Meadow ("192.168.1.23:8481"), for "To type, open Meadow on a phone"; "" if not known. */
    get phoneAddress() { return typeof last?.address === "string" ? last.address : ""; },
    get opened() { return opened; },
    get unseen() { return unseen; },
    get me() { return meadow().me ?? null; },
    get pin() { return meadow().pin === true; },
    undo,
  };
  parent.postMessage({ type: "meadow:hello" }, "*");
})();

// ---- For whoever writes the screen's side (the host) ---------------------------------------------------------------
// The page sends, to its parent:
//   { type: "meadow:hello" }                       send it the state now
//   { type: "meadow:call", id, method, params }    pass to the brain as `applet:<id>`; answer with meadow:reply
//   { type: "meadow:active" }                      someone touched the applet
//   { type: "meadow:close" }                       close the applet
//   { type: "meadow:connect" }                     show the wall's "Connect a phone" screen (only the wall, only for the
//                                                  applet on screen; it carries nothing, and a phone's host ignores it)
//   { type: "meadow:undo", id, label }             show the Undo bar; answer meadow:undo-shown at once, and
//                                                  meadow:undo-tapped if it is tapped (without the first answer
//                                                  within a quarter second, the page draws a plain bar itself)
//   { type: "meadow:done" }                        (only when unseen) what matters has been handed in: remove the frame
// The host sends:
//   { type: "meadow:state", now, slices, layout?, opened?, unseen?, address?, connect?, night? }
//        connect: true when this screen would answer meadow:connect (the wall, with phones switched on)
//        night: the wall's sun.night (a phone sends false). The address may also carry ?night=1 for the first picture.
//        slices: for each name in the applet's `reads` from /api/registry (they include "meadow" and "@<id>"),
//        that part of the brain's state.slices. Send it on hello, on load and on every state change.
//   { type: "meadow:reply", id, ok, result | error, code? }      code: the brain's ("pin", "grownup", "changed", …)
//   { type: "meadow:hold", id, on }      on: true while a person is asked something before request `id` can be
//                                        answered (the number pad); on: false when that is over. The page's ten
//                                        seconds for an answer don't run in between.
//   { type: "meadow:undo-shown", id } · { type: "meadow:undo-tapped", id }
