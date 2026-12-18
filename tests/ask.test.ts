import {mkdtempSync,rmSync,readFileSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadRegistry } from "../src/core/registry.ts";
import { Wall } from "../src/core/wall.ts";
import { WALL, type Asker } from "../src/core/lock.ts";
import { openDatabase } from "../src/core/db.ts";
import { listRecords } from "../src/core/records.ts";
import { runningTimers } from "../src/core/timers.ts";
import { hubRequest } from "../src/core/hub.ts";
import { askAction, askState, offerInterpretation, updateScreens } from "../src/core/ask.ts";
import { expandPreviewChoice, intentPrompt, validateIntent } from "../src/core/ask-intent.ts";
import {turnObservation} from "../src/core/ask-outcome.ts";
import { chatGptStructured } from "../src/core/codex-draft.ts";

const registry=loadRegistry(fileURLToPath(new URL("../src/extensions",import.meta.url)));
const tablet={phone:true,device:"visitor",person:null};
const rain="Should I pack a raincoat tomorrow?";
const shopping="Could you pop oat milk onto our grocery list?";
const agenda="How busy are we tomorrow?";
const proposal=(kind:string,day="",detail="",period="")=>({kind,day,detail,period});
const rainIdea=proposal("rain","tomorrow");
function home(t:TestContext){
  const db=openDatabase(":memory:");
  const wall=new Wall(db,registry,{tickMs:30000,test:false,weather:false});
  t.after(()=>{wall.stop();db.close();});
  wall.phone={identity:true,devices:()=>[{id:tablet.device,pairedAt:Date.now()}],currentIds:()=>new Set([tablet.device])} as any;
  function access(action:string){
    const r=hubRequest(wall,WALL,action,{device:tablet.device});
    updateScreens(wall,action,tablet.device,r);
    return r as any;
  }
  const ai=(action:string,params={},user=WALL)=>askAction(wall,()=>user,action,params) as Promise<any>;
  const enable=(enabled=true)=>ai("setAskAI",{enabled});
  const grant=()=>ai("allowAskAI",{device:tablet.device});
  let seq=0;
  const interpret=(text:string,user:Asker=WALL,key=askState(wall,user)?.key)=>ai("interpretAsk",{key,text,requestId:"synthetic-ask-"+ ++seq},user);
  const items=()=>listRecords(db,registry.applets.get("lists")!.records,"lists","item").records;
  return {wall,access,ai,enable,grant,interpret,items};
}

test("only eligible saved homes with a ready account can opt in, separately from applets",async t=>{
  const {wall,enable,ai,interpret}=home(t);
  assert.equal(askState(wall,WALL),undefined);
  await assert.rejects(enable(),{status:403});
  offerInterpretation(wall,{ready:async()=>"signed-out",propose:async()=>assert.fail()});
  assert.deepEqual(askState(wall,WALL),{enabled:false,key:""});
  await assert.rejects(enable(),{status:503});
  await assert.rejects(ai("setAskAI",{enabled:false},tablet),{status:403});
  await assert.rejects(interpret(rain),{status:403});
  const check=Promise.withResolvers<string>();
  offerInterpretation(wall,{ready:()=>check.promise,propose:async()=>assert.fail()});
  const pending=enable();
  await enable(false);
  check.resolve("ready");
  await assert.rejects(pending,{status:409});
  assert.equal(askState(wall,WALL)?.enabled,false);
});

test("Ask grants are screen specific and expire across revocation, regrant and home restart",async t=>{
  for(const action of ["stopKitchen","stopAskAI","setAskAI"]){
    const {wall,access,ai,grant,enable,interpret}=home(t);
    const pending=Promise.withResolvers<unknown>();
    const provider={ready:async()=>"ready",propose:()=>pending.promise};
    offerInterpretation(wall,provider);
    const host=await enable();
    access("allowKitchen");
    await grant();
    const key=askState(wall,tablet)!.key;
    assert.notEqual(key,host.key);
    await assert.rejects(interpret(rain,tablet,host.key),{status:403});
    const result=interpret(rain,tablet);
    if(action==="stopKitchen"){access(action);access("allowKitchen");}
    else if(action==="stopAskAI")await ai(action,{device:tablet.device});
    else {await enable(false);await enable();}
    assert.equal(askState(wall,tablet),undefined);
    await grant();
    pending.resolve(rainIdea);
    await assert.rejects(result,{status:403});
    await assert.rejects(interpret(rain,tablet,key),{status:403});
    offerInterpretation(wall,provider);
    assert.equal(askState(wall,tablet),undefined);
    assert.equal(askState(wall,WALL)?.enabled,false);
  }
});

test("paired Cancel is scoped to one request, handles reordering and releases the next turn",async t=>{
  const {wall,access,enable,grant,ai,items}=home(t);
  const pending=Promise.withResolvers<unknown>();
  const signals:AbortSignal[]=[];
  offerInterpretation(wall,{ready:async()=>"ready",propose:async (text,_context,signal)=>{
    signals.push(signal);
    if(text===shopping)return pending.promise;
    if(text==="Timer")return proposal("timer","","five minutes");
    return proposal("time");
  }});
  const host=await enable();access("allowKitchen");await grant();
  const key=askState(wall,tablet)!.key;
  const requestId="paired-request-001";
  const ask=(id:string,text:string)=>ai("interpretAsk",{key,requestId:id,text},tablet);
  const cancel=(id:string)=>ai("cancelAsk",{key,requestId:id},tablet);
  const held=ask(requestId,shopping);
  await ai("cancelAsk",{key:host.key,requestId});
  await cancel("paired-request-002");
  assert.equal(signals[0].aborted,false);
  await assert.rejects(ask("paired-request-002",shopping),{status:409});
  await cancel(requestId);
  assert.equal(signals[0].aborted,true);
  assert.equal((await held).ticket,undefined);
  assert.equal(signals.length,1);
  assert.ok((await ask("paired-request-003","What time is it?")).continuation);
  pending.resolve(proposal("grocery","","oat milk"));
  const id="paired-request-004";
  const plan=await ask(id,shopping);
  assert.ok(plan.ticket);
  await cancel(id);
  await assert.rejects(ai("commitAsk",{key,requestId:id,ticket:plan.ticket},tablet),{status:409});
  assert.equal(items().length,0);
});

