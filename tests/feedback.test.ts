import {test,type TestContext} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync,readFileSync,writeFileSync,existsSync,mkdirSync,readdirSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {now,setOffset} from "../src/core/clock.ts";
import {backup,copyBytes,openDatabase,VERSION} from "../src/core/db.ts";
import {Wall,SAMPLE_FAMILY} from "../src/core/wall.ts";
import {WALL,type Asker} from "../src/core/lock.ts";
import {Refusal} from "../src/core/refusal.ts";
import {loadRegistry} from "../src/core/registry.ts";
import {hubRequest} from "../src/core/hub.ts";
import {feedbackState,feedbackAction,observeFeedback,offerFeedback,closeFeedback,feedbackEpoch,forgetFeedbackScreen} from "../src/core/feedback.ts";
import {exportHome,importHome} from "../tools/transfer.mjs";

const registry=loadRegistry(fileURLToPath(new URL("../src/extensions",import.meta.url)));
const tab={device:"fictional-kitchen",phone:true,person:null};
const other={device:"fictional-desk",phone:true,person:null};
const words="Could you fit swimming in?";
const jpeg="data:image/jpeg;base64,"+readFileSync(new URL("../assets/previews/guide.jpg",import.meta.url)).toString("base64");
const failed={mode:"speech",kind:"appointment",text:words,reason:"appointment",requestId:"fictional-request-1"};
const bug={requestId:"report-test-011",text:"  The label is too small.  ",image:jpeg};
const is=(status:number)=>(error:unknown)=>error instanceof Refusal&&error.status===status;
function home(t:TestContext,tablet=false){
  const dir=mkdtempSync(join(tmpdir(),"hub-feedback-"));
  const file=join(dir,tablet?"tablet-home.sqlite":"household.sqlite3");
  const side=file+".feedback.sqlite3";
  const db=openDatabase(file);
  const wall=new Wall(db,registry,{test:false,tickMs:30000,weather:false});
  const ids=new Set([tab.device,other.device]);
  wall.phone={identity:true,devices:()=>[...ids].map(id=>({id,pairedAt:now()})),currentIds:()=>ids} as any;
  t.after(()=>{setOffset(0);wall.stop();db.close();rmSync(dir,{recursive:true,force:true,maxRetries:3});});
  offerFeedback(wall,file);
  const call=(action:string,p:Record<string,unknown>={},from:Asker=WALL)=>feedbackAction(wall,from,action,p) as any;
  const list=()=>call("feedbackList").entries;
  const set=(enabled=true)=>call("feedbackSet",{enabled});
  const kitchen=(from:Asker)=>hubRequest(wall,WALL,"allowKitchen",{device:from.device});
  return {wall,file,dir,side,call,list,set,kitchen,ids};
}

test("disabled until explicitly enabled, no storage or controls in samples and tests",t=>{
  const {wall,file,side,call,set}=home(t);
  assert.deepEqual(feedbackState(wall,WALL),{enabled:false,manage:true});
  assert.equal(observeFeedback(wall,WALL,failed),undefined);
  assert.throws(()=>call("feedbackReport",bug),is(403));
  assert.throws(()=>call("feedbackSet",{enabled:"true"}),is(400));
  assert.equal(existsSync(side),false);
  offerFeedback(wall,":memory:");
  assert.equal(feedbackState(wall,WALL),undefined);
  for(const option of ["test","calendarSample","weatherSample"] as const){
    wall.opts[option]=true;offerFeedback(wall,file);
    assert.equal(feedbackState(wall,WALL),undefined);assert.throws(set,is(403));
    wall.opts[option]=false;
  }
  wall.demo={hostPort:0,phonePort:0};
  offerFeedback(wall,file);
  assert.equal(feedbackState(wall,WALL),undefined);
  assert.throws(set,is(403));
  assert.equal(existsSync(side),false);
});

