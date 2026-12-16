// Everything that appears on the wall comes from a folder with one small description file:
// scenes/<id>/scene.json, cards/<id>/card.json, slides/<id>.json, applets/<id>/applet.json
// (and an applet's own cards: applets/<id>/cards/<card>.json).
// This loads and checks them, the same way an outside contribution would be checked.

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Recipe } from "./cooking.ts";
import { parseFold, parseRecords, type Fold, type RecordKinds } from "./records.ts";

/** Each ability an applet or card can ask for, with its safety tier (see docs/ARCHITECTURE.md). */
export const ABILITIES: Record<string, { tier: 0 | 1 | 2 | 3; what: string; given?: string }> = {
  "notes.write": { tier: 1, what: "post and finish household notes" },
  "timers.write": { tier: 1, what: "start, cancel and acknowledge kitchen timers" },
  "cooking.write": { tier: 1, what: "open a recipe and move between its steps" },
  "wall.control": { tier: 1, what: "change what the wall shows (Meadow's own screen only)" },
  "settings.write": { tier: 2, what: "change household settings (Meadow's own screen only)" },
  // Not listed by hand: an applet has these by declaring `records` (or a read of another's) and `cards`.
  "records.write": { tier: 1, what: "keep its own records", given: "records" },
  "matters.write": { tier: 1, what: "say what should show on the painting", given: "cards" },
  "calendar.write": { tier: 1, what: "read the family's calendar and ask for a fresh read", given: "reads: calendar" },
};
/** What an applet may be shown, so it never sees more of the household than it needs. Also `<applet>.<kind>`: another applet's records. */
export const READS = ["timers", "cooking", "notes", "members", "people", "calendar"] as const;

export type Part = Record<string, unknown> & { part: string };
/** `applet`: set on an applet's own card (id `<applet>.<card>`); it shows that applet's entry and may only open that applet. */
export type Card = { id: string; version: number; name: string; data: string; calls: string[]; opens: string[]; accent?: string; layout: Part[]; applet?: string };
export type SlideCard = { card: string; required: boolean };
/** `launcher`: offered in the choices sheet, so someone can ask for it; `holdMinutes`: how long it stays up when asked for. */
export type Slide = {
  id: string; version: number; name: string; scene: string; cards: SlideCard[]; baseScore?: number;
  launcher?: { label: string; hint?: string; order?: number }; holdMinutes?: number;
  /** The one slide the brain fills by itself: up to three applet cards together (src/core/chooser.ts). */
  family?: boolean;
};
export type Applet = {
  id: string; version: number; name: string; entry: string; abilities: string[]; reads: string[];
  /** May a paired phone open it? */
  phone: boolean;
  /** Its kinds of record (src/core/records.ts). */
  records: RecordKinds;
  /** Its cards, by short name: `left` is the card `chores.left`, in `cards/left.json`. */
  cards: string[];
  /** The record kinds only a grown-up may change once the household has set a PIN. */
  grownUps: string[];
  /** Old records the brain folds into sums, once a day (src/core/records.ts). Only the brain writes the `into` kind. */
  fold?: Fold;
  launcher?: { label: string; order: number; hint?: string; activeLabel?: string; activeWhen?: string; activeHint?: string };
};
/** `data`: the signal whose data the screen passes to the scene (`meadow:data`), such as the space weather for the aurora. */
export type Scene = { id: string; version: number; name: string; entry: string; budget: boolean; trusted: boolean; data?: string };
export type Registry = { cards: Map<string, Card>; slides: Map<string, Slide>; applets: Map<string, Applet>; scenes: Map<string, Scene>; recipes: Map<string, Recipe> };

const PARTS = new Set(["eyebrow", "title", "detail", "big", "drawing", "rows", "bars", "actions"]);
const APPLET_KEYS = ["id", "version", "name", "entry", "phone", "abilities", "reads", "records", "cards", "grownUps", "fold", "launcher"];
const APPLET_CARD_KEYS = ["id", "version", "name", "accent", "layout"];
/** The family slide's id. */
export const FAMILY = "family";

