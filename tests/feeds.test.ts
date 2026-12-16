// Offline contract checks. Use a fresh in-memory brain, a controlled clock and synthetic replies only.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { openDatabase, setKV } from "../src/core/db.ts";
import { Feeds, FEED_SPECS, FEED_VERSION, type FeedInput } from "../src/core/feeds.ts";
import { sourceJobs } from "../src/core/feed-sources.ts";
import { computeContext } from "../src/core/signals.ts";
import { DEFAULT_SETTINGS } from "../src/core/settings.ts";
import { parseHourly } from "../src/core/weather.ts";

const t = new Date(2026, 5, 10, 12).getTime();
const minute = 60_000;
const input = (change: Partial<FeedInput> = {}): FeedInput => ({
  now: t, signals: {}, weatherError: null, spaceError: null, calendarCount: 0,
  eventCount: 0, calendarFailed: false, sampleTown: false, ...change,
});
const reply = (body: unknown, status = 200) => Response.json(body, { status });
const state = (id: string, value: string, unit?: string) =>
  reply({ entity_id: id, state: value, attributes: { friendly_name: "hidden", unit_of_measurement: unit } });
const option = (data: object) => JSON.stringify({ enabled: true, version: 1, ...data });
const home = (options: object) => ({
  MEADOW_FEEDS_HA: option({ origin: "https://example.local:8123", ...options }), MEADOW_FEEDS_HA_TOKEN: "synthetic.blind.test",
});
const exampleAir = option({ latitude: 52.5123, longitude: 13.4567 });
const airData = (at: number, value: unknown) => reply({
  current_units: { time: "unixtime", us_aqi: "USAQI" }, current: { time: at / 1000, us_aqi: value },
});

function setup(ctx: TestContext, env: NodeJS.ProcessEnv = {}, fetcher: typeof fetch = async () => reply({}), flags: string[] = []) {
  // Do not inherit operator options, even on a configured host. This also exercises the normal start path.
  ctx.mock.property(process, "env", env);
  ctx.mock.property(process, "argv", ["node", "test-brain", ...flags]);
  ctx.mock.timers.enable({ apis: ["Date", "setInterval"], now: t });
  const network = ctx.mock.method(globalThis, "fetch", fetcher);
  const db = openDatabase(":memory:");
  const changed = ctx.mock.fn();
  const feeds = new Feeds(db, changed);
  ctx.after(() => { feeds.stop(); db.close(); });
  return { db, changed, feeds, network, read: (now = Date.now()) => feeds.snapshot(input({ now })) };
}

test("v1 always returns all seven stable IDs and fields, including on a blank offline wall", async ctx => {
  const { feeds, network, changed, read } = setup(ctx);
  const ids = ["weather", "space", "daylight", "calendar", "lights", "indoor", "air"];
  assert.equal(FEED_VERSION, 1);
  assert.deepEqual(Object.keys(FEED_SPECS), ids);
  assert.deepEqual(Object.keys(read()), ids);
  feeds.start();
  feeds.start();
  ctx.mock.timers.tick(24 * 60 * minute);
  await flush();
  assert.equal(network.mock.callCount(), 0);
  assert.equal(changed.mock.callCount(), 0);
  for (const [id, spec] of Object.entries(FEED_SPECS)) {
    const r = read()[id];
    assert.equal(spec.version, 1);
    assert.ok(Object.isFrozen(spec.fields) && spec.refreshMs <= spec.staleMs && spec.staleMs < spec.expireMs);
    assert.deepEqual(r, { id, name: spec.name, status: "missing", asOf: null, summary: r.summary,
      values: Object.fromEntries(Object.keys(spec.fields).map(k => [k, null])) });
  }
});

