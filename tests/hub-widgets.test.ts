import {test, type TestContext} from "node:test";
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {loadRegistry} from "../src/core/registry.ts";
import {Wall} from "../src/core/wall.ts";
import {WALL,type Asker} from "../src/core/lock.ts";
import {Pairing} from "../src/core/phone.ts";
import {openDatabase} from "../src/core/db.ts";
import {hubRequest} from "../src/core/hub.ts";
import {starterEntry} from "../src/core/studio.ts";
import {prepareTabletDraft} from "../src/core/widget-builder.ts";
import {visibleWidgets} from "../src/core/hub-widgets.ts";
import {widgetDisplay} from "../src/shell/hub-widget-display.js";
import {identity} from "../src/core/blueprint.ts";

const registry=loadRegistry(fileURLToPath(new URL("../src/extensions",import.meta.url)));
const idea={text:"Create a packing checklist with keys, wallet and phone",requestId:"tablet-widget-01"};
function home(t:TestContext){
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const wall=new Wall(db,registry,{tickMs:30000,test:false,weather:false});
  const pairing=wall.phone=new Pairing(db,8481);
  function pair(){
    const out=pairing.pair(pairing.code,Date.now());
    if("error" in out)throw Error(out.error);
    return {phone:true,device:pairing.device(out.key)!.id,person:null};
  }
  const screen=pair(),other=pair(),device=screen.device;
  const call=(from:Asker,action:string,p={})=>hubRequest(wall,from,action,p) as any;
  async function install(template:string){
    const entry=starterEntry(template);
    const id=identity(entry.recipe);
    await wall.library.request("install",{id,...entry});
    return {id,device,edit:wall.library.data.installs[id].edit};
  }
  return {wall,screen,other,device,call,install};
}

