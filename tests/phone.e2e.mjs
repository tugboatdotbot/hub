// Phone-setup check. Starts Meadow's brain with a fresh data file (the sample town, so the setup card
// shows) and the phone server on this PC only, then plays both sides: the wall at 1080 x 1920 and a
// phone at 390 x 844. This is the first five minutes: the phone opens the address the
// wall's code holds, is paired without typing, says whose it is, finds a town by ZIP code and names the
// household; the wall picks it up. Also checks what an unpaired phone or another site can't do.
// (The phone's home page and applets: phone-home.e2e.mjs.)
// The painting is a still picture here (tests/harness.mjs); wall.e2e.mjs draws the real one.
//
//   node tests/phone.e2e.mjs
//
// The phone server listens on 127.0.0.1 here, so Windows doesn't ask about its firewall. On the Linux
// box it listens on the home network; platforms/linux/test-vm.ps1 checks that from another machine.

import { runCheck } from "./harness.mjs";

/** What a page's head says about the home screen: its manifest, the iPhone's icon, and opening as an app. */
const homeHead = (page) => page.evaluate(() => ({
  manifest: document.querySelector("link[rel=manifest]")?.getAttribute("href") ?? "",
  apple: document.querySelector("link[rel=apple-touch-icon]")?.getAttribute("href") ?? "",
  app: document.querySelector("meta[name=apple-mobile-web-app-capable]")?.content === "yes" && document.querySelector("meta[name=mobile-web-app-capable]")?.content === "yes",
  title: document.querySelector("meta[name=apple-mobile-web-app-title]")?.content ?? "",
  // The browser's bar and an iPhone's status bar: the paper colour on a phone, the wall's dark surround on a tablet.
  colors: `${document.querySelector("meta[name=theme-color]")?.content} ${document.querySelector("meta[name=apple-mobile-web-app-status-bar-style]")?.content}`,
}));
/** A PNG's width and height, from its header. */
const pngSize = (b) => b.length > 24 && b.toString("latin1", 1, 4) === "PNG" ? `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}` : "not a PNG";

