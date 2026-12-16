// Long-running home for a PC or a Termux session. The system starts this
// process. Only the child it owns can be stopped or restarted by this code.
import {spawn} from "node:child_process";
import {randomUUID} from "node:crypto";
import {existsSync,mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {acquire,hubDir,homePort} from "./home-data.mjs";

const folder=join(hubDir,"Host");
const record=join(folder,"status.json");
const program=fileURLToPath(new URL("./home.mjs",import.meta.url));
const version=JSON.parse(readFileSync(new URL("../src/version.json",import.meta.url))).version;
const lease=()=>acquire(folder,"supervisor.lock");
const request=id=>join(folder,"stop-"+id);

function active(){
  if(!existsSync(folder))return false;
  try{lease().close();return false;}
  catch(e){if(e.code==="HUB_IN_USE")return true;throw e;}
}

function current(){
  if(!existsSync(record))return;
  const s=JSON.parse(readFileSync(record,"utf8"));
  if(!/^[0-9a-f-]{36}$/.test(s.session))throw Error("Cannot read the host status.");
  return s;
}

export function status(){
  const running=active(),s=current();
  if(!running)return "Background host stopped."+(s?.phase==="failed"?" Last start failed. Try the regular launcher for details.":"");
  if(!s)return "Starting the background host.";
  return "Hub "+s.version+" · "+s.phase+" · "+(s.linked?"linked screens":"this device only")+
    " · restarts: "+s.restarts+"\nOn this computer: http://127.0.0.1:"+s.port+"/hub";
}

// The launcher may be in a newer folder or have a different default port.
// Trust neither a leftover status file nor a process that only owns the port.
// Return just the loopback link and mode, never the page or its access token.
export async function runningHome(){
  try{
    if(!existsSync(record)||!active())return null;
    const s=current();
    if(s?.phase!=="running"||typeof s.linked!=="boolean"||
       !Number.isSafeInteger(s.port)||s.port<1024||s.port>65532||
       typeof s.version!=="string"||!/^[0-9]+\.[0-9]+\.[0-9]+[\w.+-]*$/.test(s.version))return null;
    const url="http://127.0.0.1:"+s.port+"/hub";
    const res=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(2000)});
    if(!res.ok||!res.headers.get("content-type")?.startsWith("text/html"))return null;
    const html=await res.text();
    if(!html.includes('window.HUB_BUILD = "'+s.version+'/')||!html.includes("window.MEADOW_TOKEN"))return null;
    const latest=current();
    if(!active()||latest?.session!==s.session||latest.phase!=="running"||latest.restarts!==s.restarts)return null;
    return {url,linked:s.linked,version:s.version,sameVersion:s.version===version};
  }catch{
    // A starting or recovering host should never prevent the regular menu.
    return null;
  }
}

export async function stopHost(){
  if(!active())return status();
  const s=current();
  if(!s)throw Error("Host is starting. Try again in a moment.");
  writeFileSync(request(s.session),"stop",{mode:0o600});
  for(let i=0;i<80;i++){
    if(!active())return "Background host stopped. Startup settings did not change.";
    await delay(150);
  }
  throw Error("The host did not stop. Check the running copy before making changes.");
}