test("spoken idea stays local and editable until a permitted screen explicitly sends it",t=>{
  const {wall,screen,other,device,call}=home(t);
  assert.throws(()=>call(screen,"suggestWidget",idea),{status:403});
  call(WALL,"allowKitchen",{device});
  assert.equal(call(screen,"conversation",idea).kind,"review");
  const result=call(screen,"command",idea);
  assert.deepEqual(result,{kind:"idea",text:idea.text});
  assert.equal(call(screen,"command",{text:"Build a spaceship widget"}).preview,undefined);
  assert.throws(()=>call(screen,"suggestWidget",idea),/review/i);
  call(screen,"command",idea);
  call(WALL,"allowKitchen",{device:other.device});
  assert.throws(()=>call(other,"suggestWidget",idea),/review/i);
  assert.equal(call(WALL,"home").ideaCount,0);
  assert.throws(()=>call(screen,"suggestWidget",{...idea,text:"Create an app for https://private.invalid"}),/private/);
  assert.throws(()=>call(screen,"suggestWidget",{...idea,text:"Add keys to my shopping list"}),/widget/);
  call(screen,"suggestWidget",idea);
  call(screen,"suggestWidget",idea);
  assert.throws(()=>call(screen,"suggestWidget",{...idea,text:"Make an app for pets"}),{status:409});
  assert.equal(call(WALL,"home").ideaCount,1);
  for(const who of [screen,other]){
    const page=call(who,"home");
    assert.equal(page.ideaCount,undefined);
    assert.doesNotMatch(JSON.stringify(page),/wallet/);
    assert.throws(()=>call(who,"widgetIdeas"),{status:403});
    assert.throws(()=>call(who,"dismissIdea"),{status:403});
  }
  const [item]=call(WALL,"widgetIdeas");
  assert.equal(item.text,idea.text);
  assert.equal(item.screen,device.slice(-5));
  assert.deepEqual(call(WALL,"dismissIdea",{id:item.id}),[]);
  assert.throws(()=>call(screen,"suggestWidget",idea),/review/i);
  call(screen,"command",idea);
  call(screen,"suggestWidget",idea);
  wall.lock.setPin(WALL,[],"1234");
  assert.throws(()=>call(WALL,"widgetIdeas"),{status:403});
  wall.lock.unlock(WALL,"1234",Date.now());
  call(WALL,"stopKitchen",{device});
  assert.deepEqual(call(WALL,"widgetIdeas"),[]);
  assert.deepEqual(call(WALL,"home").widgets,[]);
});
test("the private inbox expires and limits submissions per screen",t=>{
  const {screen,device,call}=home(t);
  call(WALL,"allowKitchen",{device});
  for(let i=0;i<4;i++){
    call(screen,"command",idea);
    call(screen,"suggestWidget",{...idea,requestId:"some-display-idea-"+i});
  }
  call(screen,"command",idea);
  assert.throws(()=>call(screen,"suggestWidget",idea),{status:409});
  assert.equal(call(WALL,"widgetIdeas").length,4);
  const later=Date.now()+3600001;
  t.mock.method(Date,"now",()=>later);
  assert.deepEqual(call(WALL,"widgetIdeas"),[]);
  assert.throws(()=>call(screen,"suggestWidget",idea),/review/i);
  call(screen,"command",idea);
  call(screen,"suggestWidget",idea);
  assert.equal(call(WALL,"widgetIdeas").length,1);
  call(WALL,"unlinkScreen",{device});
  assert.deepEqual(call(WALL,"widgetIdeas"),[]);
});
test("permission binds one widget edition to one screen and rechecks stale taps",async t=>{
  const {wall,screen,other,device,call,install}=home(t);
  const grant=await install("checklist");
  const secret=await install("morning");
  const list=()=>call(screen,"home").widgets;
  const [first,privateCard]=call(WALL,"home").widgets;
  assert.match(first.displayKey,/^[a-f0-9]{32}$/);
  assert.equal(privateCard.displayKey,undefined);
  const tap={id:first.id,op:"toggle",index:1,revision:first.revision,day:first.day};
  assert.deepEqual(list(),[]);
  assert.throws(()=>call(screen,"widgetTap",tap),{status:403});
  assert.throws(()=>call(screen,"showWidget",grant),{status:403});
  assert.throws(()=>call(WALL,"showWidget",secret),{status:409});
  assert.throws(()=>call(WALL,"showWidget",{...grant,edit:"other"}),{status:409});
  call(WALL,"showWidget",grant);
  const key=list()[0].displayKey;
  assert.match(key,/^[a-f0-9]{32}$/);
  assert.notEqual(key,first.displayKey);
  assert.deepEqual(list(),[{...first,displayKey:key}]);
  assert.equal(list()[0].edit,undefined);
  assert.equal(call(screen,"home").display,false);
  assert.deepEqual(call(other,"home").widgets,[]);
  assert.throws(()=>call(other,"widgetTap",tap),{status:403});
  call(screen,"widgetTap",tap);
  assert.equal(call(WALL,"home").widgets[0].tasks[1].done,true);
  assert.equal(list()[0].displayKey,key);
  assert.equal(call(WALL,"home").widgets[0].displayKey,first.displayKey);
  assert.throws(()=>call(screen,"widgetTap",tap),{status:409});
  call(WALL,"hideWidget",grant);
  assert.deepEqual(list(),[]);
  assert.throws(()=>call(screen,"widgetTap",tap),{status:403});
  call(WALL,"showWidget",grant);
  await wall.library.request("remove",{id:grant.id,expected:grant.edit});
  const next=await install("checklist");
  assert.deepEqual(list(),[]);
  assert.throws(()=>call(WALL,"showWidget",grant),{status:409});
  call(WALL,"showWidget",next);
  assert.notEqual(list()[0].displayKey,key);
  assert.equal(list().length,1);
  wall.household.reconcile([], [{id:device,person:"someone",pairedAt:Date.now()}]);
  assert.deepEqual(list(),[]);
});

test("the painting follows the real home clock, weekdays and midnight cutoff",async t=>{
  const {wall}=home(t);
  const reminder=starterEntry("reminder");
  const id=identity(reminder.recipe);
  const display=widgetDisplay({storage:null});
  const at=(day:number,h:number,m:number)=>{
    display.update(visibleWidgets(wall,WALL,new Date(2026,11,day,h,m).getTime()),{demo:true});
    return display.current()?.reason;
  };
  const config={title:"Swimming",items:["Goggles"],days:[5],time:"16:15"};
  await wall.library.request("install",{id,recipe:reminder.recipe,config});
  assert.equal(at(17,16,15),undefined);
  assert.equal(at(18,16,14),undefined);
  assert.equal(at(18,16,15),"due");
  assert.equal(at(18,17,14),"due");
  assert.equal(at(18,17,15),undefined);
  display.pin(id);
  assert.equal(at(18,17,16),"pinned");
  await wall.library.request("remove",{id,expected:wall.library.data.installs[id].edit});
  await wall.library.request("install",{id,recipe:reminder.recipe,config:{...config,time:"23:45"}});
  assert.equal(at(18,23,44),undefined);
  assert.equal(at(18,23,45),"due");
  assert.equal(at(19,0,0),undefined);
});

