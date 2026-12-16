// <meadow-sheet heading="Who did it?"> — a panel that rises over the screen for adding or changing one thing.
// It is the deepest place there is: a sheet never opens another sheet, and a picker opens inside it.
//   open      shown or not. Set it (sheet.open = true) or use the attribute.
//   heading   the question or the thing's name
//   eyebrow   a small line above the heading ("Bins out")
//   inline    drawn in place, inside a picture of a screen (the gallery). It doesn't hold the keyboard.
// What you put inside is the sheet's body. Buttons marked slot="actions" go in a row at the bottom, the main
// one last; a button marked data-close closes the sheet when tapped. With no actions given, the sheet has one
// button, Cancel.
// Tells you: close, detail { reason } — "button", "outside" (a tap on the dimmed screen), "back" or "escape".
// The sheet is closed already when you hear it; nothing is saved by the sheet itself.
//
// It is built on the browser's own <dialog>, shown with showModal(): while a sheet is open the keyboard (Tab,
// a screen reader) can't reach the page behind it, and when it closes the keyboard goes back to the button that
// opened it. A sheet opened from inside another, which then closes, hands that button on.
//
// Back: the screen's one back button belongs to the host, not the applet. The host sends the page
// { type: "meadow:back" } (or the page fires a `meadow-back` event on window); the open sheet closes and the
// event is marked handled (preventDefault). While a sheet is open the page tells its host
// { type: "meadow:sheet", open: true }, and { open: false } when it closes.

import { Widget, h } from "./base.js";

const openSheets = new Set();

/** Close the sheet that is open, if one is. True when one was. The host's back button calls this first. */
export function closeSheet(reason = "back") {
  const top = [...openSheets].pop();
  if (!top) return false;
  top.close(reason);
  return true;
}

addEventListener("message", (e) => { if (e.source === parent && e.data?.type === "meadow:back") closeSheet("back"); });
addEventListener("meadow-back", (e) => { if (closeSheet("back")) e.preventDefault(); });
addEventListener("keydown", (e) => { if (e.key === "Escape" && closeSheet("escape")) e.preventDefault(); });

/** Can the keyboard go to this element now? */
function reachable(el) {
  return el instanceof HTMLElement && el.isConnected && !el.closest("[inert], meadow-sheet:not(.shown)") && el.getClientRects().length > 0;
}

class MeadowSheet extends Widget {
  static takes = { open: "flag", heading: "text", eyebrow: "text", inline: "flag" };
  #parts;
  #shown = false;
  /** Where the keyboard goes back to when this sheet closes. */
  opener = null;

  build() {
    const given = [...this.childNodes];
    const actions = given.filter((n) => n.nodeType === 1 && n.getAttribute("slot") === "actions");
    const body = h("div", { class: "body" }, given.filter((n) => !actions.includes(n)));
    const foot = h("div", { class: "actions" }, actions.length ? actions : h("button", { type: "button", dataset: { close: "" } }, "Cancel"));
    const eyebrow = h("p", { class: "eyebrow" }), heading = h("h2", { tabIndex: -1 });
    const panel = h("div", { class: "panel" }, eyebrow, heading, body, foot);
    const shade = h("div", { class: "shade", onclick: () => this.close("outside") });
    const dialog = h("dialog", {}, shade, panel);
    // Escape, as the browser sees it: the sheet closes itself, with its sinking and its close event.
    dialog.addEventListener("cancel", (e) => { e.preventDefault(); this.close("escape"); });
    // Closed by the browser without asking (it may skip `cancel`): say so all the same.
    dialog.addEventListener("close", () => { if (this.open && !dialog.open) this.close("escape"); });
    this.#parts = { eyebrow, heading, body, foot, panel, dialog };
    this.replaceChildren(dialog);
    this.addEventListener("click", (e) => { if (e.target.closest?.("[data-close]") && this.contains(e.target)) this.close("button"); });
  }

  /** Where to put things made later: sheet.body.append(...). */
  get body() { return this.#parts?.body; }
  get actions() { return this.#parts?.foot; }

  render() {
    const { eyebrow, heading, dialog } = this.#parts;
    eyebrow.textContent = this.eyebrow;
    eyebrow.hidden = !this.eyebrow;
    heading.textContent = this.heading;
    dialog.setAttribute("aria-label", this.heading || "Details");
    if (this.open === this.#shown) return;
    this.#shown = this.open;
    if (this.open) this.#rise();
    else this.#sink();
    if (parent !== window) parent.postMessage({ type: "meadow:sheet", open: openSheets.size > 0 }, "*");
  }

  #rise() {
    const { heading, dialog } = this.#parts;
    const was = document.activeElement;
    this.opener = was && was !== document.body && !this.contains(was) ? was : null;
    openSheets.add(this);
    this.classList.add("shown");
    // A sealed frame may only take the focus after a tap or a key. A sheet shown without one (as a page loads, or
    // when the brain's answer comes) opens without taking it, and holds the keyboard from the first tap or key on.
    const tapped = navigator.userActivation?.isActive !== false;
    if (this.inline) { dialog.setAttribute("open", ""); if (tapped) heading.focus({ preventScroll: true }); return; }
    if (!tapped) {
      this.#open(() => dialog.setAttribute("open", ""));
      const hold = () => { removeEventListener("pointerdown", hold, true); removeEventListener("keydown", hold, true); this.#holdKeyboard(); };
      addEventListener("pointerdown", hold, true);
      addEventListener("keydown", hold, true);
      return;
    } else this.#open(() => dialog.showModal());
    heading.focus({ preventScroll: true });
  }

  #open(how) {
    try { how(); } catch { this.#parts.dialog.setAttribute("open", ""); } // a browser without <dialog>: shown all the same
  }

  /** From open to open and holding the keyboard, without a word to the page. */
  #holdKeyboard() {
    const { dialog, heading } = this.#parts;
    if (!this.open || !dialog.open || dialog.matches(":modal")) return;
    dialog.close();
    this.#open(() => dialog.showModal());
    if (!this.contains(document.activeElement)) heading.focus({ preventScroll: true });
  }

  #sink() {
    const { dialog } = this.#parts;
    openSheets.delete(this);
    this.classList.remove("shown");
    // A sheet opened from inside this one now goes back to this one's opener.
    for (const other of openSheets) if (other.opener && this.contains(other.opener)) other.opener = this.opener;
    const hadFocus = this.contains(document.activeElement);
    // The dialog leaves at once, so the page behind can be reached again; the panel still sinks (it stays drawn).
    if (dialog.open) dialog.close();
    const top = [...openSheets].pop();
    if (top) { if (!top.contains(document.activeElement)) top.#parts.heading.focus({ preventScroll: true }); return; }
    if (reachable(this.opener)) this.opener.focus({ preventScroll: true });
    else if (hadFocus || this.contains(document.activeElement)) document.activeElement?.blur?.();
    this.opener = null;
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    if (!openSheets.delete(this)) return;
    this.#shown = false;
    this.classList.remove("shown");
    if (parent !== window) parent.postMessage({ type: "meadow:sheet", open: openSheets.size > 0 }, "*");
  }

  show() { this.open = true; }
  close(reason = "button") {
    if (!this.open) return;
    this.open = false;
    this.draw();
    this.tell("close", { reason });
  }
}
MeadowSheet.define("meadow-sheet");
