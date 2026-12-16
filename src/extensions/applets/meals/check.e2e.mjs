// Meals' check: a private Meadow, a wall at 1080 x 1920 and a paired phone at 390 x 844, in a hidden browser.
// It checks its own folder, whatever that folder is called, so it comes with the folder when you copy it.
//
//   node src/extensions/applets/meals/check.e2e.mjs
//
// It prints PASS or FAIL for each check, then where the pictures are (previews/v0.1/<id>/). Look at every picture.

import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck, OS, JPEG, OUTPUT } from "../../../../tests/harness.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const id = basename(here); // the applet's id is its folder's name
// The private Meadow reads a copy of src/extensions with this folder in it, as applets/<id>.
const ext = mkdtempSync(join(tmpdir(), `meadow-${id}-ext-`));
cpSync(join(OS, "extensions"), ext, { recursive: true });
cpSync(here, join(ext, "applets", id), { recursive: true });

const shots = join(OUTPUT, "previews", "v0.1", id);
const found = (locator, ms = 5000) => locator.waitFor({ timeout: ms }).then(() => true, () => false);
const settle = (page) => page.waitForTimeout(500); // a sheet rises and falls in a moment; only for pictures
/** Ask again (up to three seconds) until the answer passes `ok`; gives the last answer. */
const until = async (ask, ok) => { let v; for (let i = 0; i < 20; i++) { v = await ask(); if (ok(v)) break; await new Promise((r) => setTimeout(r, 150)); } return v; };

