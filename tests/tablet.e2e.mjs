// The PC, then a second browser with its own cookie and a tablet's touch screen.
// No home data, live pairing keys, network addresses or hardware are needed.
import { runCheck } from "./harness.mjs";

await runCheck({ id: "tablet" }, async (t) => {
  const { check, brain } = t;
  const pc = await t.openWall();
  await t.setTime(14, 0);
  await t.sampleFamily();
  await t.tapPainting();
  await pc.click('[data-action="connect"]');
  await pc.click("#connect-wall");
  const qr = pc.locator("#connect meadow-qr");
  const read = () => qr.getAttribute("text");
  const url = new URL(await read());
  const code = (await t.state()).phone.code;
  check("the tablet scan opens /wall with the one-use code only in the fragment",
    url.port === String(brain.lanPort) && url.pathname === "/wall" && url.hash === "#" + code && !url.search);
  check("manual fallback matches the QR", (await pc.innerText("#connect-words")).replace(/\s+/g, "").includes(url.host + "/wall") &&
    (await pc.innerText("#connect-words")).replace(/\s+/g, "").includes(code));
  const address = pc.locator("#connect-address");
  if (await address.isVisible()) {
    await address.click();
    const name = new URL(await read());
    check("a local name keeps the tablet path, port and code", name.hostname.endsWith(".local") && name.port === url.port && name.pathname === url.pathname && name.hash === url.hash);
    await address.click();
    check("one tap gets the numeric address back", (await read()) === url.href);
  }
  await pc.click("#connect-phone");
  check("switching back opens the phone view", new URL(await read()).pathname === "/");
  await pc.click("#connect-wall");
  // Use only a made-up name and digits in the saved picture.
  await pc.evaluate(() => {
    document.querySelector("#connect meadow-qr").setAttribute("text", "http://meadow.local:8481/wall#123456");
    const words = document.querySelectorAll("#connect-words b");
    words[0].textContent = "meadow.local:8481/wall";
    words[1].textContent = "123 456";
    document.querySelector("#connect-address").textContent = "Use IP address";
  });
  await t.shot("pair-tablet", pc);
  const ctx = await t.newContext({ viewport: { width: 800, height: 1280 }, isMobile: true, hasTouch: true });
  const tab = await ctx.newPage();
  const errors = [];
  tab.on("pageerror", (e) => errors.push(e.message));
  const wait = (fn, arg) => tab.waitForFunction(fn, arg, { timeout: 20_000 });
  url.host = new URL(brain.phoneUrl).host; // the test server binds loopback only
  await tab.goto(url.href);
  await wait(() => window.__shell?.state() && window.__shell.scene()?.ready);
  check("one scan pairs into the painting with no digits left in history", !tab.url().includes("#") && tab.url().endsWith("/wall"));
  await pc.locator("#connect").waitFor({ state: "hidden" });
  check("a used code is cleared from the PC", !(await qr.count()) && !(await pc.innerText("#connect-words")));
  await tab.touchscreen.tap(400, 450);
  await wait(() => window.__shell.place() === "today");
  await t.shot("today", tab);
  for (const [width, height] of [[800, 1280], [600, 960], [720, 1280]]) {
    await tab.setViewportSize({ width, height });
    await wait((h) => Number(document.querySelector("#stage").style.getPropertyValue("--fit")) === h / 1920, height);
    const fits = await tab.evaluate(() => {
      const r = document.querySelector('[data-action="connect"]').getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth + 1 && r.top > 0 && r.bottom <= innerHeight + 1 && r.height >= 40;
    });
    check("Today’s pairing target fits and is reachable at " + width + " × " + height, fits);
  }
  await tab.setViewportSize({ width: 800, height: 1280 });
  await tab.tap('[data-action="connect"]');
  await tab.tap("#connect-wall");
  const bounds = await tab.locator("#connect .panel").boundingBox();
  check("the full dialog fits in portrait", bounds.y >= 0 && bounds.y + bounds.height <= 1280);
  await tab.tap("#connect-done");
  await tab.evaluate(() => window.__shell.call("screen.level", { level: "lighter", fps: 11 }));
  await t.call("screen.level", { level: "full", fps: 60 });
  await wait(() => window.__shell.state().screen?.level === "lighter");
  check("automatic graphics do not fight between PC and tablet", (await t.state()).screen.level === "full");
  await tab.evaluate(() => { window.sentinel = "preserve"; });
  await ctx.setOffline(true);
  await wait(() => document.querySelector("#status").textContent.includes("Reconnecting"));
  await t.call("settings.set", { quality: "light" });
  await ctx.setOffline(false);
  await wait(() => window.__shell.state().settings.quality === "light" && document.querySelector("#status").hidden);
  check("Wi-Fi returns with current settings and no reload", await tab.evaluate(() => window.sentinel === "preserve"));
  // Force the same stale-socket path as a long sleep without waiting overnight.
  const another = tab.waitForRequest((r) => r.url().includes("/api/events?"), { timeout: 8000 });
  await tab.evaluate(() => {
    const real = Date.now;
    Date.now = () => real() + 60_000;
    document.dispatchEvent(new Event("visibilitychange"));
    Date.now = real;
  });
  await another;
  await wait(() => document.querySelector("#status").hidden);
  check("waking a stale screen reopens the stream in place", await tab.evaluate(() => window.sentinel === "preserve"));
  const boot = (await t.state()).boot;
  await brain.restart();
  await wait((b) => window.__shell?.state()?.boot && window.__shell.state().boot !== b, boot);
  check("a brain restart keeps the pairing, page and individual picture settings",
    await tab.evaluate(() => window.sentinel === "preserve" && window.__shell.state().screen.level === "lighter") && (await t.state()).screen.level === "full");
  await t.call("lock.setPin", { pin: "4821" });
  await t.call("lock.unlock", { pin: "4821" });
  await wait(() => window.__shell.state().lock.pin);
  check("unlocking the PC does not unlock a shared tablet", (await t.state()).lock.may === "yes" && await tab.evaluate(() => window.__shell.state().lock.may === "pin"));
  await t.waitFor(() => window.__shell.state().lock.may === "yes");
  await pc.evaluate(() => window.__shell.openToday());
  await pc.click('[data-action="connect"]');
  await qr.waitFor();
  const second = await t.newContext();
  const companion = await second.newPage();
  const protectedCode = new URL(await read()).hash;
  await companion.goto(brain.phoneUrl + protectedCode);
  await pc.locator("#connect").waitFor({ state: "hidden", timeout: 10_000 });
  check("a PIN-protected scan clears even though state never carries the digits",
    !(await qr.count()) && (await t.state()).phone.code === "");
  const device = (await tab.evaluate(() => window.__shell.call("phone.devices"))).phones.find((p) => p.here);
  await t.call("phone.remove", { device: device.id });
  await tab.locator("#code").waitFor({ timeout: 10_000 });
  check("removing an open tablet immediately returns it to pairing",
    await tab.evaluate(async () => !window.__shell && (await fetch("/api/registry")).status === 401));
  // A light wall never needs the 3D model. The same painting remains
  // touchable when a full-size scene takes a long time to arrive.
  const light = await t.newContext({ viewport: { width: 800, height: 1280 }, hasTouch: true });
  const lite = await light.newPage();
  let art = 0;
  lite.on("request", (r) => { if (/meadow2|jacaranda_tree|leafy_grass/.test(r.url())) art++; });
  await lite.goto(brain.url + "?picture=photo&check=1");
  await lite.waitForFunction(() => window.__shell?.health().picture === "photo" && document.querySelector("#preview").naturalWidth > 0);
  await lite.touchscreen.tap(400, 470);
  await lite.waitForFunction(() => window.__shell.place() === "today");
  check("the saved painting is touchable with no 3D transfer", !art);
  await lite.waitForFunction(() => document.querySelector("#status").textContent.includes("reconnects"));
  check("the on-screen field check reports this session", await lite.evaluate(() => window.__shell.health().connected));
  const counters = () => lite.evaluate(() => JSON.parse(sessionStorage.getItem("meadow.wall.check")));
  const beforeCheck = await counters();
  await light.setOffline(true);
  await lite.waitForFunction(() => !window.__shell.health().connected);
  await light.setOffline(false);
  await lite.waitForFunction(() => window.__shell.health().recoveries === 1);
  await lite.reload();
  await lite.waitForFunction(() => window.__shell?.health().connected);
  const afterCheck = await counters();
  check("the overnight check keeps only its start, reload and reconnect counts",
    beforeCheck[0] > 0 && JSON.stringify(afterCheck) === JSON.stringify([beforeCheck[0], 1, 1]));
  await lite.waitForFunction(() => document.querySelector("#status").textContent.includes("1 reload"));
  check("a reload and a reconnect show separately on screen", (await lite.innerText("#status")).includes("1 reconnect"));
  await t.shot("check-after-reload", lite);
  await lite.goto(brain.url + "?check=1&picture=photo");
  await lite.waitForFunction(() => window.__shell?.health().connected);
  check("a new trial link starts clean", (await counters()).slice(1).every(value => value === 0));
  const restricted = await light.newPage();
  await restricted.addInitScript(() => {
    Object.defineProperty(window, "sessionStorage", { get() { throw new Error("storage denied"); } });
  });
  await restricted.goto(brain.url + "?picture=photo&check=1");
  await restricted.waitForFunction(() => document.querySelector("#status").textContent.includes("page only"));
  check("blocked storage leaves a live wall with per-page counters", await restricted.evaluate(() => window.__shell.health().connected));
  await restricted.close();
  await lite.route("**/scene/meadow/meadow2.html*", (r) => r.request().method() === "HEAD" ? r.fulfill({ status: 200 }) : r.fulfill({ contentType: "text/html", body: "<body>waiting</body>" }));
  await lite.goto(brain.url);
  await lite.waitForFunction(() => window.__shell?.state() && document.querySelector("#preview").naturalWidth > 0);
  await lite.touchscreen.tap(400, 470);
  await lite.waitForFunction(() => window.__shell.place() === "today");
  check("a stalled 3D scene leaves the wall usable", await lite.evaluate(() => window.__shell.health().picture === "loading"));
  check("no JavaScript errors on the tablet", errors.length === 0, errors.join(" "));
});