test("the existing weather, daylight and space pipeline supplies normalized data without a second fetch", ctx => {
  const { db, feeds, network } = setup(ctx);
  const periods = [0, 1, 2].map(i => ({
    startTime: new Date(t + i * 60 * minute).toISOString(), endTime: new Date(t + (i + 1) * 60 * minute).toISOString(),
    temperature: i ? 17 : 68, temperatureUnit: i ? "C" : "F", probabilityOfPrecipitation: { value: i ? 0 : 55 },
    shortForecast: "hidden", isDaytime: true,
  }));
  const { lat, lon } = DEFAULT_SETTINGS.town;
  setKV(db, "weather.last", parseHourly({ properties: { periods } }, lat, lon, t));
  setKV(db, "space.last", { fetchedAt: t, kp: 3.4, kpPeak: 5, windKms: null, bz: null });
  const { signals } = computeContext(db, DEFAULT_SETTINGS, new Map(), t);
  const x = feeds.snapshot(input({ signals, sampleTown: true }));
  assert.equal(x.weather.status, "sample");
  assert.deepEqual(x.weather.values, { tempC: 20, rainPct: 55 });
  assert.equal(x.daylight.status, "sample");
  assert.equal(x.daylight.values.sunset, signals["daylight.today"].data.sunset);
  assert.equal(x.space.status, "fresh");
  assert.deepEqual(x.space.values, { kp: 3.4 });
  assert.doesNotMatch(JSON.stringify(x), /hidden|latitude|longitude|Washington/);
  assert.deepEqual(feeds.snapshot(input({ now: t + 60 * minute })).weather.values, { tempC: 17, rainPct: 0 });
  assert.equal(network.mock.callCount(), 0);
});

test("weather distinguishes unknown rain, stale, failed, expired, different town and a future forecast", ctx => {
  const { db, feeds } = setup(ctx);
  setKV(db, "weather.last", { lat: 1, lon: 2, fetchedAt: t, hours: [
    { start: t, end: t + 240 * minute, temp: 32, unit: "F", pop: null },
  ] });
  const weather = (age: number, weatherError: string | null = null) => feeds.snapshot(input({ now: t + age, weatherError })).weather;
  assert.deepEqual(weather(0).values, { tempC: 0, rainPct: null });
  assert.equal(weather(0).status, "fresh");
  assert.equal(weather(0, "hidden").status, "stale");
  assert.equal(weather(90 * minute).status, "stale");
  assert.equal(weather(180 * minute).status, "missing");
  assert.equal(weather(180 * minute, "hidden").status, "error");
  assert.equal(weather(180 * minute, "hidden").values.tempC, null);
  assert.equal(weather(-1).status, "missing");
  setKV(db, "settings", { town: { lat: 3, lon: 4 } });
  assert.equal(weather(0).status, "missing");
});

test("errors never expose provider text or carry expired space readings forward", ctx => {
  const { db, feeds } = setup(ctx);
  const signals = { "space.weather": { data: { kp: 7, asOf: t, detail: "hidden" } } };
  const space = (age: number, spaceError: string | null = null) => feeds.snapshot(input({ signals, now: t + age, spaceError })).space;
  assert.equal(space(0, "hidden").status, "stale");
  assert.equal(space(60 * minute).status, "stale");
  assert.deepEqual(space(360 * minute).values, { kp: null });
  assert.equal(space(-1).status, "missing");
  assert.doesNotMatch(JSON.stringify(space(360 * minute, "hidden")), /hidden/);
  signals["space.weather"].data.kp = 15;
  assert.equal(space(0).status, "error");
  db.prepare("INSERT INTO kv VALUES (?, ?)").run("weather.last", "broken");
  const x = feeds.snapshot(input({ eventCount: 4, calendarCount: 2 }));
  assert.equal(x.weather.status, "error");
  assert.deepEqual(x.calendar.values, { count: 4 });
});

test("calendar distinguishes an empty day from disabled or failed links, without event content", ctx => {
  const { feeds } = setup(ctx);
  const signals = { "calendar.today": { data: { title: "hidden", events: ["hidden"], link: "hidden" } } };
  const cal = (calendarCount: number, eventCount: number, calendarFailed = false) =>
    feeds.snapshot(input({ signals, eventCount, calendarCount, calendarFailed })).calendar;
  assert.equal(cal(0, 4).status, "missing");
  assert.equal(cal(1, 0).status, "fresh");
  assert.equal(cal(1, 0).values.count, 0);
  assert.equal(cal(2, 2, true).status, "error");
  assert.equal(cal(1, 0, true).values.count, null);
  assert.equal(cal(1, -1).status, "error");
  assert.deepEqual(cal(2, 3).values, { count: 3 });
  assert.doesNotMatch(JSON.stringify(cal(2, 3)), /hidden/);
});

test("daylight follows the local day and never replays yesterday's times", ctx => {
  const { feeds } = setup(ctx);
  const [sunrise, sunset] = [t - 6 * 60 * minute, t + 6 * 60 * minute];
  const signals = { "daylight.today": { data: { sunrise, sunset, title: "hidden" } } };
  const day = (now: number) => feeds.snapshot(input({ signals, now })).daylight;
  assert.deepEqual(day(sunrise).values, { sunrise, sunset, isDay: true });
  assert.equal(day(sunset).values.isDay, false);
  assert.equal(day(t + 24 * 60 * minute).status, "missing");
  assert.doesNotMatch(day(t).summary, /hidden/);
});

