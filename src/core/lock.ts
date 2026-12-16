// The grown-ups' PIN. Off until an adult sets one. Then the grown-up things (settings, the pairing code, the
// record kinds an applet marks `grownUps`) need it on the wall and on a shared phone, and can't be done from a
// child's phone. An adult's phone is never asked: the phone is the key.
//
// The brain refuses a locked request itself; a hidden button is not the lock. It keeps a scrambled form of the
// digits (scrypt), never the digits, and tells pages only whether a PIN exists.

import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { deleteKV, getKV, setKV, type DB } from "./db.ts";
import { Refusal } from "./refusal.ts";
import type { Person } from "./people.ts";

/** Who is asking: the wall's own screen, or a paired phone (and whose it is: a person's id, null for shared, undefined if it hasn't said). */
export type Asker = { device: string; phone: boolean; person?: string | null };
export const WALL: Asker = { device: "wall", phone: false, person: null };

export const OPEN_MS = 5 * 60_000; // after the PIN, open for five minutes of use
export const MAX_TRIES = 5;
export const WAIT_MS = 60_000; // five wrong tries: the pad waits a minute; five more: two minutes, then four…
export const MAX_WAIT_MS = 60 * 60_000; // …up to an hour
const FORGET_MS = 60 * 60_000; // an hour without a wrong try: the waits start at a minute again

type Saved = { salt: string; hash: string };
/** "yes"; "pin": after the number pad; "no": not from this phone at all. */
export type May = "yes" | "pin" | "no";
export type LockState = { pin: boolean; may: May; open: boolean; openUntil: number; waitUntil: number };

const scramble = (pin: string, salt: string) => scryptSync(pin, Buffer.from(salt, "base64"), 32);

export class Lock {
  db: DB;
  private open = new Map<string, number>(); // device -> open until
  private tries = 0;
  private waitUntil = 0;
  private rounds = 0; // how many times in a row five wrong tries were made: each doubles the wait
  private lastWrong = 0;

  constructor(db: DB) {
    this.db = db;
  }

  hasPin(): boolean {
    return getKV<Saved | null>(this.db, "lock.pin", null) !== null;
  }

  /** Is this a phone that said it is an adult's? */
  isAdult(a: Asker, people: Person[]): boolean { return this.adult(a, people); }
  /** Is this a phone that said it is a child's? */
  isChild(a: Asker, people: Person[]): boolean { return this.child(a, people); }

  private adult(a: Asker, people: Person[]): boolean {
    return a.phone && people.some((p) => p.id === a.person && p.kind === "adult");
  }
  private child(a: Asker, people: Person[]): boolean {
    return a.phone && people.some((p) => p.id === a.person && p.kind === "child");
  }

  /** May this asker do a grown-up thing right now? */
  may(a: Asker, people: Person[], t: number): May {
    if (!this.hasPin() || this.adult(a, people)) return "yes";
    if (this.child(a, people)) return "no";
    return (this.open.get(a.device) ?? 0) > t ? "yes" : "pin";
  }

  /** Refuse a grown-up thing this asker may not do. Using the opening keeps it open: five minutes from the last use. */
  need(a: Asker, people: Person[], t: number): void {
    const may = this.may(a, people, t);
    if (may === "no") throw new Refusal(403, "Ask a grown-up.", "grownup");
    if (may === "pin") throw new Refusal(403, "That needs the grown-ups' PIN.", "pin");
    if (this.open.has(a.device)) this.open.set(a.device, t + OPEN_MS);
  }

  /**
   * The number pad's answer. Right: this screen is open for five minutes of use. Five wrong tries: wait a minute;
   * the next five, two minutes, then four, up to an hour (so guessing all 10,000 takes months, not a day).
   */
  unlock(a: Asker, pin: unknown, t: number): { open: true; openUntil: number } {
    const saved = getKV<Saved | null>(this.db, "lock.pin", null);
    if (!saved) return { open: true, openUntil: 0 };
    this.verify(saved, pin, t);
    this.open.set(a.device, t + OPEN_MS);
    return { open: true, openUntil: t + OPEN_MS };
  }

  /** Authorize one change without opening Settings or extending an existing session. */
  confirmOnce(a: Asker, people: Person[], pin: unknown, t: number): void {
    if (this.child(a, people)) throw new Refusal(403, "Ask a grown-up.", "grownup");
    const saved = getKV<Saved | null>(this.db, "lock.pin", null);
    if (!saved) return;
    if (pin === undefined) throw new Refusal(403, "Enter the grown-ups’ PIN on this screen.", "pin");
    this.verify(saved, pin, t);
  }

