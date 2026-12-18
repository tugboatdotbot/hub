import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadRegistry } from "../src/core/registry.ts";
import { Wall } from "../src/core/wall.ts";
import { WALL } from "../src/core/lock.ts";
import { openDatabase } from "../src/core/db.ts";
import { listRecords } from "../src/core/records.ts";
import { runningTimers } from "../src/core/timers.ts";
import { hubRequest, understand } from "../src/core/hub.ts";

const reg=loadRegistry(fileURLToPath(new URL("../src/extensions",import.meta.url)));
const phone={phone:true,device:"visitor",person:null};

test("tablet mishearings wait for review, including on a follow-up",t=>{
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
  for(const action of ["voiceShortcut","conversation"]){
    const ask=(text:string)=>hubRequest(wall,WALL,action,{text,tabletSpeech:true,requestId:"tablet-voice-01"}) as any;
    for(const [heard,suggest] of [["Paris","pears"],["T","tea"],["owed milk","oat milk"]]){
      const result=ask("Add "+heard+" to the shopping list.");
      assert.equal(result.kind,"review");
      assert.equal(result.suggestion,suggest);
    }
    for(const minutes of ["fifteen","50"])assert.equal(ask("Set a timer for "+minutes+" minutes").kind,"review");
    assert.equal(ask("Set a timer. For 7 minutes. Then cancel.").kind,"review");
  }
  assert.equal(runningTimers(db).length,0);
  assert.equal(listRecords(db,reg.applets.get("lists")!.records!,"lists","item").records.length,0);
  hubRequest(wall,WALL,"voiceShortcut",{text:"Set a timer. For 7 minutes.",tabletSpeech:true,requestId:"tablet-voice-02"});
  hubRequest(wall,WALL,"command",{text:"Set a timer for 15 minutes",requestId:"tablet-voice-03"});
  assert.deepEqual(runningTimers(db).map(t=>t.durationMs).sort((a,b)=>a-b),[420000,900000]);
});

test("the named subject controls a day, forecast or list question and keeps the same privacy checks",t=>{
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
  for(const [text,canonical] of [
    ["What do we have on our shopping list?","Read the shopping list"],
    ["What have we got on the grocery list?","Read the shopping list"],
    ["What do I have on my calendar tomorrow?","Show my calendar tomorrow"],
    ["What does my calendar look like tomorrow?","Show my calendar tomorrow"],
    ["How is our day looking tomorrow?","Show our calendar tomorrow"],
    ["What do we have tomorrow?","Show our calendar tomorrow"]]){
    assert.deepEqual(understand(text,"2026-12-17"),understand(canonical,"2026-12-17"),text);
    const result=hubRequest(wall,WALL,"voiceShortcut",{text}) as any;
    assert.equal(result.kind,"review",text);
    assert.ok(!result.needsEdit,text);
    assert.deepEqual(hubRequest(wall,WALL,"conversation",{text}),{kind:"ignored"},text);
  }
});

test("spoken corrections and negative continuations never become saved products",t=>{
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
  for(const item of ["apples actually pears","cheese I mean butter","bread no milk","tea sorry coffee","milk wait","tea stop","eggs never mind","bread don’t"]){
    const params={text:"Add "+item+" to the shopping list",requestId:"test-correction-1"};
    assert.equal((hubRequest(wall,WALL,"voiceShortcut",params) as any).needsEdit,true,item);
    assert.equal((hubRequest(wall,WALL,"conversation",params) as any).kind,"ignored",item);
    assert.equal((hubRequest(wall,WALL,"home",{}) as any).shopping.items.length,0);
  }
  // Literal input through Shopping remains available, e.g. for dietary labels.
  const added=hubRequest(wall,WALL,"addItem",{text:"No sugar added",requestId:"literal-item-test"}) as any;
  assert.equal(added.kind,"list");
});