test("failures persist once, successful text stays in memory until marked, reporting never reruns a command",t=>{
  const {wall,side,file,set,call,list}=home(t);
  set();
  const receipt=observeFeedback(wall,WALL,{...failed,mode:"conversation"})!;
  assert.deepEqual(Object.keys(receipt).sort(),["id","reported"]);
  assert.equal(receipt.reported,false);
  assert.deepEqual(observeFeedback(wall,WALL,failed),receipt);
  assert.equal(observeFeedback(wall,WALL,{...failed,text:"Different text"}),undefined);
  assert.equal(list().length,1);
  assert.deepEqual({...list()[0],at:0},{id:receipt.id,at:0,text:words,mode:"conversation",reason:"appointment",kind:"appointment",
    source:"home",version:VERSION,hasImage:false,reported:false});
  const successful=observeFeedback(wall,WALL,{mode:"typed",text:"Add basil to shopping",kind:"list"})!;
  assert.ok(!readFileSync(side).includes("Add basil"));
  assert.throws(()=>call("feedbackWrong",{id:successful.id,text:"replacement"}),is(400));
  for(const item of [receipt,successful,successful])
    assert.deepEqual(call("feedbackWrong",{id:item.id}),{id:item.id,reported:true});
  assert.deepEqual(list().map((e:any)=>e.reason).sort(),["appointment","wrong"]);
  assert.ok(list().every((e:any)=>e.reported));
  assert.equal((hubRequest(wall,WALL,"home",{}) as any).shopping.items.length,0);
  assert.ok(!readFileSync(side).includes(failed.requestId));
  closeFeedback(wall);offerFeedback(wall,file);
  assert.equal(feedbackState(wall,WALL)?.enabled,true);
  assert.equal(list().length,2);
  assert.throws(()=>call("feedbackWrong",{id:receipt.id}),is(409));
});

test("linked kitchen can submit only its own reports, never see history, manage settings or report after revocation",t=>{
  const {wall,call,set,list,kitchen,ids,side}=home(t);
  set();kitchen(tab);
  assert.deepEqual(feedbackState(wall,tab),{enabled:true,manage:false});
  const {id}=observeFeedback(wall,tab,failed)!;
  const report=call("feedbackReport",bug,tab);
  for(const who of [other,{...tab,person:"p1"},{...tab,person:"p3"},{...WALL}]){
    assert.equal(feedbackState(wall,who),undefined);
    assert.equal(observeFeedback(wall,who,failed),undefined);
    assert.throws(()=>call("feedbackWrong",{id},who),is(403));
    assert.throws(()=>call("feedbackReport",bug,who),is(403));
  }
  for(const action of ["feedbackList","feedbackSet","feedbackClear","feedbackDelete","feedbackImage"])
    assert.throws(()=>call(action,{id:report.id},tab),is(403));
  kitchen(other);
  for(const who of [other,WALL])assert.throws(()=>call("feedbackWrong",{id},who),is(409));
  assert.deepEqual(call("feedbackWrong",{id},tab),{id,reported:true});
  assert.equal(list().length,2);
  assert.ok(list().every((e:any)=>e.source==="linked"));
  assert.ok(!readFileSync(side).includes(tab.device));
  ids.delete(tab.device);
  assert.throws(()=>call("feedbackWrong",{id},tab),is(403));
  ids.add(tab.device);
  hubRequest(wall,WALL,"stopKitchen",{device:tab.device});
  forgetFeedbackScreen(wall,tab.device);
  assert.equal(feedbackState(wall,tab),undefined);
  kitchen(tab);
  assert.throws(()=>call("feedbackWrong",{id},tab),is(409));
});

test("household PIN gates history, screenshots, deletion and changes even on the host",t=>{
  const {wall,set,call}=home(t);
  wall.changeSettings({people:SAMPLE_FAMILY});
  set();
  const {id}=call("feedbackReport",bug);
  wall.lock.setPin(WALL,wall.settings.people,"4731");
  wall.lock.close(WALL);
  for(const action of ["feedbackList","feedbackSet","feedbackClear","feedbackImage","feedbackDelete"])
    assert.throws(()=>call(action,{id}),e=>e instanceof Refusal&&e.code==="pin");
  wall.lock.unlock(WALL,"4731",now());
  assert.equal(call("feedbackImage",{id}).image,jpeg);
  setOffset(301_000);
  assert.throws(()=>call("feedbackList"),is(403));
});

