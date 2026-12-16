// What every widget shares: a small element builder, a base class, the household's people, and days.
// Plain modules with no build step. They must run inside an applet's sealed frame, so nothing here fetches.

/** Build an element: h("button", { class: "primary", onclick }, "Add"). Text is always text, never markup. */
export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "dataset") Object.assign(e.dataset, v);
    else if (k in e && !k.startsWith("aria") && k !== "role") e[k] = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  e.append(...kids.flat().filter((x) => x != null && x !== false));
  return e;
}

/**
 * A widget. A subclass lists what it takes in `static takes = { items: "json", value: "text", open: "flag" }`
 * and draws itself in render(). Each thing it takes can be set as an attribute or as a property; lists and
 * objects ("json") can be given either way too. Widgets draw into the page itself (no shadow), so kit.css and
 * an applet's own styles reach them.
 */
export class Widget extends HTMLElement {
  static takes = {};
  static get observedAttributes() { return Object.keys(this.takes).map(attrName); }

  #values = new Map();
  #queued = false;
  #built = false;

  static define(tag) {
    for (const [name, kind] of Object.entries(this.takes)) {
      Object.defineProperty(this.prototype, name, {
        get() { return this.take(name); },
        set(v) { this.give(name, v); },
        configurable: true,
      });
    }
    if (!customElements.get(tag)) customElements.define(tag, this);
  }

