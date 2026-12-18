import test from "node:test";
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {openDatabase,setKV} from "../src/core/db.ts";
import {loadRegistry} from "../src/core/registry.ts";
import {Wall} from "../src/core/wall.ts";
import {WALL} from "../src/core/lock.ts";
import {hubRequest,understand} from "../src/core/hub.ts";
import {parseHourly} from "../src/core/weather.ts";
import {forecastAnswer,weatherQuestion} from "../src/core/hub-weather.ts";
import {addDays,dayOf,momentAt} from "../src/shared/days.js";

const reg=loadRegistry(fileURLToPath(new URL("../src/extensions",import.meta.url)));
const hour=3600_000;
function forecast(t:number,lat=1,lon=2){
  const day=addDays(dayOf(t),1);
  const first=Math.floor(t/hour)*hour;
  const periods=Array.from({length:90},(_,i)=>{
    const start=first+hour*i;
    const local=new Date(start).getHours();
    const tomorrow=dayOf(start)===day;
    return {
      startTime:new Date(start).toISOString(),endTime:new Date(start+hour).toISOString(),
      temperature:tomorrow?local===17?57:local===5?31:45:78,temperatureUnit:"F",
      shortForecast:tomorrow?"Mostly Cloudy":"Sunny",isDaytime:local>=7&&local<19,
      probabilityOfPrecipitation:{value:tomorrow&&local===16?60:5}
    };
  });
  return parseHourly({properties:{periods}},lat,lon,t);
}

test("ordinary weather questions are single requests for this home",()=>{
  for(const [when,topic,text] of [
    ["now","weather","Check the weather"],
    ["now","weather","What's it like outside?"],
    ["now","temperature","How cold is it outside?"],
    ["today","weather","Could you please show me the forecast for today?"],
    ["tomorrow","weather","Tell me what the weather is going to be tomorrow."],
    ["tomorrow","weather","Tell me what the weather is like tomorrow."],
    ["tomorrow","weather","Can you tell me what the weather looks like tomorrow?"],
    ["tomorrow","weather","What kind of weather are we going to have tomorrow?"],
    ["tomorrow","weather","Check tomorrow’s weather for me"],
    ["tomorrow","weather","What’s it like out tomorrow?"],
    ["tomorrow","weather","Tell me about the weather tomorrow"],
    ["tomorrow","weather","What should I expect for weather tomorrow?"],
    ["tomorrow","weather","What's the weather going to be like tomorrow?"],
    ["tomorrow","weather","What's tomorrow’s weather?"],
    ["tomorrow","weather","What will the weather be like tomorrow?"],
    ["tomorrow","weather","Show me tomorrow's forecast."],
    ["tomorrow","temperature","What's the high tomorrow?"],
    ["tomorrow","temperature","How warm will it get tomorrow?"],
    ["tomorrow","rain","Do I need an umbrella tomorrow?"],
    ["tomorrow","rain","Is it going to rain tomorrow?"],
    ["today","rain","What's the chance of rain today?"]
  ])assert.deepEqual(understand(text,"2026-12-15"),{kind:"weather",when,topic},text);
  for(const text of ["Weather in Rome","Weather today and tomorrow","Weather tomorrow morning and Friday",
    "Weather tomorrow morning in Rome","Weather today tonight","Weather for tomorrow and add flour",
    "Check the weather then add a task","Do not check the weather","Tomorrow's weather today"])
    assert.throws(()=>understand(text,"2026-12-15"),{status:400},text);
  assert.equal(understand("Leave a note saying check the weather","2026-12-15").kind,"note");
});

