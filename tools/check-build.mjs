// Exercise a packaged, disposable home before installing a shortcut.
// No real profile, account, weather download, pairing or microphone.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { demo } from "./hub-demo.mjs";
import { bundled, checkEngine } from "../src/core/voice-files.ts";

for(const file of ["LICENSE","NOTICE.md"]){
  if(!readFileSync(new URL("../"+file,import.meta.url),"utf8").trim())throw Error("Missing content in "+file);
}
const base=new URL("../src/core/vendor/tugboat-shared/", import.meta.url);
const pin=JSON.parse(readFileSync(new URL("source.json",base),"utf8"));
const code=readFileSync(new URL("speech.ts",base),"utf8").replaceAll("\r\n","\n");
if(createHash("sha256").update(code).digest("hex")!==pin.sha256)throw Error("Invalid speech package");
if(!checkEngine(bundled))throw Error("Invalid engine package");
async function port(){
  const server=createServer();
  await new Promise((ok,no)=>server.once("error",no).listen(0,"127.0.0.1",ok));
  const value=server.address().port;
  await new Promise(ok=>server.close(ok));
  return value;
}
for(let count=0;count<5;count++){
  const a=await port(), b=await port();
  if(a===b)continue;
  try{
    const sample=await demo({hostPort:a,phonePort:b});
    try {
      const page=await fetch(sample.url,{signal:AbortSignal.timeout(4000)});
      if(!page.ok||!(await page.text()).includes("Tugboat Hub"))throw Error("Sample failed");
    } finally { sample.close(); }
    console.log("Package check passed.");
    process.exit(0);
  }catch(error){if(error.code!=="EADDRINUSE")throw error;}
}
throw Error("Could not start a temporary home");
