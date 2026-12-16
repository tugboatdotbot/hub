// node tests/morning.e2e.mjs — disposable test brain, sample feeds, S90Pro CSS pixels.
import { runCheck } from "./harness.mjs";
import { sampleMorning } from "../tools/try-morning.mjs";

await runCheck({ id: "morning", brain: { weather: "rain", args: ["--calendar-sample"] } }, async (t) => {
  const pc = await t.openWall();
  await sampleMorning(t.call, false);
  const c = await t.newContext({ viewport: { width: 686, height: 1097 }, isMobile: true, hasTouch: true });
  const tab = await c.newPage();
  const errors = [];
  tab.on("pageerror", (e) => errors.push(e.message));
  const preview = async () => {
    await tab.goto(t.brain.url + "?morning=preview");
    await tab.waitForFunction(() => window.__shell?.state() && window.__shell.scene()?.ready, null, {timeout: 5000});
    await t.settle(tab);
  };
  const phase = () => tab.locator("#stage").getAttribute("data-morning");
  const cards = () => tab.locator("#cards").innerText();
  await preview();
  t.check("the regular wall stays on its own slide", await pc.locator("#stage").getAttribute("data-morning") === null &&
    await pc.locator("#not-now").textContent() === "Not now");
  t.check("no calendar still has an honest, useful morning", /No calendar connected/.test(await cards()) &&
    /Recycling/.test(await cards()) && /Rain/.test(await cards()), await cards());
  await t.shot("no-calendar", tab);
  await t.call("test.calendars", { add: true });
  await tab.waitForFunction(() => window.__shell.state().slices.calendar.calendars.length === 3);
  await t.settle(tab);
  t.check("live sample updates include the private calendar as Busy", /Busy/.test(await cards()) && !/standup/i.test(await cards()), await cards());
  t.check("one count for remaining events and none on Today", /\+3 more events/.test(await cards()) &&
    /Library books due/.test(await cards()) && await tab.locator("#all-today").innerText() === "All of today ›");
  for (const [width, height] of [[686,1097], [1097,686], [1097,518], [686,929]]) {
    await tab.setViewportSize({ width, height });
    await tab.waitForFunction(([w,h]) => {
      const r = document.querySelector("#stage").getBoundingClientRect();
      return Math.abs(w-r.width) < 1 && Math.abs(h-r.height) < 1;
    }, [width,height]);
    await t.settle(tab);
    const fits = await tab.evaluate(() => {
      const rect = (id) => document.querySelector(id).getBoundingClientRect();
      const cards = rect("#cards"), clock = rect("#clock");
      return cards.y > 0 && (clock.bottom < cards.top || clock.right < cards.left) &&
        ["#not-now", "#all-today"].every((id) => {
          const b = rect(id);
          return b.y >= cards.bottom && b.bottom <= innerHeight && b.height >= 43 && b.x >= 0 && b.right <= innerWidth;
        });
    });
    t.check("clock, forecast, events, pickup and buttons fit " + width + " × " + height,
      fits && await phase() === "overview" && /Recycling/.test(await cards()) && /Busy/.test(await cards()));
    if (height === 1097 || height === 686) await t.shot(width > height ? "landscape" : "portrait", tab);
  }
  await tab.tap("#all-today");
  await tab.waitForFunction(() => window.__shell.place() === "today", null, { timeout: 3000 });
  await tab.tap("#home");
  t.check("Today takes one tap and the preview stays dismissed", await phase() === null && await pc.evaluate(() => window.__shell.place() === "meadow"));

  await preview();
  const before = (await t.state()).pick;
  await tab.tap("#not-now");
  await t.settle(tab);
  t.check("Done gives this screen the painting and leaves the shared slide alone",
    await phase() === "painting" && !(await cards()) && JSON.stringify((await t.state()).pick) === JSON.stringify(before));
  await tab.touchscreen.tap(310, 400);
  await tab.waitForFunction(() => window.__shell.place() === "today", null, { timeout: 3000 });
  await t.settle(tab);
  t.check("the same touch cannot open the Calendar underneath", await tab.evaluate(() => window.__shell.place() === "today"));

  await preview();
  await t.advance(31_000);
  await tab.waitForSelector('[data-morning="painting"]', { timeout: 4000 });
  await t.settle(tab);
  t.check("the overview clears automatically", !(await cards()) && !await tab.locator("#why").isVisible());
  await t.advance(31_000);
  await tab.waitForSelector("[data-morning]", { state: "detached", timeout: 4000 });
  t.check("the normal slide rotation resumes", await tab.locator("#not-now").textContent() === "Not now");

  await preview();
  await tab.evaluate(() => dispatchEvent(new Event("offline")));
  t.check("a lost connection ends the overview and shows the connection notice",
    await phase() === null && /Reconnecting/.test(await tab.locator("#status").innerText()));
  await t.call("test.calendars", { down: ["work"] });
  await t.call("calendar.refresh", {}, { as: "applet:calendar" });
  await preview();
  t.check("a failed refresh labels the saved events", /out of date/.test(await cards()) && /Busy/.test(await cards()), await cards());
  await t.call("timers.start", { requestId: "morning-1", label: "Eggs", seconds: 60 }, { as: "applet:timer" });
  await tab.waitForSelector("[data-morning]", { state: "detached", timeout: 4000 });
  t.check("a running timer takes precedence", await phase() === null);
  t.check("no page errors through rotation or dismissal", errors.length === 0, errors.join(" "));
});
