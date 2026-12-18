// The settings page, on this PC (/settings) or on a paired phone (the phone server, port 8481).
// It reads the wall's current settings once and saves changes through the same checked requests
// as everything else. On a phone, the cookie from pairing stands in for the screen's token.
const $ = (id) => document.getElementById(id);
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const PHONE = window.MEADOW_PHONE === true;
const TOKEN = PHONE ? "" : window.MEADOW_TOKEN;

async function call(method, params) {
  const headers = { "Content-Type": "application/json" };
  if (!PHONE) headers["X-Meadow-Token"] = TOKEN;
  const res = await fetch("/api/call", { method: "POST", headers, body: JSON.stringify({ method, params, caller: "shell" }) });
  const out = await res.json().catch(() => ({ ok: false, error: `Meadow answered ${res.status}.` }));
  if (!out.ok) throw Object.assign(new Error(out.error), { code: out.code });
  return out.result;
}
// The grown-ups' number pad (src/shell/pinpad.js), loaded when first needed.
const pinpad = () => import("/shell/pinpad.js");
/** A grown-up thing: if the brain asks for the PIN (the wall's own screen, a shared phone), show the pad and ask again. */
async function grownUp(method, params) {
  try { return await call(method, params); } catch (e) {
    if (e.code !== "pin") throw e;
    return (await pinpad()).callWithPin(call, method, params);
  }
}

// ---- people: a name, a color, adult or child ----
const COLORS = ["Blue", "Rust", "Green", "Plum", "Ochre", "Teal", "Rose", "Indigo"];
function personRow(p = { id: "", name: "", color: 0, kind: "adult" }) {
  const row = document.createElement("div");
  row.className = "person";
  row.dataset.id = p.id ?? "";
  const dot = Object.assign(document.createElement("span"), { className: "dot" });
  const name = Object.assign(document.createElement("input"), { type: "text", value: p.name, placeholder: "Name", maxLength: 24, className: "name" });
  name.setAttribute("aria-label", "Name");
  const color = document.createElement("select");
  color.className = "color";
  color.setAttribute("aria-label", "Color");
  if (!p.color) color.append(new Option("A free color", "", false, true)); // someone new: Meadow gives the first color nobody has
  COLORS.forEach((c, i) => color.append(new Option(c, String(i + 1), false, i + 1 === p.color)));
  const paint = () => { if (color.value) dot.dataset.personColor = color.value; else delete dot.dataset.personColor; };
  color.addEventListener("change", paint);
  paint();
  const kind = document.createElement("select");
  kind.className = "kind";
  kind.setAttribute("aria-label", "Adult or child");
  kind.append(new Option("Adult", "adult", false, p.kind !== "child"), new Option("Child", "child", false, p.kind === "child"));
  const remove = Object.assign(document.createElement("button"), { type: "button", textContent: "Remove" });
  remove.addEventListener("click", () => row.remove());
  row.append(dot, name, color, kind, remove);
  return row;
}
const peopleNow = () => [...$("people").children].map((r) => ({
  ...(r.dataset.id ? { id: r.dataset.id } : {}), name: r.querySelector(".name").value.trim(),
  ...(r.querySelector(".color").value ? { color: Number(r.querySelector(".color").value) } : {}), kind: r.querySelector(".kind").value,
})).filter((p) => p.name);
$("add-person").addEventListener("click", () => {
  if ($("people").childElementCount < 8) { const r = personRow(); $("people").append(r); r.querySelector(".name").focus(); }
});

function binRow(b = { bin: "", weekday: 1, time: "07:00" }) {
  const row = document.createElement("div");
  row.className = "bin";
  const name = Object.assign(document.createElement("input"), { type: "text", value: b.bin, placeholder: "Recycling", maxLength: 24 });
  const day = document.createElement("select");
  DAYS.forEach((d, i) => day.append(new Option(d, String(i), false, i === b.weekday)));
  const time = Object.assign(document.createElement("input"), { type: "time", value: b.time });
  name.setAttribute("aria-label","Collection name");
  day.setAttribute("aria-label","Collection day");
  time.setAttribute("aria-label","Collection time");
  const remove = Object.assign(document.createElement("button"), { type: "button", textContent: "Remove" });
  remove.addEventListener("click", () => row.remove());
  row.append(name, day, time, remove);
  return row;
}

