// Consent belongs to this PC and home. Only the on/off choice and
// approved screen IDs persist. Keys, approvals and conversations expire.
import {randomUUID} from "node:crypto";
import {readFileSync,renameSync,unlinkSync,writeFileSync} from "node:fs";
import type {Wall} from "./wall.ts";
import {WALL,type Asker} from "./lock.ts";
import {Refusal} from "./refusal.ts";
import {getKV,setKV} from "./db.ts";
import {now} from "./clock.ts";
import {hubRequest,runHubIntent} from "./hub.ts";
import {chatGptStatus,chatGptStructured} from "./codex-draft.ts";
import {eligibleWords,intentInstructions,intentSchema,validateIntent,type Context} from "./ask-intent.ts";
import {answer,plan,type Plan,type Mode} from "./ask-tools.ts";

type Provider={ready:()=>Promise<string>;propose:(text:string,context:Context,signal:AbortSignal)=>Promise<unknown>};
export const askProvider:Provider={
  ready:chatGptStatus,
  propose:(text,context,signal)=>chatGptStructured(intentInstructions,intentSchema,JSON.stringify({...context,text}),"intent",undefined,signal)
};
type History={key:string;turns:Context["turns"];expires:number};
type Ticket={key:string;requestId:string;plan:Plan;expires:number;history:History};
type State={
  provider:Provider;session:string;screens:Map<string,string>;revision:number;
  active:Set<string>;timeout:number;file?:string;
  history:Map<string,History>;tickets:Map<string,Ticket>;
};
const homes=new WeakMap<Wall,State>();
const binding="ask.installation";
const denied=()=>new Refusal(403,"Ask with ChatGPT is off for this screen.");
const review=(message:string)=>({kind:"review",needsEdit:true,message});
const unavailable=()=>review("ChatGPT didn’t answer. Nothing ran. Check the connection and Codex sign-in, or turn off ChatGPT for Ask to use local commands.");

// Keep permissions out of portable backups. An unrelated database at the
// same path cannot inherit a previous household's opt-in.
function save(wall:Wall,s:State,enabled:boolean,screens:Map<string,string>){
  if(!s.file)return;
  const temp=s.file+"."+randomUUID();
  try{
    let home=getKV(wall.db,binding,"");
    if(!home){home=randomUUID();setKV(wall.db,binding,home);}
    writeFileSync(temp,JSON.stringify({home,enabled,screens:enabled?[...screens.keys()]:[]}),{flag:"wx",mode:0o600});
    renameSync(temp,s.file);
  }catch{
    try{unlinkSync(temp);}catch{}
    throw new Refusal(503,"Couldn’t save the Ask setting. Check storage on the home computer.");
  }
}
export function offerInterpretation(wall:Wall,provider=askProvider,timeout=20000,file?:string){
  if(wall.demo||wall.opts.test)return;
  const s:State={provider,timeout,file,session:"",screens:new Map(),revision:0,active:new Set(),history:new Map(),tickets:new Map()};
  homes.set(wall,s);
  if(!file)return;
  try{
    const row=JSON.parse(readFileSync(file,"utf8"));
    if(!row.home||row.home!==getKV(wall.db,binding,"")||row.enabled!==true||!Array.isArray(row.screens)||
      !row.screens.every((d:unknown)=>typeof d==="string"))return;
    s.session=randomUUID();
    for(const id of row.screens)s.screens.set(id,randomUUID());
  }catch{/* Missing or corrupt settings always start off. */}
}

