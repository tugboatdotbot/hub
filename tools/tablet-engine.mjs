// Private child process of the Android app. No listening socket, credentials,
// desktop launcher or hosted catalog. The same Wall owns the tablet database.
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";
import {openDatabase} from "../src/core/db.ts";
import {loadRegistry} from "../src/core/registry.ts";
import {Wall} from "../src/core/wall.ts";
import {WALL} from "../src/core/lock.ts";
import {Refusal} from "../src/core/refusal.ts";
import {hubRequest} from "../src/core/hub.ts";

const actions=new Set(["home","history","voiceShortcut","conversation","followUp","command",
  "changeWidget","installWidget","widgetTap","startTimer","cancelTimer","dismissTimer",
  "addItem","undoShopping","receipt","checkItem","saveAppointment","prepareAppointment",
  "postNote","readNotes","doneNote","reopenNote","add","finishHere","reopenHere"]);
const db=openDatabase(process.argv[2]);
const registry=loadRegistry(fileURLToPath(new URL("../src/extensions",import.meta.url)));
const wall=new Wall(db,registry,{tickMs:30000,test:false,weather:false,space:false});
function request(line){
  if(line.length>32768)throw new Refusal(413,"Choose a shorter request.");
  const {action,params={}}=JSON.parse(line);
  if(!actions.has(action)||!params||typeof params!=="object"||Array.isArray(params))
    throw new Refusal(403,"This control isn’t available in a tablet home.");
  const result=hubRequest(wall,WALL,action,{...params,widgetBuilder:params.widgetBuilder==="resume"?"resume":true});
  if(action==="home"){
    // Use the tablet presentation and native controls, without PC launchers.
    return {...result,screen:"local",kitchen:true,display:true,canReadNotes:true,
      setup:undefined,applets:undefined,ideaCount:undefined,weather:null,sampleWeather:false};
  }
  return result;
}
wall.start();
try{
  for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
    let response;
    try{response={status:200,ok:true,result:request(line)};}
    catch(e){
      response=e instanceof Refusal?{status:e.status,ok:false,code:e.code,error:e.message}:
        {status:400,ok:false,error:"Check the request and try again."};
    }
    process.stdout.write(JSON.stringify(response)+"\n");
  }
}finally{
  wall.stop();
  db.close();
}
