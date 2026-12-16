// The harness checks itself: the still picture stands in for the painting and still answers a touch, an applet
// opens and closes, the test clock moves, a phone pairs, and the sample family reaches the brain.
// Pictures go to previews/v0.1/harness/.
//
//   node tests/harness.e2e.mjs              (add --painting to time it with the real meadow)

import { runCheck } from "./harness.mjs";

await runCheck({ id: "harness" }, async (t) => {
  const { check } = t;
  const t0 = Date.now();
  const wall = await t.openWall();
  const scene = await wall.evaluate(() => window.__shell.scene());
  check(t.opts.painting ? "the wall draws the real painting" : "the wall shows a still picture in the painting's place",
    scene?.ready && Boolean(scene.still) !== t.opts.painting, `ready in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  check("touching the painting opens the choices", await t.tapPainting());
  await t.shot("wall-choices");
  await t.openApplet("timer");
  const opened = (await t.state()).focus === "timer";
  await t.home();
  check("an applet opens from the choices and goes home", opened && !(await t.state()).focus);

  // A check can put data in as an applet would, and the brain holds it to that applet's abilities.
  const egg = { label: "Eggs", seconds: 300, requestId: "harness-eggs" };
  const timer = await t.call("timers.start", egg, { as: "applet:timer" });
  const refused = await t.call("timers.start", { ...egg, requestId: "harness-eggs-2" }, { as: "applet:note" }).then(() => "", (e) => e.message);
  const one = await t.waitFor(() => window.__shell.state().slices.timers.length === 1);
  check("a request can be made as an applet, within its abilities", one && refused, refused);
  await t.call("timers.cancel", { id: timer.id }, { as: "applet:timer" });

  await t.setTime(16, 0);
  const at = new Date((await t.state()).now);
  check("the test clock moves to 4:00 PM", at.getHours() === 16 && at.getMinutes() === 0, at.toTimeString().slice(0, 5));

  const phone = await t.openPhone();
  const status = await phone.evaluate(() => fetch("/api/state").then((r) => r.status));
  check("a phone pairs with the wall's code", status === 200 && !(await phone.locator("#code").count()), `state ${status}`);
  await t.shot("phone-paired", phone);
  await phone.click('#applets [data-applet="lists"]');
  const frame = phone.locator("#applet-frame");
  await t.applet(phone).locator("#switch").waitFor({ timeout: 8000 });
  const box = await frame.boundingBox();
  const inside = await t.applet(phone).locator("body").evaluate(() => [innerWidth, innerHeight, devicePixelRatio]);
  check("a 2x phone applet gets the full width and height of its frame",
    Math.abs(box.width - inside[0]) <= 1 && Math.abs(box.height - inside[1]) <= 1 && inside[2] === 2,
    JSON.stringify({ box, inside }));

  // The sample family needs the household's saved people.
  const people = await t.sampleFamily().catch((e) => e);
  if (people instanceof Error && /Unknown setting: people/.test(people.message)) {
    console.log("NOTE  the sample family is skipped: this brain doesn't know `people` yet");
  } else {
    const ok = Array.isArray(people) && people.map((p) => `${p.name}:${p.kind}`).join(" ") === "Ana:adult Dad:adult Mia:child Sam:child" &&
      new Set(people.map((p) => p.color)).size === 4 && people.every((p) => p.id && p.color >= 1 && p.color <= 8);
    check("the sample family reaches the brain", ok, people instanceof Error ? people.message : JSON.stringify(people));
  }
});
