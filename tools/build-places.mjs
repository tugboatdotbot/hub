// Builds src/core/data/us-places.json, the town and ZIP table the settings page searches, from the
// US Census Bureau's Gazetteer files (public domain). Run it again when a newer year is wanted:
//
//   node tools/build-places.mjs <YEAR_Gaz_place_national.txt> <YEAR_Gaz_zcta_national.txt> <YEAR>
//
// Files: https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html
// Places are named without the Census's kind words ("Abbeville city" → "Abbeville"). Each ZIP
// points at the nearest place, so "20001" can show as "Washington, DC".

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [placeFile, zctaFile, year] = process.argv.slice(2);
if (!placeFile || !zctaFile || !year) {
  console.error("Usage: node tools/build-places.mjs <place.txt> <zcta.txt> <year>");
  process.exit(1);
}
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "core", "data", "us-places.json");

function rows(file) {
  const lines = readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
  const head = lines[0].split("|").map((h) => h.trim());
  return lines.slice(1).map((l) => Object.fromEntries(l.split("|").map((v, i) => [head[i], v.trim()])));
}

const round = (x) => Math.round(Number(x) * 1e4) / 1e4;
function cleanName(n) {
  return n
    .replace(/\s+\((?:balance|pt\.)\)$/i, "")
    .replace(/\s+CDP$/, "")
    .replace(/(\s+[a-z][a-z.'-]*)+$/, "") // trailing kind words: city, town, village, metropolitan government…
    .trim();
}

// [name, state, lat, lon, rank]; rank favors incorporated places and larger land area.
const radius = []; // miles, treating each place as a disk of its land area
const places = rows(placeFile).filter((r) => Number.isFinite(Number(r.INTPTLAT)) && Number.isFinite(Number(r.INTPTLONG))).map((r) => {
  const sqmi = Number(r.ALAND_SQMI) || 0;
  radius.push(Math.sqrt(sqmi / Math.PI));
  const rank = Math.round(((r.FUNCSTAT !== "S" ? 1000 : 0) + Math.min(999, sqmi)) * 10) / 10;
  return [cleanName(r.NAME), r.USPS, round(r.INTPTLAT), round(r.INTPTLONG), rank];
});

// Nearest place for each ZIP, using 1° buckets.
const buckets = new Map();
places.forEach((p, i) => {
  const k = `${Math.floor(p[2])},${Math.floor(p[3])}`;
  if (!buckets.has(k)) buckets.set(k, []);
  buckets.get(k).push(i);
});
function nearest(lat, lon) {
  // Distance to the place's edge (its land area as a disk around its center), so a ZIP inside a big
  // city names the city, not a small neighbor whose center happens to be closer.
  let best = -1, bestD = Infinity;
  for (let r = 1; r <= 3 && best < 0; r++) {
    for (let a = Math.floor(lat) - r; a <= Math.floor(lat) + r; a++) {
      for (let b = Math.floor(lon) - r; b <= Math.floor(lon) + r; b++) {
        for (const i of buckets.get(`${a},${b}`) ?? []) {
          const dl = (places[i][2] - lat) * 69, dn = (places[i][3] - lon) * 69 * Math.cos((lat * Math.PI) / 180);
          const d = Math.sqrt(dl * dl + dn * dn) - (places[i][4] >= 1000 ? radius[i] : 0.6 * radius[i] - 1.5);
          if (d < bestD) { bestD = d; best = i; }
        }
      }
    }
  }
  return best;
}
const zips = rows(zctaFile).map((r) => {
  const lat = round(r.INTPTLAT), lon = round(r.INTPTLONG);
  return [r.GEOID, lat, lon, nearest(lat, lon)];
});

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({
  source: `US Census Bureau, ${year} Gazetteer Files (places and ZIP Code Tabulation Areas). Public domain.`,
  fields: { places: ["name", "state", "lat", "lon", "rank"], zips: ["zip", "lat", "lon", "nearestPlace"] },
  places, zips,
}));
console.log(`${places.length} places and ${zips.length} ZIP codes written to ${out}`);