let shownTown = "";
let sampleTown = false;
const townNow = () => [$("town").value.trim(), Number($("lat").value), Number($("lon").value)].join("|");
function sayTown() {
  const changed = townNow() !== shownTown;
  $("town-now").textContent = sampleTown && !changed
    ? "Now: a sample town (Washington, DC). Find yours above."
    : `${changed ? "Will be" : "Now"}: ${$("town").value.trim() || "no name"}`;
}

const LEVEL_NAMES = { full: "Full", balanced: "Balanced", light: "Light", lighter: "Lighter", still: "Still" };
/** What Automatic chose on this wall, and why, in a sentence. */
function pictureNow(quality, screen) {
  if (quality !== "auto") return "";
  if (!screen) return "Now: Balanced, until it has watched this device draw for a while.";
  return `Now: ${LEVEL_NAMES[screen.level] ?? screen.level}${screen.why ? `, because ${screen.why}` : ""}.`;
}

// Only fields saved together participate in the Save notice. In particular,
// never capture a PIN, an invitation or a calendar URL in this snapshot.
let savedFields, screen, saving = false;
function fields() {
  const controls = document.querySelectorAll("#town,#lat,#lon,#people input,#people select,#quiet-start,#quiet-end,#bins input,#bins select,#quality,#night");
  const theme = window.meadowTheme?.value() ?? window.meadowSettingsTheme;
  return JSON.stringify([Array.from(controls,c => c.value), theme?.colors ?? null, theme?.fonts ?? null]);
}
function unsaved() {
  return savedFields !== undefined && savedFields !== fields();
}
function changed() {
  $("people-count").textContent = String(peopleNow().length);
  $("picture-value").textContent = LEVEL_NAMES[$("quality").value] ?? "Auto";
  $("quality-now").textContent = pictureNow($("quality").value, screen);
  if (saving || savedFields === undefined) return;
  const msg = $("msg");
  if (!unsaved() && msg.textContent !== "Unsaved changes") return;
  msg.className = "";
  msg.textContent = unsaved() ? "Unsaved changes" : "";
}
const edits = "#people,#bins,#quiet-start,#quiet-end,#quality,#night,#town,#lat,#lon,#theme";
$("preferences").addEventListener("input", event => {
  if (event.target.closest(edits)) changed();
});
for (const id of ["people","bins"]) {
  new MutationObserver(changed).observe($(id), { childList:true });
}
$("theme").addEventListener("themechange", changed);
// A link out of this document must leave a draft, including an unfinished
// calendar, in its original tab. Section links never leave the form.
document.addEventListener("click", event => {
  const link = event.target.closest('a[href^="/hub"],a[href="/"],a[href="/catalog"]');
  if (!link) return;
  const keep = saving || unsaved() || $("cal-name")?.value || $("cal-link")?.value;
  link.target = keep ? "_blank" : "_self";
  link.rel = "noopener";
  if (keep) $("msg").textContent = "Draft kept here. Link opens in a new tab.";
});

const sections = [...document.querySelectorAll(".jump a")];
function markSection() {
  const visible = sections.filter(a => !a.hidden);
  const last = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
  const active = last ? visible.at(-1) : visible.filter(a => $(a.hash.slice(1)).getBoundingClientRect().top <= 60).at(-1) ?? visible[0];
  for (const a of sections) {
    if (a === active) a.setAttribute("aria-current", "location");
    else a.removeAttribute("aria-current");
  }
}
for (const a of sections) $(a.hash.slice(1)).tabIndex = -1;
window.addEventListener("scroll", markSection, { passive:true });
window.addEventListener("resize", markSection);