  take(name) {
    const kind = this.constructor.takes[name];
    if (this.#values.has(name)) return this.#values.get(name);
    const raw = this.getAttribute(attrName(name));
    if (kind === "flag") return raw != null;
    if (raw == null) return kind === "json" ? null : kind === "number" ? null : "";
    if (kind === "json") { try { return JSON.parse(raw); } catch { return null; } }
    if (kind === "number") return raw === "" || Number.isNaN(Number(raw)) ? null : Number(raw);
    return raw;
  }

  give(name, v) {
    const kind = this.constructor.takes[name];
    if (kind === "json" || (v != null && typeof v === "object")) this.#values.set(name, v);
    else {
      this.#values.delete(name);
      const a = attrName(name);
      if (kind === "flag") this.toggleAttribute(a, Boolean(v));
      else if (v == null) this.removeAttribute(a);
      else this.setAttribute(a, String(v));
    }
    this.changed();
  }

  connectedCallback() {
    // A property set before the widget's code loaded becomes a real one.
    for (const name of Object.keys(this.constructor.takes)) {
      if (Object.hasOwn(this, name)) { const v = this[name]; delete this[name]; this[name] = v; }
    }
    if (!this.#built) { this.#built = true; this.build?.(); }
    document.addEventListener("meadow-people", this);
    this.draw();
  }
  disconnectedCallback() { document.removeEventListener("meadow-people", this); }
  attributeChangedCallback(name, was, is) {
    if (was === is) return;
    for (const [n] of Object.entries(this.constructor.takes)) if (attrName(n) === name) this.#values.delete(n);
    this.changed();
  }
  handleEvent(e) { if (e.type === "meadow-people") this.changed(); }

  /** Draw again, once, after everything set in this turn. */
  changed() {
    if (!this.isConnected || this.#queued) return;
    this.#queued = true;
    queueMicrotask(() => { this.#queued = false; if (this.isConnected) this.draw(); });
  }
  draw() { this.render(); }
  /** Like the browser's own, but nothing (null, false) stays nothing instead of becoming the word "null". */
  replaceChildren(...kids) { super.replaceChildren(...kids.flat().filter((x) => x != null && x !== false)); }
  render() {}

  /** Tell the page something happened. Events bubble, and carry what changed in `detail`. */
  tell(name, detail) {
    return this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }

  get layout() { return document.documentElement.dataset.layout === "phone" ? "phone" : "wall"; }
}

function attrName(name) { return name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`); }

// ---- the household's people ----
// Widgets that show a person look them up here by id. The page's host fills it in (kit.js does, from
// Meadow.people()); a page can also call setPeople itself.

let people = [];
let peopleAsText = "[]";
/** Give the widgets the household's people. They draw again (the `meadow-people` event) only if someone really changed. */
export function setPeople(list) {
  const next = Array.isArray(list) ? list.filter((p) => p && p.id) : [];
  const text = JSON.stringify(next);
  if (text === peopleAsText) return;
  people = next;
  peopleAsText = text;
  document.dispatchEvent(new CustomEvent("meadow-people"));
}
export function getPeople() { return people; }

/** A person by id, or as given. Someone who has left the household comes back as { id, gone: true }. */
export function findPerson(who) {
  if (who && typeof who === "object") return who;
  if (!who) return null;
  return people.find((p) => p.id === who) ?? { id: String(who), gone: true, name: "", color: 0 };
}
/** The palette place (1–8) of a person, or 0 for nobody and for someone who has left. */
export function colorOf(who) {
  const p = findPerson(who);
  const n = Number(p?.color);
  return p && !p.gone && n >= 1 && n <= 8 ? n : 0;
}
export function initialOf(person) {
  if (!person || person.gone) return "?";
  if (person.emoji) return person.emoji;
  return [...String(person.name ?? "").trim()][0]?.toUpperCase() ?? "?";
}

// ---- days and times, said one way: Today, Tomorrow, Thursday, then Dec 18. 4:00 PM. ----
// A day is a local calendar day as text, "2026-12-11".

const pad = (n) => String(n).padStart(2, "0");
export function dayOf(date) { return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`; }
export function dateOf(day) { const [y, m, d] = String(day).split("-").map(Number); return new Date(y, m - 1, d || 1); }
export function addDays(day, n) { const d = dateOf(day); d.setDate(d.getDate() + n); return dayOf(d); }
export function daysBetween(a, b) { return Math.round((dateOf(b) - dateOf(a)) / 86_400_000); }

/** The wall's day. The wall's clock, where the page has it (Meadow.today / Meadow.now), never guessed twice. */
export function today() {
  const M = globalThis.Meadow;
  try {
    if (typeof M?.today === "function") { const t = M.today(); if (typeof t === "string") return t; }
    if (typeof M?.now === "function") return dayOf(new Date(M.now()));
  } catch { /* fall through */ }
  return dayOf(new Date());
}

export function dayLabel(day, from = today()) {
  const n = daysBetween(from, day);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n === -1) return "Yesterday";
  const d = dateOf(day);
  if (n > 1 && n < 7) return d.toLocaleDateString("en-US", { weekday: "long" });
  return d.toLocaleDateString("en-US", d.getFullYear() === dateOf(from).getFullYear() ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}
export function shortDate(day) { return dateOf(day).toLocaleDateString("en-US", { month: "short", day: "numeric" }); }
export function weekdayName(day, width = "long") { return dateOf(day).toLocaleDateString("en-US", { weekday: width }); }

/** "16:00" → "4:00 PM". Also takes a moment in milliseconds or a date string. */
export function timeLabel(t) {
  if (t == null || t === "") return "";
  let hh, mm;
  if (typeof t === "string" && /^\d{1,2}:\d{2}$/.test(t)) [hh, mm] = t.split(":").map(Number);
  else { const d = new Date(t); if (Number.isNaN(d.getTime())) return ""; hh = d.getHours(); mm = d.getMinutes(); }
  return `${hh % 12 || 12}:${pad(mm)} ${hh % 24 < 12 ? "AM" : "PM"}`;
}
/** A moment for a time on a day, so events can be put in order and dimmed when over. */
export function momentOf(t, day) {
  if (t == null || t === "") return null;
  if (typeof t === "number") return t;
  if (/^\d{1,2}:\d{2}$/.test(t)) { const d = dateOf(day ?? today()); const [hh, mm] = t.split(":").map(Number); d.setHours(hh, mm, 0, 0); return d.getTime(); }
  const ms = new Date(t).getTime();
  return Number.isNaN(ms) ? null : ms;
}
