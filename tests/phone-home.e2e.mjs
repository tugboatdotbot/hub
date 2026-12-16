// The phone's home page and its applets, getting around on a
// phone, scan to connect, and the steps of a new household.
// Stand-in Chores, Lists and Meals (tests/standins.mjs) are the applets with a phone view; Timer and Cook have none.
//
//   node tests/phone-home.e2e.mjs        pictures go to previews/v0.1/phone-home/

import { runCheck } from "./harness.mjs";
import { standIns, familyDay } from "./standins.mjs";

const ext = standIns();
const out = await runCheck({ id: "phone-home", brain: { args: ext.args }, exit: false }, async (t) => {
  const { check } = t;
  const PHONE = t.brain.phoneUrl;
  const wall = await t.openWall();
  const people = await t.sampleFamily();
  const [ana, dad, mia, sam] = people;
  await t.setTime(16, 0);
  await familyDay(t, people);
  await t.openWall(); // as after a restart: the stale applets are loaded unseen and hand in the day
  const visit = async (id) => {
    await t.call("wall.focus", { applet: id });
    await t.applet().locator("html[data-ready]").waitFor({ timeout: 10_000 });
    await t.waitFor((x) => !window.__shell.state().stale.includes(x), id, 10_000);
    await wall.waitForTimeout(300);
    await t.call("wall.focus", { applet: null });
    await t.waitFor(() => !window.__shell.state().focus && window.__shell.place() === "meadow");
  };
  for (const id of ["chores", "lists", "meals"]) await visit(id);
  const post = (page, body) => page.evaluate((b) => fetch("/api/call", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, ...(await r.json().catch(() => ({}))) })), body);
  const pplace = (page) => page.evaluate(() => window.__phone.place());
  const ready = (page) => page.waitForFunction(() => window.__phone?.ready, null, { timeout: 10_000 });
  const appReady = (page) => t.applet(page).locator("html[data-ready]").waitFor({ timeout: 10_000 });

  // ---- check 1: not paired ----
  const stranger = await t.openPhone({ pair: false });
  const pages = [];
  for (const path of ["", "a/chores", "settings", "wall", "anything/else"]) {
    await stranger.goto(PHONE + path);
    pages.push(await stranger.locator("#code").isVisible());
  }
  const shut = await stranger.evaluate(async () => {
    const out = [];
    for (const path of ["/ext/applets/chores/index.html", "/ext/applets/chores/applet.json", "/kit/kit.js", "/shell/phone.js", "/api/phone/events", "/api/phone/state", "/api/events", "/api/registry", "/api/state", "/f/guess/ext/applets/chores/index.html"]) out.push((await fetch(path)).status);
    return out;
  });
  check("3.1 an unpaired phone gets the code page at every address", pages.every(Boolean), pages.join(" "));
  check("3.1 and nothing from the applets' files or the stream", shut.every((x) => x === 401), shut.join(" "));

  // ---- scan to connect: the code the wall shows opens Meadow already paired; nothing is typed ----
  await t.tapPainting();
  await wall.getByRole("button", { name: "Connect a phone" }).click();
  await wall.locator("#connect meadow-qr").waitFor();
  const scan = await wall.locator("#connect meadow-qr").getAttribute("text");
  const code = (await t.state()).phone.code;
  check("the wall's code to scan holds the phone address and the six digits", scan === `${PHONE}#${code}` || scan.endsWith(`:${t.brain.lanPort}/#${code}`), scan.replace(/\d{6}$/, "······"));
  await wall.click("#connect-done");
  await t.home();
  await stranger.goto(`${PHONE}#${code}`);
  const asked = await stranger.getByText("Whose phone is this?").waitFor({ timeout: 10_000 }).then(() => true, () => false);
  check("one scan opens Meadow and pairs the phone, with nothing typed", asked && !(await stranger.locator("#code").count()) && !stranger.url().includes("#"), stranger.url());
  check("the used code is replaced on the wall", (await t.state()).phone.code !== code);

  // ---- check 10: whose phone, once ----
  const names = await stranger.locator("#ask .choices button").allInnerTexts();
  check("3.10 a new pairing asks whose phone it is, with the household's people and \"It's shared\"", names.join(",") === "Ana,Dad,Mia,Sam,It's shared", names.join(","));
  await t.shot("phone-whose", stranger);
  await stranger.getByRole("button", { name: "It's shared", exact: true }).click();
  // (A household that hasn't said where it is gets the next step: where are you. Each step has Later.)
  await stranger.getByRole("heading", { name: "Where are you?" }).waitFor({ timeout: 5000 });
  await t.shot("phone-setup-town", stranger);
  await stranger.getByRole("button", { name: "Later", exact: true }).click();
  // The last step offers a calendar: it lands on the Calendars part of Settings, filled in, and Home is one tap back.
  await stranger.getByRole("heading", { name: "Add a calendar?" }).waitFor({ timeout: 5000 });
  await stranger.getByRole("link", { name: "Add a calendar" }).click();
  await stranger.waitForURL(/\/settings#calendars$/, { timeout: 8000 }).catch(() => {});
  const landed = await stranger.waitForFunction(() => {
    const part = document.getElementById("calendars"), top = part?.getBoundingClientRect().top;
    return location.pathname === "/settings" && part.children.length > 0 && /calendar/i.test(part.innerText) && top > -2 && top < innerHeight / 3 && document.querySelector("#calendars button, #calendars input") !== null;
  }, null, { timeout: 8000 }).then(() => true, () => false);
  await stranger.waitForTimeout(400); // the page has stopped growing
  const stayed = await stranger.evaluate(() => { const top = document.getElementById("calendars").getBoundingClientRect().top; return top > -2 && top < innerHeight / 3; });
  check("the first five minutes' Add a calendar lands on Calendars in Settings, on the phone", landed && stayed, await stranger.evaluate(() => `${location.pathname}${location.hash}, Calendars ${Math.round(document.getElementById("calendars")?.getBoundingClientRect().top)} px down`));
  await t.shot("phone-settings-calendars", stranger);
  await stranger.click("#back-home");
  await ready(stranger);
  await stranger.waitForFunction(() => window.__phone.place() === "home");
  check("3.10 \"It's shared\" is accepted", (await stranger.evaluate(() => window.__phone.state().me)).person === null && (await stranger.locator("#me").textContent()) === "A shared phone");
  await stranger.reload();
  await ready(stranger);
  check("3.10 and it isn't asked again", (await pplace(stranger)) === "home");
  const shared = stranger;

  // ---- check 2 and Home ----
  const phone = await t.openPhone({ whose: "Sam" });
  await ready(phone);
  const rows = await phone.locator("#applets [data-applet]").evaluateAll((els) => els.map((e) => e.dataset.applet));
  check("3.2 Home lists the applets with a phone view, and not Timer or Cook", ["chores", "lists", "meals"].every((x) => rows.includes(x)) && !rows.includes("timer") && !rows.includes("cook") && !rows.includes("note"), rows.join(" "));
  const hint = await phone.locator('[data-applet="chores"] .row-hint').textContent();
  const order = await phone.evaluate(() => ["top", "today", "applets", "settings-link", "foot"].map((id) => Math.round(document.getElementById(id).getBoundingClientRect().top)));
  check("Home is Meadow's name, Today, one row per applet with its hint, then Settings and a quiet line", order.every((y, i) => i === 0 || y > order[i - 1]) && hint === "Who still has chores today" && /Connected to the wall/.test(await phone.locator("#foot").textContent()), `${hint}; tops ${order.join(" ")}`);

  // ---- check 9: Today on the phone ----
  await wall.evaluate(() => window.__shell.openToday());
  await t.waitFor(() => document.querySelectorAll("#today-board .card").length >= 3);
  const onWall = await wall.evaluate(() => [...document.querySelectorAll("#today-board .card")].map((c) => c.dataset.card));
  const onPhone = await phone.evaluate(() => window.__phone.today());
  const choreRows = await phone.locator('#today-board [data-card="chores.left"] .row').allInnerTexts();
  check("3.9 Today on the phone lists the same things as Today on the wall", onPhone.join() === onWall.join() && onPhone.length >= 3, `${onPhone.join(" ")} | wall: ${onWall.join(" ")}`);
  check("3.9 with this phone's person first", /^Sam/.test(choreRows[0] ?? ""), choreRows.map((r) => r.replace(/\s+/g, " ")).join(" / "));
  await t.shot("phone-home", phone);
  await t.home();

  // ---- getting around, check 9: each place has an address ----
  await phone.locator('#today-board [data-card="chores.left"]').click();
  await appReady(phone);
  const at1 = new URL(phone.url());
  check("9.9 a card on Today opens its applet at what the card was about, at its own address", at1.pathname === "/a/chores" && at1.searchParams.get("view") === "today" && (await pplace(phone)) === "applet", at1.pathname + at1.search);
  const bar = await phone.evaluate(() => ({ back: document.getElementById("home").textContent, name: document.getElementById("applet-name").textContent }));
  const own = await t.applet(phone).getByRole("button", { name: /^(‹|<|back$|close|home$)/i }).count();
  check("an applet sits under the phone's own bar: a way back and its name, never drawn by the applet", bar.back === "‹ Home" && bar.name === "Chores" && own === 0, JSON.stringify(bar));
  await t.shot("phone-applet", phone);
  await phone.goBack();
  await phone.waitForFunction(() => window.__phone.place() === "home");
  check("3.6 the phone's own back button returns from an applet to Home", new URL(phone.url()).pathname === "/");
  await phone.click('[data-applet="chores"]');
  await appReady(phone);
  await t.applet(phone).locator("#list").getByText("Bins out").click(); // for anyone: asks who did it, in a sheet
  await phone.waitForFunction(() => window.__phone.place() === "sheet");
  await t.shot("phone-sheet", phone);
  await phone.goBack();
  await phone.waitForFunction(() => window.__phone.place() === "applet");
  check("9.9 browser back closes a sheet and stays in the applet", new URL(phone.url()).pathname === "/a/chores" && await t.applet(phone).locator("meadow-sheet[open]").count() === 0);
  // A page may close one sheet and open the next in the same turn ("Who did it?", then "How many stars?").
  await phone.waitForTimeout(400); // (the list has drawn itself again after the sheet closed)
  await t.applet(phone).locator("#list").getByText("Bins out").click();
  await phone.waitForFunction(() => window.__phone.place() === "sheet");
  const chores0 = (await phone.locator("#applet-frame").elementHandle()).contentFrame();
  await (await chores0).evaluate(() => {
    const next = Object.assign(document.createElement("meadow-sheet"), { id: "next" });
    next.setAttribute("heading", "And then?");
    document.body.append(next);
    document.getElementById("who").close();
    next.show();
  });
  await phone.waitForTimeout(600);
  const second = { place: await pplace(phone), open: await t.applet(phone).locator("meadow-sheet#next[open]").count(), at: new URL(phone.url()).pathname + new URL(phone.url()).hash };
  await phone.goBack();
  await phone.waitForFunction(() => window.__phone.place() === "applet", null, { timeout: 3000 }).catch(() => {});
  check("a sheet opened as another closes stays open, and back closes it and stays in the applet", second.place === "sheet" && second.open === 1 && second.at === "/a/chores#sheet" && (await pplace(phone)) === "applet" && new URL(phone.url()).pathname === "/a/chores" && await t.applet(phone).locator("meadow-sheet[open]").count() === 0, JSON.stringify(second));
  await phone.reload();
  await ready(phone);
  await appReady(phone);
  check("9.9 reloading stays where you were", (await pplace(phone)) === "applet" && new URL(phone.url()).pathname === "/a/chores");
  await phone.click("#home");
  await phone.waitForFunction(() => window.__phone.place() === "home");
  check("9.9 after a reload, the bar's back still goes Home", new URL(phone.url()).pathname === "/");

  // ---- check 3: live, both ways ----
  await phone.click('[data-applet="lists"]');
  await appReady(phone);
  const before = await t.applet(phone).locator("#list [role=checkbox], #list input, #list li, #list .item").count();
  const t0 = Date.now();
  await t.applet(phone).getByRole("button", { name: "Add milk" }).click();
  const onWallToo = await t.waitFor(() => /7 things/.test(JSON.stringify(window.__shell.state().signals["lists.count"] ?? "")) || window.__shell.state().recordRevs?.lists?.item >= 7, null, 2000);
  const revAfter = (await t.state()).recordRevs;
  await t.openApplet("lists");
  const wallSees = await t.applet().locator("#list").getByText("Milk").count();
  check("3.3 an item added on the phone shows on the wall within two seconds", wallSees === 2, `${Date.now() - t0} ms to the wall's page; ${wallSees} Milk on the wall; ${JSON.stringify(revAfter?.lists ?? revAfter)}; ${onWallToo}`);
  await t.applet().getByRole("button", { name: "Add milk" }).click();
  const phoneSees = await t.applet(phone).locator("#list").getByText("Milk").nth(2).waitFor({ timeout: 2000 }).then(() => true, () => false);
  check("3.3 and the other way round", phoneSees, `${before} rows before`);
  await t.home();
  await phone.click("#home");
  await phone.waitForFunction(() => window.__phone.place() === "home");
  const count = await phone.locator('#today-board [data-card="lists.count"]').innerText();
  check("Today on the phone follows without reloading", await phone.locator('#today-board [data-card="lists.count"]').getByText("8 things").waitFor({ timeout: 5000 }).then(() => true, () => false), count.replace(/\s+/g, " "));

  // ---- the Undo bar, drawn by the phone's page ----
  await phone.click('[data-applet="chores"]');
  await appReady(phone);
  await t.applet(phone).getByRole("button", { name: "Remove the last chore" }).click();
  await phone.locator("#undo").waitFor({ timeout: 3000 });
  await t.shot("phone-undo", phone);
  const room = await phone.evaluate(() => ({ undo: document.getElementById("undo").getBoundingClientRect().top, frame: document.getElementById("applet-frames").getBoundingClientRect().bottom }));
  check("the phone's Undo bar sits under the applet, never over its bottom button", room.undo >= room.frame - 1, JSON.stringify(room));
  await phone.click("#undo-btn");
  check("an applet's Undo shows in the phone page's own bar and takes the change back", await t.applet(phone).getByText("Bins out").waitFor({ timeout: 5000 }).then(() => true, () => false) && await t.applet(phone).locator('[role="status"]').count() === 0);
  await phone.click("#home");
  await phone.waitForFunction(() => window.__phone.place() === "home");

  // ---- check 4: what a phone can't ask ----
  const limits = [
    await post(phone, { method: "timers.start", params: { requestId: "x", label: "x", seconds: 60 }, caller: "applet:timer" }), // not marked for phones
    await post(phone, { method: "wall.show", params: { slide: "meadow-alone" } }), // as the wall's own screen
    await post(phone, { method: "records.list", params: { kind: "item" }, caller: "card:lists.count" }), // as a card
    await post(phone, { method: "records.list", params: { kind: "chore" }, caller: "applet:lists" }), // another applet's records
  ].map((r) => r.status);
  const settingsOk = (await post(phone, { method: "settings.set", params: { quietHours: { start: "22:00", end: "06:30" } } })).status;
  check("3.4 a phone can't ask as an applet not marked for phones, as the wall's screen (except settings), or as a card", limits.every((x) => x >= 400 && x < 500) && settingsOk === 200, `${limits.join(" ")}; settings ${settingsOk}`);

  // ---- check 5: the stream carries no pairing code ----
  const wallCode = (await t.state()).phone.code;
  const stream = JSON.stringify(await phone.evaluate(() => window.__phone.state()));
  check("3.5 the phone's stream carries no pairing code", /^\d{6}$/.test(wallCode) && !stream.includes(wallCode) && !/"code"/.test(stream) && !/"pick"/.test(stream));

  // ---- checks 11 to 14: the grown-ups' PIN ----
  const refused = [];
  phone.on("dialog", () => refused.push("dialog"));
  check("3.11 with no PIN set, nothing anywhere asks for one", (await phone.locator(".pinpad").count()) === 0 && (await wall.locator(".pinpad").count()) === 0 && (await t.state()).lock.pin === false);
  // Mia's phone: a child's.
  const child = await t.openPhone({ whose: "Mia" });
  await ready(child);
  // An adult's phone sets the PIN in Settings: four digits, twice.
  const adult = await t.openPhone({ whose: "Dad" });
  await ready(adult);
  await adult.click("#settings-link");
  await adult.locator("#pin-set").waitFor();
  check("3.10 Settings shows whose phone this is, and it can be changed there", await adult.locator("#whose button.on").textContent() === "Dad" && await adult.locator("#whose button").count() === 5);
  const typePin = async (page, digits) => { for (const d of digits) await page.locator(".pinpad meadow-pin").getByRole("button", { name: d, exact: true }).click(); };
  await adult.click("#pin-set");
  await typePin(adult, "4821");
  await adult.getByRole("heading", { name: "Enter it again" }).waitFor({ timeout: 5000 });
  await t.shot("phone-pin", adult);
  await typePin(adult, "4821");
  // The wall's state stream and the phone's confirmation can arrive in either order.
  const [isSet, confirmed] = await Promise.all([
    t.waitFor(() => window.__shell.state().lock.pin === true, null, 5000),
    t.waitFor(() => document.querySelector("#pin-msg")?.textContent === "The PIN is set.", null, 5000, adult),
  ]);
  check("an adult's phone sets the PIN in Settings: four digits, twice", isSet && confirmed,
    "wall updated " + isSet + ", phone confirmed " + confirmed);
  await t.shot("phone-settings", adult);

  // 12: the wall asks before a grown-up thing, then not again for five minutes; ticking and lists never ask.
  await t.openApplet("chores");
  const beforeTick=(await t.state()).recordRevs?.chores?.done??0;
  await t.applet().locator("#list").getByText("Feed the cat").click();
  const ticked = await t.waitFor(rev => (window.__shell.state().recordRevs?.chores?.done ?? 0) > rev, beforeTick, 5000);
  const noPad = (await wall.locator(".pinpad").count()) === 0;
  await t.applet().getByRole("button", { name: 'Add "Water plants"' }).click();
  await wall.locator(".pinpad").waitFor({ timeout: 5000 });
  await typePin(wall, "1111");
  await wall.locator(".pinpad meadow-pin").getByText(/not the PIN|not it|wrong/i).waitFor({ timeout: 5000 }).catch(() => {});
  const wrong = (await wall.locator(".pinpad meadow-pin").innerText()).replace(/[\d\s]+|Clear|Delete/g, " ").trim();
  await wall.waitForTimeout(10_500); // someone goes to ask what the PIN is: the request waits for as long as the pad is up
  await typePin(wall, "4821");
  const added = await t.applet().getByText("Water plants").waitFor({ timeout: 5000 }).then(() => true, () => false);
  const gaveUp = await t.applet().locator("#error").textContent();
  check("a request doesn't give up while the number pad is up, however long that takes", added && gaveUp === "", gaveUp);
  await t.applet().getByRole("button", { name: 'Add "Water plants"' }).click();
  const again = await t.applet().getByText("Water plants").nth(1).waitFor({ timeout: 5000 }).then(() => true, () => false);
  check("3.12 with a PIN set the wall asks before a grown-up thing, refuses a wrong one, and doesn't ask again for five minutes", added && again && /not the PIN|not it|wrong/i.test(wrong) && (await wall.locator(".pinpad").count()) === 0, wrong);
  check("3.12 ticking a chore never asks", ticked && noPad);
  await t.home();
  await t.openApplet("lists");
  await t.applet().getByRole("button", { name: "Add milk" }).click();
  check("3.12 adding to a list never asks", (await t.applet().locator("#list").getByText("Milk").nth(3).waitFor({ timeout: 5000 }).then(() => true, () => false)) && (await wall.locator(".pinpad").count()) === 0);
  await t.home();
  await t.call("lock.close", {});
  await t.tapPainting();
  await wall.getByRole("button", { name: "Connect a phone" }).click();
  const padForCode = await wall.locator(".pinpad").waitFor({ timeout: 5000 }).then(() => true, () => false);
  await wall.locator(".pinpad-cancel").click();
  check("3.12 the wall asks before showing the pairing code", padForCode && (await t.state()).phone.code === "" && (await wall.locator("#connect").isHidden()));
  await t.home();

  // Settings on the wall's own computer: saving asks for the PIN; setting a new PIN there is refused.
  const local = await wall.context().newPage();
  await local.goto(`${t.brain.url}settings`);
  await local.locator("#people .person").first().waitFor();
  await local.click("#save");
  const padForSettings = await local.locator(".pinpad").waitFor({ timeout: 5000 }).then(() => true, () => false);
  await t.shot("wall-settings-pin", local);
  await local.locator(".pinpad-cancel").click();
  const kept = await local.locator("#msg").textContent();
  await local.click("#pin-remove");
  await local.locator("#pin-msg.bad").waitFor({ timeout: 5000 }).catch(() => {});
  const noRemove = await local.locator("#pin-msg").textContent();
  check("3.12 the wall asks before Settings are changed, and can't remove the PIN itself", padForSettings && !kept.startsWith("Saved") && /grown-up's phone/.test(noRemove) && (await t.state()).lock.pin === true, `${kept} | ${noRemove}`);
  await local.close();

  // 13: a child's phone is refused by the brain itself; an adult's phone is never asked.
  const byChild = [
    await post(child, { method: "records.add", params: { kind: "chore", data: { title: "Sweets" } }, caller: "applet:chores" }),
    await post(child, { method: "settings.set", params: { quietHours: { start: "23:00", end: "06:00" } } }),
    await post(child, { method: "lock.clearPin", params: {} }),
    await post(child, { method: "lock.setPin", params: { pin: "0000" } }),
    await post(child, { method: "phone.code", params: {} }),
  ];
  const childTick = await post(child, { method: "records.add", params: { kind: "done", id: `c1-x`, data: { chore: "c1", on: (await t.state()).day, by: mia.id } }, caller: "applet:chores" });
  check("3.13 a child's phone is refused the grown-up things by the brain itself", byChild.every((r) => r.status === 403 && r.code === "grownup") && childTick.status === 200, byChild.map((r) => `${r.status} ${r.code ?? ""} ${r.error ?? ""}`).join(" | "));
  await child.click('[data-applet="chores"]');
  await appReady(child);
  await t.applet(child).getByRole("button", { name: 'Add "Water plants"' }).click();
  const told = await t.applet(child).locator("#error").getByText(/grown-up/i).waitFor({ timeout: 5000 }).then(() => true, () => false);
  check("3.13 and the child is told in plain words, with no number pad", told && (await child.locator(".pinpad").count()) === 0, await t.applet(child).locator("#error").textContent());
  const byAdult = await post(adult, { method: "records.add", params: { kind: "chore", id: "c9", data: { title: "Sweep" } }, caller: "applet:chores" });
  check("3.13 an adult's phone is never asked", byAdult.status === 200 && (await adult.locator(".pinpad").count()) === 0);
  // Settings on an adult's phone shows the code that connects another phone; the wall need not be touched.
  await adult.click("#connect-show");
  const shown = await adult.locator("#connect meadow-qr").getAttribute("text", { timeout: 5000 }).catch(() => "");
  const typed = (await adult.locator("#connect").innerText().catch(() => "")).replace(/\s/g, "");
  check("an adult's phone shows the code to connect another phone, and isn't asked for the PIN", /^http:\/\/[\w.]+:\d+\/#\d{6}$/.test(shown) && typed.includes(shown.slice(-6)) && (await adult.locator(".pinpad").count()) === 0 && (await t.state()).phone.code === "", shown.replace(/\d{6}$/, "······"));
  await adult.evaluate(() => document.getElementById("connect").scrollIntoView({ block: "center" }));
  await t.shot("phone-connect-another", adult);
  // A shared phone gets the number pad, like the wall.
  await shared.reload();
  await ready(shared);
  await shared.click('[data-applet="chores"]');
  await appReady(shared);
  await t.applet(shared).getByRole("button", { name: 'Add "Water plants"' }).click();
  const sharedPad = await shared.locator(".pinpad").waitFor({ timeout: 5000 }).then(() => true, () => false);
  await t.shot("phone-pinpad", shared);
  await shared.locator(".pinpad-cancel").click();
  check("a shared phone gets the number pad before a grown-up thing", sharedPad);

  // 14: the digits are nowhere; five wrong tries wait a minute; an adult's phone changes or removes it without the old one.
  const everything = JSON.stringify([await t.state(), await adult.evaluate(() => fetch("/api/phone/state").then((r) => r.json())), await wall.evaluate(() => fetch("/api/registry").then((r) => r.json()))]);
  const tries = [];
  for (let i = 0; i < 6; i++) tries.push(await post(shared, { method: "lock.unlock", params: { pin: "0000" } }));
  const waits = tries.at(-1);
  const rightWhileWaiting = await post(shared, { method: "lock.unlock", params: { pin: "4821" } });
  // Like the wall check, look for the four digits, not a substring of a
  // longer timestamp. Include the response to the correct PIN during lockout.
  const pinDigits = /(?<![0-9])4821(?![0-9])/;
  const replies = JSON.stringify([...tries, rightWhileWaiting]);
  check("3.14 the PIN's digits are in no state or reply",
    !pinDigits.test(everything) && !pinDigits.test(replies) && (await t.state()).lock.pin === true);
  check("3.14 five wrong tries make the pad wait a minute", waits.code === "wait" && rightWhileWaiting.status >= 400, `${tries.map((r) => r.code ?? r.status).join(" ")}; then: ${waits.error}`);
  const changed = await post(adult, { method: "lock.setPin", params: { pin: "7310" } });
  await adult.reload();
  await adult.locator("#pin-remove").waitFor();
  await adult.click("#pin-remove");
  const removed = await t.waitFor(() => window.__shell.state().lock.pin === false, null, 5000);
  check("3.14 an adult's phone changes or removes the PIN without knowing the old one", changed.status === 200 && removed, await adult.locator("#pin-msg").textContent());

  // ---- Settings on the phone: people, version, the last copy, a copy to keep ----
  await adult.reload();
  await adult.locator("#people .person").first().waitFor();
  await adult.waitForFunction(() => document.getElementById("about").textContent.length > 0 && !document.getElementById("save-copy").hidden, null, { timeout: 5000 }).catch(() => {}); // the page has heard from the brain
  const about = await adult.locator("#about").textContent();
  const s = await t.state();
  check("Settings lists the people with a color and adult or child, the version and the last copy", (await adult.locator("#people .person").count()) === 4 && about.includes(String(s.version)) && /copy/.test(about) && (await adult.locator("#save-copy").isVisible()), about);
  await adult.locator("#people .person").nth(3).locator(".kind").selectOption("child");
  await adult.locator("#people .person").nth(3).locator(".color").selectOption("7");
  await adult.click("#save");
  await adult.waitForFunction(() => document.getElementById("msg").textContent.startsWith("Saved"), null, { timeout: 5000 });
  const samNow = (await t.state()).settings.people.find((p) => p.id === sam.id);
  check("a person's color and adult-or-child are changed in Settings, and keep their id", samNow?.color === 7 && samNow?.kind === "child" && samNow?.name === "Sam", JSON.stringify(samNow));
  const copy = await adult.evaluate(() => fetch("/api/phone/backup").then(async (r) => ({ status: r.status, bytes: (await r.arrayBuffer()).byteLength, name: r.headers.get("Content-Disposition") })));
  check("an adult's phone can save a copy of everything", copy.status === 200 && copy.bytes > 1000, JSON.stringify(copy));

  // ---- a hand-in that fails doesn't lose the fresh one a change asked for meanwhile ----
  const isListUpdate = (req) => {
    if (!req.url().endsWith("/api/call") || req.method() !== "POST") return false;
    const body = req.postDataJSON();
    return body?.method === "matters.set" && body.caller === "applet:lists";
  };
  const held = Promise.withResolvers();
  let firstUpdate;
  await phone.route("**/api/call", async (route) => {
    if (firstUpdate || !isListUpdate(route.request())) return route.continue();
    firstUpdate = route.request();
    await held.promise;
    await route.abort();
  });
  const started = phone.waitForRequest(isListUpdate, { timeout: 15_000 });
  await phone.click('[data-applet="lists"]');
  await appReady(phone);
  const another = async (id, title) => {
    const rev = (await t.state()).recordRevs.lists.item;
    await t.call("records.add", { kind: "item", id, data: { title } }, { as: "applet:lists" });
    await phone.waitForFunction((r) => window.__phone.state().recordRevs.lists.item > r, rev, { timeout: 5000 });
  };
  if (!firstUpdate) await another("late-0", "Butter"); // a warm applet may need a change to send anything
  await started;
  await another("late-1", "Jam");
  await t.applet(phone).locator("#list").getByText("Jam", { exact: true }).waitFor({ timeout: 10_000 });
  // Removing interception on a request count could release a pending route
  // before its abort. Wait for the failure and the reply to the new Lists update.
  const lostUpdate = phone.waitForEvent("requestfailed", { predicate: (req) => req === firstUpdate, timeout: 10_000 });
  const freshUpdate = phone.waitForResponse((res) => isListUpdate(res.request()) && res.request() !== firstUpdate, { timeout: 10_000 });
  held.resolve();
  const [, reply] = await Promise.all([lostUpdate, freshUpdate]);
  check("a hand-in that fails doesn't lose the fresh one a change asked for meanwhile", reply.ok(), "Lists sent again, HTTP " + reply.status());
  await phone.unrouteAll({ behavior: "wait" });
  await phone.click("#home");
  await phone.waitForFunction(() => window.__phone.place() === "home" && document.getElementById("lost").hidden, null, { timeout: 10_000 });

  // ---- Settings, Phones: every paired phone, whose it is, and Remove ----
  const guest = await t.openPhone(); // a fifth phone, shared
  await ready(guest);
  await adult.reload();
  await adult.locator("#phones .phone").first().waitFor({ timeout: 5000 }).catch(() => {});
  const listedPhones = (await adult.locator("#phones .phone .whose").allInnerTexts()).map((x) => x.split("\n")[0]);
  check("Settings lists the paired phones, newest first, with whose each is and which is this one",
    listedPhones.join(" | ") === "A shared phone | Dad's phone (this one) | Mia's phone | Sam's phone | A shared phone" && /Connected .+ · last seen today/.test(await adult.locator("#phones .phone .seen").first().innerText()), listedPhones.join(" | "));
  await adult.evaluate(() => document.getElementById("phones-section").scrollIntoView({ block: "center" }));
  await t.shot("phone-settings-phones", adult);
  await adult.locator("#phones .phone").first().getByRole("button", { name: /^Remove/ }).click();
  const fewer = await adult.waitForFunction(() => document.querySelectorAll("#phones .phone").length === 4, null, { timeout: 5000 }).then(() => true, () => false);
  const shutOut = await guest.locator("#code").waitFor({ timeout: 15_000 }).then(() => true, () => false);
  check("Remove unpairs a phone: it leaves the list, and that phone is back at the code page by itself", fewer && shutOut && (await guest.evaluate(() => fetch("/api/phone/state").then((r) => r.status))) === 401, await adult.locator("#phones-msg").textContent());

  // ---- a restart of the brain (an update, a power cut) loses nothing someone is in the middle of ----
  const frameOf = async (page) => (await page.locator("#applet-frame").elementHandle()).contentFrame();
  const draft = (frame) => frame.evaluate(() => document.getElementById("draft")?.value ?? null).catch(() => null);
  const halfType = async (page) => (await frameOf(page)).evaluate(() => { document.body.append(Object.assign(document.createElement("input"), { id: "draft", value: "Walk the dog", hidden: true })); });
  await phone.click('[data-applet="chores"]');
  await appReady(phone);
  await t.applet(phone).locator("#list").getByText("Bins out").click();
  await phone.waitForFunction(() => window.__phone.place() === "sheet");
  await halfType(phone); // something half typed in the applet's page: it is gone if the page loads again
  await t.openApplet("chores");
  await halfType(wall);
  const filesKey = await phone.evaluate(() => window.MEADOW_FILES);
  const bootWas = (await t.state()).boot;
  await phone.evaluate(() => { window.__before = true; });
  await t.brain.restart();
  const phoneBack = await phone.waitForFunction((b) => window.__phone?.state()?.boot && window.__phone.state().boot !== b && document.getElementById("lost").hidden, bootWas, { timeout: 30_000 }).then(() => true, () => false);
  const wallBack = await t.waitFor((b) => window.__shell.state().boot !== b && window.__shell.state().focus === "chores", bootWas, 30_000);
  await wall.waitForTimeout(1500); // (a page that was going to drop the applet would have by now)
  const onPhone2 = { back: phoneBack, same: await phone.evaluate(() => window.__before === true), place: await pplace(phone).catch(() => "?"), draft: await draft(await frameOf(phone)) };
  check("a restart of the brain keeps the phone's open applet, its sheet and what was half typed", onPhone2.back && onPhone2.same && onPhone2.place === "sheet" && onPhone2.draft === "Walk the dog", JSON.stringify(onPhone2));
  const onWall2 = { back: wallBack, focus: (await t.state()).focus, place: await wall.evaluate(() => window.__shell.place()), draft: await draft(await frameOf(wall).catch(() => wall.mainFrame())) };
  check("and the applet open on the wall stays open, as it was", onWall2.back && onWall2.focus === "chores" && onWall2.place === "applet" && onWall2.draft === "Walk the dog", JSON.stringify(onWall2));
  await t.home();
  // Back on Home, where nothing is open, the phone's page loads again for the brain's newer files; applets open as before.
  await phone.goBack();
  await phone.waitForFunction(() => window.__phone.place() === "applet");
  await phone.click("#home");
  const fresh = await phone.waitForFunction(() => window.__phone?.ready && !window.__before && window.__phone.place() === "home", null, { timeout: 15_000 }).then(() => true, () => false);
  await phone.click('[data-applet="lists"]');
  const opensAfter = await appReady(phone).then(() => true, () => false);
  check("after a restart the phone's page loads again only once the person is back on Home, and applets open under the same files key", fresh && opensAfter && (await phone.evaluate(() => window.MEADOW_FILES)) === filesKey);

  // ---- check 7: the brain goes away and comes back ----
  await phone.goto(PHONE);
  await ready(phone);
  await t.brain.stop();
  const said = await phone.getByText("Can't reach Hub.").waitFor({ timeout: 15_000 }).then(() => true, () => false);
  const words = (await phone.locator("#lost").innerText()).replace(/\s+/g, " ");
  await t.shot("phone-lost", phone);
  await t.brain.start();
  const back = await phone.waitForFunction(() => window.__phone?.ready && document.getElementById("lost").hidden, null, { timeout: 30_000 }).then(() => true, () => false);
  check("3.7 with the brain stopped the page says it can't reach Meadow, and how to get back", said && /home Wi-Fi/.test(words) && /Try again/.test(words) && /Scan the code on the wall again/.test(words), words);
  check("3.7 and it recovers by itself when the brain is back", back && (await pplace(phone)) === "home" && (await phone.locator("#applets [data-applet]").count()) >= 3);
});

ext.remove();
process.exit(out.ok ? 0 : 1);
