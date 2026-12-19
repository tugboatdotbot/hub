import { test } from "node:test";
import assert from "node:assert/strict";
import { tides } from "../src/core/public-tides.ts";
import type { PublicJSON, PublicQuery, PublicSource } from "../src/core/public-types.ts";

// Synthetic inventory and predictions. No network, model or home.
const base = "https://api.tidesandcurrents.noaa.gov";
const directory = base + "/mdapi/prod/webapi/stations";
const now = Date.parse("2026-12-31T23:00:00Z");
const bay = { id: "8000001", name: "MOON BAY", state: "MA" };
const inventory = [
  { id: "8000002", name: "Moon Bay Bridge", state: "OR" },
  { id: "8000003", name: "Full Moon Bay", state: "WA" },
  { id: "8000004", name: "Moon Bay", state: "ME" },
  { id: "8000005", name: "Moon Bayou", state: "MA" },
  bay,
];
const rows = [
  { type: "L", t: "2026-12-31 23:00", v: "0" },
  { type: "H", t: "2027-01-01 05:05", v: "9.541" },
  { type: "L", t: "2027-01-01 11:15", v: "-0.418" },
  { type: "H", t: "2027-01-01 17:32", v: "10.11" },
];
const eastern = {id:bay.id, state:"MA", timezonecorr:-5, observedst:true};
const query = (place: string, direction: PublicQuery["direction"] = "next") =>
  ({ place, direction, metric: "", topic: "" });
const lookup = (place: string, stations: unknown[] = inventory) =>
  tides.find(query(place), async () => ({ stations }), now);
async function selected(direction: PublicQuery["direction"] = "next") {
  const [s] = await tides.find(query("Moon Bay, Massachusetts", direction), async () => ({ stations: inventory }), now);
  assert.equal(s.id, bay.id);
  return s;
}
function fixture(predictions: unknown = rows, station: unknown = eastern): PublicJSON {
  return async url => url.startsWith(directory + "/") ? {stations: [station]} : {predictions};
}

test("NOAA lookup sends only the fixed inventory request and keeps exact and nearby names distinct", async () => {
  const calls: string[] = [];
  const results = await tides.find(query("Moon Bay", "low"), async url => {
    calls.push(url);
    return {stations: inventory, count: inventory.length};
  }, now);
  assert.deepEqual(calls, [directory + ".json?type=tidepredictions"]);
  assert.deepEqual(tides.hosts, ["api.tidesandcurrents.noaa.gov"]);
  assert.deepEqual(results.map(s => s.params.station), ["Moon Bay, MA", "Moon Bay, ME", "Moon Bay Bridge, OR"]);
  assert.deepEqual(results[0], {
    id: bay.id, family: "tides", publisher: "NOAA CO-OPS",
    title: "Low tide · Moon Bay, MA (8000001)",
    url: "https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=8000001",
    params: { station: "Moon Bay, MA", direction: "low" },
  });
  assert.ok(results.every(s => tides.valid(JSON.parse(JSON.stringify(s)))));
});

test("state abbreviation and state name narrow the results without guessing a different state", async () => {
  for (const place of ["moon bay, or", "Moon Bay Oregon"]) {
    assert.deepEqual((await lookup(place)).map(s => s.id), ["8000002"]);
  }
  assert.deepEqual(await lookup("Moon Bay, HI"), []);
  assert.deepEqual(await lookup("Moon Bayou, ME"), []);
  assert.deepEqual(await lookup("Unknown landmark"), []);
  const ports = [{...bay, name:"Port Washington", state:"NY"}, {...bay, name:"Port Townsend", state:"WA", id:"8000007"}];
  assert.deepEqual((await lookup("Port Washington", ports)).map(s => s.id), [bay.id]);
  assert.deepEqual((await lookup("Port, Washington", ports)).map(s => s.id), ["8000007"]);
  assert.equal((await lookup("O’Brien", [{...bay, name:"O'Brien Wharf"}]))[0].id, bay.id);
  assert.equal((await lookup("Moon Bay", [{...bay, id:"TEC0010"}]))[0].id, "TEC0010");
});

test("only bounded unique candidates with valid names and IDs can be proposed", async () => {
  const stations = [null, {...bay, id:"../other"}, {...bay, id:"8001234", name:"Moon Bay <html>"},
    {...bay, state:"http://site"}, bay, bay,
    ...Array.from({length:9}, (_, i) => ({...bay, id:String(8001000+i), name:"Moon Bay " + i}))];
  const list = await lookup("Moon Bay", stations);
  assert.equal(list.length, 5);
  assert.equal(new Set(list.map(s => s.id)).size, 5);
  assert.ok(list.every(s => s.title.length <= 100 && tides.valid(s)));
  let calls = 0;
  assert.deepEqual(await tides.find(query("   "), async () => ++calls, now), []);
  assert.equal(calls, 0);
  for (const bad of [null, {}, {error:{}, stations:inventory}, {stations:[]}, {count:90, stations:inventory}]) {
    await assert.rejects(tides.find(query("Moon Bay"), async () => bad, now));
  }
});

