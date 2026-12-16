// node tools/try-morning.mjs [--no-calendar] [--no-weather]
// A disposable Monday morning. Uses a free loopback port and the saved painting.
import { setTimeout as wait } from "node:timers/promises";
import { startBrain } from "../tests/harness.mjs";

export async function sampleMorning(call, calendar = true) {
  await call("test.clock", { day: "2026-12-14", at: "07:30", weather: true, tick: true });
  await call("test.family");
  await call("settings.set", { collection: [{ bin: "Recycling", weekday: 1, time: "08:30" }] });
  if (calendar) {
    const { job } = await call("test.calendars", { add: true });
    for (let i = 0; i < 50; i++) {
      const status = await call("calendar.result", { job });
      if (status.done && status.ok) return;
      if (status.done) throw new Error(status.error);
      await wait(100);
    }
    throw new Error("The sample calendars didn't finish loading.");
  }
}

if (import.meta.main) {
  const brain = await startBrain({ lan: false, args: ["--calendar-sample", "--photo"],
    weather: process.argv.includes("--no-weather") ? false : "rain", space: "calm" });
  try {
    const page = await fetch(brain.url).then((r) => r.text());
    const token = /MEADOW_TOKEN = "([^"]+)"/.exec(page)?.[1];
    await sampleMorning(async (method, params = {}) => {
      const r = await fetch(brain.url + "api/call", {
        method: "POST", headers: { "content-type": "application/json", origin: new URL(brain.url).origin, "x-meadow-token": token },
        body: JSON.stringify({ method, params, caller: "shell" }),
      });
      const out = await r.json();
      if (!out.ok) throw new Error(out.error);
      return out.result;
    }, !process.argv.includes("--no-calendar"));
    console.log("Morning sample  " + brain.url + "?morning=preview");
    console.log("Regular sample  " + brain.url);
    console.log("Refresh the morning sample to replay. Press Ctrl+C to stop and discard these samples.");
    await new Promise((done) => {
      process.once("SIGINT", done);
      process.once("SIGTERM", done);
      brain.proc.once("exit", done);
    });
  } finally {
    await brain.stop();
    brain.remove();
  }
}