test("revocation aborts an in-flight provider even if it never answers",async t=>{
  const {wall,access,enable,grant,interpret}=home(t);
  let aborted=false;
  offerInterpretation(wall,{ready:async()=>"ready",propose:async(_text,_context,signal)=>{
    signal.addEventListener("abort",()=>{aborted=true;});
    return new Promise(()=>{});
  }});
  await enable();access("allowKitchen");await grant();
  const pending=assert.rejects(interpret(shopping,tablet),{status:403});
  access("stopKitchen");
  assert.ok(aborted);
  await pending;
});

test("slow, failed or malformed interpretations do not expose provider output or execute commands",async t=>{
  for(const proposed of [async()=>{throw Error("private error");},async()=>({command:"DELETE"}),
      async()=>new Promise(()=>{}),async()=>proposal("agenda","tomorrow")]){
    const {wall,access,enable,grant,interpret,items}=home(t);
    offerInterpretation(wall,{ready:async()=>"ready",propose:proposed},15);
    await enable();
    access("allowKitchen");
    await grant();
    const result=await interpret(agenda,tablet);
    assert.equal(result.kind,"review");
    assert.equal(result.proposal,undefined);
    assert.doesNotMatch(JSON.stringify(result),/DELETE|private error/);
    assert.equal(items().length+runningTimers(wall.db).length,0);
  }
});


test("every activated turn goes to AI unchanged, including known and unsupported language",async t=>{
  const {wall,enable,interpret,items}=home(t);
  const sent:string[]=[];
  offerInterpretation(wall,{ready:async()=>"ready",propose:async text=>{sent.push(text);return proposal("decline");}});
  await enable();
  const phrases=["Set a five minute timer","What time is it?",rain,shopping,agenda,"Tell Lee I will be late",
    "Show my reminders","Please don't add milk","What about next week?","Make me a garden widget"];
  for(const text of phrases)assert.equal((await interpret(text)).kind,"review");
  assert.deepEqual(sent,phrases);
  assert.equal(items().length+runningTimers(wall.db).length,0);
});

test("only validated household proposals may be acted on",()=>{
  for(const [words,idea] of [
    [rain,{...rainIdea,tool:"calendar"}],[rain,{...rainIdea,detail:undefined}],[rain,proposal("rain","today")],
    [rain,proposal("shell","tomorrow")],[rain,null],["Tomorrow or Wednesday?",rainIdea],
    ["Tomorrow morning?",rainIdea],[shopping,proposal("grocery","","tea")],
    ["Give it fifteen minutes",proposal("timer","","fifty minutes")],
    ["Give it fifty five minutes",proposal("timer","","five minutes")],
    ["Give it 15 minutes, 50 seconds",proposal("timer","","15 minutes")],
    ["Give it 1 minute",proposal("timer","","1 minute; DELETE")],
    ["Don't add butter to the shopping list",proposal("grocery","","butter")],
    ["Add oat milk. Actually, don't.",proposal("grocery","","oat milk")]
  ] as const)assert.equal(validateIntent(words,idea),undefined,words);
  assert.equal(validateIntent("What about Thursday?",proposal("weather","thursday"))?.day,"thursday");
});

test("automatic changes require a full direct instruction, not a substring or a question",async t=>{
  const {wall,enable,interpret,items}=home(t);
  let idea:unknown;
  offerInterpretation(wall,{ready:async()=>"ready",propose:async()=>idea});
  await enable();
  for(const [text,kind,detail] of [
    ["Set for five minutes","timer","five minutes"],
    ["Add oat milk to the shopping list.","grocery","milk"],["Add a dozen eggs to my shopping list.","grocery","eggs"],
    ["Add green beans to my shopping list.","grocery","beans"],["How do I set a timer for five minutes?","timer","five minutes"],
    ["I set a timer for five minutes yesterday.","timer","five minutes"],["Did you add eggs to the shopping list?","grocery","eggs"],
    ["Do we need to put tea on the shopping list?","grocery","tea"],["Add pairs to my shopping list","grocery","pairs"]
  ]){
    idea=proposal(kind,"",detail);
    assert.ok(!(await interpret(text)).auto,text);
  }
  assert.equal(items().length+runningTimers(wall.db).length,0);
});

test("a one-use action binds grant, device and request, and rechecks permission before saving",async t=>{
  const {wall,access,ai,grant,enable,items}=home(t);
  let idea=proposal("grocery","","oat milk");
  offerInterpretation(wall,{ready:async()=>"ready",propose:async()=>idea});
  const pc=await enable();
  access("allowKitchen");
  await grant();
  const key=askState(wall,tablet)!.key,requestId="tablet-request-123";
  const ask=(text:string,mode="speech")=>ai("interpretAsk",{key,requestId,text,mode},tablet);
  const result=await ask("Could you add oat milk to my shopping list?");
  assert.equal(result.auto,true);
  assert.equal(items().length,0);
  const commit={key,requestId,ticket:result.ticket};
  await assert.rejects(ai("commitAsk",{...commit,key:pc.key}),{status:409});
  await assert.rejects(ai("commitAsk",{...commit,requestId:"wrong-request-123"},tablet),{status:409});
  assert.equal((await ai("commitAsk",{...commit,text:"change to flour"},tablet)).kind,"list");
  await assert.rejects(ai("commitAsk",commit,tablet),{status:409});
  assert.deepEqual(items().map(i=>i.data.text),["oat milk"]);
  idea=proposal("timer","","five minutes");
  assert.equal((await ask("Set a timer for five minutes","follow")).kind,"ignored");
  const timer=await ask("Set a timer for five minutes","conversation");
  assert.equal(timer.auto,true);
  access("stopKitchen");
  await assert.rejects(ai("commitAsk",{key,requestId,ticket:timer.ticket},tablet),{status:403});
  assert.equal(runningTimers(wall.db).length,0);
});

