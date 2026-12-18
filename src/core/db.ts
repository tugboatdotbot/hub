// The household's saved things, in one SQLite file. Each change is written before Meadow
// confirms it, so a crash or restart loses nothing that was shown as done.
//
// The file records which version of Meadow last opened it. On opening, each missing upgrade step runs in
// order, after a copy of the file is put in `backups/` beside it. A step never deletes what the household
// saved. A file from a newer Meadow is refused rather than opened and damaged.

import { DatabaseSync } from "node:sqlite";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export type DB = DatabaseSync;

/**
 * This Meadow's version, from src/version.json. A check can start a brain that says it is another version, to see
 * what an update does to open pages: `--test --test-version 9.9.9` (tests/update.e2e.mjs). Never without --test.
 */
export const VERSION: string = testVersion() || (JSON.parse(readFileSync(fileURLToPath(new URL("../version.json", import.meta.url)), "utf8")) as { version: string }).version;
function testVersion(): string {
  const i = process.argv.indexOf("--test-version");
  return i > 0 && process.argv.includes("--test") ? process.argv[i + 1] ?? "" : "";
}

/**
 * The upgrade steps, in order. A database remembers the number of the last step it has had (`meadow.schema`;
 * a v0.0 database has none, which counts as 0). Add a step at the end; never change one that has shipped.
 */
