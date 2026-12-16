// Offline prototype. Only the brain knows the room mapping or sees raw Home Assistant replies.
// The host supplies a bounded, read-only lookup for one configured entity. No transport is enabled here.
export type LightingRoom = { name: string; lights: readonly string[]; motion?: string };
type Reply = { status: number; body?: unknown };
export type ReadState = (entity: string) => Promise<Reply>; // reject on timeout or lost connection
type State = "on" | "off" | "unavailable" | "unknown";
type RoomStatus = {
  name: string;
  lights: Record<State, number>;
  motionSensor: "available" | "unavailable" | "unknown" | null;
};

export type LightingStatus =
  | { source: "pending"; checkedAt: null; rooms: [] }
  | { source: "offline" | "unknown" | "stale"; checkedAt: number; rooms: [] }
  | { source: "online"; checkedAt: number; rooms: RoomStatus[] };

function stateOf(id: string, reply: Reply): State | null {
  const body = reply.body;
  if (reply.status !== 200 || !body || typeof body !== "object" ||
      !("entity_id" in body) || body.entity_id !== id || !("state" in body)) return null;
  const state = body.state;
  return state === "on" || state === "off" || state === "unavailable" || state === "unknown" ? state : null;
}

/** One poll per brain. Pass the time the poll began. Only explicitly selected lights and sensors are read. */
export async function readLighting(rooms: readonly LightingRoom[], read: ReadState, checkedAt: number): Promise<LightingStatus> {
  const ids = new Set<string>();
  for (const { lights, motion } of rooms) {
    if (!lights.length || lights.some(id => !/^light\.[a-z0-9_]+$/.test(id)) ||
        (motion !== undefined && !/^binary_sensor\.[a-z0-9_]+$/.test(motion))) {
      throw new Error("Check the configured lights and motion sensors.");
    }
    for (const id of lights) ids.add(id);
    if (motion) ids.add(motion);
  }
  if (!ids.size) throw new Error("Choose at least one room.");

  const states = new Map<string, State>();
  let answered = false;
  await Promise.all([...ids].map(async id => {
    let reply: Reply;
    try { reply = await read(id); }
    catch { return; } // No response. Keep provider errors out of the snapshot.
    answered = true;
    const state = stateOf(id, reply);
    if (state !== null) states.set(id, state);
  }));
  if (!states.size) return { source: answered ? "unknown" : "offline", checkedAt, rooms: [] };

  const summaries = rooms.map(({ name, lights, motion }): RoomStatus => {
    const counts = { on: 0, off: 0, unavailable: 0, unknown: 0 };
    for (const id of new Set(lights)) counts[states.get(id) ?? "unknown"]++;
    // Both "on" and "off" mean the sensor is reporting. Never send occupancy to a screen.
    const sensor = motion ? (states.get(motion) ?? "unknown") : null;
    return { name, lights: counts, motionSensor: sensor === "on" || sensor === "off" ? "available" : sensor };
  });
  return { source: "online", checkedAt, rooms: summaries };
}

/** For a future shared snapshot. With a proposed 30 s poll, discard values after two missed polls. */
export function lightingAt(last: LightingStatus | null, now: number): LightingStatus {
  if (!last || last.checkedAt === null) return { source: "pending", checkedAt: null, rooms: [] };
  const age = now - last.checkedAt;
  if (!Number.isFinite(age) || age < 0 || age >= 60_000) return { source: "stale", checkedAt: last.checkedAt, rooms: [] };
  return last;
}
