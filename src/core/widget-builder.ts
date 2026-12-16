// One short-lived, server-owned preview per screen. Editing rotates the
// confirmation token. Screens can supply labels, never a recipe or a feed.
import { randomBytes } from "node:crypto";
import { recipe, type Entry } from "./blueprint.ts";
import { checkEntry } from "./library-runtime.ts";
import { checkIdea, offlinePreview } from "./studio.ts";
import { WALL, type Asker } from "./lock.ts";
import { Refusal } from "./refusal.ts";
import type { Wall } from "./wall.ts";

type Draft = { entry:Entry; token:string; until:number; installed?:{id:string;edit:string} };
const homes=new WeakMap<Wall, Map<string,Draft>>();
function previews(wall:Wall){
  let map=homes.get(wall);
  if(!map)homes.set(wall,map=new Map());
  for(const [device,d] of map)if(d.until<=Date.now())map.delete(device);
  return map;
}
export function forgetWidget(wall:Wall,device:unknown){
  if(typeof device==="string")homes.get(wall)?.delete(device);
}
export function screenSafe({recipe}:Entry){
  return ["check","count","brief"].includes(recipe.tool) &&
    recipe.feeds.every(f=>["weather","daylight","space"].includes(f));
}
// Bind permission to the installed edition, not a reusable recipe id. Editing,
// replacing or disabling a widget must invalidate any previous permission.
export function widgetOptions(wall:Wall){
  return Object.entries(wall.library.data.installs).filter(([,x])=>x.enabled).map(([id,x])=>({
    id,title:x.config.title,edit:x.edit,
    shareable:!!x.edit && screenSafe(x)
  }));
}
function access(wall:Wall,from:Asker){
  if(from===WALL)return [];
  const active=wall.phone?.currentIds();
  const devices=wall.phone?.devices().filter(d=>active?.has(d.id))??[];
  if(!wall.household.view(from,wall.settings.people).kitchen ||
     !devices.some(d=>d.id===from.device&&d.person==null)){
    forgetWidget(wall,from.device);
    throw new Refusal(403,"Only the home screen and shared screens with kitchen controls can create widgets.");
  }
  return devices;
}
function preview(wall:Wall,from:Asker,entry:Entry){
  if(!screenSafe(entry))throw new Refusal(400,"Try a checklist, counter or daily briefing without private feeds.");
  const token=randomBytes(18).toString("hex");
  previews(wall).set(from.device,{entry,token,until:Date.now()+15*60_000});
  const {title,items,time,days}=entry.config;
  return {kind:"widgetDraft",token,title,items,time,days,tool:entry.recipe.tool,feeds:entry.recipe.feeds};
}
export function startWidget(wall:Wall,from:Asker,text:string){
  access(wall,from);
  try{
    const entry=offlinePreview(text);
    // A checklist can stand on its own. Do not grant access to a calendar
    // from a stock packing list, or use a sample town for a tablet home.
    const offline=from===WALL&&!wall.opts.weather;
    if(entry.recipe.tool==="check"&&(!screenSafe(entry)||offline&&entry.recipe.feeds.length)){
      const r=recipe(entry.recipe.topic,"check",[],"applet",entry.recipe.when==="daily"?"daily":"manual");
      return preview(wall,from,checkEntry({recipe:r,config:entry.config}));
    }
    if(offline&&entry.recipe.feeds.length)
      throw new Refusal(400,"Live feeds aren’t available in this offline home. Try a checklist or counter.");
    return preview(wall,from,entry);
  }catch(e){
    if(e instanceof Refusal)throw e;
    const msg=(e as Error).message;
    throw new Refusal(400,msg.startsWith("Offline templates")?
      "Try a checklist or counter. For example, make a travel checklist with keys and wallet.":msg);
  }
}
function current(wall:Wall,from:Asker,token:unknown){
  const draft=previews(wall).get(from.device);
  if(!draft||token!==draft.token)throw new Refusal(409,"This preview expired or changed. Make a new preview first.","expired");
  return draft;
}
export function changeWidget(wall:Wall,from:Asker,p:Record<string,unknown>){
  access(wall,from);
  const draft=current(wall,from,p.token);
  if(draft.installed)throw new Refusal(409,"This widget is already installed.","expired");
  if(p.discard===true){
    forgetWidget(wall,from.device);
    return {kind:"discarded"};
  }
  const entry=structuredClone(draft.entry);
  if(typeof p.title!=="string"||p.title.length>60||
    (entry.recipe.tool==="check" ? !Array.isArray(p.items)||p.items.length>10||
      p.items.some(s=>typeof s!=="string"||s.length>64) : p.items!==undefined))
    throw new Refusal(400,"Use a short title and up to ten short items.");
  entry.config.title=p.title;
  if(Array.isArray(p.items))entry.config.items=p.items;
  try{
    for(const label of [p.title,...(entry.config.items??[])])checkIdea(label);
    return preview(wall,from,checkEntry(entry));
  }catch(e){throw new Refusal(400,(e as Error).message);}
}
export function installWidget(wall:Wall,from:Asker,p:Record<string,unknown>,t:number){
  const devices=access(wall,from);
  const d=current(wall,from,p.token);
  if(p.confirmed!==true||!screenSafe(d.entry))throw new Refusal(400,"Confirm the widget shown in the preview.");
  if(d.installed){
    // A lost response may be retried. Never restore a revoked grant.
    const {id,edit}=d.installed;
    const x=wall.library.data.installs[id];
    if(!x?.enabled||x.edit!==edit||from.phone&&!wall.household.widgetGrants(from).some(g=>g.id===id&&g.edit===edit))
      throw new Refusal(409,"The widget changed. Check Widgets.","expired");
  }else{
    wall.lock.confirmOnce(from,wall.settings.people,p.pin,t);
    try{
      d.installed=wall.library.installPrivateWidget(d.entry,(id,edit)=>{
        if(from.phone)wall.household.manage("showWidget",{device:from.device,id,edit},wall.settings.people,
          devices,[{id,edit,title:d.entry.config.title,shareable:true},...widgetOptions(wall)]);
      });
    }catch(e){
      const msg=(e as Error).message;
      throw new Refusal(409,/^(Already added|Remove an unused)/.test(msg)?msg:"Could not save this widget. Please try again.");
    }
  }
  return {kind:"widgetInstalled",id:d.installed.id,title:d.entry.config.title};
}
