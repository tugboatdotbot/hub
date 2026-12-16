// The applet host: the one way of showing an applet, used by the wall's page (shell.js) and the phone's page
// (phone.js). It runs an applet's page in a sealed-off frame, hands it the parts of the state its file declares,
// checks and passes on its requests, shows the grown-ups' number pad when the brain asks for it, keeps a closed
// applet for two minutes so it reopens where it was, and loads stale applets unseen so their cards stay right.
//
//   const host = createHost({
//     box,                    the element the frames go in (the open one gets id="applet-frame")
//     layout,                 "wall" | "phone"
//     editor,                 optional applet shown with its typing layout on this host
//     call(method, params, caller)   ask the brain; a refusal throws an Error whose `code` is the brain's
//     applets()               the applets this screen may show, by id (as /api/registry or the phone's state gives them)
//     state()                 { now, slices } as the brain last sent them, or null
//     files                   "" or a path the applets' files are loaded under (a paired screen: see phone-server.ts)
//     address()               where a phone opens Meadow ("192.168.1.23:8481"), or ""
//     askPin()                show the number pad; resolves true once the lock is open
//     onClose(id)             the applet asked to be closed (Meadow.close())
//     onActive()              someone touched the applet
//     onSaving(busy, ok)      the chosen editor has writes in flight, or has finished them
//     onUndo(label, tapped)   show the screen's own Undo bar; call tapped() if it is tapped. Return false to decline.
//     onSheet(open)           the applet opened or closed a sheet
//     onConnect()             the wall only: the applet on screen asked for the "Connect a phone" screen
//     canConnect()            the wall only: true if that screen can be shown now (phones are switched on)
//   });
//   host.open(id, { view, from })   show it (again); `from` is "meadow" or "today"
//   host.close({ keep })            hide it; keep: it may come back as it was for two minutes
//   host.relay()                    the state changed: tell the open page (and an unseen one)
//   host.back()                     the screen's back was pressed: true if a sheet was open and is now closing
//   host.refresh(staleIds)          load stale applets unseen, one at a time (the wall, when nothing is open)
//   host.forget()                   drop kept pages (the brain restarted)

const KEEP_MS = 2 * 60_000; // reopening within two minutes returns to the tab you were on
const UNSEEN_GIVE_UP_MS = 15_000;
const UNSEEN_EVERY_MS = 60_000;

const abilityOf = (method) => `${String(method).split(".")[0]}.write`;

