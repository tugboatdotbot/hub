# Hub widget kit

Cards and applets share the controls in this directory. On the original wall, open
`/kit/gallery.html?layout=wall` or `/kit/gallery.html?layout=phone` to see their states.

## Use it

```html
<link rel="stylesheet" href="/kit/kit.css">
<script src="/shell/applet-client.js"></script>
<script type="module" src="/kit/kit.js"></script>
```

`kit.css` brings the look (`tokens.css`), the fonts and every widget's style. `kit.js` defines every widget, sets
`data-layout="wall"` or `"phone"` on `<html>` (from `Meadow.layout`, else `?layout=`, else the page's width) and
gives the widgets the household's people (from `Meadow.people()`). It runs inside an applet's sealed frame. The
page's own script comes after these, as a file (`<script type="module" src="applet.js">`): the sealed frame refuses
inline scripts. How to make a whole applet: [Make an applet](../../docs/extensions.md#make-an-applet).

A widget is a tag. What it **takes** is set as an attribute or as a property of the same name (`none-label` is
`noneLabel` as a property); lists and objects can be given either way (`el.items = [...]` or `items='[...]'`).
What it **tells you** is an event that bubbles, with the news in `event.detail`. A widget changes on the screen
first and then tells you; give it the brain's answer when it comes.

```js
const list = document.querySelector("meadow-checklist");
list.items = [{ id: "c1", text: "Feed the cat", who: "p2" }];
list.addEventListener("toggle", (e) => save(e.detail.id, e.detail.done));
```

**On a page that isn't an applet** (the wall's own page, which has its own body and buttons): load
`/kit/tokens.css` and `/kit/widgets.css` after the page's own styles, leave `kit.css` out, and import the widgets
you need (`import "/kit/pin.js"; import "/kit/qr.js";`). The widgets look the same; the check compares them.

## The look: `tokens.css`

Every color and size is named there; nothing else in `src/kit/`, the applets built on the kit, or the
wall's own frame (`src/shell/shell.css`, `places.css`, `today.css`) writes one (the check searches).

| Group | Names |
|---|---|
| Paper and ink | `--paper` `--paper-raised` `--ink` `--ink-strong` `--ink-quiet` `--ink-label` `--rule` `--edge` |
| Action | `--action` `--on-action` `--soft` `--focus` `--warn` `--star` |
| People | `--person-1` … `--person-8`, each with `--on-person-n`; `--person-0` is nobody, or someone who has left |
| Type | `--font-heading` `--font-body` · `--text-s` `--text-m` `--text-l` `--text-xl` `--text-display` (wall 26, 30, 40, 60, 96; phone 15, 17, 20, 28, 40) |
| Space | `--space-1` … `--space-6` (wall 8, 16, 24, 36, 56, 80; phone 4, 8, 12, 16, 24, 32) · `--page-top` `--page-side` `--page-bottom` |
| Shape | `--radius` `--radius-s` `--radius-pill` `--target` (92 / 48) `--target-gap` (16 / 8) `--border` `--border-strong` |
| Motion | `--quick` (160 ms; 0 when the device asks for less motion) `--ease` `--night-fade` (1.5 s: the turn to night colors and back) |
| Cards | `--card-…`: the sizes and colors the cards on the painting have always had |
| The wall's own frame | `--wall-…` (the stage, its margins, the band along the bottom), `--on-painting`, `--glass-…`, and one group a part: `--clock-…`, `--frame-card-…` (a card on the painting), `--pill-…`, `--pin-…`, `--alert-…`, `--undo-…`, `--today-…`, `--home-…`, `--applet-…`, `--connect-…`, `--setup-…`, `--missing-…`, `--move-…`. Wall only; the phone page doesn't use them |

**Night.** A second set of paper, ink and people colors, under `[data-night]` in `tokens.css`.
On the wall it turns on by itself: the brain says when it's night (`sun.night`, from about half an hour after sunset
to about half an hour before sunrise), and the wall's page and every applet's frame then carry `data-night`
(`applet-client.js` does it inside a frame; an applet need do nothing). The change fades over `--night-fade`.
Phones keep the day colors. On a page of its own, `setNight(true)` or `?night=1` (the gallery) turns it on. The set
also darkens a note's paper and pen, the lines between a card's rows and its faint words, and lightens a card's own
color toward the ink for its small label (`--night-accent-lift`), so cards read at night. The code to scan
(`<meadow-qr>`) keeps fixed colors, `--qr-light` and `--qr-dark`, which have no night values: it stays a pale tile
with dark squares at every hour, because many phone cameras can't read a code drawn light on dark.

**A person's color.** Put `data-person-color="3"` (the person's `color`, 1 to 8; 0 for nobody) on any element.
Inside it `--person` is their color, `--on-person` is text on it and `--person-soft` is their quiet background.
A name or an initial always goes with the color.

## Plain parts: `kit.css`

