// The household data store: one table for every applet's records. An applet names its kinds of record in its
// applet.json; the brain checks each record against that description, saves it, and counts every change, so
// every screen and phone can tell when to look again. An applet reaches only its own records.
//
// A field may be copied by the brain instead of sent: `"stars": "copy:chore.stars"` in a `done` means "the `stars`
// of the chore this record's `chore` field names, as it is when the record is written". Whatever a page sends for
// such a field is ignored, so a hand-made request can't say a tick is worth 1,000 stars. The copy is made once,
// when the record is added, and the field it goes through (`chore`) can't be changed afterwards.
//
// A `recentday` field holds the day the record is made for: today or yesterday by the brain's clock, set when the
// record is added and never changed. So nobody can hand in a tick for last March, or for next year.
//
// An applet may have the brain fold old records into sums (`fold` in applet.json, foldRecords below): Chores'
// ticks of a month that is over become one `earned` record per person. Only the brain writes those.

import { tx, type DB } from "./db.ts";
import { Refusal } from "./refusal.ts";
import { check as checkRepeat } from "../shared/repeat.js";
import { addDays, dayOf, isDay, isTime } from "../shared/days.js";

export const FIELD_KINDS = ["text", "number", "yesno", "date", "recentday", "time", "moment", "person", "repeat", "texts"] as const;
/** `ref`: the kind a ref points at; for a copy, the ref field it copies through, and `field`: what it copies. */
export type FieldKind = { kind: (typeof FIELD_KINDS)[number] | "ref" | "copy"; ref?: string; field?: string; optional: boolean };
/** An applet's kinds of record, each a set of named fields. */
export type RecordKinds = Record<string, Record<string, FieldKind>>;
/**
 * `fold` in an applet.json: records of kind `from` whose `day` is in a month that ended more than `afterDays` ago
 * become one `into` record per person (`who`) and month, holding the sum of their `sum` field, and are erased.
 * `once`: only the first record with the same `once` field and day counts (one tick per chore and day).
 */
export type Fold = { from: string; into: string; who: string; day: string; sum: string; once?: string; afterDays: number };
/** A record as pages get it. `at`: when it was added; `changed`: when it last changed. */
export type Rec = { id: string; rev: number; at: number; changed: number; data: Record<string, unknown> };

export const MAX_KINDS = 12;
export const MAX_BYTES = 4096;
export const MAX_LIVE = 2000;
export const KEEP_REMOVED_MS = 30 * 86_400_000;
const ID = /^[\w-]{1,64}$/;
const NAME = /^[a-z][A-Za-z0-9]{0,31}$/;
/** Names every object already has. Never a kind or a field, so a request can't reach them by name. */
const TAKEN = new Set(["constructor", "prototype", "__proto__"]);
/** A lookup table with nothing in it but what is put there: `table["constructor"]` is undefined. */
const table = <T>(): Record<string, T> => Object.create(null) as Record<string, T>;
const has = (o: object, name: string): boolean => Object.hasOwn(o, name);