test("dates and subjects follow the current conversation, bounded to five turns and one screen",async t=>{
  const {wall,access,ai,grant,enable}=home(t);
  const turns:string[][]=[];
  offerInterpretation(wall,{ready:async()=>"ready",propose:async(text,c)=>{
    turns.push(c.turns.map(turn=>turn.text));
    return text===rain?rainIdea:text==="How warm?"?proposal("temperature","tomorrow"):proposal("time");
  }});
  const {key}=await enable();
  access("allowKitchen");await grant();
  const ask=(text:string,continuation="",user=WALL)=>ai("interpretAsk",
    {text,continuation,key:user===WALL?key:askState(wall,user)?.key,requestId:"context-request-"+turns.length,mode:"conversation"},user);
  const first=await ask(rain);
  await ask("What time?",first.continuation,tablet);
  const answer=await ask("How warm?",first.continuation);
  assert.equal(answer.when,"tomorrow");
  assert.equal(answer.topic,"temperature");
  assert.deepEqual(turns,[[],[],[rain]]);
  let latest=answer;
  for(let i=0;i<7;i++)latest=await ask("Time "+i,latest.continuation);
  assert.deepEqual(turns.at(-1),["Time 1","Time 2","Time 3","Time 4","Time 5"]);
  await ask("Time please");assert.deepEqual(turns.at(-1),[]);
});

test("the preview classifier can only propose an edit, install, discard or no action",()=>{
  const context={preview:true,turns:[{text:"What time is it?",kind:"time",day:"",period:"",detail:""}]} as const;
  const words="Remove a water bottle";
  const preview={preview:true,turns:[...context.turns]};
  const prompt=intentPrompt(words,preview);
  assert.equal(prompt.input,words);
  assert.deepEqual(prompt.schema.required,["kind"]);
  for(const kind of ["widgetEdit","widgetInstall","widgetDiscard","decline","clarify"]){
    const choice=expandPreviewChoice({kind});
    assert.equal(validateIntent(words,choice,preview)?.kind,kind);
  }
  for(const bad of [null,"widgetEdit",{kind:"timer"},{kind:"grocery"},{kind:"widgetEdit",action:"add"}])
    assert.equal(expandPreviewChoice(bad),undefined);
  const normal=intentPrompt("Tomorrow?",{...preview,preview:false});
  assert.deepEqual(JSON.parse(normal.input).turns,[{kind:"time",text:"What time is it?"}]);
});

test("edits never carry prior conversation, leak a draft into the next turn or change groceries",async t=>{
  const {wall,access,enable,grant,ai,items}=home(t);
  const sent:string[]=[];
  offerInterpretation(wall,{ready:async()=>"ready",propose:async(text,context)=>{
    sent.push(text);
    assert.deepEqual(context.turns,[]);
    if(!context.preview)return text===rain?rainIdea:proposal("widget");
    if(text==="Add snacks and juice")return {...proposal("grocery"),items:["snacks","juice"]};
    return proposal("widgetEdit");
  }});
  await enable();access("allowKitchen");await grant();
  for(const user of [WALL,tablet]){
    const ask=(text:string,preview=false,continuation="")=>ai("interpretAsk",{
      text,preview,continuation,key:askState(wall,user)?.key,requestId:"preview-route-"+sent.length,mode:"conversation"
    },user);
    const creation=await ask("Make a swim checklist");
    assert.equal(creation.continuation,undefined);
    const prior=await ask(rain);
    assert.ok(prior.continuation);
    for(const words of ["Remove a water bottle","Rename goggles to blue goggles",
      "Change goggles to blue goggles, remove the bottle, add a snack and move it to 4:30"]){
      const edit=await ask(words,true,prior.continuation);
      assert.equal(edit.operation,"widgetEdit");
      assert.equal(edit.continuation,undefined);
    }
    const wrong=await ask("Add snacks and juice",true,prior.continuation);
    assert.equal(wrong.kind,"review");
    assert.equal(wrong.ticket,undefined);
    assert.equal(items().length,0);
  }
  assert.equal(sent.length,12);
});

test("spoken fifteen and fifty require review, named timers and calendar events become drafts",async t=>{
  const {wall,ai,enable}=home(t);
  let idea=proposal("agenda","tomorrow");
  offerInterpretation(wall,{ready:async()=>"ready",propose:async()=>idea});
  const {key}=await enable();
  const ask=(text:string,mode="speech")=>ai("interpretAsk",{text,key,mode,requestId:"review-one-1234"});
  assert.equal((await ask(agenda)).auto,false);
  assert.equal((await ask(agenda,"typed")).auto,true);
  for(const duration of ["fifteen minutes","fifty minutes"]){
    idea=proposal("timer","",duration);
    assert.equal((await ask("Set a timer for "+duration)).auto,false);
  }
  idea=proposal("timer","","five minutes");
  assert.equal((await ask("Set a timer for five minutes called pasta")).draft.kind,"timer");
  idea=proposal("appointment");
  assert.equal((await ask("Schedule lunch tomorrow at noon")).kind,"appointment");
  assert.equal(runningTimers(wall.db).length,0);
});