export function loadRegistry(root: string): Registry {
  const reg: Registry = { cards: new Map(), slides: new Map(), applets: new Map(), scenes: new Map(), recipes: new Map() };
  for (const id of dirs(join(root, "scenes"))) {
    const s = read(join(root, "scenes", id, "scene.json")) as Scene;
    need(s.id === id, `scene ${id}: its id must match its folder`);
    need(typeof s.entry === "string", `scene ${id}: entry page missing`);
    need(s.budget === true, `scene ${id}: scenes must promise to follow the frame budget`);
    need(s.data === undefined || (typeof s.data === "string" && s.data.length > 0), `scene ${id}: data must name a signal`);
    reg.scenes.set(id, { ...s, trusted: Boolean(s.trusted) });
  }
  for (const id of dirs(join(root, "cards"))) {
    const c = read(join(root, "cards", id, "card.json")) as Card;
    need(c.id === id, `card ${id}: its id must match its folder`);
    need(!id.includes("."), `card ${id}: a dot in a card's id is kept for applets' own cards`);
    need(typeof c.data === "string" && c.data.length > 0, `card ${id}: name the data it shows`);
    need(Array.isArray(c.layout) && c.layout.length > 0, `card ${id}: layout missing`);
    for (const p of c.layout) need(PARTS.has(p.part), `card ${id}: unknown part "${p.part}"`);
    c.calls ??= [];
    c.opens ??= [];
    for (const call of c.calls) need(Boolean(ABILITIES[abilityOf(call)]), `card ${id}: unknown call ${call}`);
    reg.cards.set(id, c);
  }
  for (const f of files(join(root, "slides"), ".json")) {
    const s = read(join(root, "slides", f)) as Slide;
    need(f === `${s.id}.json`, `slide ${f}: its id must match its file name`);
    need(s.id !== FAMILY, `slide ${s.id}: that name is kept for the slide Meadow fills by itself`);
    need(s.cards.length <= 3, `slide ${s.id}: at most three cards`);
    need(reg.scenes.has(s.scene), `slide ${s.id}: unknown scene ${s.scene}`);
    for (const c of s.cards) need(reg.cards.has(c.card), `slide ${s.id}: unknown card ${c.card}`);
    need(s.cards.length > 0 || typeof s.baseScore === "number", `slide ${s.id}: a slide with no cards needs a base score`);
    need(s.launcher === undefined || (typeof s.launcher.label === "string" && s.launcher.label.length > 0), `slide ${s.id}: a launcher needs a label`);
    need(s.holdMinutes === undefined || (typeof s.holdMinutes === "number" && s.holdMinutes > 0 && s.holdMinutes <= 60), `slide ${s.id}: holdMinutes must be 1 to 60`);
    reg.slides.set(s.id, s);
  }
  for (const id of dirs(join(root, "applets"))) {
    const dir = join(root, "applets", id);
    const raw = read(join(dir, "applet.json")) as Record<string, unknown>;
    for (const k of Object.keys(raw)) need(APPLET_KEYS.includes(k), `applet ${id}: applet.json has an unknown key "${k}". The keys are: ${APPLET_KEYS.join(", ")}`);
    const a = raw as unknown as Applet;
    need(a.id === id, `applet ${id}: its id must match its folder`);
    need(/^[a-z][a-z0-9-]*$/.test(id), `applet ${id}: an applet's id is small letters, digits and dashes`);
    need(typeof a.entry === "string" && existsSync(join(dir, a.entry)), `applet ${id}: entry page missing`);
    a.abilities ??= [];
    a.reads ??= [];
    a.cards ??= [];
    a.grownUps ??= [];
    need(a.phone === undefined || typeof a.phone === "boolean", `applet ${id}: "phone" is true or false`);
    a.phone = a.phone === true;
    need(Array.isArray(a.abilities) && Array.isArray(a.reads) && Array.isArray(a.cards) && Array.isArray(a.grownUps), `applet ${id}: abilities, reads, cards and grownUps are lists`);
    for (const ab of a.abilities) {
      need(Boolean(ABILITIES[ab]), `applet ${id}: unknown ability ${ab}`);
      need(ab !== "wall.control" && ab !== "settings.write", `applet ${id}: ${ab} belongs to Meadow's own screen`);
      need(!ABILITIES[ab].given, `applet ${id}: ${ab} isn't listed by hand; declare "${ABILITIES[ab].given}" instead`);
    }
    try { a.records = parseRecords(id, raw.records); } catch (e) { need(false, (e as Error).message); }
    for (const k of a.grownUps) need(Boolean(a.records[k]), `applet ${id}: grownUps names "${k}", which isn't one of its kinds of record`);
    try { a.fold = parseFold(id, raw.fold, a.records); } catch (e) { need(false, (e as Error).message); }
    if (a.fold === undefined) delete a.fold;
    for (const c of a.cards) {
      need(typeof c === "string" && /^[a-z][a-z0-9-]*$/.test(c), `applet ${id}: a card's name is small letters, digits and dashes (not "${String(c)}")`);
      const file = join(dir, "cards", `${c}.json`);
      need(existsSync(file), `applet ${id}: its card "${c}" has no file. Expected applets/${id}/cards/${c}.json`);
      need(![...reg.cards.values()].some((x) => x.data === `${id}.${c}`), `applet ${id}: its card "${c}" would be named ${id}.${c}, which is already the name of something Meadow's own cards show. Pick another name`);
      reg.cards.set(`${id}.${c}`, appletCard(id, c, read(file) as Record<string, unknown>));
    }
    reg.applets.set(id, a);
    const recipesDir = join(dir, "recipes");
    for (const f of files(recipesDir, ".json")) {
      const r = read(join(recipesDir, f)) as Recipe;
      need(Array.isArray(r.steps) && r.steps.length > 0, `recipe ${f}: no steps`);
      reg.recipes.set(r.id, r);
    }
  }
  // Reads are checked last, because an applet may read another's records (`chores.done`).
  for (const a of reg.applets.values()) {
    for (const r of a.reads) {
      if ((READS as readonly string[]).includes(r)) continue;
      const [other, kind, more] = String(r).split(".");
      need(Boolean(other && kind && more === undefined), `applet ${a.id}: unknown read ${r}`);
      need(other !== a.id, `applet ${a.id}: "${r}" is its own; it reads its own records without saying so`);
      need(reg.applets.has(other), `applet ${a.id}: it reads "${r}", but there is no applet "${other}"`);
      need(Boolean(reg.applets.get(other)!.records[kind]), `applet ${a.id}: it reads "${r}", but ${other} has no kind of record "${kind}"`);
    }
  }
  for (const c of reg.cards.values()) for (const a of c.opens) need(reg.applets.has(a), `card ${c.id}: opens unknown applet ${a}`);
  // The family slide: no file. The brain fills it with up to three applet cards (chooser.ts).
  const alone = [...reg.slides.values()].find((s) => s.cards.length === 0);
  if (alone) reg.slides.set(FAMILY, { id: FAMILY, version: 1, name: "The family's day", scene: alone.scene, cards: [], family: true });
  return reg;
}

