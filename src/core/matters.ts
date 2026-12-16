// What matters, from an applet. An applet's code runs only while its page is open, so it hands the brain a
// dated list: what should show on the painting, and when. Each second the brain turns the entries that are
// current into signals named `<applet>.<card>`, and the chooser treats them like any other signal.

import type { DB } from "./db.ts";
import type { Applet, Registry } from "./registry.ts";
import { crossReads } from "./registry.ts";
import type { Signal } from "./signals.ts";

/** Levels, not numbers. `board`: only for the Today board; never comes up on the painting by itself. */
export const LEVELS = ["now", "today", "fyi", "board"] as const;
export type Level = (typeof LEVELS)[number];
/** The score the chooser uses for each level. */
export const SCORE: Record<Exclude<Level, "board">, number> = { now: 0.85, today: 0.6, fyi: 0.3 };
export const RANK: Record<Level, number> = { now: 3, today: 2, fyi: 1, board: 0 };

export type Entry = { card: string; level: Level; from: number; until: number; data: Record<string, unknown>; reason: string };
export type MattersList = { applet: string; goodUntil: number; entries: Entry[]; setAt: number; staleAt: number | null };

export const MAX_ENTRIES = 24;
export const MAX_DATA_BYTES = 2048;
export const MAX_AHEAD_MS = 8 * 86_400_000;
/** Applets whose cards the brain fills itself from outside data (the calendar). They are never stale. */
export const BRAIN_FED = new Set<string>(["calendar"]);

/**
 * `matters.set`: replace an applet's whole list. `asOf` (optional): the wall's time the page had seen when it
 * worked the list out; if something it reads changed after that, the applet stays stale and is asked again.
 */
export function setMatters(db: DB, applet: Applet, p: Record<string, unknown>, t: number): { goodUntil: number; entries: number; stale: boolean } {
  const goodUntil = p.goodUntil;
  if (typeof goodUntil !== "number" || !Number.isFinite(goodUntil)) throw new Error("Say how long the list is good for: goodUntil, a moment like Meadow.at(\"24:00\").");
  if (goodUntil <= t) throw new Error("goodUntil is already past. Use a moment still to come, like Meadow.at(\"24:00\").");
  if (goodUntil > t + MAX_AHEAD_MS + 60_000) throw new Error("goodUntil can be at most 8 days ahead.");
  if (!Array.isArray(p.entries)) throw new Error("A list of what matters has entries (an empty list is fine).");
  if (p.entries.length > MAX_ENTRIES) throw new Error(`At most ${MAX_ENTRIES} entries (this list has ${p.entries.length}).`);
  const entries: Entry[] = p.entries.map((raw, i) => {
    const e = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const n = `Entry ${i + 1}`;
    if (typeof e.card !== "string" || !applet.cards.includes(e.card)) throw new Error(`${n}: "card" must be one of this applet's cards (${applet.cards.join(", ") || "it has none"}), not ${JSON.stringify(e.card)}.`);
    if (!(LEVELS as readonly unknown[]).includes(e.level)) throw new Error(`${n}: "level" must be now, today, fyi or board.`);
    const from = e.from ?? t, until = e.until ?? goodUntil;
    if (typeof from !== "number" || !Number.isFinite(from) || typeof until !== "number" || !Number.isFinite(until)) throw new Error(`${n}: "from" and "until" are moments, like Meadow.at("16:00").`);
    if (until <= from) throw new Error(`${n}: it ends before it starts.`);
    if (until > goodUntil) throw new Error(`${n}: "until" can be no later than goodUntil.`);
    if (typeof e.reason !== "string" || !e.reason.trim()) throw new Error(`${n}: say why it matters ("reason"), in a few plain words.`);
    if (e.reason.length > 120) throw new Error(`${n}: keep the reason under 120 letters.`);
    const data = e.data ?? {};
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error(`${n}: "data" is what the card shows, as named values.`);
    if (Buffer.byteLength(JSON.stringify(data)) > MAX_DATA_BYTES) throw new Error(`${n}: its data is over 2 KB. Hand in only what the card shows.`);
    return { card: e.card, level: e.level as Level, from, until, data: data as Record<string, unknown>, reason: e.reason.trim() };
  });
  const old = db.prepare("SELECT stale_at FROM matters WHERE applet = ?").get(applet.id) as { stale_at: number | null } | undefined;
  const asOf = typeof p.asOf === "number" && Number.isFinite(p.asOf) ? p.asOf : null;
  const staleAt = old?.stale_at != null && asOf !== null && old.stale_at > asOf ? old.stale_at : null;
  db.prepare("INSERT INTO matters (applet, good_until, entries, set_at, stale_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(applet) DO UPDATE SET good_until = excluded.good_until, entries = excluded.entries, set_at = excluded.set_at, stale_at = excluded.stale_at")
    .run(applet.id, goodUntil, JSON.stringify(entries), t, staleAt);
  return { goodUntil, entries: entries.length, stale: staleAt !== null };
}