test("polite AI appointment proposals remain editable, require calendar access and never save",async t=>{
  const {wall,ai,enable,access,grant}=home(t);
  const swim="Can you add an appointment at 11 a.m. on Sunday for swimming?";
  const requests:string[]=[];
  offerInterpretation(wall,{ready:async()=>"ready",propose:async text=>{
    requests.push(text);
    return proposal("appointment");
  }});
  await enable();access("allowKitchen");await grant();
  const ask=(text:string,user:Asker=WALL,mode="speech")=>ai("interpretAsk",{
    text,mode,requestId:"swim-review-"+requests.length,key:askState(wall,user)?.key
  },user);
  const blocked=await ask(swim,tablet);
  assert.equal(blocked.kind,"review");
  assert.match(blocked.message,/allow calendar additions/);
  access("allowBooking");
  for(const [user,mode] of [[WALL,"typed"],[tablet,"speech"],[tablet,"conversation"]] as const){
    const draft=await ask(swim,user,mode);
    assert.equal(requests.at(-1),swim);
    assert.deepEqual([draft.kind,draft.title,draft.time,draft.target],["appointment","Swimming","11:00",""]);
    assert.equal(new Date(draft.day+"T12:00:00").getDay(),0);
    assert.equal(draft.ticket,undefined);
  }
  for(const [name,target] of [["Google","google"],["family","home"],["work","choose"],["Apple","file"]]){
    const draft=await ask("Could you put swimming on my "+name+" calendar Sunday at 11 AM?",tablet);
    assert.deepEqual([draft.title,draft.time,draft.target],["Swimming","11:00",target]);
  }
  const incomplete=await ask("Could you fit swimming in?",tablet);
  assert.ok(incomplete.needsEdit&&incomplete.kind==="review");
  assert.match(incomplete.message,/appointment.*name, day and time.*Nothing was saved/);
  for(const words of ["Don’t add swimming on Sunday at 11 AM","Did you add swimming on Sunday at 11 AM?"]){
    const result=await ask(words,tablet);
    assert.equal(result.kind,"review");
    assert.equal(result.ticket,undefined);
  }
  access("stopBooking");
  assert.equal((await ask(swim,tablet)).kind,"review");
  assert.equal(wall.db.prepare("SELECT 1 FROM hub_appointments").get(),undefined);
});

test("issuer stores only durable permissions for this home, never keys, history or stale consent",async t=>{
  const {wall,access,grant,enable,interpret}=home(t);
  const dir=mkdtempSync(join(tmpdir(),"ask-settings-")),file=join(dir,"home.ask.json");
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const provider={ready:async()=>"ready",propose:async()=>rainIdea};
  const restart=()=>offerInterpretation(wall,provider,undefined,file);
  restart();
  const pc=await enable();
  access("allowKitchen");await grant();
  const key=askState(wall,tablet)!.key;
  await interpret(rain,tablet);
  const saved=readFileSync(file,"utf8");
  assert.ok(!saved.includes(rain)&&!saved.includes(pc.key)&&!saved.includes(key));
  restart();
  assert.equal(askState(wall,WALL)?.enabled,true);
  assert.equal(askState(wall,tablet)?.enabled,true);
  assert.notEqual(askState(wall,WALL)?.key,pc.key);
  await assert.rejects(interpret(rain,tablet,key),{status:403});
  const other=home(t);
  offerInterpretation(other.wall,provider,undefined,file);
  assert.equal(askState(other.wall,WALL)?.enabled,false);
  access("stopKitchen");access("allowKitchen");restart();
  assert.equal(askState(wall,tablet),undefined);
  await grant();await enable(false);restart();
  assert.equal(askState(wall,WALL)?.enabled,false);
  await enable();assert.equal(askState(wall,tablet),undefined);
  writeFileSync(file,"invalid");restart();
  assert.equal(askState(wall,WALL)?.enabled,false);
});

const garden=JSON.parse(readFileSync(new URL("../src/core/garden.json",import.meta.url),"utf8"));
const change={supported:true,addItems:["Pick basil"],time:"19:00",keepPeriod:false,days:[2,4],addFeeds:[]};
async function creator(t:TestContext){
  const app=home(t);
  const {wall,ai,access,grant,enable}=app;
  let status="ready",build=async(_text:string,revise:boolean,_stop:AbortSignal):Promise<unknown>=>revise?change:garden;
  const sent:string[]=[];
  const provider={ready:async()=>status,propose:async()=>rainIdea,build:(text:string,revise:boolean,signal:AbortSignal)=>{
    sent.push(text);
    return build(text,revise,signal);
  }};
  const dir=mkdtempSync(join(tmpdir(),"tablet-creator-")),file=join(dir,"home.ask.json");
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const restart=()=>offerInterpretation(wall,provider,undefined,file);
  restart();
  await enable();access("allowKitchen");await grant();
  const allow=(on=true)=>ai(on?"allowWidgetAI":"stopWidgetAI",{device:tablet.device});
  const auth=()=>{
    const {key,widgetKey}=askState(wall,tablet)??{};
    return {key,widgetKey};
  };
  const call=(action:string,p={})=>ai(action,{...auth(),...p},tablet);
  const start=(text:string,token?:string)=>call("draftWidget",{text,token});
  const result=async(id:string)=>{
    for(let i=0;i<8;i++){
      const value=await call("widgetResult",{id});
      if(!value.pending)return value;
      await new Promise(resolve=>setTimeout(resolve,1));
    }
    throw Error("still waiting");
  };
  return {...app,start,call,auth,allow,restart,result,sent,file,provider,
    status:(value:string)=>status=value,build:(fn:typeof build)=>build=fn};
}

