// Stars: stars earned from chores, saved up for rewards the family sets.
// The wall shows each person's stars and how close they are to each reward; a reward they can afford shows
// "Give reward". In Hub or on a phone there are two tabs: Stars, and Rewards (where rewards are set up).
// The sums live in count.js; this file draws and saves.

import { h } from "/kit/base.js";
import { events, totals, aimsOf, whoShows, spendStands, mattersList, historyOf, COMMON, PRICE } from "./count.js";

const M = window.Meadow;
const $ = (id) => document.getElementById(id);
const main = $("main"), foot = $("foot"), nav = $("nav"), tabs = $("tabs"), sheet = $("sheet");

let data = { rewards: [], done: [], gifts: [], spent: [], carried: [] };
let tab = M.opened?.view === "rewards" ? "rewards" : "stars";
let trouble = ""; // what went wrong with the last thing tapped, in plain words, until the next thing works
let readTrouble = ""; // reading the stars failed: said until a read works again
let tz;
let pending = new Map(); // "reward:person" -> true while a reward is being given (the button answers at once)

await M.ready;
let lastPeople = JSON.stringify(M.people());
M.onState((s) => {
  tz = s?.slices?.meadow?.tz ?? tz;
  const people = JSON.stringify(s?.slices?.people ?? []);
  if (people !== lastPeople) { lastPeople = people; draw(); }
});

const phone = () => M.layout === "phone";
const people = () => M.people();
const nameOf = (id) => M.person(id)?.name ?? "Someone";
const starsWord = (n) => `${n} ${n === 1 ? "star" : "stars"}`;

async function lists() {
  const [rewards, done, gifts, spent, carried] = await Promise.all([
    M.records("reward").list(), M.records("chores.done").list(), M.records("gift").list(), M.records("spent").list(), M.records("chores.earned").list(),
  ]);
  return { rewards, done, gifts, spent, carried };
}

// Reads can overlap a write, including when a different screen updates another
// reward. Do not let an old list undo the local removal before the home replies.
const removing = new Set();
let loading = 0;
async function load() {
  const mine = ++loading;
  try {
    const got = await lists();
    if (mine !== loading) return;
    data = { ...got, rewards: got.rewards.filter((r) => !removing.has(r.id)) };
    readTrouble = "";
  } catch (e) {
    if (mine !== loading) return;
    readTrouble = "Couldn't read the stars just now. Showing what was here.";
    console.error(e);
  }
  draw();
}
for (const kind of ["reward", "gift", "spent", "chores.done", "chores.earned"]) M.records(kind).onChange(load);

// What the painting should know: who has enough for what (count.js says when and for how long).
M.whatMatters(async () => {
  const fresh = await lists();
  return mattersList({ people: people(), rewards: fresh.rewards, evs: events(fresh) }, {
    now: M.now(), today: M.today(), at: (hhmm, day) => M.at(hhmm, day), addDays: M.days.addDays, dayOf: (t) => M.days.dayOf(t, tz),
  });
});

// ---- drawing ----------------------------------------------------------------------------------------------------
tabs.options = [{ value: "stars", label: "Stars" }, { value: "rewards", label: "Rewards" }];
tabs.addEventListener("change", (e) => { tab = e.detail.value; draw(); });

function draw() {
  if (M.unseen) return; // loaded only to tell the painting what matters
  nav.hidden = !phone();
  if (!phone()) tab = "stars";
  tabs.value = tab;
  document.body.dataset.tab = tab;
  if (tab === "rewards") drawRewards(); else drawStars();
}

function troubleLine() {
  const words = trouble || readTrouble;
  return words ? h("meadow-notice", { tone: "wrong", text: words }) : null;
}

