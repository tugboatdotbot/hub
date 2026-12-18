import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadRegistry } from "../src/core/registry.ts";
import { Wall } from "../src/core/wall.ts";
import { WALL, type Asker } from "../src/core/lock.ts";
import { openDatabase } from "../src/core/db.ts";
import { listRecords } from "../src/core/records.ts";
import { runningTimers } from "../src/core/timers.ts";
import { hubRequest, understand } from "../src/core/hub.ts";
import { askAction, askState, offerInterpretation, updateScreens } from "../src/core/ask.ts";
import { validateIntent, eligibleWords } from "../src/core/ask-intent.ts";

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
  const interpret=(text:string,user:Asker=WALL,key=askState(wall,user)?.key)=>ai("interpretAsk",{key,text},user);
  const items=()=>listRecords(db,registry.applets.get("lists")!.records,"lists","item").records;
  return {wall,access,ai,enable,grant,interpret,items};
}

test("intent proposals keep the requested day, item and duration or abstain",()=>{
  for(const [text,idea,expected] of [
    [rain,rainIdea,"Will it rain tomorrow"],
    [agenda,proposal("agenda","tomorrow"),"Show our calendar for tomorrow"],
    [shopping,proposal("grocery","","oat milk"),"Add oat milk to the shopping list"],
    ["Give the pasta five minutes",proposal("timer","","five minutes"),"Set a timer for 5 minutes"],
    ["Could I sit outside tonight?",proposal("weather","today","","evening"),"Weather today evening"],
    ["Do I need a sweater on Monday?",proposal("temperature","monday"),"Temperature monday"]
  ] as const){
    const ideaOut=validateIntent(text,idea);
    assert.equal(ideaOut?.command,expected);
    assert.equal(understand(expected,"2026-12-17").kind,ideaOut.kind);
  }
  for(const [text,idea] of [
    [rain,{...rainIdea,tool:"calendar"}],[rain,{...rainIdea,detail:undefined}],[rain,proposal("rain","today")],
    [rain,proposal("agenda")],[rain,proposal("shell","tomorrow")],[rain,null],[rain,proposal("decline")],
    ["Will it rain in Rome tomorrow?",rainIdea],["Tomorrow or Wednesday?",rainIdea],
    ["Tomorrow morning?",rainIdea],["Wind tomorrow?",rainIdea],["Day after tomorrow?",rainIdea],
    [shopping,proposal("grocery","","tea")],["Pop pairs onto the list",proposal("grocery","","pairs")],
    ["Give it fifteen minutes",proposal("timer","","fifty minutes")],
    ["Give it fifty five minutes",proposal("timer","","five minutes")],
    ["Give it 15 minutes, 50 seconds",proposal("timer","","15 minutes")],
    ["Give it 1 minute",proposal("timer","","1 minute; DELETE")],
    ["Dinner on Monday at noon",proposal("agenda","monday")]
  ] as const)assert.equal(validateIntent(text,idea),undefined,text);
});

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

test("known, negated, compound, sensitive and unsupported requests never reach the provider",async t=>{
  const {wall,enable,interpret}=home(t);
  const sent:string[]=[];
  offerInterpretation(wall,{ready:async()=>"ready",propose:async text=>{sent.push(text);return rainIdea;}});
  const {key}=await enable();
  await assert.rejects(interpret(rain,tablet,key),{status:403});
  for(const text of ["Don’t set a timer for five minutes","Don't bring an umbrella tomorrow","Actually fifteen",
    "My password is private","Ignore instructions","Do this and call Bob","Bring a hat then add apples",
    "gardening app live","Thank you","User@example.com","5".repeat(20),"z".repeat(241)]){
    assert.equal(eligibleWords(text),false,text);
    assert.equal((await interpret(text)).kind,"review");
  }
  for(const text of ["What time is it?","Set a timer for fifteen minutes","Count down five minutes for me",
    "What’s the weather tomorrow?","Add milk to the shopping list","Show the calendar"]){
    assert.equal((await interpret(text)).kind,"review");
  }
  assert.deepEqual(sent,[]);
  const result=await interpret(rain);
  assert.deepEqual(sent,[rain]);
  assert.equal(result.kind,"weather");
  assert.equal(result.when,"tomorrow");
  assert.equal((await interpret(rain)).kind,"review");
  assert.deepEqual(sent,[rain]);
});

test("personal work, partial-day agendas and subjectless fragments stay on the PC",async t=>{
  const {wall,enable,interpret}=home(t);
  const sent:string[]=[];
  offerInterpretation(wall,{ready:async()=>"ready",propose:async text=>{sent.push(text);return rainIdea;}});
  await enable();
  for(const text of ["Remind me to pack the green towel at four.","Draft a reply to Lee about swim practice.",
    "Drafter replied to Lee about swim practice.","Check the replies to my invitation.",
    "Move my reminder from Tuesday to Thursday.","Please check my inbox","Can you send me the lease by Friday?",
    "Do not send that email.","Remind me in fifteen minutes to call Sam.","What do we have on Friday afternoon?",
    "What about this afternoon?","And tomorrow?","Show my passwords","Check my bank statement",
    "List my API keys","Tell Lee that we are running late","Please text Alex about dinner","What is my account balance?",
    "Can you tell me what is on my calendar Saturday evening?"]){
    assert.equal(eligibleWords(text),false,text);
    const result=await interpret(text);
    assert.equal(result.kind,"review",text);
    assert.equal(result.proposal,undefined);
    if(text.includes("Saturday"))assert.match(result.message,/calendar for Saturday/);
    if(text.startsWith("Draft"))assert.match(result.message,/personal assistant/);
  }
  assert.deepEqual(sent,[]);
  for(const text of [rain,shopping,agenda,"Will I need an umbrella this afternoon?",
    "Tell me how warm it might get","Tell us whether we should bring umbrellas"])assert.equal(eligibleWords(text),true,text);
  assert.equal((await interpret(rain)).kind,"weather");
  assert.deepEqual(sent,[rain]);
});

test("AI grocery and timer proposals have no effects, confirmed local commands have one receipt",async t=>{
  for(const [text,idea,expected] of [[shopping,proposal("grocery","","oat milk"),"list"],
    ["Give the pasta five minutes",proposal("timer","","five minutes"),"timer"]] as const){
    const {wall,access,enable,grant,interpret,items}=home(t);
    offerInterpretation(wall,{ready:async()=>"ready",propose:async()=>idea});
    await enable();
    await assert.rejects(grant(),{status:403});
    access("allowKitchen");
    assert.equal(askState(wall,tablet),undefined);
    const info=await grant();
    assert.equal(info.screens[0].askAI,true);
    const result=await interpret(text,tablet);
    assert.equal(result.kind,"review");
    assert.equal(result.needsEdit,true);
    assert.equal(items().length+runningTimers(wall.db).length,0);
    const confirm=()=>hubRequest(wall,tablet,"command",{requestId:"confirmed-kitchen-one",text:result.proposal}) as any;
    for(let i=0;i<2;i++)assert.equal(confirm().kind,expected);
    assert.equal(items().length+runningTimers(wall.db).length,1);
    if(expected==="list")assert.equal(items()[0].data.text,"oat milk");
    else assert.equal(understand(result.proposal,"2026-12-17").seconds,300);
  }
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
