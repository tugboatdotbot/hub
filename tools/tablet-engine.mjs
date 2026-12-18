// Private child process of the Android app. No listening socket, credentials,
// desktop launcher or hosted catalog. The same Wall owns the tablet database.
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";
import {openDatabase} from "../src/core/db.ts";
import {loadRegistry} from "../src/core/registry.ts";
import {sampleFetcher} from "../src/core/sample-weather.ts";
import {sampleCalendars} from "../src/core/calendar.ts";
import {now} from "../src/core/clock.ts";
import {Wall,SAMPLE_FAMILY} from "../src/core/wall.ts";
import {WALL} from "../src/core/lock.ts";
import {Refusal} from "../src/core/refusal.ts";
import {hubRequest} from "../src/core/hub.ts";
import {feedbackAction,feedbackState,offerFeedback} from "../src/core/feedback.ts";
import {turnFeedback} from "../src/core/turn-feedback.ts";

const actions=new Set(["home","history","voiceShortcut","conversation","followUp","command",
  "widgetExample","changeWidget","installWidget","widgetTap","startTimer","cancelTimer","dismissTimer",
  "addItem","undoShopping","receipt","checkItem","saveAppointment","prepareAppointment",
  "postNote","readNotes","doneNote","reopenNote","add","finishHere","reopenHere"]);
// The Android preview never opens the saved tablet database in demo mode.
// A fresh child means a fresh family. No pairing or external feeds exist.
const demo=process.argv[2]==="--demo";
const db=openDatabase(demo?":memory:":process.argv[2]);
const registry=loadRegistry(fileURLToPath(new URL("../src/extensions",import.meta.url)));
const wall=new Wall(db,registry,{tickMs:30000,test:false,weather:demo,space:false,
  ...(demo?{calendarSample:true,weatherSample:true,
    fetcher:sampleFetcher(fileURLToPath(new URL("../tests/fixtures",import.meta.url)),"rain",3)}:{})});
if(!demo){
  offerFeedback(wall,process.argv[2]);
  for(const name of ["feedbackList","feedbackSet","feedbackWrong","feedbackReport","feedbackImage","feedbackDelete","feedbackClear"])
    actions.add(name);
}
const lights={kitchen:true,porch:false};
if(demo){
  const people=wall.changeSettings({people:SAMPLE_FAMILY}).people;
  for(const calendar of sampleCalendars(now,wall.calendars.zone,()=>people).calendars)await wall.calendars.add(calendar);
  for(const [i,text] of ["Strawberries","Oat milk","Basil"].entries())
    hubRequest(wall,WALL,"addItem",{text,requestId:"example-food-"+i});
  for(const [i,text] of ["Water the kitchen herbs","Pack the picnic blanket"].entries())
    wall.household.change("add",{text,requestId:"example-task-"+i},WALL,people);
  const first=hubRequest(wall,WALL,"widgetExample",{example:"checklist"});
  const preview=hubRequest(wall,WALL,"changeWidget",{token:first.token,title:"Picnic checklist",items:["sandwiches","lemonade","napkins"]});
  hubRequest(wall,WALL,"installWidget",{token:preview.token,confirmed:true});
  wall.refresh(false);
}
function demoLight(room,on){
  if(!Object.hasOwn(lights,room)||typeof on!=="boolean")throw new Refusal(400,"Choose a demo light.");
  lights[room]=on;
  return {kind:"demoLight",message:"The "+room+" light is "+(on?"on":"off")+" in this demo."};
}
function request(action,params){
  if(demo&&action==="demoLight")return demoLight(params?.room,params?.on);
  if(demo&&["command","voiceShortcut","conversation"].includes(action)&&typeof params?.text==="string"){
    const m=/^(?:please )?(?:turn|switch) (?:(on|off) )?(?:the )?(kitchen|porch) lights?(?: (on|off))?[.!?]?$/i.exec(params.text.trim());
    if(m&&!!m[1]!==!!m[3])return demoLight(m[2].toLowerCase(),(m[1]||m[3]).toLowerCase()==="on");
  }
  if(!actions.has(action)||!params||typeof params!=="object"||Array.isArray(params))
    throw new Refusal(403,"This control isn’t available in a tablet home.");
  if(action.startsWith("feedback"))return feedbackAction(wall,WALL,action,params);
  const asking=["command","voiceShortcut","conversation"].includes(action);
  const result=hubRequest(wall,WALL,action,asking?{...params,widgetBuilder:params.widgetBuilder==="resume"?"resume":true}:params);
  if(asking&&result.kind==="applet")return {kind:"review",needsEdit:true,
    message:"This tablet home has no AI applet builder. Clear this request and open Today → Widgets for templates, or use Create with AI in a saved home on a PC."};
  if(action==="home"){
    // Use the tablet presentation and native controls, without PC launchers.
    return {...result,screen:"local",kitchen:true,display:true,canReadNotes:true,
      setup:undefined,applets:undefined,ideaCount:undefined,...(demo?{demo:{kitchen:true},demoLights:lights}:{weather:null,sampleWeather:false})};
  }
  return result;
}
wall.start();
try{
  for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
    let response,action,params;
    try{
      const size=Buffer.byteLength(line);
      if(size>352*1024)throw new Refusal(413,"Choose a smaller report.");
      ({action,params={}}=JSON.parse(line));
      if(size>32768&&action!=="feedbackReport")throw new Refusal(413,"Choose a shorter request.");
      const result=request(action,params);
      const feedback=action==="home"?feedbackState(wall,WALL):turnFeedback(wall,WALL,action,params,result);
      response={status:200,ok:true,result,feedback};
    }catch(e){
      response=e instanceof Refusal?{status:e.status,ok:false,code:e.code,error:e.message}:
        {status:400,ok:false,error:"Check the request and try again."};
      if(e instanceof Refusal&&e.code==="unrecognized")
        response.feedback=turnFeedback(wall,WALL,action,params,undefined,e);
    }
    process.stdout.write(JSON.stringify(response)+"\n");
  }
}finally{
  wall.stop();
  db.close();
}
