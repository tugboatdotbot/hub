// <meadow-connect text="To type, open Meadow on a phone"> — how a wall screen sends someone to a phone, said one way.
//   text   what the phone is for, in a few words. Left out, there is only the button (an empty screen has said it).
// On the wall: the words, and a "Connect a phone" button. The button asks the wall to show its own Connect a phone
// screen (the code to scan), the same one Today's button opens. It is the one screen an applet can ask for.
// On a phone it shows nothing: that person already has a phone in hand.
// If the wall can't show the screen (phones are switched off), only the words show.
// <meadow-field> uses it on the wall, and <meadow-empty connect> under an empty screen's words. Never a bare
// address and port. The look is in one place: `meadow-connect` in widgets.css (the button is the kit's "soft" one).

import { Widget, h } from "./base.js";
import { icon } from "./icons.js";

export const CONNECT_BUTTON = "Connect a phone";

/** Can this page ask for the screen? A page on its own (the gallery) shows the button; under a host, the host says. */
function canAsk() {
  const M = globalThis.Meadow;
  return M ? M.canConnect === true : true;
}

class MeadowConnect extends Widget {
  static takes = { text: "text" };
  render() {
    const button = this.layout === "wall" && canAsk();
    const words = this.layout === "wall" && this.text;
    this.hidden = !button && !words;
    this.replaceChildren(
      words ? h("p", { class: "words" }, icon("phone"), h("span", {}, this.text)) : null,
      button ? h("button", { type: "button", class: "soft", onclick: () => this.ask() }, CONNECT_BUTTON) : null);
  }
  ask() {
    const M = globalThis.Meadow;
    if (typeof M?.connectPhone === "function") M.connectPhone();
    else if (parent !== window) parent.postMessage({ type: "meadow:connect" }, "*");
  }
}
MeadowConnect.define("meadow-connect");