  /** Both the pad and local PIN management use the same attempts and waiting period. */
  private verify(saved: Saved, pin: unknown, t: number): void {
    const wait = () => {
      const min = Math.ceil((this.waitUntil - t) / 60_000);
      return new Refusal(429, `Too many wrong tries. Wait ${min <= 1 ? "a minute" : `${min} minutes`} and try again.`, "wait");
    };
    if (t < this.waitUntil) throw wait();
    const ok = typeof pin === "string" && /^\d{4}$/.test(pin) && timingSafeEqual(scramble(pin, saved.salt), Buffer.from(saved.hash, "base64"));
    if (!ok) {
      if (t - this.lastWrong > FORGET_MS) this.rounds = 0;
      this.lastWrong = t;
      if (++this.tries >= MAX_TRIES) {
        this.tries = 0;
        this.waitUntil = t + Math.min(MAX_WAIT_MS, WAIT_MS * 2 ** this.rounds);
        this.rounds++;
        throw wait();
      }
      throw new Refusal(403, "That's not the PIN.", "wrong");
    }
    this.tries = 0;
    this.rounds = 0;
  }

  /** Close this screen's opening now (leaving Settings, say). */
  close(a: Asker): { open: false } {
    this.open.delete(a.device);
    return { open: false };
  }

  /**
   * Set the PIN: four digits. While none exists, from the wall or any phone but a child's. Once one exists,
   * only an adult's phone may replace it without the old PIN. Hub's local change requires both.
   */
  setPin(a: Asker, people: Person[], pin: unknown): { pin: true } {
    if (this.child(a, people)) throw new Refusal(403, "Ask a grown-up.", "grownup");
    if (this.hasPin() && !this.adult(a, people)) throw new Refusal(403, "Only a grown-up's phone can change the PIN.", "grownup");
    if (typeof pin !== "string" || !/^\d{4}$/.test(pin)) throw new Error("A PIN is four digits.");
    return this.savePin(pin);
  }

  /** Never trust a previous unlock or turn a stale change into a first PIN. */
  managePin(a: Asker, p: Record<string, unknown>, t: number): { pin: boolean } {
    if (a.phone || a.device !== WALL.device) throw new Refusal(403, "Use Settings on the home computer.");
    const saved = getKV<Saved | null>(this.db, "lock.pin", null);
    if (!saved) throw new Refusal(409, "No PIN is set. Check Settings and try again.");
    if (p.action !== "change" && p.action !== "remove") throw new Refusal(400, "Choose Change or Remove.");
    if (p.action === "change" && (typeof p.pin !== "string" || !/^\d{4}$/.test(p.pin))) {
      throw new Refusal(400, "A PIN is four digits.");
    }
    this.verify(saved, p.current, t);
    if (p.action === "change") return this.savePin(p.pin as string);
    this.forget();
    return { pin: false };
  }

  private savePin(pin: string): { pin: true } {
    const salt = randomBytes(16).toString("base64");
    setKV(this.db, "lock.pin", { salt, hash: scramble(pin, salt).toString("base64") } satisfies Saved);
    this.open.clear();
    this.tries = 0;
    this.waitUntil = 0;
    this.rounds = 0;
    return { pin: true };
  }

  /** Remove the PIN: from an adult's phone, without the old one. */
  clearPin(a: Asker, people: Person[]): { pin: false } {
    if (this.hasPin() && !this.adult(a, people)) throw new Refusal(403, this.child(a, people) ? "Ask a grown-up." : "Only a grown-up's phone can remove the PIN.", "grownup");
    this.forget();
    return { pin: false };
  }

  /** `--forget-pin`: for a household with no adult's phone paired. */
  forget(): void {
    deleteKV(this.db, "lock.pin");
    this.open.clear();
    this.tries = 0;
    this.waitUntil = 0;
    this.rounds = 0;
  }

  /** What a page may know: whether a PIN exists and where this screen stands. Never the digits. */
  state(a: Asker, people: Person[], t: number): LockState {
    const until = this.open.get(a.device) ?? 0;
    return { pin: this.hasPin(), may: this.may(a, people, t), open: until > t, openUntil: until > t ? until : 0, waitUntil: this.waitUntil > t ? this.waitUntil : 0 };
  }
}