export async function supervise({linked=false,offline=false}={}){
  const port=homePort();
  if(!Number.isSafeInteger(port)||port<1024||port>65532)throw Error("Invalid home port.");
  mkdirSync(folder,{recursive:true,mode:0o700});
  const session=randomUUID();
  const held=lease();
  let stopping=false,child,stopTimer,failures=0,restarts=0,phase;
  const mark=(next)=>{
    const temp=record+"."+session;
    writeFileSync(temp,JSON.stringify({version,session,phase:next,linked,offline,port,restarts,at:Date.now()})+"\n",{mode:0o600});
    renameSync(temp,record);
    phase=next;
    console.log("Hub "+next+" · "+restarts+" restarts");
    if(next==="running")console.log("Open "+ready+" on this device.");
  };
  const closeChild=()=>{
    if(!child||stopTimer)return;
    const own=child;
    own.stdin.end();
    stopTimer=setTimeout(()=>{if(own.exitCode===null)own.kill();},6000);
  };
  const stop=()=>{stopping=true;closeChild();};
  const check=setInterval(()=>{if(existsSync(request(session)))stop();},500);
  process.once("SIGINT",stop);
  process.once("SIGTERM",stop);
  const ready="http://127.0.0.1:"+port+"/hub";
  try{
    do{
      mark("starting");
      const args=[program,"--managed"];
      if(linked)args.push("--lan");
      if(offline)args.push("--offline");
      const env={...process.env,HUB_VOICE:process.env.HUB_VOICE==="off"?"off":"local"};
      for(const name of ["NODE_OPTIONS","NODE_PATH","NODE_TLS_REJECT_UNAUTHORIZED","HUB_SETUP_PIPE"])delete env[name];
      child=spawn(process.execPath,args,{env,windowsHide:true,stdio:["pipe","pipe","pipe"]});
      const own=child;
      child.stdin.on("error",()=>{});
      let at=0,missed=0,checking=false,stderr="",stdout="",retry=false;
      const watchdog=setInterval(async()=>{
        if(checking||stopping||own!==child)return;
        if(!at){retry=true;closeChild();return;}
        checking=true;
        try{
          const res=await fetch(ready,{redirect:"error",signal:AbortSignal.timeout(5000)});
          if(!res.ok||!(await res.text()).includes("window.MEADOW_TOKEN"))throw Error("Not ready");
          missed=0;
        }catch{
          if(++missed>=3&&own===child){retry=true;closeChild();}
        }finally{checking=false;}
      },30000);
      // Keep diagnostic messages in memory only. Never write pairing links,
      // household content or calendar addresses to the status file.
      const exit=await new Promise(resolve=>{
        own.on("error",()=>resolve(1));
        own.on("exit",code=>resolve(code));
        own.stderr.on("data",s=>{stderr=(stderr+s).slice(-2048);});
        own.stdout.on("data",s=>{
          stdout=(stdout+s).slice(-4096);
          if(!at&&stdout.includes("HUB_READY "+ready)){
            at=Date.now();
            try{mark("running");}catch{stop();}
          }
        });
      });
      clearInterval(watchdog);
      clearTimeout(stopTimer);
      stopTimer=undefined;
      child=undefined;
      if(stopping||exit===0&&!retry)break;
      if(exit===2||stderr.includes("HUB_IN_USE")||stderr.includes("HUB_PORT_BUSY")){
        throw Error(stderr.includes("HUB_IN_USE")?"The saved home is already running.":
          stderr.includes("HUB_PORT_BUSY")?"A Hub port is in use.":"This home needs a compatible version.");
      }
      if(at&&Date.now()-at>60000)failures=0;
      if(++failures>5)throw Error("Repeated failures. Check this home in the regular launcher.");
      restarts++;
      mark("recovering");
      const until=Date.now()+1000*2**(failures-1);
      while(!stopping&&Date.now()<until)await delay(200);
    }while(!stopping);
    mark("stopped");
  }catch(e){
    if(phase)mark("failed");
    throw e;
  }finally{
    clearInterval(check);
    process.off("SIGINT",stop);
    process.off("SIGTERM",stop);
    held.close();
    rmSync(request(session),{force:true});
  }
}

if(import.meta.main){
  const [action,...flags]=process.argv.slice(2);
  try{
    if(action==="run"&&flags.every(f=>["--lan","--offline"].includes(f)))
      await supervise({linked:flags.includes("--lan"),offline:flags.includes("--offline")});
    else if(action==="status"&&!flags.length)console.log(status());
    else if(action==="stop"&&!flags.length)console.log(await stopHost());
    else throw Error("Use run [--lan] [--offline], status or stop.");
  }catch(error){
    console.error(error.code==="HUB_IN_USE"?"This PC already has a background host.":error.message);
    process.exitCode=1;
  }
}