/** Read the `records` part of an applet.json. Throws in plain words for anything off. */
export function parseRecords(applet: string, raw: unknown): RecordKinds {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`applet ${applet}: "records" names each kind of record and its fields, like { "item": { "title": "text" } }`);
  const kinds = Object.entries(raw as Record<string, unknown>);
  if (kinds.length > MAX_KINDS) throw new Error(`applet ${applet}: at most ${MAX_KINDS} kinds of record (it has ${kinds.length})`);
  const out: RecordKinds = table();
  for (const [kind, fields] of kinds) {
    if (!NAME.test(kind) || TAKEN.has(kind)) throw new Error(`applet ${applet}: a kind of record needs a short name in letters, starting small, like "item" (not "${kind}")`);
    if (!fields || typeof fields !== "object" || Array.isArray(fields) || !Object.keys(fields).length) throw new Error(`applet ${applet}: record kind "${kind}" needs at least one field, like { "title": "text" }`);
    out[kind] = table();
    for (const [field, spec] of Object.entries(fields as Record<string, unknown>)) {
      if (!NAME.test(field) || TAKEN.has(field)) throw new Error(`applet ${applet}: ${kind}.${field}: a field needs a short name in letters, starting small`);
      const optional = typeof spec === "string" && spec.endsWith("?");
      const k = typeof spec === "string" ? (optional ? spec.slice(0, -1) : spec) : "";
      if (k.startsWith("ref:")) out[kind][field] = { kind: "ref", ref: k.slice(4), optional };
      else if (k.startsWith("copy:")) {
        const [through, what] = k.slice(5).split(".");
        if (!through || !what) throw new Error(`applet ${applet}: ${kind}.${field}: a copied field says through which ref field and what it copies, like "copy:chore.stars"`);
        out[kind][field] = { kind: "copy", ref: through, field: what, optional: true }; // left out when there's nothing to copy
      } else if ((FIELD_KINDS as readonly string[]).includes(k)) out[kind][field] = { kind: k as FieldKind["kind"], optional };
      else throw new Error(`applet ${applet}: ${kind}.${field}: unknown field kind ${JSON.stringify(spec)}. Use one of ${FIELD_KINDS.join(", ")} or ref:<kind>, with a ? after it if the field may be left out, or copy:<ref field>.<field>`);
    }
  }
  for (const [kind, fields] of Object.entries(out)) {
    for (const [field, f] of Object.entries(fields)) {
      if (f.kind === "ref" && !out[f.ref!]) throw new Error(`applet ${applet}: ${kind}.${field} points at "${f.ref}", which isn't one of its kinds of record`);
      if (f.kind === "copy") {
        const through = fields[f.ref!];
        if (through?.kind !== "ref") throw new Error(`applet ${applet}: ${kind}.${field} copies through "${f.ref}", which isn't a ref field of a ${kind}`);
        const from = out[through.ref!]?.[f.field!];
        if (!from || from.kind === "copy") throw new Error(`applet ${applet}: ${kind}.${field} copies "${f.field}", which isn't a field of a ${through.ref}`);
      }
    }
  }
  return out;
}

/** Read the `fold` part of an applet.json against its kinds of record. Throws in plain words for anything off. */
export function parseFold(applet: string, raw: unknown, kinds: RecordKinds): Fold | undefined {
  if (raw === undefined) return undefined;
  const like = `like { "from": "done", "into": "earned", "who": "by", "day": "on", "sum": "stars", "once": "chore", "afterDays": 7 }`;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`applet ${applet}: "fold" says which records are folded into which, ${like}`);
  const f = raw as Record<string, unknown>;
  const keys = ["from", "into", "who", "day", "sum", "once", "afterDays"];
  for (const k of Object.keys(f)) if (!keys.includes(k)) throw new Error(`applet ${applet}: fold has an unknown key "${k}". The keys are: ${keys.join(", ")}`);
  for (const k of ["from", "into", "who", "day", "sum"]) if (typeof f[k] !== "string") throw new Error(`applet ${applet}: fold needs "${k}", ${like}`);
  const { from, into, who, day, sum, once, afterDays } = f as unknown as Fold;
  if (!kinds[from] || !kinds[into] || from === into) throw new Error(`applet ${applet}: fold goes from one of its kinds of record into another (not from "${from}" into "${into}")`);
  const kindOf = (kind: string, field: string) => kinds[kind][field]?.kind;
  if (kindOf(from, who) !== "person") throw new Error(`applet ${applet}: fold.who names "${who}", which isn't a person field of a ${from}`);
  if (kindOf(from, day) !== "date" && kindOf(from, day) !== "recentday") throw new Error(`applet ${applet}: fold.day names "${day}", which isn't a date or recentday field of a ${from}`);
  const summed = kindOf(from, sum) === "copy" ? kinds[kinds[from][kinds[from][sum].ref!].ref!][kinds[from][sum].field!].kind : kindOf(from, sum);
  if (summed !== "number") throw new Error(`applet ${applet}: fold.sum names "${sum}", which isn't a number field of a ${from}`);
  if (once !== undefined && (typeof once !== "string" || !kinds[from][once])) throw new Error(`applet ${applet}: fold.once names "${String(once)}", which isn't a field of a ${from}`);
  if (!Number.isInteger(afterDays) || afterDays < 0 || afterDays > 366) throw new Error(`applet ${applet}: fold.afterDays is a whole number of days, like 7`);
  const want: Record<string, string> = { who: "person", month: "text", at: "moment", [sum]: "number" };
  const got = kinds[into];
  if (Object.keys(got).length !== 4 || Object.entries(want).some(([name, k]) => got[name]?.kind !== k || got[name].optional)) {
    throw new Error(`applet ${applet}: fold.into names "${into}", which must be exactly { "who": "person", "${sum}": "number", "month": "text", "at": "moment" }`);
  }
  return { from, into, who, day, sum, ...(once === undefined ? {} : { once }), afterDays };
}

