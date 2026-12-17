// Build an offline-capable trial from the runtime files tracked in Git.
// --tablet adds only the small scene's current files. No user folder, .env,
// database, test family, calendars, unrelated builds or desktop art.
import { paintingFiles } from "../src/core/hub-art.ts";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const scene = "src/extensions/scenes/meadow/scene.json";
const tablet = "build/meadow/tablet";

// Never walk the build directory. It can contain old bundles, developer files
// and test output. Take only the module named by the current HTML and the
// known outputs of prepare-tablet.mjs.
function tabletFiles() {
  const files = paintingFiles(join(root, tablet));
  const paths = files.map(f => tablet + "/" + f);
  const bytes = paths.reduce((sum, f) => {
    const info = lstatSync(join(root, f));
    if (!info.isFile() || !info.size) throw Error("Missing tablet art: " + f);
    return sum + info.size;
  }, 0);
  if (bytes > 8_000_000) throw Error("Tablet art exceeds 8 MB.");
  return paths;
}

export function packTrial(out, { motion = false, catalog = false, standalone = false } = {}) {
  if (standalone && catalog) throw Error("Choose standalone or catalog, not both.");
  const dest = resolve(out);
  const files = execFileSync("git", ["ls-files", "-z", "--", "src/core", "src/shared", "src/kit", "src/shell",
    "src/extensions", "src/version.json", "assets/previews/painting.jpg"], { cwd: root, encoding: "utf8" })
    .split("\0").filter((f) => f && !f.startsWith("src/extensions/templates/") &&
      !/\.(?:e2e\.mjs|test\.ts|md)$/.test(f));
  files.push("tools/trial.mjs","tools/home.mjs","tools/home-data.mjs","tools/host.mjs","tools/startup.mjs","tools/transfer.mjs","tools/voice.mjs","tools/setup-replies.mjs","tools/update.mjs");
  if (standalone) files.push("tools/tablet-transfer.mjs");
  if (catalog) files.push("tools/check-build.mjs","tools/hub-demo.mjs", "tools/catalog-service.mjs", "tests/fixtures/nws-points.json", "tests/fixtures/nws-hourly.json");
  // Include exactly these project notices. Do not admit arbitrary Markdown.
  const notices = ["LICENSE", "NOTICE.md"];
  files.push(...notices);
  if (motion) files.push("assets/manifests/three.LICENSE");
  for (const f of files) {
    if ((!notices.includes(f) && !/\.(?:js|cjs|mjs|ts|css|html|json|webmanifest|woff2|ttf|txt|LICENSE|jpg|png|svg|wgsl)$/.test(f)) ||
        !lstatSync(join(root, f)).isFile()) throw new Error("Review this file before packing: " + f);
  }
  if (!files.includes("src/core/main.ts") || !files.includes("assets/previews/painting.jpg")) throw new Error("Missing Meadow files.");
  const shared="src/core/vendor/tugboat-shared/";
  if(!["source.json","speech.ts"].every(name=>files.includes(shared+name)))throw Error("Missing pinned speech library.");
  const pin=JSON.parse(readFileSync(join(root,shared,"source.json"),"utf8"));
  const code=readFileSync(join(root,shared,"speech.ts"),"utf8").replaceAll("\r\n","\n");
  if(createHash("sha256").update(code).digest("hex")!==pin.sha256)throw Error("Speech source differs from its release.");
  if (motion) files.push(...tabletFiles());
  mkdirSync(dest); // never mix a trial with an existing installation
  for (const f of files) {
    mkdirSync(dirname(join(dest, f)), { recursive: true });
    copyFileSync(join(root, f), join(dest, f));
  }
  if (motion) {
    const manifest = JSON.parse(readFileSync(join(dest, scene), "utf8"));
    manifest.entry = "/scene/meadow/tablet/meadow2.html";
    writeFileSync(join(dest, scene), JSON.stringify(manifest, null, 2) + "\n");
  }
  const log=readFileSync(join(root,"CHANGELOG.md"),"utf8");
  const notes=log.match(/<!-- hub-history -->[\s\S]+?<!-- \/hub-history -->/);
  if(!notes)throw new Error("No household release notes found.");
  writeFileSync(join(dest,"CHANGELOG.md"),notes[0]+"\n");
  if (standalone) {
    const version = JSON.parse(readFileSync(join(dest,"src/version.json"),"utf8")).version;
    const launch = readFileSync(join(root,"tools/start-home.sh"),"utf8").replaceAll("\r\n","\n");
    writeFileSync(join(dest,"start-home.sh"),launch,{mode:0o755});
    writeFileSync(join(dest,"Read me.txt"),readFileSync(join(root,"tools/tablet.txt"),"utf8").replaceAll("@VERSION@",version));
    return files.length + 3;
  }
  const flags = catalog ? " --catalog" : "";
  const url = "http://127.0.0.1:" + (catalog ? 8680 : 8580);
  const launch = (extra = "", tool = "trial") => [
    "@echo off", "setlocal", 'cd /d "%~dp0"', "where node >nul 2>nul || (echo Install Node.js 24 LTS from https://nodejs.org/ first. & pause & exit /b 1)",
    "node tools\\" + tool + ".mjs --open" + (tool==="trial"?flags:"") + extra, "if errorlevel 1 pause", "",
  ].join("\r\n");
  writeFileSync(join(dest, "Try Meadow.cmd"), launch());
  if (catalog) writeFileSync(join(dest,"Try Tugboat Hub.cmd"),launch(" --choose", "home"));
  if (catalog) writeFileSync(join(dest, "Meadow with ChatGPT.cmd"), launch(" --chatgpt"));
  writeFileSync(join(dest, "start.sh"), '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nexec node tools/trial.mjs' + flags + ' "$@"\n', { mode: 0o755 });
  writeFileSync(join(dest, "Read me.txt"), [
    ...(catalog ? [
      "Tugboat Hub | Source preview", "",
      "Extract the whole ZIP first. Use Node.js 24.21 or a compatible newer version.",
      "On Windows, open Try Tugboat Hub.cmd. Type a number and press Enter.",
      "Or open a terminal in this folder and run node tools/home.mjs --choose", "",
      "0. Reopen a running background home at the address in the menu.",
      "1. Try a sample home at http://127.0.0.1:8842/hub. It resets when you stop.",
      "   Choose Today > Shared tasks > Try Lee's phone. Take a task and tap Done.",
      "2. Open your saved home on this PC only at http://127.0.0.1:8840/hub.",
      "   In More > Set up home add people and a US town. Set a grown-up PIN before sharing.",
      "3. Open that same home with linked screens. Use the Android app on home Wi-Fi.",
      "   Open More > Access > Link a screen. Scan in Hub or match the home ID and enter the",
      "   six digits in the Android app. Return to Access to approve the screen.", "",
      "Tap the painting for Today. Open Ask to type or check the voice message before speaking.",
      "4. Set up or repair local speech without turning on your microphone.",
      "   Choose B for Fast English (148 MB) or S for Standard (488 MB).",
      "   Option 4 keeps your choice or starts with Standard. Restart Hub after setup.",
      "Browser or Android dictation may use online services. Typing always works.",
      "5. Export a stopped home to an encrypted .tugboat file. Keep the recovery code separately.",
      "6. Import it on a new device before starting a saved home there. Keep the old host stopped.",
      "7. On Windows, manage the background home and startup.",
      "8. On Windows x64, install local reply voices.",
      "9. If an older Meadow home is found, stop the old host and import a copy.",
      "   After import use port 8480 for this home and 8482 for the sample.",
      "Always use the address printed by the launcher if it differs from the examples.",
      "For shared Android screens choose More > Access > Allow kitchen controls on the PC.",
      "Simple timers and single shopping additions run immediately. Confirm the rest with Go.",
      "The tablet checks for Hey Tugboat locally. Commands use an encrypted connection.",
      "The separate screen-off trial ends on wake, on Stop or after 15 minutes.", "",
      "Keep the PC awake and the terminal open. Stop with Ctrl+C before switching modes.",
      "Windows saves the home under %LOCALAPPDATA%\\Tugboat Hub\\Home, outside this folder.",
      "For an update, stop Hub, extract into a fresh folder and choose 2 or 3 to resume.",
      "To skip weather downloads add --offline to the terminal command.", "",
      "Optional AI on the host PC",
      "The default templates work offline. For direct creation, sign in to the Codex CLI",
      "using ChatGPT. Stop Hub, then run node tools/home.mjs --chatgpt.",
      "Choose Create with ChatGPT to send your idea. Plan limits apply. Review any draft.", "",
      "Earlier Meadow trial (separate data)",
      "Try Meadow.cmd or sh start.sh opens the earlier catalog at " + url + "/catalog.",
      "Meadow with ChatGPT.cmd also uses that earlier home. These launchers do not import data.",
      "To link Android, use the Hub app with option 3 on the host.",
      motion ? "For a still picture in Hub, turn off Moving painting in More."
        : "Hub uses the saved painting.",
    ] : [
      "Meadow | Local trial", "",
      "On Windows, extract the whole folder. Install Node.js 24 LTS if needed, then double-click Try Meadow.",
      "On Android, use Termux with nodejs-lts. Extract into Termux home and run sh start.sh.",
      "Use the same device to open " + url + "/ and tap the painting.",
      "Settings are at " + url + "/settings. Set a town for weather.",
      "For elapsed time, reconnects and reloads, open " + url + "/?check=1. Keep that tab open.",
      "To stop, press Ctrl+C in the terminal. Start again to resume.", "",
      motion ? "This trial includes tablet motion. For a still picture, open " + url + "/?picture=photo."
        : "This trial uses the saved painting.",
      "The default launch is local to this device and keeps a separate household.",
      "It keeps trial data outside this folder. The startup message gives its location.",
      "Keep the terminal open. Android may stop a background process during the trial.",
    ]),
    "For licenses and credits, see LICENSE and NOTICE.md in this folder.", "",
  ].join("\n"));
  return files.length + (catalog ? 6 : 4);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2] || process.argv[2].startsWith("--") || process.argv.slice(3).some(x => !["--tablet", "--catalog", "--standalone"].includes(x)))
    throw new Error("Use pack-trial.mjs DESTINATION [--tablet] [--catalog or --standalone].");
  console.log("Meadow trial files:", packTrial(process.argv[2], { motion: process.argv.includes("--tablet"), catalog: process.argv.includes("--catalog"), standalone: process.argv.includes("--standalone") }));
}