function drawStars() {
  const evs = events(data), sums = totals(evs);
  const shown = whoShows(people(), data.rewards, sums);
  const anyEver = [...sums.values()].some((x) => x.ever);
  $("heading").textContent = "Everyone's stars";
  $("sub").textContent = shown.length && data.rewards.length ? "What everyone is saving for" : "";
  const out = [];

  if (phone() && !people().length) {
    out.push(h("meadow-empty", { heading: "Add someone first", icon: "star",
      text: "On the home screen, open More, then Set up home and People. You can already set up rewards." }));
  } else if (!shown.length) {
    out.push(h("meadow-empty", {
      heading: "No stars yet", icon: "star", connect: true, // on the wall the kit adds how to connect a phone
      text: phone() ? "Stars come from chores. Give a chore some stars in Chores." : "Stars come from chores. Give a chore some stars on a phone.",
    }));
  } else {
    if (!anyEver) out.push(h("p", { class: "quiet hint" }, phone() ? "Stars come from chores. Give a chore some stars in Chores." : "Stars come from chores. Give a chore some stars on a phone."));
    const chip = !phone() && shown.length > 1 ? "m" : "l";
    out.push(h("div", { class: `panels n${Math.min(shown.length, 3)}` }, shown.map((p) => panel(p, sums.get(p.id)?.stars ?? 0, chip))));
    if (!data.rewards.length) {
      out.push(phone()
        ? h("p", { class: "quiet hint" }, "No rewards yet. Add one in Rewards, like a movie night.")
        : h("meadow-connect", { text: "No rewards yet. Set up rewards on a phone: open Meadow there and pick Stars." }));
    }
  }
  main.className = shown.length ? "" : "low";
  main.replaceChildren(...out.filter(Boolean));

  foot.replaceChildren(...[troubleLine()].filter(Boolean));
  if (phone() && people().length) {
    foot.append(h("button", { type: "button", class: "primary", onclick: () => giveStarsSheet() }, "Give stars"));
  }
  foot.hidden = !foot.childElementCount;
}

function panel(p, count, chip = "l") {
  const aims = aimsOf(p.id, data.rewards);
  return h("section", { class: "panel", dataset: { personColor: String(p.color ?? 0), person: p.id }, "aria-label": `${p.name}: ${starsWord(count)}` },
    h("div", { class: "panel-top" },
      h("meadow-person", { person: p.id, size: chip }),
      h("meadow-stars", { value: count })),
    aims.length ? h("ul", { class: "aims" }, aims.map((r) => aim(p, r, count))) : null,
    h("button", { type: "button", class: "history", onclick: () => historySheet(p) }, "See what happened"));
}

function aim(p, r, count) {
  const cost = Number(r.data.cost) || 0;
  const busy = pending.has(`${r.id}:${p.id}`);
  if (count >= cost) {
    return h("li", { class: "aim ready", dataset: { reward: r.id } },
      h("span", { class: "aim-words" }, h("span", { class: "title" }, r.data.title), h("span", { class: "of" }, starsWord(cost))),
      // On a phone the screen's one main action is Give stars, at the foot; there Give reward is a plain button.
      h("button", { type: "button", class: phone() ? "give" : "primary give", disabled: busy, onclick: (e) => give(p, r, e.currentTarget) }, busy ? "Giving…" : "Give reward"));
  }
  return h("li", { class: "aim", dataset: { reward: r.id } },
    h("span", { class: "aim-words" }, h("span", { class: "title" }, r.data.title), h("span", { class: "of" }, `${count} of ${cost}`)),
    h("span", { class: "track", "aria-hidden": "true" }, h("span", { class: "fill", style: `width:${Math.max(0, Math.min(100, (count / cost) * 100)).toFixed(1)}%` })));
}

function drawRewards() {
  $("heading").textContent = "Rewards";
  $("sub").textContent = data.rewards.length ? "Tap one to change it" : "";
  const sorted = [...data.rewards].sort((a, b) => (Number(a.data.cost) || 0) - (Number(b.data.cost) || 0) || String(a.data.title).localeCompare(String(b.data.title)));
  main.className = "";
  main.replaceChildren(...[sorted.length
    ? h("ul", { class: "rewards" }, sorted.map((r) => h("li", {},
        h("button", { type: "button", class: "reward-row", dataset: { reward: r.id }, onclick: () => rewardSheet(r) },
          h("span", { class: "title" }, r.data.title),
          h("span", { class: "meta" }, `${starsWord(Number(r.data.cost) || 0)} · ${r.data.who ? `For ${nameOf(r.data.who)}` : "For everyone"}`)))))
    : h("meadow-empty", { heading: "No rewards yet", icon: "star", text: "A reward is something to save stars for, like a movie night or picking dinner." }),
  ].filter(Boolean));
  foot.replaceChildren(...[troubleLine(), h("button", { type: "button", class: "primary", onclick: () => rewardSheet(null) }, "Add reward")].filter(Boolean));
  foot.hidden = false;
}

