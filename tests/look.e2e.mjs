// "Colors and type" inside Meadow (src/shell/look.js): chosen on the wall from Today, and on a phone from Home, with
// the real screens behind. This check picks a palette, a second color and lettering as a person would, and finds
// them on the screen in use at once (the wall's own page, an applet's sealed frame, by day and by night) while every
// other screen keeps the household's look; then keeps them with "Use this" and finds them everywhere; then tries
// one on a phone and leaves with "Keep what we had". Pictures go to previews/v0.1/look/.
//
//   node tests/look.e2e.mjs

import { runCheck } from "./harness.mjs";
import { PALETTE_PRESETS, presetColors, themeTokens } from "../src/shared/theme.js";

const tokensOf = (key, second) => {
  const p = PALETTE_PRESETS.find((x) => x.key === key);
  return themeTokens(second === undefined ? presetColors(p) : { ...presetColors(p), second });
};
const forest = tokensOf("forest");
const ocean = tokensOf("ocean");

await runCheck({ id: "look" }, async (t) => {
  const { check, call, state } = t;
  const page = await t.openWall();
  const fam = await t.sampleFamily();
  const chores = { as: "applet:chores" };
  for (const [i, [title, who]] of [["Feed the cat", 0], ["Set the table", 1], ["Water the plants", 2], ["Take out recycling", 3]].entries()) {
    await call("records.add", { kind: "chore", id: `c${i}`, data: { title, who: fam[who].id, repeat: { every: "day" }, stars: 1 } }, chores);
  }
  await t.setTime(11, 0); // midday in the sample town (Washington, DC) from any US time zone

  /** A token's value on a page or in a frame, as the browser has it, in #rrggbb. */
  const token = (where, name) => where.evaluate((n) => {
    const probe = document.createElement("i");
    probe.style.color = `var(${n})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    const [r, g, b] = color.match(/[\d.]+/g).map(Number);
    return /^rgba?\(/.test(color) ? `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}` : color;
  }, name);
  let lastSeen = "";
  const until = async (where, name, value, ms = 10_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      lastSeen = await token(where, name).catch((e) => String(e.message).split("\n")[0]);
      if (lastSeen === value) return true;
      await new Promise((r) => setTimeout(r, 150));
    }
    console.log(`  (${name} is ${lastSeen}, not ${value})`);
    return false;
  };
  const frameOf = async (p) => (await p.$("#applet-frame"))?.contentFrame();
  const sheet = page.locator(".look-wall");

  // ---- on the wall: Today's button ----
  await t.tapPainting();
  await page.locator('#today-quiet [data-action="look"]').click();
  await sheet.waitFor();
  check("Today's Colors and type opens a sheet over the wall, Today still behind it", await page.evaluate(() => window.__shell.looking() && window.__shell.place() === "today"));
  check("it asks one thing at a time", (await sheet.locator(".look-eyebrow").textContent()) === "Colors and type · 1 of 2" && (await sheet.locator(".look-title").textContent()) === "Pick your colors");
  await sheet.getByRole("button", { name: /^Forest/ }).click();
  check("a palette shows at once on the wall behind", await until(page, "--action", forest.day["--action"]));
  check("but isn't saved", (await state()).settings.theme.colors === null);
  const phone = await t.openPhone({ whose: fam[3].name });
  check("and other screens keep the household's look meanwhile", await until(phone, "--action", "#2d503c"));

  await sheet.getByRole("tab", { name: "Chores" }).click();
  await page.waitForFunction(() => window.__shell.state()?.focus === "chores" && document.getElementById("applet-frame"));
  await t.settle();
  const frame = await frameOf(page);
  check("the tabs open a real applet behind the sheet, in the colors being chosen", await until(frame, "--action", forest.day["--action"]) && (await token(frame, "--person-1")) === forest.day["--person-1"]);
  await t.shot("wall-chores-forest");
  await sheet.getByRole("button", { name: "Night" }).click();
  check("Night shows it at night, on the wall and in the frame", await until(frame, "--paper", forest.night["--paper"]) && (await token(page, "--paper")) === forest.night["--paper"]);
  await t.shot("wall-chores-forest-night");
  await sheet.getByRole("button", { name: "Day" }).click();
  check("and Day by day", await until(frame, "--paper", forest.day["--paper"]));

  await sheet.getByRole("button", { name: "Next ›" }).click();
  check("then a second color, as question 2 of 4", (await sheet.locator(".look-eyebrow").textContent()) === "Colors and type · 2 of 4");
  await sheet.getByRole("button", { name: /^Contrast/ }).click();
  await sheet.getByRole("button", { name: "Next ›" }).click();
  await sheet.getByRole("button", { name: /^Warm paper/ }).click();
  await sheet.getByRole("button", { name: "Next ›" }).click();
  check("then the lettering, last", (await sheet.locator(".look-title").textContent()) === "The lettering" && await sheet.getByRole("button", { name: "Use this" }).isVisible());
  await sheet.getByRole("button", { name: /Bins go out tonight\s*Classic$/ }).click();
  const lettered = await frame.waitForFunction(() => /Meadow Heading/.test(getComputedStyle(document.querySelector("h1, h2")).fontFamily), null, { timeout: 10_000 }).then(() => true, () => false);
  const fonts = await frame.evaluate(async () => { await document.fonts.ready; return getComputedStyle(document.querySelector("h1, h2")).fontFamily; });
  check("the lettering shows in the applet behind", lettered, fonts);
  check("Hide choices folds the sheet to its tabs", await (async () => {
    const tall = (await sheet.boundingBox()).height;
    await sheet.locator(".look-fold").click();
    const low = (await sheet.boundingBox()).height;
    await sheet.locator(".look-fold").click();
    return low < tall / 3;
  })());
  await t.shot("wall-chores-chosen");
  check("the sheet says every word reads", (await sheet.locator(".look-reads").textContent()) === "Every word reads, by day and at night.");

  await sheet.getByRole("button", { name: "Use this" }).click();
  await page.waitForFunction(() => !window.__shell.looking());
  const saved = (await state()).settings.theme;
  check("Use this keeps it", saved.colors?.primary === "#155546" && saved.colors.neutral === "paper" && saved.fonts === "classic", JSON.stringify(saved));
  const kept = tokensOf("forest", saved.colors.second);
  check("the wall stays in it", await until(page, "--action", kept.day["--action"]));
  check("and every other screen takes it", await until(phone, "--action", kept.day["--action"]));

  // ---- on a phone: Home's row, and leaving without keeping ----
  await phone.waitForFunction(() => window.__phone?.ready, null, { timeout: 10_000 });
  await phone.click("#look-link");
  const psheet = phone.locator(".look-phone");
  await psheet.waitFor();
  check("a phone has it too, with no Day and Night (phones keep the day's colors)", (await psheet.locator(".look-hours").count()) === 0);
  await psheet.getByRole("button", { name: /^Ocean/ }).click();
  check("a palette shows at once on the phone", await until(phone, "--action", ocean.day["--action"]));
  check("while the wall keeps the household's", await until(page, "--action", kept.day["--action"]));
  await psheet.getByRole("tab", { name: "Chores" }).click();
  await t.applet(phone).locator("html[data-ready]").waitFor({ timeout: 10_000 });
  const pframe = await frameOf(phone);
  check("and in an applet opened from its tabs", await until(pframe, "--action", ocean.day["--action"]));
  await t.shot("phone-look", phone);
  await psheet.getByRole("button", { name: "Keep what we had" }).click();
  check("Keep what we had puts the household's look back, and nothing was saved", await until(pframe, "--action", kept.day["--action"]) && (await state()).settings.theme.colors.primary === "#155546");
  check("nothing went wrong on any page", t.errors.length === 0, t.errors.join(" | "));
});