function owner(wall:Wall,from:Asker){
  if(from!==WALL)throw new Refusal(403,"Use the home computer to manage Ask.");
  wall.lock.need(from,wall.settings.people,now());
}
function clear(s:State,key:string){
  for(const group of [s.history,s.tickets])for(const [id,entry] of group)if(entry.key===key)group.delete(id);
}
function revoke(wall:Wall,s:State,id:string){
  const key=s.screens.get(id);
  if(!key)return;
  clear(s,key);
  s.screens.delete(id);
  save(wall,s,!!s.session,s.screens);
}
function access(wall:Wall,from:Asker,s:State){
  if(from===WALL)return s.session;
  if(!from.phone||from.person!=null||!wall.phone?.currentIds().has(from.device)||
     !wall.household.view(from,wall.settings.people).kitchen){
    revoke(wall,s,from.device);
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
  if((action==="stopKitchen"||action==="unlinkScreen")&&typeof device==="string")revoke(wall,s,device);
  if(!s.session||!info||typeof info!=="object"||!("screens" in info)||!Array.isArray(info.screens))return;
  for(const screen of info.screens){
    if(!screen.kitchen)revoke(wall,s,screen.id);
    else screen.askAI=s.screens.has(screen.id);
  }
}
function hold<T extends {expires:number}>(group:Map<string,T>,entry:T){
  const id=randomUUID();
  if(group.size>=64)group.delete(group.keys().next().value!);
  group.set(id,entry);
  setTimeout(()=>group.delete(id),Math.max(1,entry.expires-Date.now())).unref();
  return id;
}
function continuation(s:State,h:History){
  return hold(s.history,{...h,expires:Date.now()+120000});
}

// Only the PC owner controls setup. A client cannot provide instructions,
// history, a model, or a proposed action to execute.
export async function askAction(wall:Wall,who:()=>Asker,action:string,p:Record<string,unknown>,closed=()=>false,signal?:AbortSignal){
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
    }
    save(wall,s,enable,s.screens);
    if(enable)s.session||=randomUUID();
    else{s.session="";s.screens.clear();s.history.clear();s.tickets.clear();}
    return askState(wall,from);
  }
  if(action==="allowAskAI"||action==="stopAskAI"){
    owner(wall,from);
    const info=hubRequest(wall,from,"manage",{}) as {screens:Array<{id:string,kitchen:boolean}>};
    const id=info.screens.find(d=>d.id===p.device&&d.kitchen)?.id;
    if(!s.session||!id)throw denied();
    if(action==="allowAskAI"){
      const next=new Map(s.screens);
      if(!next.has(id))next.set(id,randomUUID());
      save(wall,s,true,next);
      s.screens=next;
    }else revoke(wall,s,id);
    updateScreens(wall,action,id,info);
    return info;
  }
  const key=access(wall,from,s);
  if(!key||p.key!==key||closed())throw denied();
  const id=p.requestId;
  if(typeof id!=="string"||!/^[\w-]{12,58}$/.test(id))throw new Refusal(400,"Try this request again.");
  if(action==="commitAsk"){
    const ticket=typeof p.ticket==="string"&&s.tickets.get(p.ticket);
    if(!ticket||ticket.key!==key||ticket.requestId!==id||ticket.expires<=Date.now())
      throw new Refusal(409,"That proposal expired. Ask again.");
    s.tickets.delete(p.ticket as string);
    const result=runHubIntent(wall,from,ticket.plan.action,{requestId:id,reviewShared:true});
    return {...result,continuation:continuation(s,ticket.history)};
  }
  if(action!=="interpretAsk")throw denied();
  const text=p.text,mode=(p.mode??"typed") as Mode;
  if(!eligibleWords(text)||!["typed","speech","conversation","follow"].includes(mode))
    throw new Refusal(400,"Use one request of up to 500 characters.");
  const prior=typeof p.continuation==="string"?s.history.get(p.continuation):undefined;
  const turns=prior&&prior.key===key&&prior.expires>Date.now()?prior.turns:[];
  const context={turns,preview:p.preview===true};
  if(s.active.has(key))return review("ChatGPT is finishing another request on this screen. Try again shortly.");
  s.active.add(key);
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  signal?.addEventListener("abort",cancel,{once:true});
  const timer=setTimeout(cancel,s.timeout);
  let raw:unknown;
  try{
    if(signal?.aborted)return unavailable();
    const aborted=new Promise<never>((_,reject)=>controller.signal.addEventListener("abort",()=>reject(),{once:true}));
    raw=await Promise.race([aborted,s.provider.propose(text,context,controller.signal)]);
  }catch{return unavailable();}
  finally{
    clearTimeout(timer);
    signal?.removeEventListener("abort",cancel);
    s.active.delete(key);
  }
  if(closed()||controller.signal.aborted)return unavailable();
  const current=who();
  if(homes.get(wall)!==s||current.device!==from.device||access(wall,current,s)!==key)throw denied();
  const intent=validateIntent(text,raw,context);
  if(!intent)return review("I couldn’t verify that request. Nothing ran. Edit the words or ask again.");
  if(mode==="follow"&&!["time","date","weather","rain","rainTime","temperature","timers","help"].includes(intent.kind))
    return {kind:"ignored"};
  const history={key,turns:[...turns.slice(-4),{text,...intent}],expires:Date.now()+60000};
  try{
    const next=plan(intent,text,mode,turns.at(-1));
    if(next){
      const view=wall.household.view(current,wall.settings.people);
      if(current.phone&&next.action.kind==="agenda"&&!view.booking)return review("This screen can’t read the calendar.");
      if(current.phone&&next.action.kind==="shopping"&&!view.canShop)return review("This screen can’t read the shopping list.");
      const ticket=hold(s.tickets,{key,requestId:id,plan:next,expires:history.expires,history});
      return {kind:"review",needsEdit:true,proposal:next.label,auto:next.auto,ticket,
        message:"Did you mean “"+next.label+"”? Confirm on screen or edit your words."};
    }
    const result=answer(wall,current,intent,text,context.preview,p.hasWidget===true);
    return {...result,continuation:continuation(s,history)};
  }catch(e){return e instanceof Refusal?review(e.message):review("I couldn’t prepare that request. Try again.");}
}
