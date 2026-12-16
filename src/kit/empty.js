// <meadow-empty heading="No chores yet" text="..." action="Add a chore"> — an empty screen is a welcome, not a
// blank: what goes here, and the one way to start.
//   heading, text
//   action   the words on the one button (a verb). Left out, there is no button.
//   icon     one of the kit's icons, drawn above the heading (default "leaf")
//   connect  for a screen whose way to start is on a phone: on the wall, a "Connect a phone" button under the
//            words opens the wall's code to scan (<meadow-connect>). On a phone it adds nothing.
// Tells you: action

import { Widget, h } from "./base.js";
import "./connect.js";
import { icon } from "./icons.js";

class MeadowEmpty extends Widget {
  static takes = { heading: "text", text: "text", action: "text", icon: "text", connect: "flag" };
  render() {
    this.replaceChildren(
      h("span", { class: "art" }, icon(this.icon || "leaf")),
      h("h2", {}, this.heading),
      this.text ? h("p", { class: "quiet" }, this.text) : null,
      this.action ? h("button", { type: "button", class: "primary", onclick: () => this.tell("action", {}) }, this.action) : null,
      this.connect && this.layout === "wall" ? h("meadow-connect", {}) : null);
  }
}
MeadowEmpty.define("meadow-empty");
