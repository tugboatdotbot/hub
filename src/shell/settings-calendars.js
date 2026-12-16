// The Calendars part of Settings, on the wall's own settings page or a paired phone's. It fills
// <section id="calendars"> and needs nothing else of the page.
//
// A calendar's link is a secret: this page sends it to the brain once and never gets it back, only its last six
// characters. Reading a link takes a moment, so a save answers with a ticket (`calendarJob`) and this page asks
// `calendar.result` until the brain says how it went.
//
// Changing the calendars is a grown-up thing. When the household has set a PIN and the brain asks for it (the
// wall's own settings page, a shared phone), this shows the same number pad as the rest of Settings
// (src/shell/pinpad.js) and asks again. A child's phone gets the brain's words: "Ask a grown-up."
// If the page around it defines window.MeadowSettings.call(method, params), that is used instead.
(() => {
  const root = document.getElementById("calendars");
  if (!root) return;
  const PHONE = window.MEADOW_PHONE === true;
  const TOKEN = PHONE ? "" : window.MEADOW_TOKEN;

  async function ask(method, params = {}) {
    if (typeof window.MeadowSettings?.call === "function") return window.MeadowSettings.call(method, params);
    try { return await send(method, params); } catch (e) {
      if (e.code !== "pin") throw e;
      const { callWithPin } = await import("/shell/pinpad.js");
      return callWithPin(send, method, params);
    }
  }
  async function send(method, params = {}) {
    const headers = { "Content-Type": "application/json" };
    if (!PHONE) headers["X-Meadow-Token"] = TOKEN;
    const res = await fetch("/api/call", { method: "POST", headers, body: JSON.stringify({ method, params, caller: "shell" }), keepalive: true });
    const out = await res.json().catch(() => ({ ok: false, error: `Meadow answered ${res.status}.` }));
    if (!out.ok) throw Object.assign(new Error(out.error), { code: out.code });
    return out.result;
  }
  /** Wait for work the brain does behind (reading links): gives what it found, or throws what went wrong in plain words. */
  async function finished(job) {
    if (!job) return null;
    for (let i = 0; i < 120; i++) {
      const out = await ask("calendar.result", { job });
      if (out.done) { if (!out.ok) throw new Error(out.error); return out.result; }
      await new Promise((ok) => setTimeout(ok, 250));
    }
    throw new Error("Meadow is still reading that calendar. Look again in a moment.");
  }

  /** Build an element. What a calendar or a person is called came from outside: it is always text, never markup. */
  function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props ?? {})) {
      if (v == null || v === false) continue;
      if (k === "class") e.className = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (k in e) e[k] = v;
      else e.setAttribute(k, v === true ? "" : v);
    }
    e.append(...kids.flat().filter((x) => x != null && x !== false));
    return e;
  }

  // On a phone the page takes the kit's phone sizes, so the grown-ups' number pad fits the screen (at the wall's
  // sizes its heading is pushed off the top of a phone). The settings page doesn't say which it is; the kit's own
  // rule is used (src/kit/kit.js): a narrow screen is a phone.
  if (!document.documentElement.dataset.layout && (PHONE ? innerWidth <= 900 : innerWidth <= 600)) document.documentElement.dataset.layout = "phone";

  // People's colors come from the kit's one file of colors.
  if (!document.querySelector('link[href="/kit/tokens.css"]')) document.head.append(el("link", { rel: "stylesheet", href: "/kit/tokens.css" }));
  document.head.append(el("style", {}, `
    #calendars .cal { padding: 14px 0; border-top: 1px solid var(--rule, #d8d8cb); display: grid; gap: 6px; }
    #calendars .cal:last-child { border-bottom: 1px solid var(--rule, #d8d8cb); }
    #calendars .cal-head { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: baseline; }
    #calendars .cal-name { font-weight: 600; font-size: 1.1em; overflow-wrap: anywhere; }
    #calendars .cal-who { display: inline-flex; flex-wrap: wrap; gap: 4px 12px; }
    #calendars .who { display: inline-flex; align-items: center; gap: 6px; }
    #calendars .who::before { content: ""; width: .8em; height: .8em; border-radius: 50%; background: var(--person, var(--ink, #263b30)); }
    #calendars .cal-line { margin: 0; color: var(--ink-quiet, #56665b); }
    #calendars .cal-line.bad, #calendars .cal-msg.bad { color: var(--warn, #9a3a10); }
    #calendars .cal-off .cal-name, #calendars .cal-off .cal-who { opacity: .55; }
    #calendars .cal-tools { display: flex; flex-wrap: wrap; gap: 10px 14px; align-items: center; }
    #calendars .cal-tools label, #calendars .cal-pick label { display: inline-flex; align-items: center; gap: 8px; margin: 0; font-weight: 500; }
    #calendars .cal-tools .grow { flex: 1; }
    @media (max-width: 520px) {
      #calendars .cal-tools label { flex: 1 0 100%; min-height: 44px; }
      #calendars .cal-tools .grow { display: none; }
      #calendars .cal-tools button { flex: 1; min-height: 44px; }
      #calendars .cal-form { padding: 4px 14px 16px; }
      #calendars .cal-bar button { min-height: 44px; }
    }
    #calendars input[type=checkbox], #calendars input[type=radio] { width: 1.25em; height: 1.25em; margin: 0; accent-color: var(--action, #2d503c); }
    #calendars .cal-pick { display: flex; flex-wrap: wrap; gap: 10px 18px; margin: 4px 0 8px; }
    #calendars .cal-pick label { min-height: 44px; padding: 0 14px; border: 1px solid var(--edge, #c9cbbd); border-radius: 999px; background: var(--paper-raised, #fffdf7); }
    #calendars .cal-pick.plain label { border: 0; padding: 0; background: none; }
    #calendars .cal-form { margin-top: 22px; padding: 4px 18px 18px; border: 1px solid var(--edge, #c9cbbd); border-radius: 12px; background: var(--paper-raised, #fffdf7); }
    #calendars .cal-form h3 { font: 600 1.1em/1.3 inherit; margin: 14px 0 0; }
    #calendars .cal-form input[type=text], #calendars .cal-form input[type=url] { width: 100%; }
    #calendars .cal-how { margin: 8px 0 0; padding-left: 1.2em; color: var(--ink-quiet, #56665b); font-size: .92em; }
    #calendars .cal-how li { margin: 3px 0; }
    #calendars .cal-how b { color: var(--ink, #263b30); }
    #calendars .cal-bar { display: flex; flex-wrap: wrap; gap: 12px 16px; align-items: center; margin-top: 16px; }
    #calendars .cal-msg { margin: 0; flex: 1 1 220px; color: var(--action, #2d503c); }
    #calendars .cal-empty { margin: 10px 0; }
  `));

  let list = [];       // the calendars, as the brain gives them: no links
  let most = 12;
  let people = [];
  let me = null;       // on a phone that knows whose it is: that person
  let editing = null;  // the id of the calendar in the form; null while adding
  let leaving = null;  // a calendar just removed on this page, until Undo's few seconds are over: { id, timer }

  const listBox = el("div", { class: "cal-list" });
  const topMsg = el("p", { class: "cal-msg", role: "status" });
  const refresh = el("button", { type: "button", onclick: refreshNow }, "Refresh now");
  const form = el("div", { class: "cal-form" });
  root.replaceChildren(
    el("h2", {}, "Calendars"),
    el("p", { class: "hint" }, "Your family's calendars on the wall. Paste each calendar's sharing link once. Meadow only reads them: it asks each calendar's provider for it every 15 minutes, and nothing else about your household is sent."),
    listBox,
    el("div", { class: "cal-bar" }, refresh, topMsg),
    form);

  const say = (where, text, bad = false) => { where.textContent = text; where.classList.toggle("bad", bad); };
  const person = (id) => people.find((p) => p.id === id);
  const whoChips = (who) => who.length
    ? who.map((id) => el("span", { class: "who", "data-person-color": String(person(id)?.color ?? 0) }, person(id)?.name ?? "Someone who has left"))
    : [el("span", { class: "who" }, "Everyone")];

  // ---- the list ----------------------------------------------------------------------------------------------------
  function drawList() {
    const shown = list.filter((c) => c.id !== leaving?.id);
    refresh.hidden = !shown.some((c) => c.on);
    if (!shown.length) {
      listBox.replaceChildren(el("p", { class: "hint cal-empty" }, "No calendars yet. Add the first one below."));
      return;
    }
    listBox.replaceChildren(...shown.map((c) => el("div", { class: `cal${c.on ? "" : " cal-off"}`, "data-calendar": c.id },
      el("div", { class: "cal-head" },
        el("span", { class: "cal-name" }, c.name),
        el("span", { class: "cal-who" }, whoChips(c.who)),
        c.busy ? el("span", { class: "hint" }, "Shows only “Busy”") : null),
      el("p", { class: `cal-line${c.error ? " bad" : ""}` }, c.on ? c.line : "Switched off. It isn't read or shown."),
      (c.on ? c.notes : []).map((n) => el("p", { class: "cal-line" }, n)),
      el("div", { class: "cal-tools" },
        el("label", {}, el("input", { type: "checkbox", checked: c.on, onchange: (e) => void change(c, { on: e.target.checked }, `${c.name} is ${e.target.checked ? "shown on the wall again" : "switched off"}.`) }), "Show on the wall"),
        el("span", { class: "grow" }),
        el("button", { type: "button", onclick: () => edit(c) }, "Change"),
        el("button", { type: "button", onclick: () => remove(c) }, "Remove")))));
  }

  async function load() {
    try {
      const out = await ask("calendar.list");
      list = out.calendars ?? [];
      most = out.most ?? 12;
      drawList();
    } catch (e) {
      listBox.replaceChildren(el("p", { class: "cal-line bad" }, e.message));
    }
  }

  /** Send the whole list, as `settings.set` takes it, with one calendar changed, added or left out. Known calendars keep their links. */
  async function save(next) {
    const out = await ask("settings.set", { calendars: next });
    const done = await finished(out.calendarJob);
    list = done?.calendars ?? list;
    drawList();
    return done;
  }
  const asSent = (c) => ({ id: c.id });

  async function change(c, part, words) {
    try {
      await save(list.filter((x) => x.id !== leaving?.id).map((x) => (x.id === c.id ? { id: x.id, ...part } : asSent(x))));
      say(topMsg, words);
    } catch (e) {
      say(topMsg, e.message, true);
      void load();
    }
  }

  // Removing can't be taken back once the brain has forgotten the link. So the row goes at once, Undo stays for a few
  // seconds, and only then is the brain told.
  async function remove(c) {
    // A grown-up thing: ask for the PIN (if one is set) now, not when Undo's seconds are over.
    try { await ask("settings.set", {}); } catch (e) { return say(topMsg, e.message, true); }
    commitRemoval();
    const timer = setTimeout(commitRemoval, 7000);
    leaving = { id: c.id, timer };
    if (editing === c.id) drawForm(null);
    drawList();
    topMsg.classList.remove("bad");
    topMsg.replaceChildren(`Removed ${c.name}. `, el("button", { type: "button", onclick: () => { clearTimeout(timer); leaving = null; drawList(); say(topMsg, `${c.name} is back.`); } }, "Undo"));
  }
  function commitRemoval() {
    if (!leaving) return;
    const { id, timer } = leaving;
    clearTimeout(timer);
    leaving = null;
    const next = list.filter((x) => x.id !== id).map(asSent);
    list = list.filter((x) => x.id !== id);
    if (topMsg.querySelector("button")) say(topMsg, "");
    ask("settings.set", { calendars: next }).then((out) => finished(out.calendarJob)).then(load, (e) => { say(topMsg, e.message, true); void load(); });
  }
  addEventListener("pagehide", commitRemoval);

  async function refreshNow() {
    refresh.disabled = true;
    say(topMsg, "Reading the calendars…");
    try {
      const out = await ask("calendar.refresh");
      if (!out.refreshed) say(topMsg, "Just refreshed. Try again in a minute.");
      else {
        const done = await finished(out.job);
        list = done?.calendars ?? list;
        drawList();
        const on = list.filter((c) => c.on), bad = on.filter((c) => c.error);
        say(topMsg, bad.length ? `${bad.length === on.length ? "Couldn't read" : `Read ${on.length - bad.length}, couldn't read`} ${bad.map((c) => c.name).join(", ")}. Showing what was saved.` : `Read ${on.length === 1 ? "the calendar" : `all ${on.length} calendars`} just now.`, bad.length > 0);
      }
    } catch (e) {
      say(topMsg, e.message, true);
    }
    refresh.disabled = false;
  }

  // ---- the form: add a calendar, or change one ----------------------------------------------------------------------
  function edit(c) {
    drawForm(c);
    form.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function drawForm(c) {
    editing = c?.id ?? null;
    const full = !c && list.length >= most;
    const name = el("input", { type: "text", id: "cal-name", maxLength: 40, value: c?.name ?? "", placeholder: "Family, or Mia’s school", autocomplete: "off" });
    const link = el("input", { type: "url", id: "cal-link", maxLength: 2000, placeholder: c ? `Leave empty to keep ${c.linkFrom}` : "https://…", autocomplete: "off", autocapitalize: "off", spellcheck: false, inputMode: "url" });
    const start = c ? c.who : me && person(me) ? [me] : [];
    const everyone = el("input", { type: "checkbox", checked: start.length === 0, onchange: () => { if (everyone.checked) for (const b of boxes) b.checked = false; else if (!boxes.some((b) => b.checked)) everyone.checked = true; sync(); } });
    const boxes = people.map((p) => el("input", { type: "checkbox", value: p.id, checked: start.includes(p.id), onchange: () => { everyone.checked = !boxes.some((b) => b.checked); sync(); } }));
    const titles = el("input", { type: "radio", name: "cal-busy", checked: !c?.busy, onchange: () => sync() });
    const busy = el("input", { type: "radio", name: "cal-busy", checked: Boolean(c?.busy), onchange: () => sync() });
    const names = el("input", { type: "checkbox", checked: c?.names ?? true });
    const namesRow = el("div", {},
      el("div", { class: "cal-pick plain" }, el("label", {}, names, "Names in titles")),
      el("p", { class: "hint" }, "In a shared calendar, an event that starts with a name is that person’s and takes their color: “Mia: dentist”, “Sam - soccer”."));
    // Names in titles only means something in a calendar that isn't one person's and shows its titles.
    const sync = () => { namesRow.hidden = boxes.filter((b) => b.checked).length === 1 || busy.checked; };
    const msg = el("p", { class: "cal-msg", role: "status" });
    const go = el("button", { type: "button", class: "primary" }, c ? "Save calendar" : "Add calendar");
    go.addEventListener("click", async () => {
      const entry = {
        ...(c ? { id: c.id } : {}), name: name.value, ...(link.value.trim() ? { link: link.value.trim() } : {}),
        who: everyone.checked ? [] : boxes.filter((b) => b.checked).map((b) => b.value), busy: busy.checked, names: names.checked,
      };
      if (!c && !entry.link) return say(msg, "Paste the calendar’s sharing link.", true);
      go.disabled = true;
      say(msg, entry.link ? "Reading the calendar…" : "Saving…");
      try {
        commitRemoval();
        const before = new Set(list.map((x) => x.id));
        const done = await save(c ? list.map((x) => (x.id === c.id ? entry : asSent(x))) : [...list.map(asSent), entry]);
        const id = c?.id ?? done?.calendars?.find((x) => !before.has(x.id))?.id;
        const found = done?.found?.[id];
        drawForm(null);
        say(topMsg, `${c ? "Saved" : "Added"} ${entry.name.trim()}.${found ? ` ${found.text}` : ""}`);
        topMsg.scrollIntoView({ block: "nearest", behavior: "smooth" });
      } catch (e) {
        say(msg, e.message, true);
        go.disabled = false;
      }
    });
    if (full) {
      form.replaceChildren(el("h3", {}, "Add a calendar"), el("p", { class: "hint" }, `Meadow shows up to ${most} calendars. Remove one to add another.`));
      return;
    }
    form.replaceChildren(...[
      el("h3", {}, c ? `Change ${c.name}` : "Add a calendar"),
      el("label", { htmlFor: "cal-name" }, "Name"), name,
      el("label", { htmlFor: "cal-link" }, c ? "A new link (only if it changed)" : "The calendar’s sharing link"), link,
      el("ul", { class: "cal-how" },
        el("li", {}, el("b", {}, "Google: "), "Calendar on a computer → Settings → your calendar → Integrate calendar → Secret address in iCal format."),
        el("li", {}, el("b", {}, "Apple: "), "Calendar → the calendar’s share button → Public Calendar → copy the link."),
        el("li", {}, el("b", {}, "Outlook.com: "), "Settings → Calendar → Shared calendars → Publish a calendar → the ICS link."),
        el("li", {}, "In Google, every calendar has its own link: yours, the family one, each child’s. Add each one you want."),
        el("li", {}, "Google shows the link only on a computer. Open this page there: type Meadow’s address and the wall’s code."),
        el("li", {}, "Can’t find the link? A work or school account may have sharing links switched off. Then that calendar can’t be shown here.")),
      el("label", {}, "Whose is it"),
      el("div", { class: "cal-pick" },
        el("label", {}, everyone, "Everyone"),
        people.map((p, i) => el("label", {}, boxes[i], el("span", { class: "who", "data-person-color": String(p.color) }, p.name)))),
      people.length ? null : el("p", { class: "hint" }, "Add the people of your household in Settings, and a calendar can be one person’s, in their color."),
      el("label", {}, "On the wall"),
      el("div", { class: "cal-pick plain" },
        el("label", {}, titles, "Show what events are called"),
        el("label", {}, busy, "Show only “Busy” (for a work calendar on a kitchen wall)")),
      namesRow,
      el("div", { class: "cal-bar" }, go, c ? el("button", { type: "button", onclick: () => drawForm(null) }, "Cancel") : null, msg),
    ].filter(Boolean));
    sync();
  }

  // ---- start ----------------------------------------------------------------------------------------------------------
  async function loadPeople() {
    try {
      if (PHONE) {
        const s = await fetch("/api/phone/state").then((r) => (r.ok ? r.json() : Promise.reject(new Error())));
        people = s.settings?.people ?? [];
        me = s.me?.person ?? null;
      } else {
        people = await new Promise((ok, fail) => {
          const es = new EventSource(`/api/events?token=${encodeURIComponent(TOKEN)}`);
          es.onmessage = (e) => { es.close(); ok(JSON.parse(e.data).settings?.people ?? []); };
          es.onerror = () => { es.close(); fail(new Error()); };
        });
      }
    } catch { people = []; }
  }

  /** Read everything again: for the page around this, after it has saved the household's people. */
  async function reload() {
    await Promise.all([loadPeople(), load()]);
    drawList();
    if (!editing && !form.querySelector("#cal-name")?.value && !form.querySelector("#cal-link")?.value) drawForm(null);
  }
  window.MeadowCalendars = { reload };
  drawForm(null);
  void reload();
  setInterval(() => { if (!document.hidden && !leaving) void load(); }, 60_000); // "Updated 4 minutes ago" stays true
})();
