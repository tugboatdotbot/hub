// Touching the painting opens Today. The browser can deliver the following
// click to a newly drawn card at the very same coordinates.
import { runCheck } from "./harness.mjs";

await runCheck({ id: "painting-tap", brain: { args: ["--calendar-sample"] } }, async (t) => {
  await t.openWall();
  await t.setTime(5, 30); // quiet hours guarantee a clear painting
  await t.call("test.family");
  await t.call("test.calendars", { add: true });
  await t.waitFor(() => window.__shell.state().slices.calendar.calendars.length === 3);
  const c = await t.newContext({ viewport: { width: 686, height: 929 }, isMobile: true, hasTouch: true });
  const tab = await c.newPage();
  await tab.goto(t.brain.url);
  await tab.waitForFunction(() => window.__shell?.scene()?.ready && window.__shell.state()?.today.events.length > 0);
  await tab.touchscreen.tap(310, 400);
  await tab.waitForSelector("#today");
  await t.settle(tab);
  t.check("one tap stays on Today", await tab.evaluate(() => window.__shell.place() === "today" && !window.__shell.state().focus));
  await tab.tap("#today-board .today-events", { timeout: 3000 });
  t.check("the next touch opens Calendar", await t.waitFor(() => window.__shell.state().focus === "calendar", null, 4000, tab));
});
