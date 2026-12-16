// Stars' sums, in one place: the page draws from these and hands the painting what they say, and the check runs
// them in Node. Nothing here touches the screen or the brain.
//
// A person's stars = the `stars` on every chore check-off they did (Chores' `done.by` and `done.stars`), plus the
// stars given to them by hand (`gift`), minus what they spent on rewards (`spent`). Records come as the brain gives
// them: { id, at, data }. A check-off's `stars` is copied by the brain from its chore when it is ticked, never
// taken from the phone that ticked it; and one check-off per chore and day counts, so made-up extra ones add nothing.
//
// The brain folds Chores' old check-offs into one `earned` record per person and month (id "<person>-<month>";
// `fold` in Chores' applet.json, src/core/records.ts). Such a month is counted from that record alone: a check-off
// of the same person and month that is still in hand (this page read the two lists a moment apart, around a
// fold) is skipped, so nothing is ever counted twice.

/** The hours the "enough stars" card may show, and for how long. Kept here to be tuned after living with them. */
export const CARD = { opens: "07:00", closes: "21:00", forMs: 2 * 60 * 60 * 1000 };
/** A reward's price, in stars. */
export const PRICE = { least: 1, most: 500 };
/** Ready-made reward names (the sheet's chips). */
export const COMMON = ["Movie night", "Pick dinner", "Stay up 30 minutes late", "An ice cream", "A friend over"];

const n = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);

