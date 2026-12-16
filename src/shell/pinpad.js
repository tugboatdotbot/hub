// The grown-ups' number pad, for Meadow's own pages (the wall, the phone's home, settings). The page must link
// /kit/tokens.css and /kit/widgets.css, and /shell/pinpad.css. The pad itself is the kit's <meadow-pin>.
//
//   if (await askPin(call)) …           the lock is open now (lock.unlock answered yes)
//   const pin = await enterPin("Choose a PIN")   four digits, or null if cancelled (for setting a PIN)

import "/kit/pin.js";

let showing = null;

// Settings, Hub and its editors use a native dialog so the keyboard
// stays in the number pad. The scaled wall keeps its existing layer.
function overlay(heading, onEnter, hint = "", modal = document.body.hasAttribute("data-settings")) {
  const box = document.createElement(modal ? "dialog" : "div");
  box.className = "pinpad";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", heading);
  const panel = document.createElement("div");
  panel.className = "pinpad-panel";
  const pad = document.createElement("meadow-pin");
  pad.setAttribute("heading", heading);
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "pinpad-cancel";
  cancel.textContent = "Cancel";
  if (hint) {
    const note = document.createElement("p");
    note.id = "pin-hint";
    note.textContent = hint;
    box.setAttribute("aria-describedby", note.id);
    panel.append(note);
  }
  panel.append(pad, cancel);
  box.append(panel);
  pad.addEventListener("enter", (e) => onEnter(e.detail.pin, pad));
  const hidden = () => { if (document.hidden) cancel.click(); };
  const mount = (root) => {
    root.append(box);
    if (!modal) return;
    box.dataset.layout = "phone";
    box.addEventListener("cancel", e => { e.preventDefault(); cancel.click(); });
    document.addEventListener("visibilitychange", hidden);
    // The kit draws fresh keys after a tap. Keep focus in the dialog and
    // support a physical keyboard without a plain-text PIN input.
    panel.tabIndex = -1;
    box.addEventListener("keydown", e => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const key = /^\d$/.test(e.key) ? e.key : e.key === "Backspace" ? "Delete" : "";
      if (!key) return;
      e.preventDefault();
      if (!e.repeat) Array.from(pad.querySelectorAll(".key")).find(b => b.textContent === key)?.click();
    });
    pad.addEventListener("click", () => {
      if (box.open) panel.focus({ preventScroll: true });
    });
    box.showModal();
    panel.focus({ preventScroll: true });
    box.scrollTop = 0;
  };
  const remove = () => {
    if (modal) {
      document.removeEventListener("visibilitychange", hidden);
      box.close();
    }
    box.remove();
  };
  return { mount, remove, cancel };
}

/** Ask for four digits and hand them back (null if cancelled). Nothing is sent anywhere. */
export function enterPin(heading, root = document.body, hint = "", modal) {
  return new Promise((done) => {
    const o = overlay(heading, (pin) => { o.remove(); done(pin); }, hint, modal);
    o.cancel.addEventListener("click", () => { o.remove(); done(null); });
    o.mount(root);
  });
}

/** Show the pad until the brain says the lock is open (true) or the person cancels (false). */
export function askPin(call, { heading = "Grown-ups only", root = document.body, modal } = {}) {
  if (showing) return showing;
  showing = new Promise((done) => {
    let finished = false;
    const finish = (ok) => {
      if (finished) return;
      finished = true;
      o.remove();
      showing = null;
      done(ok);
    };
    let checking = false;
    const o = overlay(heading, async (pin, pad) => {
      if (finished || checking) return;
      checking = true;
      try {
        await call("lock.unlock", { pin });
        // A correct answer can arrive after Escape or the tab was hidden.
        // Cancel the opening too, without retrying the protected action.
        if (finished) { await call("lock.close", {}); return; }
        finish(true);
      } catch (e) {
        checking = false;
        if (!finished) pad.wrong(e.message); // "That's not it." or, after five tries, how long to wait
      }
    }, "", modal);
    o.cancel.addEventListener("click", () => finish(false));
    o.mount(root);
  });
  return showing;
}

/**
 * Ask the brain; if it says the grown-ups' PIN is needed, show the pad and ask once more.
 * A child's phone gets the brain's own words ("Ask a grown-up.") as the error.
 */
export async function callWithPin(call, method, params, opts) {
  try {
    return await call(method, params);
  } catch (e) {
    if (e.code !== "pin" || !(await askPin(call, opts))) throw e;
    return call(method, params);
  }
}
