// One short-lived, server-owned preview per screen. Editing rotates the
// confirmation token. Screens can supply labels and a daily schedule, never
// a recipe, a feed or the contents to restore on undo.
import { randomBytes } from "node:crypto";
import { type Entry } from "./blueprint.ts";
import { checkEntry } from "./library-runtime.ts";
import { checkIdea, modelEntry, reviseEntry, starterEntry } from "./studio.ts";
import { WALL, type Asker } from "./lock.ts";
import { Refusal } from "./refusal.ts";
import type { Wall } from "./wall.ts";

type Draft = { entry:Entry; previous?:Entry; permission?:AbortSignal; token:string; until:number; installed?:{id:string;edit:string} };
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
  return [...wall.library.publicWidgets.optionsForScreens(),...Object.entries(wall.library.data.installs).filter(([,x])=>x.enabled).map(([id,x])=>({
    id,title:x.config.title,edit:x.edit,
    shareable:!!x.edit && screenSafe(x)
  }))];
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
function preview(wall:Wall,from:Asker,entry:Entry,permission?:AbortSignal,previous?:Entry){
  if(!screenSafe(entry))throw new Refusal(400,"This screen supports checklists, counters and briefings with weather, daylight or space. For private readings, use the home PC.");
  const token=randomBytes(18).toString("hex");
  previews(wall).set(from.device,{entry,previous,permission,token,until:Date.now()+15*60_000});
  const {title,items,time,days}=entry.config;
  return {kind:"widgetDraft",token,title,items,time,days,tool:entry.recipe.tool,feeds:entry.recipe.feeds,when:entry.recipe.when,
    ...permission?{ai:true}:{},...previous?{canUndo:true}:{}};
}
export function startWidget(wall:Wall,from:Asker,example:unknown){
  access(wall,from);
  if(example!=="checklist"&&example!=="counter")throw new Refusal(400,"Choose New checklist or New counter.");
  const entry=starterEntry(example);
  entry.config.title=example==="checklist"?"Packing checklist":"Cups of coffee";
  return preview(wall,from,entry);
}
function current(wall:Wall,from:Asker,token:unknown){
  const draft=previews(wall).get(from.device);
  if(!draft||token!==draft.token)throw new Refusal(409,"This preview expired or changed. Make a new preview first.","expired");
  if(draft.permission?.aborted)throw new Refusal(403,"Applet access changed. Check permission on the home PC.","expired");
  return draft;
}

// Capture the exact server-owned edition before waiting for the PC. A manual
// change, new preview, discard, expiry or install wins over a late response.
export function prepareTabletDraft(wall:Wall,from:Asker,token:unknown,permission:AbortSignal){
  access(wall,from);
  const before=previews(wall).get(from.device);
  const base=token===undefined?undefined:current(wall,from,token);
  if(base&&(!base.permission||base.installed))throw new Refusal(409,"Open a current AI preview to revise it.");
  return (raw:unknown)=>{
    access(wall,from);
    if(permission.aborted||previews(wall).get(from.device)!==before||base?.installed)
      throw new Refusal(409,"The preview changed while ChatGPT was working. Check it before trying again.");
    try{
      const entry=base?reviseEntry(base.entry,raw):modelEntry(raw);
      return preview(wall,from,entry,permission,base?.entry);
    }catch(e){
      if(e instanceof Refusal)throw e;
      throw new Refusal(400,base?"Couldn’t apply this change. Your preview is unchanged. Try one change or use Edit details.":
        "ChatGPT didn’t return a usable preview. Try a simpler checklist, counter or briefing.");
    }
  };
}
export function changeWidget(wall:Wall,from:Asker,p:Record<string,unknown>){
  access(wall,from);
  const draft=current(wall,from,p.token);
  if(draft.installed)throw new Refusal(409,"This widget is already installed.","expired");
  if(p.discard===true){
    forgetWidget(wall,from.device);
    return {kind:"discarded"};
  }
  if(p.undo===true){
    if(!draft.previous)throw new Refusal(409,"There is no earlier preview to restore.");
    return preview(wall,from,draft.previous,draft.permission);
  }
  const entry=structuredClone(draft.entry);
  if(typeof p.title!=="string"||p.title.length>60||
    (entry.recipe.tool==="check" ? !Array.isArray(p.items)||p.items.length>10||
      p.items.some(s=>typeof s!=="string"||s.length>64) : p.items!==undefined))
    throw new Refusal(400,"Use a short title and up to ten short items.");
  entry.config.title=p.title;
  if(Array.isArray(p.items))entry.config.items=p.items;
  // Only an explicit editor choice can add or remove a clock schedule.
  // Ordinary label edits preserve the current trigger, including conditions.
  const clock=p.time!==undefined||p.days!==undefined;
  if(p.schedule!==undefined){
    const {recipe,config}=entry;
    if(typeof p.schedule!=="boolean"||p.schedule!==clock||
      !["check","count"].includes(recipe.tool)||!["manual","daily"].includes(recipe.when))
      throw new Refusal(400,"Choose a time and days, or turn off the schedule for this checklist or counter.");
    recipe.when=p.schedule?"daily":"manual";
    if(!p.schedule){
      if(recipe.kind==="automation")recipe.kind="applet";
      delete config.time;
      delete config.days;
    }
  }
  if(clock){
    if(entry.recipe.when!=="daily"||typeof p.time!=="string"||!Array.isArray(p.days))
      throw new Refusal(400,"Choose a time and days for an existing reminder.");
    entry.config.time=p.time;
    entry.config.days=p.days;
  }
  try{
    for(const label of [p.title,...(entry.config.items??[])])checkIdea(label);
    const next=checkEntry(entry);
    const previous=JSON.stringify(next)===JSON.stringify(draft.entry)?draft.previous:draft.entry;
    return preview(wall,from,next,draft.permission,previous);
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
      delete d.previous;
    }catch(e){
      const msg=(e as Error).message;
      throw new Refusal(409,/^(Already added|Remove an unused)/.test(msg)?msg:"Could not save this widget. Please try again.");
    }
  }
  return {kind:"widgetInstalled",id:d.installed.id,title:d.entry.config.title};
}