await runCheck({
  id: "phone", shots: "previews/os", results: "phone-checks.json", label: "phone checks",
  // Not a test brain: a test brain hides the setup card, which is what this check is about.
  brain: { test: false, weather: false, lan: true },
}, async (t) => {
  const { check } = t;
  const PHONE = t.brain.phoneUrl, LAN = t.brain.lanPort;

  // ---- the wall: the setup card shows the address and a code ----
  const wall = await t.openWall({ ready: false });
  const up = await t.waitPick("setup");
  check("a fresh wall shows how to set it up", up);
  await wall.waitForSelector("#slide .card .big", { timeout: 10_000 });
  await t.waitFor(() => window.__shell.scene()?.ready); // the painting (a still picture here) is in place
  const code = (await wall.locator("#slide .card .big").first().textContent()).replace(/\s/g, "");
  const cardText = await wall.locator("#slide .card").first().innerText();
  check("the card gives a phone address and a six-digit code", /^\d{6}$/.test(code) && cardText.includes(`:${LAN}`), cardText.replace(/\s+/g, " ").slice(0, 120));
  await t.shot("14-setup-card");

  // ---- a phone that isn't paired ----
  const phoneCtx = await t.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const phone = await phoneCtx.newPage();
  await phone.goto(PHONE);
  check("an unpaired phone is asked for the code", await phone.locator("#code").isVisible());
  const blocked = await phone.evaluate(async () => {
    const a = await fetch("/api/state").then((r) => r.status);
    const b = await fetch("/api/call", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ method: "settings.set", params: { members: ["Mallory"] } }) }).then((r) => r.status);
    return [a, b];
  });
  check("an unpaired phone can't read or change settings", blocked[0] === 401 && blocked[1] === 401, blocked.join(", "));
  await phone.fill("#code", "000000" === code ? "111111" : "000000");
  await phone.click("button[type=submit]");
  await phone.waitForFunction(() => document.getElementById("msg").textContent.length > 0);
  check("a wrong code is refused in plain words", (await phone.textContent("#msg")).includes("doesn't match"));
  await t.shot("15-phone-pair", phone);

  // ---- the home screen: the manifest and icons reach any device, paired or not (they are fetched without the cookie) ----
  const manifests = {};
  for (const which of ["meadow", "wall"]) {
    const res = await fetch(`${PHONE}${which}.webmanifest`);
    const m = await res.json().catch(() => null);
    manifests[which] = m;
    check(`${which}.webmanifest is sent as a manifest to an unpaired device, and reads`, res.status === 200 && res.headers.get("content-type")?.startsWith("application/manifest+json") && m?.short_name === "Tugboat Hub", `${res.status} ${res.headers.get("content-type")}`);
  }
  const m = manifests.meadow ?? {};
  check("the phone's manifest opens Meadow's home page without the browser's bars, in the kit's paper colour",
    m.start_url === "/" && m.scope === "/" && m.display === "standalone" && m.theme_color === "#f7f5ee" && m.background_color === "#f7f5ee", JSON.stringify({ start: m.start_url, display: m.display }));
  check("the wall's manifest opens /wall full screen, in the wall's dark surround", manifests.wall?.start_url === "/wall" && manifests.wall?.display === "fullscreen" && manifests.wall?.theme_color === "#0b120d" && manifests.wall?.background_color === "#0b120d");
  const icons = [...(m.icons ?? []).map((i) => [i.src, i.sizes, i.purpose]), ["/icons/apple-touch-icon.png", "180x180", "apple"]];
  const got = [];
  for (const [src, sizes, purpose] of icons) {
    const res = await fetch(new URL(src, PHONE));
    const size = res.ok && res.headers.get("content-type") === "image/png" ? pngSize(Buffer.from(await res.arrayBuffer())) : `${res.status} ${res.headers.get("content-type")}`;
    got.push(`${purpose} ${size}`);
    check(`the ${purpose} icon ${src} is a ${sizes} PNG`, size === sizes, size);
  }
  check("the icons include 192, 512 and a maskable 512", ["any 192x192", "any 512x512", "maskable 512x512"].every((x) => got.includes(x)), got.join(", "));
  const pairHead = await homeHead(phone);
  check("the code page names the manifest and the iPhone's icon, in the paper colour", pairHead.manifest === "/meadow.webmanifest" && pairHead.apple === "/icons/apple-touch-icon.png" && pairHead.app && pairHead.title === "Tugboat Hub" && pairHead.colors === "#f7f5ee default", JSON.stringify(pairHead));
  // An iPhone's home-screen Meadow keeps its own cookies, so it starts at the code page: it says why, and to type the code.
  const appCtx = await t.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await appCtx.addInitScript(() => Object.defineProperty(Navigator.prototype, "standalone", { get: () => true }));
  const app = await appCtx.newPage();
  await app.goto(PHONE);
  check("opened from an iPhone's home screen, the code page says it pairs once more and to type the code", /pairs once more.*Type the six-digit code/.test(await app.textContent("#how")) && await app.locator("#code").isVisible());
  await t.shot("15c-phone-pair-home-screen", app);
  await appCtx.close();

  // ---- the first five minutes: scan, whose phone, where, who. Nothing but names is typed. ----
  const scan = await wall.locator("#slide .card meadow-qr").getAttribute("text").catch(() => null);
  check("the setup card has a code for a phone's camera: the address and the six digits", scan === `http://${cardText.match(/[\d.]+:\d+/)?.[0]}/#${code}`, String(scan).replace(/\d{6}$/, "······"));
  await phone.goto(`${PHONE}#${code}`); // what the camera opens (here on 127.0.0.1, where this check's phone server listens)
  const whose = await phone.getByText("Whose phone is this?").waitFor({ timeout: 10_000 }).then(() => true, () => false);
  check("one scan pairs the phone and asks whose it is; no code is typed", whose && !(await phone.locator("#code").count()));
  await phone.getByLabel("Your first name").fill("Sam");
  await phone.getByRole("button", { name: "This is my phone" }).click();
  await phone.getByRole("heading", { name: "Where are you?" }).waitFor({ timeout: 10_000 });
  await phone.getByLabel("Town or ZIP code").fill("62701");
  const hit = phone.locator("#ask .found button").first();
  await hit.waitFor({ timeout: 5000 });
  const label = await hit.textContent();
  check("a ZIP code finds its town", label === "62701 · near Springfield, IL", label);
  await t.shot("15b-phone-where", phone);
  await hit.click();
  await phone.getByRole("heading", { name: "Who lives here?" }).waitFor({ timeout: 10_000 });
  await phone.getByLabel("Names, separated by commas").fill("Alex");
  await phone.getByRole("button", { name: "Add them" }).click();
  // (With the Calendar applet installed, one more step offers a calendar. It has Later, like the rest.)
  await phone.waitForFunction(() => window.__phone.place() === "home" || /calendar/i.test(document.querySelector("#ask h1")?.textContent ?? ""), null, { timeout: 10_000 });
  if (await phone.evaluate(() => window.__phone.place() === "ask")) await phone.getByRole("button", { name: "Later", exact: true }).click();
  await phone.waitForFunction(() => window.__phone.place() === "home");
  check("then the phone is at Home, and says whose it is", (await phone.locator("#me").textContent()) === "Sam's phone" && /^Springfield, IL.* · Connected to the wall$/.test(await phone.locator("#foot").textContent()), await phone.locator("#foot").textContent());
  await t.shot("16-phone-home", phone);
  const homeTags = await homeHead(phone);
  check("a paired phone's home page names the manifest and the iPhone's icon, in the paper colour", homeTags.manifest === "/meadow.webmanifest" && homeTags.apple === "/icons/apple-touch-icon.png" && homeTags.app && homeTags.colors === "#f7f5ee default", JSON.stringify(homeTags));

  const moved = await t.waitFor(() => {
    const s = window.__shell.state();
    return s.settings.town.name.startsWith("Springfield, IL") && !s.settings.town.sample && s.pick.slide !== "setup";
  }, null, 10_000);
  check("the wall takes the new town and drops the setup card", moved);
  const s = await t.state();
  check("names from the phone reach the wall", s.settings.members.join(",") === "Sam,Alex" && s.settings.people.every((p) => p.id && p.color));
  check("a used code is replaced on the wall", /^\d{6}$/.test(s.phone.code) && s.phone.code !== code);

  // ---- Settings on the phone ----
  await phone.click("#settings-link");
  await phone.waitForSelector("#find");
  await phone.waitForFunction(() => document.getElementById("town").value.length > 0);
  check("Settings on the phone shows the town and the people", (await phone.inputValue("#town")).startsWith("Springfield, IL") && (await phone.locator("#people .person").count()) === 2);
  await phone.fill("#quiet-start", "21:30");
  await phone.click("#save");
  await phone.waitForFunction(() => document.getElementById("msg").textContent.startsWith("Saved"), null, { timeout: 5000 }).catch(() => {});
  check("the phone saves", (await phone.textContent("#msg")).startsWith("Saved") && (await t.waitFor(() => window.__shell.state().settings.quietHours.start === "21:30")), await phone.textContent("#msg"));
  await t.shot("16-phone-settings", phone);

  // ---- Today's last row connects another phone ----
  await t.tapPainting();
  await wall.getByRole("button", { name: "Connect a phone" }).click();
  await wall.locator("#connect meadow-qr").waitFor();
  const foot = await wall.textContent("#connect-words");
  check("Today's \"Connect a phone\" shows the phone address and the new code", foot.includes(`:${LAN}`) && foot.replace(/\s/g, "").includes(s.phone.code), foot);
  await t.shot("17-connect-phone");
  await wall.click("#connect-done");
  await t.home();

  // ---- what a paired phone still can't do, and what other sites can't do ----
  const limits = await phone.evaluate(async () => {
    const post = (body) => fetch("/api/call", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.status);
    return [await post({ method: "timers.start", params: { label: "x", minutes: 1 } }), await post({ method: "test.clock", params: { byMs: 1 } })];
  });
  check("a paired phone's own pages can only change settings", limits.every((x) => x === 403), limits.join(", "));
  const cookies = await phoneCtx.cookies();
  const other = await fetch(`${PHONE}api/call`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://evil.example", Cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") },
    body: JSON.stringify({ method: "settings.set", params: { members: ["Mallory"] } }),
  }).then((r) => r.status);
  check("another site can't change settings, even with the phone's cookie", other === 403, String(other));

  // ---- a tablet on the same Wi-Fi shows the whole wall, once paired with the code from the wall ----
  const tabCtx = await t.newContext({ viewport: { width: 800, height: 1280 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true });
  const tab = await tabCtx.newPage();
  await tab.goto(`${PHONE}wall`);
  check("an unpaired tablet is asked for the code before it sees the wall", await tab.locator("#code").isVisible());
  const tabPair = await homeHead(tab);
  check("the tablet's code page names the wall's manifest, in the wall's dark colours", tabPair.manifest === "/wall.webmanifest" && tabPair.colors === "#0b120d black", JSON.stringify(tabPair));
  await tab.fill("#code", await wall.evaluate(() => window.__shell.state().phone.code));
  await tab.click("button[type=submit]");
  const shown = await t.waitFor(() => window.__shell?.scene()?.ready, null, 120_000, tab);
  check("with the code, the tablet shows the wall and its painting", shown);
  const tabWall = await homeHead(tab);
  check("the wall on a tablet names the wall's manifest; its bars are dark, as the wall's surround is day and night", tabWall.manifest === "/wall.webmanifest" && tabWall.colors === "#0b120d black", JSON.stringify(tabWall));
  await tab.evaluate(() => window.__shell.call("wall.show", { slide: "meadow-alone" }));
  const both = await t.waitPick("meadow-alone", 10_000);
  check("a touch on the tablet reaches the wall's core", both);
  await t.shot("23-tablet-wall", tab);
  // An applet on the tablet: its sealed frame can't carry the pairing, so its files come from under the key the
  // page was given (src/core/phone-server.ts).
  await tab.evaluate(() => window.__shell.call("wall.focus", { applet: "note" }));
  const sealed = await t.applet(tab).locator("#post").waitFor({ timeout: 15_000 }).then(() => true, () => false);
  check("an applet opens on the tablet, in its sealed frame", sealed && await tab.evaluate(() => document.getElementById("applet-frame").getAttribute("sandbox") === "allow-scripts" && document.getElementById("applet-frame").src.includes("/f/")));
  await tab.evaluate(() => window.__shell.call("wall.focus", { applet: null }));
  const token = await tab.evaluate(() => window.MEADOW_TOKEN);
  const noCookie = await fetch(`${PHONE}api/call`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: PHONE.slice(0, -1), "X-Meadow-Token": token },
    body: JSON.stringify({ method: "wall.show", params: { slide: "meadow-alone" }, caller: "shell" }),
  }).then((r) => r.status);
  check("the wall page's key does nothing without a paired device", noCookie === 401, String(noCookie));
  const screenSide = await fetch(`${PHONE}api/events`).then((r) => r.status);
  check("an unpaired device gets none of the wall's live data", screenSide === 401 || screenSide === 404, String(screenSide));
});
