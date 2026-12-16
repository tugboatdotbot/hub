# Build a Hub extension

This tutorial uses the [original Meadow wall](wall.md#start-it). It loads your extensions and uses a separate home from the Hub sample. Run commands from the repository root. See [Contributing](../CONTRIBUTING.md) for test setup.

## What you can make

| Piece | What it is | Made of | Example |
|---|---|---|---|
| **Card** | A small panel that rises over the painting when something is worth knowing | One JSON file, no code | "Dry until 4 PM", with a rain chart |
| **Slide** | One scene plus up to three cards, shown together | One JSON file | *Time for a walk?*: the weather card plus the daylight card |
| **Applet** | A full-screen page someone opens from Today on the wall, or on a phone | A folder: a JSON file, a web page, its cards | Lists, Chores, Stars ([make one](#make-an-applet)) |
| **Scene** | The living picture behind everything | A JSON file and a web page (WebGL) | The meadow |

## Your first card, in about ten minutes

You'll make a card that shows today's sunrise and sunset.

![The finished card on the wall](../assets/previews/guide.jpg)

**1. Get Meadow running** on your computer. Use the [original wall launcher](wall.md#start-it) from your checkout so it picks up your files.

**2. Make a folder** for the card: `src/extensions/cards/sun-times/`. The folder's name is the card's id.

**3. Describe the card** in `src/extensions/cards/sun-times/card.json`:

```json
{
  "id": "sun-times",
  "version": 1,
  "name": "Sunrise and sunset",
  "data": "daylight.today",
  "accent": "#b5763a",
  "layout": [
    { "part": "eyebrow", "text": "Today's light" },
    { "part": "title", "text": "Sunrise {{sunrise|time}}, sunset {{sunset|time}}" },
    { "part": "detail", "text": "{{detail}}" }
  ]
}
```

- `data` names what the card shows: here, today's daylight. The [list below](#what-a-card-can-show) has the others.
- `layout` lists the card's parts from top to bottom.
- `{{sunrise|time}}` puts the sunrise in, written as a time ("7:14 AM").

**4. Put it on a slide.** Make `src/extensions/slides/sun-times.json`:

```json
{ "id": "sun-times", "version": 1, "name": "Today's light", "scene": "meadow",
  "cards": [ { "card": "sun-times", "required": true } ] }
```

**5. Restart Meadow.** If you used the terminal, press **Ctrl+C** and run `node src/core/run.ts` again. If you used `tools\start-wall.cmd`, close the minimized Meadow window and run the script again. On a dedicated Linux wall, use `sudo systemctl restart meadow-core`. Meadow checks every file at startup.

**6. See it now.** Meadow picks a slide every 30 seconds, by how much its data matters at that moment. To skip the
wait, open <http://127.0.0.1:8480/> in a browser, open the developer console (F12), and paste:

```js
fetch("/api/call", { method: "POST", headers: { "Content-Type": "application/json", "X-Meadow-Token": MEADOW_TOKEN },
  body: JSON.stringify({ method: "wall.show", params: { slide: "sun-times" }, caller: "shell" }) })
```

Your card rises over the painting, with a line under it saying why it's there.

## What a card can show

| `data` | When it's there | Fields |
|---|---|---|
| `daylight.today` | Always, where the sun rises and sets | `title`, `detail`, `sunrise`, `sunset` (times) |
| `weather.hours` | When a forecast has arrived | `title`, `detail`, `asOf` (time), `stale` (true or false), `hours` (a list of `start` and `pop`, the chance of rain in %) |
| `notes.latest` | When a note is waiting | `text`, `strokes` (a drawing), `by`, `postedAt`, `more` (how many other notes) |
| `timers.running` | When a timer is running | `timers` (a list of `label`, `dueAt`, `due`) |
| `cooking.session` | When a recipe is part way through | `recipeTitle`, `step`, `steps`, `stepTitle` |
| `collection.next` | From 6 PM the evening before a bin pickup | `title`, `detail`, `bin`, `pickupAt` |

A card is only shown when its data is there. New kinds of data, such as a calendar, need a few lines in
`src/core/signals.ts` for now. Data sources as add-ons come later. An applet's own cards need none of this: the
applet hands in their data itself ([step 5](#5-put-it-on-today-and-the-painting)).

## Card parts and formats

**Parts:** `eyebrow` (a small label), `title`, `detail`, `big` (a large number or word), `drawing`, `rows`,
`bars` (a small chart), `actions` (buttons).

**Formats**, written `{{field|format}}`: `time`, `hour`, `weekdayTime`, `ago` ("5 min ago") and `countdown`. The last
two keep updating on their own.

- Add `"when": "field"` to a part to show it only when that field is set.
- A button can make a request the card lists in `calls`, or open an applet the card lists in `opens`.
- The weather card ([src/extensions/cards/weather](../src/extensions/cards/weather/card.json)) uses most of these.

## Make an applet

An **applet** is a small program for the wall, such as Lists, Chores or Stars. (We say *applet* to keep it apart
from phone apps.) Someone taps its button on Today (touch the painting to get there), and its page fills the wall.
On a paired phone it opens from the phone's home. It keeps its own records, which Meadow saves for the household
and keeps the same on every screen. It can put a card on Today and on the painting.

What it can't do: reach the internet, read Meadow's data or another applet's records unless its file says so, or
draw outside its frame. Its page runs in a sealed frame and talks to Meadow through one helper, `Meadow`.

You need three things: this section, the widget reference in [src/kit/README.md](../src/kit/README.md), and the
template folder, `src/extensions/templates/packing/`. You don't need Meadow's own code.

### 1. Start from the template

The template is a whole, small applet: a packing list. Copy its folder to `src/extensions/applets/<id>/`, where
`<id>` is your applet's id: small letters, digits and dashes (`meals`). In the copy, give it your id and name:

- `applet.json`: `"id"` to your id (it must match the folder), then `"name"` and the `"launcher"` words;
- `cards/left.json`: `"open"` to your id.

Then run its check, which starts a private Meadow, a wall and a phone in a hidden browser:

```text
node src/extensions/applets/<id>/check.e2e.mjs
```

It prints `8 of 8 checks passed.` and where its pictures are. You now have a working applet under your own name.
Change it into yours one step at a time, and change its check with it, so the check is always about your applet
and always green. Everything stays in your folder.

| File | What it is |
|---|---|
| `applet.json` | What the applet is and what it keeps ([step 2](#2-describe-it-appletjson)) |
| `index.html` | Its one screen, made of kit widgets ([step 3](#3-compose-the-screen)) |
| `applet.js` | Its behavior: about 70 lines that do every step below |
| `cards/left.json` | The card it puts on Today and the painting ([step 5](#5-put-it-on-today-and-the-painting)) |
| `check.e2e.mjs` | Its check ([step 6](#6-check-it)) |

Meadow reads `src/extensions/` when it starts. One broken file stops it, and it says why; the check prints that:
`Extension check failed: applet meals: its id must match its folder`.

### 2. Describe it: `applet.json`

```json
{
  "id": "packing",
  "version": 1,
  "name": "Packing",
  "entry": "index.html",
  "phone": true,
  "records": { "thing": { "text": "text", "packed": "yesno" } },
  "cards": ["left"],
  "launcher": { "label": "Packing", "order": 20, "hint": "What's still to pack" }
}
```

| Key | What it says |
|---|---|
| `id`, `version`, `name`, `entry` | The folder's name, 1, the name people see, the page (`index.html`) |
| `phone` | `true`: a paired phone lists it and can open it. Left out, it is wall only |
| `records` | Its kinds of record and their fields (below). Up to 12 kinds |
| `cards` | Its cards' short names. Each needs `cards/<name>.json`; Meadow calls it `<id>.<name>` |
| `launcher` | Its button on Today and its line on a phone's home: `label`, `order` (the bundled applets use 1 to 6), `hint`. Without it, nobody can open it |
| `reads` | `"people"`, to know the household. `"chores.done"` (`<applet>.<kind>`), to read another applet's records; it can't change them. Also `timers`, `cooking`, `notes`, `calendar` |
| `grownUps` | Kinds of record only a grown-up may add, change or remove once the household has set a PIN ([step 4](#grown-ups-only)) |
| `fold` | Old records the brain folds into sums once a day, so a kind never fills up: `{ "from": "done", "into": "earned", "who": "by", "day": "on", "sum": "stars", "once": "chore", "afterDays": 7 }`. The `from` records of a month that ended more than `afterDays` ago become one `into` record per person (`who`) and month, id `<person>-<month>`, and are erased. `once` (optional): only the first record with the same value of that field and the same day counts. The `into` kind must be exactly `{ "who": "person", "<sum>": "number", "month": "text", "at": "moment" }`; only the brain writes it, and every page can read it |
| `abilities` | Only for the older requests, such as `timers.write`. Records and cards need none |

Any other key is refused. **Field types:** `text` (up to 500 letters), `number`, `yesno`, `date` (`"2026-12-11"`), `recentday` (a day that must be today or yesterday by Meadow's clock when
the record is added, and can't be changed after: Chores' `done.on`),
`time` (`"16:00"`), `moment` (milliseconds), `person` (a person's id), `repeat` (a repeat rule, from
`<meadow-repeat>`), `texts` (up to 50 short texts), `ref:<kind>` (the id of one of your records of that kind),
`copy:<ref field>.<field>` (filled in by the brain from the record the ref names, as it is when the record is added;
what a page sends is ignored, and that ref field can't be changed after: Chores' `"stars": "copy:chore.stars"`). Add `?` for optional: `"who": "person?"`. A record holds up to 4 KB. A `ref` is only checked to look like an id: Meadow
doesn't check that the record is there, and leaves the ref as it is when that record is removed. Treat a ref you
can't find as gone (Meals treats a missing meal as nothing planned).

### 3. Compose the screen

One page serves the wall and the phone. It loads the kit and the helper, then its own script, as files (the sealed
frame refuses inline scripts):

```html
<head>
  <link rel="stylesheet" href="/kit/kit.css">
</head>
<body class="screen">
  <header>
    <p class="eyebrow">Packing</p>
    <h1>Packing</h1>
    <p class="quiet" id="sub"></p>
  </header>
  <main>
    <meadow-field id="field" label="Add a thing" placeholder="Sunscreen"></meadow-field>
    <meadow-checklist id="list"></meadow-checklist>
    <meadow-empty id="empty" heading="Nothing to pack yet" text="Add things on a phone." icon="list" hidden></meadow-empty>
  </main>
  <footer class="foot"><button type="button" id="clear" hidden>Clear packed</button></footer>
  <script src="/shell/applet-client.js"></script>
  <script type="module" src="/kit/kit.js"></script>
  <script type="module" src="applet.js"></script>
</body>
```

`<header>` says what this is. `<main>` holds what's here and scrolls. `<footer class="foot">` holds the one main
action (`button.primary`), or nothing. An optional `<nav>` holds `<meadow-tabs>`. The widgets, what each takes and
what it tells you, are in [src/kit/README.md](../src/kit/README.md). Run Meadow ([step 6](#by-hand)) and open
`/kit/gallery.html?layout=wall` or `?layout=phone` to see every widget.

**The wall** shows your page in a frame 1080 × 1606. The painting shows above it, and below it is the wall's own bar:
the back button (‹ Today or ‹ Meadow), your applet's name, and Undo. The kit puts your heading a third of the way
down, and everything to tap below it, in a child's reach. The wall has no keyboard: `<meadow-field>` shows "To type,
open Meadow on a phone" and a *Connect a phone* button by itself. So on the wall people tap, tick and pick; they
type on a phone. Wherever else a wall screen sends someone to a phone, give them the same button: `connect` on
`<meadow-empty>`, or `<meadow-connect text="Set up rewards on a phone.">` for a line of your own. It opens the
wall's code to scan, and it is the only screen of the wall an applet can ask for.

**A phone** shows your page under its own bar (‹ Home and the name), about 390 × 795. The header is only as tall as
its words, and tabs sit under it. For 8 seconds after an Undo is offered, the phone's Undo bar covers the bottom of
your page, foot included.

`Meadow.layout` says `"wall"` or `"phone"`, and `<html data-layout="…">` says the same for CSS. Hide or show parts
from it; don't make two pages.

- **No back, close or name bar of your own.** The screen's bar is the one way out. A sheet's own Cancel is fine.
- **Sheets are `<meadow-sheet>`,** so the screen's back button closes an open sheet first. How tall one gets, where
  its buttons sit and how to go from one sheet to another: [Sheets and Back](../src/kit/README.md#sheets-and-back).
- **No colors or pixel sizes of your own.** An own stylesheet is fine for layout, written with the kit's tokens:
  `gap: var(--space-3); color: var(--ink-quiet); font-size: var(--text-l)`. The names are in
  [src/kit/README.md](../src/kit/README.md#the-look-tokenscss).
- **Words people typed go in as text, never as HTML:** `textContent`, or the kit's `h()`.
- **A screen with nothing on it says what goes here and how to start** (`<meadow-empty>`).

### 4. Save things

Name your kinds in `applet.json`, then use them from the page. From the template's `applet.js`:

```js
const M = window.Meadow;
const things = M.records("thing");
await M.ready; // the first state has come; nothing below works before it

const socks = await things.add({ text: "Socks", packed: false }); // gives the saved record; its id is made for you
await things.change(socks.id, { packed: true });     // merged over what's saved; null clears an optional field
await things.remove([socks.id]);                     // hidden, kept 30 days
M.undo("Cleared Socks", () => things.restore([socks.id])); // the screen's Undo bar; the function runs if it's tapped
things.onChange(load);                               // any screen changed one, this one too: list again (below)
```

`list()` gives `[{ id, rev, at, changed, data }]`, oldest first. Sort for your screen yourself. Two lists asked
for one after the other can come back in the other order, so let an older answer never replace a newer one:

```js
let shown = [], asked = 0, kept = 0;
async function load() {
  const mine = ++asked;
  const list = await things.list();
  if (mine <= kept) return; // an older answer, come back late
  kept = mine;
  shown = list;
  draw();
}
```

- **Draw from one place.** `onChange` fires for every screen's changes, this page's too. List again and draw.
- **Taps answer at once.** A widget changes on the screen first, then tells you; you save. If a save fails, show
  the error's words (`error.message`, already plain) in a `<meadow-notice tone="wrong">`, and list again.
- **Undo is the screen's.** Call `Meadow.undo(label, again)`; the wall or phone draws the bar. Never draw your
  own Undo, and never ask "Are you sure?".
- **"The same thing" is one record:** give your own id. Chores ticks a chore for a day as
  `add(data, "c2-2026-12-15")`, so two screens tapping at once make one tick. Adding an id that is already there
  gives back the saved record unchanged; use `change` to change it. Adding an id that was removed brings it back
  with the new data, last in `list()`. An id is 1 to 64 letters, digits, `-` and `_`: no dots or spaces.
  `Meadow.requestId()` makes a fresh one.
- **Days and times come from the wall's clock,** never from `new Date()`: the phone's clock may differ, and checks
  move the wall's. `Meadow.today()` gives `"2026-12-11"`. `Meadow.now()` gives milliseconds, with a fraction:
  `Math.floor` it before it goes into an id. `Meadow.at("16:00", day)` gives that moment (today if `day` is left
  out; `"24:00"` is the coming midnight). `Meadow.days.addDays(day, 1)`, `Meadow.days.weekdayOf(day)` (0 is
  Sunday). Words on the screen come from the kit: `MeadowKit.dayLabel(day)` gives Today, Tomorrow, Thursday, then
  Dec 18; `MeadowKit.timeLabel("16:00")` gives 4:00 PM. (`Meadow.days.dayText(day)`, "Friday, December 11", is
  the long form Today's heading uses; it doesn't belong in an eyebrow.)
- **Midnight.** `onChange` doesn't fire when the day changes, and nothing redraws your page. A screen that shows
  days watches the state (`whatMatters` runs again by itself):

  ```js
  let day = M.today();
  M.onState(() => { if (M.today() !== day) { day = M.today(); load(); } }); // a new day: draw again
  ```
- **People,** with `"reads": ["people"]`: `Meadow.people()` gives `[{ id, name, color, kind }]` (`color` 1 to 8,
  `kind` `"adult"` or `"child"`), `Meadow.person(id)` one of them, and `Meadow.me` whose phone this is (an id, or
  null on the wall and on a shared phone).

#### Grown-ups only

A kind listed in `grownUps` is guarded once the household sets a PIN. On the wall or a shared phone, adding,
changing or removing one brings up the screen's own number pad, then tries again once the PIN is right. Your code
just awaits the call. If they cancel, it fails with `error.code` `"pin"` and the words "That needs the grown-ups'
PIN." On a child's phone it fails at once with code `"grownup"` and "Ask a grown-up." An adult's phone is never
asked. Show `error.message`. One trap: the helper gives up on any call after 10 seconds, even while the pad is up,
and the change may still go through after. So list again after any error.

### 5. Put it on Today and the painting

**A card file,** `cards/left.json`, says how the card looks. Its words come from data you hand in:

```json
{
  "version": 1,
  "name": "Things left to pack",
  "layout": [
    { "part": "eyebrow", "text": "Packing" },
    { "part": "title", "text": "{{title}}" },
    { "part": "actions", "items": [{ "label": "Packing", "open": "packing" }] }
  ]
}
```

The parts and formats are [the same as any card's](#card-parts-and-formats), with no `data`, `calls` or `opens`.
On Today and the painting the whole card is one button that opens your applet. Its `actions` row is never drawn;
an item there only says where a touch leads: `"open"` is your own id, and `"view"` (optional) is handed to your
page as `Meadow.opened.view`. A `rows` part (`{ "part": "rows", "from": "people", "text": "{{name}}", "right":
"{{left}}" }`) shows a list; a row with `who` (a person's id) or `color` (1 to 8) starts with that person's dot.
Hand in every row: the screen cuts to what fits and says "+2 more". `accent` (a color for the card's edge and
eyebrow) is optional; left out, it is the kit's green.

**`Meadow.whatMatters`** hands Meadow a dated list: which card shows, at what level, from when until when. From
the template:

```js
M.whatMatters(async () => {
  const left = (await things.list()).filter((r) => !r.data.packed).length;
  const goodUntil = M.at("24:00");                // the coming midnight
  if (!left) return { goodUntil, entries: [] };   // nothing to say: no card
  const data = { title: `${left} ${left === 1 ? "thing" : "things"} left to pack` };
  return { goodUntil, entries: [
    { card: "left", level: "board", data, reason: "Things still to pack" },
    { card: "left", level: "today", from: M.at("18:00"), until: M.at("20:00"), data, reason: "Packing tonight" },
  ] };
});
```

The helper runs it when the page is ready, and again when your records, records you read, the people or the day
change, and when `goodUntil` passes.

| Level | Where it shows |
|---|---|
| `board` | Only on Today, never on the painting by itself. Most things belong here, all day |
| `fyi` | On the painting, quietly, when nothing more important is there |
| `today` | On the painting, in its window. For "worth seeing now": dinner from 4 PM, chores after school |
| `now` | First on the painting. Only for something that needs someone now |

- **`goodUntil` must be a moment still to come,** at most 8 days ahead, or the whole list is refused. Use
  `M.at("24:00")`, not the end of your window: `M.at("19:30")` is refused after 7:30 PM.
- `from` is left out for "from now"; `until` is left out for "until goodUntil", and can't be later. `card` is the
  short name. `reason` is required, plain, under 120 letters; it shows under the card. `data` is what the card
  shows, under 2 KB. At most 24 entries. An empty list takes your cards down.
- **Work it out from the records** (`await things.list()`), not from what is on the screen.
- **Unseen pages.** When nothing is open, the wall loads an applet's page out of sight, with `Meadow.unseen` true,
  to get a fresh list: when its `goodUntil` has passed, when it has none yet, when the people change (if it reads
  them) or when records it reads from another applet change. Then draw nothing and change nothing: no starter
  records, no tidying. Wrap your drawing in `if (!M.unseen) { … }`, as the template does. The helper hands in your
  list and lets the page go. It has 15 seconds.
- Your own changes don't make your applet stale: the page that made them hands in a new list itself.
- **On the painting,** up to three applet cards show together, taking turns with Meadow's other pictures, so a
  card can take a few minutes to come up. In quiet hours (10 PM to 6 AM unless the household changed them) only
  the painting shows.

### 6. Check it

The template's `check.e2e.mjs` is a whole check. It works out your id from its folder, starts a private Meadow
with a throwaway database and a test clock, and opens a wall (1080 × 1920) and a paired phone (390 × 844):

```js
await t.setTime(10, 0); // 10:00 AM today on the test clock
await t.call("records.add", { kind: "thing", id: "t1", data: { text: "Toothbrush", packed: false } }, { as: `applet:${id}` });
await t.openApplet(id);                     // touch the painting, tap its button on Today
const app = t.applet();                     // the applet's frame on the wall
check("the wall shows a saved thing", await app.getByRole("checkbox", { name: "Toothbrush" }).waitFor({ timeout: 5000 }).then(() => true, () => false));

const phone = await t.openPhone();          // paired, as a shared phone
await phone.goto(new URL(`a/${id}`, t.brain.phoneUrl).href);
const papp = t.applet(phone);               // the applet's frame on the phone
```

What else it uses: `t.home()` (back to the painting), `t.tapPainting()` (open Today), `t.shot(name, page)` (a
picture), `t.waitFor(fn, arg, ms)` (wait until `fn` is true in the wall's page), `t.brain.restart()` (same
database), `t.sampleFamily()` (Ana and Dad, adults; Mia and Sam, children; gives them back with ids),
`t.openPhone({ whose: "Sam" })` (Sam's phone), `t.errors`. On the wall's page: `#home` is the back button,
`#today-board [data-card="<id>.<card>"]` your card on Today and `#cards [data-card="<id>.<card>"]` on the painting.
`#undo-btn` is the Undo bar's button, on the wall's page and on a phone's (`phone.click("#undo-btn")`), never in
your frame.

`t.state()` is the wall's state (`focus`, `recordRevs`, …). Your card is in it in two places:

```js
const s = await t.state();
s.signals[`${id}.left`]; // the painting: { level, data }, only inside a now, today or fyi window
s.today.sections.find((x) => x.applet === id)?.cards; // Today: [{ card, level, data }], board lines too
```

`t.call("wall.show", { slide: "family" })` brings the applet cards up on the painting now instead of in their
turn. It throws when none matters now, and while an applet is open, so a check that expects no card catches it:
`await t.call("wall.show", { slide: "family" }).then(() => true, () => false)`.

- **Wait for the thing, never for seconds.** And wait for your data, not the widget: widgets draw themselves
  empty at once. Set `document.documentElement.dataset.ready = "1"` after your first draw.
- **Wait for the screen to stop moving.** A sheet rises, and the applet's frame rises as it opens; a picture or a
  tap in the middle misses. `t.openApplet` and `t.shot` wait until nothing moves, in your frame too. After any
  other tap that moves something (one that opens a sheet, or the card that opens your applet), `await t.settle()`
  (`t.settle(phone)` on a phone) before the next tap or picture.
- **Measure against the frame.** `boundingBox()` of something in your frame is in the wall page's pixels, not the
  frame's. The frame's own box is `await wall.locator("#applet-frame").boundingBox()` (`y` 150, `height` 1606 on
  the wall); the wall's bar starts at its bottom edge.
- **Set the time first** (`t.setTime(16, 0)`), then add records. `t.setTime(0, 5, 1)` is five past midnight
  tomorrow (the third number counts days on). A list handed in for one day and arriving after the clock jumps a
  day is refused ("goodUntil is already past"). Before moving by days, wait until the wall is done:
  `await t.waitFor(() => !window.__shell.host().unseen)`.
- **Records put in with `t.call` don't make your applet stale,** so open it once before expecting its card.
- **A PIN:** pair phones first (the code is hidden once a PIN is set), then `t.call("lock.setPin", { pin:
  "1234" })`; the pad is `.pinpad meadow-pin`, with a button per digit. `t.call("test.forgetPin")` removes it.
- **Refusals show in `t.errors`** as `status of 4xx` lines, and a restart as `ERR_CONNECTION_…`; leave those out,
  as the template does.
- Inspect the screenshots and use only the sample home for shared images. Failed checks print the location of their diagnostic files.

#### By hand

Start a private Meadow, on ports of your own and a throwaway database, never the household's (8480 and 8481 are a
real wall's):

```text
node src/core/main.ts --port 18590 --db <a new temp folder>/meadow.sqlite3 --test --weather-sample dry --space-sample calm --lan --lan-port 18591 --lan-host 127.0.0.1
```

It prints the home network's addresses all the same, but with `--lan-host 127.0.0.1` only this computer can reach
it. Open <http://127.0.0.1:18590/> in a window 1080 × 1920, touch the painting, and tap your applet. To move the test
clock, in the browser's console: `__shell.call("test.clock", { at: "16:00" }, "shell")` (add `day: "2026-12-12"`
for another day). To add a record whose `recentday` is a day gone by, which no page can:
`__shell.call("test.record", { applet: "chores", kind: "done", id: "c1-old", data: { … } }, "shell")`. A phone is
<http://127.0.0.1:18591/>; it asks for the code that Today's "Connect a phone" shows. A changed `applet.json` or
card file needs a restart. A changed page shows once the wall's page is reloaded (a closed applet is kept loaded
for two minutes).

Checks find Playwright through the harness, in `graphics/node_modules` of this copy or of the main
checkout (run `npm install` there once). A script of your own gets it the same way, for a picture by hand:

```js
// shot.mjs, at the top of the repository: node shot.mjs
import { JPEG, browserAuthArgs, playwright } from "./tests/harness.mjs";
// The checks use Edge; browserAuthArgs keeps a test browser from trying the Windows password (it can lock the account).
const browser = await playwright().chromium.launch({ channel: "msedge", args: [...browserAuthArgs] });
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
await page.goto("http://127.0.0.1:18590/");
await page.screenshot({ ...JPEG, path: "wall.jpg" }); // every picture is a JPEG at quality 82, as the checks save them
await browser.close();
```

#### What good looks like

1. **Read from 3 meters.** On the wall the main thing is at least `--text-l`; nothing is under `--text-s`.
2. **Hit with a finger.** Every target is at least `--target`. No long press, hover or swipe without a button.
3. **Every screen answers three things:** what is this, what's here, what can I do. Buttons say a verb.
4. **One main action, at the bottom.** Removing is never the main action.
5. **An empty screen welcomes:** what goes here, and the one way to start.
6. **Taps answer at once.** Removing offers Undo; nothing asks "Are you sure?".
7. **Spacing from the tokens only.** A list of 0, 1, 7 and 40 things each looks intended; a 24-letter name fits.
8. **A person's color always has their name or initial beside it.** Green is the action; the warning color is only
   for something wrong.
9. **Plain words, said one way:** Today, Tomorrow, Thursday, Dec 18; 4:00 PM. Never *item*, *record*, *sync*,
   *submit*.
10. **When something's wrong, say what and what to do.**

### 7. The first builders' mistakes

Each of these was made and mended once. Check yours against them.

- An Undo button inside the applet. Undo is `Meadow.undo`; the screen draws it.
- A back, close or name bar of its own. The screen's bar has them.
- Something important at the very bottom of the wall's page. The wall's bar sits under your frame; the frame is
  1606 tall, not 1920.
- Buttons on a card. On the painting and Today a card is one button.
- Answers that came back out of order replacing newer ones ([step 4](#4-save-things)).
- `goodUntil` already past ([step 5](#5-put-it-on-today-and-the-painting)).
- An unseen page that drew, or made starter records.
- Kinds that should need a grown-up, not listed in `grownUps`, or a page that handled the PIN itself.
- A phone layout that was the wall's, shrunk. Check the phone's picture.
- Colors and pixel sizes typed into an applet's stylesheet.
- A card or a change checked only on the wall. Check the phone too, and both at once.

## Scenes

**A scene** is a web page that draws the background. It must follow the frame budget the screen sends, so cards
and applets stay smooth. The details are in [docs/wall.md](wall.md#add-something-to-the-wall).

## Rules Meadow checks

Meadow checks every file when it starts:

- a piece's id must match its folder or file name;
- a card may only use the parts listed above, and only the requests it lists;
- a slide may have at most three cards;
- an applet can't ask for control of the wall or for settings.

**In this alpha, one broken file stops Meadow from starting.** It says why, for example:

```text
Error: Extension check failed: card sun-times: unknown part "tittle"
```

Fix the file and start again. The plan is for Meadow to skip a broken piece and keep going instead.
