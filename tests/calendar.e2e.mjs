// The Calendar applet on a screen, inside the real pages: the wall (its card on the painting as one button, Today's
// events, the wall's own back button and bar) and a paired phone (/a/calendar, through the phone's own page). The
// three views at wall size and phone size with a sample family, a day's sheet, the empty state, the "couldn't
// reach" line, the three cards on the painting, a card's tap opening the right day, and the Calendars part of
// Settings on the PC and on the phone, with the grown-ups' number pad once a PIN is set. No network: the brain is
// started with --calendar-sample, which answers calendar links from saved files. Pictures go to previews/v0.1/calendar/.
//
//   node tests/calendar.e2e.mjs

import { runCheck, WALL_SIZE } from "./harness.mjs";

const SAMPLE = "https://sample.invalid";
const PIN = "4821";

await runCheck({ id: "calendar", brain: { args: ["--calendar-sample"] } }, async (t) => {
  const { check } = t;
  const wall = await t.openWall();
  const slice = () => wall.evaluate(() => window.__shell.state().slices.calendar);
  const signals = () => wall.evaluate(() => window.__shell.state().signals);
  const waitSlice = (fn, arg) => t.waitFor(fn, arg, 15_000);
  const app = t.applet();
  const text = (loc) => loc.first().textContent({ timeout: 5000 }).then((s) => s.trim(), () => "");
  /** Wait until an element says what's expected (the applet draws after it has asked the brain). */
  const says = (loc, want) => loc.first().evaluate((el, w) => new Promise((ok) => {
    const test = () => (w.startsWith("/") ? new RegExp(w.slice(1, -1)).test(el.textContent.trim()) : el.textContent.trim() === w);
    const end = Date.now() + 8000;
    (function again() { if (test()) ok(true); else if (Date.now() > end) ok(false); else setTimeout(again, 50); })();
  }), String(want));
  /** A sheet rises inside the applet's frame, where the harness can't see what moves: wait for it to stand still. */
  const risen = async (frame) => { await frame.locator("meadow-sheet.shown .panel").evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {})))); };
  /** …and for a closed sheet to be all the way down. */
  const sunk = async (frame) => {
    await frame.locator("meadow-sheet:not(.shown)").waitFor({ state: "attached" });
    await frame.locator("meadow-sheet").evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))));
  };
  /** The open applet's frame in its page: its size, and whether it keeps clear of the page's own bar (under it on the wall, above it on a phone). */
  const fits = (page, bar) => page.evaluate((barSel) => {
    const frame = document.getElementById("applet-frame").getBoundingClientRect();
    const b = document.querySelector(barSel).getBoundingClientRect();
    const clear = barSel === "#applet-bar" ? frame.bottom <= b.top + 1 : frame.top >= b.bottom - 1;
    return { clear, h: Math.round(frame.height), w: Math.round(frame.width) };
  }, bar);
  /** Inside the applet: is everything that stays put (heading, tabs, the quiet line) inside the frame, and does the middle scroll? */
  const inside = (frame) => frame.locator("body").evaluate(() => {
    const main = document.getElementById("main");
    const out = (el) => { const r = el.getBoundingClientRect(); return r.height > 0 && (r.top < -1 || r.bottom > innerHeight + 1 || r.left < -1 || r.right > innerWidth + 1); };
    const fixed = [...document.querySelectorAll("header, #nav, #status-row")].filter((el) => !el.hidden);
    return { cut: fixed.filter(out).map((el) => el.id || el.tagName), scrolls: main.scrollHeight > main.clientHeight + 1, wide: document.documentElement.scrollWidth > innerWidth + 1 };
  });
  /** Are these rows wholly inside the part of the applet that scrolls (so none needs scrolling to be read)? */
  const inView = (rows) => rows.evaluateAll((els) => els.length > 0 && els.every((el) => { const r = el.getBoundingClientRect(), m = document.getElementById("main").getBoundingClientRect(); return r.top >= m.top - 1 && r.bottom <= m.bottom + 1; }));
  const keyIn = async (page, digits) => { for (const d of digits) await page.locator(".pinpad meadow-pin").getByRole("button", { name: d, exact: true }).click(); };
  const opened = () => t.waitFor(() => window.__shell.state().focus === "calendar" && document.getElementById("applet-frame"));

  // A real phone: paired with the wall's code, showing the applet through the phone's own page at /a/calendar.
  const phone = await t.openPhone();
  const papp = t.applet(phone);
  const onPhone = async (view = "") => {
    await phone.goto(new URL(`a/calendar${view ? `?view=${view}` : ""}`, t.brain.phoneUrl).href);
    await phone.waitForFunction(() => window.__phone?.ready && window.__phone.place() !== "home", null, { timeout: 10_000 });
    await papp.locator("#heading").waitFor();
  };

  // ---- 1. no calendar yet ------------------------------------------------------------------------------------------
  await t.openApplet("calendar");
  await app.locator("#none h2").waitFor();
  const welcome = (await app.locator("#none").innerText()).replace(/\s+/g, " ");
  check("with no calendar, the applet says what goes here, where to add one, with a Connect a phone button, never a bare address", /Your family's calendar can show here\. Add a calendar link in Settings, on a phone\. Connect a phone/.test(welcome) && !/:\d{4}|\d+\.\d+\.\d+/.test(welcome) && !(await app.locator("#nav").isVisible()), welcome);
  await t.shot("wall-empty");
  await onPhone();
  await papp.locator("#none h2").waitFor();
  check("a paired phone opens Calendar at /a/calendar, in the phone's own page under its bar", (await phone.evaluate(() => window.__phone.place())) === "applet" && (await text(phone.locator("#applet-name"))) === "Calendar" && (await papp.locator("html").getAttribute("data-layout")) === "phone" && (await fits(phone, "#bar")).clear);
  await t.shot("phone-empty", phone);
  await t.home();

  // ---- 2. Settings: the Calendars part, empty; adding a link; what went wrong ------------------------------------------
  const [ana, dad, mia, sam] = await t.sampleFamily();
  await t.setTime(7, 40);
  const settingsCtx = await t.newContext({ viewport: { width: WALL_SIZE.width, height: 1500 }, deviceScaleFactor: 1 });
  const settings = await settingsCtx.newPage();
  settings.on("pageerror", (e) => t.errors.push(e.message));
  await settings.goto(new URL("settings", t.brain.url).href);
  const cals = settings.locator("#calendars");
  await cals.getByText("No calendars yet").waitFor();
  const how = await text(cals.locator(".cal-how"));
  check("Settings has a Calendars part that says how to find each provider's link, and where people get stuck",
    /Secret address in iCal format/.test(how) && /Public Calendar/.test(how) && /Publish a calendar/.test(how) && /every calendar has its own link/.test(how) && /only on a computer/.test(how) && /work or school account/.test(how));
  await cals.locator(".cal-pick").first().locator("label").nth(4).waitFor({ timeout: 10_000 }).catch(() => {}); // the people reach the page a moment after it opens
  check("whose a calendar is can be everyone or any of the household's people", (await cals.locator(".cal-pick").first().locator("label").allTextContents()).join(",") === `Everyone,${[ana, dad, mia, sam].map((p) => p.name).join(",")}`);
  await cals.scrollIntoViewIfNeeded();
  await t.shot("settings-empty", settings, { fullPage: true });

  const add = async (name, link, box = cals) => {
    await box.locator("#cal-name").fill(name);
    await box.locator("#cal-link").fill(link);
    await box.getByRole("button", { name: "Add calendar" }).click();
  };
  await add("School", `${SAMPLE}/page.html`);
  await cals.locator(".cal-form .cal-msg.bad").waitFor();
  const notCalendar = await text(cals.locator(".cal-form .cal-msg"));
  check("a link that gives a web page is refused in plain words, and nothing is added", /didn't give a calendar\. In Google it's the one called Secret address in iCal format/.test(notCalendar) && (await slice()).calendars.length === 0, notCalendar);
  await t.shot("settings-wrong-link", settings, { fullPage: true });
  await add("School", `${SAMPLE}/gone.ics`);
  await settings.waitForFunction((was) => { const m = document.querySelector("#calendars .cal-form .cal-msg"); return m.classList.contains("bad") && m.textContent !== was; }, notCalendar);
  const gone = await text(cals.locator(".cal-form .cal-msg"));
  check("a link with no calendar behind it says so", /There's no calendar at that address/.test(gone), gone);

  await add("Family", `${SAMPLE}/family.ics`);
  await cals.locator('.cal[data-calendar]').waitFor();
  const added = await text(cals.locator(".cal-bar .cal-msg").first());
  check("saving a link reads it at once and says what it found", /^Added Family\. \d+ events\. Next: /.test(added), added);
  check("the new calendar's line says when it was read", /Updated just now/.test(await text(cals.locator(".cal .cal-line"))));

  // The rest of the sample family's calendars: Ana's work (private) and Dad's own.
  await t.call("test.calendars", { add: true });
  check("the sample family's three calendars are in the state, without their links", await waitSlice(() => window.__shell.state().slices.calendar.calendars.length === 3));
  const everything = JSON.stringify([await t.state(), await phone.evaluate(() => window.__phone.state()), await t.call("calendar.list"), await t.call("calendar.events", { from: (await t.state()).day, to: (await t.state()).day }, { as: "applet:calendar" })]);
  check("no link reaches a page: not in the wall's state, the phone's, the list of calendars or the events", !everything.includes("sample.invalid") && !/family\.ics|work\.ics|home\.ics/.test(everything));
  const refusedOther = await t.call("calendar.events", { from: "2026-12-11", to: "2026-12-11" }, { as: "applet:timer" }).then(() => "", (e) => e.message);
  check("only an applet whose file reads the calendar may ask for events", Boolean(refusedOther), refusedOther);

  // ---- 3. what the brain hands the wall: Today's events and the morning card -------------------------------------------
  const st = await t.state();
  const todays = st.today.events;
  const soccer = todays.find((e) => e.title === "Mia: soccer");
  const busy = todays.filter((e) => e.title === "Busy");
  check("Today has the day's events, each with its people and colors",
    todays[0]?.title === "Library books due" && todays[0].allDay && soccer?.who.join() === mia.id && soccer.colors.join() === String(mia.color) && soccer.place === "Field 3",
    todays.map((e) => e.title).join(" | "));
  check("a private calendar gives only Busy, the times and the person", busy.length >= 1 && busy.every((e) => e.who.join() === ana.id && !e.place) && !JSON.stringify(st).includes("Budget review"));
  let sig = await signals();
  check("7:40 AM: the Today card is in the state, with up to four events and how many more",
    sig["calendar.today"]?.level === "today" && sig["calendar.today"].data.rows.length <= 4 && sig["calendar.today"].data.rows[0].title === "Library books due" && !sig["calendar.soon"] && !sig["calendar.tomorrow"],
    JSON.stringify(sig["calendar.today"]?.data));
  // The calendar's cards are the brain's own: they are right while the applet is closed, with no page loaded for them.
  const host = await wall.evaluate(() => window.__shell.host());
  check("the cards are right with Calendar closed: the brain fills them itself, so the wall never loads Calendar unseen",
    !st.focus && !st.stale.includes("calendar") && host.open === null && host.unseen !== "calendar" && !("calendar" in host.lastUnseen), `stale: ${st.stale.join(" ") || "none"}; loaded unseen so far: ${Object.keys(host.lastUnseen).join(" ") || "none"}`);
  await t.call("wall.show", { slide: "family" });
  check("the Today card joins the family's cards on the painting", await t.waitPick("family") && (await t.state()).pick.cards.some((c) => c.card === "calendar.today"));
  const card = wall.locator('#cards [data-card="calendar.today"]');
  await card.waitFor();
  check("on the painting the card is one button, with no button row", (await card.getAttribute("role")) === "button" && (await card.getAttribute("data-open")) === "calendar" && (await card.locator("button, .actions").count()) === 0);
  const dots = await card.locator(".row.who").evaluateAll((rows) => rows.map((r) => [r.dataset.personColor, Boolean(r.querySelector(".who-dot")), r.textContent]));
  // A weekday gym class can put Dad first and push soccer beyond the four
  // visible rows. Check every displayed name and color against the family.
  const expected=sig["calendar.today"].data.rows.filter(r=>r.who);
  check("the card's rows carry their people's colors: a dot beside each name",
    expected.length>=2 && dots.length===expected.length && dots.every(([color,dot,text],i)=>{
      const row=expected[i], person=[ana,dad,mia,sam].find(p=>p.id===row.who);
      return dot && person && color===String(person.color) && color===String(row.color)
        && text.endsWith(row.title+" · "+person.name);
    }), JSON.stringify(dots));
  await t.shot("wall-card-today");

  // ---- 4. a card's tap opens Calendar on its day; the Today view ---------------------------------------------------------
  await card.click();
  await opened();
  await app.locator("meadow-agenda .event").first().waitFor();
  await t.settle();
  const weekdayNow = new Date((await t.state()).now).toLocaleDateString("en-US", { weekday: "long" });
  check("tapping the Today card opens Calendar on today", (await text(app.locator("#heading"))) === weekdayNow && (await app.locator('meadow-tabs [aria-selected="true"]').textContent()) === "Today");
  const wallFit = await fits(wall, "#applet-bar");
  const own = await app.getByRole("button", { name: /back|close|meadow|home|undo/i }).count();
  check("the wall draws the way back and the applet's name in its own bar; the applet sits above it and repeats neither",
    (await text(wall.locator("#home"))) === "‹ Meadow" && (await text(wall.locator("#applet-name"))) === "Calendar" && wallFit.clear && own === 0 && await wall.locator("#undo").isHidden(), `the frame is ${wallFit.w} x ${wallFit.h}; back or close buttons of its own: ${own}`);
  let seen = await inside(app);
  check("nothing of Today is cut off in the wall's shorter frame", seen.cut.length === 0 && !seen.wide, JSON.stringify(seen));
  const mark = await text(app.locator("meadow-agenda .now-mark"));
  check("the day is a line with a mark for now", mark === "Now · 7:40 AM" && (await app.locator("meadow-agenda .day").first().locator(".now-mark").count()) === 1, mark);
  const soccerRow = app.locator("meadow-agenda .event", { hasText: "Mia: soccer" });
  check("all of today's events show without scrolling", await inView(app.locator("meadow-agenda .day").first().locator(".event")));
  check("an event is in its person's color, with its place", (await soccerRow.getAttribute("data-person-color")) === String(mia.color) && /Field 3/.test(await text(soccerRow)));
  check("all-day things come first, as chips", (await text(app.locator("#allday li"))) === "Library books due");
  check("tomorrow follows today in the same form", /Tomorrow/.test(await text(app.locator("meadow-agenda .day").nth(1).locator(".day-name"))) && (await app.locator("meadow-agenda .day").nth(1).locator(".event", { hasText: "Sam: dentist" }).count()) === 1);
  check("the quiet line says how old the calendar is", /^Updated (just now|\d+ minutes? ago)$/.test(await text(app.locator("#status .words"))), await text(app.locator("#status .words")));
  await t.shot("wall-today");
  await onPhone();
  await papp.locator("meadow-agenda .event").first().waitFor();
  seen = await inside(papp);
  check("the phone shows the same day, nothing cut off", (await text(papp.locator("meadow-agenda .now-mark"))) === "Now · 7:40 AM" && seen.cut.length === 0 && !seen.wide, JSON.stringify(seen));
  await t.shot("phone-today", phone);

  // Later in the day: what's over is dimmed, what's on now is marked.
  await t.setTime(16, 20);
  await t.call("calendar.refresh", {}, { as: "applet:calendar" }); // as the reader does every 15 minutes by itself
  await app.locator("meadow-agenda .event.happening").waitFor();
  await says(app.locator("#status"), "Updated just now");
  check("4:20 PM: soccer is marked Now, and the morning is dimmed", /Now/.test(await text(app.locator("meadow-agenda .event.happening .on-tag"))) && /Mia: soccer/.test(await text(app.locator("meadow-agenda .event.happening"))) && (await app.locator("meadow-agenda .event.over").count()) >= 1 && (await text(app.locator("meadow-agenda .now-mark"))) === "Now · 4:20 PM");
  await t.shot("wall-today-afternoon");
  await papp.locator("meadow-agenda .event.happening").waitFor();
  await says(papp.locator("#status"), "Updated just now");
  await t.shot("phone-today-afternoon", phone);

  // One event, in a sheet. The wall's back button closes it and stays in Calendar.
  await soccerRow.click();
  await app.locator("meadow-sheet.shown").waitFor();
  await risen(app);
  check("tapping an event shows it whole: when, where, whose", /4:00 PM to 5:00 PM/.test(await text(app.locator("meadow-sheet .detail"))) && /Field 3/.test(await text(app.locator("meadow-sheet .detail"))) && /Mia/.test(await text(app.locator("meadow-sheet .who"))));
  await t.shot("wall-event-sheet");
  await t.waitFor(() => window.__shell.place() === "sheet");
  await wall.click("#home");
  await sunk(app);
  check("the wall's back button closes the sheet and stays in Calendar", (await wall.evaluate(() => window.__shell.place())) === "applet" && (await t.state()).focus === "calendar");

  // ---- 5. Week, and a day's sheet -----------------------------------------------------------------------------------------
  await app.getByRole("tab", { name: "Week" }).click();
  await says(app.locator("#heading"), "Week");
  await app.locator("meadow-week .week-day .line").first().waitFor(); // the week's events are in, not only its seven days
  check("Week shows the next seven days, today first", (await app.locator("meadow-week .week-day").count()) === 7 && /Today/.test(await text(app.locator("meadow-week .week-day"))));
  seen = await inside(app);
  check("on the wall the whole week shows without scrolling, nothing cut off", !seen.scrolls && await inView(app.locator("meadow-week .week-day")) && seen.cut.length === 0 && !seen.wide, JSON.stringify(seen));
  await t.shot("wall-week");
  await app.locator("meadow-week .week-day").nth(3).click();
  await app.locator("meadow-sheet.shown .event").first().waitFor();
  await risen(app);
  const recital = app.locator("meadow-sheet .event", { hasText: "School recital" });
  const bars = await recital.locator(".bar").evaluateAll((els) => els.map((e) => e.closest("[data-person-color]").dataset.personColor));
  check("the same event in two calendars shows once, in both people's colors, with its title",
    (await recital.count()) === 1 && bars.slice().sort().join() === [ana.color, dad.color].map(String).sort().join(), `bars ${bars.join()}`);
  await t.shot("wall-day-sheet");
  await app.locator("meadow-sheet").getByRole("button", { name: "Close" }).click();
  await sunk(app);
  await onPhone("week");
  await papp.locator("meadow-week .week-day .line").first().waitFor();
  check("a phone opens Calendar at a view from its address (/a/calendar?view=week)", (await papp.locator('meadow-tabs [aria-selected="true"]').textContent()) === "Week" && (await inside(papp)).cut.length === 0);
  await t.shot("phone-week", phone);
  await papp.locator("meadow-week .week-day").nth(3).click();
  await papp.locator("meadow-sheet.shown .event").first().waitFor();
  await risen(papp);
  await t.shot("phone-day-sheet", phone);
  await phone.waitForFunction(() => window.__phone.place() === "sheet");
  await phone.click("#home");
  await sunk(papp);
  check("the phone's back closes the sheet and stays in Calendar", (await phone.evaluate(() => window.__phone.place())) === "applet" && new URL(phone.url()).pathname === "/a/calendar");

  // ---- 6. Month -----------------------------------------------------------------------------------------------------------
  await app.getByRole("tab", { name: "Month" }).click();
  const thisMonth = new Date((await t.state()).now).toLocaleDateString("en-US", { month: "long" });
  const headed = await says(app.locator("#heading"), thisMonth);
  await app.locator("meadow-month .date.today .dot").first().waitFor();
  seen = await inside(app);
  check("Month shows this month, today ringed, a dot for each thing that day, all of it without scrolling", headed && (await app.locator("meadow-month .date.today .dot").count()) >= 3 && !seen.scrolls && seen.cut.length === 0, JSON.stringify(seen));
  await t.shot("wall-month");
  const lastMonth = await text(app.locator("meadow-month .turns button")).then((s) => s.replace(/[^A-Za-z]/g, ""));
  await app.locator("meadow-month .turns button").first().click();
  check("the month turns back to last month and no further", await says(app.locator("#heading"), lastMonth) && await app.locator("meadow-month .turns button").first().isDisabled(), lastMonth);
  for (let i = 0; i < 5; i++) await app.locator("meadow-month .turns button").last().click();
  check("and ahead four months", await app.locator("meadow-month .turns button").last().isDisabled());
  await onPhone("month");
  await papp.locator("meadow-month .date.today").waitFor();
  await t.shot("phone-month", phone);
  await t.home();

  // ---- 7. Today (the wall's own place) and the three cards, by the clock ------------------------------------------------------
  await t.setTime(15, 20);
  sig = await signals();
  check("3:20 PM: Soon says soccer is in 40 minutes, and why", sig["calendar.soon"]?.data.title === "Soccer in 40 minutes" && sig["calendar.soon"].data.detail === "4:00 PM · Mia · Field 3" && sig["calendar.soon"].level === "now" && sig["calendar.soon"].reason === "Mia's soccer starts in 40 minutes" && !sig["calendar.today"],
    JSON.stringify(sig["calendar.soon"]));
  await t.call("wall.show", { slide: "family" });
  await wall.locator('#cards [data-card="calendar.soon"]').waitFor();
  check("the wall says why it picked it", /Mia's soccer starts in 40 minutes/.test((await t.state()).pick.reason), (await t.state()).pick.reason);
  await t.shot("wall-card-soon");
  // Touch the painting: Today lists the day's events and what is about to start; a touch on the events opens Calendar.
  await t.tapPainting();
  const board = wall.locator("#today-board");
  const dayCard = board.locator('[data-card="today.events"]');
  await dayCard.waitFor();
  const lines = await dayCard.locator(".ev").evaluateAll((rows) => rows.map((r) => [r.querySelector(".ev-what").textContent, r.querySelector(".ev-dot").dataset.personColor ?? ""]));
  check("Today on the wall lists the day's events in their people's colors, with Soon among its cards",
    lines.some((l) => l[0] === "Mia: soccer" && l[1] === String(mia.color)) && lines.some((l) => l[0] === "Busy" && l[1] === String(ana.color)) && (await board.locator('[data-card="calendar.soon"]').count()) === 1, JSON.stringify(lines));
  await t.shot("wall-today-board");
  await dayCard.click();
  await opened();
  await app.locator("meadow-agenda .event").first().waitFor();
  await t.settle();
  check("opened from Today, the wall's back button says Today", (await text(wall.locator("#home"))) === "‹ Today" && (await app.locator('meadow-tabs [aria-selected="true"]').textContent()) === "Today");
  await wall.click("#home");
  check("…and goes back there", await t.waitFor(() => window.__shell.place() === "today" && !window.__shell.state().focus));
  await t.home();
  await t.setTime(14, 30);
  check("2:30 PM: nothing is soon, and an all-day event never is", !(await signals())["calendar.soon"]);
  await t.setTime(19, 30);
  sig = await signals();
  const tomorrowData = sig["calendar.tomorrow"]?.data;
  const gymFirst = [2, 4].includes(new Date(tomorrowData?.day + "T12:00:00").getDay());
  const dentist = tomorrowData?.rows[gymFirst ? 1 : 0];
  check("7:30 PM: Tomorrow shows its first three events", tomorrowData?.rows.length === 3 &&
    (!gymFirst || (tomorrowData.rows[0].label === "Gym · Dad" && tomorrowData.rows[0].time === "7:00 AM")) &&
    dentist?.title === "Dentist" && dentist.label === "Dentist · Sam" && /^\+\d more$/.test(sig["calendar.tomorrow"].data.more) && !sig["calendar.today"],
    JSON.stringify(sig["calendar.tomorrow"]?.data));
  await t.call("wall.show", { slide: "family" });
  const tomorrowCard = wall.locator('#cards [data-card="calendar.tomorrow"]');
  await tomorrowCard.waitFor();
  await t.shot("wall-card-tomorrow");
  await tomorrowCard.click();
  await opened();
  await app.locator("meadow-sheet.shown .event").first().waitFor();
  await risen(app);
  check("tapping the Tomorrow card opens Calendar on tomorrow", (await text(app.locator("meadow-sheet .eyebrow"))) === "Tomorrow" && (await app.locator("meadow-sheet .event", { hasText: "Sam: dentist" }).count()) === 1);
  await t.shot("wall-tomorrow-sheet");
  await t.home();
  await onPhone("tomorrow");
  await papp.locator("meadow-sheet.shown .event").first().waitFor();
  await risen(papp);
  await t.shot("phone-tomorrow-sheet", phone);
  check("opened at tomorrow on the phone, Calendar shows tomorrow", (await text(papp.locator("meadow-sheet .eyebrow"))) === "Tomorrow" && (await papp.locator("meadow-sheet .event", { hasText: "Sam: dentist" }).count()) === 1);

  // ---- 8. a calendar that can't be reached -----------------------------------------------------------------------------------
  await t.call("test.calendars", { down: ["work"] });
  await t.call("calendar.refresh", {}, { as: "applet:calendar" });
  const lost = await waitSlice(() => /^Couldn't reach Ana's work since .+\. Showing what was saved\.$/.test(window.__shell.state().slices.calendar.line));
  check("after two hours without a read, the line says which calendar and since when", lost, (await slice()).line);
  check("with a calendar unreachable, what was saved still fills Today and the cards", (await t.state()).today.events.some((e) => e.title === "Busy") && Boolean((await signals())["calendar.tomorrow"]));
  await t.openApplet("calendar");
  await app.locator('#status[data-tone="wrong"]').waitFor();
  seen = await inside(app);
  check("the couldn't-reach line fits in the wall's frame", seen.cut.length === 0 && !seen.wide, JSON.stringify(seen));
  await t.shot("wall-feed-down");
  await onPhone();
  await papp.locator('#status[data-tone="wrong"]').waitFor();
  await t.shot("phone-feed-down", phone);
  await t.home();

  // ---- 9. Settings with calendars: what went wrong, Refresh now, private, remove ------------------------------------------------
  await settings.reload();
  await cals.locator(".cal").nth(2).waitFor();
  const workRow = cals.locator(".cal", { hasText: "Ana's work" });
  check("Settings says what went wrong with a calendar, in plain words", /isn't answering right now \(503\)\. Meadow will try again\./.test(await text(workRow.locator(".cal-line.bad"))) && /Shows only .Busy./.test(await text(workRow)), await text(workRow.locator(".cal-line")));
  await t.shot("settings-full", settings, { fullPage: true });

  await t.call("test.calendars", { down: [] });
  await t.advance(61_000);
  await cals.getByRole("button", { name: "Refresh now" }).click();
  await settings.waitForFunction(() => /^Read all 3 calendars just now\.$/.test(document.querySelector("#calendars .cal-bar .cal-msg").textContent));
  check("Refresh now reads every calendar and says so", !(await cals.locator(".cal-line.bad").count()) && /^Updated/.test((await slice()).line));

  // Dad's calendar becomes private: its titles go at once.
  await cals.locator(".cal", { hasText: "Dad" }).getByRole("button", { name: "Change" }).click();
  const keep = await cals.locator("#cal-link").getAttribute("placeholder");
  check("the link field names the calendar the link leads to, not the link's last characters", /^Leave empty to keep the link to \u201c.+\u201d$/.test(keep) && !keep.includes("\u2026"), keep);
  await t.shot("settings-change", settings);
  await cals.getByText("Show only").last().click();
  await cals.getByRole("button", { name: "Save calendar" }).click();
  await cals.locator(".cal", { hasText: "Dad" }).getByText("Shows only").waitFor();
  const after = await t.call("calendar.events", { from: (await t.state()).day, to: (await wall.evaluate(() => window.__shell.state().today.day)) }, { as: "applet:calendar" });
  const tomorrowDay = await wall.evaluate(() => { const d = new Date(window.__shell.state().now); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
  const tomorrows = (await t.call("calendar.events", { from: tomorrowDay, to: tomorrowDay }, { as: "applet:calendar" })).events;
  check("a calendar switched to Busy gives no title to any page", Array.isArray(after.events) && !tomorrows.some((e) => e.title === "Plumber") && tomorrows.some((e) => e.title === "Busy" && e.who.join() === dad.id), tomorrows.map((e) => e.title).join(" | "));

  // Remove: the row goes at once, Undo brings it back; left alone, the brain forgets the calendar and its link.
  await cals.locator(".cal", { hasText: "Dad" }).getByRole("button", { name: "Remove" }).click();
  await cals.getByRole("button", { name: "Undo" }).waitFor();
  check("Remove takes the calendar off the page at once and offers Undo", (await cals.locator(".cal").count()) === 2 && (await slice()).calendars.length === 3);
  await cals.getByRole("button", { name: "Undo" }).click();
  check("Undo brings it back", (await cals.locator(".cal").count()) === 3);
  await cals.locator(".cal", { hasText: "Dad" }).getByRole("button", { name: "Remove" }).click();
  await cals.getByRole("button", { name: "Undo" }).waitFor();
  await settings.evaluate(() => dispatchEvent(new Event("pagehide"))); // as when the page is left: no waiting out Undo's seconds
  check("left alone, the calendar is removed, and its events with it", await waitSlice(() => window.__shell.state().slices.calendar.calendars.length === 2));

  // ---- 10. the grown-ups' PIN: changing the calendars brings up the number pad, on the PC's page and on a shared phone ---------
  check("with no PIN set, nothing in the Calendars part asked for one", (await settings.locator(".pinpad").count()) === 0 && (await t.state()).lock.pin === false);
  await t.call("lock.setPin", { pin: PIN });
  await t.call("lock.close");
  await settings.reload();
  await cals.locator(".cal").nth(1).waitFor();
  await add("Dad", `${SAMPLE}/home.ics`);
  const pad = await settings.locator(".pinpad meadow-pin").waitFor({ timeout: 5000 }).then(() => true, () => false);
  await t.shot("settings-pin", settings);
  await keyIn(settings, "1111");
  const wrong = await settings.waitForFunction(() => /not/i.test(document.querySelector(".pinpad .error")?.textContent ?? ""), null, { timeout: 3000 }).then(() => true, () => false);
  await keyIn(settings, PIN);
  const through = await waitSlice(() => window.__shell.state().slices.calendar.calendars.length === 3) && (await settings.locator(".pinpad").count()) === 0;
  await cals.locator(".cal").nth(2).waitFor();
  check("with a PIN set, adding a calendar brings up the number pad; a wrong PIN is refused, the right one lets it through", pad && wrong && through, await text(cals.locator(".cal-bar .cal-msg").first()));
  check("reading the calendars again never asks for the PIN", (await t.call("calendar.refresh", {}, { as: "applet:calendar" }).then(() => true, () => false)) && (await wall.locator(".pinpad").count()) === 0);

  // The same part on the phone's settings page (a shared phone: the pad comes up there too).
  await phone.goto(new URL("settings", t.brain.phoneUrl).href);
  const pcals = phone.locator("#calendars");
  await pcals.locator(".cal").nth(2).waitFor();
  await pcals.scrollIntoViewIfNeeded();
  const narrow = await phone.evaluate(() => { const c = document.getElementById("calendars"); return document.documentElement.scrollWidth <= innerWidth + 1 && [...c.querySelectorAll("button, input[type=text], input[type=url], .cal-pick label")].every((el) => { const r = el.getBoundingClientRect(); return r.right <= innerWidth + 1 && r.left >= -1; }); });
  check("the phone's settings page has the Calendars part, and it fits a phone's width", narrow && (await pcals.locator(".cal").count()) === 3);
  await t.shot("phone-settings-full", phone, { fullPage: true });
  await pcals.locator(".cal", { hasText: "Dad" }).getByRole("button", { name: "Remove" }).click();
  const phonePad = await phone.locator(".pinpad meadow-pin").waitFor({ timeout: 5000 }).then(() => true, () => false);
  await t.shot("phone-settings-pin", phone);
  const stillThere = (await pcals.locator(".cal").count()) === 3;
  await keyIn(phone, PIN);
  await pcals.getByRole("button", { name: "Undo" }).waitFor({ timeout: 5000 }).catch(() => {});
  check("on a shared phone, removing a calendar asks for the PIN first, then removes it with Undo offered", phonePad && stillThere && (await pcals.locator(".cal").count()) === 2 && (await pcals.getByRole("button", { name: "Undo" }).count()) === 1);
  await pcals.getByRole("button", { name: "Undo" }).click();
  check("Undo on the phone brings it back, and the brain was never told", (await pcals.locator(".cal").count()) === 3 && (await slice()).calendars.length === 3);

  const mine = t.errors.filter((e) => !/favicon|status of 40[03]/.test(e));
  check("no errors on the wall, the phone, the applet or the settings pages", mine.length === 0, mine.join(" | "));
});