test("weather phrasing survives natural word order on typed, spoken and conversational paths",t=>{
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
  const {lat,lon}=wall.settings.town;
  setKV(db,"weather.last",forecast(Date.now(),lat,lon));
  const phrases=[
      "What's the weather tomorrow look?",
      "How does the weather look tomorrow?",
      "What's the weather like tomorrow?",
      "What's the weather tomorrow going to be like?",
      "Tell me what the weather will be like tomorrow",
      "How's the weather looking for tomorrow?",
      "Can you tell me if it's going to rain tomorrow?",
      "What does tomorrow look like weather wise?",
      "What will tomorrow's weather be like?",
      "Tell me what tomorrow's weather is.",
      "How's tomorrow looking for weather?",
      "What do we have for weather tomorrow?",
      "Is it going to be raining tomorrow?",
      "What about the weather for tomorrow?"
  ];
  for(const text of phrases){
    const expected=weatherQuestion("weather tomorrow");
    if(text.includes("rain"))expected!.topic="rain";
    for(const action of ["command","voiceShortcut","followUp","conversation"]){
      const result=hubRequest(wall,WALL,action,{text}) as any;
      const {message,...question}=result;
      assert.deepEqual(question,expected,action+" "+text);
      assert.match(message,/Tomorrow.*(57°|60%)/,text);
    }
  }
  for(const text of ["What’s the weather tomorrow morning look like?","How does the forecast for tomorrow morning look?",
    "Tomorrow morning, what's the weather going to be like?", "How is the weather looking tomorrow morning?",
    "What will the weather be tomorrow in the morning?"])
    assert.deepEqual(understand(text,"2026-12-15"),{kind:"weather",topic:"weather",when:"tomorrow",period:"morning"},text);
  for(const text of ["How does the weather look in Paris tomorrow?", "Weather tomorrow and Friday", "Weather today, tomorrow",
    "How will the weather look tomorrow if I leave at 3?", "Will it rain tomorrow and set a timer", "What's the weather not going to be tomorrow?",
    "Don't show me the forecast for tomorrow","Will it snow tomorrow?", "What does tomorrow look like?"]){
    assert.equal((hubRequest(wall,WALL,"voiceShortcut",{text}) as any).kind,"review",text);
    assert.deepEqual(hubRequest(wall,WALL,"conversation",{text}),{kind:"ignored"},text);
  }
});

test("weekdays follow the home clock and rain timing describes hourly chances, never a start time",()=>{
  const t=momentAt("2026-12-15","13:05"), f=forecast(t);
  const ask=(text:string)=>forecastAnswer(weatherQuestion(text)!,f,t,false);
  assert.match(ask("what time will it rain on wednesday"),/Wednesday.*highest chance of precipitation is 60% around 4 PM/);
  assert.match(ask("weather thursday morning"),/Thursday morning.*78°/);
  assert.match(ask("weather tuesday"),/rest of today/);
  assert.match(ask("what time will it rain thursday afternoon"),/Thursday afternoon.*no single hour/);
  assert.match(ask("weather friday"),/don’t have a full forecast for Friday/);
  assert.match(ask("weather monday"),/don’t have a full forecast for Monday/);
  assert.deepEqual(understand("What's Thursday’s forecast?","2026-12-15"),{kind:"weather",topic:"weather",when:"thursday"});
  for(const text of ["Weather Wednesday Thursday","Wednesday will it rain on Friday", "What time will it rain Thursday and set a timer"])
    assert.throws(()=>understand(text,"2026-12-15"),{status:400},text);
  f.hours.forEach(h=>h.pop=0);
  assert.match(ask("when is rain most likely tomorrow"),/stay dry/);
  f.hours.forEach(h=>h.pop=null);
  assert.match(ask("what time will it rain tomorrow"),/don’t have a reliable/);
});

test("morning, afternoon and evening use only covered local hours",()=>{
  const t=momentAt("2026-12-15","13:05"), f=forecast(t);
  const ask=(text:string,data=f)=>{
    const q=weatherQuestion(text)!;
    assert.ok(q?.period,text);
    return forecastAnswer(q,data,t,false);
  };
  assert.match(ask("will it rain tonight"),/This evening.*5%/);
  assert.match(ask("will we need an umbrella tomorrow afternoon"),/Tomorrow afternoon.*60%.*4 PM/);
  assert.match(ask("give me the forecast for tomorrow morning"),/Tomorrow morning.*45°.*5%/);
  assert.doesNotMatch(ask("weather tomorrow morning"),/31°|57°|60%/);
  assert.match(ask("what about rain this afternoon"),/rest of this afternoon/);
  assert.match(ask("this morning, check the weather"),/already passed/);
  const short={...f,hours:f.hours.slice(0,24)};
  assert.match(ask("weather tomorrow morning",short),/45°/);
  assert.doesNotMatch(ask("weather tomorrow afternoon",short),/°/);
  f.hours.forEach(h=>h.pop=null);
  assert.match(ask("is it going to rain tonight"),/don’t have a reliable/);
});

