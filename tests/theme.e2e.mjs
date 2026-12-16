// A household's own colors and type (Settings, "Colors and type"; src/shared/theme.js). This check chooses a palette
// and a font pair on the settings page as a person would, saves, and finds them on the wall's own page, inside an
// applet's sealed frame, at night and on a phone, without a reload; then goes back to Meadow's own and finds every
// token as it was. It saves pictures of the section, an applet by day and at night, and a phone's Home to
// previews/v0.1/theme/.
//
//   node tests/theme.e2e.mjs

import { runCheck } from "./harness.mjs";
import { PALETTE_PRESETS, presetColors, themeTokens } from "../src/shared/theme.js";

const ocean = themeTokens(presetColors(PALETTE_PRESETS.find((p) => p.key === "ocean")));

await runCheck({ id: "theme" }, async (t) => {
  const { check, call, waitFor } = t;
  const page = await t.openWall();
  const fam = await t.sampleFamily();
  const chores = { as: "applet:chores" };
  for (const [i, [title, who]] of [["Feed the cat", 0], ["Set the table", 1], ["Water the plants", 2], ["Take out recycling", 3]].entries()) {
    await call("records.add", { kind: "chore", id: `c${i}`, data: { title, who: fam[who].id, repeat: { every: "day" }, stars: 1 } }, chores);
  }
  await t.setTime(11, 0); // midday in the sample town (Washington, DC) from any US time zone

  /** A token's value on a page (or inside a frame), as the browser has it, in #rrggbb. */
  const token = (where, name) => where.evaluate((n) => {
    const probe = document.createElement("i");
    probe.style.color = `var(${n})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    const [r, g, b] = color.match(/[\d.]+/g).map(Number);
    return /^rgba?\(/.test(color) ? `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}` : color;
  }, name);
  const frameOf = async (p) => (await p.$("#applet-frame"))?.contentFrame();
  /** Wait until a token on a page or frame is the value given. */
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

  // (The wall may still be fading from night to day after the clock moved: wait for the color, never read it once.)
  check("the wall starts in Meadow's own colors", await until(page, "--action", "#2d503c"), lastSeen);

  // ---- choose, as a person would ----
  const ctx = await t.newContext({ viewport: { width: 820, height: 1300 }, deviceScaleFactor: 1 });
  const settings = await ctx.newPage();
  settings.on("pageerror", (e) => t.errors.push(e.message));
  await settings.goto(new URL("settings", t.brain.url).href);
  await settings.locator("#theme .palettes .tile").first().waitFor();
  check("the section offers Meadow's own and Known's sixteen palettes", (await settings.locator("#theme .palettes .tile").count()) === 17);
  check("and Meadow's own type and Known's 36 font pairs", (await settings.locator("#theme .pairs .tile").count()) === 37);
  await settings.getByRole("button", { name: /^Ocean/ }).click();
  check("a palette brings its second color and background", await settings.locator("#theme .color-parts").isVisible()
    && (await settings.locator('#theme .chip[aria-pressed="true"]').allTextContents()).join("|") === "Contrast|Cool metal");
  await settings.getByRole("button", { name: /Bins go out tonight\s*Clear$/ }).click();
  const reads = await settings.locator("#theme .reads").textContent();
  check("the preview says every pair of colors reads", /all \d+ pairs of colors pass/.test(reads), reads);
  const previewAction = await settings.locator("#theme .tp").first().evaluate((n) => getComputedStyle(n).getPropertyValue("--action").trim());
  check("the preview is drawn with the theme's own colors", previewAction === ocean.day["--action"], previewAction);
  await settings.evaluate(() => document.fonts.ready);
  // The section alone, from its heading to the line that says how it reads (in the page's own coordinates).
  const clip = await settings.evaluate(() => {
    const top = document.getElementById("theme-title").getBoundingClientRect().top + scrollY;
    const bottom = document.querySelector("#theme .reads").getBoundingClientRect().bottom + scrollY;
    return { x: 0, y: Math.max(0, top - 12), width: document.documentElement.clientWidth, height: bottom - top + 36 };
  });
  await t.shot("settings-colors-and-type", settings, { fullPage: true, clip });

  await settings.click("#save");
  await settings.getByText(/Saved\./).waitFor();
  check("saving says what changed", await settings.getByText("The wall's panels use the Ocean colors, Montserrat with Open Sans.").isVisible());

  // ---- on the wall, without a reload ----
  check("the wall's own page takes the new colors at once", await until(page, "--action", ocean.day["--action"]));
  await t.openApplet("chores");
  const frame = await frameOf(page);
  check("an applet's sealed frame has them too", await until(frame, "--action", ocean.day["--action"]) && (await token(frame, "--person-1")) === ocean.day["--person-1"]);
  const fonts = await frame.evaluate(async () => {
    await document.fonts.ready;
    const h = document.querySelector("h1, h2");
    return { family: getComputedStyle(h).fontFamily, heading: document.fonts.check('400 60px "Meadow Heading"'), text: document.fonts.check('400 30px "Meadow Text"') };
  });
  check("its headings and text are in the chosen pair, from the wall's own files", /Meadow Heading/.test(fonts.family) && fonts.heading && fonts.text, JSON.stringify(fonts));
  await t.shot("wall-chores");

  // ---- at night: the theme's own night set ----
  await t.setTime(23, 0);
  check("at night the panels take the theme's night colors", await until(frame, "--paper", ocean.night["--paper"]) && (await token(frame, "--action")) === ocean.night["--action"]);
  await t.shot("wall-chores-night");
  await t.setTime(11, 0, 1);
  check("and the day's again at first light", await until(frame, "--paper", ocean.day["--paper"]));

  // ---- a phone ----
  const phone = await t.openPhone({ whose: fam[3].name });
  check("a phone's own pages have the household's colors", await until(phone, "--action", ocean.day["--action"]));
  await t.shot("phone-home", phone);
  // Open Chores from its row on the phone's Home, as tests/chores.e2e.mjs does, and wait until it's drawn.
  await phone.waitForFunction(() => window.__phone?.ready, null, { timeout: 10_000 });
  await phone.click('#applets [data-applet="chores"]');
  await t.applet(phone).locator("html[data-ready]").waitFor({ timeout: 10_000 });
  const phoneFrame = await frameOf(phone);
  check("and the applets opened on it", await until(phoneFrame, "--action", ocean.day["--action"]));

  // ---- back to Meadow's own, live ----
  await settings.getByRole("button", { name: /^Meadow's own/ }).first().click();
  await settings.getByRole("button", { name: /Bins go out tonight\s*Meadow's own$/ }).click();
  await settings.click("#save");
  await settings.getByText("The wall's panels use Meadow's own colors, Meadow's own type.").waitFor();
  check("going back to Meadow's own puts every color back without a reload", await until(frame, "--action", "#2d503c") && await until(page, "--paper", "#f7f5ee")
    && (await token(frame, "--person-1")) === "#2a6592");
  const back = await frame.evaluate(() => getComputedStyle(document.querySelector("h1, h2")).fontFamily);
  check("and Meadow's own type", /Georgia/.test(back), back);
  check("nothing went wrong on any page", t.errors.length === 0, t.errors.join(" | "));
});