const make={...idea,widgetBuilder:true};
test("the tablet installs just its last reviewed edition and retries safely",t=>{
  const {wall,screen,other,device,call}=home(t);
  assert.throws(()=>call(screen,"voiceShortcut",make),{status:403});
  call(WALL,"allowKitchen",{device});
  call(WALL,"allowKitchen",{device:other.device});
  assert.deepEqual(call(screen,"conversation",make),{kind:"idea",text:idea.text});
  const a=call(screen,"widgetExample",{example:"checklist"});
  assert.equal(a.kind,"widgetDraft");
  assert.deepEqual(a.items,["keys","wallet"]);
  assert.throws(()=>call(screen,"installWidget",a),{status:400});
  assert.throws(()=>call(other,"installWidget",{...a,confirmed:true}),{status:409});
  assert.throws(()=>call(screen,"changeWidget",{...a,title:"https://private.invalid"}),/private/);
  assert.throws(()=>call(screen,"changeWidget",{...a,items:[]}),/ten/);
  const b=call(screen,"changeWidget",{...a,title:"Trip",items:["ticket","bag"]});
  assert.notEqual(b.token,a.token);
  assert.throws(()=>call(screen,"installWidget",{...a,confirmed:true}),{status:409});
  assert.deepEqual(wall.library.data.installs,{});
  const yes={token:b.token,confirmed:true,recipe:{tool:"windows"},title:"Invisible",feeds:["calendar"]};
  const added=call(screen,"installWidget",yes);
  assert.deepEqual(call(screen,"installWidget",yes),added);
  const [card]=call(screen,"home").widgets;
  assert.equal(card.title,"Trip");
  assert.equal(card.id,added.id);
  assert.deepEqual(card.tasks.map((x:any)=>x.text),["ticket","bag"]);
  assert.equal(call(WALL,"home").widgets.length,1);
  assert.deepEqual(call(other,"home").widgets,[]);
  assert.deepEqual(wall.library.data.queue,{});
  assert.equal(call(WALL,"home").ideaCount,0);
  call(WALL,"hideWidget",{id:card.id,device,edit:wall.library.data.installs[card.id].edit});
  assert.throws(()=>call(screen,"installWidget",yes),{status:409});
  assert.deepEqual(call(screen,"home").widgets,[]);
});
test("undo restores one local edition and checks device, token, AI access and installation",t=>{
  const {wall,screen,other,device,call}=home(t);
  call(WALL,"allowKitchen",{device});
  call(WALL,"allowKitchen",{device:other.device});
  const grant=new AbortController();
  const first=prepareTabletDraft(wall,screen,undefined,grant.signal)({
    supported:true,kind:"collection",topic:"garden",tool:"check",feeds:["weather"],when:"daily",scene:"meadow",
    title:"Herbs",items:["Green pot","Blue pot","Hoe"],steps:["soil"],days:[2,4],time:"16:00"
  });
  const manual={token:first.token,title:"Patio",items:["Green pot","Blue pot","Small hoe"],time:"16:15",days:[1,5]};
  for(const bad of [{time:"25:00"},{days:[]},{days:[9]},{days:[1,1]}])
    assert.throws(()=>call(screen,"changeWidget",{...manual,...bad}),{status:400});
  const edited=call(screen,"changeWidget",manual);
  const revised=prepareTabletDraft(wall,screen,edited.token,grant.signal)({
    supported:true,renameItems:[{from:"hoe",to:"Rake"}],removeItems:["green pot"],addItems:["Basil"],
    time:"04:30",days:[4,6],keepPeriod:true,addFeeds:["daylight"]
  });
  assert.equal(revised.canUndo,true);
  assert.doesNotMatch(JSON.stringify(revised),/Green pot|Small hoe|16:15/);
  const undo={token:revised.token,undo:true};
  assert.throws(()=>call(other,"changeWidget",undo),{status:409});
  const restored=call(screen,"changeWidget",{...undo,previous:{title:"Forged"},feeds:["calendar"]});
  assert.equal(restored.canUndo,undefined);
  assert.notEqual(restored.token,edited.token);
  assert.deepEqual({...restored,token:edited.token,canUndo:true},edited);
  assert.throws(()=>call(screen,"changeWidget",undo),{status:409});
  assert.throws(()=>call(screen,"changeWidget",{token:restored.token,undo:true}),/earlier/);
  assert.throws(()=>call(screen,"installWidget",{token:revised.token,confirmed:true}),{status:409});
  const next=call(screen,"changeWidget",{...manual,token:restored.token,time:"18:00"});
  grant.abort();
  assert.throws(()=>call(screen,"changeWidget",{token:next.token,undo:true}),{status:403});
  assert.deepEqual(wall.library.data.installs,{});
  const local=call(screen,"widgetExample",{example:"counter"});
  assert.throws(()=>call(screen,"changeWidget",{token:local.token,title:"Count",days:[1],time:"18:00"}),{status:400});
  const counter=call(screen,"changeWidget",{token:local.token,title:"Count"});
  call(screen,"installWidget",{token:counter.token,confirmed:true});
  assert.throws(()=>call(screen,"changeWidget",{token:counter.token,undo:true}),{status:409});
});
test("PIN approval only authorizes one preview, with no settings session",t=>{
  const {wall,screen,device,call}=home(t);
  call(WALL,"allowKitchen",{device});
  wall.lock.setPin(WALL,wall.settings.people,"2389");
  const a=call(screen,"widgetExample",{example:"counter"});
  const yes={token:a.token,confirmed:true};
  assert.throws(()=>call(screen,"installWidget",yes),{code:"pin"});
  assert.throws(()=>call(screen,"installWidget",{...yes,pin:"1234"}),{code:"wrong"});
  assert.equal(call(screen,"installWidget",{...yes,pin:"2389"}).kind,"widgetInstalled");
  assert.equal(wall.lock.may(screen,wall.settings.people,Date.now()),"pin");
  assert.equal(call(screen,"home").widgets[0].tool,"count");
  const b=call(screen,"widgetExample",{example:"checklist"});
  wall.lock.unlock(WALL,"2389",Date.now());
  call(WALL,"stopKitchen",{device});
  assert.throws(()=>call(screen,"installWidget",{...b,confirmed:true,pin:"2389"}),{status:403});
  call(WALL,"allowKitchen",{device});
  assert.throws(()=>call(screen,"installWidget",{...b,confirmed:true,pin:"2389"}),{status:409});
});
test("standalone uses the same private previews and keeps the regular catalog separate",t=>{
  const {wall,call}=home(t);
  assert.throws(()=>call(WALL,"voiceShortcut",{...make,text:"Build a widget to turn the lights off"}),/devices/);
  const a=call(WALL,"widgetExample",{example:"checklist"});
  assert.equal(a.kind,"widgetDraft");
  assert.deepEqual(a.feeds,[]);
  call(WALL,"changeWidget",{token:a.token,discard:true});
  assert.throws(()=>call(WALL,"installWidget",{token:a.token,confirmed:true}),{status:409});
  const b=call(WALL,"widgetExample",{example:"checklist"});
  call(WALL,"installWidget",{token:b.token,confirmed:true});
  const c=call(WALL,"widgetExample",{example:"checklist"});
  assert.throws(()=>call(WALL,"installWidget",{token:c.token,confirmed:true}),/Already/);
  assert.equal(Object.keys(wall.library.data.installs).length,1);
});