/** Every change to anyone's stars, oldest first: { t, who, delta, kind: "earned"|"given"|"spent", on, why, id }. */
export function events({ done = [], gifts = [], spent = [], carried = [] }) {
  const out = [];
  const folded = new Set(carried.map((r) => r.id));
  for (const r of carried) {
    const d = r.data ?? {};
    if (!d.who || n(d.stars) <= 0) continue;
    out.push({ t: n(d.at) || n(r.at), who: d.who, delta: n(d.stars), kind: "earned", month: d.month, id: r.id });
  }
  const once = new Set();
  for (const r of done) {
    const d = r.data ?? {};
    if (!d.by || n(d.stars) <= 0) continue;
    if (folded.has(`${d.by}-${String(d.on).slice(0, 7)}`)) continue;
    if (once.has(`${d.chore}|${d.on}`)) continue;
    once.add(`${d.chore}|${d.on}`);
    out.push({ t: n(d.at) || n(r.at), who: d.by, delta: n(d.stars), kind: "earned", on: d.on, id: r.id, chore: d.chore });
  }
  for (const r of gifts) {
    const d = r.data ?? {};
    if (!d.who || n(d.stars) <= 0) continue;
    out.push({ t: n(r.at), who: d.who, delta: n(d.stars), kind: "given", on: d.on, why: d.why ?? "", id: r.id });
  }
  for (const r of spent) {
    const d = r.data ?? {};
    if (!d.who || n(d.stars) <= 0) continue;
    out.push({ t: n(r.at), who: d.who, delta: -n(d.stars), kind: "spent", on: d.on, why: d.title ?? "", id: r.id });
  }
  return out.sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Each person's count: Map(id -> { stars, earned, given, spent, ever }). `ever` is true once they've had any. */
export function totals(evs) {
  const out = new Map();
  for (const e of evs) {
    const x = out.get(e.who) ?? { stars: 0, earned: 0, given: 0, spent: 0, ever: false };
    x.stars += e.delta;
    x[e.kind] += Math.abs(e.delta);
    if (e.delta > 0) x.ever = true;
    out.set(e.who, x);
  }
  return out;
}

/** The rewards a person can aim for: those for everyone and those for them, cheapest first. */
export function aimsOf(personId, rewards) {
  return rewards.filter((r) => !r.data.who || r.data.who === personId).sort((a, b) => n(a.data.cost) - n(b.data.cost) || String(a.data.title).localeCompare(String(b.data.title)));
}

/**
 * Who gets a panel, in order: children first, then grown-ups, each in the household's order. A person shows when
 * they have ever had stars, or a reward is just for them; a child also shows when there's a reward for everyone.
 */
export function whoShows(people, rewards, sums) {
  const shows = (p) => sums.get(p.id)?.ever || rewards.some((r) => r.data.who === p.id) || (p.kind !== "adult" && rewards.some((r) => !r.data.who));
  const list = people.filter(shows);
  return [...list.filter((p) => p.kind !== "adult"), ...list.filter((p) => p.kind === "adult")];
}

/** When this person's count last rose to `cost` or more and has stayed there; null if it isn't there now. */
export function enoughSince(personId, cost, evs) {
  let bal = 0, since = null;
  for (const e of evs) {
    if (e.who !== personId) continue;
    const before = bal;
    bal += e.delta;
    if (before < cost && bal >= cost) since = e.t;
    if (bal < cost) since = null;
  }
  return bal >= cost ? since : null;
}

/**
 * Whether a spend just made should stand. Two screens can tap at once: each adds its own `spent`. Spends are put in
 * order (when the brain saved them, then id), and a spend stands only if the person had enough before it, counting
 * the spends before it. Every screen works out the same answer, so exactly the later one takes its spend back.
 */
export function spendStands(spendId, evs) {
  const mine = evs.find((e) => e.id === spendId && e.kind === "spent");
  if (!mine) return true;
  let bal = 0;
  for (const e of evs) {
    if (e.who !== mine.who) continue;
    if (e === mine) return bal + e.delta >= 0;
    bal += e.delta;
  }
  return true;
}

/**
 * What the painting should know, for Meadow.whatMatters. `time`: { now, today, at(hhmm, day), addDays, dayOf }.
 * Card `stars.enough`, level `today`: for two hours from the moment someone has enough for a reward, only between
 * 7:00 AM and 9:00 PM (if it happens outside them, the two hours start at the next 7:00 AM). Several at once share
 * one card, with a row each. Level `board`: on the Today board, everyone who has enough for something, until it's given.
 */
export function mattersList({ people, rewards, evs }, time) {
  const { now, today, at, addDays, dayOf } = time;
  const goodUntil = at("24:00", addDays(today, 1)); // the midnight after tomorrow
  const sums = totals(evs);
  const pairs = [];
  for (const p of people) {
    for (const r of aimsOf(p.id, rewards)) {
      const cost = n(r.data.cost);
      if (cost <= 0) continue;
      const since = enoughSince(p.id, cost, evs);
      if (since === null) continue;
      let day = dayOf(since);
      let start = Math.max(since, at(CARD.opens, day));
      if (start >= at(CARD.closes, day)) { day = addDays(day, 1); start = at(CARD.opens, day); }
      const until = Math.min(start + CARD.forMs, at(CARD.closes, day), goodUntil);
      pairs.push({ who: p.id, name: p.name, reward: r.data.title, stars: sums.get(p.id)?.stars ?? 0, cost, start, until });
    }
  }
  const words = (list) => {
    if (list.length === 1) return { title: `${list[0].name} has enough stars for ${list[0].reward}` };
    const names = [...new Set(list.map((x) => x.name))];
    const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
    return { title: names.length === 1 ? `${who} has enough stars for a reward` : `${who} have enough stars for a reward`, rows: list.slice(0, 4).map((x) => ({ name: x.name, reward: x.reward, stars: x.cost, who: x.who })) };
  };
  const cut = (s) => (s.length > 120 ? `${s.slice(0, 117)}...` : s);
  const entries = [];
  // The card on the painting: split the day where someone's two hours start or end, so each part names the right people.
  const edges = [...new Set(pairs.flatMap((x) => [x.start, x.until]))].sort((a, b) => a - b);
  for (let i = 0; i + 1 < edges.length && entries.length < 23; i++) {
    const a = edges[i], b = edges[i + 1];
    if (b <= now) continue;
    const on = pairs.filter((x) => x.start <= a && x.until >= b);
    if (!on.length) continue;
    const data = words(on);
    entries.push({ card: "enough", level: "today", from: a, until: b, data, reason: cut(data.title) });
  }
  // The Today board: all day, until the reward is given.
  if (pairs.length) {
    const data = words(pairs);
    entries.push({ card: "enough", level: "board", from: Math.min(now, ...pairs.map((x) => x.start)), until: goodUntil, data, reason: cut(data.title) });
  }
  return { goodUntil, entries };
}

/** A short history for one person, newest first: { t, kind, stars, words }. */
export function historyOf(personId, evs, limit = 20) {
  return evs.filter((e) => e.who === personId).reverse().slice(0, limit).map((e) => ({
    t: e.t, on: e.on, kind: e.kind, stars: Math.abs(e.delta),
    words: e.kind === "earned" ? (e.month ? "Chores done that month" : "Chore done") : e.kind === "given" ? (e.why ? `Given: ${e.why}` : "Given by hand") : `Spent on ${e.why}`,
  }));
}
