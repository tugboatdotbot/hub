// <meadow-field label="Add to Shopping"> — a line of text to type.
//   label, value, placeholder
//   maxlength   the most letters (default 80)
//   address     no longer shown (it was a bare address and port to type by hand); kept so older pages don't break
// Tells you: input, detail { value } as it's typed · enter, detail { value } when Enter is pressed
// On the wall this widget doesn't offer typing: the wall has no keyboard. It shows one quiet line instead,
// "To type, open Meadow on a phone", with a "Connect a phone" button that opens the wall's code to scan
// (<meadow-connect>). That is the whole of the no-typing rule, in one place.

import { Widget, h } from "./base.js";
import "./connect.js";

let made = 0;

class MeadowField extends Widget {
  static takes = { label: "text", value: "text", placeholder: "text", maxlength: "number", address: "text" };
  #input;
  #mode;

  render() {
    if (this.layout === "wall") {
      this.#mode = "wall"; this.#input = null;
      this.replaceChildren(h("meadow-connect", { class: "no-typing", text: "To type, open Meadow on a phone" }));
      return;
    }
    if (this.#mode !== "phone" || !this.#input?.isConnected) {
      const id = `meadow-field-${++made}`;
      this.#input = h("input", { id, type: "text", autocomplete: "off", enterKeyHint: "done",
        oninput: (e) => { e.stopPropagation(); this.tell("input", { value: this.#input.value }); },
        onchange: (e) => e.stopPropagation(),
        onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); this.tell("enter", { value: this.#input.value }); } } });
      this.#mode = "phone";
      this.replaceChildren(h("label", { for: id }, ""), this.#input);
    }
    this.querySelector("label").textContent = this.label;
    this.#input.placeholder = this.placeholder;
    this.#input.maxLength = this.maxlength ?? 80;
    const value = this.getAttribute("value");
    if (value != null && value !== this.#input.value && document.activeElement !== this.#input) this.#input.value = value;
  }
  /** What's typed now. */
  get text() { return this.#input ? this.#input.value : this.getAttribute("value") ?? ""; }
  clear() { if (this.#input) this.#input.value = ""; this.removeAttribute("value"); }
  focus() { this.#input?.focus(); }
}
MeadowField.define("meadow-field");

// field.value is what's typed now; setting it changes the line.
Object.defineProperty(MeadowField.prototype, "value", {
  get() { return this.text; },
  set(v) { if (v == null || v === "") this.clear(); else { this.setAttribute("value", String(v)); const i = this.querySelector("input"); if (i) i.value = String(v); } },
  configurable: true,
});