test("tomorrow covers a complete local day even on short and long Sundays",()=>{
  const q=weatherQuestion("weather tomorrow")!;
  for(const day of ["2026-03-07","2026-10-31","2026-12-31"]){
    const t=momentAt(day,"00:05");
    const f=forecast(t);
    assert.equal(f.hours.length,72);
    const answer=forecastAnswer(q,f,t,false);
    assert.match(answer,/Tomorrow.*mostly cloudy.*57°.*31°.*60%.*4 PM/);
    assert.match(answer,/The high is 57°\. The low is 31°\. The chance of precipitation peaks at 60%/);
    assert.doesNotMatch(answer,/78°/);
    assert.match(forecastAnswer(q,f,t+91*60000,false),/out of date/);
    assert.match(forecastAnswer(q,f,t,true),/out of date/);
    for(const out of [forecastAnswer(q,f,t+4*hour,false),forecastAnswer(q,f,t-60000,false),
      forecastAnswer(q,{...f,hours:f.hours.slice(0,26)},t,false)])
      assert.match(out,/full forecast for tomorrow/);
    f.hours.splice(31,1);
    assert.match(forecastAnswer(q,f,t,false),/full forecast for tomorrow/);
  }
});

test("answer only public facts directly, never a past town or a guessed rain chance",t=>{
  const db=openDatabase(":memory:");
  t.after(()=>db.close());
  const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
  const {lat,lon}=wall.settings.town;
  const f=forecast(Date.now(),lat,lon);
  const ask=(text:string)=>hubRequest(wall,WALL,"voiceShortcut",{text}) as any;
  setKV(db,"weather.last",f);
  assert.match(ask("Check the weather").message,/Sample forecast.*78°/);
  assert.match(ask("Will it rain tomorrow?").message,/60%.*4 PM/);
  assert.match(ask("What's the temperature tomorrow?").message,/57°.*31°/);
  assert.match(ask("What time is it?").message,/\d+:\d\d [AP]M/);
  assert.match(ask("What's today's date?").message,/Today is/);
  assert.equal(ask("What's on the shopping list?").kind,"review");
  assert.equal(ask("Read our calendar").kind,"review");
  const follow=(text:string)=>hubRequest(wall,WALL,"followUp",{text,quick:false,requestId:"follow-no-writes"}) as any;
  assert.equal(follow("What time is it?").kind,"time");
  assert.match(follow("Will it rain tomorrow?").message,/60%.*4 PM/);
  for(const phrase of ["Would you like a drink?", "Add tea to the shopping list","Set a timer for a minute",
    "What's on the shopping list?","Read our calendar","Add lunch tomorrow at noon","Leave a note for Sam",
    "Show tasks","Make a puzzle applet","Check weather and set a timer","Add a task to call Jo"]){
    assert.deepEqual(follow(phrase),{kind:"ignored"},phrase);
  }
  assert.equal(follow("Show timers").message,"No timers are running.");
  f.hours.forEach(h=>h.pop=null);
  setKV(db,"weather.last",f);
  assert.match(ask("Will it rain tomorrow?").message,/don’t have a reliable/);
  assert.doesNotMatch(ask("Check the weather").message,/dry|0%/i);
  setKV(db,"weather.last",{...f,lat:lat+1});
  assert.equal(ask("Weather").message,"Forecast unavailable.");
  assert.doesNotMatch(ask("Weather tomorrow").message,/°/);
});