test("a paired Ask grant alone cannot spend the owner's plan on applets",async t=>{
  const {wall,ai,allow,auth,start,result,call,restart,status,sent,file}=await creator(t);
  const prompt="Make a garden checklist.\nInclude the sunset.";
  await assert.rejects(start(prompt),{status:403});
  await assert.rejects(ai("allowWidgetAI",{device:tablet.device},tablet),{status:403});
  restart();
  assert.equal(auth().widgetKey,undefined);
  await allow();
  const old=auth();
  restart();
  assert.ok(auth().widgetKey&&auth().widgetKey!==old.widgetKey);
  await assert.rejects(call("draftWidget",{...old,text:prompt}),{status:403});
  await assert.rejects(ai("draftWidget",{...auth(),text:prompt},WALL),{status:403});
  status("signed-out");
  await assert.rejects(call("widgetAIStatus"),/sign in/);
  await assert.rejects(start(prompt),/sign in/);
  status("ready");
  assert.deepEqual(await call("widgetAIStatus"),{ready:true});
  await assert.rejects(call("draftWidget",{text:prompt,recipe:garden}),{status:400});
  await assert.rejects(start("Build a widget to turn\non the lights"),/cannot operate/);
  await assert.rejects(start("password: sample"),/private/);
  assert.equal(sent.length,0);
  const {id}=await start(prompt);
  const preview=await result(id);
  assert.equal(preview.ai,true);
  assert.deepEqual(sent,[prompt]);
  assert.deepEqual(wall.library.data.installs,{});
  await assert.rejects(result(id),{status:409});
  const saved=readFileSync(file,"utf8");
  assert.ok(!saved.includes("garden")&&!saved.includes(auth().widgetKey!)&&!saved.includes(preview.token));
  await allow(false);restart();
  assert.equal(auth().widgetKey,undefined);
  assert.ok(auth().key);
});

test("AI can revise the current safe preview only, preserving manual edits and installation checks",async t=>{
  const {wall,allow,start,result,build,sent}=await creator(t);
  await allow();
  const call=(action:string,p:any)=>hubRequest(wall,tablet,action,p) as any;
  const a=await result((await start("Garden routine")).id);
  const b=call("changeWidget",{token:a.token,title:"Balcony",items:["Check soil"]});
  await assert.rejects(start("Move to seven",a.token),{code:"expired"});
  const c=await result((await start("Pick basil Tuesday and Thursday at 7 pm",b.token)).id);
  assert.equal(c.title,"Balcony");
  assert.deepEqual(c.items,["Check soil","Pick basil"]);
  assert.deepEqual(c.days,[2,4]);
  assert.equal(c.time,"19:00");
  assert.deepEqual(sent,["Garden routine","Pick basil Tuesday and Thursday at 7 pm"]);
  for(const bad of [{...change,script:"no"},{...change,addFeeds:["calendar"]},{supported:false}]){
    build(async()=>bad);
    await assert.rejects(result((await start("Another change",c.token)).id),/preview/);
  }
  assert.throws(()=>call("installWidget",{token:b.token,confirmed:true}),{code:"expired"});
  assert.deepEqual(wall.library.data.installs,{});
  wall.lock.setPin(WALL,[],"4831");
  const install={token:c.token,confirmed:true};
  assert.throws(()=>call("installWidget",install),{code:"pin"});
  const installed=call("installWidget",{...install,pin:"4831"});
  assert.equal(installed.title,"Balcony");
  assert.equal(call("home",{}).widgets[0].title,"Balcony");
  assert.deepEqual(wall.library.data.queue,{});
});

test("a late, cancelled or invalid generation cannot overwrite a newer preview or grant private readings",async t=>{
  const {wall,allow,start,result,call,build}=await creator(t);
  await allow();
  for(const bad of [{...garden,feeds:["calendar"]},{...garden,js:"no"},{supported:false}]){
    build(async()=>bad);
    await assert.rejects(result((await start("Make a checklist")).id),{status:400});
  }
  build(async()=>garden);
  const a=await result((await start("Garden")).id);
  const slow=Promise.withResolvers<unknown>();
  build(()=>slow.promise);
  const {id}=await start("Move it",a.token);
  assert.deepEqual(await call("widgetResult",{id}),{pending:true});
  await assert.rejects(start("Second",a.token),{status:409});
  const b=hubRequest(wall,tablet,"changeWidget",{token:a.token,title:"New title",items:["Herbs"]}) as any;
  slow.resolve(change);
  await assert.rejects(result(id),/preview changed/);
  const cancelled=await start("Cancel",b.token);
  await call("cancelWidgetDraft",cancelled);
  await assert.rejects(result(cancelled.id),{status:409});
  assert.equal((hubRequest(wall,tablet,"changeWidget",{token:b.token,discard:true}) as any).kind,"discarded");
});

test("a waiting tablet gets one finished preview, with no replay or lost result on disconnect",async t=>{
  const {wall,allow,call,auth,build,start}=await creator(t);
  await allow();
  const gate=Promise.withResolvers<unknown>();
  let calls=0;
  build(()=>{calls++;return gate.promise;});
  const {id}=await start("Make a garden checklist");
  const abort=new AbortController();
  const reading=askAction(wall,()=>tablet,"widgetResult",{...auth(),id,wait:true},()=>false,abort.signal);
  await assert.rejects(call("widgetResult",{id,wait:true}),{status:409});
  abort.abort();
  await assert.rejects(reading,{status:403});
  assert.deepEqual(await call("widgetResult",{id}),{pending:true});
  const waiting=call("widgetResult",{id,wait:true});
  gate.resolve(garden);
  assert.ok((await waiting).token);
  await assert.rejects(call("widgetResult",{id,wait:true}),{status:409});
  assert.equal(calls,1);
  assert.deepEqual(wall.library.data.installs,{});
});