test("explicit reports with optional bounded JPEG, idempotent retry and individual deletion",t=>{
  const {wall,call,list,set,file,side}=home(t);
  set();
  const receipt=call("feedbackReport",bug);
  assert.equal(receipt.reported,true);
  assert.deepEqual(call("feedbackReport",bug),receipt);
  assert.throws(()=>call("feedbackReport",{...bug,text:"Another report"}),is(409));
  closeFeedback(wall);offerFeedback(wall,file);
  assert.deepEqual(call("feedbackReport",bug),receipt);
  assert.equal(list().length,1);
  const entry=list()[0];
  assert.equal(entry.text,bug.text.trim());
  assert.equal(entry.hasImage,true);
  assert.equal(entry.reason,"bug");
  assert.equal(entry.image,undefined);
  assert.equal(call("feedbackImage",{id:entry.id}).image,jpeg);
  assert.ok(!readFileSync(side).includes(bug.requestId));
  for(const changes of [{text:" "},{text:"x".repeat(801)},{requestId:42},{audio:"clip"},
    {image:"file:///sdcard/shot.jpg"},{image:jpeg+"!"},{image:"data:image/jpeg;base64,/9j/2Q=="},
    {image:"data:image/jpeg;base64,"+"A".repeat(327684)}])
    assert.throws(()=>call("feedbackReport",{...bug,...changes}),is(400));
  const plain=call("feedbackReport",{text:"works\nwithout picture",requestId:"report-test-012"});
  assert.equal(list().length,2);
  assert.throws(()=>call("feedbackImage",{id:plain.id}),is(409));
  assert.deepEqual(call("feedbackDelete",{id:entry.id}),{id:entry.id,deleted:true});
  assert.throws(()=>call("feedbackImage",{id:entry.id}),is(409));
  assert.ok(!readFileSync(side).includes(bug.text.trim()));
  assert.equal(list().length,1);
});

test("clear, delete and off invalidate recent turns, disabling persists and erases",t=>{
  const {wall,set,call,list,file,side}=home(t);
  set();
  const v=feedbackEpoch(wall);
  const {id}=observeFeedback(wall,WALL,failed)!;
  call("feedbackDelete",{id});
  assert.throws(()=>call("feedbackWrong",{id}),is(409));
  const next=observeFeedback(wall,WALL,failed)!;
  call("feedbackClear");
  assert.equal(feedbackState(wall,WALL)?.enabled,true);
  assert.notEqual(feedbackEpoch(wall),v);
  assert.throws(()=>call("feedbackWrong",{id:next.id}),is(409));
  const transient=observeFeedback(wall,WALL,{text:"Start a timer",mode:"typed"})!;
  call("feedbackReport",bug);
  set(false);
  assert.equal(feedbackEpoch(wall),undefined);
  assert.equal(list().length,0);
  assert.equal(readFileSync(side).includes(bug.text.trim()),false);
  closeFeedback(wall);offerFeedback(wall,file);
  assert.equal(feedbackState(wall,WALL)?.enabled,false);
  set();
  assert.throws(()=>call("feedbackWrong",{id:transient.id}),is(409));
});

