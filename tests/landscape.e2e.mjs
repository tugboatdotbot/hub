// Real S90Pro CSS sizes with and without Chrome's bars, then rotation.
import { runCheck } from "./harness.mjs";

await runCheck({ id: "landscape" }, async (t) => {
  const pc = await t.openWall();
  await t.setTime(14, 0);
  await t.sampleFamily();
  const c = await t.newContext({ viewport: { width: 1097, height: 518 }, isMobile: true, hasTouch: true });
  const tab = await c.newPage();
  const errors = [];
  tab.on("pageerror", (e) => errors.push(e.message));
  await tab.goto(t.brain.url + "?picture=photo");
  await tab.waitForFunction(() => window.__shell?.state() && document.querySelector("#preview").naturalWidth > 0);
  const box = (id) => tab.locator(id).boundingBox();
  for (const [width, height] of [[1097,518], [1097,686], [960,600], [800,600], [686,1097], [1097,686]]) {
    await tab.setViewportSize({ width, height });
    await tab.waitForFunction(([w,h]) => {
      const r = document.querySelector("#stage").getBoundingClientRect();
      return Math.abs(w-r.width) < 1 && Math.abs(h-r.height) < 1;
    }, [width,height], { timeout: 4000 });
    const picture = await box("#preview");
    t.check("painting fills " + width + " × " + height, Math.abs(picture.x) < 1 && Math.abs(picture.y) < 1);
    if (await tab.evaluate(() => window.__shell.place() === "meadow")) {
      await tab.touchscreen.tap(Math.round(width/4), Math.round(height/2));
      await tab.waitForFunction(() => window.__shell.place() === "today");
    }
    await t.settle(tab);
    const dock = await box("#today-low"), board = await box("#today-scroll");
    const target = await box('[data-action="connect"]');
    t.check("Today separates the cards and reachable controls at " + width + " × " + height,
      (width > height ? dock.x + dock.width <= board.x + 30 : board.y + board.height <= dock.y + 1) &&
      target.height >= 43 && target.y > 0 && target.y + target.height <= height, JSON.stringify({ dock, board, target }));
    if (width === 1097 && height === 518) {
      await t.shot("today-wide",tab);
      await tab.tap('[data-action="connect"]');
      await tab.tap("#connect-wall");
      const panel = await box("#connect .panel"), qr = await box("#connect-code meadow-qr"), done = await box("#connect-done");
      t.check("the code and Done fit together in landscape", panel.y >= 0 && qr.x + qr.width < done.x && qr.width >= 180 && done.y + done.height < height);
      await tab.tap("#connect-done");
    }
  }
  await tab.tap("#home");
  await tab.waitForFunction(() => window.__shell.place() === "meadow");
  await t.shot("wall-wide",tab);
  await tab.touchscreen.tap(240,300);
  await tab.tap('[data-applet="lists"]');
  await t.applet(tab).locator("#name").waitFor({ timeout: 8000 });
  // The input can paint before the opening transition reaches full size.
  const settled = await t.settle(tab);
  const frame = await box("#applet-frame"), back = await box("#home");
  t.check("Lists opens full width with a reachable way back", settled && frame.width > 1090 && frame.height > 450 && back.height >= 44,
    JSON.stringify({ settled, frame, back }));
  const handle = await tab.locator("#applet-frame").elementHandle();
  await tab.setViewportSize({ width: 686, height: 1097 });
  await tab.waitForFunction(() => !document.querySelector("#stage").hasAttribute("data-wide"));
  await tab.setViewportSize({ width: 1097, height: 686 });
  await tab.waitForFunction(() => document.querySelector("#stage").hasAttribute("data-wide"));
  t.check("turning a tablet twice keeps the same open applet",
    await handle.evaluate((el) => el === document.querySelector("#applet-frame")) &&
    await t.applet(tab).locator("#name").isVisible());
  await tab.tap("#home");
  await tab.waitForFunction(() => !window.__shell.state().focus);
  // Simulate a driver failure while the animation loop still reports frames.
  await tab.route("**/scene/meadow/meadow2.html*", (r) => r.fulfill({ contentType: "text/html", body:
    '<canvas></canvas><script>window.__meadow={ready:true,fps:30};document.querySelector("canvas").getContext=()=>({isContextLost:()=>false});parent.postMessage("meadow:ready",location.origin);</script>' }));
  await tab.goto(t.brain.url);
  await tab.waitForFunction(() => window.__shell?.health().picture === "meadow:lighter", null, { timeout: 6000 });
  await tab.evaluate(() => {
    const w = document.querySelector("#scene").contentWindow;
    w.document.querySelector("canvas").dispatchEvent(new w.Event("webglcontextlost"));
  });
  await tab.waitForFunction(() => window.__shell.health().picture === "photo");
  await tab.touchscreen.tap(240,300);
  await tab.waitForFunction(() => window.__shell.place() === "today");
  t.check("GPU loss hands touch back to the saved painting without changing the PC", await pc.evaluate(() => window.__shell.health().picture !== "photo"));
  t.check("no page errors through rotation", errors.length === 0, errors.join(" "));
});