test("only selected GETs run, one set per brain even when many views request snapshots", async ctx => {
  const env = home({ lights: ["light.test_a", "light.test_b", "light.test_c", "light.test_a"],
    temperature: "sensor.example_t", humidity: "sensor.example_h", usAqi: "sensor.example_us" });
  const replies: Record<string, [string, string?]> = {
    "light.test_a": ["on"], "light.test_b": ["off"], "light.test_c": ["unavailable"],
    "sensor.example_t": ["71.6", "°F"], "sensor.example_h": ["0", "%"], "sensor.example_us": ["45", "US AQI"],
  };
  const { feeds, changed, read, network, db } = setup(ctx, env, async url => {
    const id = String(url).split("/").at(-1)!;
    return state(id, ...replies[id]);
  });
  const before = db.prepare("SELECT total_changes() n").get();
  assert.equal(read().indoor.status, "missing");
  assert.equal(network.mock.callCount(), 0);
  feeds.start();
  feeds.start();
  await flush();
  const data = read();
  assert.deepEqual(data.lights.values, { on: 1, off: 1, unknown: 1, total: 3 });
  assert.deepEqual(data.indoor.values, { tempC: 22, humidityPct: 0 });
  assert.deepEqual(data.air.values, { aqi: 45 });
  assert.equal(data.lights.status, "fresh");
  assert.equal(data.indoor.asOf, t);
  assert.ok(changed.mock.callCount() > 0);
  assert.doesNotMatch(JSON.stringify(data), /example|synthetic|hidden|light\.test|sensor\.|https|Bearer/);
  assert.deepEqual(db.prepare("SELECT total_changes() n").get(), before);
  data.lights.values.on = 999;
  for (let i = 0; i < 20; i++) assert.equal(read().lights.values.on, 1);
  assert.equal(network.mock.callCount(), 6);
  const paths = [];
  for (const { arguments: [url, init] } of network.mock.calls) {
    assert.equal(init?.method, "GET");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.body, undefined);
    assert.ok(init?.signal instanceof AbortSignal);
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer " + env.MEADOW_FEEDS_HA_TOKEN);
    paths.push(String(url));
  }
  assert.deepEqual(paths.sort(), Object.keys(replies).map(id => "https://example.local:8123/api/states/" + id).sort());
  ctx.mock.timers.tick(30_000);
  await flush();
  assert.equal(network.mock.callCount(), 11); // Slower AQI schedule
  assert.equal(read().indoor.asOf, t + 30_000);
  assert.equal(read().air.asOf, t);
  feeds.stop();
  assert.equal(read().lights.status, "missing");
  ctx.mock.timers.tick(60 * minute);
  await flush();
  assert.equal(network.mock.callCount(), 11);
});

test("invalid configuration, public hosts, unapproved protocols and arbitrary paths cannot start reads", async () => {
  let attempts = 0;
  const never = async () => { attempts++; return reply({}); };
  const invalid = [
    {}, { MEADOW_FEEDS_HA_TOKEN: "unused" }, { MEADOW_FEEDS_HA: "{" }, { MEADOW_FEEDS_AIR: "true" },
    { MEADOW_FEEDS_HA: option({ origin: "https://example.local", lights: ["light.a"] }) },
    ...["https://example.org", "https://example.local/path", "https://u:p@example.local", "https://example.local?q=1",
      "https://example.local#id", "http://10.1.1.1", "http://169.254.169.254", "file:///tmp/example",
      "https://example.local.evil.invalid", "http://[::1]:9999"].map(origin => home({ origin, lights: ["light.a"] })),
    ...[{ version: 2 }, { enabled: false }, { command: "on" }, { lights: ["light.a", "switch.b"] },
      { lights: ["light.a/../other"] }, { lights: Array(17).fill("light.a") }, { temperature: "sensor.a?query" },
      { humidity: "binary_sensor.c" }, { humidity: "sensor.x", usAqi: "sensor.x" }]
      .map(change => home({ lights: ["light.a"], ...change })),
    { MEADOW_FEEDS_AIR: option({ latitude: 0, longitude: 181 }) },
    { MEADOW_FEEDS_AIR: option({ latitude: 1 }) },
    { MEADOW_FEEDS_AIR: option({ latitude: 1, longitude: 2, url: "https://example.org" }) },
  ];
  for (const config of invalid) {
    for (const job of sourceJobs(config, never)) assert.equal(job.read, null);
  }
  assert.equal(attempts, 0);
  const allowed = home({ origin: "http://192.168.1.2:8123", allowHttp: true, lights: ["light.test"] });
  assert.equal(typeof sourceJobs(allowed, never)[0].read, "function");
});

