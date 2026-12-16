// Finding the household's town by name or ZIP code, from a table that ships with Meadow
// (data/us-places.json, built from the US Census Bureau's Gazetteer files by tools/build-places.mjs).
// Nothing leaves the box: the search runs here, so no outside service learns where the household is.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

type PlaceRow = [name: string, state: string, lat: number, lon: number, rank: number];
type ZipRow = [zip: string, lat: number, lon: number, nearestPlace: number];
export type Place = { label: string; name: string; lat: number; lon: number };

let table: { places: PlaceRow[]; zips: Map<string, ZipRow>; keys: string[] } | null = null;

function load() {
  if (table) return table;
  const raw = JSON.parse(readFileSync(fileURLToPath(new URL("./data/us-places.json", import.meta.url)), "utf8")) as { places: PlaceRow[]; zips: ZipRow[] };
  table = { places: raw.places, zips: new Map(raw.zips.map((z) => [z[0], z])), keys: raw.places.map((p) => fold(p[0])) };
  return table;
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/^st\.?\s/, "saint ").replace(/[^a-z0-9 ]/g, "").trim();

/** Up to `limit` matches for a town name ("springfield", "springfield, il") or a 5-digit ZIP code. */
export function searchPlaces(query: unknown, limit = 8): Place[] {
  if (typeof query !== "string") return [];
  const q = query.trim().slice(0, 80);
  if (!q) return [];
  const t = load();

  const zip = q.match(/^\d{5}$/)?.[0];
  if (zip) {
    const z = t.zips.get(zip);
    if (!z) return [];
    const p = t.places[z[3]];
    const near = p ? `${p[0]}, ${p[1]}` : "";
    return [{ label: near ? `${zip} · near ${near}` : zip, name: near ? `${near} (${zip})` : zip, lat: z[1], lon: z[2] }];
  }

  const [namePart, statePart] = q.split(",").map((s) => s.trim());
  const name = fold(namePart ?? "");
  const state = (statePart ?? "").toUpperCase().slice(0, 2);
  if (name.length < 2) return [];
  const hits: { i: number; score: number }[] = [];
  t.keys.forEach((k, i) => {
    if (state && t.places[i][1] !== state) return;
    const exact = k === name, starts = !exact && k.startsWith(name), word = !exact && !starts && k.includes(` ${name}`);
    if (exact || starts || word) hits.push({ i, score: (exact ? 3000 : starts ? 1500 : 0) + t.places[i][4] });
  });
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit).map(({ i }) => {
    const [n, st, lat, lon] = t.places[i];
    return { label: `${n}, ${st}`, name: `${n}, ${st}`, lat, lon };
  });
}