const STEPS: { to: number; version: string; run: (db: DB) => void }[] = [
  {
    to: 1, version: "0.1",
    run(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS records (
          applet TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
          data TEXT NOT NULL,
          rev INTEGER NOT NULL DEFAULT 1,
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
          removed_at INTEGER,
          PRIMARY KEY (applet, kind, id));
        CREATE TABLE IF NOT EXISTS record_revs (
          applet TEXT NOT NULL, kind TEXT NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY (applet, kind));
        CREATE TABLE IF NOT EXISTS matters (
          applet TEXT PRIMARY KEY, good_until INTEGER NOT NULL, entries TEXT NOT NULL,
          set_at INTEGER NOT NULL, stale_at INTEGER);
      `);
      // The household's names become people: one each, colors 1 upward, all adults.
      const s = getKV<Record<string, unknown>>(db, "settings", {});
      if (!Array.isArray(s.people)) {
        const names = Array.isArray(s.members) ? (s.members as unknown[]).filter((x): x is string => typeof x === "string" && x.trim() !== "").slice(0, 8) : [];
        s.people = names.map((name, i) => ({ id: `p${i + 1}`, name, color: (i % 8) + 1, kind: "adult" }));
        // `members` stays saved beside it (worked out from people at every save), so nothing the household saved is deleted.
        setKV(db, "settings", s);
        setKV(db, "people.next", names.length + 1);
      }
    },
  },
];
export const SCHEMA = STEPS[STEPS.length - 1].to;

const files = new WeakMap<DB, string>();
/** The file a database was opened from (":memory:" in some checks). */
export function fileOf(db: DB): string {
  return files.get(db) ?? ":memory:";
}

/** `at`: the time, for naming the copy made before an upgrade (checks pass the test clock). */
export function openDatabase(file: string, o: { at?: number } = {}): DB {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  files.set(db, file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 2000;");
  const had = Boolean(db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'kv'").get());
  // Preserve the last working copy before even adding new "IF NOT EXISTS" tables.
  const schema = had ? getKV<number>(db, "meadow.schema", 0) : 0;
  const previous = had ? getKV<string>(db, "meadow.version", "") : "";
  if (schema > SCHEMA) {
    db.close();
    throw new Error(`This household's data was last saved by a newer Meadow (${previous || "a newer version"}); this is Meadow ${VERSION}. Start the newer Meadow, or go back to a copy from before the upgrade with --restore (copies are in the backups folder beside the data).`);
  }
  if (had && file !== ":memory:") {
    try {
      if (schema < SCHEMA) backup(db, "upgrade", o.at ?? Date.now(), `from-v${schema}`);
      else if (previous && previous !== VERSION) backup(db, "release", o.at ?? Date.now());
    } catch (error) {
      db.close();
      throw new Error("Cannot make the pre-update copy. Check the backups folder and free space before retrying.", { cause: error });
    }
  }
  // Tables every version has. (A new table that needs nothing converted can simply be added here.)
  db.exec(`
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY, text TEXT, strokes TEXT, by TEXT NOT NULL,
      posted_at INTEGER NOT NULL, status TEXT NOT NULL, done_at INTEGER, revision INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS timers (
      id TEXT PRIMARY KEY, request_id TEXT UNIQUE NOT NULL, label TEXT NOT NULL, duration_ms INTEGER NOT NULL,
      started_at INTEGER NOT NULL, due_at INTEGER NOT NULL, status TEXT NOT NULL, source TEXT NOT NULL,
      session_id TEXT, step_id TEXT, ended_at INTEGER);
    CREATE TABLE IF NOT EXISTS cooking (
      id INTEGER PRIMARY KEY CHECK (id = 1), session_id TEXT, recipe_id TEXT, recipe_revision INTEGER,
      step_id TEXT, status TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS picks (
      at INTEGER NOT NULL, slide TEXT NOT NULL, score REAL NOT NULL, reason TEXT NOT NULL);
  `);
  db.prepare("INSERT OR IGNORE INTO cooking (id, status, updated_at) VALUES (1, 'idle', 0)").run();

  if (schema < SCHEMA) {
    for (const step of STEPS) {
      if (step.to <= schema) continue;
      tx(db, () => { step.run(db); setKV(db, "meadow.schema", step.to); });
    }
  }
  if (previous !== VERSION) setKV(db, "meadow.version", VERSION);
  return db;
}

export function getKV<T>(db: DB, key: string, fallback: T): T {
  const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | undefined;
  return row ? (JSON.parse(row.value) as T) : fallback;
}

export function setKV(db: DB, key: string, value: unknown): void {
  db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(key, JSON.stringify(value));
}

export function deleteKV(db: DB, key: string): void {
  db.prepare("DELETE FROM kv WHERE key = ?").run(key);
}

/** Run fn inside one write transaction. */
export function tx<T>(db: DB, fn: () => T): T {
  // A composed household action can include multiple existing applet
  // operations. Only the outermost call may commit them to disk.
  const nested = db.isTransaction;
  db.exec(nested ? "SAVEPOINT hub_write" : "BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec(nested ? "RELEASE hub_write" : "COMMIT");
    return out;
  } catch (e) {
    db.exec(nested ? "ROLLBACK TO hub_write; RELEASE hub_write" : "ROLLBACK");
    throw e;
  }
}

// ---- copies ---------------------------------------------------------------------------------------------------

const KEEP = { night: 7, upgrade: 3, release: 3 } as const;
const pad = (n: number) => String(n).padStart(2, "0");
const dayName = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const timeName = (t: number) => { const d = new Date(t); return `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`; };

/** Where a database's copies are kept: `backups/` beside it. */
export function backupsDir(file: string): string {
  return join(dirname(file), "backups");
}

export type BackupInfo = { at: number; file: string; kind: "night" | "upgrade" };

/**
 * Copy the whole database into `backups/` beside it, with SQLite's own VACUUM INTO, so the copy is whole even
 * if something is being written. Nightly copies are named by date (the last seven are kept); copies before an
 * schema upgrade or other release change by date and time (the last three of each). `alsoTo`: a second folder that gets the same copy. Returns the
 * copy's path, or null for a database that isn't a file.
 */
export function backup(db: DB, kind: keyof typeof KEEP, t: number, label = "", alsoTo?: string): string | null {
  const file = fileOf(db);
  if (file === ":memory:") return null;
  const dir = backupsDir(file);
  mkdirSync(dir, { recursive: true });
  const stem = kind === "night" ? `night-${dayName(t)}` : `${kind}-${dayName(t)}-${timeName(t)}${label ? `-${label}` : ""}`;
  let name = stem + ".sqlite3";
  // Multiple launches can happen within one second, including a rollback.
  if (kind !== "night") {
    const previous = readdirSync(dir).filter(f => f.startsWith(stem + ".") && f.endsWith(".sqlite3"));
    if (previous.length) {
      const next = 1 + Math.max(0, ...previous.map(f => Number(f.slice(stem.length + 1, -8)) || 0));
      name = stem + "." + String(next).padStart(4, "0") + ".sqlite3";
    }
  }
  const target = join(dir, name);
  const temp = target + "." + process.pid + ".tmp";
  try {
    db.prepare("VACUUM INTO ?").run(temp);
    if (kind !== "night") {
      const copy = new DatabaseSync(temp, { readOnly: true });
      try {
        if (copy.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
          throw new Error("The saved copy did not pass its integrity check.");
      } finally { copy.close(); }
    }
    renameSync(temp, target);
  } finally { rmSync(temp, { force: true }); }
  const generated = {
    night: /^night-\d{4}-\d\d-\d\d\.sqlite3$/,
    upgrade: /^upgrade-\d{4}-\d\d-\d\d-\d{6}-from-v\d+(?:\.\d+)?\.sqlite3$/,
    release: /^release-\d{4}-\d\d-\d\d-\d{6}(?:\.\d+)?\.sqlite3$/,
  };
  const mine = readdirSync(dir).filter((f) => generated[kind].test(f) && f !== name)
    .sort((a,b) => a.slice(0, -8).localeCompare(b.slice(0, -8)));
  for (const old of mine.slice(0, Math.max(0, mine.length + 1 - KEEP[kind]))) rmSync(join(dir, old), { force: true });
  if (alsoTo) {
    try { mkdirSync(alsoTo, { recursive: true }); copyFileSync(target, join(alsoTo, name)); } catch (e) { console.error(`Couldn't write the copy to ${alsoTo}: ${(e as Error).message}`); }
  }
  if (kind === "night") setKV(db, "backup.last", { at: t, file: target, kind } satisfies BackupInfo);
  return target;
}

/** A fresh copy of the whole database as bytes, to hand to a grown-up's phone. Null for a database kept in memory. */
export function copyBytes(db: DB, t: number): { name: string; bytes: Buffer } | null {
  const file = fileOf(db);
  if (file === ":memory:") return null;
  const dir = backupsDir(file);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `for-phone-${process.pid}-${Date.now()}.tmp`);
  try {
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    return { name: `meadow-${dayName(t)}.sqlite3`, bytes: readFileSync(tmp) };
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** When the last nightly copy was made, for Settings. */
export function lastBackup(db: DB): BackupInfo | null {
  return getKV<BackupInfo | null>(db, "backup.last", null);
}

/** The nightly copy is due from 3 AM, once per day. (A wall that was off at 3 AM makes it when it's next on.) */
export function nightlyDue(db: DB, t: number): boolean {
  if (fileOf(db) === ":memory:") return false;
  if (new Date(t).getHours() < 3) return false;
  const last = lastBackup(db);
  return !last || dayName(last.at) !== dayName(t);
}

/**
 * Go back to a copy: the current file is first copied aside (into `backups/`, named `before-restore-…`), then
 * the copy is put in its place. Done before the database is opened. Returns where the current file went.
 */
export function restoreDatabase(file: string, from: string, t = Date.now()): { aside: string | null } {
  if (!existsSync(from)) throw new Error(`There's no copy at ${from}.`);
  let ok = false;
  try {
    const probe = new DatabaseSync(from, { readOnly: true });
    try { ok = Boolean(probe.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'kv'").get()); } finally { probe.close(); }
  } catch { ok = false; }
  if (!ok) throw new Error(`${basename(from)} isn't a copy of Meadow's data.`);
  let aside: string | null = null;
  if (existsSync(file)) {
    const dir = backupsDir(file);
    mkdirSync(dir, { recursive: true });
    aside = join(dir, `before-restore-${dayName(t)}-${timeName(t)}.sqlite3`);
    rmSync(aside, { force: true });
    const cur = new DatabaseSync(file);
    try { cur.exec(`VACUUM INTO '${aside.replace(/'/g, "''")}'`); } finally { cur.close(); }
    for (const f of [file, `${file}-wal`, `${file}-shm`]) rmSync(f, { force: true });
  } else {
    mkdirSync(dirname(file), { recursive: true });
  }
  copyFileSync(from, file);
  return { aside };
}