/** What's wrong with one field's value, or null. */
function wrong(f: FieldKind, v: unknown, today: string): string | null {
  switch (f.kind) {
    case "text": return typeof v === "string" && v.length <= 500 ? null : "words, up to 500 letters";
    case "number": return typeof v === "number" && Number.isFinite(v) ? null : "a number";
    case "yesno": return typeof v === "boolean" ? null : "true or false";
    case "date": return isDay(v) ? null : "a day like \"2026-12-11\"";
    // Yesterday is let in for the tick made at midnight, as the day turns between the tap and the brain.
    case "recentday": return isDay(v) && (v === today || v === addDays(today, -1)) ? null : "today (or yesterday), by Meadow's clock";
    case "time": return isTime(v) ? null : "a time like \"16:30\"";
    case "moment": return typeof v === "number" && Number.isFinite(v) && v >= 0 ? null : "a moment in milliseconds, as Meadow.now() gives it";
    case "person": return typeof v === "string" && /^p\d{1,6}$/.test(v) ? null : "a person's id, like \"p2\"";
    case "repeat": { const said = checkRepeat(v); return said === null ? null : `a repeat rule. ${said}`; }
    case "ref": return typeof v === "string" && ID.test(v) ? null : `the id of a ${f.ref}`;
    case "texts": return Array.isArray(v) && v.length <= 50 && v.every((x) => typeof x === "string" && x.length <= 500) ? null : "a list of up to 50 short texts";
    case "copy": return null; // never taken from a page (checkData leaves it out)
  }
}

/**
 * Check a record's data against its description. `over`: what's saved, when this is a change (the new data is
 * merged over it, and a null clears an optional field). `today`: the brain's day, for `recentday` fields; with
 * `anyDay` (checks only) such a field takes any day. Returns the whole record's data, or throws what to fix.
 *
 * On a change, two sorts of field keep the value the record was added with: a `recentday`, and a ref field a copy
 * goes through (a tick keeps its day, its chore and so its stars). Sending the same value again is fine.
 */
export function checkData(kinds: RecordKinds, kind: string, data: unknown, today: string, over?: Record<string, unknown>, anyDay = false): Record<string, unknown> {
  const fields = has(kinds, kind) ? kinds[kind] : undefined;
  if (!fields) throw new Error(`There's no kind of record called "${kind}" here. The kinds are: ${Object.keys(kinds).join(", ") || "none"}.`);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error(`A ${kind} is a set of named fields, like { ${Object.keys(fields)[0]}: … }.`);
  const out: Record<string, unknown> = table();
  for (const [name, v] of Object.entries(over ?? {})) if (has(fields, name)) out[name] = v;
  const copiedThrough = new Set(Object.values(fields).filter((f) => f.kind === "copy").map((f) => f.ref!));
  for (const [name, v] of Object.entries(data as Record<string, unknown>)) {
    const f = has(fields, name) ? fields[name] : undefined;
    if (!f) throw new Error(`A ${kind} has no field "${name}". Its fields are: ${Object.keys(fields).join(", ")}.`);
    if (f.kind === "copy") continue; // the brain fills it in (copyFields); what was sent doesn't count
    if (over && (f.kind === "recentday" || copiedThrough.has(name))) {
      if ((v ?? undefined) !== out[name]) throw new Error(`A ${kind} keeps the "${name}" it was added with. Remove it and add a new one instead.`);
      continue;
    }
    if (v === null || v === undefined) {
      if (!f.optional) throw new Error(`A ${kind} needs "${name}"; it can't be cleared.`);
      delete out[name];
      continue;
    }
    const said = wrong(anyDay && f.kind === "recentday" ? { ...f, kind: "date" } : f, v, today);
    if (said) throw new Error(`"${name}" in a ${kind} must be ${said}.`);
    out[name] = v;
  }
  for (const [name, f] of Object.entries(fields)) {
    if (!f.optional && out[name] === undefined) throw new Error(`A ${kind} needs "${name}".`);
  }
  const bytes = Buffer.byteLength(JSON.stringify(out));
  if (bytes > MAX_BYTES) throw new Error(`That ${kind} is too big (${bytes} bytes). A record holds up to 4 KB: shorten its text, or split it into several records.`);
  return out;
}

