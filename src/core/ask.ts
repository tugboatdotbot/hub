// Consent belongs to this PC and home. Only the on/off choice and
// approved screen IDs persist. Keys, approvals and conversations expire.
import {randomUUID} from "node:crypto";
import {readFileSync,renameSync,unlinkSync,writeFileSync} from "node:fs";
import type {Wall} from "./wall.ts";
import {WALL,type Asker} from "./lock.ts";
import {identified,interpreted} from "./ask-outcome.ts";
import {Refusal} from "./refusal.ts";
import {getKV,setKV} from "./db.ts";
import {now} from "./clock.ts";
import {hubRequest,runHubIntent} from "./hub.ts";
import {chatGptStatus,chatGptStructured} from "./codex-draft.ts";
import {eligibleWords,expandPreviewChoice,intentPrompt,validateIntent,type Context} from "./ask-intent.ts";
import {checkIdea,tabletRecipe} from "./studio.ts";
import {prepareTabletDraft} from "./widget-builder.ts";
import {answer,plan,type Plan,type Mode} from "./ask-tools.ts";

type Provider={
  ready:()=>Promise<string>;
  build?:(text:string,revise:boolean,signal:AbortSignal,onLogin?:(status:string)=>void)=>Promise<unknown>;
  buildChecksLogin?:true;
  propose:(text:string,context:Context,signal:AbortSignal)=>Promise<unknown>};
export const askProvider:Provider={
  ready:chatGptStatus,build:tabletRecipe,buildChecksLogin:true,
  propose:async(text,context,signal)=>{
    const {instructions,schema,input}=intentPrompt(text,context);
    const raw=await chatGptStructured(instructions,schema,input,"intent",undefined,signal);
    return context.preview?expandPreviewChoice(raw):raw;
  }
};
type History={key:string;turns:Context["turns"];expires:number};
type Ticket={key:string;requestId:string;plan:Plan;expires:number;history:History};
type Build={id:string;cancelId?:string;stop:AbortController;wake?:()=>void;result?:()=>unknown};
type Grant={key:string;stop:AbortController;build?:Build;cancelled:Map<string,number>};
const widgetGrant=():Grant=>({key:randomUUID(),stop:new AbortController(),cancelled:new Map()});
type Active="applet"|{id:string;stop:AbortController};
function stopTurn(active?:Active){
  if(active&&active!=="applet")active.stop.abort();
}
type State={
  widgets:Map<string,Grant>;
  provider:Provider;session:string;screens:Map<string,string>;revision:number;
  active:Map<string,Active>;cancelled:Map<string,number>;timeout:number;file?:string;
  history:Map<string,History>;tickets:Map<string,Ticket>;
};
const homes=new WeakMap<Wall,State>();
const binding="ask.installation";
const denied=()=>new Refusal(403,"Ask with ChatGPT is off for this screen.");
const review=(message:string)=>({kind:"review",needsEdit:true,message});
const unavailable=()=>review("ChatGPT didn’t answer. Nothing ran. Check the connection and Codex sign-in, or turn off ChatGPT for Ask to use local commands.");