/**
 * An applet's own card. Same format as a card in cards/, except: its id is `<applet>.<card>`; it always shows
 * its own applet's entry, so it names no data; and its only actions open its own applet, optionally at a view.
 */
function appletCard(applet: string, name: string, c: Record<string, unknown>): Card {
  const id = `${applet}.${name}`;
  need(c.calls === undefined, `card ${id}: an applet's card can't have "calls"; its only actions open its applet`);
  need(c.data === undefined, `card ${id}: an applet's card shows its own applet's entry, so it has no "data"`);
  need(c.opens === undefined, `card ${id}: an applet's card opens only its own applet, so it has no "opens"`);
  for (const k of Object.keys(c)) need(APPLET_CARD_KEYS.includes(k), `card ${id}: unknown key "${k}". The keys are: ${APPLET_CARD_KEYS.join(", ")}`);
  need(c.id === undefined || c.id === id || c.id === name, `card ${id}: its id must be "${id}"`);
  const layout = c.layout as Part[];
  need(Array.isArray(layout) && layout.length > 0, `card ${id}: layout missing`);
  for (const p of layout) {
    need(PARTS.has(p.part), `card ${id}: unknown part "${p.part}"`);
    if (p.part !== "actions") continue;
    need(Array.isArray(p.items), `card ${id}: actions need items`);
    for (const item of p.items as Record<string, unknown>[]) {
      need(item.call === undefined, `card ${id}: an applet's card can't call anything; its actions only open its applet`);
      need(item.open === applet, `card ${id}: an applet's card may only open its own applet ("open": "${applet}")`);
      need(item.view === undefined || (typeof item.view === "string" && /^[\w-]{1,40}$/.test(item.view)), `card ${id}: a view is a short name`);
    }
  }
  return {
    id, version: typeof c.version === "number" ? c.version : 1, name: typeof c.name === "string" ? c.name : id,
    data: id, calls: [], opens: [applet], layout, applet, ...(typeof c.accent === "string" ? { accent: c.accent } : {}),
  };
}

/** Calls are "method" names; the ability is everything before the last dot plus ".write". */
export function abilityOf(method: string): string {
  return `${method.split(".")[0]}.write`;
}

/** Another applet's records that this applet may read: `["chores.done"]`. */
export function crossReads(a: Applet): string[] {
  return a.reads.filter((r) => r.includes("."));
}

/** What an applet may do: the abilities it lists, plus the ones its file earns it by declaring records and cards. */
export function abilitiesOf(a: Applet): string[] {
  const out = [...a.abilities];
  if (Object.keys(a.records).length || crossReads(a).length) out.push("records.write");
  if (a.cards.length) out.push("matters.write");
  if (a.reads.includes("calendar")) out.push("calendar.write"); // for the requests `calendar.events` and `calendar.refresh`
  return out;
}

/**
 * The parts of the state an applet's page is handed (`slices`): the reads it declares, plus `meadow` (the day,
 * the time zone, whether a PIN is set, whose phone this is) and, if it keeps records, `@<id>` (its own counters).
 */
export function slicesOf(a: Applet): string[] {
  return [...a.reads, "meadow", ...(Object.keys(a.records).length ? [`@${a.id}`] : [])];
}

function dirs(p: string): string[] {
  return existsSync(p) ? readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : [];
}
function files(p: string, ext: string): string[] {
  return existsSync(p) ? readdirSync(p).filter((f) => f.endsWith(ext)).sort() : [];
}
function read(p: string): unknown {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch (e) {
    throw new Error(`${p}: ${(e as Error).message}`);
  }
}
function need(ok: boolean, msg: string): asserts ok {
  if (!ok) throw new Error(msg.startsWith("Extension check failed") ? msg : `Extension check failed: ${msg}`);
}
