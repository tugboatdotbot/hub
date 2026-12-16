// Run the real packaged host with a private profile. Only the disposable
// copy is instrumented to simulate a sudden process failure.
import {linked as encryptedClient} from "./linked-client.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {appendFileSync,existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {randomInt} from "node:crypto";
import {join} from "node:path";
import {spawn,spawnSync} from "node:child_process";
import {once} from "node:events";
import {setTimeout as wait} from "node:timers/promises";
import {createServer} from "node:net";
import {packTrial} from "../tools/pack-trial.mjs";
import {taskXml} from "../tools/startup.mjs";

const sid="S-1-5-21-123-234-345-1002";
test("startup tasks use a limited owner account and expose LAN only on request",()=>{
  for(const boot of [false,true]){
    for(const linked of [false,true]){
      const xml=taskXml({folder:"C:\\Tugboat & kitchen",boot,linked,sid});
      assert.match(xml,/<Command>C:\\Tugboat &amp; kitchen\\runtime\\node.exe<\/Command>/);
      assert.equal(xml.includes(" --lan"),linked);
      assert.equal(xml.includes("<BootTrigger>"),boot);
      assert.equal(xml.includes("<LogonTrigger>"),!boot);
      assert.ok(xml.includes(boot?"<LogonType>Password":"<LogonType>InteractiveToken"));
      assert.match(xml,/<RunLevel>LeastPrivilege/);
      assert.match(xml,/<ExecutionTimeLimit>PT0S/);
      assert.ok(!xml.includes("<Password>"));
    }
  }
  for(const folder of ["\\\\files\\host","./Downloads","C:\\%other%"]){
    assert.throws(()=>taskXml({folder,sid,boot:false,linked:false}));
  }
});

async function ports(){
  for(let i=0;i<24;i++){
    const port=randomInt(10000,25000),pair=[createServer(),createServer()];
    try{
      for(const [idx,s] of pair.entries()){s.listen(port+idx,"127.0.0.1");await once(s,"listening");}
      return port;
    }catch{}finally{for(const s of pair)s.close();}
  }
  throw Error("Cannot find two test ports.");
}

test("a crashed host recovers one home and a pairing, refuses duplicates and stays down when stopped", {timeout:45000},async t=>{
  const root=mkdtempSync(join(tmpdir(),"Hub background "));
  const cwd=join(root,"package"),port=await ports();
  const url="http://127.0.0.1:"+port,lan="http://127.0.0.1:"+(port+1);
  const env={...process.env,LOCALAPPDATA:root,XDG_DATA_HOME:root,HUB_HOME_PORT:String(port),
    HUB_LOOPBACK_ONLY:"1",TUGBOAT_MODEL_DIR:join(root,"models"),CREW_TOOLS_DIR:join(root,"tools")};
  const tool="tools/host.mjs";
  packTrial(cwd,{catalog:true});
  const mark=join(root,"crash");
  appendFileSync(join(cwd,"tools/home.mjs"),
    "\nimport {existsSync as crashed,unlinkSync as reset} from 'node:fs';\n"+
    "const flag="+JSON.stringify(mark)+";setInterval(()=>{if(crashed(flag)){reset(flag);process.exit(33);}},50);\n");
  const call=(action:string)=>spawnSync(process.execPath,[tool,action,"--offline"].slice(0,action==="run"?3:2),{cwd,env,
    encoding:"utf8",windowsHide:true,timeout:12000});
  assert.match(call("status").stdout,/stopped/);
  const host=spawn(process.execPath,[tool,"run","--lan","--offline"],{cwd,env,windowsHide:true,timeout:38000});
  let log="";
  host.stdout.on("data",s=>log+=s);host.stderr.on("data",s=>log+=s);
  const exit=once(host,"exit");
  t.after(async()=>{
    if(host.exitCode===null&&host.signalCode===null)host.kill();
    await exit;
    rmSync(root,{recursive:true,force:true,maxRetries:5});
  });
  const ready=async(n:number)=>{
    for(let i=0;i<240 && host.exitCode===null;i++){
      if(log.includes("running · "+n+" restarts"))return;
      await wait(50);
    }
    assert.fail(log);
  };
  await ready(0);
  assert.match(call("status").stdout,/linked screens/);
  assert.equal(call("run").status,1);
  const html=await (await fetch(url+"/hub")).text();
  assert.match(html,/HUB_VOICE_LOCKED = true/);
  const token=html.match(/MEADOW_TOKEN = "([\w-]+)"/)![1];
  const api=async(action:string,params={})=>{
    const response=await fetch(url+"/api/hub",{method:"POST",headers:{Origin:url,
      "Content-Type":"application/json","X-Meadow-Token":token},body:JSON.stringify({action,params})});
    assert.equal(response.status,200);
    return (await response.json()).result;
  };
  const {code,pin}=await api("pairing");
  const tablet=encryptedClient(root,lan,pin);
  const link=await tablet("/pair","",{code});
  const cookie=(await link.json()).token;
  const text="Bring the yellow notebook";
  await api("add",{text,requestId:"host-crash-recovery"});
  writeFileSync(mark,"");
  await ready(1);
  assert.equal((await api("home")).tasks[0].text,text);
  const linked=await (await tablet("/hub",cookie)).text();
  assert.match(linked,/MEADOW_PHONE = true/);
  const record=join(root,"Tugboat Hub","Host","status.json");
  const info=readFileSync(record,"utf8");
  for(const secret of [text,token,cookie])assert(!info.includes(secret));
  assert.equal(JSON.parse(info).restarts,1);
  const stop=call("stop");
  assert.equal(stop.status,0,stop.stderr);
  assert.equal((await exit)[0],0);
  await assert.rejects(fetch(url+"/hub"));
  assert.match(call("status").stdout,/stopped/);
  assert(!existsSync(mark));
});

