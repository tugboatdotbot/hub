// Starts Meadow's core: opens the household's saved data, loads and checks the extensions,
// and serves the wall on this PC only.
//
//   node src/core/main.ts [--port 8480] [--db FILE] [--tick SECONDS] [--test] [--no-weather]
//                        [--weather-sample dry|rain]   (a saved forecast instead of the weather service)
//                        [--space-sample storm|calm]   (made-up space weather instead of NOAA's, to preview the aurora)
//                        [--photo]             (use the saved meadow painting without loading 3D art)
//                        [--lan [--lan-port 8481] [--lan-host 0.0.0.0]]   (phones and other screens on the home Wi-Fi can connect)
//                        [--restore FILE]      (go back to a copy of the database; the current one is copied aside first)
//                        [--backup-dir FOLDER] (also write each night's copy there, such as a folder a cloud drive keeps in step)
//                        [--forget-pin]        (remove the grown-ups' PIN, when no adult's phone is paired)
//                        [--extensions FOLDER] (another extensions folder than src/extensions: for checks that bring their own applets)
//                        [--calendar-sample]   (a made-up family's calendars from saved files instead of the network, for checks and previews)
//                        [--test-version X]    (with --test only: say this is Meadow X, to check what an update does to open pages)

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { backupsDir, openDatabase, restoreDatabase, VERSION } from "./db.ts";
import { loadRegistry } from "./registry.ts";
import { localRecognition } from "./speech.ts";
import { offerInterpretation } from "./ask.ts";
import { screenToken, startServer } from "./server.ts";
import { Wall } from "./wall.ts";
import { sampleFetcher } from "./sample-weather.ts";
import { sampleSpaceFetcher } from "./space.ts";
import { now } from "./clock.ts";
import { privateLink, announce } from "./private-link.ts";
import { Pairing } from "./phone.ts";
import { startPhoneServer } from "./phone-server.ts";
import { getSettings } from "./settings.ts";
import { offerFeedback } from "./feedback.ts";
import { cleanTheme, themeCss, tokenDefaults } from "../shared/theme.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const OS = resolve(here, "..");
const REPO = resolve(OS, "..");

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}

const port = Number(arg("port", "8480"));
const dataDir = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "Meadow", "os") : join(process.env.HOME ?? ".", ".local", "share", "meadow-os");
const dbFile = arg("db", join(dataDir, "meadow.sqlite3"))!;
const tickMs = Number(arg("tick", "30")) * 1000;
const test = process.argv.includes("--test");
const weather = !process.argv.includes("--no-weather");
const sample = arg("weather-sample");
const lan = process.argv.includes("--lan");
const fetcher = sample ? sampleFetcher(join(OS, "..", "tests", "fixtures"), sample === "rain" ? "rain" : "dry") : undefined;
const spaceSample = arg("space-sample");
const spaceFetcher = spaceSample ? sampleSpaceFetcher(spaceSample === "storm" ? "storm" : "calm", now) : undefined;

const restore = arg("restore");
if (restore) {
  const { aside } = restoreDatabase(dbFile, resolve(restore));
  console.log(`Went back to the copy ${restore}.${aside ? ` The data as it was is kept at ${aside}.` : ""}`);
}
let db;
try {
  db = openDatabase(dbFile);
} catch (e) {
  console.error((e as Error).message);
  process.exit(2); // run.ts doesn't start it again for this
}
const extensions = resolve(arg("extensions", join(OS, "extensions"))!);
const registry = loadRegistry(extensions);
const wall = new Wall(db, registry, { tickMs, test, weather, weatherSample:!!sample, fetcher, space: weather || Boolean(spaceSample), spaceFetcher, backupDir: arg("backup-dir"), calendarSample: process.argv.includes("--calendar-sample") });
// Local feedback can be offered offline. No saved home starts opted in.
if(process.argv.includes("--saved-home")&&!sample&&!spaceSample&&!process.argv.includes("--demo"))
  offerFeedback(wall,dbFile);
// Only the saved desktop launcher offers account setup. Applet consent
// and --chatgpt never switch on interpretation of kitchen requests.
if(process.argv.includes("--allow-chatgpt-setup")&&weather&&!sample&&!spaceSample&&!test&&
   !process.argv.includes("--calendar-sample")&&!process.argv.includes("--demo")&&!process.argv.includes("--offline"))
  offerInterpretation(wall,undefined,undefined,dbFile===":memory:"?undefined:dbFile+".ask.json");
if (process.argv.includes("--forget-pin")) {
  wall.lock.forget();
  console.log("The grown-ups' PIN is removed. Set a new one in Settings.");
}
const tokens = tokenDefaults(readFileSync(join(OS, "kit", "tokens.css"), "utf8"));
const voice = process.argv.includes("--local-speech") ? localRecognition() : undefined;
if(voice)console.log(voice.listen ? "Voice recognition ready on this computer." : "Local voice unavailable. You can still type.");
const paths = {
  ...voice,
  desktopDemo:process.argv.includes("--saved-home")&&dbFile!==":memory:"&&!sample&&!spaceSample&&
    !process.argv.includes("--calendar-sample")&&!process.argv.includes("--demo"),
  photo: process.argv.includes("--photo"),
  shell: join(OS, "shell"), extensions, sceneBuild: join(OS, "..", "build", "meadow"), art: join(REPO, "assets", "source", "polyhaven"),
  // The household's colors and type (Settings), as a stylesheet over Meadow's own tokens: src/shared/theme.js.
  theme: (given?: unknown) => themeCss(given === undefined ? getSettings(db).theme : cleanTheme(given), tokens),
};

await startServer(wall, paths, port, screenToken(db));
wall.localSettings = `127.0.0.1:${port}/settings`;
if (lan) {
  const lanPort = Number(arg("lan-port", "8481"));
  const identity=process.argv.includes("--secure")?privateLink(dbFile):undefined;
  const pairing = new Pairing(db, lanPort, identity);
  const advertise=()=>identity && !arg("lan-host")?announce(identity,lanPort):undefined;
  let unpublish:(()=>void)|undefined;
  await pairing.findPrimary();
  let previous = pairing.urls().join();
  setInterval(async () => {
    await pairing.findPrimary();
    const current = pairing.urls().join();
    if (current !== previous) {
      previous = current;
      unpublish?.();
      unpublish=advertise();
      wall.refresh(false);
      wall.broadcast();
    }
  }, 15_000).unref();
  await startPhoneServer(wall, pairing, paths, lanPort, arg("lan-host", "0.0.0.0")!, screenToken(db));
  wall.phone = pairing;
  wall.refresh(false);
  unpublish=advertise();
  if(identity)console.log("Encrypted screens ready. Open Access → Link a screen on this computer.");
  else {
  console.log(`Phones on this network can open settings at ${pairing.urls().join(" or ")} (code on the wall).`);
  console.log(`A tablet on this network can show the wall at ${pairing.urls().map((u) => `${u}/wall`).join(" or ")} (same code).`);
  }
}
wall.start();
console.log(`Meadow is on this device at http://127.0.0.1:${port}/  (version ${VERSION}; data: ${dbFile}; nightly copies: ${backupsDir(dbFile)})`);
console.log(`Extensions: ${registry.cards.size} cards, ${registry.slides.size} slides, ${registry.applets.size} applets, ${registry.scenes.size} scene(s).`);

export const stop = () => { wall.stop(); db.close(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
