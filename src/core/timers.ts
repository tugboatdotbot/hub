// Kitchen timers. Each is saved as a clock deadline, so it still comes due after a restart.
// Starting is keyed by a request id: a double tap or a retry returns the same timer.

import { randomUUID } from "node:crypto";
import { tx, type DB } from "./db.ts";
import { now } from "./clock.ts";

export type Timer = {
  id: string; requestId: string; label: string; durationMs: number; startedAt: number; dueAt: number;
  status: "running" | "canceled" | "acknowledged"; source: string; sessionId: string | null; stepId: string | null;
  endedAt: number | null;
};

export function startTimer(db: DB, p: Record<string, unknown>, source: string): Timer {
  const requestId = p.requestId;
  if (typeof requestId !== "string" || !/^[\w:/.-]{4,120}$/.test(requestId)) throw new Error("A timer needs a request id.");
  const label = typeof p.label === "string" ? p.label.trim().slice(0, 30) : "";
  if (!label) throw new Error("Name the timer.");
  const seconds = Number(p.seconds);
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > 86_400) throw new Error("Timers run from 1 second to 24 hours.");
  return tx(db, () => {
    const existing = db.prepare("SELECT * FROM timers WHERE request_id = ?").get(requestId) as Row | undefined;
    if (existing) return toTimer(existing);
    const running = (db.prepare("SELECT COUNT(*) AS n FROM timers WHERE status = 'running'").get() as { n: number }).n;
    if (running >= 8) throw new Error("Eight timers are already running.");
    const t = now();
    const id = randomUUID();
    db.prepare(`INSERT INTO timers (id, request_id, label, duration_ms, started_at, due_at, status, source, session_id, step_id)
                VALUES (?, ?, ?, ?, ?, ?, 'running', ?, ?, ?)`)
      .run(id, requestId, label, Math.round(seconds * 1000), t, t + Math.round(seconds * 1000), source,
        typeof p.sessionId === "string" ? p.sessionId : null, typeof p.stepId === "string" ? p.stepId : null);
    return getTimer(db, id)!;
  });
}

/** Cancel a timer that hasn't come due. A timer that is already due must be acknowledged instead. */
export function cancelTimer(db: DB, id: unknown): Timer {
  return change(db, id, (t) => t.dueAt > now() ? "canceled" : null, "That timer is already due. Tap Got it instead.");
}

/** Acknowledge a due timer: the alert goes away for everyone. */
export function acknowledgeTimer(db: DB, id: unknown): Timer {
  return change(db, id, (t) => t.dueAt <= now() ? "acknowledged" : null, "That timer isn't due yet.");
}

function change(db: DB, id: unknown, next: (t: Timer) => Timer["status"] | null, refusal: string): Timer {
  if (typeof id !== "string") throw new Error("Which timer?");
  return tx(db, () => {
    const t = getTimer(db, id);
    if (!t) throw new Error("That timer is gone.");
    if (t.status !== "running") return t; // already ended: a repeated tap changes nothing
    const status = next(t);
    if (!status) throw new Error(refusal);
    db.prepare("UPDATE timers SET status = ?, ended_at = ? WHERE id = ?").run(status, now(), id);
    return getTimer(db, id)!;
  });
}

export function runningTimers(db: DB): Timer[] {
  return (db.prepare("SELECT * FROM timers WHERE status = 'running' ORDER BY due_at").all() as Row[]).map(toTimer);
}

export function getTimer(db: DB, id: string): Timer | null {
  const r = db.prepare("SELECT * FROM timers WHERE id = ?").get(id) as Row | undefined;
  return r ? toTimer(r) : null;
}

type Row = {
  id: string; request_id: string; label: string; duration_ms: number; started_at: number; due_at: number; status: string;
  source: string; session_id: string | null; step_id: string | null; ended_at: number | null;
};

function toTimer(r: Row): Timer {
  return {
    id: r.id, requestId: r.request_id, label: r.label, durationMs: r.duration_ms, startedAt: r.started_at, dueAt: r.due_at,
    status: r.status as Timer["status"], source: r.source, sessionId: r.session_id, stepId: r.step_id, endedAt: r.ended_at,
  };
}

export function newRequestId(): string {
  return randomUUID();
}
