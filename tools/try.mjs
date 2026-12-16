// A try-out Meadow beside the real one: its own ports, its own data, a sample family. Nothing here touches the
// household's Meadow (ports 8480 and 8481, and its database).
//
//   node tools/try.mjs               start it: the wall at http://127.0.0.1:8490/, phones on port 8491
//   node tools/try.mjs clock 16:00   tell the running try-out "it is 4:00 PM" (24-hour time)
//   node tools/try.mjs clock now     back to the real time
//   node tools/try.mjs fresh         start it with the try-out's data thrown away first
//
// Its data is kept in Meadow's data folder under "try", so stopping and starting keeps what you did.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OS = fileURLToPath(new URL("../src", import.meta.url));
const PORT = 8490, PHONE_PORT = 8491;
const WALL = `http://127.0.0.1:${PORT}`;
const dir = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "Meadow", "try") : join(process.env.HOME ?? ".", ".local", "share", "meadow-try");
const [what, value] = process.argv.slice(2);

/** A request to the try-out's brain, as its own wall page would make it. */
async function ask(method, params = {}, caller = "shell") {
  const page = await fetch(`${WALL}/`).then((r) => r.text());
  const token = /MEADOW_TOKEN = "([^"]+)"/.exec(page)?.[1];
  const r = await fetch(`${WALL}/api/call`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: WALL, "x-meadow-token": token },
    body: JSON.stringify({ method, params, caller }),
  });
  const got = await r.json();
  if (!r.ok) throw new Error(got.error ?? `The try-out said ${r.status}.`);
  return got.result ?? got;
}
const up = () => fetch(`${WALL}/api/registry`).then((r) => r.ok, () => false);

if (what === "clock") {
  if (!(await up())) { console.error("The try-out isn't running. Start it first: node tools/try.mjs"); process.exit(1); }
  if (!value || value === "now") {
    const { offsetMs } = await ask("test.clock", { byMs: 0 });
    await ask("test.clock", { byMs: -offsetMs, tick: true });
    console.log("The try-out is back on the real time.");
  } else {
    if (!/^\d{1,2}:\d{2}$/.test(value)) { console.error('Say a time like 7:00 or 16:00, or "now".'); process.exit(1); }
    await ask("test.clock", { at: value.padStart(5, "0"), tick: true });
    console.log(`In the try-out it is now ${value}.`);
  }
  process.exit(0);
}

if (await up()) { console.log(`The try-out is already running: ${WALL}/`); process.exit(0); }
if (what === "fresh") rmSync(dir, { recursive: true, force: true });
const isNew = !existsSync(join(dir, "meadow.sqlite3"));
mkdirSync(dir, { recursive: true });

const brain = spawn(process.execPath, [join(OS, "core", "run.ts"), "--port", String(PORT), "--lan", "--lan-port", String(PHONE_PORT),
  "--db", join(dir, "meadow.sqlite3"), "--test", "--calendar-sample"], { stdio: "inherit" });
brain.on("exit", (code) => process.exit(code ?? 0));
for (const s of ["SIGINT", "SIGTERM"]) process.once(s, () => brain.kill());

for (let i = 0; i < 80 && !(await up()); i++) await new Promise((r) => setTimeout(r, 250));
if (!(await up())) { console.error("The try-out didn't start. The lines above say why."); brain.kill(); process.exit(1); }

if (isNew) {
  // A sample family, their three sample calendars, a few chores with a week of ticks behind them, and one reward.
  const people = await ask("test.family");
  const [mia, sam, dana, lee] = people;
  await ask("test.calendars", { add: true });
  const chores = "applet:chores";
  const day = (n) => { const d = new Date(Date.now() - n * 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const list = [
    ["homework", { title: "Homework", who: sam.id, repeat: { every: "day" }, stars: 2 }],
    ["cat", { title: "Feed the cat", who: mia.id, repeat: { every: "day" }, stars: 1 }],
    ["table", { title: "Set the table", who: mia.id, repeat: { every: "day" }, stars: 1 }],
    ["room", { title: "Tidy your room", who: sam.id, repeat: { every: "day" }, stars: 2 }],
    ["bins", { title: "Take out the bins", who: lee.id, repeat: { every: "day" } }],
    ["plants", { title: "Water the plants", repeat: { every: "day" } }],
  ];
  for (const [id, data] of list) await ask("records.add", { kind: "chore", id, data }, chores);
  for (let n = 1; n <= 6; n++) {
    for (const [id, data] of list.slice(0, 4)) {
      if ((n + id.length) % 4 === 0) continue; // nobody does everything every day
      await ask("records.add", { kind: "done", id: `${id}-${day(n)}`, data: { chore: id, on: day(n), by: data.who, at: Date.now() - n * 86_400_000, stars: data.stars } }, chores);
    }
  }
  await ask("records.add", { kind: "reward", id: "movie", data: { title: "Movie night", cost: 20 } }, "applet:stars");
  await ask("records.add", { kind: "reward", id: "pool", data: { title: "A trip to the pool", cost: 40 } }, "applet:stars");
  console.log(`\nA sample family is in: ${[mia, sam, dana, lee].map((p) => p.name).join(", ")}.`);
}
console.log(`\nThe try-out wall: ${WALL}/   (its data: ${dir})`);
console.log("A phone: touch the painting, then Connect a phone, and scan the code.");
console.log("Move its clock: node tools/try.mjs clock 16:00   (and: clock now)");