// ---- giving a reward ----------------------------------------------------------------------------------------------
/** The id for this person's next spend on this reward: the same on every screen, so two taps at once give it once. */
function spendId(r, p) {
  const prefix = `${r.id}-${p.id}-`;
  const most = data.spent.filter((s) => s.id.startsWith(prefix)).reduce((m, s) => Math.max(m, Number(s.id.slice(prefix.length)) || 0), 0);
  return `${prefix}${most + 1}`.slice(-64);
}

// Keep this particular form open on a refused edit or a cancelled PIN.
// A late answer to an older form must not close a new one.
function saveForm(wrong) {
  let busy = false;
  return async (write) => {
    if (busy) return;
    busy = true;
    wrong.textContent = "";
    const buttons = [...sheet.actions.querySelectorAll(".primary,.remove")];
    for (const button of buttons) button.disabled = true;
    try {
      await M.saving(write());
      if (sheet.body.contains(wrong)) sheet.close();
      trouble = "";
    } catch (e) {
      if (sheet.open && sheet.body.contains(wrong)) {
        wrong.textContent = e.message;
        wrong.scrollIntoView({ block: "nearest" });
      } else trouble = e.message;
    } finally {
      busy = false;
      for (const button of buttons) button.disabled = false;
    }
    await load();
  };
}

function offerUndo(label, write) {
  M.undo(label, async () => {
    try { await M.saving(write()); trouble = ""; }
    catch (e) { trouble = e.message; }
    await load();
  });
}

async function give(p, r, button) {
  const cost = Number(r.data.cost) || 0;
  const have = totals(events(data)).get(p.id)?.stars ?? 0;
  if (have < cost) { trouble = `${p.name} doesn't have enough stars for ${r.data.title} yet.`; return draw(); }
  const key = `${r.id}:${p.id}`;
  if (pending.has(key)) return;
  pending.set(key, true);
  if (button) { button.disabled = true; button.textContent = "Giving…"; }
  const id = spendId(r, p);
  try {
    await M.saving(redeem(p, r, cost, id));
  } catch (e) {
    trouble = e.message || "Couldn't give the reward. Try again.";
  } finally {
    pending.delete(key);
  }
  await load();
}

async function redeem(p, r, cost, id) {
  const rec = await M.records("spent").add({ reward: r.id, title: r.data.title, who: p.id, stars: cost, on: M.today() }, id);
  // Check again: another screen may have spent the same stars at the same moment. The later spend goes back.
  const fresh = await lists();
  if (!spendStands(rec.id, events(fresh))) {
    await M.records("spent").remove([rec.id]);
    trouble = `${p.name} doesn't have enough stars any more: a reward was just given on another screen.`;
  } else {
    trouble = "";
    offerUndo(`${r.data.title} given to ${p.name}`, () => M.records("spent").remove([rec.id]));
  }
}

// ---- the reward sheet (editor): add, change, remove ------------------------------------------------------------------
function rewardSheet(r) {
  let title = r?.data.title ?? "", cost = Number(r?.data.cost) || 10, who = r?.data.who ?? "";
  const field = h("meadow-field", { label: "What", value: title, placeholder: "Movie night", maxlength: 60 });
  field.addEventListener("input", (e) => { title = e.detail.value; });
  const chips = h("div", { class: "chips" }, COMMON.map((c) => h("button", { type: "button", class: "soft", onclick: () => { title = c; field.value = c; } }, c)));
  const shown = h("span", { class: "price-n" }, String(cost));
  const setCost = (n) => { cost = Math.max(PRICE.least, Math.min(PRICE.most, n)); shown.textContent = String(cost); };
  const price = h("div", { class: "price" },
    h("button", { type: "button", onclick: () => setCost(cost - 1), "aria-label": "One star less" }, "− 1"),
    h("span", { class: "price-show" }, shown, h("span", { class: "quiet" }, " stars")),
    h("button", { type: "button", onclick: () => setCost(cost + 1), "aria-label": "One star more" }, "+ 1"));
  const quick = h("div", { class: "chips" }, [5, 10, 20, 30, 50].map((n) => h("button", { type: "button", class: "soft", onclick: () => setCost(n) }, String(n))));
  const pick = h("meadow-people", { value: who, "none-label": "Everyone" });
  pick.addEventListener("change", (e) => { who = e.detail.value || ""; });
  const wrong = h("p", { class: "error", role: "alert" });

  const commit = saveForm(wrong);
  const id = r?.id ?? M.requestId();
  const save = () => {
    title = String(title).trim();
    if (!title) { wrong.textContent = "Name the reward first."; field.focus(); return; }
    if (!(cost >= PRICE.least && cost <= PRICE.most)) { wrong.textContent = `A reward costs ${PRICE.least} to ${PRICE.most} stars.`; return; }
    return commit(() => r
      ? M.records("reward").change(id, { title, cost, who: who || null }, r.rev)
      : M.records("reward").add({ title, cost, ...(who ? { who } : {}) }, id));
  };
  const remove = () => commit(async () => {
    removing.add(id);
    data = { ...data, rewards: data.rewards.filter((x) => x.id !== id) };
    draw();
    try {
      const { removed } = await M.records("reward").remove([id]);
      if (removed) offerUndo(`Removed ${r.data.title}`, () => M.records("reward").restore([id]));
    } finally { removing.delete(id); }
  });

  sheet.heading = r ? "Change reward" : "Add a reward";
  sheet.eyebrow = "Stars";
  sheet.body.replaceChildren(h("div", { class: "reward-form" },
    h("section", { class: "stack" }, field, chips),
    h("section", { class: "stack" }, h("h3", {}, "Price"), price, quick),
    h("section", { class: "stack" }, h("h3", {}, "For"), pick)), wrong);
  sheet.actions.replaceChildren(...[
    r ? h("button", { type: "button", class: "quiet remove", onclick: remove }, "Remove") : null,
    h("button", { type: "button", dataset: { close: "" } }, "Cancel"),
    h("button", { type: "button", class: "primary", onclick: save }, r ? "Save" : "Add"),
  ].filter(Boolean));
  sheet.show();
}

