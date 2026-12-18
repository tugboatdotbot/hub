// Disposable home and a single example phone. A local sender from the other
// repository is optional. No live home, assistant account or private source.
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { resolve, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { localRecognition } from "../src/core/speech.ts";
import { openDatabase } from "../src/core/db.ts";
import { loadRegistry } from "../src/core/registry.ts";
import { Wall, SAMPLE_FAMILY } from "../src/core/wall.ts";
import { Pairing } from "../src/core/phone.ts";
import { startPhoneServer } from "../src/core/phone-server.ts";
import { startServer, screenToken } from "../src/core/server.ts";
import { sampleFetcher } from "../src/core/sample-weather.ts";
import { sampleCalendars } from "../src/core/calendar.ts";
import { getSettings } from "../src/core/settings.ts";
import { now } from "../src/core/clock.ts";
import { WALL } from "../src/core/lock.ts";
import { cleanTheme, themeCss, tokenDefaults } from "../src/shared/theme.js";

const os=fileURLToPath(new URL("../src",import.meta.url));
const loopback="127.0.0.1";
const local=port=>"http://"+loopback+":"+port;
/** @param {{hostPort?:number,phonePort?:number,sender?:string,voice?:boolean}} [options] */
export async function demo({hostPort=8880,phonePort=8881,sender,voice=false}={}){
  if(hostPort===phonePort || [hostPort,phonePort].some(v=>!Number.isInteger(v)||v<1024||v>65535))
    throw new Error("Choose two different local ports between 1024 and 65535.");
  for(const name of Object.keys(process.env))if(/^MEADOW_(AI_|CATALOG_|SUBMISSION_|FEEDS_)/.test(name))delete process.env[name];
  const db=openDatabase(":memory:");
  const extensions=join(os,"extensions");
  const wall=new Wall(db,loadRegistry(extensions),{test:false,weather:true,space:false,
    tickMs:30000,calendarSample:true,fetcher:sampleFetcher(join(os,"..","tests","fixtures"),"dry")});
  const people=wall.changeSettings({people:SAMPLE_FAMILY}).people;
  const [owner,member]=people.filter(p=>p.kind==="adult");
  for(const calendar of sampleCalendars(now,wall.calendars.zone,()=>people).calendars)await wall.calendars.add(calendar);
  const pairing=new Pairing(db,phonePort);
  const phone=pairing.pair(pairing.code);
  if("error" in phone)throw new Error("Sample phone unavailable.");
  pairing.setPerson(phone.device,member.id);
  wall.phone=pairing;
  wall.localSettings=loopback+":"+hostPort+"/settings";
  wall.demo={hostPort,phonePort};
  wall.household.manage("grant",{device:phone.device,person:member.id},people,pairing.devices());
  wall.household.change("add",{text:"Water the kitchen herbs",requestId:"example-herbs"},WALL,people);
  wall.refresh(false);
  const tokens=tokenDefaults(readFileSync(join(os,"kit","tokens.css"),"utf8"));
  const paths={...(voice?localRecognition():{}),shell:join(os,"shell"),extensions,sceneBuild:join(os,"..","build","meadow"),photo:true,
    art:join(os,"..","assets"),theme:given=>themeCss(given===undefined?getSettings(db).theme:cleanTheme(given),tokens)};
  const token=screenToken(db);
  let host,device,bridge,timer,closed=false,inFlight=false;
  const close=()=>{
    if(closed)return;
    closed=true;
    clearInterval(timer);
    wall.stop();
    for(const server of [host,device]){server?.close();server?.closeAllConnections();}
    // A delayed receipt may still need the sender’s private outbox.
    if(!inFlight)bridge?.close();
    db.close();
  };
  try{
    host=await startServer(wall,paths,hostPort,token);
    device=await startPhoneServer(wall,pairing,paths,phonePort,loopback,token,phone.key);
    wall.start();
    const text="Pack the green towel";
    if(sender) {
      // This exact test message is the entire source supplied to Tugboat.
      const {HubBridge}=await import(pathToFileURL(resolve(sender)).href);
      const {secret}=wall.household.manage("connect",{person:owner.id},people,pairing.devices());
      bridge=new HubBridge(":memory:",local(hostPort),secret);
      const ref="swim-example";
      bridge.share(ref,text);
      const update=async()=>{
        if(closed||inFlight)return;
        inFlight=true;
        try{
          const r=await bridge.sync(ref);
          if(closed)return;
          const message=r.delivery==="unlinked"?"Disconnected. No more updates.":
            r.delivery==="review"?"The task changed. Review it with the household.":
            r.delivery!=="confirmed"?"Waiting for Hub. Tugboat will retry.":
            r.stopReminding?"Towel done. No reminder needed.":r.status==="open"?"Waiting for someone to pack the towel":
            r.status==="accepted"?"Towel task taken":"Towel task canceled";
          wall.demo.sender="Tugboat · "+message;
        }finally{
          inFlight=false;
          if(closed)bridge.close();
        }
      };
      await update();
      timer=setInterval(()=>update().catch(()=>{
        if(!closed)wall.demo.sender="Tugboat · Couldn’t check the task. Trying again.";
      }),2000);
    } else {
      wall.household.change("add",{text,requestId:"example-towel"},WALL,people);
    }
    return {close,url:local(hostPort)+"/hub",phone:local(phonePort)+"/hub"};
  } catch(e) {close();throw e;}
}

if(import.meta.main){
  if(process.argv.includes("--chatgpt")||process.argv.includes("--lan")||process.argv.includes("--services"))
    throw new Error("The sample home is offline and only runs on this device.");
  const i=process.argv.indexOf("--sender");
  if(i>=0&&!process.argv[i+1])throw new Error("Provide the path to hub-bridge.ts.");
  const hostPort=Number(process.env.HUB_DEMO_PORT||8880);
  const home=await demo({hostPort,phonePort:hostPort+1,sender:i>=0?process.argv[i+1]:undefined}).catch(e=>{
    if(e.code!=="EADDRINUSE")throw e;
    console.error("A sample port is in use. Set HUB_DEMO_PORT to the first of two available consecutive ports.");
    process.exit(1);
  });
  console.log("Tugboat Hub · temporary sample home",home.url);
  console.log("Example phone",home.phone);
  console.log("Press Ctrl+C to stop and clear the sample home.");
  if(process.argv.includes("--open")&&process.platform==="win32")
    spawn("explorer.exe",[home.url],{stdio:"ignore",windowsHide:true}).unref();
  for(const sig of ["SIGINT","SIGTERM"])process.on(sig,()=>{home.close();process.exit(0);});
}
