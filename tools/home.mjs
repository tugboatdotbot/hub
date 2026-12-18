// A saved household has a stable identity independent of the installed version.
// Keep both sample launchers and their databases separate from this directory.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { readFileSync } from "node:fs";
import { acquire,db,adoptMeadow,needsImport,checkPorts,homePort } from "./home-data.mjs";

const flags = process.argv.slice(2);
async function openBrowser(url){
  if(!flags.includes("--open")||process.platform!=="win32")return;
  const browser=spawn("explorer.exe",[url],{stdio:"ignore",windowsHide:true});
  await new Promise(resolve=>{
    browser.once("error",()=>{console.log("Open "+url+" in your browser.");resolve();});
    browser.once("spawn",()=>{browser.unref();resolve();});
  });
}

const allowed = ["--lan","--offline","--demo","--managed","--chatgpt","--open","--choose"];
if (flags.includes("--choose")) {
  if (flags.some(f => !["--choose","--open","--offline","--managed"].includes(f)))
    throw new Error("Choose a home from the menu or pass a launch mode, not both.");
  const {runningHome}=await import("./host.mjs");
  const running=()=>flags.includes("--managed")?null:runningHome();
  const switchMode=process.platform==="win32"?"Choose 7, then 3 to stop it before changing access.":
    "Stop the background home before changing access.";
  const menu = async () => {
    const home=await running();
    return [
      "Tugboat Hub", "",
      ...(home?[
        "  0   Open my running home ("+(home.linked?"linked screens":"this PC only")+")",
        "      "+home.url+"  ·  "+home.version,
        ...(!home.sameVersion?["      The running version differs from this folder. Opening it does not update it."]:[]),
        "      "+switchMode,"",
      ]:[]),
      "  1   Try a sample home (resets when you stop)",
      ...(!home?[
        "  2   Open my saved home on this PC only",
        "  3   Open my saved home and allow linked screens on trusted home Wi-Fi (encrypted)",
      ]:[]),
      "  4   Set up or repair local voice (Standard on first use, microphone stays off)",
      "  A   Choose Automatic (prefer Fast English, otherwise use installed Standard)",
      "  B   Choose Fast English (Base English, 148 MB)",
      "  S   Choose Standard (Whisper Small, 488 MB)",
      "  5   Export a private copy of my saved home",
      "  6   Import a home on a new device",
      ...(process.platform==="win32"?["  7   Background home and Windows startup"]:[]),
      ...(process.platform==="win32"&&process.arch==="x64"?["  8   Add two natural reply voices for this PC (about 248 MB)"]:[]),
      ...(needsImport()?["  9   Import the existing Meadow household and keep the original as a backup"]:[]),
      "  Q   Quit without starting", "",
      "Enter a number, A, B, S or Q and press Enter."
    ].join("\n");
  };
  console.log(await menu());
  const input = createInterface({input:process.stdin});
  // EOF after a rejected choice must never start a home.
  let start;
  const lines=input[Symbol.asyncIterator]();
  const ask=async prompt=>{
    process.stdout.write(prompt);
    return (await lines.next()).value;
  };
  for await (const line of lines) {
    const choice = line.trim().toUpperCase();
    if (choice==="Q") break;
    if (choice==="1") { start="sample"; break; }
    if (["0","2","3"].includes(choice)) {
      // Recheck after the user decides. The background service may have
      // restarted or stopped while the menu was on screen.
      const home=await running();
      if(home){
        if(choice!=="0" && (choice==="3")!==home.linked){
          console.log("The running home kept its access settings. "+switchMode);
          console.log(await menu());
          continue;
        }
        console.log("Your home is already running at "+home.url);
        await openBrowser(home.url);
        break;
      }
      if(choice!=="0"){start=choice==="3"?"linked":"local";break;}
      console.log("No background home is ready. Check its status or start your saved home.");
      console.log(await menu());
      continue;
    }
    if(choice==="9" && needsImport()){
      try{console.log(await adoptMeadow());start="local";break;}catch(e){console.error("Stop Meadow first. "+e.message);}
    }else if (choice === "7"&&process.platform==="win32"){
      try{
        const {backgroundMenu}=await import("./startup.mjs");
        await backgroundMenu(ask);
      }catch(error){console.error("Startup settings: "+error.message);}
      console.log("\n"+await menu());
    } else if (choice === "5" || choice === "6") {
      try{
        const {moveMenu}=await import("./transfer.mjs");
        await moveMenu(choice,ask);
      }catch(error){console.error("Transfer stopped. "+error.message);}
      console.log("\n"+await menu());
    } else if (choice === "8"&&process.platform==="win32"&&process.arch==="x64") {
      try {
        const {setupReplies}=await import("./setup-replies.mjs");
        await setupReplies(flags.includes("--offline")?["--offline"]:[]);
        console.log("Voices ready. Reload Hub to choose a voice.");
      }catch(error){console.error("Voice setup failed. "+error.message);}
      console.log("\n"+await menu());
    } else if (["4","A","B","S"].includes(choice)) {
      try {
        const {setupVoice} = await import("./voice.mjs");
        const args=["install"];
        if(choice!=="4")args.push("--model",({A:"auto",B:"base.en",S:"small"})[choice]);
        if(flags.includes("--offline"))args.push("--offline");
        await setupVoice(args);
      } catch (error) {
        console.error("Voice setup failed. "+error.message+" You can still type.");
      }
      console.log("\n"+await menu());
    } else console.log("Enter a listed choice.");
  }
  if (!start) process.exit(0);
  if (start==="sample") flags.push("--demo");
  if (start==="linked") flags.push("--lan");
}
const demo = flags.includes("--demo"), managed = flags.includes("--managed");
const linked = flags.includes("--lan");
if (flags.some(flag=>!allowed.includes(flag)) || (demo && (linked || flags.includes("--chatgpt"))))
  throw new Error("Choose a private example or a saved home. Only saved homes support linked screens.");
