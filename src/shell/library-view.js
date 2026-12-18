// Host-owned controls. No recipe supplies HTML, URLs, scripts or callbacks.
import { displayTime } from "./hub-placement.js";

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};
function button(cls, label, run) {
  const b = el("button", cls, label);
  b.type = "button";
  b.addEventListener("click", run);
  return b;
}
const kind = {
  applet: "Applet",
  card: "Card",
  automation: "Reminder",
  scene: "Scene",
  collection: "Collection",
  slide: "Slide",
};
const states = {
  missing: "Not connected",
  stale: "Out of date",
  error: "Unavailable",
  sample: "Sample town",
  fresh: "Current",
};

export function present(item, onTap) {
  const area = el("article", "lv-card");
  const heading = el("header", "lv-heading");
  const label = kind[item.kind] || "Meadow";
  const repeat = item.days?.map((d) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d]).join(" ") || "Daily";
  heading.append(
    el("div", "lv-kicker", [label, item.time ? repeat + " · " + displayTime(item.time) : null].filter(Boolean).join("   /   ")),
    el("h2", "lv-title", item.title)
  );
  area.append(heading);
  if (item.tool === "count") {
    const count = el("div", "lv-count");
    const minus = button("lv-adjust", "−", () => onTap("minus"));
    const plus = button("lv-adjust", "+", () => onTap("plus"));
    minus.setAttribute("aria-label", "Subtract one");
    plus.setAttribute("aria-label", "Add one");
    minus.disabled = !item.count;
    plus.disabled = item.count >= 9999;
    count.append(minus, el("output", "", item.count), plus);
    area.append(count, el("div", "lv-count-label", "Today"));
  } else if (item.tool === "check") {
    const tasks = el("div", "lv-tasks");
    for (const x of item.tasks) {
      const row = button("lv-task", "", () => onTap("toggle", x.index));
      row.setAttribute("aria-pressed", String(x.done));
      const check = el("span", "lv-check", x.done ? "✓" : "");
      check.setAttribute("aria-hidden", "true");
      row.append(check, el("span", "", x.text));
      tasks.append(row);
    }
    area.append(tasks, el("p", "lv-total", item.detail));
  } else if (item.tool === "windows" || item.tool === "summary") {
    area.append(el("p", "lv-summary", item.text));
  }
  if (item.rows.length) {
    const feeds = el("dl", "lv-feeds");
    for (const f of item.rows) {
      const row = el("div", "lv-feed");
      row.dataset.status = f.status;
      const title = el("dt", "", f.name);
      title.append(el("small", "", states[f.status] || "Unknown"));
      row.append(title, el("dd", "", f.summary));
      feeds.append(row);
    }
    area.append(feeds);
  }
  if (item.changedAt) {
    const time = new Date(item.changedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    area.append(el("p", "lv-total", "Updated at " + time));
  }
  return area;
}

// No new route in the applet host. The dialog is a local view of the same
// shared progress on every screen. A due timer always gets the wall back.
export function libraryPanel({ state, call, show, disconnected }) {
  const dlg = el("dialog", "lv-dialog");
  dlg.setAttribute("aria-label", "My applets");
  document.body.append(dlg);
  let selected = null,
    last = "",
    pending = false,
    warning = "";
  // The catalog may have just installed this applet on this same screen.
  let requested = new URLSearchParams(location.search).get("library");
  function draw() {
    if (requested && state()?.library) {
      const id = requested;
      requested = null;
      const url = new URL(location.href);
      url.searchParams.delete("library");
      history.replaceState(history.state, "", url);
      if (state().library.cards.some((c) => c.id === id) && !state().focus) return open(id);
    }
    if (!dlg.open) return;
    const current = state();
    if (!current || current.alerts?.length) {
      dlg.close();
      return;
    }
    const list = current.library?.cards || [];
    const offline = disconnected();
    const item = list.find((x) => x.id === selected);
    const marker = JSON.stringify([selected, item ?? list, pending, warning, offline]);
    if (marker === last) return;
    last = marker;
    const scroll = dlg.scrollTop;
    const focus = [...dlg.querySelectorAll("button")].indexOf(document.activeElement);
    const nav = el("nav", "lv-bar");
    if (item) nav.append(button("lv-nav", "‹ My applets", () => open()));
    else nav.append(el("h2", "lv-title", "My applets"));
    nav.append(button("lv-nav", "Done", () => dlg.close()));
    dlg.replaceChildren(nav);
    if (offline) {
      dlg.append(
        el("p", "lv-warning lv-offline", "Reconnecting to Meadow. Your saved progress will return when the screen reconnects.")
      );
      return;
    }
    if (item) {
      const card = present(item, async (op, index) => {
        if (pending) return;
        pending = true;
        warning = "";
        try {
          await call("library.tap", { id: item.id, op, index, day: item.day, revision: item.revision });
        } catch (e) {
          warning = e.message;
        } finally {
          pending = false;
          draw();
        }
      });
      if (show) {
        const b = button("lv-show", "Show on the wall", async () => {
          if (pending) return;
          try {
            await show("library-" + item.id);
            dlg.close();
          } catch (e) {
            warning = e.message;
            draw();
          }
        });
        card.append(b);
      }
      dlg.append(card);
    } else {
      const links = el("div", "lv-list");
      for (const x of list) {
        const b = button("lv-choice", "", () => open(x.id));
        b.dataset.library = x.id;
        b.append(el("strong", "", x.title), el("small", "", x.detail));
        links.append(b);
      }
      if (!list.length) links.append(el("p", "lv-total", "Add a daily routine, a counter or a custom view."));
      const href = el("a", "lv-show", "Browse the catalog");
      href.href = "/catalog";
      href.target = "_blank";
      href.rel = "noopener";
      links.append(href);
      dlg.append(links);
    }
    if (warning) {
      const line = el("p", "lv-warning", warning);
      line.setAttribute("role", "alert");
      dlg.append(line);
    }
    if (focus >= 0) dlg.querySelectorAll("button")[focus]?.focus({ preventScroll: true });
    dlg.scrollTop = scroll;
  }
  function open(id = null) {
    if (state()?.alerts?.length) return;
    selected = id;
    warning = "";
    last = "";
    if (!dlg.open) dlg.showModal();
    draw();
    dlg.scrollTop = 0;
    dlg.querySelector("button")?.focus({ preventScroll: true });
  }
  dlg.addEventListener("close", () => {
    dlg.replaceChildren();
    last = "";
  });
  return { open, draw, close: () => dlg.close(), visible: () => dlg.open };
}