// Keep permissions out of portable backups. An unrelated database at the
// same path cannot inherit a previous household's opt-in.
function save(wall:Wall,s:State,enabled:boolean,screens:Map<string,string>,widgets=s.widgets){
  if(!s.file)return;
  const temp=s.file+"."+randomUUID();
  try{
    let home=getKV(wall.db,binding,"");
    if(!home){home=randomUUID();setKV(wall.db,binding,home);}
    writeFileSync(temp,JSON.stringify({home,enabled,screens:enabled?[...screens.keys()]:[],
      widgets:enabled?[...widgets.keys()].filter(id=>screens.has(id)):[]}),{flag:"wx",mode:0o600});
    renameSync(temp,s.file);
  }catch{
    try{unlinkSync(temp);}catch{}
    throw new Refusal(503,"Couldn’t save the Ask setting. Check storage on the home computer.");
  }
}
export function offerInterpretation(wall:Wall,provider=askProvider,timeout=20000,file?:string){
  if(wall.demo||wall.opts.test)return;
  const old=homes.get(wall);
  for(const grant of old?.widgets.values()??[])grant.stop.abort();
  old?.active.forEach(stopTurn);
  const s:State={provider,timeout,file,widgets:new Map(),session:"",screens:new Map(),revision:0,active:new Map(),cancelled:new Map(),history:new Map(),tickets:new Map()};
  homes.set(wall,s);
  if(!file)return;
  try{
    const row=JSON.parse(readFileSync(file,"utf8"));
    if(!row.home||row.home!==getKV(wall.db,binding,"")||row.enabled!==true||!Array.isArray(row.screens)||
      !row.screens.every((d:unknown)=>typeof d==="string"))return;
    s.session=randomUUID();
    for(const id of row.screens)s.screens.set(id,randomUUID());
    // Earlier Ask permissions alone never enable applet generation.
    if(Array.isArray(row.widgets)&&provider.build)
      for(const id of row.widgets)if(s.screens.has(id))s.widgets.set(id,widgetGrant());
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
  stopTurn(s.active.get(key));
  clear(s,key);
  s.widgets.get(id)?.stop.abort();
  s.widgets.delete(id);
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
  const grant=key&&from.phone?s.widgets.get(from.device):undefined;
  if(from===WALL||key)return {enabled:!!key,key,...grant?{widgetKey:grant.key,widgetPaused:wall.library.tabletAppletSignal.aborted}:{}};
}
export function updateScreens(wall:Wall,action:string,device:unknown,info:unknown){
  const s=homes.get(wall);
  if(!s)return;
  if((action==="stopKitchen"||action==="unlinkScreen")&&typeof device==="string")revoke(wall,s,device);
  if(!s.session||!info||typeof info!=="object"||!("screens" in info)||!Array.isArray(info.screens))return;
  for(const screen of info.screens){
    if(!screen.kitchen)revoke(wall,s,screen.id);
    else {
      screen.askAI=s.screens.has(screen.id);
      if(screen.askAI&&s.provider.build)screen.widgetAI=s.widgets.has(screen.id);
    }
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

// The screen can supply words and an opaque preview token. The PC owns
// the recipe, revision base, schema, sign-in and all installation checks.
async function tabletAction(wall:Wall,s:State,who:()=>Asker,from:Asker,key:string,p:Record<string,unknown>,
    action:string,closed:()=>boolean,signal?:AbortSignal){
  const grant=s.widgets.get(from.device);
  const deniedAccess=()=>new Refusal(403,"On the home PC, open More → Access and allow ChatGPT for applets on this screen.");
  if(!from.phone||!s.provider.build||!grant||grant.key!==p.widgetKey)throw deniedAccess();
  const permission=AbortSignal.any([grant.stop.signal,wall.library.tabletAppletSignal]);
  if(permission.aborted)throw new Refusal(403,"Applet creation is paused. On the home PC, open Create with AI and choose Use ChatGPT.");
  const verify=()=>{
    const current=who();
    if(closed()||permission.aborted||signal?.aborted||homes.get(wall)!==s||current.device!==from.device||
        access(wall,current,s)!==key||s.widgets.get(from.device)!==grant)throw deniedAccess();
  };
  const cancelId=p.cancelId;
  if(cancelId!==undefined&&(typeof cancelId!=="string"||!/^[a-f0-9]{32}$/.test(cancelId)))
    throw new Refusal(400,"Start a new preview.");
  const stopped=()=>new Refusal(409,"Preview cancelled. Your words are still here.");
  // Android's port can deliver Cancel first. Remember it on this grant for
  // longer than the bridge timeout, even if sign-in has not started yet.
  if(cancelId){
    const now=Date.now();
    for(const [id,until] of grant.cancelled)if(until<=now)grant.cancelled.delete(id);
    if(action==="cancelWidgetDraft"&&p.id===undefined){
      if(grant.cancelled.size>=64)grant.cancelled.delete(grant.cancelled.keys().next().value!);
      grant.cancelled.set(cancelId,now+30000);
      if(grant.build?.cancelId!==cancelId)return {cancelled:true};
    }
    if(action==="draftWidget"&&grant.cancelled.has(cancelId))throw stopped();
  }
  if(action==="widgetResult"||action==="cancelWidgetDraft"){
    const job=grant.build;
    const early=action==="cancelWidgetDraft"&&p.id===undefined&&cancelId&&job?.cancelId===cancelId;
    if(!job||(!early&&job.id!==p.id))throw new Refusal(409,"This request expired. Review your words and try again.");
    if(action==="cancelWidgetDraft"){
      job.stop.abort();
      delete grant.build;
      return {cancelled:true};
    }
    // Older screens poll immediately. A new screen can leave one short read
    // open and collect as soon as the provider finishes, even on Android.
    if(!job.result&&p.wait===true){
      if(job.wake)throw new Refusal(409,"A preview check is already running.");
      await new Promise<void>(resolve=>{
        const wake=()=>{
          clearTimeout(timer);
          signal?.removeEventListener("abort",wake);
          delete job.wake;
          resolve();
        };
        const timer=setTimeout(wake,3000);
        job.wake=wake;
        if(signal?.aborted)wake();
        else signal?.addEventListener("abort",wake,{once:true});
      });
      verify();
      if(grant.build!==job)throw stopped();
    }
    if(!job.result)return {pending:true};
    delete grant.build;
    return job.result();
  }
  const statusOnly=action==="widgetAIStatus";
  if(!statusOnly&&grant.build&&!grant.build.result)throw new Refusal(409,"A preview is already being created.");
  const allowed=statusOnly?["key","widgetKey"]:["key","widgetKey","text","token","cancelId"];
  if(Object.keys(p).some(k=>!allowed.includes(k)))throw new Refusal(400,"Use only the words for this preview.");
  const text=typeof p.text==="string"?p.text.trim():"";
  if(!statusOnly){
    if(!text||text.length>1200||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))
      throw new Refusal(400,"Describe your idea in up to 1,200 characters.");
    try{checkIdea(text.replace(/\s+/g," "));}catch(e){throw new Refusal(400,(e as Error).message);}
  }
  if(s.active.has(key))throw new Refusal(409,"Wait for the current request to finish.");
  const finish=statusOnly?undefined:prepareTabletDraft(wall,from,p.token,permission);
  const job:Build|undefined=finish?{id:randomUUID(),cancelId,stop:new AbortController()}:undefined;
  if(job)grant.build=job;
  s.active.set(key,"applet");
  const build=s.provider.build;
  let started=false;
  try{
    const stop=job&&AbortSignal.any([permission,job.stop.signal,AbortSignal.timeout(88000)]);
    let running:Promise<unknown>|undefined;
    let checking:Promise<string>;
    if(stop&&s.provider.buildChecksLogin){
      // Use the fresh login check inside this build instead of starting a
      // second CLI. Keep the start request open until access is rechecked.
      const login=Promise.withResolvers<string>();
      running=build(text,p.token!==undefined,stop,status=>{
        verify();
        stop.throwIfAborted();
        login.resolve(status);
      });
      // Preparation can fail before the CLI reports any login status.
      void running.then(()=>login.resolve("unavailable"),()=>login.resolve("unavailable"));
      checking=login.promise;
    }else checking=s.provider.ready().catch(()=>"unavailable");
    const ready=job?await Promise.race([checking,new Promise<never>((_,reject)=>{
      job.stop.signal.addEventListener("abort",()=>reject(stopped()),{once:true});
    })]):await checking;
    verify();
    if(job?.stop.signal.aborted)throw stopped();
    if(ready!=="ready")throw new Refusal(503,ready==="missing"?
      "Install Codex on the home PC and sign in with ChatGPT. Then check again.":
      "Check that Codex opens on the home PC and sign in with ChatGPT. Then check again.","sign-in");
    if(!finish||!job||!stop)return {ready:true};
    // Android's bridge allows 22 seconds per request. Run once, then let
    // that screen collect the preview in a short, authenticated request.
    started=true;
    // A completed start response need not keep its network connection open.
    const failed=()=>{throw new Refusal(503,"ChatGPT couldn’t finish. Check the home PC’s connection, Codex sign-in and plan limits, then try again.");};
    const expiry=setTimeout(()=>{if(grant.build===job)delete grant.build;},110000);
    expiry.unref();
    void (async()=>{
      try{
        const aborted=new Promise<never>((_,reject)=>stop.addEventListener("abort",()=>reject(),{once:true}));
        stop.throwIfAborted();
        const raw=await Promise.race([aborted,running??build(text,p.token!==undefined,stop)]);
        job.result=stop.aborted?failed:()=>finish(raw);
      }catch{job.result=failed;}
      finally{s.active.delete(key);job.wake?.();}
    })();
    return {id:job.id};
  }finally{
    if(!started){
      job?.stop.abort();
      if(job&&grant.build===job)delete grant.build;
      s.active.delete(key);
    }
  }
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
    else{
      for(const grant of s.widgets.values())grant.stop.abort();
      s.widgets.clear();
      s.active.forEach(stopTurn);
      s.cancelled.clear();
      s.session="";s.screens.clear();s.history.clear();s.tickets.clear();
    }
    return askState(wall,from);
  }
  if(["allowAskAI","stopAskAI","allowWidgetAI","stopWidgetAI"].includes(action)){
    owner(wall,from);
    const info=hubRequest(wall,from,"manage",{}) as {screens:Array<{id:string,kitchen:boolean}>};
    const id=info.screens.find(d=>d.id===p.device&&d.kitchen)?.id;
    if(!s.session||!id)throw denied();
    if(action==="allowWidgetAI"||action==="stopWidgetAI"){
      if(!s.provider.build||!s.screens.has(id))throw denied();
      const next=new Map(s.widgets);
      if(action==="allowWidgetAI"){
        if(!next.has(id))next.set(id,widgetGrant());
      }else next.delete(id);
      save(wall,s,true,s.screens,next);
      if(!next.has(id))s.widgets.get(id)?.stop.abort();
      s.widgets=next;
    }else if(action==="allowAskAI"){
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
  if(["widgetAIStatus","draftWidget","widgetResult","cancelWidgetDraft"].includes(action))
    return tabletAction(wall,s,who,from,key,p,action,closed,signal);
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
  // The Android port drops aborted responses, but its HTTP request can
  // still be running. Cancel only this grant's exact turn. A second port
  // worker can deliver Cancel before the original request.
  const turnId=key+":"+id;
  if(action==="cancelAsk"){
    const active=s.active.get(key);
    if(active&&active!=="applet"&&active.id===id)stopTurn(active);
    for(const [token,ticket] of s.tickets)
      if(ticket.key===key&&ticket.requestId===id)s.tickets.delete(token);
    for(const [token,until] of s.cancelled)if(until<=Date.now())s.cancelled.delete(token);
    if(s.cancelled.size>=64)s.cancelled.delete(s.cancelled.keys().next().value!);
    s.cancelled.set(turnId,Date.now()+30000);
    return {cancelled:true};
  }
  if(action!=="interpretAsk")throw denied();
  if((s.cancelled.get(turnId)??0)>Date.now())throw new Refusal(409,"Request cancelled.");
  const text=p.text,mode=(p.mode??"typed") as Mode;
  if(!eligibleWords(text)||!["typed","speech","conversation","follow"].includes(mode))
    throw new Refusal(400,"Use one request of up to 500 characters.");
  const prior=typeof p.continuation==="string"?s.history.get(p.continuation):undefined;
  const turns=p.preview!==true&&prior&&prior.key===key&&prior.expires>Date.now()?prior.turns:[];
  const context={turns,preview:p.preview===true};
  if(s.active.has(key))return review("ChatGPT is finishing another request on this screen. Try again shortly.");
  const controller=new AbortController();
  s.active.set(key,{id,stop:controller});
  const cancel=()=>controller.abort();
  signal?.addEventListener("abort",cancel,{once:true});
  let timedOut=false;
  const timer=setTimeout(()=>{timedOut=true;cancel();},s.timeout);
  let raw:unknown;
  try{
    if(signal?.aborted)return unavailable();
    const aborted=new Promise<never>((_,reject)=>controller.signal.addEventListener("abort",()=>reject(),{once:true}));
    raw=await Promise.race([aborted,s.provider.propose(text,context,controller.signal)]);
  }catch{
    if(homes.get(wall)!==s||access(wall,from,s)!==key)throw denied();
    // An explicit Stop and a disconnected or revoked tablet aren't misses.
    if(closed()||signal?.aborted||(controller.signal.aborted&&!timedOut)||s.cancelled.has(turnId))return unavailable();
    const current=who();
    if(current.device!==from.device||access(wall,current,s)!==key)throw denied();
    return identified(unavailable(),"","unavailable");
  }finally{
    clearTimeout(timer);
    signal?.removeEventListener("abort",cancel);
    s.active.delete(key);
  }
  if(closed()||controller.signal.aborted)return unavailable();
  const current=who();
  if(homes.get(wall)!==s||current.device!==from.device||access(wall,current,s)!==key)throw denied();
  const intent=validateIntent(text,raw,context);
  if(!intent)return identified(review("I couldn’t verify that request. Nothing ran. Edit the words or ask again."),"","invalid");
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
      return identified({kind:"review",needsEdit:true,proposal:next.label,auto:next.auto,ticket,
        message:"Did you mean “"+next.label+"”? Confirm on screen or edit your words."},intent.kind);
    }
    const result=answer(wall,current,intent,text,context.preview,p.hasWidget===true);
    if(context.preview||intent.kind==="widget")return interpreted(result,intent.kind);
    return interpreted({...result,continuation:continuation(s,history)},intent.kind);
  }catch(e){return e instanceof Refusal?review(e.message):review("I couldn’t prepare that request. Try again.");}
}
