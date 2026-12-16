// Draws a card from its template and its data. Cards carry no code: a template is a list of parts
// (eyebrow, title, detail, big, drawing, rows, bars, actions), and text uses {{path|format}}.
// Data is always written as text, never as markup, so a forecast or a note can't inject anything.
// The parts' look is the kit's: src/kit/cards.css, which uses only the tokens in src/kit/tokens.css.

/** Formats for {{value|format}}. Times are milliseconds; `now` is the wall's clock. */
export const FORMATS = {
  time: (v) => new Date(v).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
  hour: (v) => {
    const d = new Date(v);
    return d.toLocaleTimeString("en-US", d.getMinutes() ? { hour: "numeric", minute: "2-digit" } : { hour: "numeric" });
  },
  weekdayTime: (v) => new Date(v).toLocaleString("en-US", { weekday: "long", hour: "numeric", minute: "2-digit" }),
  ago: (v, now) => agoText(v, now),
  countdown: (v, now) => countdown(v - now),
};
const LIVE = new Set(["ago", "countdown"]); // these change with time; the screen refreshes them each second

export function agoText(from, to) {
  const m = Math.round((to - from) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h === 1 ? "an hour ago" : `${h} hours ago`;
}

export function countdown(ms) {
  if (ms <= 0) return "Ready";
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

function get(data, path) {
  return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), data);
}

/** Fill a template into a fragment of text nodes; time-based values become live spans. */
export function fill(text, data, now) {
  const frag = document.createDocumentFragment();
  let at = 0;
  for (const m of String(text).matchAll(/\{\{\s*([\w.]+)\s*(?:\|\s*(\w+))?\s*\}\}/g)) {
    frag.append(text.slice(at, m.index));
    const value = get(data, m[1]);
    const fmt = m[2];
    if (fmt && LIVE.has(fmt) && typeof value === "number") {
      const span = document.createElement("span");
      span.dataset.live = fmt;
      span.dataset.t = String(value);
      span.textContent = FORMATS[fmt](value, now);
      frag.append(span);
    } else {
      frag.append(value == null ? "" : fmt && FORMATS[fmt] ? FORMATS[fmt](value, now) : String(value));
    }
    at = m.index + m[0].length;
  }
  frag.append(String(text).slice(at));
  return frag;
}

/** Fill action params: "{{id}}" alone keeps the value's own type (a number stays a number). */
export function fillParams(params, data) {
  const out = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    const whole = typeof v === "string" && v.match(/^\{\{\s*([\w.]+)\s*\}\}$/);
    out[k] = whole ? get(data, whole[1]) : typeof v === "string" ? v.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, p) => String(get(data, p) ?? "")) : v;
  }
  return out;
}

function el(tag, cls, ...kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...kids);
  return e;
}

/**
 * Build a card element.
 * onAction(action, params) runs a card's button: a call it declared, or an applet it may open.
 * `rows`: the most rows a `rows` part draws (four on the painting; Today asks for six). The caller says "+N more".
 */
export function renderCard(card, data, now, onAction, people = [], { rows = 4 } = {}) {
  const root = el("article", "card");
  root.dataset.card = card.id;
  if (card.accent) root.style.setProperty("--accent", card.accent);
  for (const part of card.layout) {
    if (part.when && !get(data, part.when)) continue;
    if (part.unless && get(data, part.unless)) continue;
    const node = renderPart(card, part, data, now, onAction, people, rows);
    if (node) root.append(node);
  }
  return root;
}

/**
 * The palette place (1–8) of the person a row belongs to: `who` is a person's id, looked up in the household's
 * people. A row may also carry `color` itself. Someone who has left the household gets 0, the grey.
 */
export function whoColor(item, people = []) {
  const own = Number(item.color);
  if (own >= 1 && own <= 8) return own;
  const n = Number(people.find?.((x) => x.id === item.who)?.color);
  return n >= 1 && n <= 8 ? n : 0;
}

