// Household notes: written with a finger (kept as strokes) or picked from ready-made ones.
// Posting, finishing and putting back (Undo) are each guarded so a late or repeated tap can't change
// the wrong note.

import { randomUUID } from "node:crypto";
import { tx, type DB } from "./db.ts";
import { now } from "./clock.ts";

export type Stroke = { w: number; pts: [number, number][] };
export type Note = {
  id: string; text: string | null; strokes: Stroke[] | null; by: string;
  postedAt: number; status: "open" | "done"; doneAt: number | null; revision: number;
};

const MAX_OPEN = 6;

export function postNote(db: DB, p: { text?: unknown; strokes?: unknown; by?: unknown; requestId?: unknown }): Note {
  const text = typeof p.text === "string" ? p.text.trim() : "";
  const strokes = p.strokes == null ? null : cleanStrokes(p.strokes);
  if (!text && !strokes) throw new Error("Write or draw something first.");
  if (text.length > 240) throw new Error("Keep a note under 240 letters.");
  const by = typeof p.by === "string" && p.by.trim() ? p.by.trim().slice(0, 24) : "Someone";
  // A repeated Post (a double tap, a retry after a lost reply) returns the note it already made.
  const id = typeof p.requestId === "string" && /^[\w-]{8,64}$/.test(p.requestId) ? p.requestId : randomUUID();
  return tx(db, () => {
    const existing = getNote(db, id);
    if (existing) return existing;
    const open = (db.prepare("SELECT COUNT(*) AS n FROM notes WHERE status = 'open'").get() as { n: number }).n;
    if (open >= MAX_OPEN) throw new Error("The wall already has six notes. Finish one first.");
    db.prepare("INSERT INTO notes (id, text, strokes, by, posted_at, status, revision) VALUES (?, ?, ?, ?, ?, 'open', 0)")
      .run(id, text || null, strokes ? JSON.stringify(strokes) : null, by, now());
    return getNote(db, id)!;
  });
}

export function finishNote(db: DB, p: { id?: unknown; revision?: unknown }): Note {
  if (typeof p.id !== "string") throw new Error("Which note?");
  return tx(db, () => {
    const note = getNote(db, p.id as string);
    if (!note) throw new Error("That note is gone.");
    if (note.status === "done") return note; // someone else got there first: nothing to do
    if (p.revision !== note.revision) throw new Error("That note changed. Look again.");
    db.prepare("UPDATE notes SET status = 'done', done_at = ?, revision = revision + 1 WHERE id = ?").run(now(), note.id);
    return getNote(db, note.id)!;
  });
}

/** How long Undo can put a cleared note back. */
export const REOPEN_MS = 5 * 60_000;

/**
 * Undo "Mark done": put the note back. Only the clearing the person just saw (same revision), and only
 * for a few minutes. A repeated Undo changes nothing; an Undo from before someone else changed the note
 * is refused.
 */
export function reopenNote(db: DB, p: { id?: unknown; revision?: unknown }): Note {
  if (typeof p.id !== "string") throw new Error("Which note?");
  return tx(db, () => {
    const note = getNote(db, p.id as string);
    if (!note) throw new Error("That note is gone.");
    if (note.status === "open") return note; // already back: nothing to do
    if (p.revision !== note.revision) throw new Error("That note changed. Look again.");
    if (now() - (note.doneAt ?? 0) > REOPEN_MS) throw new Error("It's too late to undo that.");
    const open = (db.prepare("SELECT COUNT(*) AS n FROM notes WHERE status = 'open'").get() as { n: number }).n;
    if (open >= MAX_OPEN) throw new Error("The wall already has six notes. Finish one first.");
    db.prepare("UPDATE notes SET status = 'open', done_at = NULL, revision = revision + 1 WHERE id = ?").run(note.id);
    return getNote(db, note.id)!;
  });
}

export function openNotes(db: DB): Note[] {
  return (db.prepare("SELECT * FROM notes WHERE status = 'open' ORDER BY posted_at DESC").all() as Row[]).map(toNote);
}

export function getNote(db: DB, id: string): Note | null {
  const row = db.prepare("SELECT * FROM notes WHERE id = ?").get(id) as Row | undefined;
  return row ? toNote(row) : null;
}

type Row = { id: string; text: string | null; strokes: string | null; by: string; posted_at: number; status: string; done_at: number | null; revision: number };

function toNote(r: Row): Note {
  return {
    id: r.id, text: r.text, strokes: r.strokes ? JSON.parse(r.strokes) : null, by: r.by,
    postedAt: r.posted_at, status: r.status as Note["status"], doneAt: r.done_at, revision: r.revision,
  };
}

/** Strokes are lists of points in a 3:2 box, 0..1 on each side. Keep them small and well formed. */
function cleanStrokes(x: unknown): Stroke[] | null {
  if (!Array.isArray(x)) throw new Error("A drawing is a list of strokes.");
  if (x.length > 300) throw new Error("That drawing has too many strokes.");
  let points = 0;
  const out: Stroke[] = [];
  for (const s of x) {
    const pts = (s as Stroke)?.pts;
    if (!Array.isArray(pts) || pts.length < 1) continue;
    points += pts.length;
    if (points > 20_000) throw new Error("That drawing is too detailed.");
    const w = Number((s as Stroke).w);
    out.push({
      w: Number.isFinite(w) ? Math.min(0.05, Math.max(0.002, w)) : 0.01,
      pts: pts.map((p) => {
        if (!Array.isArray(p) || p.length !== 2) throw new Error("A point is two numbers.");
        const [a, b] = p.map(Number);
        if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error("A point is two numbers.");
        return [round(clamp(a)), round(clamp(b))] as [number, number];
      }),
    });
  }
  return out.length ? out : null;
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const round = (v: number) => Math.round(v * 1000) / 1000;