test("a held preview read rechecks cancellation and permissions before returning",async t=>{
  for(const revoke of [true,false]){
    const {wall,allow,start,call,build}=await creator(t);
    await allow();
    const gate=Promise.withResolvers<unknown>();
    build(()=>gate.promise);
    const {id}=await start("Make a garden checklist");
    const held=assert.rejects(call("widgetResult",{id,wait:true}),{status:revoke?403:409});
    if(revoke){await allow(false);await allow();}
    else await call("cancelWidgetDraft",{id});
    gate.resolve(garden);
    await held;
    assert.deepEqual(wall.library.data.installs,{});
  }
});

test("revoking the screen before generation or collection invalidates the request even if reapproved",async t=>{
  for(const action of ["stopWidgetAI","stopAskAI","stopKitchen","disable"]){
    const {wall,access,grant,enable,allow,ai,start,call,build,result}=await creator(t);
    await allow();
    const a=await result((await start("Make a garden routine")).id);
    let signal:AbortSignal|undefined;
    build((_text,_revise,s)=>{signal=s;return new Promise(()=>{});});
    const {id}=await start("Add a task",a.token);
    if(action==="stopKitchen"){access(action);access("allowKitchen");}
    else if(action==="disable"){await enable(false);await enable();}
    else await ai(action,{device:tablet.device});
    assert.ok(signal?.aborted);
    await grant();await allow();
    await assert.rejects(call("widgetResult",{id}),{status:409});
    assert.throws(()=>hubRequest(wall,tablet,"installWidget",{token:a.token,confirmed:true}));
    assert.deepEqual(wall.library.data.installs,{});
  }
});

test("linked creation and revision each check the current login once, before sending any text",async t=>{
  const {provider,allow,start,call}=await creator(t);
  await allow();
  const commands:string[]=[];
  let status="Logged in using ChatGPT";
  const loginStarted=Promise.withResolvers<void>(),resume=Promise.withResolvers<void>();
  const finished=Promise.withResolvers<void>();
  Object.assign(provider,{
    buildChecksLogin:true,
    ready:async()=>{commands.push("extra login");return "ready";},
    build:(text:string,edit:boolean,signal:AbortSignal,login:(s:string)=>void)=>
      chatGptStructured("Test",{},text,"applet",async(args,_dir,input)=>{
        commands.push(args[0]);
        if(args[0]==="login"){
          assert.equal(input,undefined);
          if(status==="hold"){
            loginStarted.resolve();
            await resume.promise;
            return "Logged in using ChatGPT";
          }
          return status;
        }
        assert.ok(input?.includes(text));
        return JSON.stringify(edit?change:garden);
      },signal,login).finally(()=>{if(status==="hold")finished.resolve();})
  });
  const preview=await call("widgetResult",{...await start("Make a garden checklist"),wait:true});
  assert.ok(preview.token);
  const revised=await call("widgetResult",{...await start("Pick basil",preview.token),wait:true});
  assert.ok(revised.token);
  status="Logged in using an API key";
  await assert.rejects(start("Try a new checklist"),{code:"sign-in"});
  status="hold";
  const pending=start("Try again");
  await loginStarted.promise;
  await allow(false);await allow();
  resume.resolve();
  await assert.rejects(pending,{status:403});
  await finished.promise;
  assert.deepEqual(commands,["login","exec","login","exec","login","login"]);
});

test("a linked screen can cancel before the PC has returned a generation ID",async t=>{
  const {provider,allow,call,sent}=await creator(t);
  await allow();
  const gate=Promise.withResolvers<string>();
  provider.ready=()=>gate.promise;
  const cancelId="1".repeat(32);
  const pending=call("draftWidget",{text:"Make a gardening applet",cancelId});
  await assert.rejects(call("widgetResult",{cancelId}),{status:409});
  const early={cancelId:"2".repeat(32)};
  await call("cancelWidgetDraft",early);
  const cancelled=assert.rejects(pending,/cancelled/);
  assert.deepEqual(await call("cancelWidgetDraft",{cancelId}),{cancelled:true});
  await cancelled;
  gate.resolve("ready");
  await assert.rejects(call("draftWidget",{text:"Make a second garden applet",...early}),/cancelled/);
  assert.deepEqual(await call("widgetAIStatus"),{ready:true});
  assert.deepEqual(sent,[]);
});

test("revocation during a local sign-in check prevents generation",async t=>{
  const {provider,allow,start,sent}=await creator(t);
  await allow();
  const gate=Promise.withResolvers<string>();
  provider.ready=()=>gate.promise;
  const pending=start("Make a gardening applet");
  await allow(false);await allow();
  gate.resolve("ready");
  await assert.rejects(pending,{status:403});
  assert.deepEqual(sent,[]);
});

const batch=(...items:string[])=>({...proposal("grocery"),items});
const cheese="Add cream cheese and bananas to my shopping list.";
function groupFixture(t:TestContext){
  const app=home(t);
  let idea:unknown=batch("cream cheese","bananas");
  const turns:string[]=[];
  offerInterpretation(app.wall,{ready:async()=>"ready",propose:async text=>{turns.push(text);return idea;}});
  const ask=async(text=cheese,requestId="group-ask-0001",user:Asker=WALL,continuation="")=>{
    const key=askState(app.wall,user)?.key;
    const p={key,text,requestId,continuation,mode:continuation?"conversation":"speech"};
    const result=await app.ai("interpretAsk",p,user);
    return {...result,commit:()=>app.ai("commitAsk",{key,requestId,ticket:result.ticket},user)};
  };
  const names=()=>app.items().filter(x=>!x.data.done).map(x=>x.data.text).sort();
  const undo=(id="group-ask-0001",who:Asker=WALL)=>hubRequest(app.wall,who,"undoShopping",{requestId:id});
  const saved=(id="group-ask-0001",who:Asker=WALL)=>(hubRequest(app.wall,who,"receipt",{requestId:id}) as any).confirmed;
  return {...app,ask,undo,saved,names,turns,reply:(r:unknown)=>{idea=r;}};
}

