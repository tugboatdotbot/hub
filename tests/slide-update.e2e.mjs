// If a second update arrives while the outgoing cards are sinking, the incoming
// slide needs the newest data immediately. Hold only the browser's timers.
import { runCheck } from "./harness.mjs";

await runCheck({ id: "slide-update", shots: "build/checks/slide-update", brain: { weather: "rain", lan: false } }, async t => {
  const page = await t.openWall();
  await t.setTime(14, 40);
  await t.call("wall.show", { slide: "walk" });
  await t.settle(page);
  await page.locator("#cards > :first-child").waitFor({ timeout: 5000 });
  const start = Date.now();
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start + 5000);
  const post = text => t.call("notes.post", { text, by: "Sam" });
  await post("First note");
  await page.waitForFunction(() => document.querySelector("#cards .leaving"), null, { timeout: 5000 });
  const latest = await post("Second note");
  await page.waitForFunction(id => window.__shell.state().signals["notes.latest"].data.id === id, latest.id, { timeout: 5000 });
  t.check("the second note arrived during the previous slide’s exit", await page.evaluate(() =>
    window.__shell.state().pick.slide === "note" && !!document.querySelector("#cards .leaving")));
  await page.clock.fastForward(500);
  const text = await page.locator("#cards").textContent();
  t.check("the incoming cards start with the latest note", text.includes("Second note") && !text.includes("First note"), text);
});
