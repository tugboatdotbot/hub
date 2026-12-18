// This connection is scoped to one running home. It does not borrow
// consent from applet creation or expose account details to linked screens.
import { randomUUID } from "node:crypto";
import type { Wall } from "./wall.ts";
import { WALL, type Asker } from "./lock.ts";
import { Refusal } from "./refusal.ts";
import { now } from "./clock.ts";
import { dayOf } from "../shared/days.js";
import { understand, hubRequest } from "./hub.ts";
import { chatGptStatus, chatGptStructured } from "./codex-draft.ts";
import { eligibleWords, localOnlyReason, intentInstructions, intentSchema, validateIntent } from "./ask-intent.ts";

type Provider={ready:()=>Promise<string>;propose:(text:string)=>Promise<unknown>};
const chatGpt:Provider={
  ready:chatGptStatus,
  propose:text=>chatGptStructured(intentInstructions,intentSchema,text,"intent")
};
type State={
  provider:Provider; session:string; screens:Map<string,string>; revision:number;
  active:boolean; last:number; timeout:number;
};
const homes=new WeakMap<Wall,State>();
export function offerInterpretation(wall:Wall,provider=chatGpt,timeout=15000){
  if(wall.demo||wall.opts.test)return;
  homes.set(wall,{provider,timeout,session:"",screens:new Map(),revision:0,active:false,last:0});
}

function owner(wall:Wall,from:Asker){
  if(from!==WALL)throw new Refusal(403,"Use the home computer to manage Ask.");
  wall.lock.need(from,wall.settings.people,now());
}

function access(wall:Wall,from:Asker,s:State){
  if(from===WALL)return s.session;
  if(!from.phone||from.person!=null||!wall.phone?.currentIds().has(from.device)||
     !wall.household.view(from,wall.settings.people).kitchen){
    s.screens.delete(from.device);
    return "";
  }
  return s.session&&s.screens.get(from.device)||"";
}
export function askState(wall:Wall,from:Asker){
  const s=homes.get(wall);
  if(!s)return;
  const key=access(wall,from,s);
  if(from===WALL||key)return {enabled:!!key,key};
}
export function updateScreens(wall:Wall,action:string,device:unknown,info:unknown){
  const s=homes.get(wall);
  if(!s)return;
  if((action==="stopKitchen"||action==="unlinkScreen")&&typeof device==="string")s.screens.delete(device);
  if(!s.session||!info||typeof info!=="object"||!("screens" in info)||!Array.isArray(info.screens))return;
  for(const screen of info.screens){
    if(!screen.kitchen)s.screens.delete(screen.id);
    else screen.askAI=s.screens.has(screen.id);
  }
}
const review=(message:string)=>({kind:"review",needsEdit:true,message});
const retry=()=>review("I couldn’t interpret this request. Try shorter wording or ask one thing at a time.");
const unavailable=()=>review("ChatGPT didn’t answer. Edit your request or try a simple local command.");
const denied=()=>new Refusal(403,"Ask with ChatGPT is off for this screen.");

// Only the authenticated PC owner controls setup and grants. A request cannot specify its provider, tools, or requester.
export async function askAction(wall:Wall,who:()=>Asker,action:string,p:Record<string,unknown>,closed=()=>false){
  const s=homes.get(wall);
  if(!s||wall.demo)throw denied();
  const from=who();
  if(action==="setAskAI"){
    owner(wall,from);
    const enable=p.enabled;
    if(typeof enable!=="boolean")throw new Refusal(400,"Choose on or off.");
    const revision=++s.revision;
    if(enable&&!s.session){
      const status=await s.provider.ready().catch(()=>"unavailable");
      if(closed()||revision!==s.revision)throw new Refusal(409,"Ask settings changed. Check again.");
      owner(wall,who());
      if(status!=="ready")throw new Refusal(503,status==="missing"?
        "Install Codex on this PC and sign in with ChatGPT, then try again.":
        "Check that Codex on this PC is signed in with ChatGPT. Ask is still local.");
      s.session=randomUUID();
    }
    if(!enable){s.session="";s.screens.clear();}
    return askState(wall,from);
  }
  if(action==="allowAskAI"||action==="stopAskAI"){
    owner(wall,from);
    const info=hubRequest(wall,from,"manage",{}) as {screens:Array<{id:string,kitchen:boolean}>};
    const id=info.screens.find(d=>d.id===p.device&&d.kitchen)?.id;
    if(!s.session||!id)throw denied();
    if(action==="allowAskAI")s.screens.set(id,randomUUID());
    else s.screens.delete(id);
    updateScreens(wall,action,id,info);
    return info;
  }
  const key=access(wall,from,s);
  if(action!=="interpretAsk"||!key||p.key!==key)throw denied();
  const text=p.text;
  if(!eligibleWords(text)){
    const reason=localOnlyReason(text);
    return reason?review(reason):retry();
  }
  // Even a stale screen cannot send a known request to a provider.
  try{understand(text,dayOf(now()),now());return retry();}
  catch(e){if(!(e instanceof Refusal)||e.code!=="unrecognized")return retry();}
  if(s.active||Date.now()-s.last<3000)return review("ChatGPT is busy. Try again shortly or edit the request.");
  s.active=true;
  s.last=Date.now();
  let timer:ReturnType<typeof setTimeout>|undefined;
  let raw:unknown;
  try{
    // Keep the slot until the underlying process settles, even if the
    // screen times out. A slow response can never become a late action.
    const pending=Promise.resolve().then(()=>s.provider.propose(text)).finally(()=>{s.active=false;});
    raw=await Promise.race([pending,new Promise<never>((_,reject)=>{timer=setTimeout(reject,s.timeout);})]);
  }catch{return unavailable();}
  finally{clearTimeout(timer);}
  if(closed())return unavailable();
  const current=who();
  if(current.device!==from.device||access(wall,current,s)!==key)throw denied();
  const idea=validateIntent(text,raw);
  if(!idea)return retry();
  try{
    const parsed=understand(idea.command,dayOf(now()),now());
    if(parsed.kind!==idea.kind)return retry();
    if(parsed.kind==="list"&&idea.command!=="Add "+parsed.text+" to the shopping list")return retry();
    // The local read-only follow-up route supplies all facts. No raw
    // model text is displayed, spoken, or sent to the command executor.
    if(["weather","time","date","timers"].includes(idea.kind))
      return hubRequest(wall,current,"followUp",{text:idea.command});
    if(idea.kind==="agenda"&&current.phone&&!wall.household.view(current,wall.settings.people).booking)
      return review("This screen can’t read the calendar.");
    if(idea.kind==="shopping"&&current.phone&&!wall.household.view(current,wall.settings.people).canShop)
      return review("This screen can’t read the shopping list.");
    return {...review("Did you mean “"+idea.command+"”? Confirm on screen or edit your words."),proposal:idea.command};
  }catch(e){return e instanceof Refusal?review(e.message):retry();}
}