const port = homePort();
if (!Number.isSafeInteger(port) || port < 1024 || port > 65532) throw new Error("Choose a home port between 1024 and 65532.");
const local = "http://127.0.0.1:";
const offline = flags.includes("--offline");
let stop;

// Neither the desktop control window nor an example household consents to
// external AI or template submission just because a development variable exists.
for(const key of Object.keys(process.env)){
  if(/^MEADOW_(AI_|SUBMISSION_|CATALOG_|FEEDS_)/.test(key))delete process.env[key];
}
try {
  let url;
  if(demo){
    const {demo:sample} = await import("./hub-demo.mjs");
    const home=await sample({hostPort:port+2,phonePort:port+3,voice:true});
    url=home.url;
    stop=home.close;
  }else{
    if(needsImport())throw Error("Found a Meadow household. Stop Meadow and choose 9 in the launcher first.");
    const lease=acquire();
    await checkPorts(port,linked);
    process.once("exit",()=>lease.close());
    const scene = JSON.parse(readFileSync(new URL("../src/extensions/scenes/meadow/scene.json",import.meta.url),"utf8"));
    const args=["--port",String(port),"--db",db,"--local-speech","--saved-home"];
    if(scene.entry!=="/scene/meadow/tablet/meadow2.html")args.push("--photo");
    if(offline)args.push("--no-weather");
    if(!offline && flags.includes("--chatgpt"))args.push("--chatgpt");
    // Only a saved desktop home offers setup in its local catalog. This is
    // a capability, never consent to check an account or submit an idea.
    if(!offline && ["win32","darwin","linux"].includes(process.platform) &&
        !process.env.TERMUX_VERSION && process.env.PREFIX!=="/data/data/com.termux/files/usr")
      args.push("--allow-chatgpt-setup");
    if(linked){
      args.push("--lan","--secure","--lan-port",String(port+1));
      if(process.env.HUB_LOOPBACK_ONLY==="1")args.push("--lan-host","127.0.0.1");
    }
    process.argv=[...process.argv.slice(0,2),...args];
    const server=await import("../src/core/main.ts");
    stop=server.stop;
    url=local+port+"/hub";
  }
  if(managed){
    // The launcher owns the input pipe. Losing it must not leave a hidden server behind.
    process.stdin.once("end",()=>{stop();process.exit(0);});
    process.stdin.resume();
    console.log("HUB_READY "+url);
  }else{
    console.log("Tugboat Hub is ready. Open "+url+" on this device. Press Ctrl+C to stop.");
    await openBrowser(url);
  }
}catch(e){
  if(e.code==="HUB_IN_USE")console.error(managed?"HUB_IN_USE":e.message+" Use the open home at "+local+port+"/hub or stop the running copy first.");
  else if(managed)console.error(e.code==="EADDRINUSE"?"HUB_PORT_BUSY":"HUB_START_FAILED");
  else console.error(e.code==="EADDRINUSE"?"A Hub port is busy. Close any earlier Hub window and try again.":"Hub could not start. "+e.message);
  process.exit(1);
}
