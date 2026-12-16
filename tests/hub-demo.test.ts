// Optional sender path points to the separately maintained Tugboat source.
import {test,type TestContext} from "node:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import assert from "node:assert/strict";
import {demo} from "../tools/hub-demo.mjs";
import {freePort} from "./harness.mjs";

const sender=process.env.HUB_TEST_SENDER;
async function sample(t:TestContext,sender?:string){
  const home=await demo({hostPort:await freePort(),phonePort:await freePort(),sender});
  t.after(()=>home.close());
  const token=/window\.MEADOW_TOKEN = "([\w-]+)"/.exec(await (await fetch(home.url)).text())![1];
  const call=async(url:string,action:string,params={},status=200)=>{
    const origin=new URL(url).origin;
    const res=await fetch(origin+"/api/hub",{method:"POST",headers:{
      Origin:origin,"Content-Type":"application/json",...(url===home.url?{"x-meadow-token":token}:{})},
      body:JSON.stringify({action,params})});
    assert.equal(res.status,status);
    return (await res.json()).result;
  };
  return {home,call};
}

test("temporary home, sample phone, completion and reopening through the local API",async t=>{
  const {home,call}=await sample(t,sender);
  assert.match(await (await fetch(home.phone)).text(),/window.MEADOW_PHONE = true/);
  const wall=await call(home.url,"home");
  assert.ok(wall.sample&&wall.events.length);
  assert.equal(wall.member,null);
  const lee=await call(home.phone,"home");
  assert.equal(lee.member,"Lee");
  await call(home.phone,"manage",{},403);
  const job=lee.tasks.find((job:{text:string})=>job.text==="Pack the green towel");
  assert.ok(job);
  async function status(expected:RegExp) {
    if(!sender)return;
    for(let i=0;i<30;i++){
      const state=await call(home.url,"home");
      if(expected.test(state.demo.sender))return;
      await new Promise(r=>setTimeout(r,125));
    }
    assert.fail("No matching receipt from the sender");
  }
  await status(/Waiting/);
  for(const [action,expected,receipt] of [["claim","accepted",/taken/],["done","done",/No reminder/],["undo","accepted",/taken/],["release","open",/Waiting/]] as const){
    const next=await call(home.phone,action,{id:job.id,revision:job.revision++});
    assert.equal(next.tasks.find((x:{id:string})=>x.id===job.id).status,expected);
    await status(receipt);
  }
  // A home with just the computer and a linked display has no personal
  // phone. Check that Tugboat also handles a direct household completion.
  await call(home.phone,"finishHere",{id:job.id,revision:job.revision},403);
  for(const [action,expected,receipt] of [["finishHere","done",/No reminder/],["reopenHere","open",/Waiting/]] as const){
    const next=await call(home.url,action,{id:job.id,revision:job.revision++});
    assert.equal(next.tasks.find((x:{id:string})=>x.id===job.id).status,expected);
    await status(receipt);
  }
  assert.ok((await call(home.url,"home")).tasks.every((x:any)=>!("by" in x)));
  if(sender){
    const {links}=await call(home.url,"manage");
    await call(home.url,"disconnect",{id:links[0].id});
    await status(/Disconnected/);
  }
});

// Exercise the real sender when provided. Neither project needs the other to build.
if(sender) test("a lost reply, restarting the sender and an offline disconnect leave one household task",async t=>{
  const {home,call}=await sample(t);
  const origin=new URL(home.url).origin;
  const {adults}=await call(home.url,"manage");
  const {secret,links}=await call(home.url,"connect",{person:adults[0].id});
  const {HubBridge}=await import(pathToFileURL(resolve(sender)).href);
  const dir=mkdtempSync(join(tmpdir(),"hub-sender-"));
  const file=join(dir,"outbox.sqlite");
  let mode="lost",requests=0;
  const send:typeof fetch=async(url,init)=>{
    requests++;
    if(mode==="offline")throw Error("Simulated outage");
    const res=await fetch(url,init);
    if(mode==="lost"){
      await res.arrayBuffer();
      throw Error("Simulated loss after the home replied");
    }
    return res;
  };
  const reopen=()=>new HubBridge(file,origin,secret,send);
  let client=reopen();
  t.after(()=>{client.close();rmSync(dir,{recursive:true,force:true});});
  const ref="only-in-the-personal-outbox",title="Bring the watering can";
  const received=async()=>(await call(home.url,"home")).tasks.filter((x:{text:string})=>x.text===title);
  client.share(ref,title);
  assert.equal((await client.sync(ref)).delivery,"offline");
  const [task]=await received();
  assert.ok(task&&!JSON.stringify(task).includes(ref));
  await call(home.phone,"claim",{id:task.id,revision:task.revision});
  client.close();
  client=reopen();
  mode="ok";
  const replay=await client.sync(ref);
  assert.equal(replay.status,"accepted");
  assert.equal(replay.delivery,"confirmed");
  assert.equal((await received()).length,1);

  mode="offline";
  await call(home.phone,"done",{id:task.id,revision:replay.homeRevision});
  assert.equal((await client.sync(ref)).stopReminding,false);
  mode="ok";
  assert.equal((await client.sync(ref)).stopReminding,true);
  await call(home.phone,"undo",{id:task.id,revision:(await received())[0].revision});
  assert.equal((await client.sync(ref)).stopReminding,false);
  client.revise(ref,"A replacement that must never arrive");
  mode="offline";
  assert.equal((await client.sync(ref)).delivery,"offline");
  await call(home.url,"disconnect",{id:links[0].id});
  mode="ok";
  assert.equal((await client.sync(ref)).delivery,"unlinked");
  const sent=requests;
  client.close();
  client=reopen();
  assert.equal((await client.sync(ref)).delivery,"unlinked");
  assert.equal(requests,sent);
  assert.equal((await received()).length,1);
  await call(home.phone,"done",{id:task.id,revision:(await received())[0].revision});
  assert.equal((await received())[0].status,"done");
  assert.equal((await client.sync(ref)).stopReminding,false);
});

if(sender) test("a sample can stop while a status reply is still on the way",{timeout:12000},async t=>{
  const request=globalThis.fetch;
  const arrived=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
  let count=0;
  t.mock.method(globalThis,"fetch",async (url:string,init:RequestInit)=>{
    const response=await request(url,init);
    if(url.endsWith("/api/household/v1")&&++count===2){
      arrived.resolve();
      await release.promise;
    }
    return response;
  });
  const {home}=await sample(t,sender);
  try{
    await arrived.promise;
    home.close();
  }finally{release.resolve();}
  await new Promise(r=>setImmediate(r));
});
