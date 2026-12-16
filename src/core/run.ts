// Keeps Meadow's core running: if it stops unexpectedly, start it again a second later.
// (On the Linux box, systemd will do this job instead.)

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const main = fileURLToPath(new URL("./main.ts", import.meta.url));
let args = process.argv.slice(2);
let stopping = false;

function launch() {
  const child = spawn(process.execPath, [main, ...args], { stdio: "inherit" });
  child.on("exit", (code) => {
    // 0: stopped on purpose. 2: it refused to start (a database from a newer Meadow, say); trying again won't help.
    if (stopping || code === 0 || code === 2) process.exit(code ?? 0);
    // Things asked for once aren't done again on a restart.
    args = args.filter((a, i) => a !== "--forget-pin" && a !== "--restore" && args[i - 1] !== "--restore");
    console.log(`Meadow's core stopped (code ${code}). Starting it again…`);
    setTimeout(launch, 1000);
  });
  const stop = () => { stopping = true; child.kill(); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

launch();
