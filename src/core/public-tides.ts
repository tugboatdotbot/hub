// NOAA CO-OPS metadata and Data API. Search the public directory locally.
// Only the selected station ID and date range are needed for a refresh.
import type { PublicAdapter, PublicJSON, PublicQuery, PublicSource } from "./public-types.ts";

const host = "api.tidesandcurrents.noaa.gov";
const stations = "https://" + host + "/mdapi/prod/webapi/stations";
const publisher = "NOAA CO-OPS";
const day = 86_400_000;
const badData = () => new Error("NOAA tide predictions are unavailable for this station.");
const object = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === "object" && !Array.isArray(x);

function stationId(id: unknown): id is string {
  return typeof id === "string" && /^(?:\d{7}|(?:TEC|TPT|TWC)\d{4})$/.test(id);
}
function isDirection(value: unknown): value is PublicQuery["direction"] {
  return value === "high" || value === "low" || value === "next";
}
function label(value: unknown): value is string {
  return typeof value === "string" && value === value.trim() && !/www\.|\.\.|\/\//i.test(value) &&
    /^[\p{L}\d][\p{L}\p{M}\d '&#(),./-]{0,64}$/u.test(value);
}

function source(id: string, station: string, direction: PublicQuery["direction"]): PublicSource {
  const subject = direction === "high" ? "High tide" : direction === "low" ? "Low tide" : "Tides";
  return {
    family: "tides", id, publisher, title: subject + " · " + station + " (" + id + ")",
    url: "https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=" + id,
    params: { station, direction },
  };
}
function valid(s: PublicSource) {
  if (!object(s) || s.family !== "tides" || !stationId(s.id) || !object(s.params) ||
      Object.keys(s.params).length !== 2 || !Object.hasOwn(s.params, "station") || !Object.hasOwn(s.params, "direction")) return false;
  const p = s.params;
  if (!label(p.station) || !isDirection(p.direction)) return false;
  const expected = source(s.id, p.station, p.direction);
  return s.publisher === publisher && s.title === expected.title && s.url === expected.url;
}

const states: Record<string, string> = {
  AK:"alaska", AL:"alabama", AS:"american samoa", CA:"california", CT:"connecticut",
  DC:"district of columbia", DE:"delaware", FL:"florida", FM:"micronesia", GA:"georgia",
  GU:"guam", HI:"hawaii", LA:"louisiana", MA:"massachusetts", MD:"maryland", ME:"maine",
  MS:"mississippi", NC:"north carolina", NH:"new hampshire", NJ:"new jersey", NY:"new york",
  OR:"oregon", PA:"pennsylvania", PR:"puerto rico", RI:"rhode island", SC:"south carolina",
  TX:"texas", VA:"virginia", VI:"virgin islands", WA:"washington",
};
const words = (s: string) => s.normalize("NFD").replace(/[\p{M}’']/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Exact station names first. Keep other plausible stations for the user
// to choose from (e.g. Portland in Maine, Oregon or Texas).
function match(place: string) {
  const query = words(place);
  const qualifier = Object.entries(states).find(([code, name]) =>
    query.endsWith(" " + name) || query.endsWith(" " + code.toLowerCase()));
  const [state, regionName] = qualifier ?? ["", ""];
  const suffix = query.endsWith(" " + regionName) ? regionName : state;
  const town = state ? query.slice(0, -1 - suffix.length) : query;
  return (name: string, region: string, id: string) => {
    if (query === id.toLowerCase()) return 0;
    const full = words(name);
    // "Port Washington" can be the name of a town. Keep such matches ahead
    // of a state search. An explicit comma always constrains the region.
    if (state && !place.includes(",") && (full === query || full.startsWith(query + " "))) return 0;
    if (state && region !== state) return -1;
    if (full === town) return 1;
    if (full.startsWith(town + " ")) return 2;
    return (" " + full + " ").includes(" " + town + " ") ? 3 : -1;
  };
}

async function find(query: PublicQuery, get: PublicJSON) {
  if (typeof query.place !== "string" || query.place.length > 100 || words(query.place).length < 2 ||
      !isDirection(query.direction)) return [];
  const rank = match(query.place);
  const data = await get(stations + ".json?type=tidepredictions");
  if (!object(data) || data.error || !Array.isArray(data.stations) || !data.stations.length ||
      (data.count !== undefined && data.count !== data.stations.length)) throw new Error("NOAA station list unavailable.");
  const found = new Map<string, { rank: number; source: PublicSource }>();
  for (const row of data.stations) {
    if (!object(row) || !stationId(row.id) || typeof row.name !== "string") continue;
    const name = row.name.trim().replace(/ @ /g, " at ");
    if (!label(name)) continue;
    const state = row.state ?? "";
    if (typeof state !== "string" || (state && !/^[A-Z]{2}$/.test(state))) continue;
    const score = rank(name, state, row.id);
    if (score < 0 || found.has(row.id)) continue;
    const display = name === name.toUpperCase() ? name.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()) : name;
    const candidate = source(row.id, display + (state ? ", " + state : ""), query.direction);
    if (valid(candidate)) found.set(row.id, {rank: score, source: candidate});
  }
  const results = [...found.values()].sort((a, b) => a.rank - b.rank || a.source.title.localeCompare(b.source.title));
  const best = results[0]?.rank;
  // Avoid unrelated matches like Boston Neck when Boston is available.
  const choices = best === 0 ? results.filter(r => r.rank === 0) : best < 3 ? results.filter(r => r.rank < 3) : results;
  return choices.slice(0, 5).map(r => r.source);
}

// NOAA gives standard UTC offsets. Use date-aware US zones for stations
// observing daylight saving. Never guess from Hub's location or clock.
function zone(data: unknown, id: string) {
  const station = object(data) && Array.isArray(data.stations) && data.stations.length === 1 && data.stations[0];
  if (!object(station) || station.id !== id) throw badData();
  const offset = station.timezonecorr;
  if (typeof offset !== "number" || !Number.isInteger(offset) || offset < -12 || offset > 14) return "UTC";
  if (station.observedst === false) return "Etc/GMT" + (offset <= 0 ? "+" : "") + (-offset);
  if (station.observedst !== true || typeof station.state !== "string" || !Object.hasOwn(states, station.state)) return "UTC";
  const zones: Record<number, string> = {
    "-5":"America/New_York", "-6":"America/Chicago", "-7":"America/Denver",
    "-8":"America/Los_Angeles", "-9":"America/Anchorage", "-10":"America/Adak",
  };
  return zones[offset] ?? "UTC";
}

const date = (t: number) => new Date(t).toISOString().slice(0, 10).replaceAll("-", "");
function prediction(row: unknown) {
  if (!object(row) || (row.type !== "H" && row.type !== "L") ||
      typeof row.t !== "string" || !/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(row.t) ||
      typeof row.v !== "string" || !/^-?\d{1,2}(?:\.\d+)?$/.test(row.v)) throw badData();
  const iso = row.t.replace(" ", "T") + ":00.000Z";
  const at = Date.parse(iso);
  if (!Number.isFinite(at) || new Date(at).toISOString() !== iso) throw badData();
  return { at, type: row.type, feet: Number(row.v) };
}

export const tides: PublicAdapter = {
  family: "tides", hosts: [host], find, valid,
  async read(s, get, now) {
    if (!valid(s) || !Number.isFinite(now)) throw badData();
    const { id, params: { direction } } = s;
    // All station types support high/low predictions relative to mean
    // lower low water. Compare UTC instants even across repeated hours.
    const args = new URLSearchParams({
      product: "predictions", application: "TugboatHub", begin_date: date(now), end_date: date(now + 2 * day),
      datum: "MLLW", station: id, time_zone: "gmt", units: "english", interval: "hilo", format: "json",
    });
    const [data, meta] = await Promise.all([
      get("https://" + host + "/api/prod/datagetter?" + args),
      get(stations + "/" + id + ".json"),
    ]);
    if (!object(data) || data.error || !Array.isArray(data.predictions) ||
        !data.predictions.length || data.predictions.length > 32) throw badData();
    const events = (data.predictions as unknown[]).map(prediction).sort((a, b) => a.at - b.at);
    if (events.some((e, i) => i > 0 && events[i-1].at === e.at)) throw badData();
    const wanted = new Set(direction === "next" ? ["H", "L"] : [direction === "low" ? "L" : "H"]);
    const chosen = [];
    for (const event of events) {
      if (event.at <= now || event.at > now + 2 * day || !wanted.has(event.type)) continue;
      chosen.push(event);
      wanted.delete(event.type);
    }
    if (!chosen.length) throw badData();
    const clock = new Intl.DateTimeFormat("en-US", {
      timeZone: zone(meta, id), month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
    });
    return {
      lines: chosen.map(e => ({
        name: e.type === "L" ? "Next low tide" : "Next high tide",
        value: clock.format(e.at) + " · " + e.feet.toFixed(2) + " ft MLLW",
      })),
      expiresAt: chosen[0].at,
    };
  },
};