test("one clear spoken timer or shopping item runs immediately, other requests wait",t=>{
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
  const ask=(text:string,quick=true)=>hubRequest(wall,WALL,"command",{text,quick,requestId:"voice-test-id-1"}) as any;
  for(const text of ["What's on our calendar Wednesday?","Read the shopping list","Make a gardening applet",
    "Leave a note: late supper","Add a task walk the dog","Add milk and eggs to our shopping list",
    "Don't start a five minute timer","Set a timer for 0 seconds","Add milk then cancel to the grocery list",
    "Set a five minute timer and leave a note","Add a dozen eggs, or less, to the shopping list"])
    assert.equal(ask(text).kind,"review",text);
  assert.equal(runningTimers(db).length,0);
  for(const heard of ["peers","piers","pairs"]){
    const result=ask("Add "+heard+" to my shopping list.");
    assert.equal(result.kind,"review");
    assert.equal(result.suggestion,"pears");
  }
  assert.equal(ask("Put flower on the grocery list").suggestion,"flour");
  assert.equal(ask("What time is it right now?").kind,"time");
  assert.match(ask("What day is tomorrow?").message,/Tomorrow is/);
  assert.match(ask("What can I say?").message,/Try/);
  for(const phrase of ["How much time is left?", "How much longer?", "Are there any timers running?"])
    assert.equal(ask(phrase).message,"No timers are running.");
  assert.equal((hubRequest(wall,WALL,"home",{}) as any).tasks.length,0);
  assert.match(ask("What do we have on Wednesday?",false).message,/No shared calendar/);
  assert.equal(ask("Can you please put milk on the shopping list?").kind,"list");
  assert.equal(ask("Please set a timer for an hour.").kind,"timer");
  assert.equal(runningTimers(db).length,1);
});

test("spoken weather distinguishes a sample from a live forecast and warns about saved data", t=>{
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false,weatherSample:true});
  const ask=()=>hubRequest(wall,WALL,"command",{text:"Show the weather",requestId:"weather-sample-01"}) as {message:string};
  assert.equal(ask().message,"Forecast unavailable.");
  wall.today.weather={title:"Rain likely now",detail:"Now 42° · Light rain",asOf:Date.now(),hours:[],stale:false};
  assert.match(ask().message,/Sample forecast.*Rain likely now/);
  wall.weatherError="Sample data is offline";
  const cached=ask().message;
  assert.match(cached,/Sample forecast.*out of date.*42°/);
  assert.doesNotMatch(cached,/\bnow\b/i);
});

test("everyday requests stay local and dates follow the kitchen clock",()=>{
  const ask=(s:string)=>understand(s,"2026-12-14");
  assert.deepEqual(ask("What's my schedule for Wednesday?"),{kind:"agenda",mine:true,offset:2});
  assert.deepEqual(ask("Show me the calendar"),{kind:"agenda",mine:false,offset:0});
  assert.deepEqual(ask("What’s on our calendar tomorrow?"),{kind:"agenda",mine:false,offset:1});
  assert.equal(ask("Set a five-minute timer").kind,"timer");
  assert.equal(ask("Make me a gardening applet for a patio").kind,"applet");
  assert.equal(ask("Make me a gardening app").kind,"applet");
  for(const text of ["Please build a widget for my garden","I'd like a packing checklist with keys and phone",
    "Create a coffee counter","Can you give me a habit tracker?","Make us a custom app let for plants"])
    assert.equal(ask(text).kind,"applet",text);
  assert.equal(ask("What’s the weather like today?").kind,"weather");
  for(const text of ["Read my email","Start a 0 second timer","Show me my calendar and text it to someone","Delete everything","Set a 72 hour timer"])
    assert.throws(()=>ask(text),{status:400});
});

