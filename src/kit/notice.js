// <meadow-notice>Updated 2 hours ago</meadow-notice> — a quiet line about the state of things.
//   tone   "quiet" (default) · "good" · "wrong". "wrong" uses the warning color, which is only for something
//          wrong; say what happened and what to do: "Couldn't reach your calendar since 2 PM. Showing what
//          was saved."
// The words go inside the tag (or set .text).

import { Widget, h } from "./base.js";
import { icon } from "./icons.js";

const ICON = { quiet: "info", good: "check", wrong: "warn" };

class MeadowNotice extends Widget {
  static takes = { tone: "text", text: "text" };
  #words;
  build() {
    this.#words = h("span", { class: "words" }, [...this.childNodes]);
    this.append(this.#words);
  }
  render() {
    const tone = ICON[this.tone] ? this.tone : "quiet";
    this.dataset.tone = tone;
    this.setAttribute("role", tone === "wrong" ? "alert" : "status");
    if (this.hasAttribute("text")) this.#words.textContent = this.text;
    this.querySelector(":scope > .icon")?.remove();
    this.prepend(icon(ICON[tone]));
  }
}
MeadowNotice.define("meadow-notice");