function renderPart(card, p, data, now, onAction, people, maxRows = 4) {
  switch (p.part) {
    case "eyebrow": return el("div", "eyebrow", fill(p.text, data, now));
    case "title": return el("div", `title${p.size === "large" ? " large" : ""}`, fill(p.text, data, now));
    case "detail": return el("div", `detail${p.tone === "quiet" ? " quiet" : ""}`, fill(p.text, data, now));
    case "big": return el("div", "big", fill(p.text, data, now));
    case "drawing": {
      const strokes = get(data, p.from);
      return Array.isArray(strokes) && strokes.length ? el("div", "drawing", drawing(strokes)) : null;
    }
    case "rows": {
      const items = get(data, p.from);
      if (!Array.isArray(items) || !items.length) return null;
      const box = el("div", "rows");
      const shown = items.slice(0, maxRows);
      const dots = shown.some((item) => item.who || item.color);
      for (const item of shown) {
        const row = el("div", "row", el("span", "label", fill(p.text, item, now)), el("span", "right", fill(p.right ?? "", item, now)));
        if (item.due) row.classList.add("due");
        if (item.who || item.color) {
          // The row starts with its person's color (the kit's tokens: data-person-color sets --person).
          row.classList.add("who");
          row.dataset.personColor = String(whoColor(item, people));
          const dot = el("span", "who-dot");
          dot.setAttribute("aria-hidden", "true");
          row.firstChild.prepend(dot);
        } else if (dots) {
          // A row for everyone among rows with a person's dot: the dot's room is kept, so the words line up.
          // (As wide as the kit's .who-dot and its margin, src/kit/cards.css; not a dot itself.)
          const room = el("span", "who-room");
          room.setAttribute("aria-hidden", "true");
          room.style.cssText = "display:inline-block;width:var(--card-who);margin-right:var(--space-2)";
          row.firstChild.prepend(room);
        }
        box.append(row);
      }
      return box;
    }
    case "bars": {
      const items = get(data, p.from);
      if (!Array.isArray(items) || !items.length) return null;
      const list = items.slice(0, 12);
      const max = Number(p.max) || Math.max(1, ...list.map((x) => Number(x[p.value]) || 0));
      const cols = el("div", "cols");
      const labels = el("div", "labels");
      list.forEach((x, i) => {
        const v = Math.max(0, Number(x[p.value]) || 0);
        const bar = el("div", `bar${v >= 50 ? " wet" : ""}`);
        bar.style.height = `${Math.max(4, (v / max) * 100)}%`;
        cols.append(el("div", "col", bar));
        labels.append(el("span", "", i % 3 === 0 ? fill(p.label ?? "", x, now) : ""));
      });
      const box = el("div", "bars", cols, labels);
      if (p.caption) box.append(el("div", "caption", fill(p.caption, data, now)));
      return box;
    }
    case "actions": {
      const box = el("div", "actions");
      for (const a of p.items ?? []) {
        // A card may only use the calls and open the applets its file declares.
        if (a.call && !card.calls.includes(a.call)) continue;
        if (a.open && !card.opens.includes(a.open)) continue;
        const b = el("button", a.primary ? "primary" : "", fill(a.label, data, now));
        b.type = "button";
        b.addEventListener("click", async () => {
          b.disabled = true;
          try { await onAction(a, fillParams(a.params, data)); } finally { b.disabled = false; }
        });
        box.append(b);
      }
      return box.childElementCount ? box : null;
    }
    default: return null;
  }
}

/** A finger drawing (points 0..1 on a 4:3 sheet) as smooth SVG strokes. */
export function drawing(strokes) {
  const NS = "http://www.w3.org/2000/svg";
  const W = 1000, H = 750;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "A drawn note");
  for (const s of strokes) {
    const pts = (s.pts ?? []).map(([x, y]) => [x * W, y * H]);
    if (!pts.length) continue;
    const path = document.createElementNS(NS, "path");
    let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    if (pts.length === 1) d += ` l0.1 0`;
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
      d += ` Q${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
    }
    if (pts.length > 1) d += ` L${pts.at(-1)[0].toFixed(1)} ${pts.at(-1)[1].toFixed(1)}`;
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "#22372b"); // the kit's --card-pen takes over where its styles are loaded
    path.setAttribute("stroke-width", String(Math.max(2, (s.w ?? 0.008) * W)));
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
  }
  return svg;
}

/** Refresh live values (countdowns, "5 min ago") inside an element. */
export function tickLive(root, now) {
  for (const span of root.querySelectorAll("[data-live]")) {
    const text = FORMATS[span.dataset.live](Number(span.dataset.t), now);
    if (span.textContent !== text) span.textContent = text;
  }
}