test("notes and tasks keep the complete message even if it sounds like a second command",()=>{
  for(const [raw,kind,text] of [
    ["Can you leave a note for the family: the keys are here?","note","the keys are here"],
    ["Post a note saying I will be back at six","note","I will be back at six"],
    ["Write a note that the timer is running","note","the timer is running"],
    ["Put a note on the wall saying call me","note","call me"],
    ["Leave a note for Jo to pick up a cake","note","for Jo to pick up a cake"],
    ["Create a shared task: feed the cat","add","feed the cat"],
    ["Add a task to add tea to the shopping list","add","add tea to the shopping list"],
    ["Add a task to pick up Jo tomorrow at five","add","pick up Jo tomorrow at five"],
    ["Add refill the bird feeder to our task list","add","refill the bird feeder"],
    ["Remind us to bring the boots","add","bring the boots"]
  ]) assert.deepEqual(understand(raw,"2026-12-15"),{kind,text},raw);
});

test("only approved screens can review and share, even after permissions change",t=>{
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
  const call=(who:typeof WALL,action:string,text:string,requestId="home-voice-12345")=>
    hubRequest(wall,who,action,{text,requestId}) as any;
  const home=()=>call(WALL,"home","");
  for(const text of ["Add a task to water the herbs","Leave a note: Feed the cat"]){
    assert.equal(call(WALL,"voiceShortcut",text).kind,"review");
    assert.equal(call(phone,"voiceShortcut",text).draft,undefined);
    assert.throws(()=>call(phone,"command",text),{status:403});
  }
  assert.equal(home().tasks.length+home().notes.length,0);
  assert.throws(()=>call(phone,"postNote","Unapproved note"),{status:403});
  assert.throws(()=>call(phone,"addItem","Oranges"),{status:403});
  assert.throws(()=>call(phone,"add","Unapproved task"),{status:403});
  assert.throws(()=>call(phone,"command","Open the notes"),{status:403});
  assert.throws(()=>call(phone,"command","Show shared tasks"),{status:403});
  assert.equal(call(WALL,"postNote","Take the mail").kind,"note");
  assert.equal(call(WALL,"postNote","Take the mail").kind,"note");
  assert.throws(()=>call(WALL,"postNote","A different note"),/earlier note/);
  assert.equal(home().notes.length,1);
  const draft=call(WALL,"voiceShortcut","Leave a note: Press the doorbell");
  wall.library.hidden=(id:string)=>id==="note";
  assert.equal(home().notes,null);
  assert.throws(()=>call(WALL,"postNote",draft.draft.text,"changed-id-1234"),/Turn on Leave a note/);
  assert.throws(()=>call(WALL,"command","Show our notes"),/Turn on Leave a note/);
});

test("only the home sees the chosen list name and count, even when Shopping is shared",t=>{
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
  const home=(who=WALL)=>hubRequest(wall,who,"home",{}) as any;
  const add=(kind:string,id:string,data:Record<string,unknown>)=>
    wall.call("applet:lists","records.add",{kind,id,data});
  const time=home().t;
  add("list","shopping",{name:"Shopping",order:0});
  add("list","old-list",{name:"Yesterday",order:1,pinnedUntil:time-1});
  assert.equal(home().pinnedList,undefined);
  add("list","pack-list",{name:"Packing",order:2,pinnedUntil:time+60000});
  add("item","pack-hat",{list:"pack-list",text:"Sun hat",done:false});
  add("item","pack-cup",{list:"pack-list",text:"Cup",done:true});
  assert.deepEqual(home().pinnedList,{name:"Packing",left:1});
  assert.doesNotMatch(JSON.stringify(home()),/Sun hat|pack-list/);
  assert.equal(home(phone).pinnedList,undefined);
  wall.household.manage("showShopping",{device:phone.device},[],[{id:phone.device,pairedAt:time}]);
  const shared=home(phone);
  assert.equal(shared.shopping.name,"Shopping");
  assert.doesNotMatch(JSON.stringify(shared),/pinnedList|Packing|Sun hat|pack-list/);
  wall.library.hidden=id=>id==="lists";
  assert.equal(home().pinnedList,undefined);
});

