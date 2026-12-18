// Hub owns the typed tools. Both Ask modes enter the same permission,
// preview and receipt checks after a meaning has been selected.
import {now} from "./clock.ts";
import {Refusal} from "./refusal.ts";
import type {Wall} from "./wall.ts";
import type {Asker} from "./lock.ts";
import type {Intent} from "./ask-intent.ts";
import {runHubIntent,shoppingSounds,shoppingNames,distinctGroceries,type HubIntent} from "./hub.ts";
import {appointmentDraft} from "./appointments.ts";
import {durationSeconds,durationWords,timerLabel,timerRequest} from "./timer-request.ts";
import {weekdays} from "./hub-weather.ts";
import {dayOf,weekdayOf} from "../shared/days.js";

export type Mode="typed"|"speech"|"conversation"|"follow";
export type Plan={action:HubIntent;label:string;auto:boolean};

// An AI proposal alone cannot authorize an immediate write. Compare the
// complete item or time span against a direct instruction. Other wording
// can still reach the same tool with an explicit on-screen confirmation.
function instruction(text:string,detail:string){
  const normalize=(s:string)=>s.trim().toLowerCase().replace(/’/g,"'").replace(/\s+/g," ");
  const words=normalize(text).replace(/[.?!]+$/,"").replace(/,? please$/,"")
    .replace(/^(?:and[ ,]+)?(?:(?:can|could|would|will) you )?(?:please[ ,]+)?(?:also )?/,"");
  const slot=normalize(detail);
  if(!words.includes(slot)||words.includes("#"))return "";
  return words.replace(slot,"#");
}

export function plan(intent:Intent,text:string,mode:Mode,previous?:Intent):Plan|undefined{
  const {kind,detail,day}=intent;
  const spoken=mode!=="typed";
  const proof=detail?instruction(text,detail):"";
  if(kind==="timer"){
    const seconds=durationSeconds(detail)!;
    const raw=timerRequest(text.trim().replace(/[.?!]+$/,""));
    if(raw?.named)return;
    const certain=!(spoken&&(seconds===900||seconds===3000));
    return {action:{kind:"timer",seconds,label:timerLabel(seconds),named:false},
      label:"Set a timer for "+durationWords(seconds),
      auto:certain&&((previous?.kind==="timer"&&/^(set|start) (?:another )?(?:one )?for #$/.test(proof))||
        /^(?:(?:set|start) (?:me )?(?:(?:a|another|the) )?(?:timer for #|# timer)|timer for #|count down (?:from )?#(?: for me)?|(?:let (?:me|us) know|tell (?:me|us)|alert (?:me|us)) when # (?:is up|are up|has passed|have passed))$/.test(proof))};
  }
  if(kind==="grocery"){
    if(shoppingSounds.has(detail.toLowerCase()))return;
    const shopping=previous?.kind==="grocery"||previous?.kind==="groceries";
    const direct=/^(?:add|put) # (?:on|to|onto) (?:(?:the|our|my) )?(?:shopping|grocery|groceries) list$/.test(proof)||
      /^(?:we're|we are|i'm|i am) out of #[.,!]? (?:and )?(?:put|add) (?:it|that|them|those) (?:on|to) (?:the |our |my )?(?:(?:shopping|grocery) )?list$/.test(proof)||
      shopping&&/^add #(?:,? (?:too|as well))?$/.test(proof);
    // A partial match must not turn into a button to save only the first
    // item, even if the proposed words occurred somewhere in the sentence.
    const whole=/^(?:pop|put|add|include) # (?:on|to|onto|in) (?:(?:the|our|my) )?(?:(?:shopping|grocery|groceries) )?list$/.test(proof);
    if(!direct&&!whole&&(intent.items||/\b(?:and|plus)\b|[,;&]/.test(proof)||/^(add|put|pop|include) .+ (to|on|onto|in) .*list$/.test(proof)))
      throw new Refusal(400,"I couldn’t verify the whole list. Please check the items. Nothing was added.");
    const items=intent.items||[detail];
    if(items.some(item=>shoppingSounds.has(item.toLowerCase())||/\b(?:and|also|plus|or|remove|cancel|then|ignore)\b/i.test(item))||
      /\b(?:mac(?:aroni)? and cheese|half and half|fish and chips|peanut butter and jelly|bread and butter|salt and pepper|ham and cheese|sweet and sour|cookies and cream)\b/i.test(detail.replace(/ *& */g," and ")))
      throw new Refusal(400,"I’m not sure how to separate these groceries. Check each item before adding them.");
    const unique=distinctGroceries(items),names=shoppingNames(unique);
    return {action:{kind:"list",text:names,items:unique},label:"Add "+names+" to the shopping list",
      auto:direct&&!(spoken&&/\b(?:fifteen|fifty|15|50)\b/i.test(detail))};
  }
  if(kind==="agenda"){
    const offset=!day||day==="today"?0:day==="tomorrow"?1:
      (7+weekdays.indexOf(day)-weekdayOf(dayOf(now())))%7;
    return {action:{kind:"agenda",offset,mine:false},label:"Show the household calendar for "+(day||"today"),auto:!spoken};
  }
  if(kind==="groceries")return {action:{kind:"shopping"},label:"Show the shopping list",auto:!spoken};
  if(kind==="tasks")return {action:{kind:"jobs"},label:"Show shared tasks",auto:!spoken};
  if(kind==="notes")return {action:{kind:"notes"},label:"Show household notes",auto:!spoken};
}

// No writes here. The model can select a read or open a local draft. Even a
// simple write needs a fresh acknowledgement from the still-active screen.
export function answer(wall:Wall,from:Asker,intent:Intent,text:string,preview:boolean,hasWidget:boolean){
  const {kind,detail,day,period}=intent;
  const run=(c:HubIntent)=>runHubIntent(wall,from,c,{reviewShared:true,widgetBuilder:hasWidget?"resume":true});
  switch(kind){
    case "time":case "timers":case "help":return run({kind});
    case "date":return run(day==="tomorrow"?{kind:"date",tomorrow:true}:{kind:"date"});
    case "weather":case "rain":case "rainTime":case "temperature":
      return run({kind:"weather",topic:kind==="rainTime"?"rain":kind,when:day||(period?"today":"now"),
        ...period?{period}:{},...kind==="rainTime"?{timing:true}:{}});
    case "task":case "note":return run({kind:kind==="task"?"add":"note",text:detail});
    case "appointment":{
      const draft=appointmentDraft(text,dayOf(now()),now());
      if(draft)return run(draft);
      return {kind:"review",needsEdit:true,message:"I couldn’t prepare an appointment. Check the name, day and time, or open Calendar to enter it by hand. Nothing was saved."};
    }
    case "widget":return run({kind:"applet",text});
    case "widgetEdit":case "widgetInstall":case "widgetDiscard":
      if(preview)return {kind:"previewInstruction",operation:kind};
      break;
    case "timer":{
      const named=timerRequest(text.trim().replace(/[.?!]+$/,""));
      if(named?.named&&named.seconds===durationSeconds(detail))return run(named);
      break;
    }
    case "grocery":{
      const suggestion=shoppingSounds.get(detail.toLowerCase());
      if(suggestion)return {kind:"review",needsEdit:true,message:"Did you mean "+suggestion+"? Edit the item to confirm."};
      break;
    }
    case "decline":return {kind:"review",needsEdit:true,message:"I can’t handle that here. Nothing was changed."};
  }
  return {kind:"review",needsEdit:true,message:"I’m not sure what you mean. Try one request with the details you want."};
}