type Row = { id: string; data: string; rev: number; created_at: number; updated_at: number; removed_at: number | null };
const toRec = (r: Row): Rec => ({ id: r.id, rev: r.rev, at: r.created_at, changed: r.updated_at, data: JSON.parse(r.data) });
const row = (db: DB, applet: string, kind: string, id: string) =>
  db.prepare("SELECT id, data, rev, created_at, updated_at, removed_at FROM records WHERE applet = ? AND kind = ? AND id = ?").get(applet, kind, id) as Row | undefined;
/**
 * Fill in a new record's copied fields (`copy:chore.stars`) from the records they point through, as those are now.
 * Only when a record is added: a change never copies again, so a tick keeps the value it was made with. A ref to
 * a record that isn't there, or is removed, copies nothing: the field is left out.
 */
function copyFields(db: DB, kinds: RecordKinds, applet: string, kind: string, data: Record<string, unknown>): void {
  for (const [name, f] of Object.entries(kinds[kind])) {
    if (f.kind !== "copy") continue;
    const id = data[f.ref!];
    const r = typeof id === "string" ? row(db, applet, kinds[kind][f.ref!].ref!, id) : undefined;
    const from = r && r.removed_at === null ? (JSON.parse(r.data) as Record<string, unknown>) : undefined;
    const v = from && has(from, f.field!) ? from[f.field!] : undefined;
    if (v === undefined || v === null) delete data[name];
    else data[name] = v;
  }
}
const live = (db: DB, applet: string, kind: string) =>
  (db.prepare("SELECT COUNT(*) AS n FROM records WHERE applet = ? AND kind = ? AND removed_at IS NULL").get(applet, kind) as { n: number }).n;
function bump(db: DB, applet: string, kind: string): void {
  db.prepare("INSERT INTO record_revs (applet, kind, rev) VALUES (?, ?, 1) ON CONFLICT(applet, kind) DO UPDATE SET rev = rev + 1").run(applet, kind);
}
function needKind(kinds: RecordKinds, kind: unknown): asserts kind is string {
  if (typeof kind !== "string" || !has(kinds, kind)) throw new Error(`There's no kind of record called "${String(kind)}" here. The kinds are: ${Object.keys(kinds).join(", ") || "none"}.`);
}
function needIds(ids: unknown): string[] {
  const list = typeof ids === "string" ? [ids] : ids;
  if (!Array.isArray(list) || list.length > 500 || list.some((x) => typeof x !== "string" || !ID.test(x))) throw new Error("Say which records, as a list of up to 500 ids.");
  return [...new Set(list as string[])];
}

/** How many times a kind has changed. Screens compare this with what they last saw. */
export function kindRev(db: DB, applet: string, kind: string): number {
  return (db.prepare("SELECT rev FROM record_revs WHERE applet = ? AND kind = ?").get(applet, kind) as { rev: number } | undefined)?.rev ?? 0;
}

/** Every kind's counter: `{ lists: { item: 41, list: 3 } }`. */
export function recordRevs(db: DB): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const r of db.prepare("SELECT applet, kind, rev FROM record_revs").all() as { applet: string; kind: string; rev: number }[]) (out[r.applet] ??= {})[r.kind] = r.rev;
  return out;
}

