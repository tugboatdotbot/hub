// The household's people: a name and a color each, adult or child. Nobody signs in. Saved as the setting
// `people`; the older `members` (a list of names) is worked out from it.

import { getKV, setKV, type DB } from "./db.ts";

export type Person = { id: string; name: string; color: number; kind: "adult" | "child"; emoji?: string };
export const MAX_PEOPLE = 8;
/** The kit's palette has eight person colors; a person's `color` is a place in it, not a color value. */
export const COLORS = 8;

export function getPeople(db: DB): Person[] {
  const p = getKV<{ people?: Person[] }>(db, "settings", {}).people;
  return Array.isArray(p) ? p : [];
}

/** A fresh id (`p1`, `p2`, …). Ids are never reused, so a removed person's old records stay theirs alone. */
function nextId(db: DB, taken: Set<string>): string {
  let n = getKV<number>(db, "people.next", 1);
  while (taken.has(`p${n}`)) n++;
  setKV(db, "people.next", n + 1);
  return `p${n}`;
}

/**
 * Check a new list of people against the saved one. An entry with a known `id` is that person (renamed,
 * recolored); an entry without one is someone new; a saved person left out is removed. Doesn't save.
 */
export function cleanPeople(db: DB, list: unknown): Person[] {
  if (!Array.isArray(list)) throw new Error("People are a list.");
  if (list.length > MAX_PEOPLE) throw new Error(`Meadow keeps up to ${MAX_PEOPLE} people.`);
  const before = new Map(getPeople(db).map((p) => [p.id, p]));
  const out: Person[] = [];
  const ids = new Set<string>(before.keys()), names = new Set<string>();
  for (const raw of list) {
    const x = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const name = typeof x.name === "string" ? x.name.trim() : "";
    if (!name || name.length > 24) throw new Error("Give each person a name, up to 24 letters.");
    if (names.has(name.toLowerCase())) throw new Error(`Two people can't both be called ${name}.`);
    names.add(name.toLowerCase());
    if (x.id !== undefined && (typeof x.id !== "string" || !before.has(x.id))) throw new Error(`There's no person "${String(x.id)}". Leave the id out for someone new.`);
    if (x.id !== undefined && out.some((p) => p.id === x.id)) throw new Error("The same person is in the list twice.");
    const old = x.id === undefined ? undefined : before.get(x.id as string);
    const kind = x.kind ?? old?.kind ?? "adult";
    if (kind !== "adult" && kind !== "child") throw new Error("A person is an adult or a child.");
    const color = x.color ?? old?.color;
    if (color !== undefined && (!Number.isInteger(color) || (color as number) < 1 || (color as number) > COLORS)) throw new Error(`A person's color is a number from 1 to ${COLORS}.`);
    const emoji = x.emoji === undefined ? old?.emoji : x.emoji === null || x.emoji === "" ? undefined : x.emoji;
    if (emoji !== undefined && (typeof emoji !== "string" || emoji.length > 8)) throw new Error("A person's emoji is one small picture.");
    out.push({ id: old?.id ?? "", name, color: (color as number | undefined) ?? 0, kind, ...(emoji ? { emoji } : {}) });
  }
  // Someone new gets the first color nobody has, and an id that was never used.
  for (const p of out) {
    if (!p.color) p.color = [1, 2, 3, 4, 5, 6, 7, 8].find((c) => !out.some((q) => q.color === c)) ?? 1;
    if (!p.id) { p.id = nextId(db, ids); ids.add(p.id); }
  }
  return out;
}

/** The old way of naming the household: a list of names. People with those names stay who they were. */
export function peopleFromNames(db: DB, names: unknown): Person[] {
  if (!Array.isArray(names) || names.length > MAX_PEOPLE || names.some((x) => typeof x !== "string" || !x.trim() || x.length > 24)) {
    throw new Error("Use up to 8 names, each up to 24 letters.");
  }
  const before = getPeople(db);
  const unique = [...new Set((names as string[]).map((x) => x.trim()))];
  return cleanPeople(db, unique.map((name) => { const old = before.find((p) => p.name === name); return old ? { id: old.id, name } : { name }; }));
}

export const personById = (people: Person[], id: unknown): Person | null => people.find((p) => p.id === id) ?? null;
