import {linked} from "./linked-client.ts";
import {test} from "node:test";
import assert from "node:assert/strict";
import {spawn,spawnSync, type ChildProcessWithoutNullStreams} from "node:child_process";
import {mkdtempSync,rmSync,existsSync,readFileSync,mkdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {once} from "node:events";
import {createServer} from "node:net";
import {randomInt} from "node:crypto";
import {packTrial} from "../tools/pack-trial.mjs";

async function block(){
  for(let i=0;i<20;i++){
    // A port assigned by listen(0) often has its immediate neighbor assigned to
    // another parallel test. Pick all four below the usual ephemeral ranges.
    const port=randomInt(4000,7500)*4;
    const servers=[];
    try{
      for(let j=0;j<4;j++){
        const s=createServer();
        servers.push(s);
        s.listen(port+j,"127.0.0.1");
        await once(s,"listening");
      }
      return port;
    }catch{}finally{for(const s of servers)s.close();}
  }
  throw Error("No local port block available.");
}

test("saved home survives desktop stops, sample runs and updates, pairing stays optional", {timeout:45000},async t=>{
  const dir=mkdtempSync(join(tmpdir(),"hub desktop "));
  const profile=join(dir,"profile");
  const port=await block();
  const origin="http://127.0.0.1:"+port;
  const phone="http://127.0.0.1:"+(port+1);
  let proc:ChildProcessWithoutNullStreams|undefined;
  let token="";
  let tablet:ReturnType<typeof linked>;
  const installer=join(dir,"version one");
  packTrial(installer,{catalog:true});
  async function stop(){
    if(!proc||proc.exitCode!==null||proc.signalCode!==null)return;
    const closed=once(proc,"exit");
    proc.stdin.end();
    assert.equal((await closed)[0],0);
  }
  t.after(async()=>{try{await stop();}finally{rmSync(dir,{recursive:true,force:true,maxRetries:3});}});
  async function start(args:string[],cwd=installer,choice="",mode:"offline"|"desktop"|"termux"="offline"){
    // Exercise the normal launch path without a real weather request,
    // installed CLI, account or home. The parent tests only loopback.
    const stub="data:text/javascript,"+encodeURIComponent("globalThis.fetch=async()=>new Response(null,{status:503});");
    const child=proc=spawn(process.execPath,["--import",stub,"tools/home.mjs","--managed",...(mode==="offline"?["--offline"]:[]),...args],{
      env:{...process.env,HUB_HOME_PORT:String(port),HUB_LOOPBACK_ONLY:"1",LOCALAPPDATA:profile,XDG_DATA_HOME:profile,PATH:"",
        TERMUX_VERSION:mode==="termux"?"test":"",PREFIX:"",CODEX_HOME:join(profile,"codex"),MEADOW_AI_MODEL:"ignored"},
      cwd,windowsHide:true});
    if(choice)child.stdin.write(choice+"\n");
    let log="";
    child.stdout.on("data",s=>log+=s);
    child.stderr.on("data",s=>log+=s);
    for(let i=0;i<120&&!log.includes("HUB_READY ")&&child.exitCode===null;i++)await new Promise(r=>setTimeout(r,50));
    const url=(args.includes("--demo")||choice==="1")?"http://127.0.0.1:"+(port+2):origin;
    assert.ok(log.includes("HUB_READY "+url+"/hub"),log);
    token=/MEADOW_TOKEN = "([\w-]+)"/.exec(await (await fetch(url+"/hub")).text())![1];
    return url;
  }
  async function call(action:string,params={},url=origin,cookie="",expected=200){
    const r=url===phone?await tablet("/api/hub",cookie,{action,params}):await fetch(url+"/api/hub",{method:"POST",headers:{"Content-Type":"application/json",Origin:url,
      ...(cookie?{cookie}:{"x-meadow-token":token})},body:JSON.stringify({action,params})});
    assert.equal(r.status,expected);
    return (await r.json()).result;
  }
  async function catalog(url:string,eligible:boolean){
    const request=(action:string,key=token,origin=url)=>fetch(url+"/api/library",{method:"POST",
      headers:{"Content-Type":"application/json","X-Meadow-Token":key,Origin:origin},
      body:JSON.stringify({action,params:action==="list"?{}:{enabled:false}})});
    const ask=await fetch(url+"/api/hub",{method:"POST",
      headers:{"Content-Type":"application/json","X-Meadow-Token":token,Origin:url},
      body:JSON.stringify({action:"home",params:{}})});
    assert.equal(ask.status,200);
    assert.deepEqual((await ask.json()).ask,eligible?{enabled:false,key:""}:undefined);
    const listed=await request("list");
    assert.equal(listed.status,200);
    const {result}=await listed.json();
    if(eligible)assert.equal(result.chatGptSetup,true);
    else assert.ok(!("chatGptSetup" in result));
    assert.equal(result.provider,"Offline templates");
    // Turning off has no status or account side effects.
    assert.equal((await request("chatGptSetup")).status,eligible?200:403);
    assert.equal((await request("chatGptSetup","wrong")).status,403);
    assert.equal((await request("chatGptSetup",token,"http://other.invalid")).status,403);
  }
  // A private home must also start with its optional linked port already occupied.
  // Holding that socket throughout startup proves it did not try to expose a listener.
  const occupied=createServer();
  occupied.listen(port+1,"127.0.0.1");
  await once(occupied,"listening");
  try{await start(["--choose"],installer,"2");}finally{
    const released=once(occupied,"close");
    occupied.close();
    await released;
  }
  await catalog(origin,false);
  // A saved offline home offers feedback without signing in. Only the
  // owner's explicit opt-in should survive the stop and package change.
  const feedbackFile=join(profile,"Tugboat Hub","Home","household.sqlite3.feedback.sqlite3");
  assert.equal(existsSync(feedbackFile),false);
  assert.deepEqual(await call("feedbackSet",{enabled:true}),{enabled:true,manage:true});
  assert.equal(existsSync(feedbackFile),true);
  await call("command",{text:"Why are the stars green?"},origin,"",400);
  assert.equal((await call("feedbackList")).entries.length,1);
  const history=await call("history");
  assert.ok(history.notes[0].title.startsWith("v"+history.version+" "));
  const shippedNotes=readFileSync(join(installer,"CHANGELOG.md"),"utf8");
  const releases=[...shippedNotes.matchAll(/^## (.+)$/gm)].map(m=>m[1].trim());
  assert.deepEqual(history.notes.map((n:{title:string})=>n.title),releases);
  assert.ok(history.notes.every((n:{items:string[]})=>n.items.length>0));
  assert.equal((await call("home")).setup.paired,false);
  await call("pairing",{},origin,"",403);
  await assert.rejects(fetch(phone+"/hub"));
  await call("add",{text:"Pack the picnic",requestId:"first-household-task"});
  // A second launcher on a different port must not race the first one's in-memory state.
  const second=spawnSync(process.execPath,["tools/home.mjs","--managed","--offline"],{
    env:{...process.env,HUB_HOME_PORT:String(await block()),LOCALAPPDATA:profile,XDG_DATA_HOME:profile},
    cwd:installer,windowsHide:true,timeout:10000,encoding:"utf8"});
  assert.equal(second.status,1,second.stderr);
  assert.match(second.stderr,/HUB_IN_USE/);
  assert.equal((await call("home")).tasks.length,1);
  // Even an ungraceful exit must release the lock without deleting a stale file by hand.
  const closed=once(proc!,"exit");
  proc!.kill("SIGKILL");
  await closed;
  await start([]);
  assert.equal((await call("home")).tasks[0].text,"Pack the picnic");
  await stop();
  assert.ok(existsSync(join(profile,"Tugboat Hub","Home","household.sqlite3")));
  const demo=await start(["--choose"],installer,"1","desktop");
  await catalog(demo,false);
  const sample=await call("home",{},demo);
  await call("feedbackList",{},demo,"",403);
  await call("feedbackSet",{enabled:true},demo,"",403);
  assert.ok(sample.demo&&sample.tasks.every((t:any)=>t.text!=="Pack the picnic"));
  await stop();
  const updated=join(dir,"version two");
  packTrial(updated,{catalog:true});
  await start(["--choose"],updated,"3");
  assert.deepEqual((await call("home")).tasks.map((t:any)=>t.text),["Pack the picnic"]);
  const {code,generation,pin,urls}=await call("pairing");
  assert(urls.every((s:string)=>s.startsWith("https://")));
  await assert.rejects(fetch(phone+"/hub"));
  tablet=linked(profile,phone,pin);
  const pair=await tablet("/pair","",{code});
  assert.ok(pair.ok);
  const cookie=(await pair.json()).token;
  assert.equal((await tablet("/pair","",{code})).status,403);
  assert.equal((await tablet("/hub")).status,401);
  assert.equal((await tablet("/wall",cookie)).status,403);
  assert.equal((await tablet("/api/library",cookie,{action:"enable",params:{}})).status,403);
  assert.equal((await tablet("/api/call",cookie,{method:"phone.code"})).status,403);
  assert.notEqual((await call("pairingState")).generation,generation);
  await call("pairing",{},phone,cookie,403);
  await stop();
  await start(["--lan"],updated);
  const unapproved=await call("home",{},phone,cookie);
  assert.equal(unapproved.member,null);
  assert.deepEqual(unapproved.tasks,[]);
  const screen=(await call("manage")).screens[0];
  assert.equal(screen.id.slice(-5),unapproved.screen);
  await call("showTasks",{device:screen.id},phone,cookie,403);
  await call("showTasks",{device:screen.id});
  const display=await call("home",{},phone,cookie);
  assert.ok(display.display && !display.member);
  assert.equal(display.tasks[0].text,"Pack the picnic");
  assert.ok(!("by" in display.tasks[0]));
  await call("claim",display.tasks[0],phone,cookie,403);
  const timer={text:"Could you set a timer for five minutes, please?",requestId:"linked-timer-1",quick:true};
  const milk={text:"Put milk on the shopping list",requestId:"linked-shopping",quick:true};
  await call("allowKitchen",{device:screen.id},phone,cookie,403);
  await call("command",timer,phone,cookie,403);
  await call("command",milk,phone,cookie,403);
  await call("voiceShortcut",timer,phone,cookie,403);
  const report={text:"Test label",requestId:"packaged-feedback"};
  await call("feedbackReport",report,phone,cookie,403);
  await call("allowKitchen",{device:screen.id});
  assert.equal((await call("feedbackReport",report,phone,cookie)).reported,true);
  await call("feedbackList",{},phone,cookie,403);
  assert.deepEqual((await call("feedbackList")).entries.map((r:any)=>r.reason),["bug","unknown"]);
  await call("feedbackSet",{enabled:false});
  await call("feedbackReport",report,phone,cookie,403);
  assert.deepEqual((await call("feedbackList")).entries,[]);
  assert.equal((await call("voiceShortcut",{text:"Add task clean kitchen",quick:false},phone,cookie)).kind,"review");
  assert.equal((await call("voiceShortcut",{text:"Show my calendar"},phone,cookie)).kind,"review");
  assert.equal((await call("voiceShortcut",timer,phone,cookie)).kind,"timer");
  assert.equal((await call("command",timer,phone,cookie)).kind,"timer");
  assert.equal((await call("command",timer,phone,cookie)).kind,"timer");
  assert.equal((await call("home")).timers.length,1);
  const started=(await call("home",{},phone,cookie)).timers[0];
  const hostTimer=await call("command",{...timer,requestId:"another-home-timer"});
  assert.equal((await call("home",{},phone,cookie)).timers.filter((x:any)=>x.id).length,1);
  await call("cancelTimer",{id:hostTimer.timer.id},phone,cookie,403);
  await call("cancelTimer",{id:started.id},phone,cookie);
  assert.match((await call("command",timer,phone,cookie)).message,/already ended/);
  await call("cancelTimer",{id:hostTimer.timer.id});
  assert.equal((await call("home")).timers.length,0);
  assert.equal((await call("command",milk,phone,cookie)).kind,"list");
  assert.equal((await call("home",{},phone,cookie)).shopping,null);
  await call("command",{text:"Show the shopping list"},phone,cookie,403);
  const item=(await call("home")).shopping.items[0];
  assert.equal(item.text,"milk");
  await call("checkItem",{...item,done:true},phone,cookie,403);
  await call("showShopping",{device:screen.id});
  assert.deepEqual((await call("home",{},phone,cookie)).shopping.items,[item]);
  await call("checkItem",{...item,done:true},phone,cookie);
  await call("checkItem",{...item,done:true},phone,cookie,400);
  assert.ok((await call("home")).shopping.items[0].done);
  await call("hideShopping",{device:screen.id});
  assert.equal((await call("home",{},phone,cookie)).shopping,null);
  await call("command",{text:"Add task resign",requestId:"forbidden-task"},phone,cookie,403);
  await call("hideTasks",{device:screen.id});
  assert.ok((await call("home",{},phone,cookie)).kitchen);
  const askEvent={text:"Schedule my dentist appointment tomorrow at noon",requestId:"linked-appointment"};
  await call("voiceShortcut",askEvent,phone,cookie,403);
  const draft=await call("voiceShortcut",askEvent);
  assert.equal(draft.kind,"appointment");
  const event={...draft,id:"hub-dentist-appointment",revision:0};
  const hasAppointment=async()=>(await call("home",{offset:1})).events.some(e=>e.appointment?.id===event.id);
  await call("prepareAppointment",event);
  await call("saveAppointment",event,phone,cookie,403);
  assert.equal(await hasAppointment(),false);
  await call("allowBooking",{device:screen.id});
  assert.equal((await call("voiceShortcut",askEvent,phone,cookie)).kind,"appointment");
  await call("saveAppointment",event,phone,cookie);
  await call("saveAppointment",{...event,revision:1},phone,cookie,403);
  await call("stopBooking",{device:screen.id});
  assert.equal((await call("home",{offset:1},phone,cookie)).events.length,0);
  assert.equal(await hasAppointment(),true);
  await call("stopKitchen",{device:screen.id});
  await call("command",timer,phone,cookie,403);
  assert.deepEqual((await call("home",{},phone,cookie)).tasks,[]);
  await stop();
  await start(["--lan"],updated,"","desktop");
  const desktop=["win32","linux","darwin"].includes(process.platform);
  await catalog(origin,desktop);
  assert.equal((await tablet("/api/library",cookie,{action:"chatGptSetup",params:{enabled:true}})).status,403);
  for(const action of ["setAskAI","allowAskAI","interpretAsk"])
    await call(action,{enabled:true,device:screen.id,text:"Should I pack a raincoat tomorrow?"},phone,cookie,403);
  await call("unlinkScreen",{device:screen.id});
  assert.equal((await tablet("/hub",cookie)).status,401);
  await stop();
  await start(["--chatgpt"],updated);
  await catalog(origin,false);
  await stop();
  await start(["--chatgpt"],updated,"","desktop");
  await catalog(origin,desktop);
  await stop();
  await start([],updated,"","termux");
  await catalog(origin,false);
  await stop();
  await start([],updated,"","desktop");
  await catalog(origin,desktop);
  await assert.rejects(fetch(phone+"/hub"));
  assert.equal(await hasAppointment(),true);
  assert.equal((await call("home")).tasks.length,1);
});

test("portable menu matches the launcher and never shares on empty input, cancel or conflicting flags", {timeout:15000},t=>{
  const dir=mkdtempSync(join(tmpdir(),"hub menu "));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  const cwd=join(dir,"Meadow");
  packTrial(cwd,{catalog:true});
  assert.ok(readFileSync(join(cwd,"Try Tugboat Hub.cmd"),"utf8").includes("node tools\\home.mjs --open --choose"));
  assert.match(readFileSync(join(cwd,"Read me.txt"),"utf8"),/^Tugboat Hub[\s\S]+8842\/hub[\s\S]+8840\/hub/);
  for(const [input,extra] of [["",""],["\ninvalid\n",""],["0\n",""],["9\n",""],["q\n",""],["4\nQ\n",""],["2\n","--lan"]]){
    const r=spawnSync(process.execPath,["tools/home.mjs","--choose","--offline",...(extra?[extra]:[])],{
      cwd,env:{...process.env,HUB_LOOPBACK_ONLY:"1",LOCALAPPDATA:dir,XDG_DATA_HOME:dir,
        HUB_WHISPER_BIN:process.execPath,HUB_WHISPER_MODEL:join(dir,"missing.bin")},
      input,encoding:"utf8",windowsHide:true,timeout:2500});
    assert.equal(r.status,extra?1:0,r.stderr);
    if(input.startsWith("4")){
      assert.match(r.stderr,/Voice setup failed.*still type/);
      assert.equal(r.stdout.split("repair local voice").length,3);
    }
    if(extra)assert.match(r.stderr,/Choose a home/);
    else assert.match(r.stdout,/trusted home Wi-Fi/);
    assert.ok(!existsSync(join(dir,"Tugboat Hub")));
  }
});

test("the printed sample and saved addresses follow the original wall import and explicit overrides",t=>{
  const root=mkdtempSync(join(tmpdir(),"Hub addresses "));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:3}));
  const cwd=join(root,"package");
  packTrial(cwd,{catalog:true});
  const info=readFileSync(join(cwd,"Read me.txt"),"utf8");
  const ports=(override="")=>{
    const r=spawnSync(process.execPath,["--input-type=module","--eval",
      "import {homePort} from './tools/home-data.mjs'; console.log(JSON.stringify([homePort(),homePort()+2]));"],{
      cwd,env:{...process.env,LOCALAPPDATA:root,XDG_DATA_HOME:root,HUB_HOME_PORT:override},
      encoding:"utf8",windowsHide:true,timeout:5000});
    assert.equal(r.status,0,r.stderr);
    return JSON.parse(r.stdout);
  };
  const fresh=ports();
  assert.deepEqual(fresh,[8840,8842]);
  const dir=join(root,"Tugboat Hub","Home");
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,"from-meadow"),"8480\n");
  const imported=ports();
  assert.deepEqual(imported,[8480,8482]);
  for(const port of [...fresh,...imported])assert.ok(info.includes(String(port)));
  assert.deepEqual(ports("21330"),[21330,21332]);
});
