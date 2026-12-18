// Test an extracted Windows ZIP with no global Node, personal tools or network setup.
// Optional old bundle and synthetic 16 kHz mono WAV exercise upgrade and local speech.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { randomInt } from "node:crypto";
import { linked } from "../../tests/linked-client.ts";
import { modelPaths } from "../../src/core/vendor/tugboat-shared/speech.ts";

const args=process.argv.slice(2);
const baseEnglish=args.at(-2)==="--base-english"?resolve(args.splice(-2,2)[1]):undefined;
const speak=args[0]==="--speak";
if(speak && (!args[2] || args.length>4))throw Error("Use --speak FOLDER MODEL [PRIOR].");
const [folder,prior,model,wav,expected]=speak?[args[1],args[3],args[2]]:args;
if(!folder || (wav && !expected))throw Error("Pass the extracted folder [previous app [model [synthetic.wav word]]].");
const cwd=resolve(folder), old=prior?resolve(prior):cwd;
const names=readdirSync(cwd,{recursive:true});
for (const notice of ["LICENSE","NOTICE.md"]) assert(names.includes(notice), "Missing " + notice);
assert(!names.some(n=>/(?:^|[\\/])(?:\.git|\.env|node_modules|hub-channel\.json)|\.(?:pfx|pem|key|bin\.part|sqlite3|db|wav)$/i.test(n)));
assert.deepEqual(names.filter(n=>/\.exe$/i.test(n)).sort(),["runtime\\node.exe","runtime\\whisper\\whisper-cli.exe"]);
const root=mkdtempSync(join(tmpdir(),"Hub packaging "));
const system=process.env.SystemRoot;
const env={
  SystemRoot:system,WINDIR:system,COMSPEC:join(system,"System32","cmd.exe"),
  PATH:join(system,"System32"),TEMP:root,TMP:root,USERPROFILE:root,LOCALAPPDATA:root,
  HUB_HOME_PORT:String(randomInt(32000,42000)),HUB_LOOPBACK_ONLY:"1",HUB_VOICE:"local",
};
const exe=dir=>join(dir,"runtime","node.exe");
function run(file,args,input=""){
  const r=spawnSync(file,args,{cwd,env,input,encoding:"utf8",windowsHide:true,windowsVerbatimArguments:file===env.COMSPEC,timeout:30000});
  assert.equal(r.status,0,String(r.error||r.stderr||r.stdout));
  return r.stdout;
}