export function createHost(o) {
  // This selects controls only. The same caller, permission checks and
  // record store apply regardless of which layout the applet draws.
  const layoutFor = (id) => (o.layout === "phone" || o.editor === id) ? "phone" : "wall";
  const kept = new Map(); // applet id -> { frame, timer }
  let open = null; // { id, frame, view, from, sheet }
  let unseen = null; // { id, frame, timer }
  const lastUnseen = new Map(); // applet id -> when it was last loaded unseen
  const queue = [];

  function makeFrame(applet, { view, isUnseen }) {
    const f = document.createElement("iframe");
    f.setAttribute("sandbox", "allow-scripts");
    f.title = applet.name;
    const q = new URLSearchParams({ layout: layoutFor(applet.id) });
    if (view) q.set("view", view);
    if (isUnseen) q.set("unseen", "1");
    if (isNight()) q.set("night", "1"); // the first picture is already in night colors
    f.src = `${o.files ?? ""}/ext/applets/${applet.id}/${applet.entry}?${q}`;
    f.addEventListener("load", () => send(f, applet));
    return f;
  }

  /**
   * The brain's night (its sun.night): the panels' night colors. A phone's state has no sun, so a phone keeps the
   * day's. The screen may say otherwise for a while (`o.night`): "Colors and type" shows a theme by night by day.
   */
  const isNight = () => (o.night ? o.night() : Boolean(o.state()?.sun?.night));

  /** The state message for one page: only the reads its file declares. Sealed frames have no origin, hence "*". */
  function send(frame, applet, extra = {}) {
    const s = o.state();
    if (!s || !frame.contentWindow) return;
    const slices = Object.fromEntries((applet.reads ?? []).map((r) => [r, s.slices?.[r]]));
    const isOpen = open && open.frame === frame;
    frame.contentWindow.postMessage({
      type: "meadow:state", now: s.now, slices, layout: layoutFor(applet.id),
      editor: isOpen && o.editor === applet.id,
      opened: isOpen ? { ...(open.view ? { view: open.view } : {}), from: open.from } : {},
      unseen: Boolean(unseen && unseen.frame === frame),
      address: o.address?.() ?? "",
      connect: mayConnect(applet.id),
      night: isNight(),
      // The household's colors and type, or the ones this screen is showing while someone chooses (`o.theme`):
      // a frame reads them again when this changes.
      theme: o.theme ? o.theme() : JSON.stringify(s.settings?.theme ?? null),
      ...extra,
    }, "*");
  }

  /** "Connect a phone" is the wall's screen: a phone's host never offers it, whatever it was given. */
  const mayConnect = (id) => layoutFor(id) === "wall" && typeof o.onConnect === "function" && (o.canConnect?.() ?? true);

  function drop(id) {
    const k = kept.get(id);
    if (!k) return;
    clearTimeout(k.timer);
    k.frame.remove();
    kept.delete(id);
  }

  const host = {
    get id() { return open?.id ?? null; },
    get sheet() { return Boolean(open?.sheet); },
    get from() { return open?.from ?? null; },
    get frame() { return open?.frame ?? null; },

    open(id, { view = "", from = "meadow" } = {}) {
      const applet = o.applets()[id];
      if (!applet) return null;
      if (open?.id === id && !view) { open.from = from; return open.frame; }
      if (open) host.close({ keep: false });
      stopUnseen(); // one page of an applet at a time
      let frame = null;
      const k = kept.get(id);
      if (k && !view) { // still warm: back to the tab it was on
        clearTimeout(k.timer);
        kept.delete(id);
        frame = k.frame;
      } else {
        drop(id);
        frame = makeFrame(applet, { view });
        o.box.append(frame);
      }
      frame.hidden = false;
      frame.id = "applet-frame";
      open = { id, frame, view, from, sheet: false };
      send(frame, applet);
      return frame;
    },

    close({ keep = true } = {}) {
      if (!open) return;
      const { id, frame, sheet } = open;
      open = null;
      frame.removeAttribute("id");
      if (sheet) frame.contentWindow?.postMessage({ type: "meadow:back" }, "*"); // a sheet closes with its applet
      if (!keep) { frame.remove(); return; }
      frame.hidden = true;
      drop(id);
      kept.set(id, { frame, timer: setTimeout(() => drop(id), KEEP_MS) });
    },

    relay() {
      if (open) send(open.frame, o.applets()[open.id]);
      if (unseen) send(unseen.frame, o.applets()[unseen.id]);
      // A page kept warm hears changes too, so what it hands in stays right while it waits.
      for (const [id, k] of kept) if (o.applets()[id]) send(k.frame, o.applets()[id]);
    },

    back() {
      if (!open?.sheet) return false;
      open.frame.contentWindow?.postMessage({ type: "meadow:back" }, "*");
      open.sheet = false;
      o.onSheet?.(false);
      return true;
    },

    refresh(stale) {
      if (open || unseen || !Array.isArray(stale)) return;
      const t = Date.now();
      const applets = o.applets();
      for (const id of stale) {
        if (!applets[id] || queue.includes(id)) continue;
        if (t - (lastUnseen.get(id) ?? 0) < UNSEEN_EVERY_MS) continue;
        queue.push(id);
      }
      nextUnseen();
    },

    forget() {
      for (const id of [...kept.keys()]) drop(id);
      stopUnseen();
      queue.length = 0;
      lastUnseen.clear();
    },

    /** For checks: what is loaded right now. */
    peek: () => ({ open: open?.id ?? null, sheet: Boolean(open?.sheet), kept: [...kept.keys()], unseen: unseen?.id ?? null, lastUnseen: Object.fromEntries(lastUnseen) }),
  };

  // ---- unseen: a stale applet's page, loaded only to hand in what matters -----------------------------------------
  function nextUnseen() {
    if (open || unseen) return;
    const id = queue.shift();
    if (!id) return;
    const applet = o.applets()[id];
    if (!applet) return nextUnseen();
    drop(id); // a kept page of the same applet would hand in the same list twice
    lastUnseen.set(id, Date.now());
    const frame = makeFrame(applet, { isUnseen: true });
    frame.hidden = true;
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    unseen = { id, frame, timer: setTimeout(stopUnseen, UNSEEN_GIVE_UP_MS) };
    o.box.append(frame);
  }
  function stopUnseen() {
    if (!unseen) return;
    clearTimeout(unseen.timer);
    unseen.frame.remove();
    unseen = null;
    if (!open) setTimeout(nextUnseen, 0);
  }

  // ---- what the pages say ----------------------------------------------------------------------------------------
  addEventListener("message", (e) => {
    const m = e.data;
    if (!m || typeof m !== "object") return;
    let who = null;
    if (open && e.source === open.frame.contentWindow) who = { id: open.id, frame: open.frame, seen: true };
    else if (unseen && e.source === unseen.frame.contentWindow) who = { id: unseen.id, frame: unseen.frame, seen: false };
    else for (const [id, k] of kept) if (e.source === k.frame.contentWindow) who = { id, frame: k.frame, seen: false, warm: true }; // closed a moment ago: its requests are still answered
    if (!who) return;
    const applet = o.applets()[who.id];
    if (!applet) return;
    const answer = (msg) => who.frame.contentWindow?.postMessage(msg, "*");

    if (m.type === "meadow:hello") return send(who.frame, applet);
    if (m.type === "meadow:call") return void relayCall(applet, m, answer, who.seen);
    if (m.type === "meadow:done") { if (!who.seen && !who.warm) stopUnseen(); return; }
    if (!who.seen) return; // a page nobody sees can't close, undo or open anything
    o.onActive?.();
    if (m.type === "meadow:saving" && who.id === o.editor) return o.onSaving?.(m.busy === true, m.ok === true);
    if (m.type === "meadow:close") return o.onClose?.(who.id);
    if (m.type === "meadow:sheet") { open.sheet = Boolean(m.open); return o.onSheet?.(open.sheet); }
    // The one screen an applet can ask for. Nothing in the message is read, so it can't point anywhere else.
    if (m.type === "meadow:connect") { if (mayConnect(who.id)) o.onConnect(); return; }
    if (m.type === "meadow:undo") {
      const shown = o.onUndo?.(String(m.label ?? "").slice(0, 80), () => answer({ type: "meadow:undo-tapped", id: m.id }));
      if (shown !== false) answer({ type: "meadow:undo-shown", id: m.id });
    }
  });

  async function relayCall(applet, m, answer, seen) {
    const reply = (ok, x, code) => answer({ type: "meadow:reply", id: m.id, ok, [ok ? "result" : "error"]: x, ...(code ? { code } : {}) });
    if (typeof m.method !== "string" || !(applet.abilities ?? []).includes(abilityOf(m.method))) return reply(false, `${applet.name} isn't allowed to do that.`);
    const params = m.params && typeof m.params === "object" ? m.params : {};
    const ask = () => o.call(m.method, params, `applet:${applet.id}`);
    try {
      reply(true, await ask());
    } catch (e) {
      // "pin": a grown-up thing on a screen that isn't one grown-up's own. Show the pad, then ask again, once.
      // The page's ten seconds for an answer don't run while the pad is up (`meadow:hold`).
      if (e.code === "pin" && seen && o.askPin) {
        answer({ type: "meadow:hold", id: m.id, on: true });
        const opened = await o.askPin();
        answer({ type: "meadow:hold", id: m.id, on: false });
        if (opened) { try { return reply(true, await ask()); } catch (again) { return reply(false, again.message, again.code); } }
      }
      reply(false, e.message, e.code);
    }
  }

  return host;
}