// A person returning to an already-running home should not have to start a
// second server, change sharing settings or guess the address after an update.
for(const linked of [false,true])test("launcher reopens the background home, "+(linked?"linked":"PC only"),{timeout:45000},async t=>{
  const root=mkdtempSync(join(tmpdir(),"Hub reopen "));
  const cwd=join(root,"package"),port=await ports(),url="http://127.0.0.1:"+port+"/hub";
  const env={...process.env,LOCALAPPDATA:root,XDG_DATA_HOME:root,HUB_HOME_PORT:String(port),
    HUB_LOOPBACK_ONLY:"1",HUB_VOICE:"off",TUGBOAT_MODEL_DIR:join(root,"models"),CREW_TOOLS_DIR:join(root,"tools")};
  const tool="tools/host.mjs",launcher=["tools/home.mjs","--choose","--offline"];
  packTrial(cwd,{catalog:true});
  // The new launcher has different defaults. It must use the active host's port.
  const opts={cwd,env:{...env,HUB_HOME_PORT:String(port+4)},windowsHide:true,timeout:10000};
  const menu=(input:string)=>{
    const r=spawnSync(process.execPath,launcher,{...opts,input:input+"\n",encoding:"utf8"});
    assert.equal(r.status,0,r.stderr);
    return r.stdout;
  };
  assert.doesNotMatch(menu("Q"),/Open my running home/);
  const host=spawn(process.execPath,[tool,"run","--offline",...(linked?["--lan"]:[])],{cwd,env,windowsHide:true,timeout:37000});
  const exit=once(host,"exit");
  let log="";
  host.stdout.on("data",s=>log+=s);
  host.stderr.on("data",s=>log+=s);
  t.after(async()=>{
    if(host.exitCode===null&&host.signalCode===null)host.kill();
    await exit;
    rmSync(root,{recursive:true,force:true,maxRetries:5});
  });
  for(let i=0;i<200&&host.exitCode===null&&!log.includes("running · 0 restarts");i++)await wait(50);
  assert.match(log,/running · 0 restarts/);
  const show=menu("0");
  assert.ok(show.includes("Open my running home ("+(linked?"linked screens":"this PC only")+")"),show);
  assert.ok(show.includes("already running at "+url));
  assert.doesNotMatch(show,/MEADOW_TOKEN|HUB_BUILD|HUB_READY|Press Ctrl\+C/);
  assert.match(menu(linked?"3":"2"),/already running at/);
  const other=menu(linked?"2":"3");
  assert.match(other,/kept its access settings/);
  assert.doesNotMatch(other,/already running at/);
  // Simulate reopening from a newer folder. It must not claim an update.
  writeFileSync(join(cwd,"src","version.json"),JSON.stringify({version:"9.8.0-preview.100"}));
  assert.match(menu("0"),/Opening it does not update it/);
  const record=join(root,"Tugboat Hub","Host","status.json");
  const current=JSON.parse(readFileSync(record,"utf8"));
  assert.equal(current.linked,linked);
  assert.equal(current.restarts,0);
  assert.equal((await fetch(url)).status,200);

  const prompt=spawn(process.execPath,launcher,{...opts,timeout:18000});
  const closed=once(prompt,"exit");
  let output="";
  prompt.stdout.on("data",s=>output+=s);
  for(let i=0;i<100&&!output.includes("Enter a number");i++)await wait(50);
  assert.match(output,/Open my running home/);
  const stop=spawnSync(process.execPath,[tool,"stop"],{cwd,env,encoding:"utf8",windowsHide:true,timeout:11500});
  assert.equal(stop.status,0,stop.stderr);
  assert.equal((await exit)[0],0);
  // Even a leftover "running" record cannot launch a stale address.
  writeFileSync(record,JSON.stringify(current));
  prompt.stdin.end("0\nQ\n");
  assert.equal((await closed)[0],0);
  assert.match(output,/No background home is ready/);
  assert.doesNotMatch(output,/already running at/);
  assert.doesNotMatch(menu("Q"),/Open my running home/);
});
