// Draws the Today board from `state.today` (src/core/today.ts): the day's events, then each applet's card in full,
// in the launcher's order. The wall draws it over the dimmed painting; a phone draws it at the top of its home
// page. Both use this file, so they list the same things. It changes nothing: a touch on a card opens its applet.
// Also here: how an applet's card looks in company (on the painting's family slide), since it is the same card.

import { renderCard } from "./cards.js";

const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter((k) => k != null)); return e; };
const clock = (t) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** The first "open my applet" button a card's file has: where a touch on the card leads. */
export function opens(def) {
  for (const part of def?.layout ?? []) {
    if (part.part !== "actions") continue;
    const a = (part.items ?? []).find((x) => x.open);
    if (a) return { applet: a.open, view: a.view ?? "" };
  }
  return def?.applet ? { applet: def.applet, view: "" } : null;
}

/**
 * An applet's card as the family sees it: the whole card is the button (no button row), rows are cut to `rows`
 * with "+N more" said out loud, and with `me` that person's rows come first.
 */
export function familyCard(def, data, now, people, { rows = 4, me = null } = {}) {
  const shown = { ...data };
  const extra = [];
  for (const part of def.layout ?? []) {
    if (part.part !== "rows" || typeof part.from !== "string" || part.from.includes(".")) continue;
    let list = shown[part.from];
    if (!Array.isArray(list) || !list.length) continue;
    if (me) list = [...list.filter((x) => x?.who === me), ...list.filter((x) => x?.who !== me)];
    extra.push(Math.max(0, list.length - rows));
    shown[part.from] = list.slice(0, rows);
  }
  const node = renderCard(def, shown, now, () => {}, people, { rows });
  node.querySelectorAll(".actions").forEach((n) => n.remove());
  node.querySelectorAll(".rows").forEach((box, i) => {
    while (box.children.length > rows) box.lastChild.remove();
    if (extra[i]) box.append(el("div", "row more", `+${extra[i]} more`));
  });
  const to = opens(def);
  if (to) {
    node.classList.add("opens");
    node.dataset.open = to.applet;
    if (to.view) node.dataset.view = to.view;
    node.tabIndex = 0;
    node.setAttribute("role", "button");
    node.append(el("span", "go", "›"));
  }
  return node;
}

/** Two short cards in a row share the line, as in the sketches ("Dinner · Tacos" beside "Shopping · 6 things"). */
export function pairShort(nodes) {
  const short = (n) => !n.querySelector(".rows, .bars, .drawing, .ev, .big") && n.textContent.length <= 44;
  for (const n of nodes) n.classList.remove("half");
  for (let i = 0; i + 1 < nodes.length; i++) {
    if (short(nodes[i]) && short(nodes[i + 1])) { nodes[i].classList.add("half"); nodes[i + 1].classList.add("half"); i++; }
  }
}

function eventsCard(o) {
  const { today, people } = o;
  const card = el("article", "card today-events");
  card.dataset.card = "today.events";
  card.append(el("div", "eyebrow", "Today"));
  const name = (id) => people.find((p) => p.id === id)?.name;
  for (const e of today.events) {
    const who = (e.who ?? []).map(name).filter(Boolean);
    const whoText = [who.length ? who.join(" and ") : "Everyone", e.place].filter(Boolean).join(" · ");
    const dot = el("span", "ev-dot");
    const color = e.colors?.length === 1 ? e.colors[0] : e.who?.length === 1 ? people.find((p) => p.id === e.who[0])?.color : null;
    if (color != null) dot.dataset.personColor = String(color);
    const [hm, half] = e.allDay || e.start == null ? ["All day", ""] : clock(e.start).split(" ");
    const row = el("div", `ev${e.over ? " over" : ""}${e.on ? " on" : ""}`,
      el("span", "ev-time", hm, half ? el("small", "", ` ${half}`) : null), dot, el("span", "ev-what", e.title), el("span", "ev-who", whoText));
    card.append(row);
  }
  if (o.applets.calendar) {
    card.classList.add("opens");
    card.dataset.open = "calendar";
    card.dataset.view = "today";
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.append(el("span", "go", "›"));
  }
  return card;
}

/**
 * Draw the board into `root`.
 *   o.today     state.today
 *   o.cards     the card files by id (registry.cards)
 *   o.applets   the applets this screen may open, by id
 *   o.people    the household's people
 *   o.now       the wall's clock
 *   o.me        whose phone this is (their rows come first), or null
 *   o.weather   true: end with the day's weather in a line (the phone; the wall says it under its clock)
 *   o.onOpen(appletId, { view, from: element })
 * While a finger is down on the board nothing is redrawn: the new day waits until it lifts.
 */
export function renderToday(root, o) {
  if (!root.__today) {
    root.__today = { key: "", held: false, waiting: null };
    const lift = () => { const st = root.__today; st.held = false; if (st.waiting) { const w = st.waiting; st.waiting = null; renderToday(root, w); } };
    root.addEventListener("pointerdown", () => { root.__today.held = true; });
    for (const type of ["pointerup", "pointercancel", "pointerleave"]) root.addEventListener(type, lift);
    const go = (e) => {
      const card = e.target.closest("[data-open]");
      if (!card || !root.contains(card)) return;
      if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
      root.__today.onOpen?.(card.dataset.open, { view: card.dataset.view ?? "", from: card });
    };
    root.addEventListener("click", go);
    root.addEventListener("keydown", go);
  }
  const st = root.__today;
  st.onOpen = o.onOpen;
  const t = o.today;
  if (!t) return;
  const key = JSON.stringify([t.day, t.events, t.now.map((c) => [c.card, c.data]), t.sections.map((s) => s.cards.map((c) => [c.card, c.data, c.current, c.from])), t.empty, t.next, o.me, o.people, o.weather ? t.weather?.title : "", Object.keys(o.applets)]);
  if (key === st.key) return;
  if (st.held) { st.waiting = o; return; }
  st.key = key;

  const nodes = [];
  const seen = new Set();
  const draw = (c, cls = "") => {
    const def = o.cards[c.card];
    if (!def || seen.has(c.card)) return;
    seen.add(c.card);
    const node = familyCard(def, c.data, o.now, o.people, { rows: 6, me: o.me });
    if (cls) node.classList.add(cls);
    if (!o.applets[c.applet]) { node.classList.remove("opens"); node.removeAttribute("data-open"); node.removeAttribute("role"); node.removeAttribute("tabindex"); node.querySelector(".go")?.remove(); }
    if (!c.current) node.append(el("div", "detail quiet later", `From ${clock(c.from)}`));
    nodes.push(node);
  };
  const inSections = new Set(t.sections.flatMap((s) => s.cards.map((c) => c.card)));
  for (const c of t.now) if (!inSections.has(c.card)) draw(c, "now"); // happening now, from the brain itself (the calendar's "soon")
  if (t.events.length) nodes.push(eventsCard(o));
  for (const s of t.sections) for (const c of s.cards) draw(c, c.level === "now" && c.current ? "now" : "");
  if (t.empty) {
    const card = el("article", "card today-empty", el("div", "eyebrow", "Today"), el("div", "title", "Nothing on today."));
    if (t.next) card.append(el("div", "detail", `Next: ${t.next.text}`));
    nodes.push(card);
  }
  pairShort(nodes);
  if (o.weather && t.weather?.title) nodes.push(el("p", "today-weather", t.weather.title));
  root.replaceChildren(...nodes);
}

/** What the board lists, as plain words, top to bottom: for checks that the wall and a phone show the same. */
export function listed(root) {
  return [...root.querySelectorAll(".card")].map((c) => c.dataset.card);
}