test("offline and sample runs ignore even valid live opt-ins and identify local samples", async ctx => {
  const { feeds, network, db } = setup(ctx, home({ lights: ["light.test"] }), undefined, ["--no-weather"]);
  feeds.start();
  assert.equal(network.mock.callCount(), 0);
  feeds.stop();
  process.argv.splice(2, 1, "--test", "--weather-sample", "dry", "--space-sample", "calm", "--calendar-sample");
  setKV(db, "weather.last", { lat: 1, lon: 2, fetchedAt: t, hours: [{ start: t, end: t + minute, temp: 10, unit: "C", pop: 0 }] });
  setKV(db, "space.last", { fetchedAt: t, kp: 1.7 });
  feeds.start();
  await flush();
  assert.equal(network.mock.callCount(), 0);
  const data = feeds.snapshot(input({ calendarCount: 1, eventCount: 0 }));
  for (const id of ["weather", "space", "calendar"]) assert.equal(data[id].status, "sample");
  assert.equal(data.lights.status, "missing");
});

test("loss of transport marks data stale immediately, hides expired values, then recovers", async ctx => {
  let online = false;
  const { feeds, read } = setup(ctx, home({ lights: ["light.a"] }), async () => {
    if (!online) throw new Error("hidden connection details");
    return state("light.a", "off");
  });
  feeds.start();
  await flush();
  assert.equal(read().lights.status, "error");
  assert.doesNotMatch(JSON.stringify(read()), /hidden|example|synthetic/);
  const next = async () => { ctx.mock.timers.tick(30_000); await flush(); return read().lights; };
  online = true;
  assert.equal((await next()).status, "fresh");
  assert.equal(read().lights.values.on, 0);
  assert.equal(read(t + 75_000).lights.status, "stale");
  online = false;
  const stale = await next();
  assert.equal(stale.status, "stale");
  assert.equal(stale.asOf, t + 30_000);
  const expired = await next();
  assert.equal(expired.status, "error");
  assert.equal(expired.values.on, null);
  assert.equal(expired.asOf, null);
  online = true;
  assert.equal((await next()).status, "fresh");
});

test("an explicit unavailable state never becomes off, and denied access drops prior readings immediately", async ctx => {
  const replies = [state("light.a", "on"), state("light.a", "unavailable"), state("light.a", "on"), reply({ error: "hidden" }, 401)];
  const { feeds, read } = setup(ctx, home({ lights: ["light.a"] }), async () => replies.shift()!);
  feeds.start();
  await flush();
  assert.equal(read().lights.values.on, 1);
  const next = async () => { ctx.mock.timers.tick(30_000); await flush(); return read().lights; };
  const down = await next();
  assert.equal(down.status, "missing");
  assert.deepEqual(down.values, { on: null, off: null, total: 1, unknown: 1 });
  assert.equal((await next()).values.on, 1);
  const denied = await next();
  assert.equal(denied.status, "error");
  assert.equal(denied.values.on, null);
  assert.doesNotMatch(JSON.stringify(denied), /hidden/);
});

test("slow sources do not overlap, and stopped readers cannot publish into a restarted brain", async ctx => {
  const pending = Promise.withResolvers<Response>();
  const { feeds, network, changed, read } = setup(ctx, home({ lights: ["light.a"] }), () => pending.promise);
  feeds.start();
  ctx.mock.timers.tick(5 * minute);
  assert.equal(network.mock.callCount(), 1);
  const signal = network.mock.calls[0].arguments[1]?.signal;
  feeds.stop();
  assert.equal(signal?.aborted, true);
  network.mock.mockImplementation(async () => state("light.a", "off"));
  feeds.start();
  await flush();
  assert.equal(read().lights.values.on, 0);
  pending.resolve(state("light.a", "on"));
  await flush();
  assert.equal(changed.mock.callCount(), 1);
  assert.equal(read().lights.values.on, 0);
});