const result = await runCheck({ id, exit: false, shots, brain: { args: ["--extensions", ext] } }, async (t) => {
  const { check } = t;
  const wall = await t.openWall();
  await t.setTime(10, 0); // daytime on the test clock (10 PM to 6 AM is quiet: only the painting shows)
  const as = { as: `applet:${id}` };
  const signalLevel = async () => (await t.state()).signals[`${id}.tonight`]?.level ?? null;

  // A new household: no meals yet. The week is there, and tapping a day says how to start.
  await t.openApplet(id); // touch the painting, tap the applet's button on Today
  const app = t.applet();
  await app.locator("html[data-ready]").waitFor({ state: "attached", timeout: 10_000 });
  const days = app.locator(".week .day");
  check("the wall shows seven days, tonight first and large", (await days.count()) === 7 && /Tonight/.test(await days.first().innerText()));
  const ownBack = await app.getByRole("button", { name: /^(‹|back|close|cancel|done)/i }).count();
  check("no back or close button of its own: the wall's bar has one", ownBack === 0 && (await wall.locator("#home").textContent()) === "‹ Today");
  await t.shot("wall-new-household");
  const quietLine = await wall.screenshot(JPEG); // for previews/v0.1/connect/
  await days.first().click();
  check("with no meals yet, a day's sheet says how to start", await found(app.locator("meadow-sheet#pick meadow-empty")));
  const noMeals = [(await app.locator("meadow-sheet#pick meadow-empty").innerText()).replace(/\s+/g, " "), (await app.locator("#field").innerText()).replace(/\s+/g, " ")];
  check("with a Connect a phone button, in the sheet and on the wall's quiet line, never a bare address", noMeals.every((w) => /Connect a phone/.test(w) && !/:\d{4}|\d+\.\d+\.\d+/.test(w)), noMeals.join(" | "));
  await settle(wall);
  await t.shot("wall-pick-no-meals");
  // Touching that button opens the wall's own Connect a phone screen, over the applet; Done returns to the applet.
  const connectShots = [["1-quiet-line-with-button", quietLine], ["2-empty-with-button", await wall.screenshot(JPEG)]];
  await app.locator("meadow-sheet#pick meadow-connect button").click();
  const connectOpen = await t.waitFor(() => !document.getElementById("connect").hidden && Boolean(document.querySelector("#connect-code meadow-qr")), null, 5000);
  const connectSays = (await wall.locator("#connect .panel").innerText()).replace(/\s+/g, " ");
  check("touching Connect a phone in the applet opens the wall's Connect a phone screen: the code to scan, the address and six digits",
    connectOpen && connectSays.includes(`:${t.brain.lanPort}`) && /\d{3} \d{3}/.test(connectSays) && (await t.state()).focus === id, connectSays);
  await settle(wall);
  connectShots.push(["3-connect-screen", await wall.screenshot(JPEG)]);
  await wall.click("#connect-done");
  const backInApplet = await t.waitFor(() => document.getElementById("connect").hidden, null, 5000) && (await t.state()).focus === id && await found(app.locator("meadow-sheet#pick meadow-empty"));
  check("Done closes that screen: the applet and its sheet are still there", backInApplet);
  // An applet nobody is looking at can't open it: the same message from a page kept warm does nothing.
  const fromHidden = await wall.evaluate(async () => {
    const f = document.createElement("iframe");
    f.setAttribute("sandbox", "allow-scripts");
    f.srcdoc = "<script>parent.postMessage({ type: 'meadow:connect' }, '*')</" + "script>";
    document.body.append(f);
    await new Promise((ok) => setTimeout(ok, 400));
    f.remove();
    return document.getElementById("connect").hidden;
  });
  check("a frame that isn't the applet on screen can't open it", fromHidden);
  if (connectOpen && backInApplet) {
    const dir = join(OUTPUT, "previews", "v0.1", "connect");
    mkdirSync(dir, { recursive: true });
    for (const [name, bytes] of connectShots) writeFileSync(join(dir, `${name}.jpg`), bytes);
  }
  // A new household can start with common dinners in one tap, on the wall too; Undo takes them all off again.
  await app.locator("meadow-sheet#pick meadow-empty button.primary").click();
  const starters = await found(app.getByRole("button", { name: "Leftovers", exact: true }));
  const startersSaved = await until(async () => (await t.call("records.list", { kind: "meal" }, as)).records.length, (n) => n === 12);
  await settle(wall);
  await t.shot("wall-pick-starters");
  const startersOffered = await t.waitFor(() => !document.getElementById("undo").hidden, null, 5000);
  await wall.click("#undo-btn");
  const startersGone = await found(app.locator("meadow-sheet#pick meadow-empty"));
  check("with no meals, one tap on the wall adds a dozen common dinners, and Undo takes them off", starters && startersSaved === 12 && startersOffered && startersGone,
    `chips ${starters}, saved ${startersSaved}, Undo ${startersOffered}, gone ${startersGone}`);
  await app.getByRole("button", { name: "Cancel" }).click();

  // The household's meals, put in directly, as the applet would. The open page hears of them and draws them.
  for (const [mid, name] of [["m1", "Tacos"], ["m2", "Pasta"], ["m3", "Soup"], ["m4", "Shepherd's pie"]]) {
    await t.call("records.add", { kind: "meal", id: mid, data: { name } }, as);
  }
  await found(app.locator("#edit:not([hidden])"));

  // Tap tonight on the wall, pick Tacos.
  await days.first().click();
  await app.getByRole("button", { name: "Tacos", exact: true }).click();
  check("tap tonight on the wall, pick Tacos: tonight says Tacos, large", await found(app.locator(".day.tonight", { hasText: "Tacos" })));
  await settle(wall);
  await t.shot("wall");

  // A phone, paired; Meals at /a/<id> under the phone's own bar. It shows the same week.
  const phone = await t.openPhone();
  await phone.goto(new URL(`a/${id}`, t.brain.phoneUrl).href);
  const papp = t.applet(phone);
  await papp.locator("html[data-ready]").waitFor({ state: "attached", timeout: 10_000 });
  const pdays = papp.locator(".week .day");
  check("the phone shows tonight's Tacos", await found(papp.locator(".day.tonight", { hasText: "Tacos" })));
  check("on the phone there is no Connect a phone button", (await papp.locator("meadow-connect button").count()) === 0 && (await papp.locator("meadow-field input").count()) > 0);
  await t.shot("phone", phone);

  // On the phone: tap tomorrow and type a new meal in its sheet. The wall shows it for tomorrow.
  await pdays.nth(1).click();
  await papp.locator("meadow-sheet#pick meadow-field input").waitFor({ timeout: 5000 });
  await settle(phone);
  await t.shot("phone-pick", phone);
  await papp.locator("meadow-field input").fill("Fish pie");
  await papp.locator("meadow-field input").press("Enter");
  check("typed in tomorrow's sheet on the phone, the wall shows Fish pie tomorrow", await found(days.nth(1).filter({ hasText: "Fish pie" })));
  check("the phone's field is back under the week", await found(papp.locator("#field-home meadow-field")));

  // On the wall: change tomorrow to Pasta; the phone follows; Undo in the wall's bar puts Fish pie back on both.
  await days.nth(1).click();
  await app.getByRole("button", { name: "Pasta", exact: true }).waitFor({ timeout: 5000 });
  await settle(wall);
  await t.shot("wall-pick");
  await app.getByRole("button", { name: "Pasta", exact: true }).click();
  const followed = await found(pdays.nth(1).filter({ hasText: "Pasta" }));
  const offered = await t.waitFor(() => !document.getElementById("undo").hidden, null, 5000);
  await t.shot("wall-undo");
  await wall.click("#undo-btn");
  const back = await found(pdays.nth(1).filter({ hasText: "Fish pie" })) && await found(days.nth(1).filter({ hasText: "Fish pie" }));
  check("changed on the wall, the phone follows; Undo puts it back on both", followed && offered && back);

  // On the phone: add a meal under the week; the wall can pick it.
  await papp.locator("meadow-field input").fill("Risotto");
  await papp.locator("meadow-field input").press("Enter");
  await found(papp.locator("#added:not([hidden])"));
  await t.shot("phone-added", phone);
  await days.nth(2).click();
  check("a meal typed on the phone can be picked on the wall", await found(app.getByRole("button", { name: "Risotto", exact: true })));
  await app.getByRole("button", { name: "Cancel" }).click();

  // Today: one line all day. Before 4:00 PM it isn't on the painting.
  await t.home();
  await t.tapPainting();
  const line = wall.locator(`#today-board [data-card="${id}.tonight"]`);
  check("Today says what's for dinner tonight", /Tonight: Tacos/.test(await line.innerText({ timeout: 5000 }).catch(() => "")));
  await t.shot("today");
  // The family slide holds the applet cards; with none to show, the wall refuses it ("There's nothing to show …").
  const showFamily = () => t.call("wall.show", { slide: "family" }).then(() => true, () => false);
  await t.home();
  const shownAt10 = await showFamily();
  await t.shot("painting-10am");
  check("at 10:00 AM it isn't on the painting", (await signalLevel()) !== "today" && (!shownAt10 || (await wall.locator(`#cards [data-card="${id}.tonight"]`).count()) === 0));

  // The painting, from 4:00 PM. A touch opens Meals.
  await t.home();
  await t.setTime(16, 0);
  const rose = await t.waitFor((s) => window.__shell.state().signals[s]?.level === "today", `${id}.tonight`, 10_000);
  await t.call("wall.show", { slide: "family" }); // don't wait for the slide's turn
  const card = wall.locator(`#cards [data-card="${id}.tonight"]`);
  const seen = await found(card);
  const words = seen ? await card.innerText() : "";
  await t.shot("painting");
  if (seen) await card.click();
  check("at 4:00 PM the painting shows Tonight: Tacos, and a touch opens Meals", rose && /Tonight: Tacos/.test(words) && (await t.waitFor((x) => window.__shell.state().focus === x, id, 5000)));

  // Nothing planned tonight: no card.
  await t.applet().locator("html[data-ready]").waitFor({ state: "attached", timeout: 10_000 });
  await settle(wall); // the applet's frame is still rising: a tap now lands beside it
  await t.applet().locator(".day.tonight").click();
  await t.applet().getByRole("button", { name: "Clear tonight" }).click();
  const gone = await t.waitFor((s) => !window.__shell.state().signals[s], `${id}.tonight`, 10_000);
  await t.home();
  const shownEmpty = await showFamily();
  const noCard = gone && (!shownEmpty || (await wall.locator(`#cards [data-card="${id}.tonight"]`).count()) === 0);
  await t.shot("painting-nothing-planned");
  check("with nothing planned tonight, there is no card", noCard);
  await t.openApplet(id);
  await t.applet().locator(".day.tonight").click();
  await t.applet().getByRole("button", { name: "Tacos", exact: true }).click();
  check("planned again, the card comes back", await t.waitFor((s) => window.__shell.state().signals[s]?.level === "today", `${id}.tonight`, 10_000));

  // After 7:30 PM it leaves the painting.
  await t.home();
  await t.setTime(19, 31);
  check("after 7:30 PM it leaves the painting", await t.waitFor((s) => window.__shell.state().signals[s]?.level !== "today", `${id}.tonight`, 10_000));

  // A restart keeps everything.
  await t.brain.restart();
  await t.openWall();
  await t.setTime(10, 0);
  await t.openApplet(id);
  const after = t.applet().locator(".week .day");
  check("after a restart, tonight's Tacos and tomorrow's Fish pie are still there",
    await found(after.first().filter({ hasText: "Tacos" })) && await found(after.nth(1).filter({ hasText: "Fish pie" })));

  // Forty meals and a long name: the sheet still reads well.
  for (let i = 0; i < 36; i++) await t.call("records.add", { kind: "meal", id: `x${i}`, data: { name: i === 0 ? "Grandma's chicken casserole" : `Meal ${i + 1}` } }, as);
  await t.applet().locator(".day.tonight").click();
  await found(t.applet().getByRole("button", { name: "Meal 36", exact: true }));
  await settle(wall);
  await t.shot("wall-pick-40");
  const cancel = t.applet().getByRole("button", { name: "Cancel" });
  const box = await cancel.boundingBox(); // on the wall's page, like the wall's own bar under the frame
  const bar = await wall.locator("#home").boundingBox();
  check("with forty meals, the sheet's Cancel is still on the screen", !!box && !!bar && box.y + box.height <= bar.y);
  await cancel.click();

  // On the phone: the meals list; take one off, and Undo in the phone's bar brings it back.
  await papp.getByRole("button", { name: "Change the meals list" }).click();
  await papp.getByRole("button", { name: "Remove" }).first().waitFor({ timeout: 5000 });
  await settle(phone);
  await t.shot("phone-list", phone);
  const done = await papp.getByRole("button", { name: "Done" }).boundingBox();
  check("with forty meals, the phone's list sheet keeps Done on the screen", !!done && done.y + done.height <= 844);
  const before = (await t.call("records.list", { kind: "meal" }, as)).records.length;
  await papp.getByRole("button", { name: "Remove" }).first().click();
  const undo = phone.getByRole("button", { name: "Undo" }); // the phone's own Undo bar, outside the applet's frame
  const offeredOnPhone = await found(undo);
  const fewer = (await t.call("records.list", { kind: "meal" }, as)).records.length === before - 1;
  await t.shot("phone-removed", phone);
  if (offeredOnPhone) await undo.click();
  const restored = await found(papp.getByRole("button", { name: "Remove" }).nth(before - 1));
  check("a meal taken off the list on the phone goes, and the phone's Undo brings it back", offeredOnPhone && fewer && restored);

  // On the phone: rename a meal. A name already on the list is refused in words; Undo puts the old name back.
  await papp.getByRole("button", { name: "Rename Soup" }).click();
  const renameField = papp.locator("#rename input");
  await renameField.waitFor({ timeout: 5000 });
  const startedWith = await renameField.inputValue();
  await renameField.fill("tacos");
  await papp.getByRole("button", { name: "Save" }).click();
  const clash = await found(papp.locator("meadow-sheet#list meadow-notice:not([hidden])", { hasText: "Tacos is already on your list" }));
  await renameField.fill("Lentil soup");
  await settle(phone);
  await t.shot("phone-rename", phone);
  await papp.getByRole("button", { name: "Save" }).click();
  const renamedSaved = (await until(async () => (await t.call("records.list", { kind: "meal" }, as)).records.find((x) => x.id === "m3")?.data.name, (n) => n === "Lentil soup")) === "Lentil soup";
  const listed = await found(papp.locator(".meal-list .meal-name", { hasText: "Lentil soup" }));
  const renameUndo = phone.getByRole("button", { name: "Undo" });
  const renameOffered = await found(renameUndo);
  if (renameOffered) await renameUndo.click();
  const named = await found(papp.locator(".meal-list .meal-name", { hasText: /^Soup$/ }));
  check("on the phone a meal can be renamed: it starts with its name, a name already there is refused, Undo puts the old one back",
    startedWith === "Soup" && clash && renamedSaved && listed && renameOffered && named, `started with ${startedWith}, refused ${clash}, saved ${renamedSaved}, listed ${listed}, Undo ${renameOffered}, back ${named}`);
  await papp.getByRole("button", { name: "Done" }).click();

  // At midnight the week moves on by itself: what was tomorrow is tonight.
  await t.setTime(23, 58);
  const tonightBefore = await papp.locator(".day.tonight").getAttribute("data-day");
  await t.advance(3 * 60_000);
  const moved = await papp.locator(`.day.tonight:not([data-day="${tonightBefore}"])`).waitFor({ timeout: 5000 }).then(() => true, () => false);
  const tonightAfter = await papp.locator(".day.tonight").getAttribute("data-day");
  check("at midnight the week moves on by itself, with the new day first", moved && tonightAfter > tonightBefore && (await papp.locator(".week .day").count()) === 7, `${tonightBefore} → ${tonightAfter}`);

  // A refused request shows as a 4xx line; the restart breaks the live stream for a moment. Neither counts.
  const errors = t.errors.filter((e) => !/status of 4\d\d|ERR_CONNECTION_RESET|ERR_CONNECTION_REFUSED|ERR_INCOMPLETE_CHUNKED_ENCODING/.test(e));
  check("no errors on the wall or the phone", errors.length === 0, errors.slice(0, 3).join(" | "));
});

rmSync(ext, { recursive: true, force: true });
console.log(`Pictures: ${result.dir}`);
process.exit(result.ok ? 0 : 1);
