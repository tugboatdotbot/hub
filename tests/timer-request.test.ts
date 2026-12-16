import {test} from "node:test";
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {durationWords,timerLabel} from "../src/core/timer-request.ts";
import {hubRequest,understand} from "../src/core/hub.ts";
import {openDatabase} from "../src/core/db.ts";
import {runningTimers} from "../src/core/timers.ts";
import {WALL} from "../src/core/lock.ts";
import {loadRegistry} from "../src/core/registry.ts";
import {Wall} from "../src/core/wall.ts";

const reg=loadRegistry(fileURLToPath(new URL("../src/extensions",import.meta.url)));
const parse=(words:string)=>understand(words,"2026-12-15");

test("one kitchen duration, including mixed units and halves",()=>{
  const cases:[string,number][]=[
    ["Set a timer for 2 minutes and 30 seconds",150],["Set a 2 minute 30 second timer",150],
    ["Set me a timer for a minute and a half",90],["A timer for one and a half hours",5400],
    ["Timer for half an hour",1800],["A quarter of an hour timer",900],["Half a minute timer",30],
    ["Timer 1 hr, 20 mins and 3 secs",4803],["Could you please set me a forty-five-minute timer?",2700],
    ["Start a timer for one hour and twenty five minutes",5100],["Set a one-second timer",1],
    ["Set a timer for an hour",3600],["Timer for 24h",86400],["Set a timer for 86400 seconds",86400],
    ["Set a ninety second timer",90],["Set an hour timer",3600],["A minute timer",60],
    ["START A TIMER FOR 23H 59M 59S",86399],["timer for a second",1],["Set a timer for half a minute",30],
  ];
  for(const [words,seconds] of cases)assert.deepEqual(parse(words),{kind:"timer",seconds,label:timerLabel(seconds),named:false},words);
  assert.equal(durationWords(3661),"1 hour, 1 minute and 1 second");
  assert.equal(durationWords(1801),"30 minutes and 1 second");
  assert.equal(timerLabel(86399),"23h 59m 59s");
});

test("spoken labels are always reviewed and may refer to food before or after the duration",()=>{
  for(const [words,label,seconds] of [
    ["Set a pasta timer for ten minutes","pasta",600],
    ["Set a 25 minute timer for the lasagna","lasagna",1500],
    ["A timer for two minutes called Earl Grey","Earl Grey",120],
    ["Set the rice timer for a quarter of an hour","rice",900],
    ["Start a timer for 2 minutes and 30 seconds for the eggs","eggs",150],
    ["Set an egg timer for six minutes","egg",360],
    ["Set a forty minute timer named Crème brûlée","Crème brûlée",2400],
  ] as const)assert.deepEqual(parse(words),{kind:"timer",seconds,label,named:true},words);
});

test("no guessed units, compound commands, overflows, or negative requests",t=>{
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
  for(const text of [
    "Set a timer","Set a timer for 1:30","Timer 30","Set five minutes","An hour and a half",
    "Don't set a timer for five minutes","Set a timer for minus 5 minutes","Timer for -1 minute",
    "Timer 30 seconds and 10 minutes","Timer for 1 minute and 2 minutes","Timer for one hour and 60 minutes",
    "Timer 1 hour and","Timer 60 seconds or 90 seconds","Timer for 24 hours and 1 second","Timer for 86401 seconds",
    "Set a five minute timer and add milk to the grocery list","Set a timer for 2 minutes and leave a note",
    "Set a 5 minute timer and a 3 minute timer","Set a timer for a minute then cancel it",
    "Set a timer for 0 seconds","Set a timer for 1.5 seconds","Timer for two and a half seconds",
    "Timer for zero and a half minutes","Set a rice timer for ten minutes then start another timer",
    "Timer for two minutes called lunch and add a task","Set a timer for half an hour or an hour",
  ]){
    assert.throws(()=>parse(text),{status:400},text);
    assert.equal((hubRequest(wall,WALL,"voiceShortcut",{text,requestId:"never-a-timer-1"}) as any).kind,"review",text);
  }
  assert.equal(runningTimers(db).length,0);
});

test("named timers need confirmation, retries preserve the original deadline, grants protect the name",t=>{
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
  const linked={phone:true,device:"visitor",person:null};
  const ask=(action:string,params:Record<string,unknown>,from=WALL)=>hubRequest(wall,from,action,params) as any;
  const requestId="test-timer-100",text="Set a pasta timer for ten minutes";
  for(const action of ["command","voiceShortcut"]){
    const review=ask(action,{text,requestId,quick:false});
    assert.equal(review.kind,"review");
    assert.deepEqual(review.draft,{kind:"timer",text:"pasta",seconds:600,duration:"10 minutes"});
  }
  const start={requestId,seconds:600,label:"Fusilli"};
  assert.throws(()=>ask("startTimer",start,linked),{status:403});
  assert.throws(()=>ask("command",{text,requestId},linked),{status:403});
  for(const seconds of [0,-1,1.2,86401,"1",false,null])assert.throws(()=>ask("startTimer",{...start,seconds}),{status:400});
  for(const label of ["A".repeat(31),"two\nlines",{},1])assert.throws(()=>ask("startTimer",{...start,label}),{status:400});
  assert.equal(runningTimers(db).length,0);
  const query={text:"How much time is left on the timer?"};
  assert.match(ask("command",query).message,/No timers/);
  assert.throws(()=>ask("command",query,linked),{status:403});
  const saved=ask("startTimer",start);
  assert.match(ask("command",query).message,/left/);
  assert.match(ask("voiceShortcut",query).message,/left/);
  assert.doesNotMatch(ask("voiceShortcut",query).message,/Fusilli/);
  assert.throws(()=>ask("voiceShortcut",query,linked),{status:403});
  assert.equal(saved.message,"Started a timer for 10 minutes.");
  assert.deepEqual(ask("startTimer",start).timer,saved.timer);
  assert.throws(()=>ask("startTimer",{...start,label:"Something else"}),{status:400});
  assert.throws(()=>ask("startTimer",{...start,seconds:500}),{status:400});
  assert.equal(ask("home",{}).timers[0].label,"Fusilli");
  const masked=ask("home",{},linked).timers[0];
  assert.equal(masked.label,"Timer");
  assert.equal(masked.id,undefined);
  assert.throws(()=>ask("cancelTimer",{id:saved.timer.id},linked),{status:403});
  const other=ask("voiceShortcut",{text:"A timer for two minutes and five seconds",requestId:"test-timer-200"});
  assert.equal(other.message,"Started a timer for 2 minutes and 5 seconds.");
  assert.deepEqual(runningTimers(db).map(x=>x.durationMs),[125000,600000]);
  assert.match(ask("command",{text:"Show my timers"}).message,/2 timers/);
  assert.doesNotMatch(ask("command",{text:"Show timers"}).message,/Fusilli/);
  ask("cancelTimer",{id:saved.timer.id});
  assert.match(ask("startTimer",start).message,/already ended/);
  assert.equal(runningTimers(db).length,1);
});