/** Every installed applet's list. */
export function allMatters(db: DB, reg: Registry): MattersList[] {
  const rows = db.prepare("SELECT applet, good_until, entries, set_at, stale_at FROM matters ORDER BY applet").all() as { applet: string; good_until: number; entries: string; set_at: number; stale_at: number | null }[];
  return rows.filter((r) => reg.applets.has(r.applet)).map((r) => {
    const cards = reg.applets.get(r.applet)!.cards;
    return { applet: r.applet, goodUntil: r.good_until, entries: (JSON.parse(r.entries) as Entry[]).filter((e) => cards.includes(e.card)), setAt: r.set_at, staleAt: r.stale_at };
  });
}

/**
 * Something this applet shows may have changed: ask it again. (An applet with no list is stale already.)
 * The moment kept is that of the latest change, so a list worked out between two changes doesn't hide the second.
 */
export function markStale(db: DB, applet: string, t: number): void {
  db.prepare("UPDATE matters SET stale_at = ? WHERE applet = ? AND (stale_at IS NULL OR stale_at < ?)").run(t, applet, t);
}

/** The household's people changed: every applet that reads people is asked again. */
export function markPeopleChanged(db: DB, reg: Registry, t: number): void {
  for (const a of reg.applets.values()) if (a.cards.length && a.reads.includes("people")) markStale(db, a.id, t);
}

/** Records of `applet.kind` changed: every applet that reads them is asked again. */
export function markReaders(db: DB, reg: Registry, applet: string, kind: string, t: number): void {
  for (const a of reg.applets.values()) if (a.cards.length && crossReads(a).includes(`${applet}.${kind}`)) markStale(db, a.id, t);
}

/**
 * The applets whose list needs working out again: past its goodUntil, no list at all, or marked because the
 * people or the records it reads changed. The wall loads each one's page unseen, lets it answer, and removes it.
 */
export function staleApplets(db: DB, reg: Registry, t: number): string[] {
  const rows = new Map((db.prepare("SELECT applet, good_until, stale_at FROM matters").all() as { applet: string; good_until: number; stale_at: number | null }[]).map((r) => [r.applet, r]));
  const out: string[] = [];
  for (const a of reg.applets.values()) {
    if (!a.cards.length || BRAIN_FED.has(a.id)) continue;
    const r = rows.get(a.id);
    if (!r || r.good_until <= t || r.stale_at !== null) out.push(a.id);
  }
  return out;
}

/** The entries that are current, as signals named `<applet>.<card>`. If two are current for one card, the higher level wins, then the later `from`. */
export function mattersSignals(lists: MattersList[], t: number): Record<string, Signal> {
  const best = new Map<string, Entry>();
  for (const list of lists) {
    for (const e of list.entries) {
      if (e.level === "board" || e.from > t || e.until <= t) continue;
      const id = `${list.applet}.${e.card}`, cur = best.get(id);
      if (!cur || RANK[e.level] > RANK[cur.level] || (RANK[e.level] === RANK[cur.level] && e.from > cur.from)) best.set(id, e);
    }
  }
  const out: Record<string, Signal> = {};
  for (const [id, e] of best) out[id] = { data: e.data, relevance: SCORE[e.level as Exclude<Level, "board">], reason: e.reason, level: e.level as Exclude<Level, "board">, since: e.from };
  return out;
}