function show(s) {
  savedFields = undefined;
  const st = s.settings;
  screen = s.screen;
  $("town").value = st.town.name;
  $("lat").value = st.town.lat;
  $("lon").value = st.town.lon;
  sampleTown = Boolean(st.town.sample);
  $("people").replaceChildren(...(st.people ?? []).map(personRow));
  $("quiet-start").value = st.quietHours.start;
  $("quiet-end").value = st.quietHours.end;
  $("quality").value = st.quality;
  $("night").value = st.nightLook ?? "dusk";
  // Colors and type (src/shell/settings-theme.js, a module that may load after this): it keeps the theme until chosen.
  window.meadowSettingsTheme = st.theme ?? null;
  window.meadowTheme?.show(st.theme ?? null);
  $("bins").replaceChildren(...st.collection.map(binRow));
  shownTown = townNow();
  sayTown();
  const status = $("status");
  status.textContent = s.weatherError ? "Weather · " + s.weatherError : "";
  status.classList.toggle("bad", Boolean(s.weatherError));
  savedFields = fields();
  $("save").disabled = false;
  markSection();
}

// Town search: by name ("springfield, il") or ZIP code, from the table on the box itself.
let searchSeq = 0;
let searchTimer = 0;
$("find").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(search, 200);
});
async function search() {
  const q = $("find").value.trim();
  const seq = ++searchSeq;
  if (q.length < 2) return $("found").replaceChildren();
  const url = `/api/places?q=${encodeURIComponent(q)}${PHONE ? "" : `&token=${encodeURIComponent(TOKEN)}`}`;
  const out = await fetch(url).then((r) => r.json()).catch(() => ({ places: [] }));
  if (seq !== searchSeq) return;
  const list = (out.places ?? []).map((p) => {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: p.label });
    b.addEventListener("click", () => {
      $("town").value = p.name;
      $("lat").value = p.lat;
      $("lon").value = p.lon;
      $("found").replaceChildren();
      $("find").value = "";
      sayTown();
      changed();
      $("msg").textContent = "Press Save to use this town.";
    });
    return b;
  });
  if (!list.length && /^\d{5}$|^[a-z .'-]{3,}/i.test(q)) {
    list.push(Object.assign(document.createElement("p"), { className: "hint", textContent: "No US town or ZIP code matches that." }));
  }
  $("found").replaceChildren(...list);
}
for (const id of ["town", "lat", "lon"]) $(id).addEventListener("input", sayTown);

$("add-bin").addEventListener("click", () => {
  if ($("bins").childElementCount < 6) $("bins").append(binRow());
});

$("save").addEventListener("click", async () => {
  const msg = $("msg");
  const submitted = fields(), submittedTown = townNow();
  saving = $("save").disabled = true;
  msg.className = "";
  msg.textContent = "Saving…";
  try {
    const change = townNow() === shownTown ? {} : { town: { name: $("town").value, lat: Number($("lat").value), lon: Number($("lon").value) } };
    const out = await grownUp("settings.set", {
      ...change,
      people: peopleNow(),
      quietHours: { start: $("quiet-start").value, end: $("quiet-end").value },
      collection: [...$("bins").children].map((r) => ({
        bin: r.children[0].value, weekday: Number(r.children[1].value), time: r.children[2].value,
      })),
      quality: $("quality").value,
      nightLook: $("night").value,
      ...(window.meadowTheme ? { theme: window.meadowTheme.value() } : {}),
    });
    if (change.town) sampleTown = false;
    shownTown = submittedTown;
    sayTown();
    savedFields = submitted;
    loadState({ submitted });
    // Say what changed on the wall: on a phone, this is the only sign anything happened.
    const changes = out?.changes ?? [];
    const head = changes[0] === "Nothing changed." ? "Saved. Nothing changed on the wall." : "Saved. On the wall now:";
    const list = document.createElement("ul");
    if (changes[0] !== "Nothing changed.") list.append(...changes.map((c) => Object.assign(document.createElement("li"), { textContent: c })));
    msg.replaceChildren(head, list);
  } catch (e) {
    msg.className = "bad";
    msg.textContent = e.message;
  } finally {
    saving = $("save").disabled = false;
    if (savedFields === submitted && unsaved()) changed();
  }
});

