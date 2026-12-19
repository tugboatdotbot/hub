import { createHash, randomBytes } from "node:crypto";
import { WALL, type Asker } from "./lock.ts";
import { Refusal } from "./refusal.ts";
import { checkIdea } from "./studio.ts";
import type { Wall } from "./wall.ts";
import { forgetWidget, widgetOptions } from "./widget-builder.ts";
export { widgetOptions };

// Only an explicit send creates an inbox entry. Never use a transcript, a
// cloud draft, the catalog queue or a household task as the delivery channel.
type Idea = {id:string; device:string; key:string; text:string; expires:number};
const pending=new WeakMap<Wall,Idea[]>();
const lifetime=60*60*1000;
// Keep only a fingerprint of the last review on each screen. Sending must
// match what was shown, even when Ask used wording outside the shortcuts.
const reviews=new WeakMap<Wall,Map<string,{hash:string;expires:number}>>();
const fingerprint=(text:string)=>createHash("sha256").update(text).digest("hex");
function inbox(wall:Wall){
  const items=pending.get(wall);
  if(!items?.length)return [];
  const active=wall.phone?.currentIds();
  const valid=items.filter(i=>i.expires>Date.now() && active?.has(i.device) &&
    wall.household.view({phone:true,device:i.device,person:null},wall.settings.people).kitchen);
  if(valid.length!==items.length)pending.set(wall,valid);
  return valid;
}
export function widgetIdeas(wall:Wall,dismiss?:unknown){
  const items=inbox(wall).filter(i=>i.id!==dismiss);
  pending.set(wall,items);
  return items.map(({id,text,device,expires})=>({id,text,screen:device.slice(-5),expires}));
}
export function forgetIdeas(wall:Wall,device:unknown){
  forgetWidget(wall,device);
  if(typeof device==="string")reviews.get(wall)?.delete(device);
  pending.set(wall,(pending.get(wall)??[]).filter(i=>i.device!==device));
}

function allowIdea(wall:Wall,from:Asker,text:unknown):asserts text is string{
  if(!from.phone||!wall.household.view(from,wall.settings.people).kitchen)
    throw new Refusal(403,"Ask the host to allow kitchen controls or open Applets on the home PC.");
  if(typeof text!=="string"||!text.trim()||text.length>500||/[\r\n]/.test(text))
    throw new Refusal(400,"Enter a short widget idea.");
  try{checkIdea(text);}
  catch(e){throw new Refusal(400,(e as Error).message);}
}
export function reviewIdea(wall:Wall,from:Asker,text:string){
  allowIdea(wall,from,text);
  let devices=reviews.get(wall);
  if(!devices)reviews.set(wall,devices=new Map());
  devices.set(from.device,{hash:fingerprint(text),expires:Date.now()+lifetime});
  return {kind:"idea",text};
}
export function suggestWidget(wall:Wall,from:Asker,text:unknown,key:unknown){
  allowIdea(wall,from,text);
  if(typeof key!=="string"||!/^[a-zA-Z0-9_-]{12,80}$/.test(key))
    throw new Refusal(400,"Review the idea again.");
  const items=inbox(wall);
  const same=items.find(i=>i.device===from.device && i.key===key);
  if(same&&same.text!==text)throw new Refusal(409,"Review the changed idea again.");
  if(!same){
    const review=reviews.get(wall)?.get(from.device);
    if(!review||review.expires<=Date.now()||review.hash!==fingerprint(text))
      throw new Refusal(409,"Review the widget idea again before sending.");
    if(items.length>=12||items.filter(i=>i.device===from.device).length>=4)
      throw new Refusal(409,"Review the waiting ideas on the home PC first.");
    reviews.get(wall)!.delete(from.device);
    pending.set(wall,[{id:randomBytes(12).toString("hex"),device:from.device,key,text,expires:Date.now()+lifetime},...items]);
  }
  return {message:"Idea sent. Open More, then Applet ideas on the home PC within an hour."};
}

export function visibleWidgets(wall:Wall,from:Asker,t:number){
  const grants=from===WALL?[]:wall.household.widgetGrants(from);
  if(from!==WALL&&!grants.length)return [];
  // A screen may remember a favorite without retaining its contents or grant.
  // Progress keeps this key. A changed installation, home or screen does not.
  const keys=new Map(widgetOptions(wall).filter(x=>x.shareable&&(from===WALL||
    grants.some(g=>g.id===x.id&&g.edit===x.edit))).map(x=>[x.id,
      fingerprint(JSON.stringify(["painting",from.device,x.id,x.edit])).slice(0,32)]));
  // Public subscriptions are local to this home. Never place readings in
  // the older phone stream. Even paired screens need this edition's grant.
  return [...wall.library.live(t).cards,...wall.library.publicWidgets.cards(t)].filter(card=>from===WALL||keys.has(card.id))
    .map(card=>({...card,displayKey:keys.get(card.id)}));
}
export function widgetTap(wall:Wall,from:Asker,p:Record<string,unknown>,t:number){
  const {id,day,revision,index,op}=p;
  if(!visibleWidgets(wall,from,t).some(card=>card.id===id))
    throw new Refusal(403,"This widget is no longer on this screen.");
  try{
    const params={id,day,revision,index,op};
    if(from.phone)wall.callFromPhone(from,"shell","library.tap",params);
    else wall.call("shell","library.tap",params);
    return {ok:true};
  }catch(e){
    if(e instanceof Refusal)throw e;
    throw new Refusal(409,"The widget changed. Check the latest version and try again.");
  }
}