let tablet,credential;
async function start(dir,mode,recognizer){
  const sample=mode==="sample" || (speak && mode==="speech");
  const paired=!sample&&mode!=="speech";
  const child=spawn(exe(dir),["tools/home.mjs","--managed","--offline",...(sample?["--demo"]:paired?["--lan"]:[])],
    {cwd:dir,env,windowsHide:true,timeout:mode==="speech"&&speak?300000:180000});
  const exit=once(child,"exit");
  let log="";
  child.stdout.on("data",x=>log+=x);
  child.stderr.on("data",x=>log+=x);
  try{
    for(let i=0;i<300&&!log.includes("HUB_READY ")&&child.exitCode==null;i++)await delay(50);
    const origin="http://127.0.0.1:"+(Number(env.HUB_HOME_PORT)+(sample?2:0));
    assert(log.includes("HUB_READY "+origin+"/hub"),log);
    const page=await (await fetch(origin+"/hub")).text();
    const token=page.match(/window.MEADOW_TOKEN = "([\w-]+)"/)?.[1];
    assert(token);
    const headers={origin,"X-Meadow-Token":token,"Content-Type":"application/json"};
    async function call(action,params={}){
      const res=await fetch(origin+"/api/hub",{method:"POST",headers,body:JSON.stringify({action,params})});
      const data=await res.json();
      assert(data.ok,JSON.stringify(data));return data.result;
    }
    const home=await call("home");
    const text="Check the basil";
    if(mode==="first"){
      assert.equal(home.tasks.length,0);
      await call("add",{requestId:"portable-test-first",text});
    }else if(sample){
      assert(home.demo && !home.tasks.some(t=>t.text===text));
    }else assert.equal(home.tasks[0].text,text);
    if(paired){
      if(mode==="first"){
        const {pin,code}=await call("pairing");
        tablet=linked(root,"https://127.0.0.1:"+(Number(env.HUB_HOME_PORT)+1),pin);
        const pair=await tablet("/pair","",{code});
        assert(pair.ok);
        credential=(await pair.json()).token;
        const [screen]=(await call("manage")).screens;
        await call("allowKitchen",{device:screen.id});
      }
      // Keep the same TLS pin and credential even across rollback. A fresh
      // pairing would hide a broken upgrade.
      const read=await tablet("/api/hub",credential,{action:"home",params:{}});
      assert.equal(read.status,200,"Paired screen lost its connection");
      const state=(await read.json()).result;
      assert.equal(state.kitchen,true,"Kitchen access lost");
      assert.equal(state.notes,null,"Upgrade granted private notes");
      assert.equal((await tablet("/api/hub",credential,{action:"pairing",params:{}})).status,403);
      console.log("Verified encrypted pairing and permissions on",home.version);
    }
    if(dir===cwd && mode!=="speech")assert(page.includes("HUB_VOICE_LOCKED = true"));
    if(mode==="speech"){
      assert(page.includes("HUB_LOCAL_SPEECH = true"));
      if(speak){
        const {checkSpeech}=await import("./check-speech.mjs");
        console.log(run(exe(cwd),["tools/voice.mjs","status"]).trim());
        await checkSpeech(origin,root,recognizer);
      }
      if(wav){
        const clip=readFileSync(wav);
        assert(clip.indexOf("data")>0);
        const res=await fetch(origin+"/api/speech",{method:"POST",
          headers:{...headers,"Content-Type":"audio/pcm"},body:clip.subarray(clip.indexOf("data")+8)});
        const data=await res.json();
        assert(data.ok && data.result.text.toLowerCase().includes(expected.toLowerCase()),JSON.stringify(data));
        console.log("Recognized synthetic speech.");
      }
    }
    console.log("Verified",mode,home.version);
  }finally{
    child.stdin.end();
    await exit;
  }
}
try{
  const menu=run(env.COMSPEC,["/d","/c",'call "Open Tugboat Hub.cmd"'],"Q\r\n");
  assert.match(menu,/repair local voice/);
  assert.match(menu,/A +Choose Automatic/);
  assert.match(menu,/B +Choose Fast English/);
  assert.match(menu,/S +Choose Standard/);
  assert(!existsSync(join(root,"Tugboat Hub","Home")));
  // Exercise the shipped menu, without registering a task or using a real profile.
  const config=run(exe(cwd),["tools/home.mjs","--choose","--offline"],"7\n2\n2\nQ\n");
  assert.match(config,/Nothing has been registered/);
  const xml=readFileSync(join(root,"Tugboat Hub","Host","Tugboat Hub.xml"),"utf16le");
  assert.match(xml,/<BootTrigger>/);
  assert.match(xml,/host\.mjs run --lan/);
  assert(!xml.includes("<Password>"));
  assert(!existsSync(join(root,"Tugboat Hub","Home")));
  await start(old,"first");
  await start(cwd,"upgrade");
  await start(cwd,"sample");
  await start(old,"restore");
  await start(cwd,"resume");
  const version=dir=>JSON.parse(readFileSync(join(dir,"src","version.json"),"utf8")).version;
  if(version(old)!==version(cwd)){
    const backups=join(root,"Tugboat Hub","Home","backups");
    assert(readdirSync(backups).filter(f=>f.startsWith("release-")).length>=2);
    console.log("Verified release copies before both switches to the new build.");
  }
  if(model){
    const paths=modelPaths(env);
    mkdirSync(join(root,"crew-kit-tools","whisper","models"),{recursive:true});
    copyFileSync(model,paths.legacy);
    const setup=run(exe(cwd),["tools/home.mjs","--choose","--offline"],"4\nQ\n");
    assert.match(setup,/Local speech ready/);
    assert(existsSync(paths.shared));
    rmSync(paths.legacy);
    assert.match(run(exe(cwd),["tools/voice.mjs","install","--offline"]),/Local speech ready/);
    await start(cwd,"speech","Standard");
    if(baseEnglish){
      const voice=(...args)=>run(exe(cwd),["tools/voice.mjs",...args]);
      assert.match(voice("install","--offline","--model","base.en","--model-file",baseEnglish),/Local speech ready/);
      assert.match(voice("status"),/Model base\.en\./);
      await start(cwd,"speech","Fast English");
      for(const [key,name] of [["S","small"],["A","base.en"],["4","base.en"],["B","base.en"],["4","base.en"]]){
        const menu=run(exe(cwd),["tools/home.mjs","--choose","--offline"],key+"\nQ\n");
        assert.match(menu,/Local speech ready/);
        if(key==="A")assert.match(voice("status"),/Automatic prefers Fast English/);
        assert(voice("status").includes("Model "+name+"."));
      }
      console.log("Verified offline switching and repair with both models.");
    }
  }
}finally{
  // Only this run's disposable host profile. Never delete supplied packages.
  rmSync(root,{recursive:true,force:true,maxRetries:5});
}
