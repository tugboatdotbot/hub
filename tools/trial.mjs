// A second household. Only an explicit --catalog --lan starts a pairing listener.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const open = process.argv.includes("--open");
const offline = process.argv.includes("--offline");
const catalog = process.argv.includes("--catalog");
const personal = catalog && process.argv.includes("--chatgpt") && !offline;
const linked = catalog && process.argv.includes("--lan");
const lanPort = Number(process.env.MEADOW_TRIAL_LAN_PORT || 8681);
const sample = catalog && !process.argv.includes("--services");
const port = Number(process.env.MEADOW_TRIAL_PORT || (catalog ? 8680 : 8580));
const url = "http://127.0.0.1:" + port + (catalog ? "/catalog" : "/");
try {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Choose a trial port from 1024 to 65535.");
  if (Number(process.versions.node.split(".")[0]) < 24) throw new Error("Meadow needs Node.js 24 or newer.");
  const { DatabaseSync } = await import("node:sqlite");
  const probe = new DatabaseSync(":memory:");
  try { probe.prepare("SELECT 1").get(); } finally { probe.close(); }
  const data = process.env.LOCALAPPDATA || process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
  const db = join(data, catalog ? "MeadowCatalogPreview" : "MeadowTrial", "meadow.sqlite3");
  const scene = JSON.parse(readFileSync(new URL("../src/extensions/scenes/meadow/scene.json", import.meta.url), "utf8"));
  process.argv = [...process.argv.slice(0, 2), "--port", String(port), "--db", db];
  if (personal) process.argv.push("--chatgpt");
  if (linked) {
    if (!Number.isInteger(lanPort) || lanPort === port || lanPort < 1024 || lanPort > 65535)
      throw new Error("Choose a separate pairing port between 1024 and 65535.");
    process.argv.push("--lan", "--lan-port", String(lanPort));
    if (process.env.MEADOW_TRIAL_LOOPBACK === "1") process.argv.push("--lan-host", "127.0.0.1");
  }
  if (scene.entry !== "/scene/meadow/tablet/meadow2.html") process.argv.push("--photo");
  if (offline || sample) {
    for (const name of Object.keys(process.env)) {
      if (/^MEADOW_(AI_|CATALOG_|SUBMISSION_|FEEDS_)/.test(name)) delete process.env[name];
    }
  }
  if (offline) process.argv.push("--no-weather");
  else if (sample) process.argv.push("--weather-sample", "dry", "--space-sample", "calm");
  await import("../src/core/main.ts");
  console.log("Local trial. Open " + url + " on this device. Press Ctrl+C to stop.");
  if (open && process.platform === "win32") {
    const browser = spawn("explorer.exe", [url], { stdio: "ignore", windowsHide: true });
    browser.on("error", () => console.log("Open " + url + " in your browser."));
    browser.unref();
  }
} catch (e) {
  console.error(e.code === "EADDRINUSE" ? "This port is busy. Close the earlier trial first." : "Meadow could not start. " + e.message);
  process.exit(1);
}