test("bounded history, short reporting window, periodic and startup expiry",t=>{
  const {wall,set,call,list,side,file}=home(t);
  set();
  const {id}=observeFeedback(wall,WALL,{mode:"typed",text:"What time is it?"})!;
  setOffset(601_000);
  assert.throws(()=>call("feedbackWrong",{id}),is(409));
  for(let n=0;n<102;n++)observeFeedback(wall,WALL,{...failed,requestId:String(n),text:"Test "+n});
  assert.equal(list().length,100);
  assert.equal(list()[0].text,"Test 101");
  assert.equal(list()[99].text,"Test 2");
  setOffset(8*86400_000);
  closeFeedback(wall);offerFeedback(wall,file);
  const savedCount=()=>{
    const db=new DatabaseSync(side,{readOnly:true});
    try{return db.prepare("SELECT count(*) AS n FROM entries").get()?.n;}finally{db.close();}
  };
  assert.equal(savedCount(),0);
  t.mock.timers.enable({apis:["setInterval"]});
  offerFeedback(wall,file);
  call("feedbackReport",bug);
  setOffset(16*86400_000);
  t.mock.timers.tick(61_000);
  assert.equal(savedCount(),0);
  call("feedbackReport",bug);
  setOffset(24*86400_000);
  observeFeedback(wall,WALL,failed);
  assert.equal(savedCount(),1);
  assert.equal(list()[0].text,words);
});

test("unavailable storage, an old side file and invalid observations fail closed without blocking Ask",t=>{
  const {wall,set,file,side,list}=home(t);
  set();
  for(const value of [{mode:"debug"},{text:""},{text:"\0"},{text:"x".repeat(501)}])
    assert.equal(observeFeedback(wall,WALL,{...failed,...value}),undefined);
  const invalid={...failed,kind:"private details",reason:"raw server output"};
  observeFeedback(wall,WALL,invalid);
  assert.equal(list()[0].kind,"");
  assert.equal(list()[0].reason,"unknown");
  closeFeedback(wall);
  const replacement=new Wall(openDatabase(":memory:"),registry,{test:false,tickMs:30000,weather:false});
  try{
    offerFeedback(replacement,file);
    assert.equal(feedbackState(replacement,WALL)?.enabled,false);
    assert.equal((feedbackAction(replacement,WALL,"feedbackList",{}) as any).entries.length,0);
  }finally{replacement.stop();replacement.db.close();}
  writeFileSync(side,"broken");
  offerFeedback(wall,file);
  assert.equal(feedbackState(wall,WALL),undefined);
  assert.equal(observeFeedback(wall,WALL,failed),undefined);
  assert.equal((hubRequest(wall,WALL,"home",{}) as any).version,VERSION);
  assert.equal(readFileSync(side,"utf8"),"broken");
});

test("a locked feedback database never breaks an ordinary request or leaks details",t=>{
  const {wall,set,side}=home(t);
  set();
  const busy=new DatabaseSync(side);
  try{
    busy.exec("BEGIN IMMEDIATE");
    assert.equal(observeFeedback(wall,WALL,failed),undefined);
    assert.equal(feedbackState(wall,WALL),undefined);
    assert.equal((hubRequest(wall,WALL,"home",{}) as any).version,VERSION);
  }finally{busy.close();}
});

for(const tablet of [false,true])test("no feedback in nightly copies, downloads or transfer files for "+(tablet?"tablet":"PC"),async t=>{
  const {wall,set,call,file,dir}=home(t,tablet);
  set();
  call("feedbackReport",bug);
  observeFeedback(wall,WALL,failed);
  const check=(bytes:Buffer)=>{
    assert.ok(!bytes.includes(words)&&!bytes.includes(bug.text.trim()));
    assert.ok(!bytes.includes(Buffer.from(jpeg.split(",")[1],"base64").subarray(300,500)));
  };
  backup(wall.db,"night",now());
  const copies=join(dir,"backups");
  for(const name of readdirSync(copies))check(readFileSync(join(copies,name)));
  check(copyBytes(wall.db,now())!.bytes);
  check(readFileSync(file));
  const destination=join(dir,"new");
  mkdirSync(destination);
  const out=join(dir,"test.tugboat");
  const code=await exportHome(out,dir,tablet);
  await importHome(out,code,destination,tablet);
  const restored=join(destination,tablet?"tablet-home.sqlite":"household.sqlite3");
  check(readFileSync(restored));
  assert.equal(existsSync(restored+".feedback.sqlite3"),false);
});