/** The live records of a kind, oldest first, and the kind's counter. */
export function listRecords(db: DB, kinds: RecordKinds, applet: string, kind: unknown): { rev: number; records: Rec[] } {
  needKind(kinds, kind);
  const rows = db.prepare("SELECT id, data, rev, created_at, updated_at, removed_at FROM records WHERE applet = ? AND kind = ? AND removed_at IS NULL ORDER BY created_at, rowid").all(applet, kind) as Row[];
  return { rev: kindRev(db, applet, kind), records: rows.map(toRec) };
}

/**
 * Add a record. The id is made by the page, so a double tap, or a retry after a lost reply, adds one record:
 * adding an id that is already there gives back what's there. Adding an id that was removed brings it back
 * with the new data (a chore ticked, unticked and ticked again). `anyDay`: checks only (the wall's `test.record`).
 */
export function addRecord(db: DB, kinds: RecordKinds, applet: string, kind: unknown, id: unknown, data: unknown, t: number, anyDay = false): Rec {
  needKind(kinds, kind);
  if (typeof id !== "string" || !ID.test(id)) throw new Error("A new record needs an id of letters, digits, - or _, up to 64 long. Meadow.requestId() makes one.");
  const clean = checkData(kinds, kind, data, dayOf(t), undefined, anyDay);
  return tx(db, () => {
    const old = row(db, applet, kind, id);
    if (old && old.removed_at === null) return toRec(old);
    if (live(db, applet, kind) >= MAX_LIVE) throw new Error(`There are already 2,000 ${kind} records, the most Meadow keeps of one kind. Remove some first.`);
    copyFields(db, kinds, applet, kind, clean);
    if (old) db.prepare("UPDATE records SET data = ?, rev = rev + 1, updated_at = ?, created_at = ?, removed_at = NULL WHERE applet = ? AND kind = ? AND id = ?").run(JSON.stringify(clean), t, t, applet, kind, id);
    else db.prepare("INSERT INTO records (applet, kind, id, data, rev, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)").run(applet, kind, id, JSON.stringify(clean), t, t);
    bump(db, applet, kind);
    return toRec(row(db, applet, kind, id)!);
  });
}

/** Change a record: `data` is merged over what's saved. With `ifRev`, a record changed since is refused. */
export function changeRecord(db: DB, kinds: RecordKinds, applet: string, kind: unknown, id: unknown, data: unknown, ifRev: unknown, t: number): Rec {
  needKind(kinds, kind);
  if (typeof id !== "string") throw new Error("Say which record to change.");
  return tx(db, () => {
    const old = row(db, applet, kind, id);
    if (!old || old.removed_at !== null) throw new Refusal(404, "That's gone. Someone removed it.");
    if (ifRev !== undefined && ifRev !== null && ifRev !== old.rev) throw new Refusal(409, "Someone changed this just now.", "changed");
    const clean = checkData(kinds, kind, data, dayOf(t), JSON.parse(old.data));
    db.prepare("UPDATE records SET data = ?, rev = rev + 1, updated_at = ? WHERE applet = ? AND kind = ? AND id = ?").run(JSON.stringify(clean), t, applet, kind, id);
    bump(db, applet, kind);
    return toRec(row(db, applet, kind, id)!);
  });
}

/** Hide records (they are kept 30 days, so Undo works). Returns how many, and which, were hidden by this call. */
export function removeRecords(db: DB, kinds: RecordKinds, applet: string, kind: unknown, ids: unknown, t: number): { removed: number; ids: string[] } {
  needKind(kinds, kind);
  const list = needIds(ids);
  return tx(db, () => {
    const gone: string[] = [];
    for (const id of list) {
      const r = db.prepare("UPDATE records SET removed_at = ?, rev = rev + 1, updated_at = ? WHERE applet = ? AND kind = ? AND id = ? AND removed_at IS NULL").run(t, t, applet, kind, id);
      if (r.changes) gone.push(id);
    }
    if (gone.length) bump(db, applet, kind);
    return { removed: gone.length, ids: gone };
  });
}