test("invalid saved source metadata cannot initiate a network read", async () => {
  const good = await selected("low");
  let calls = 0;
  for (const change of [
    { family:"city" }, { url:good.url + "&station=8000002" }, { url:"http://example.org" },
    { title:"Another place" }, { publisher:"Private" }, { id:"8000001/../../x" }, {id:"8000002"},
    { params:null }, { params:{...good.params, direction:"high"} }, {params:{...good.params, direction:"later"}},
    { params:{...good.params, station:"Other"} }, {params:{...good.params, endpoint:"extra"}},
  ]) {
    const s = {...good, ...change} as PublicSource;
    assert.equal(tides.valid(s), false);
    await assert.rejects(tides.read(s, async () => ++calls, now));
  }
  assert.equal(calls, 0);
});

test("high/low uses UTC dates through year end, station time, feet and the MLLW datum", async () => {
  const calls: string[] = [];
  const low = await tides.read(await selected("low"), async url => {
    calls.push(url);
    return fixture()(url);
  }, now);
  assert.equal(calls.length, 2);
  assert.ok(calls.includes(directory + "/" + bay.id + ".json"));
  const u = new URL(calls.find(x => x.includes("datagetter"))!);
  assert.equal(u.origin + u.pathname, base + "/api/prod/datagetter");
  assert.deepEqual(Object.fromEntries(u.searchParams), {
    product:"predictions", application:"TugboatHub", begin_date:"20261231", end_date:"20270102",
    datum:"MLLW", station:bay.id, time_zone:"gmt", units:"english", interval:"hilo", format:"json",
  });
  assert.deepEqual(low, {
    lines:[{name:"Next low tide", value:"Jan 1, 6:15 AM EST · -0.42 ft MLLW"}],
    expiresAt:Date.parse("2027-01-01T11:15:00Z"),
  });
  const high = await tides.read(await selected("high"), fixture(), now);
  assert.equal(high.lines[0].value, "Jan 1, 12:05 AM EST · 9.54 ft MLLW");
  assert.equal(high.expiresAt, Date.parse("2027-01-01T05:05Z"));
});

test("next returns each direction once in time order and expires exactly at the first event", async () => {
  const s = await selected();
  const result = await tides.read(s, fixture([...rows].reverse()), now);
  assert.deepEqual(result.lines.map(l => l.name), ["Next high tide", "Next low tide"]);
  assert.equal(result.expiresAt, Date.parse("2027-01-01T05:05Z"));
  const after = await tides.read(s, fixture(), result.expiresAt!);
  assert.deepEqual(after.lines.map(l => l.name), ["Next low tide", "Next high tide"]);
  assert.equal(after.expiresAt, Date.parse("2027-01-01T11:15Z"));
  assert.ok(!("observedAt" in result));
});

test("UTC instants keep repeated local times and spring transitions unambiguous", async () => {
  const s = await selected();
  for (const [month, start, first, second] of [
    ["2026-11-01", "05", "1:30 AM EDT", "1:30 AM EST"],
    ["2026-03-08", "06", "1:30 AM EST", "3:30 AM EDT"],
  ]) {
    const events = [
      {t:month+" "+start+":30", v:"8", type:"H"},
      {t:month+" 0"+(Number(start)+1)+":30", v:"3", type:"L"},
    ];
    const result = await tides.read(s, fixture(events), Date.parse(month+"T00:00Z"));
    assert.ok(result.lines[0].value.includes(first));
    assert.ok(result.lines[1].value.includes(second));
    assert.equal(result.expiresAt, Date.parse(month + "T" + start + ":30Z"));
  }
});

test("a fixed-offset station uses its own offset, unknown daylight rules show UTC", async () => {
  const s = await selected("high");
  const local = await tides.read(s, fixture(rows, {...eastern, timezonecorr:-10, observedst:false}), now);
  assert.match(local.lines[0].value, /Dec 31, 7:05 PM GMT-10/);
  const unknown = await tides.read(s, fixture(rows, {id:s.id, timezonecorr:-5}), now);
  assert.match(unknown.lines[0].value, /Jan 1, 5:05 AM UTC/);
});

test("never substitute a past, malformed, conflicting or wrong-direction prediction", async () => {
  const low = await selected("low");
  for (const data of [undefined, null, [], [rows[0],rows[1]], [rows[2],rows[2]],
    [{...rows[2], t:"2026-12-32 08:00"}], [{...rows[2], t:"2027-01-01 24:00"}],
    [{...rows[2], t:"2027-03-01 06:00"}], [{...rows[2], type:"?"},rows[2]],
    ...["", " ", "-999", "NaN", "4 ft", null].map(v => [{...rows[2], v}])]) {
    await assert.rejects(tides.read(low, async url => url.includes("/stations/") ? {stations:[eastern]} : {predictions:data}, now));
  }
  await assert.rejects(tides.read(low, fixture(rows, {...eastern,id:"8000002"}), now));
  await assert.rejects(tides.read(low, async () => ({error:{},predictions:rows}), now));
  await assert.rejects(tides.read(low, async () => {throw Error("service unavailable");}, now));
});
