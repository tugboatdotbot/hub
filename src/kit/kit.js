// Meadow's widget kit. A page uses it with two lines:
//
//   <link rel="stylesheet" href="/kit/kit.css">
//   <script type="module" src="/kit/kit.js"></script>
//
// This file loads every widget, tells the page which layout it is in (data-layout="wall" or "phone" on
// <html>) and gives the widgets the household's people. It works inside an applet's sealed frame.

import { setPeople, getPeople, findPerson, colorOf, dayLabel, timeLabel, today } from "./base.js";
import { icon, ICONS } from "./icons.js";
import "./person.js";
import "./people.js";
import "./tabs.js";
import "./checklist.js";
import "./agenda.js";
import "./week.js";
import "./month.js";
import "./progress.js";
import { closeSheet } from "./sheet.js";
import "./field.js";
import "./day.js";
import "./time.js";
import { repeatText } from "./repeat.js";
import "./swatches.js";
import "./connect.js";
import "./empty.js";
import "./notice.js";
import "./stars.js";
import "./qr.js";
import "./pin.js";

const root = document.documentElement;

/** "wall" or "phone". The host says which (Meadow.layout); a page on its own can say ?layout=phone. */
export function setLayout(layout) {
  const next = layout === "phone" ? "phone" : "wall";
  if (root.dataset.layout === next) return;
  root.dataset.layout = next;
  document.dispatchEvent(new CustomEvent("meadow-people")); // widgets that differ by layout draw again
}
function guessLayout() {
  const M = globalThis.Meadow;
  if (M?.layout === "wall" || M?.layout === "phone") return M.layout;
  const asked = new URLSearchParams(location.search).get("layout");
  if (asked === "wall" || asked === "phone") return asked;
  return root.dataset.layout || (innerWidth && innerWidth <= 600 ? "phone" : "wall");
}
setLayout(guessLayout());

/**
 * The night set of colors (tokens.css), at once. Inside an applet, applet-client.js turns it on and off by itself when
 * the wall says it's night (with a fade); this is for pages on their own, like the gallery, and ?night=1.
 */
export function setNight(on) { root.toggleAttribute("data-night", Boolean(on)); }
if (new URLSearchParams(location.search).get("night") === "1") setNight(true);

// People come from the page's host. Meadow.people() may answer at once or later; either is fine.
function learnPeople(list) { if (Array.isArray(list)) setPeople(list); }
function askPeople() {
  const M = globalThis.Meadow;
  if (!M) return;
  try {
    if (typeof M.people === "function") Promise.resolve(M.people()).then(learnPeople, () => {});
    else if (Array.isArray(M.people)) learnPeople(M.people);
  } catch { /* an applet that doesn't read people has none */ }
}
askPeople();
let couldConnect = globalThis.Meadow?.canConnect === true;
try {
  globalThis.Meadow?.onState?.((s) => {
    // The wall says with its state whether it can show "Connect a phone": <meadow-connect> draws again when that changes.
    const can = globalThis.Meadow.canConnect === true;
    if (can !== couldConnect) { couldConnect = can; document.dispatchEvent(new CustomEvent("meadow-people")); }
    if (s?.layout) setLayout(s.layout);
    else if (globalThis.Meadow.layout) setLayout(globalThis.Meadow.layout);
    const list = s?.people ?? s?.slices?.people;
    if (Array.isArray(list)) learnPeople(list); else if (!getPeople().length) askPeople();
  });
} catch { /* no host: a page on its own, like the gallery */ }

export { setPeople, getPeople, findPerson, colorOf, dayLabel, timeLabel, today, icon, ICONS, closeSheet, repeatText };
/** For pages that don't use modules: window.MeadowKit.setPeople(...), MeadowKit.icon("check"). */
globalThis.MeadowKit = { setLayout, setNight, setPeople, getPeople, findPerson, colorOf, dayLabel, timeLabel, today, icon, closeSheet, repeatText };
