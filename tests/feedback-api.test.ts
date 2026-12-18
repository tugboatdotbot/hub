// Real HTTP envelopes, synthetic screens and a disposable local store.
// Authentication is upstream of hubCall. No provider or home credentials.
import {test,type TestContext} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {once} from "node:events";
import {hubCall} from "../src/core/server.ts";
import {openDatabase} from "../src/core/db.ts";
import {Wall} from "../src/core/wall.ts";
import {WALL} from "../src/core/lock.ts";
import {loadRegistry} from "../src/core/registry.ts";
import {offerFeedback,closeFeedback} from "../src/core/feedback.ts";
import {offerInterpretation} from "../src/core/ask.ts";

async function fixture(t:TestContext){
  const dir=mkdtempSync(join(tmpdir(),"hub-feedback-api-"));
  const file=join(dir,"fixture.sqlite"),db=openDatabase(file);
  const registry=loadRegistry(fileURLToPath(new URL("../src/extensions",import.meta.url)));
  const wall=new Wall(db,registry,{test:false,weather:false,tickMs:30000});
  const tablet={phone:true,person:null,device:"kitchen"};
  wall.phone={identity:true,currentIds:()=>new Set([tablet.device]),
    devices:()=>[{id:tablet.device,pairedAt:Date.now()}]} as any;
  offerFeedback(wall,file);
  const server=createServer((req,res)=>void hubCall(req,res,wall,()=>req.url==="/tablet"?tablet:WALL));
  t.after(()=>{
    server.close();server.closeAllConnections();closeFeedback(wall);
    wall.stop();db.close();rmSync(dir,{recursive:true,force:true});
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const a=server.address();
  assert.ok(a&&typeof a!=="string");
  async function post(body:string,linked=false){
    const res=await fetch("http://127.0.0.1:"+a.port+(linked?"/tablet":"/host"),
      {method:"POST",headers:{"Content-Type":"application/json"},body});
    assert.equal(res.headers.get("Cache-Control"),"no-store");
    return {status:res.status,...await res.json() as any};
  }
  const pc=(action:string,params={})=>post(JSON.stringify({action,params}));
  const linked=(action:string,params={})=>post(JSON.stringify({action,params}),true);
  const list=async()=>(await pc("feedbackList")).result.entries;
  return {wall,post,pc,linked,list,device:tablet.device};
}

test("one failed request per turn, optional reporting of a success and loss of access",async t=>{
  const {pc,linked,list,device}=await fixture(t);
  const p={text:"Can you fold the clouds?",requestId:"kitchen-trial-101"};
  assert.deepEqual((await pc("home")).feedback,{enabled:false,manage:true});
  assert.equal((await pc("command",p)).feedback,undefined);
  assert.equal((await pc("feedbackSet",{enabled:true})).ok,true);
  assert.equal((await linked("home")).feedback,undefined);
  await pc("allowKitchen",{device});
  assert.deepEqual((await linked("home")).feedback,{enabled:true,manage:false});
  const error=await pc("command",p);
  assert.equal(error.code,"unrecognized");
  assert.equal(error.feedback.reported,false);
  const review=await linked("voiceShortcut",p);
  assert.notEqual(review.feedback.id,error.feedback.id);
  assert.deepEqual((await linked("voiceShortcut",p)).feedback,review.feedback);
  assert.equal((await linked("feedbackWrong",{id:error.feedback.id})).ok,false);
  const id=review.feedback.id;
  for(let i=0;i<2;i++)assert.deepEqual((await linked("feedbackWrong",{id})).result,{id,reported:true});
  assert.equal((await linked("feedbackList")).status,403);
  const success=await linked("voiceShortcut",{text:"What time is it?",requestId:"kitchen-trial-102"});
  const rows=await list();
  assert.equal(rows.length,2);
  assert.deepEqual(rows.map((r:any)=>[r.source,r.mode,r.reason,r.reported]),
    [["linked","speech","unknown",true],["home","typed","unknown",false]]);
  assert.equal((await linked("feedbackWrong",{id:success.feedback.id})).ok,true);
  assert.equal((await list())[0].reason,"wrong");
  await pc("stopKitchen",{device});
  assert.equal((await linked("home")).feedback,undefined);
  await pc("allowKitchen",{device});
  assert.equal((await linked("feedbackWrong",{id})).ok,false);
});

test("a late interpretation cannot resurrect a cleared turn or cross a change of consent",async t=>{
  const {wall,pc,list}=await fixture(t);
  const pending=()=>Promise.withResolvers<void>();
  let started=pending(),release=pending();
  offerInterpretation(wall,{ready:async()=>"ready",propose:async()=>{
    started.resolve();await release.promise;
    return {kind:"clarify",day:"",period:"",detail:""};
  }});
  const {key}=(await pc("setAskAI",{enabled:true})).result;
  for(const step of ["enable","clear","disable","complete"]){
    started=pending();release=pending();
    const response=pc("interpretAsk",{key,mode:"speech",requestId:"delayed-turn-"+step,text:"Can I have one?"});
    await started.promise;
    if(step==="clear")await pc("feedbackClear");
    if(step==="disable")await pc("feedbackSet",{enabled:false});
    await pc("feedbackSet",{enabled:true});
    release.resolve();
    const result=await response;
    assert.equal(result.result.kind,"review");
    assert.equal(!!result.feedback,step==="complete");
    assert.equal((await list()).length,step==="complete"?1:0);
  }
  assert.equal((await list())[0].reason,"clarify");
});

test("a real JPEG can accompany a submitted bug without enlarging other requests",async t=>{
  const {post,pc,linked,list,device}=await fixture(t);
  const image="data:image/jpeg;base64,"+readFileSync(new URL("../assets/previews/wall.jpg",import.meta.url)).toString("base64");
  const report={requestId:"kitchen-report-01",text:"A button overlaps the clock.",image};
  assert.equal((await pc("feedbackReport",report)).status,413);
  await pc("feedbackSet",{enabled:true});
  await pc("allowKitchen",{device});
  const receipt=await linked("feedbackReport",report);
  assert.equal(receipt.status,200);
  const {id}=receipt.result;
  assert.deepEqual((await linked("feedbackReport",report)).result,receipt.result);
  const rows=await list();
  assert.equal(rows.length,1);
  assert.equal(rows[0].reason,"bug");
  assert.equal(rows[0].hasImage,true);
  assert.equal(Object.hasOwn(rows[0],"image"),false);
  assert.equal((await linked("feedbackImage",{id})).status,403);
  assert.deepEqual((await pc("feedbackImage",{id})).result,{image});
  assert.equal((await pc("command",report)).status,413);
  assert.equal((await post('{"action":"feedbackReport","action":"home","params":'+JSON.stringify(report)+'}')).status,413);
  assert.equal((await pc("feedbackReport",{...report,image:"X".repeat(353*1024)})).status,413);
  assert.equal((await pc("feedbackDelete",{id})).ok,true);
  assert.equal((await list()).length,0);
  assert.equal((await pc("feedbackImage",{id})).ok,false);
});
