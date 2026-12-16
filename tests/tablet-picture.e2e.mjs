// The compact painting is opt-in. Exercise recovery on every machine. When
// prepare-tablet.mjs has run, also draw its actual files via the paired server.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { NO_PAINTING, OS, runCheck } from "./harness.mjs";

await runCheck({ id: "tablet-picture", shots: "build/checks/tablet-picture" }, async (t) => {
  const pc = await t.openWall({ path: "?picture=photo", ready: false });
  await pc.waitForFunction(() => window.__shell?.state()?.phone?.code);
  await t.setTime(14, 0);
  const ctx = await t.newContext({ viewport: { width: 1097, height: 686 }, isMobile: true, hasTouch: true });
  const tab = await ctx.newPage();
  const url = t.brain.phoneUrl + "wall?picture=tablet";
  const errors = [], desktop = [];
  tab.on("pageerror", e => errors.push(e.message));
  tab.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (/^\/(jacaranda_tree|leafy_grass)\//.test(path) || path === "/scene/meadow/meadow2.html") desktop.push(path);
  });
  const entry = "**/scene/meadow/tablet/meadow2.html*";
  const picture = value => tab.waitForFunction(x => window.__shell?.health().picture === x, value, { timeout: 15_000 });
  let mode = "ok";
  await tab.route(entry, async r => {
    if (mode === "absent") return r.fulfill({ status: 404 });
    if (mode === "broken") return r.fulfill({ contentType: "text/html", body: '<script>window.__meadow={error:"texture missing"}</script>' });
    await r.fulfill({ contentType: "text/html", body:
      '<canvas></canvas><script>window.__meadow={ready:true,fps:15};document.querySelector("canvas").getContext=()=>({isContextLost:()=>false});parent.postMessage("meadow:ready",location.origin);</script>' });
  });
  await tab.goto(url + "#" + (await t.state()).phone.code);
  await picture("meadow:tablet");
  t.check("pairing keeps the tablet option and clears the one-use code", tab.url() === url);
  t.check("the trial limits the daytime frame rate", await tab.evaluate(() => window.__shell.budget().fps === 15));
  await tab.evaluate(() => window.__shell.call("screen.level", { level: "still", fps: 8 }));
  await tab.waitForFunction(() => window.__shell.state().screen?.level === "still");
  t.check("an old automatic desktop reading cannot stop the trial", await tab.evaluate(() => window.__shell.health().picture === "meadow:tablet"));
  await t.call("settings.set", { quality: "still" });
  await picture("meadow:still");
  t.check("a deliberate Still setting uses the small tree and a minute between frames",
    await tab.evaluate(() => window.__shell.budget().fps === 1 / 60 && document.querySelector("#scene").src.includes("still=1")));
  await t.call("settings.set", { quality: "auto" });
  await picture("meadow:tablet");
  for (mode of ["absent", "broken"]) {
    await tab.reload();
    await picture("photo");
    await tab.touchscreen.tap(260, 250);
    await tab.waitForFunction(() => window.__shell.place() === "today");
    t.check("a " + (mode === "absent" ? "missing build" : "failed texture") + " leaves a working wall",
      await tab.evaluate(() => document.querySelector("#preview").naturalWidth > 0 && !document.querySelector("#scene").hasAttribute("src")));
  }

  if (existsSync(join(OS, "..", "build/meadow/tablet/meadow2.html")) && !NO_PAINTING) {
    await tab.unroute(entry);
    await tab.reload();
    await picture("meadow:tablet");
    const result = await tab.evaluate(() => {
      const scene = document.querySelector("#scene").contentWindow;
      const files = scene.performance.getEntriesByType("resource");
      return { bytes: files.reduce((sum, file) => sum + file.encodedBodySize, 0),
        meshes: files.filter(file => file.name.endsWith(".bin")).length,
        textures: files.filter(file => file.name.endsWith(".jpg")).length,
        grass: scene.__meadow.grass, frames: scene.__meadow.frames };
    });
    t.check("only one compact mesh and twelve maps load within 8 MB",
      result.meshes === 1 && result.textures === 12 && result.bytes > 0 && result.bytes < 8_000_000, JSON.stringify(result));
    t.check("the smaller grass budget reaches the renderer", result.grass === 75_000);
    await tab.setViewportSize({ width: 686, height: 1097 });
    await tab.waitForFunction(n => window.__shell.scene()?.frames > n + 6, result.frames);
    await tab.touchscreen.tap(220, 340);
    await tab.waitForFunction(() => window.__shell.place() === "today");
    t.check("the real painting keeps moving after rotation and accepts touch",
      await tab.evaluate(() => window.__shell.health().picture === "meadow:tablet"));
  } else console.log("Real tablet art not exercised. Run prepare-tablet.mjs on a PC with graphics.");
  // Advance just this page's clock. A dead renderer may never report an error.
  await tab.route(entry, r => r.fulfill({ contentType: "text/html", body: "<body>loading</body>" }));
  await tab.clock.install();
  await tab.reload();
  await tab.waitForFunction(() => window.__shell?.state() && document.querySelector("#scene").src.includes("/tablet/"));
  await tab.clock.fastForward(23_000);
  await picture("photo");
  t.check("a silent renderer is released after the startup grace period", await tab.evaluate(() => document.querySelector("#scene").hidden));
  t.check("the trial never asks for desktop artwork", desktop.length === 0, desktop.join(", "));
  t.check("the PC stays on its own picture", await pc.evaluate(() => window.__shell.health().picture === "photo"));
  t.check("no tablet page errors", errors.length === 0, errors.join(" "));
});
