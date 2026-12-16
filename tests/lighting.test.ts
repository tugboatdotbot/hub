// Synthetic Home Assistant responses only. No network, household settings, or database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lightingAt, readLighting } from "../src/core/lighting.ts";

const t = 1_800_000_000_000;
const rooms = [{ name: "Studio", lights: ["light.a", "light.b"], motion: "binary_sensor.c" }];
const reply = (entity_id: string, state: string) => ({
  status: 200, body: { entity_id, state, attributes: { friendly_name: "private" }, last_changed: "2020-01-01" },
});
const lost = async () => { throw new Error("private connection details"); };

test("one lookup per selected entity, even with overlapping rooms and duplicate lights", async () => {
  const ids: string[] = [];
  const second = { name: "Porch", lights: ["light.a", "light.a"] };
  const data = await readLighting([...rooms, second], async id => {
    ids.push(id);
    return reply(id, id === "light.b" ? "off" : "on");
  }, t);
  assert.deepEqual(ids.sort(), ["binary_sensor.c", "light.a", "light.b"]);
  assert.deepEqual(data, { source: "online", checkedAt: t, rooms: [
    { name: "Studio", lights: { on: 1, off: 1, unknown: 0, unavailable: 0 }, motionSensor: "available" },
    { name: "Porch", lights: { on: 1, off: 0, unknown: 0, unavailable: 0 }, motionSensor: null },
  ] });
});

test("a motion change reveals no occupancy or provider metadata", async () => {
  const read = (sensor: string) => readLighting(rooms, async id => reply(id, id.startsWith("light.") ? "off" : sensor), t);
  assert.deepEqual(await read("on"), await read("off"));
});

test("Home Assistant can be online while the radio and every light are unavailable", async () => {
  const data = await readLighting(rooms, async id => reply(id, "unavailable"), t);
  assert.deepEqual(data, { source: "online", checkedAt: t, rooms: [
    { name: "Studio", lights: { on: 0, off: 0, unknown: 0, unavailable: 2 }, motionSensor: "unavailable" },
  ] });
});

test("partial replies never turn an unknown light into an off light", async () => {
  for (const missing of [lost, async () => ({ status: 404 }), async () => ({ status: 200 }),
      async () => reply("light.wrong", "off"), async () => reply("light.b", "unknown"), async () => reply("light.b", "bad")]) {
    const data = await readLighting(rooms, async id => id === "light.a" ? reply(id, "on") : missing(), t);
    assert.deepEqual(data.rooms, [
      { name: "Studio", lights: { on: 1, off: 0, unknown: 1, unavailable: 0 }, motionSensor: "unknown" },
    ]);
  }
});

test("loss of connection, refused access and recovery are distinct", async () => {
  assert.deepEqual(await readLighting(rooms, lost, t), { source: "offline", checkedAt: t, rooms: [] });
  for (const status of [401, 403, 404, 503]) {
    assert.deepEqual(await readLighting(rooms, async () => ({ status }), t), { source: "unknown", checkedAt: t, rooms: [] });
  }
  const recovered = await readLighting(rooms, async id => reply(id, "off"), t + 30_000);
  assert.equal(recovered.source, "online");
  assert.equal(recovered.rooms[0].lights.off, 2);
});

test("a login page or mismatched reply cannot confirm a connection to Home Assistant", async () => {
  for (const bad of [{ status: 200, body: "<html>Sign in</html>" }, reply("light.other", "on")]) {
    assert.deepEqual(await readLighting(rooms, async () => bad, t), { source: "unknown", checkedAt: t, rooms: [] });
  }
  const data = await readLighting(rooms, async id => reply(id, "unknown"), t);
  assert.equal(data.source, "online");
  assert.equal(data.rooms[0].lights.unknown, 2);
});

test("startup, missed polls, and clock reversal cannot display old values as current", async () => {
  assert.deepEqual(lightingAt(null, t), { source: "pending", checkedAt: null, rooms: [] });
  const good = await readLighting(rooms, async id => reply(id, "on"), t);
  assert.deepEqual(lightingAt(good, t + 59_999), good);
  for (const now of [t + 60_000, t - 1]) {
    assert.deepEqual(lightingAt(good, now), { source: "stale", checkedAt: t, rooms: [] });
  }
});

test("reject an invalid selection before reading any entities", async () => {
  let calls = 0;
  for (const invalid of [{ lights: [] }, { lights: ["switch.x"] }, { lights: ["light.a/extra"] }, { motion: "camera.x" }]) {
    await assert.rejects(readLighting([...rooms, { ...rooms[0], ...invalid }], async () => {
      calls++;
      return { status: 200 };
    }, t), /configured lights/);
  }
  assert.equal(calls, 0);
});