test("one AI turn adds complete groceries with a single receipt and undo, even after a retry",async t=>{
  const {wall,enable,ask,turns,names,saved,undo,reply}=groupFixture(t);
  await enable();
  const first=await ask();
  assert.ok(first.auto);
  assert.deepEqual(names(),[]);
  const result=await first.commit();
  assert.equal(result.message,"Added cream cheese and bananas.");
  assert.equal(result.undo,true);
  assert.deepEqual(names(),["bananas","cream cheese"]);
  assert.equal(saved(),true);
  await assert.rejects(first.commit(),{status:409});
  await (await ask()).commit();
  assert.deepEqual(names(),["bananas","cream cheese"]);
  assert.deepEqual(turns,[cheese,cheese]);
  reply(batch("two green apples","oat milk","Bananas","oat milk"));
  const more=await ask("And add two green apples, oat milk, Bananas and oat milk too.","group-ask-0002",WALL,result.continuation);
  assert.ok(more.auto);
  assert.equal((await more.commit()).message,"Added two green apples and oat milk.");
  assert.deepEqual(names(),["bananas","cream cheese","oat milk","two green apples"]);
  undo("group-ask-0002");
  assert.deepEqual(names(),["bananas","cream cheese"]);
  undo();
  assert.deepEqual(names(),[]);
  assert.equal(saved(),false);
  await assert.rejects(async()=>undo());
  const rows=wall.db.prepare("SELECT value FROM kv WHERE key='hub.receipts'").get() as {value:string};
  assert.equal(JSON.parse(rows.value).length,2);
  assert.doesNotMatch(rows.value,/milk|banana|cream/);
});

test("AI never offers a partial list, a correction, a choice or a second instruction",async t=>{
  const {enable,ask,reply,names,turns}=groupFixture(t);
  await enable();
  assert.equal(validateIntent("Add snacks and juice",batch("snacks","juice"),{turns:[],preview:true}),undefined);
  assert.equal(validateIntent(cheese,batch("cream cheese","bananas"),{turns:[],preview:true}),undefined);
  const cases:[string,unknown][]=[
    ["Add a dozen eggs to my shopping list",proposal("grocery","","eggs")],
    ["Add cream cheese and bananas to my shopping list",proposal("grocery","","cream cheese and bananas")],
    [cheese,batch("cheese","bananas")],[cheese,batch("cream cheese","apples")],
    [cheese,batch("bananas","cream cheese")],[cheese,proposal("grocery","","cream cheese")],
    [cheese,batch("cream cheese")],[cheese,{...batch("cream cheese","bananas"),extra:"discard"}],
    ["Add two cream cheeses and bananas to my shopping list",batch("cream cheeses","bananas")],
    ["Add cream cheese, pears and bananas to my shopping list",batch("cream cheese","bananas")],
    ["Don't add cream cheese and bananas to my shopping list",batch("cream cheese","bananas")],
    ["Add milk or cream to the shopping list",batch("milk","cream")],
    ["Add tea and pairs to the shopping list",batch("tea","pairs")],
    ["Add mac and cheese to the shopping list",batch("mac","cheese")],
    ["Add tea and apples to my shopping list, but not apples",batch("tea","apples")],
    ["Add tea and apples to my shopping list and set a timer",batch("tea","apples")],
    ["Add tea and delete photos to my shopping list",batch("tea","delete photos")],
    ["Add tea and apples to the list",batch("tea",null as any)],
    ["Add a, b, c, d, e, f, g, h, i to my shopping list",batch(..."abcdefghi")],
    ["Add tea and apples to my shopping list", {...batch("tea","apples"),detail:"tea"}]
  ];
  for(const [text,proposal] of cases){
    reply(proposal);
    const draft=await ask(text);
    assert.equal(draft.ticket,undefined,text);
    assert.equal(draft.kind,"review");
  }
  assert.equal(turns.length,cases.length);
  assert.deepEqual(names(),[]);
});

test("a failed second insert rolls back the list, first item, revisions and receipt",async t=>{
  const {wall,enable,ask,items,saved}=groupFixture(t);
  await enable();
  wall.db.exec("CREATE TEMP TRIGGER fail_second BEFORE INSERT ON records WHEN NEW.applet='lists' AND NEW.kind='item' AND NEW.data LIKE '%bananas%' BEGIN SELECT RAISE(ABORT,'test failure'); END;");
  await assert.rejects((await ask()).commit(),/test failure/);
  assert.deepEqual(items(),[]);
  assert.equal(wall.db.prepare("SELECT count(*) AS n FROM records WHERE applet='lists'").get()!.n,0);
  assert.equal(saved(),false);
  wall.db.exec("DROP TRIGGER fail_second");
  await (await ask()).commit();
  assert.equal(items().length,2);
});