// ---- the parts that act at once: whose phone, the PIN, connecting a phone, about ----
let more = null; // { me, lock, backup, version, phone, people }
const say = (id, text, bad = false) => { $(id).textContent = text; $(id).classList.toggle("bad", bad); };
const when = (t) => new Date(t).toLocaleString([], { weekday: "long", hour: "numeric", minute: "2-digit" });

// The encrypted Android app and a home without linking have no adult-phone settings page.
const hostSettings = () => !PHONE && (!more?.phone || more.phone.encrypted);

function showMore(m) {
  more = m;
  const people = m.people ?? [];
  // Whose phone this is (a phone only).
  $("whose-section").hidden = $("whose-link").hidden = !PHONE;
  $("back-home").hidden = !PHONE;
  if (PHONE) {
    const chip = (label, person) => {
      const b = Object.assign(document.createElement("button"), { type: "button", textContent: label });
      b.classList.toggle("on", (m.me?.person ?? null) === person && m.me?.asked !== false);
      b.addEventListener("click", async () => {
        try { await grownUp("phone.whose", { person }); say("whose-msg", person ? `This is ${label}'s phone now.` : "This phone is shared now."); loadState({ accessOnly:true }); } catch (e) { say("whose-msg", e.message, true); }
      });
      return b;
    };
    $("whose").replaceChildren(...people.map((p) => chip(p.name, p.id)), chip("It's shared", null));
  }
  // The PIN. Only whether one exists is ever known here, never the digits.
  const pin = Boolean(m.lock?.pin);
  $("pin-value").textContent = pin ? "On" : "Off";
  if (hostSettings()) {
    $("pin-now").textContent = pin
      ? "PIN on. Changing or removing it here always requires your current PIN."
      : "PIN off. Anyone at this screen can change settings and approve devices. Keep your four digits somewhere safe. You’ll need them to change or remove the PIN.";
  } else {
    $("pin-now").textContent = pin
      ? "A PIN is set. Shared screens need it to change settings. An adult’s phone can change or remove it. A child’s phone cannot."
      : "Set four digits to protect settings, chores and rewards. Checking off a chore never asks for the PIN.";
  }
  $("pin-set").disabled = false;
  $("pin-set").textContent = pin ? "Change the PIN" : "Set a PIN";
  $("pin-remove").hidden = !pin;
  $("pin-lock").hidden = !(pin && m.lock?.open);
  // Connecting a phone.
  // On a phone too: any phone while no PIN is set; with one, a grown-up's (a shared phone is asked for it).
  const encrypted = !PHONE && !!m.phone?.encrypted;
  const mayShow = PHONE ? m.lock?.may !== "no" : !!m.phone && !encrypted;
  $("screen-access").hidden = !encrypted;
  $("connect-title").textContent = hostSettings() ? "Linked screens" : "Connect a phone";
  $("phones-title").textContent = encrypted ? "Devices" : "Phones";
  $("connect-show").hidden = !mayShow;
  $("connect-now").textContent = encrypted
    ? "Choose Manage screen access, then Link a screen. Scan the code with the Hub Android app and approve the controls you want to share."
    : PHONE
    ? mayShow ? "Show a code here for another phone's camera. One scan opens Hub there and pairs it; nothing is typed. The wall shows one too: touch the painting, then Connect a phone."
      : "Ask a grown-up to connect another phone."
    : m.phone ? "A code for a phone's camera. One scan opens Hub and pairs the phone; nothing is typed." : "On Windows, stop Hub and choose 3 in the launcher to allow encrypted Android screens. A standalone tablet runs on its own.";
  // About.
  const copy = m.backup?.at ? `The last copy of everything was made ${when(m.backup.at)}.` : "No copy of the household's records has been made yet; one is made each night.";
  $("about").textContent = `Tugboat Hub ${m.version ?? ""}. ${copy}`;
  $("save-copy").hidden = !PHONE || m.lock?.may === "no";
}

