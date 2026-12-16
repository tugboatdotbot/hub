// The applet's check: a private Meadow, a wall at 1080 x 1920 and a paired phone at 390 x 844, in a hidden browser.
// It checks its own folder, whatever that folder is called, so it comes with the folder when you copy it.
//
//   node src/extensions/applets/<id>/check.e2e.mjs
//
// It prints PASS or FAIL for each check, then where the pictures are: previews/v0.1/<id>/ when every check passes,
// a temp folder when one fails. Look at every picture.

import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck, OS } from "../../../../tests/harness.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const id = basename(here); // the applet's id is its folder's name
// The private Meadow reads a copy of src/extensions with this folder in it, as applets/<id>.
const ext = mkdtempSync(join(tmpdir(), `meadow-${id}-ext-`));
cpSync(join(OS, "extensions"), ext, { recursive: true });
cpSync(here, join(ext, "applets", id), { recursive: true });

const result = await runCheck({ id, exit: false, brain: { args: ["--extensions", ext] } }, async (t) => {
  const { check } = t;
  const wall = await t.openWall();
  await t.setTime(10, 0); // daytime on the test clock (10 PM to 6 AM is quiet: only the painting shows)
  const list = async () => (await t.call("records.list", { kind: "thing" }, { as: `applet:${id}` })).records;

  // Something saved before anyone opens it: put in directly, as the applet would.
  await t.call("records.add", { kind: "thing", id: "t1", data: { text: "Toothbrush", packed: false } }, { as: `applet:${id}` });
  await t.openApplet(id); // touch the painting, tap the applet's button on Today
  const app = t.applet();
  check("the wall shows a saved thing", await app.getByRole("checkbox", { name: "Toothbrush" }).waitFor({ timeout: 5000 }).then(() => true, () => false));
  const ownBack = await app.getByRole("button", { name: /^(‹|back|close|cancel|done)/i }).count();
  check("no back or close button of its own: the wall's bar has one", ownBack === 0 && (await wall.locator("#home").textContent()) === "‹ Today");
  await t.shot("wall");

  // A phone, paired; the applet at /a/<id> under the phone's own bar. What it adds shows on the wall.
  const phone = await t.openPhone();
  await phone.goto(new URL(`a/${id}`, t.brain.phoneUrl).href);
  const papp = t.applet(phone);
  await papp.locator("html[data-ready]").waitFor({ state: "attached", timeout: 10_000 });
  await papp.locator("meadow-field input").fill("Socks");
  await papp.locator("meadow-field input").press("Enter");
  check("typed on the phone, it shows on the wall", await app.getByRole("checkbox", { name: "Socks" }).waitFor({ timeout: 5000 }).then(() => true, () => false));
  await t.shot("phone", phone);

  // Tick on the wall; clear; Undo in the wall's own bar.
  await app.getByRole("checkbox", { name: "Socks" }).click();
  await papp.getByRole("checkbox", { name: "Socks", checked: true }).waitFor({ timeout: 5000 });
  await app.getByRole("button", { name: "Clear packed" }).click();
  const offered = await t.waitFor(() => !document.getElementById("undo").hidden, null, 5000);
  await t.shot("wall-undo");
  await wall.click("#undo-btn");
  const back = await app.getByRole("checkbox", { name: "Socks" }).waitFor({ timeout: 5000 }).then(() => true, () => false);
  check("tick, clear, and Undo in the wall's bar brings it back", offered && back && (await list()).length === 2);

  // Today: one line, from what the applet handed in.
  await t.home();
  await t.tapPainting();
  const line = wall.locator(`#today-board [data-card="${id}.left"]`);
  check("Today says what's left", /1 thing left to pack/.test(await line.innerText({ timeout: 5000 }).catch(() => "")));
  await t.shot("today");

  // The painting, from 6:00 PM. On the painting a card is one button that opens the applet.
  await t.home();
  await t.setTime(18, 0);
  const signal = await t.waitFor((s) => window.__shell.state().signals[s]?.level === "today", `${id}.left`, 10_000);
  await t.call("wall.show", { slide: "family" }); // don't wait for the slide's turn (it throws if no applet card is on)
  const card = wall.locator(`#cards [data-card="${id}.left"]`);
  const seen = await card.waitFor({ timeout: 5000 }).then(() => true, () => false);
  await t.shot("painting");
  if (seen) await card.click();
  check("at 6:00 PM the card is on the painting, and a touch opens the applet", signal && seen && (await t.waitFor((x) => window.__shell.state().focus === x, id, 5000)));
  await t.home();

  // A restart keeps everything.
  await t.brain.restart();
  await t.openWall();
  await t.openApplet(id);
  check("after a restart everything is still there", await t.applet().getByRole("checkbox", { name: "Socks" }).waitFor({ timeout: 5000 }).then(() => true, () => false));

  // A refused request shows as a 4xx line; the restart breaks the live stream for a moment. Neither counts.
  const errors = t.errors.filter((e) => !/status of 4\d\d|ERR_CONNECTION_RESET|ERR_CONNECTION_REFUSED|ERR_INCOMPLETE_CHUNKED_ENCODING/.test(e));
  check("no errors on the wall or the phone", errors.length === 0, errors.slice(0, 3).join(" | "));
});

rmSync(ext, { recursive: true, force: true });
console.log(`Pictures: ${result.dir}`);
process.exit(result.ok ? 0 : 1);