test("undo restores checked items, skips existing groceries and refuses a stale group as a whole",async t=>{
  const {wall,enable,ask,items,undo,names,reply}=groupFixture(t);
  await enable();
  const hub=(a:string,p:Record<string,unknown>)=>hubRequest(wall,WALL,a,p);
  hub("addItem",{text:"cream cheese",requestId:"preexisting-cream"});
  hub("addItem",{text:"Apples",requestId:"preexisting-apples"});
  const cream=items().find(x=>x.id==="preexisting-cream")!;
  hub("checkItem",{id:cream.id,rev:cream.rev,done:true});
  reply(batch("cream cheese","apples","bananas"));
  const text="Please add cream cheese, apples, and bananas to the shopping list";
  const first=await ask(text);
  assert.ok(first.auto);
  await first.commit();
  assert.deepEqual(names(),["Apples","bananas","cream cheese"]);
  undo();
  assert.deepEqual(names(),["Apples"]);
  assert.equal(items().find(x=>x.id===cream.id)?.data.done,true);
  await (await ask(text,"group-ask-0002")).commit();
  const other=items().find(x=>x.data.text==="bananas")!;
  hub("checkItem",{id:other.id,rev:other.rev,done:true});
  assert.throws(()=>undo("group-ask-0002"),/Someone changed/);
  assert.deepEqual(names(),["Apples","cream cheese"]);
});

test("kitchen additions respect live access without exposing previous shopping data",async t=>{
  const {enable,access,grant,ask,items,names,undo,saved}=groupFixture(t);
  await enable();access("allowKitchen");await grant();
  const first=await ask(cheese,"kitchen-batch-1",tablet);
  assert.equal(first.auto,true);
  access("stopKitchen");
  await assert.rejects(first.commit(),{status:403});
  assert.deepEqual(names(),[]);
  access("allowKitchen");await grant();
  const result=await (await ask(cheese,"kitchen-batch-2",tablet)).commit();
  assert.equal(result.undo,false);
  assert.equal(saved("kitchen-batch-2",tablet),true);
  assert.equal(saved("kitchen-batch-2"),false);
  assert.throws(()=>undo("kitchen-batch-2",tablet),{status:403});
  const repeat=await (await ask(cheese,"kitchen-batch-3",tablet)).commit();
  assert.equal(repeat.message,result.message);
  assert.equal(items().length,2);
  access("showShopping");
  undo("kitchen-batch-2",tablet);
  assert.deepEqual(names(),[]);
});

test("feedback distinguishes what failed without storing plans, history, answers or credentials",async t=>{
  const {wall,ai,enable,access,grant}=home(t);
  let idea:unknown;
  offerInterpretation(wall,{ready:async()=>"ready",propose:async()=>idea});
  await enable();access("allowKitchen");await grant();
  let seq=0;
  async function check(text:string,raw:unknown,reason?:string,user:Asker=WALL){
    idea=raw;
    const mode=user===WALL?"typed":"conversation",requestId="fixture-feedback-"+ ++seq;
    const p={text,requestId,mode,key:askState(wall,user)?.key};
    const result=await ai("interpretAsk",p,user);
    const turn=turnObservation("interpretAsk",p,result);
    if(reason==="denied")assert.equal(turn,undefined);
    else {
      assert.ok(turn);
      assert.equal(turn.reason,reason);
      assert.deepEqual(turn,{text,mode,requestId,kind:(raw as any)?.kind??"",reason});
    }
    assert.equal(JSON.stringify(result).includes('"reason"'),false);
    return result;
  }
  await check("Is there a thing tomorrow?",proposal("clarify"),"clarify");
  await check("Paint the moon",proposal("decline"),"declined",tablet);
  await check("What happened?",{private:"do not store"},"invalid",tablet);
  await check("Please pencil that in",proposal("appointment"),"appointment");
  await check("Add pairs to my shopping list",proposal("grocery","","pairs"),"shopping");
  const swim="Can you add an appointment at 11 a.m. on Sunday for swimming?";
  await check(swim,proposal("appointment"),"denied",tablet);
  access("allowBooking");
  assert.equal((await check(swim,proposal("appointment"),undefined,tablet)).kind,"appointment");
  assert.equal((await check("Set a timer for fifteen minutes",proposal("timer","","fifteen minutes"),undefined,tablet)).auto,false);
  assert.equal(runningTimers(wall.db).length,0);
});

test("feedback distinguishes provider failures from Stop and an interrupted reply",async t=>{
  const {wall,ai,enable}=home(t);
  let fail=true;
  offerInterpretation(wall,{ready:async()=>"ready",propose:async()=>{
    if(fail)throw Error("private service details");
    return new Promise<never>(()=>{});
  }},40);
  const {key}=await enable();
  const p={key,text:"Which direction?",requestId:"test-feedback-101"};
  const ask=()=>ai("interpretAsk",p).then(result=>turnObservation("interpretAsk",p,result));
  assert.equal((await ask())?.reason,"unavailable");
  fail=false;
  assert.equal((await ask())?.reason,"unavailable");
  const working=ask();
  await ai("cancelAsk",{key,requestId:p.requestId});
  assert.equal(await working,undefined);
});

test("feedback sees only addressed local Ask, never an ignored follow-up or another field",t=>{
  const {wall}=home(t);
  const text="Could you fold the clouds?",p={text,requestId:"local-feedback-01"};
  const run=(a:string)=>{
    let result,error;
    try{result=hubRequest(wall,WALL,a,p);}catch(e){error=e;}
    return turnObservation(a,p,result,error);
  };
  assert.deepEqual(run("command"),{...p,kind:"",reason:"unknown",mode:"typed"});
  assert.deepEqual(run("voiceShortcut"),{...p,kind:"",reason:"unknown",mode:"speech"});
  assert.equal(run("conversation"),undefined);
  assert.equal(run("followUp"),undefined);
  for(const action of ["home","postNote","addItem","lock.unlock","draftWidget","feedbackReport","commitAsk"]){
    assert.equal(turnObservation(action,p,{kind:"review",needsEdit:true}),undefined);
  }
  assert.equal(turnObservation("command",p,undefined,Error("storage")),undefined);
  assert.equal(turnObservation("interpretAsk",p,{kind:"review",needsEdit:true}),undefined);
});