// PIN actions take effect immediately. Refresh access information only so
// an unfinished change to people, the town or quiet hours stays on screen.
let managingPin = false;
async function pinAction(work) {
  if (managingPin) return;
  managingPin = true;
  say("pin-msg", "");
  try {
    const result = await work();
    if (result) say("pin-msg", result);
  } catch (e) {
    say("pin-msg", e instanceof TypeError
      ? "Couldn’t confirm the change. Reconnect and check Settings before trying again."
      : e.message, true);
  } finally {
    managingPin = false;
    loadState({ accessOnly: true });
  }
}

$("pin-set").addEventListener("click", () => pinAction(async () => {
  const changing = more?.lock?.pin;
  const { enterPin } = await pinpad();
  const first = await enterPin(changing ? "Choose a new PIN" : "Choose a PIN");
  if (!first) return;
  const second = await enterPin(changing ? "Repeat the new PIN" : "Enter it again");
  if (!second) return;
  if (first !== second) throw new Error("Those two didn't match. Nothing was changed.");
  if (changing && hostSettings()) {
    const current = await enterPin("Enter the current PIN", document.body, "The new PIN takes effect right away.");
    if (!current) return;
    await call("lock.managePin", { action: "change", current, pin: first });
  } else {
    await call("lock.setPin", { pin: first });
  }
  return changing ? "PIN changed." : "The PIN is set.";
}));
$("pin-remove").addEventListener("click", () => pinAction(async () => {
  if (hostSettings()) {
    const { enterPin } = await pinpad();
    const current = await enterPin("Remove the PIN?", document.body,
      "Enter the current PIN to let anyone at this screen change settings and approve devices.");
    if (!current) return;
    await call("lock.managePin", { action: "remove", current });
  } else {
    await grownUp("lock.clearPin", {});
  }
  return "The PIN is removed.";
}));
$("pin-lock").addEventListener("click", () => pinAction(async () => {
  await call("lock.close", {});
  return "Locked.";
}));

