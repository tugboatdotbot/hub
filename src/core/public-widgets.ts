import { randomBytes } from "node:crypto";
import { dayOf } from "../shared/days.js";
import { clean, ensure, fields } from "./blueprint.ts";
import { getKV,setKV,type DB } from "./db.ts";
import { now } from "./clock.ts";
import { Refusal } from "./refusal.ts";
import { checkIdea,type Model } from "./studio.ts";
import { city,cityNames } from "./public-city.ts";
import { tides } from "./public-tides.ts";
import { planPublic } from "./public-search.ts";
import { publicJSON } from "./public-json.ts";
import type { PublicAdapter,PublicSource,PublicReading } from "./public-types.ts";

const key="public.widgets.v1",minute=60000;
const interval=15*minute;
const token=()=>randomBytes(16).toString("hex");
type Saved={id:string;edit:string;enabled:boolean;title:string;source:PublicSource};
type Cache={reading:PublicReading;checkedAt:number;failed?:boolean};
type Preview=Cache & {source:PublicSource;title:string};
export type PublicOptions={transport?:typeof publicJSON;planner?:typeof planPublic;time?:typeof now};
const adapters=new Map([city,tides].map(a=>[a.family,a]));
function adapter(source:PublicSource):PublicAdapter {
  const a=adapters.get(source?.family);
  ensure(a&&a.valid(source),"Invalid public source.");
  return a;
}
function titleFor(s:PublicSource){
  // A column like “Gauge feet” names the datum, not the reading. Keep it
  // in the detail view, and name the widget after its source and station.
  const label=s.params.fromTitle==="yes"?s.title:s.params.label;
  const title=s.family==="city"?label+" · "+(s.params.station||s.publisher):s.title.replace(/ \([^)]+\)$/,"");
  return title.length>60?title.slice(0,59).trim()+"…":title;
}
function safeTitle(value:unknown){
  const title=clean(value,60);
  checkIdea(title);
  ensure(!/[<>]/.test(title),"Use a plain title.");
  return title;
}
function current(c:Cache|undefined,t:number){
  return c&&!c.failed&&c.checkedAt<=t&&t-c.checkedAt<interval*2&&t<(c.reading.expiresAt??Infinity);
}
function stillValid(r:PublicReading,t:number){
  ensure(r.lines.length>0&&r.lines.length<=3&&r.lines.every(l=>clean(l.name,40)&&clean(l.value,110))&&
    (r.observedAt===undefined||Number.isFinite(r.observedAt))&&
    (r.expiresAt===undefined||r.expiresAt>t),"Reading expired.");
}
// Only the origin-bound selection persists. Prompts, raw results, unchecked
// URLs and transient readings are never saved in a recipe or sent to AI.
export class PublicWidgets {
  private db:DB;
  private saved:Saved[]=[];
  private previews=new Map<string,Preview>();
  private cache=new Map<string,Cache>();
  private retries=new Map<string,number>();
  private inFlight=new Map<string,AbortController>();
  private life=new AbortController();
  private timer?:ReturnType<typeof setInterval>;
  private changed:()=>void;
  private options?:PublicOptions;
  constructor(db:DB,changed:()=>void,options?:PublicOptions){
    this.db=db;
    this.changed=changed;
    this.options=options;
    const records=getKV<unknown>(db,key,[]);
    if(Array.isArray(records))for(const item of records.slice(0,12)){
      try{
        if(typeof item?.id!=="string"||!/^public-[a-f0-9]{32}$/.test(item.id)||typeof item.edit!=="string"||
          !/^[a-f0-9]{32}$/.test(item.edit)||typeof item.enabled!=="boolean"||this.has(item.id))continue;
        adapter(item.source);
        this.saved.push({id:item.id,edit:item.edit,title:safeTitle(item.title),enabled:item.enabled,source:item.source});
      }catch{/* Never make a request from an unrecognized saved source. */}
    }
  }
  private time(){return (this.options?.time??now)();}
  get available(){return !!this.options&&!this.life.signal.aborted;}
  has(id:unknown){return this.saved.some(w=>w.id===id);}
  get count(){return this.saved.length;}
  start(){
    if(!this.available||this.timer)return;
    this.timer=setInterval(()=>void this.refresh(),30000);
    this.timer.unref();
    void this.refresh();
  }
  stop(){
    this.life.abort();
    if(this.timer)clearInterval(this.timer);
    this.previews.clear();
    this.cache.clear();
  }
  private async searchSources(prompt:unknown,model:Model,permission:AbortSignal){
    const auth=AbortSignal.any([permission,this.life.signal]);
    const q=await (this.options?.planner??planPublic)(prompt,model,auth);
    auth.throwIfAborted();
    const family=adapters.get(q.family);
    ensure(family,"Use a supported catalog.");
    if(q.family==="city")ensure(cityNames.some(name=>name.toLowerCase()===q.place.toLowerCase()),
      "For city measurements, try "+cityNames.join(", ")+". For a tide, enter a coastal station or town.");
    const signal=AbortSignal.any([auth,AbortSignal.timeout(18000)]);
    const get=(this.options?.transport??publicJSON)(family.hosts,signal);
    try{
      const found=await family.find(q,get,this.time());
      signal.throwIfAborted();
      const checked=await Promise.allSettled(found.slice(0,5).map(async source=>{
        ensure(adapter(source)===family,"Unknown catalog.");
        const reading=await family.read(source,get,this.time());
        const checkedAt=this.time();
        stillValid(reading,checkedAt);
        return {source,reading,checkedAt,title:safeTitle(titleFor(source))};
      }));
      auth.throwIfAborted();
      if(checked.length&&q.family==="tides"&&checked.every(x=>x.status==="rejected"))
        throw new Refusal(503,"NOAA listed a station, but Hub couldn’t verify its tide predictions. Try again later.");
      const previews=checked.flatMap(x=>x.status==="fulfilled"&&current(x.value,this.time())?[x.value]:[]);
      if(!previews.length)throw new Refusal(404,q.family==="tides"?
        "No upcoming tide found. Try the NOAA station name and state, such as Boston, MA.":
        "No verified measurement in the last 24 hours. Try another measurement or city, such as Chicago beach wind speed.");
      return previews;
    }catch(e){
      if(e instanceof Refusal)throw e;
      throw new Refusal(503,"Couldn’t verify a current reading from the public source. Try again later.");
    }
  }
  async search(prompt:unknown,model:Model,permission:AbortSignal){
    const previews=await this.searchSources(prompt,model,permission);
    permission.throwIfAborted();
    this.life.signal.throwIfAborted();
    this.previews.clear();
    return {choices:previews.map(p=>{
      const id=token();
      this.previews.set(id,p);
      return {token:id,title:p.title,source:p.source.title,publisher:p.source.publisher,url:p.source.url,
        checkedAt:p.checkedAt,observedAt:p.reading.observedAt,lines:structuredClone(p.reading.lines),refreshMinutes:interval/minute,
        expiresAt:Math.min(p.checkedAt+10*minute,p.reading.expiresAt??Infinity)};
    })};
  }
  install(p:any){
    fields(p,["token","title"]);
    const preview=this.previews.get(p.token);
    const t=this.time();
    ensure(this.available&&preview&&t-preview.checkedAt<10*minute&&current(preview,t),
      "This preview has expired. Search again to check the latest reading.");
    const title=safeTitle(p.title);
    const source=preview.source;
    ensure(this.saved.length<12,"Remove an unused public widget before adding another.");
    ensure(!this.saved.some(x=>JSON.stringify(source)===JSON.stringify(x.source)),
      "This reading is already installed. Find it under Installed.");
    const w={id:"public-"+token(),edit:token(),title,source,enabled:true};
    const next=[...this.saved,w];
    setKV(this.db,key,next);
    this.saved=next;
    this.cache.set(w.id,{reading:preview.reading,checkedAt:preview.checkedAt});
    this.previews.delete(p.token);
    this.changed();
    return w.id;
  }
  manage(action:string,p:any){
    const x=this.saved.find(w=>w.id===p.id);
    ensure(x&&["remove","enable"].includes(action),"Manage this public widget on the PC. Its source stays in this home.");
    ensure(p.expected===undefined||p.expected===x.edit,"The widget changed. Reload Installed first.");
    if(action==="enable")ensure(typeof p.enabled==="boolean"&&(!p.enabled||this.available),"Use a saved online PC home.");
    const next=action==="remove"?this.saved.filter(w=>w!==x):
      this.saved.map(w=>w!==x?w:{...w,enabled:p.enabled,edit:token()});
    setKV(this.db,key,next);
    this.saved=next;
    this.inFlight.get(x.id)?.abort();
    this.inFlight.delete(x.id);
    this.cache.delete(x.id);
    this.retries.delete(x.id);
    this.changed();
    if(action==="enable"&&p.enabled)void this.refresh();
  }
  // Neither a new screen nor a rerender causes a fetch. Retries are bounded,
  // a passed prediction expires even offline, and removing a widget cancels I/O.
  async refresh(){
    if(!this.available)return;
    const t=this.time();
    await Promise.all(this.saved.map(async w=>{
      const cache=this.cache.get(w.id);
      if(!w.enabled||this.inFlight.has(w.id)||(this.retries.get(w.id)??0)>t||
        (current(cache,t)&&t-cache!.checkedAt<interval))return;
      const control=new AbortController();
      this.inFlight.set(w.id,control);
      const signal=AbortSignal.any([this.life.signal,control.signal]);
      try{
        const a=adapter(w.source);
        const get=(this.options?.transport??publicJSON)(a.hosts,signal);
        const reading=await a.read(w.source,get,t);
        signal.throwIfAborted();
        stillValid(reading,this.time());
        this.cache.set(w.id,{reading,checkedAt:this.time()});
        this.retries.delete(w.id);
      }catch{
        if(signal.aborted)return;
        if(cache)cache.failed=true;
        this.retries.set(w.id,this.time()+interval);
      }finally{
        if(this.inFlight.get(w.id)===control)this.inFlight.delete(w.id);
      }
      if(!signal.aborted)this.changed();
    }));
  }
  private state(w:Saved){
    const hit=this.cache.get(w.id);
    const status=current(hit,this.time())?"fresh":hit?"stale":"unavailable";
    return {publisher:w.source.publisher,title:w.source.title,checkedAt:hit?.checkedAt??null,status,
      observedAt:hit?.reading.observedAt,
      expiresAt:hit?Math.min(hit.checkedAt+2*interval,hit.reading.expiresAt??Infinity):undefined,
      lines:status==="fresh"?structuredClone(hit!.reading.lines):[],refreshMinutes:interval/minute};
  }
  list(local:boolean){
    if(!local)return [];
    return this.saved.map(w=>{
      const state=this.state(w);
      return {id:w.id,edit:w.edit,title:w.title,config:{title:w.title},author:state.publisher,
        version:1,kind:"applet",description:state.title,category:"Public data",builtin:false,installed:true,
        enabled:w.enabled,shareable:false,editable:false,update:false,rollback:false,requires:[],
        permissions:["Read public data from "+state.publisher],recipe:{tool:"brief",when:"manual",feeds:[]},
        publicSource:{...state,url:w.source.url}};
    });
  }
  optionsForScreens(){
    return this.saved.filter(w=>w.enabled).map(w=>({id:w.id,edit:w.edit,title:w.title,shareable:true}));
  }
  cards(t:number){
    return this.saved.filter(w=>w.enabled).map(w=>{
      const {lines,...publicSource}=this.state(w);
      const rows=lines.map((line,i)=>({name:line.name,summary:line.value,id:"public"+i,status:"fresh",asOf:publicSource.checkedAt}));
      const text=rows[0]?.summary??"Reading unavailable";
      return {id:w.id,title:w.title,tool:"brief",kind:"applet",when:"manual",scene:"meadow",
        publicSource,rows,text,detail:publicSource.publisher,reason:publicSource.title,day:dayOf(t),
        tasks:[],count:0,revision:0,active:false,finished:false,changedAt:null};
    });
  }
}
