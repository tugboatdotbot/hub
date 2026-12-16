// A small set of line icons, drawn by us for Meadow (no outside art). Each is a few strokes on a 24-unit
// square and takes the color and size of the text around it. An icon never stands alone on a button: a word
// goes with it.
//
//   icon("check")               an <svg> element
//   <meadow-icon name="star">   the same, in a page

const NS = "http://www.w3.org/2000/svg";

/** name → path data. Strokes only, round ends; "star" and "dot" are filled. */
export const ICONS = {
  check: "M5 12.5l4.5 4.5L19 7.5",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  back: "M14.5 5.5L8 12l6.5 6.5",
  next: "M9.5 5.5L16 12l-6.5 6.5",
  up: "M5.5 14.5L12 8l6.5 6.5",
  down: "M5.5 9.5L12 16l6.5-6.5",
  star: "M12 3.6l2.5 5.3 5.8.8-4.2 4 1 5.7-5.1-2.8-5.1 2.8 1-5.7-4.2-4 5.8-.8z",
  clock: "M12 4a8 8 0 100 16 8 8 0 000-16zM12 8v4.5l3 2",
  calendar: "M5 6.5h14v13H5zM5 10.5h14M9 4v4M15 4v4",
  list: "M9 7h10M9 12h10M9 17h10M5 7h.01M5 12h.01M5 17h.01",
  person: "M12 12a4 4 0 100-8 4 4 0 000 8zM4.5 20c1-3.5 4-5 7.5-5s6.5 1.5 7.5 5",
  phone: "M8 3.5h8a1.5 1.5 0 011.5 1.5v14a1.5 1.5 0 01-1.5 1.5H8A1.5 1.5 0 016.5 19V5A1.5 1.5 0 018 3.5zM11 17.5h2",
  repeat: "M5 11V9.5a3 3 0 013-3h10M15.5 4L18 6.5 15.5 9M19 13v1.5a3 3 0 01-3 3H6M8.5 20L6 17.5 8.5 15",
  warn: "M12 4.5l8.5 14.5h-17zM12 10v4M12 16.6h.01",
  info: "M12 4a8 8 0 100 16 8 8 0 000-16zM12 11v5M12 8h.01",
  leaf: "M5 19c0-8 5-13 14-14 0 9-5 14-13 14zM5 19c3-4 6-7 10-9",
  backspace: "M9 6h10.5v12H9l-5.5-6zM12 9.5l5 5M17 9.5l-5 5",
  lock: "M7 11h10v8.5H7zM9 11V8a3 3 0 016 0v3",
};
const FILLED = new Set(["star"]);

export function icon(name, label) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon");
  if (label) { svg.setAttribute("role", "img"); svg.setAttribute("aria-label", label); } else svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", ICONS[name] ?? "");
  if (FILLED.has(name)) path.setAttribute("class", "filled");
  svg.append(path);
  return svg;
}

class MeadowIcon extends HTMLElement {
  static observedAttributes = ["name", "label"];
  connectedCallback() { this.attributeChangedCallback(); }
  attributeChangedCallback() { this.replaceChildren(icon(this.getAttribute("name"), this.getAttribute("label"))); }
}
if (!customElements.get("meadow-icon")) customElements.define("meadow-icon", MeadowIcon);