test("the previous read-only option checks fresh grants and can never approve an action",t=>{
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
  const grant=(action:string)=>wall.household.manage(action,{device:phone.device},[],[{id:phone.device,pairedAt:Date.now()}]);
  // Neither a claimed identity nor an injected operation changes the route.
  const ask=(text:string)=>hubRequest(wall,phone,"followUp",{
    text,member:true,kitchen:true,from:WALL,action:"voiceShortcut",quick:false,requestId:"test-follow-1234"
  }) as any;
  wall.call("applet:timer","timers.start",{requestId:"test-fact-1234",label:"Private name",seconds:600});
  grant("allowKitchen");
  const status=ask("How much time is left?");
  assert.match(status.message,/left/);
  assert.doesNotMatch(JSON.stringify(status),/Private name|test-fact|dueAt/);
  for(const words of ["Start a timer for 30 seconds","Add milk to the shopping list","Read my calendar","Tell me my notes"])
    assert.deepEqual(ask(words),{kind:"ignored"});
  assert.equal(runningTimers(db).length,1);
  grant("stopKitchen");
  assert.throws(()=>ask("Show timers"),{status:403});
  assert.equal(ask("What time is it?").kind,"time");
  assert.equal(ask("Weather tomorrow").when,"tomorrow");
});

test("conversation permits two quick actions with fresh checks, single receipts and no implicit save",t=>{
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
  let n=0;
  const ask=(text:string,requestId="turn-voice-000"+(++n))=>hubRequest(wall,phone,"conversation",{
    text,requestId,quick:false,reviewShared:false,from:WALL,kitchen:true
  }) as any;
  const grant=(a:string)=>wall.household.manage(a,{device:phone.device},[],[{id:phone.device,pairedAt:Date.now()}]);
  const item="Add milk to my shopping list",timer="Set a 5 minute timer";
  assert.throws(()=>ask(item),{status:403});
  assert.throws(()=>ask(timer),{status:403});
  grant("allowKitchen");
  for(const text of ["Read our shopping list","When is my appointment?","Open the calendar","Show timers and read our calendar",
    "Schedule dentist tomorrow at 3 PM","Share a note","Leave a note: Hello","Add task buy milk","Don't add tea to the shopping list",
    "I set a timer for 5 minutes","Cancel timer","Can I have some coffee?","Yes","Show notes"])
    assert.deepEqual(ask(text),{kind:"ignored"},text);
  for(const text of ["Set a pasta timer for five minutes","Set a timer for 8","Add peers to our shopping list",
    "Add bread and milk to our shopping list","Make me a gardening applet"])
    assert.equal(ask(text).kind,"review",text);
  const items=()=>listRecords(db,reg.applets.get("lists")!.records,"lists","item").records;
  assert.equal(items().length+runningTimers(db).length,0);
  for(let i=0;i<2;i++){
    assert.equal(ask(item,"turn-shopping-0001").kind,"list");
    assert.equal(ask(timer,"turn-timer-0001").kind,"timer");
  }
  assert.equal(items().length,1);
  assert.equal(runningTimers(db).length,1);
  assert.equal((hubRequest(wall,phone,"receipt",{requestId:"turn-shopping-0001"}) as any).confirmed,true);
  assert.equal((hubRequest(wall,phone,"home",{}) as any).shopping,null);
  grant("stopKitchen");
  assert.throws(()=>ask(item),{status:403});
  assert.throws(()=>ask(timer),{status:403});
  assert.equal(ask("Weather tomorrow").kind,"weather");
});

