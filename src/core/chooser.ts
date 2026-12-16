// The chooser: every 30 seconds, which slide fits this moment? Plain rules that explain
// themselves. An AI could later re-rank the top few; its answer would have to be one of them.

import { FAMILY, type Card, type Registry, type Slide } from "./registry.ts";
import type { Signal } from "./signals.ts";

/** `more`: on the family slide, how many more family cards matter now than the three that fit. */
export type Pick = { slide: string; scene: string; cards: { card: string; data: string }[]; score: number; reason: string; more?: number };
export type ChooserInput = {
  registry: Registry;
  signals: Record<string, Signal>;
  quiet: boolean;
  recent: string[]; // slide ids, most recent first
  notNow: Record<string, number>; // slide id, or `card:<id>` for a rested family card -> hidden until (ms)
  shown?: Record<string, number>; // family card id -> the `since` of what it last showed on the painting
  t: number;
};

export const SHOW_AT = 0.25; // a slide's main card must matter at least this much to show at all
export const FAMILY_MAX = 3; // the family slide carries up to three cards together
const REPEAT = 0.6; // each recent showing of a slide counts against it
const REST = 0.85; // the painting alone tires less quickly

export function choose(inp: ChooserInput): Pick {
  const alone = [...inp.registry.slides.values()].find((s) => s.cards.length === 0 && !s.family);
  if (!alone) throw new Error("Meadow needs a slide with no cards: the painting alone.");
  if (inp.quiet) {
    // Only cards whose signal is marked quiet (the setup card) show in quiet hours. Nothing from applets.
    for (const s of [...inp.registry.slides.values()].sort((a, b) => a.id.localeCompare(b.id))) {
      if (s === alone || s.family) continue;
      const f = fill(s, inp);
      if (f && f.present.every((p) => p.sig.quiet)) return { slide: s.id, scene: s.scene, cards: f.cards, score: 1, reason: `Shown in quiet hours because ${f.top.sig.reason}` };
    }
    return { slide: alone.id, scene: alone.scene, cards: [], score: 1, reason: "Quiet hours" };
  }
  let best: Pick = { slide: alone.id, scene: alone.scene, cards: [], score: penalize(alone, alone.baseScore ?? 0.35, inp), reason: "" };
  for (const s of [...inp.registry.slides.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    if (s === alone || s.family || (inp.notNow[s.id] ?? 0) > inp.t) continue;
    const f = fill(s, inp);
    if (!f || f.top.sig.relevance < SHOW_AT) continue;
    const score = penalize(s, f.top.sig.relevance + 0.05 * (f.present.length - 1), inp);
    if (score > best.score) {
      best = { slide: s.id, scene: s.scene, cards: f.cards, score, reason: `Picked because ${f.top.sig.reason}` };
    }
  }
  // The family slide takes turns with the others. Its score is its top card's.
  const fam = familyPick(inp, false);
  if (fam) {
    // A `now` or `today` card that has just come up, and hasn't been on the painting yet, gets this turn: "Sam has
    // enough stars for Movie night" doesn't wait five turns behind the sunset because the family slide was up a lot.
    const fresh = inp.shown !== undefined && familyCards(inp).slice(0, FAMILY_MAX).some((x) => rank(x.sig) >= 2 && inp.shown![x.card.id] !== (x.sig.since ?? 0));
    const score = fresh ? Math.max(fam.score, best.score) : penalize(inp.registry.slides.get(FAMILY)!, fam.score, inp);
    if (score > best.score || (fresh && best.slide !== FAMILY)) best = { ...fam, score };
  }
  return best;
}

const rank = (s: Signal) => (s.level ? { now: 3, today: 2, fyi: 1 }[s.level] : s.relevance >= 0.85 ? 3 : s.relevance >= 0.6 ? 2 : 1);

/**
 * The family's cards that matter now, the most important first: `now` before `today` before `fyi`; within a
 * level, the one that started most recently. These are the applets' own cards (and the calendar's).
 * `rested`: leave out cards someone answered "Not now" to.
 */
export function familyCards(inp: ChooserInput, rested = true): { card: Card; sig: Signal }[] {
  const out: { card: Card; sig: Signal }[] = [];
  for (const card of inp.registry.cards.values()) {
    if (!card.applet) continue;
    const sig = inp.signals[card.data];
    if (!sig || sig.relevance < SHOW_AT) continue;
    if (rested && (inp.notNow[`card:${card.id}`] ?? 0) > inp.t) continue;
    out.push({ card, sig });
  }
  return out.sort((a, b) => rank(b.sig) - rank(a.sig) || (b.sig.since ?? 0) - (a.sig.since ?? 0) || a.card.id.localeCompare(b.card.id));
}

/** The family slide as it would show now: the top three cards. Null when no family card matters. */
function familyPick(inp: ChooserInput, asked: boolean): Pick | null {
  const slide = inp.registry.slides.get(FAMILY);
  if (!slide) return null;
  const all = familyCards(inp, !asked);
  if (!all.length) return null;
  const top = all.slice(0, FAMILY_MAX);
  return {
    slide: FAMILY, scene: slide.scene, cards: top.map((x) => ({ card: x.card.id, data: x.card.data })), score: top[0].sig.relevance,
    reason: `${asked ? "Shown because you asked · " : "Picked because "}${top[0].sig.reason}`, more: all.length - top.length,
  };
}

/**
 * The pick for one slide a person asked for (by tapping a pinned note, say). Turn-taking, Not now and
 * quiet hours don't apply: someone asked. Null if the slide's cards have nothing to show.
 */
export function pickFor(inp: ChooserInput, id: string): Pick | null {
  const s = inp.registry.slides.get(id);
  if (!s) return null;
  if (s.family) return familyPick(inp, true);
  if (!s.cards.length) return { slide: s.id, scene: s.scene, cards: [], score: 1, reason: "" };
  const f = fill(s, inp);
  if (!f) return null;
  return { slide: s.id, scene: s.scene, cards: f.cards, score: f.top.sig.relevance, reason: `Shown because you asked · ${f.top.sig.reason}` };
}

/** A slide's cards that have data now, and the one that matters most. Null if a required card has none. */
function fill(s: Slide, inp: ChooserInput) {
  const present = s.cards
    .map((c) => ({ c, card: inp.registry.cards.get(c.card)!, sig: inp.signals[inp.registry.cards.get(c.card)!.data] }))
    .filter((x): x is typeof x & { sig: Signal } => Boolean(x.sig));
  if (!present.length || s.cards.some((c) => c.required && !present.some((p) => p.c === c))) return null;
  const top = present.reduce((a, b) => (b.sig.relevance > a.sig.relevance ? b : a), present[0]);
  return { present, top, cards: present.map((p) => ({ card: p.card.id, data: p.card.data })) };
}

function penalize(s: Slide, score: number, inp: ChooserInput): number {
  const times = inp.recent.slice(0, 4).filter((id) => id === s.id).length;
  return score * (s.cards.length || s.family ? REPEAT : REST) ** times;
}

/** Is the slide on screen still showable with the latest signals? (A finished note, say, ends its slide.) */
export function stillValid(p: Pick, inp: ChooserInput): boolean {
  const s = inp.registry.slides.get(p.slide);
  if (!s) return false;
  // The family slide: every card it carries must still have something to show.
  if (s.family) return !inp.quiet && p.cards.length > 0 && p.cards.every((c) => inp.signals[c.data]);
  if (s.cards.length === 0) return true;
  if (inp.quiet && !s.cards.every((c) => inp.signals[inp.registry.cards.get(c.card)!.data]?.quiet)) return false;
  return s.cards.every((c) => !c.required || inp.signals[inp.registry.cards.get(c.card)!.data]);
}