/** Bring removed records back. Works for 30 days. */
export function restoreRecords(db: DB, kinds: RecordKinds, applet: string, kind: unknown, ids: unknown, t: number): { restored: number } {
  needKind(kinds, kind);
  const list = needIds(ids);
  return tx(db, () => {
    let n = 0;
    for (const id of list) {
      const old = row(db, applet, kind, id);
      if (!old || old.removed_at === null) continue;
      if (t - old.removed_at > KEEP_REMOVED_MS) throw new Error("It's too late to bring that back.");
      if (live(db, applet, kind) >= MAX_LIVE) throw new Error(`There are already 2,000 ${kind} records, the most Meadow keeps of one kind. Remove some first.`);
      db.prepare("UPDATE records SET removed_at = NULL, rev = rev + 1, updated_at = ? WHERE applet = ? AND kind = ? AND id = ?").run(t, applet, kind, id);
      n++;
    }
    if (n) bump(db, applet, kind);
    return { restored: n };
  });
}

/**
 * Once a day, for an applet with a `fold`: the `from` records of every month that ended more than `afterDays` ago
 * become one `into` record per person and month (id "<person>-<month>": who, the sum, month, at), and are erased
 * for good, removed ones too, so none can be brought back and counted again. All in one step: a reader sees the
 * records or the sum, never both, never neither.
 * A month that already has its `into` record is closed: a `from` record that turns up in it later adds nothing.
 * Returns how many live records were folded away.
 */
export function foldRecords(db: DB, applet: string, fold: Fold, t: number): number {
  const before = addDays(dayOf(t), -fold.afterDays).slice(0, 7); // months before this one are over
  return tx(db, () => {
    const rows = db.prepare("SELECT id, data, rev, created_at, updated_at, removed_at FROM records WHERE applet = ? AND kind = ? ORDER BY created_at, rowid").all(applet, fold.from) as Row[];
    const sums = new Map<string, { who: string; month: string; sum: number; at: number }>();
    const once = new Set<string>(), old: string[] = [];
    let folded = 0;
    for (const r of rows) {
      const d = JSON.parse(r.data) as Record<string, unknown>;
      const day = d[fold.day];
      if (typeof day !== "string" || !isDay(day) || day.slice(0, 7) >= before) continue;
      old.push(r.id);
      if (r.removed_at !== null) continue;
      folded++;
      const who = d[fold.who], n = d[fold.sum];
      if (typeof who !== "string" || typeof n !== "number" || !(n > 0)) continue;
      if (fold.once) { // one per chore and day counts, the first made (as Stars counts them)
        const key = `${String(d[fold.once])}|${day}`;
        if (once.has(key)) continue;
        once.add(key);
      }
      const month = day.slice(0, 7), id = `${who}-${month}`;
      const s = sums.get(id) ?? { who, month, sum: 0, at: 0 };
      s.sum += n;
      s.at = Math.max(s.at, Math.min(typeof d.at === "number" ? d.at : r.created_at, t));
      sums.set(id, s);
    }
    let wrote = false;
    for (const [id, s] of sums) {
      const had = row(db, applet, fold.into, id);
      if (had && had.removed_at === null) continue; // that month is closed
      const data = JSON.stringify({ who: s.who, [fold.sum]: s.sum, month: s.month, at: s.at });
      if (had) db.prepare("UPDATE records SET data = ?, rev = rev + 1, updated_at = ?, created_at = ?, removed_at = NULL WHERE applet = ? AND kind = ? AND id = ?").run(data, t, t, applet, fold.into, id);
      else db.prepare("INSERT INTO records (applet, kind, id, data, rev, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)").run(applet, fold.into, id, data, t, t);
      wrote = true;
    }
    const erase = db.prepare("DELETE FROM records WHERE applet = ? AND kind = ? AND id = ?");
    for (const id of old) erase.run(applet, fold.from, id);
    if (folded) bump(db, applet, fold.from);
    if (wrote) bump(db, applet, fold.into);
    return folded;
  });
}

/** Once a day: erase records removed more than 30 days ago. */
export function purgeRemoved(db: DB, t: number): number {
  return Number(db.prepare("DELETE FROM records WHERE removed_at IS NOT NULL AND removed_at < ?").run(t - KEEP_REMOVED_MS).changes);
}