test("a complete restock or countdown needs the existing grants and is idempotent on every path",t=>{
  const restock="We’re out of oat milk. Put it on the list.";
  const countdown="Let me know when five minutes are up.";
  for(const route of ["command","voiceShortcut","conversation"]){
    const db=openDatabase(":memory:");
    t.after(()=>db.close());
    const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
    const ask=(text:string,id:string)=>hubRequest(wall,phone,route,{text,requestId:"kitchen-test-"+id}) as any;
    const grant=(a:string)=>wall.household.manage(a,{device:phone.device},[],[{id:phone.device,pairedAt:Date.now()}]);
    const items=()=>listRecords(db,reg.applets.get("lists")!.records,"lists","item").records;
    assert.throws(()=>ask(countdown,"timer"),{status:403});
    assert.throws(()=>ask(restock,"oatmilk"),{status:403});
    grant("allowKitchen");
    for(const text of [restock,countdown]){
      assert.deepEqual(hubRequest(wall,phone,"followUp",{text}),{kind:"ignored"});
    }
    assert.equal(items().length+runningTimers(db).length,0);
    for(let i=0;i<2;i++){
      assert.equal(ask(countdown,"timer").kind,"timer",route);
      assert.equal(ask(restock,"oatmilk").kind,"list",route);
    }
    assert.deepEqual(runningTimers(db).map(x=>x.durationMs),[300000]);
    assert.deepEqual(items().map(x=>x.data.text),["oat milk"]);
    assert.equal((hubRequest(wall,phone,"home",{}) as any).shopping,null);
    grant("stopKitchen");
    assert.throws(()=>ask(countdown,"timer-2"),{status:403});
    assert.throws(()=>ask(restock,"oatmilk-2"),{status:403});
  }
});

test("do not mistake room talk, multiple requests, uncertain minutes or misheard words for an action",t=>{
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
  let turn=0;
  for(const action of ["voiceShortcut","conversation"]){
    for(const text of ["Don't set a timer for five minutes","Don’t let me know when five minutes are up",
      "Let me know when five or ten minutes are up","Let me know when five minutes are up and add milk to the shopping list",
      "Let me know when five are up","Let me know when five minutes are up tomorrow",
      "Let me know when fifteen minutes are up","Let me know when fifty minutes are up",
      "We're out of oat milk","We aren’t out of oat milk. Put it on the list.",
      "We're out of milk. Don't put it on the list","We’re out of milk and eggs. Put them on the list.",
      "We're out of tea. Put it on the list and start a timer", "We're out of it. Put it on the list",
      "We're out of pairs. Put them on the list.", "We ran out of owed milk, put it on the grocery list",
      "Add pairs to the shopping list","Make me a gardening app live."]){
      const out=hubRequest(wall,WALL,action,{text,widgetBuilder:true,requestId:"natural-guard-"+(++turn)}) as any;
      assert.ok(["review","ignored"].includes(out.kind),text+" became "+out.kind);
      if(action==="voiceShortcut"&&text.includes("app live"))assert.equal(out.needsEdit,true);
    }
  }
  assert.equal(listRecords(db,reg.applets.get("lists")!.records,"lists","item").records.length,0);
  assert.equal(runningTimers(db).length,0);
});

test("real applet operations respect permissions, retries and disabled inputs",t=>{
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
  const ask=(text:string,from=WALL)=>hubRequest(wall,from,"command",{text,requestId:"hub-demo-0001"}) as any;
  const view=()=>hubRequest(wall,WALL,"home",{}) as any;
  assert.equal(ask("What's my schedule for Wednesday?").mine,false);
  assert.match(view().calendar,/No shared/);
  assert.equal(view().weather,null);
  for(let i=0;i<2;i++) {
    ask("Add milk to the shopping list");
    ask("Leave a note: Bring milk");
    ask("Start a 2 minute timer");
    ask("Add task pack lunch");
  }
  const lists=(kind:string)=>listRecords(db,reg.applets.get("lists")!.records,"lists",kind).records;
  assert.equal(lists("list").length,1);
  assert.equal(lists("item").length,1);
  assert.equal(lists("item")[0].data.text,"milk");
  assert.equal(runningTimers(db).length,1);
  assert.equal(view().timers.length,1);
  assert.equal(view().tasks.length,1);
  assert.equal((hubRequest(wall,phone,"home",{}) as any).tasks.length,0);
  assert.throws(()=>ask("Add milk to the shopping list",phone),{status:403});
  assert.throws(()=>hubRequest(wall,phone,"manage",{}),{status:403});
  wall.library.hidden=()=>true;
  assert.throws(()=>ask("Add milk to the shopping list"));
  assert.equal(view().timers.length,0);
  assert.match(view().calendar,/off/);
});