test("speech and typing preserve the idea without guessing a widget or replacing a preview",t=>{
  const {screen,device,call}=home(t);
  call(WALL,"allowKitchen",{device});
  const held=call(screen,"widgetExample",{example:"counter"});
  for(const action of ["voiceShortcut","command","conversation"]){
    for(const text of ["Please build a widget for my garden!","Make a packing checklist","Building widget that counts cups of coffee"]){
      assert.deepEqual(call(screen,action,{...make,text}),{kind:"idea",text});
      assert.deepEqual(call(WALL,action,{...make,text}),{kind:"applet",text});
    }
  }
  assert.throws(()=>call(screen,"widgetExample",{example:"counter",text:idea.text}),{status:400});
  assert.throws(()=>call(screen,"widgetExample",{example:idea.text}),{status:400});
  assert.deepEqual(call(WALL,"widgetIdeas"),[]);
  assert.equal(call(screen,"changeWidget",{token:held.token,title:"Tea"}).tool,"count");
});

test("a template can opt into a visual reminder without AI or a new grant",t=>{
  const {wall,screen,other,device,call}=home(t);
  call(WALL,"allowKitchen",{device});
  const a=call(screen,"widgetExample",{example:"checklist"});
  const fields={token:a.token,title:"Practice",items:["Bottle","Green towel"]};
  const paint={...fields,schedule:true,time:"16:30",days:[4,2]};
  for(const bad of [{schedule:"on"},{schedule:null},{schedule:false},{schedule:undefined},{time:"24:00"},
    {time:undefined},{days:undefined},{days:[2,2]},{days:[7]},{days:[]},{days:["2"]}]){
    assert.throws(()=>call(screen,"changeWidget",{...paint,...bad}),{status:400});
  }
  const b=call(screen,"changeWidget",{...paint,feeds:["calendar"],recipe:{kind:"scene"}});
  assert.equal(b.when,"daily");
  assert.deepEqual(b.days,[2,4]);
  assert.equal(b.time,"16:30");
  assert.deepEqual(b.feeds,[]);
  assert.equal(b.ai,undefined);
  assert.throws(()=>call(screen,"installWidget",{token:a.token,confirmed:true}),{status:409});
  const c=call(screen,"changeWidget",{token:b.token,undo:true});
  assert.equal(c.when,"manual");
  assert.equal(c.time,undefined);
  assert.deepEqual(c.items,a.items);
  const d=call(screen,"changeWidget",{...paint,token:c.token});
  const renamed=call(screen,"changeWidget",{...fields,token:d.token,title:"Swim practice"});
  assert.equal(renamed.time,"16:30");
  assert.deepEqual(call(WALL,"home").widgets,[]);
  const install={token:renamed.token,confirmed:true};
  const result=call(screen,"installWidget",install);
  assert.deepEqual(call(screen,"installWidget",install),result);
  const show=(day:number,h:number,m:number)=>visibleWidgets(wall,screen,new Date(2026,11,day,h,m).getTime())[0];
  assert.equal(show(22,16,29).active,false);
  assert.equal(show(22,16,30).active,true);
  assert.equal(show(22,17,30).active,false);
  assert.equal(show(23,16,30).active,false);
  assert.equal(show(24,16,30).active,true);
  assert.equal(show(22,16,30).title,"Swim practice");
  assert.equal(call(screen,"home").timers.length,0);
  assert.deepEqual(call(other,"home").widgets,[]);
});
test("remove a counter schedule or undo it, keeping the preview private until install",t=>{
  const {call}=home(t);
  const a=call(WALL,"widgetExample",{example:"counter"});
  const all=[0,1,2,3,4,5,6];
  const b=call(WALL,"changeWidget",{token:a.token,title:"Cups",schedule:true,time:"00:00",days:all});
  assert.equal(b.days,undefined);
  assert.equal(b.time,"00:00");
  const c=call(WALL,"changeWidget",{token:b.token,title:"Cups",schedule:false});
  assert.deepEqual([c.when,c.time,c.days,c.title],["manual",undefined,undefined,"Cups"]);
  const d=call(WALL,"changeWidget",{token:c.token,undo:true});
  assert.equal(d.time,"00:00");
  assert.deepEqual(call(WALL,"home").widgets,[]);
  call(WALL,"installWidget",{token:d.token,confirmed:true});
  const [card]=call(WALL,"home").widgets;
  assert.deepEqual([card.when,card.time,card.count],["daily","00:00",0]);
});
test("a schedule switch cannot replace a condition or bypass the original AI grant",t=>{
  const {wall,screen,device,call}=home(t);
  call(WALL,"allowKitchen",{device});
  const grant=new AbortController();
  const entry={supported:true,kind:"automation",topic:"garden",tool:"check",feeds:["weather"],scene:"meadow",
    title:"Garden",items:["Water"],steps:[],time:"",days:[]};
  const rain=prepareTabletDraft(wall,screen,undefined,grant.signal)({...entry,when:"rain"});
  const fields={token:rain.token,title:entry.title,items:entry.items};
  for(const p of [{schedule:false},{schedule:true,time:"15:45",days:[2]}])
    assert.throws(()=>call(screen,"changeWidget",{...fields,...p}),{status:400});
  const alarm=prepareTabletDraft(wall,screen,undefined,grant.signal)({...entry,when:"daily",time:"14:00"});
  const manual=call(screen,"changeWidget",{...fields,token:alarm.token,schedule:false});
  assert.equal(manual.when,"manual");
  assert.equal(manual.ai,true);
  assert.deepEqual(manual.feeds,["weather"]);
  grant.abort();
  assert.throws(()=>call(screen,"installWidget",{token:manual.token,confirmed:true}),{status:403});
  assert.deepEqual(call(WALL,"home").widgets,[]);
});