No code. `button` (outlined), `button.primary` (the one main action), `button.soft`, `button.quiet`, `button.on`
(chosen), `button.wide` · `.chips` (a wrapping row of pill buttons) · `.row`, `.spread`, `.stack` (`.tight`,
`.loose`) · `h1`, `h2`, `h3` and `.eyebrow` (small capital label) · `.quiet` (also `.muted`), `.small`, `.large`
· `.error` · `.time` · `.sr` (read out, not seen) · `[hidden]` always hides, widgets included.

`on` is the kit's word for "chosen": any `<button class="on">` is drawn dark green. Name your own states something
else (Calendar's event that is on now is `happening`).

A whole screen: `<body class="screen">` with `<header>`, `<nav>` (the tabs), `<main>` and
`<footer class="foot">` (the one main action). The heading and the foot stay put and a long middle scrolls. On
the wall the header fills the top third, which is for reading (the heading, a date, a count), so everything to
tap sits in the lower two thirds, within a child's reach; the tabs go to the bottom. On a phone the header is as
tall as its words and the tabs sit under it. `<main class="low">` keeps a short screen's things at the bottom on
the wall. Applets draw no back button.

## The widgets

| Tag | Takes | Tells you (`detail`) | Also |
|---|---|---|---|
| `<meadow-person>` | `person` (an id, or a person as a property) · `size` `s` `m` `l` · `name="hide"` | | |
| `<meadow-people>` | `value` (an id, `""` for nobody; a list with `multiple`) · `multiple` · `none-label` · `people` (left out: the household) | `change` `{ value }` | |
| `<meadow-tabs>` | `options` (`[{ value, label }]` or words; 2 to 5) · `value` | `change` `{ value }` | A name never wraps: a long one widens its tab, too many slide sideways, and past about thirty letters it ends in "…" |
| `<meadow-checklist>` | `items` (`[{ id, text, done, who, note, trail, disabled, band }]`) · `group-by` (one or two keys: `"who"`, `"band"`, `"who band"`) · `tap` (`toggle`: the row ticks; `open`: the box ticks, the words open) · `none-label` ("For anyone") | `toggle` `{ id, done, item }` · `open` `{ id, item }` | |
| `<meadow-agenda>` | `days` (`[{ day, events: [{ id, title, start, end, allDay, place, who, colors }] }]`) · `now` (ms) | `open` `{ id, event, day }` | `start`, `end`: ms, a date string or `"16:00"` |
| `<meadow-week>` | `events` (each with its `day`) · `start` (a day; left out: today) | `pick-day` `{ day, events }` | |
| `<meadow-month>` | `month` (`"2026-12"`) · `marks` (`{ "2026-12-11": [1, 3] }`: colors, or a count) · `selected` · `min`, `max` | `pick-day` `{ day }` · `turn` `{ month }` | Up to three dots a day, then "+2": pass every mark |
| `<meadow-progress>` | `value` · `of` · `person` · `size="s"` · `label` | | |
| `<meadow-sheet>` | `open` · `heading` · `eyebrow` · `inline` (drawn in place, as on the gallery page; it doesn't hold the keyboard). Children are its body; `slot="actions"` children are its buttons, the main one last; `data-close` on a button closes it | `close` `{ reason }`: `button`, `outside`, `back`, `escape` | `.show()` `.close()` `.body` `.actions` |
| `<meadow-field>` | `label` · `value` · `placeholder` · `maxlength` (80) | `input` `{ value }` · `enter` `{ value }` | `.value` `.clear()` `.focus()`. On the wall: no typing. It shows "To type, open Meadow on a phone" and a *Connect a phone* button (`<meadow-connect>`), never an address. (`address` is still accepted and draws nothing.) |
| `<meadow-day>` | `value` (a day) · `min` | `change` `{ value }` | |
| `<meadow-time>` | `value` (`"16:00"`) · `step` (15; 5, 10, 30) | `change` `{ value }` | |
| `<meadow-repeat>` | `value` (a repeat rule, or null) · `from` (a day) · `never-label` (the words for no repeat; left out, "Never") | `change` `{ value }` | Its value goes straight into a `repeat` field; `Meadow.repeat.dueOn(rule, day)` says if it falls on a day |
| `<meadow-swatches>` | `value` (1 to 8) · `taken` (`{ "1": "Mia" }`; left out: the household) | `change` `{ value }` | |
| `<meadow-empty>` | `heading` · `text` · `action` (a verb) · `icon` · `connect` | `action` | `connect`: for a screen whose way to start is on a phone. On the wall it adds a *Connect a phone* button under the words; on a phone it adds nothing |
| `<meadow-connect>` | `text` (what the phone is for; left out: only the button) | | On the wall: the words and a *Connect a phone* button. On a phone: nothing |
| `<meadow-notice>` | `tone` (`quiet`, `good`, `wrong`); the words go inside the tag, or in `text` | | |
| `<meadow-stars>` | `value` · `of` · `person` · `label` | | |
| `<meadow-qr>` | `text` (up to 213 bytes) · `label` | | sets `too-long` when the text doesn't fit |
| `<meadow-pin>` | `heading` · `length` (4) | `enter` `{ pin }` | `.wrong(words)` `.clear()` |

Days are local calendar days as text (`"2026-12-11"`); times are `"16:00"`. They are said one way: *Today*,
*Tomorrow*, *Thursday*, then *Dec 18*; *4:00 PM*.

**How to connect a phone** is one button: `<meadow-connect>`. On the wall it shows a *Connect a phone* button,
which opens the wall's own screen with the code to scan (the one Today's button opens). `<meadow-field>` on the
wall and `<meadow-empty connect>` use it for you. For a line of your own, write
`<meadow-connect text="Set up rewards on a phone."></meadow-connect>`: say what the phone is for, and the kit adds
the button. On a phone it shows nothing. If the wall's phone server is off, only your words show. Its look is one
block in `widgets.css` (`meadow-connect`; the button is the kit's `soft` one), so it changes in one place. The
button sends its host `{ type: "meadow:connect" }` (`Meadow.connectPhone()`); `Meadow.canConnect` says whether the
wall would answer.

From `kit.js` (and on `window.MeadowKit`): `setPeople(list)`, `getPeople()`, `findPerson(id)`, `colorOf(id)`,
`setLayout("wall" | "phone")`, `setNight(true | false)`, `today()`, `dayLabel(day)`, `timeLabel("16:00")`, `repeatText(rule)`,
`icon(name)`, `closeSheet()`. Icons (`icons.js`, drawn by us): check, plus, minus, close, back, next, up, down,
star, clock, calendar, list, person, phone, repeat, warn, info, leaf, backspace, lock. In a page:
`<meadow-icon name="star">`. An icon never stands alone on a button.

To build elements in a script: `import { h } from "/kit/base.js"`, then
`h("button", { type: "button", class: "primary", onclick: save }, "Add")`. Text given to `h` is always text, never
markup, so words people typed are safe in it. `dataset: { person: "p2" }` sets `data-` attributes, and `aria-…`
keys and `role` are set as attributes: `h("button", { "aria-pressed": "true" }, "Mia")`.

**When widgets draw again.** A widget draws again when you set something on it, and when the household's people
really change. Nothing else redraws it, not even the clock: set `agenda.now = Meadow.now()` yourself to move the
now-line. A person's tile in `<meadow-people>` may take two places when a name is long, so don't count on four to a
row.

## Sheets and Back

**In an applet:** a sheet asks one thing. Fill it with `sheet.heading = "Add a meal"`, `sheet.body.replaceChildren(...)`
and `sheet.actions.replaceChildren(cancel, save)`, then `sheet.show()`. The buttons sit in one row: the last one is
the main one and stretches, the others keep their own width on its left. A button with `data-close` closes it;
Save shouldn't carry it, so a refusal can be shown in the sheet. A sheet's single button is drawn soft; give it
`class="primary"` when it is the main action. To go from one sheet to another, show the new one first, then close
the old one.

A sheet grows with its body up to two thirds of the applet's frame on the wall, and most of the page on a phone
(`--sheet-max`). Past that its heading and its buttons stay put and its body scrolls, so 40 chips in a sheet need
nothing of your own: don't cap a list inside a sheet by hand. It rises in `--quick` (160 ms): a check waits for it before a picture or a tap
([Check it](../../docs/extensions.md#6-check-it)). `close` fires however it closes, `sheet.close()` from your script
included (reason `"button"`); setting `sheet.open = false` closes it without a word.

**The keyboard.** A sheet is the browser's own `<dialog>`, shown with `showModal()`. While it is open, Tab and a
screen reader reach only the sheet, never the page behind it. When it closes, the keyboard goes back to the button
that opened it (and when a sheet opened from another sheet closes, to the button that opened the first). A sheet
shown before anyone has tapped (as a page loads, or when the brain's answer comes) doesn't take the focus, since a
sealed frame may not; it holds the keyboard from the first tap or key on.

**For whoever writes a host:** a sheet is the deepest place there is. The screen's one back button belongs to the host. When it is pressed
while a sheet is open, the host sends the applet's frame `{ type: "meadow:back" }` and the sheet closes (or the
page fires `meadow-back` on `window`; `closeSheet()` does the same and says whether one was open). The page
tells its host `{ type: "meadow:sheet", open: true }` when a sheet opens and `open: false` when none is left.

## Cards

The eight card parts are drawn by `src/shell/cards.js` and styled by `cards.css` here, from the tokens. A row
may carry `who` (a person's id) or `color` (1 to 8); it then starts with a dot of that person's color:
`renderCard(card, data, now, onAction, people)`.

## Check it

`node tests/kit.e2e.mjs` opens the gallery at both sizes and inside a sealed frame, measures every touch
target and every piece of text, checks the tokens' contrast, taps each widget and saves a picture of each
section to `previews/kit/`.