// ---- giving stars by hand (editor) -----------------------------------------------------------------------------------
function giveStarsSheet() {
  const kids = people().filter((p) => p.kind !== "adult");
  let who = (kids[0] ?? people()[0])?.id ?? "", stars = 1, why = "";
  const pick = h("meadow-people", { value: who });
  pick.addEventListener("change", (e) => { who = e.detail.value || ""; });
  const many = h("div", { class: "chips" });
  const drawMany = () => many.replaceChildren(...[1, 2, 3, 5].map((n) => h("button", { type: "button", class: n === stars ? "on" : "soft", onclick: () => { stars = n; drawMany(); } }, starsWord(n))));
  drawMany();
  const field = h("meadow-field", { label: "What for (if you like)", placeholder: "Helping with the groceries", maxlength: 80 });
  field.addEventListener("input", (e) => { why = e.detail.value; });
  const wrong = h("p", { class: "error", role: "alert" });
  const commit = saveForm(wrong);
  const id = M.requestId();
  const give = () => {
    if (!who) { wrong.textContent = "Pick who gets them."; return; }
    const gift = { who, stars, on: M.today(), ...(String(why).trim() ? { why: String(why).trim() } : {}) };
    return commit(async () => {
      const rec = await M.records("gift").add(gift, id);
      offerUndo(`${starsWord(rec.data.stars)} to ${nameOf(rec.data.who)}`, () => M.records("gift").remove([rec.id]));
    });
  };
  sheet.heading = "Give stars";
  sheet.eyebrow = "Stars";
  sheet.body.replaceChildren(h("h3", {}, "To"), pick, h("h3", {}, "How many"), many, field, wrong);
  sheet.actions.replaceChildren(h("button", { type: "button", dataset: { close: "" } }, "Cancel"), h("button", { type: "button", class: "primary", onclick: give }, "Give stars"));
  sheet.show();
}

// ---- what happened ------------------------------------------------------------------------------------------------
function historySheet(p) {
  const list = historyOf(p.id, events(data), 12);
  const when = (x) => (x.on ? window.MeadowKit?.dayLabel?.(x.on) ?? x.on : "");
  sheet.heading = `${p.name}'s stars`;
  sheet.eyebrow = "What happened";
  sheet.body.replaceChildren(list.length
    ? h("ul", { class: "history-list" }, list.map((x) => h("li", { class: x.kind },
        h("span", { class: "words" }, x.words, h("span", { class: "quiet when" }, when(x))),
        h("span", { class: "n" }, `${x.kind === "spent" ? "−" : "+"}${x.stars}`))))
    : h("p", { class: "quiet" }, `Nothing yet. ${p.name}'s stars come from chores.`));
  sheet.actions.replaceChildren(h("button", { type: "button", dataset: { close: "" } }, "Close"));
  sheet.show();
}

await load();
document.documentElement.dataset.ready = "1"; // drawn once: checks wait for this