$("connect-show").addEventListener("click", async () => {
  try {
    const info = await grownUp("phone.code", {}); // with a PIN set this asks for it first
    await import("/kit/qr.js");
    const url = info.urls.find((u) => !u.includes(".local")) ?? info.urls[0] ?? "";
    const qr = document.createElement("meadow-qr");
    qr.setAttribute("text", `${url}/#${info.code}`);
    qr.setAttribute("label", "Point a phone's camera here to open Meadow");
    const words = document.createElement("p");
    const bold = (t) => Object.assign(document.createElement("b"), { textContent: t });
    words.append("Or open ", bold(url.replace(/^http:\/\//, "")), " on a phone or a computer on this Wi‑Fi and enter ", bold(info.code.replace(/^(\d{3})(\d{3})$/, "$1 $2")), ". The code changes each time it is used.");
    $("connect").replaceChildren(qr, words);
    $("connect").hidden = false;
  } catch (e) { $("connect").replaceChildren(Object.assign(document.createElement("p"), { className: "said bad", textContent: e.message })); $("connect").hidden = false; }
});

// ---- the paired phones: whose each is, when it was last here, and Remove ----
const dayText = (t) => new Date(t).toLocaleDateString([], { month: "long", day: "numeric" });
function seenText(t) {
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : days < 14 ? `${days} days ago` : dayText(t);
}
async function loadPhones() {
  if (!PHONE && more?.phone?.encrypted) { $("phones-section").hidden = true; return; }
  let out;
  try { out = await call("phone.devices", {}); } catch { $("phones-section").hidden = true; return; } // not started for phones
  const people = more?.people ?? [];
  $("phones-section").hidden = false;
  $("phones-now").textContent = out.phones.length
    ? `${out.phones.length === 1 ? "One phone is" : `${out.phones.length} phones are`} connected, of ${out.most} at most. A removed phone needs the wall's code to connect again.`
    : "No phone is connected yet.";
  $("phones").replaceChildren(...out.phones.map((p) => {
    const who = people.find((x) => x.id === p.person);
    const row = Object.assign(document.createElement("div"), { className: "phone" });
    row.dataset.device = p.id;
    const dot = Object.assign(document.createElement("span"), { className: "dot" });
    if (who?.color) dot.dataset.personColor = String(who.color);
    const name = who ? `${who.name}'s phone` : p.said ? "A shared phone" : "A phone that hasn't said whose it is";
    const whose = Object.assign(document.createElement("span"), { className: "whose", textContent: p.here ? `${name} (this one)` : name });
    whose.append(Object.assign(document.createElement("span"), { className: "seen", textContent: `Connected ${dayText(p.pairedAt)} · last seen ${seenText(p.seenAt)}` }));
    const remove = Object.assign(document.createElement("button"), { type: "button", textContent: "Remove" });
    remove.setAttribute("aria-label", `Remove ${name}`);
    remove.addEventListener("click", async () => {
      try {
        await grownUp("phone.remove", { device: p.id });
        if (p.here) return location.assign("/"); // this phone is no longer connected: the code page says how to come back
        say("phones-msg", `Removed ${name.replace(/^A /, "a ")}.`);
        loadPhones();
      } catch (e) { if (e.code !== "pin") say("phones-msg", e.message, true); }
    });
    row.append(dot, whose, remove);
    return row;
  }));
}

function unreachable() {
  $("status").textContent = PHONE ? "Can’t reach Hub. Are you on the home Wi-Fi?" : "Can’t reach Hub. Is it running?";
  $("status").classList.add("bad");
}
/** Read the wall's settings once (again after a save, so the status line is current). */
function loadState({ accessOnly = false, submitted } = {}) {
  const fill = s => {
    if (submitted !== undefined && (savedFields !== submitted || fields() !== submitted)) return;
    show(s);
  };
  if (PHONE) {
    if (!accessOnly) fetch("/api/state").then((r) => (r.ok ? r.json() : Promise.reject())).then(fill).catch(unreachable);
    fetch("/api/phone/state").then((r) => (r.ok ? r.json() : Promise.reject())).then((s) => { showMore({ me: s.me, lock: s.lock, backup: s.backup, version: s.version, phone: null, people: s.settings.people }); loadPhones(); }).catch(() => {});
  } else {
    const es = new EventSource(`/api/events?token=${encodeURIComponent(TOKEN)}`);
    es.onmessage = (e) => { const s = JSON.parse(e.data); if (!accessOnly) fill(s); showMore({ lock: s.lock, backup: s.backup, version: s.version, phone: s.phone, people: s.settings.people }); loadPhones(); es.close(); };
    es.onerror = () => { es.close(); unreachable(); };
  }
}
loadState();
// Home's "Add a calendar" and the steps of a new household link to a part of this page.
// The page fills in after it opens (people, the calendars), so it goes to that part now and again each time the
// page grows, until someone touches it or a few seconds have passed.
if (location.hash) {
  const go = () => document.getElementById(location.hash.slice(1))?.scrollIntoView();
  const grows = new ResizeObserver(go);
  const stop = () => grows.disconnect();
  grows.observe(document.body);
  for (const type of ["pointerdown", "wheel", "keydown", "touchstart"]) addEventListener(type, stop, { once: true, passive: true });
  setTimeout(stop, 4000);
  go();
}