test("only supported physical units and entity IDs can supply sensor readings", async ctx => {
  let broken = false;
  const { feeds, read } = setup(ctx, home({ temperature: "sensor.t", humidity: "sensor.h", usAqi: "sensor.air" }), async url => {
    const id = String(url).split("/").at(-1)!;
    if (id === "sensor.air") return state(id, "12", "µg/m³");
    if (id === "sensor.h") return state(id, "101", "%");
    return broken ? state("sensor.wrong", "26", "°C") : state(id, "21.6", "°C");
  });
  feeds.start();
  await flush();
  assert.equal(read().air.status, "error");
  assert.deepEqual(read().indoor.values, { tempC: 21.6, humidityPct: null });
  broken = true;
  ctx.mock.timers.tick(30_000);
  await flush();
  assert.equal(read().indoor.status, "error");
  assert.equal(read().indoor.values.tempC, null);
});

test("public US AQI only sends the explicitly selected coarse location with no authorization", async ctx => {
  const env = { ...home({ lights: ["light.a"] }), MEADOW_FEEDS_AIR: exampleAir };
  const { feeds, network, read, db } = setup(ctx, env, async url =>
    String(url).includes("open-meteo.com") ? airData(t - 45 * minute, 42) : state("light.a", "off"));
  setKV(db, "settings", { town: { lat: 0, lon: 0, name: "hidden" } });
  feeds.start();
  await flush();
  assert.equal(network.mock.callCount(), 2);
  const call = network.mock.calls.find(c => String(c.arguments[0]).includes("open-meteo.com"))!;
  const [url, init] = call.arguments;
  assert.equal(String(url), "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=52.5&longitude=13.5&current=us_aqi&timeformat=unixtime");
  assert.equal(init?.method, "GET");
  assert.equal(new Headers(init?.headers).has("authorization"), false);
  assert.equal(read().air.asOf, t - 45 * minute);
  assert.equal(read().air.values.aqi, 42);
  assert.match(read().air.summary, /estimate.*CAMS ENSEMBLE.*Open-Meteo/);
  assert.equal(read(t + 45 * minute).air.status, "stale");
  assert.equal(read(t + 135 * minute).air.status, "missing");
  assert.doesNotMatch(JSON.stringify(read()), /hidden|52\.5|13\.5|example|synthetic/);
});

test("conflicting air readers refuse both, without falling back to a public location lookup", async ctx => {
  const { feeds, network, read } = setup(ctx, { ...home({ usAqi: "sensor.us" }), MEADOW_FEEDS_AIR: exampleAir });
  feeds.start();
  await flush();
  assert.equal(read().air.status, "error");
  assert.equal(network.mock.callCount(), 0);
});

test("invalid or oversized provider bodies and future or missing AQI readings are rejected", async () => {
  for (const res of [
    reply({ error: "hidden" }, 403), new Response("<html>login</html>"), new Response("x".repeat(65537), { headers: { "content-type": "application/json" } }),
    reply({ current: { us_aqi: 12, time: t / 1000 } }), airData(t + minute, 25), airData(t, null), airData(t, -1),
    airData(t, 501), airData(t, "0"), new Response("{", { headers: { "content-type": "application/json" } }),
  ]) {
    const [job] = sourceJobs({ MEADOW_FEEDS_AIR: exampleAir }, async () => res);
    assert.equal(await job.read!(new AbortController().signal, t), "error");
  }
});

test("a timed-out light does not block the rest of the house or the public feed", async ctx => {
  const env = { ...home({ lights: ["light.quick", "light.slow"], temperature: "sensor.t" }), MEADOW_FEEDS_AIR: exampleAir };
  const timeout = new AbortController();
  const deadlines = ctx.mock.method(AbortSignal, "timeout", () => timeout.signal);
  const { feeds, read } = setup(ctx, env, async (url, init) => {
    if (String(url).endsWith("/light.slow")) {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("hidden slow sensor")), { once: true });
      });
    }
    if (String(url).endsWith("/light.quick")) return state("light.quick", "on");
    if (String(url).endsWith("/sensor.t")) return state("sensor.t", "68", "F");
    return airData(t, 0);
  });
  feeds.start();
  await flush();
  assert.equal(read().air.values.aqi, 0);
  assert.equal(read().indoor.values.tempC, 20);
  assert.equal(read().lights.status, "missing");
  assert.equal(deadlines.mock.calls[0].arguments[0], 5000);
  timeout.abort();
  await flush();
  assert.deepEqual(read().lights.values, { on: 1, off: 0, unknown: 1, total: 2 });
  assert.doesNotMatch(JSON.stringify(read()), /hidden|slow|quick/);
});
