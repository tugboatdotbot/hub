// The household helper works without an assistant account. Commands only
// select existing applet operations. A transcript is never itself an action.
import { appointmentDraft, appointmentDetails } from "./appointments.ts";
import { createHash } from "node:crypto";
import { getKV, setKV, tx, VERSION } from "./db.ts";
import { readFileSync } from "node:fs";
import type { Wall } from "./wall.ts";
import { WALL, type Asker } from "./lock.ts";
import { now } from "./clock.ts";
import { Refusal } from "./refusal.ts";
import { openNotes } from "./notes.ts";
import { runningTimers } from "./timers.ts";
import { lastForecast } from "./weather.ts";
import { forecastAnswer, missingForecast, weatherQuestion, weekdays } from "./hub-weather.ts";
import { durationSeconds, durationWords, relativeTimer, timerLabel, timerRequest } from "./timer-request.ts";
import { listRecords } from "./records.ts";
import { CALENDAR_RULES } from "./calendar.ts";
import { forgetIdeas, reviewIdea, suggestWidget, visibleWidgets, widgetIdeas, widgetOptions, widgetTap } from "./hub-widgets.ts";
import { startWidget, changeWidget, installWidget } from "./widget-builder.ts";
import { addDays, dayOf, dayNumber, dayText, weekdayOf } from "../shared/days.js";

function fail(message:string): never { throw new Refusal(400,message); }
function host(wall:Wall, from:Asker) {
  if (from!==WALL) throw new Refusal(403,"Open this on the home computer.");
  wall.lock.need(from,wall.settings.people,now());
}

// Restrict the grammar to a single intent. Don't guess at compound requests.
export function understand(raw:unknown, today:string, t?:number) {
  if (typeof raw!=="string" || !raw.trim() || raw.length>500 || /[\r\n]/.test(raw)) fail("Enter a short request.");
  let text=raw.trim().replace(/[.?!]+$/,"").replace(/[’]/g,"'").replace(/\s+/g," ")
    .replace(/^(?:(?:can|could|would) you )?(?:please[ ,]+)?/i,"").replace(/,? please$/i,"");
  // An explicit note or task owns the whole message, including words like
  // "calendar", "tomorrow at noon" or "add tea to the shopping list".
  const note=/^(?:(?:leave|post|write|add|put|make) (?:a )?(?:household |shared )?note|note)\b(?: (?:on the wall|to the wall|for (?:the |our )?(?:family|household)))?(?: (?:saying|that says|that|to say))?[: ,]+(.*)$/i.exec(text);
  if(note){
    if(!note[1].trim())fail("Say what to put in the note.");
    return {kind:"note",text:note[1].trim()} as const;
  }
  const task=/^(?:(?:add|create|make) (?:a )?(?:shared |household |family )?task(?: to)?|remind us to)[: ,]+(.+)$/i.exec(text)
    ?? /^(?:put|add) (.+) (?:on|to) (?:our |the )?(?:shared |household |family )?(?:task|to-do|to do) list$/i.exec(text);
  if(task)return {kind:"add",text:task[1].trim()} as const;
  const panel=/^(?:show(?: me)?|open) (?:the |our |my )?(?:household |shared |family )?(notes|tasks|task list|to-do list|to do list)$/i.exec(text);
  if(panel){
    if(panel[1].toLowerCase()==="notes")return {kind:"notes"} as const;
    return {kind:"jobs"} as const;
  }
  // A general “what do we have” question is only a calendar shortcut
  // when its entire object is a day. Lists and forecasts own their nouns.
  text=text.replace(/^(?:what(?:'s| is) happening|what do we have|what have we got) (?:on |for )?(today|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/i,"show our calendar for $1")
    .replace(/^(?:what(?:'s| is| does)|how(?:'s| is| does)) (my|our|the) (?:day|calendar|schedule|agenda) (?:look(?: like)?|looking)(?= |$)/i,"show $1 calendar")
    .replace(/^what (?:do (?:i|we) have|have (?:i|we) got) on (?=(?:(?:my|our|the) )?(?:calendar|schedule|agenda|shopping list|grocery list|groceries list)\b)/i,"show ")
    .replace(/^(?:put|add) (.+) on (?:the |our )?(shopping|grocery|groceries) list$/i,"add $1 to the $2 list")
    .replace(/^(?:put|add) (.+) (?:on|to) my (shopping|grocery|groceries) list$/i,"add $1 to the $2 list");
  const schedule=/^(?:(?:show(?: me)?|open|what(?:'s| is)(?: on)?|read(?: me)?) )?(?:(my|our|the|family|household) )?(?:calendar|schedule|agenda|events)(?: (?:on |for )?(today|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday))?$/i.exec(text);
  if (schedule) {
    const day=schedule[2]?.toLowerCase()||"today";
    const offset=day==="today"?0:day==="tomorrow"?1:(7+weekdays.findIndex(d=>d===day)-weekdayOf(today))%7;
    return {kind:"agenda",offset,mine:schedule[1]?.toLowerCase()==="my"} as const;
  }
  if (/^read (?:my |our |the )?(?:shopping|grocery) list to me$/i.test(text))return {kind:"shopping"} as const;
  if (/^(?:(?:show|open|read)(?: me)? |what(?:'s| is) (?:on|in) )?(?:(?:my|our|the) )?(?:shopping|grocery|groceries) list$/i.test(text))return {kind:"shopping"} as const;
  const weather=weatherQuestion(text);
  if(weather)return weather;
  if(/^(?:what time is it(?: (?:right )?now)?|(?:what(?:'s| is)|tell me|give me) (?:the )?(?:current )?time(?: (?:right )?now)?|time)$/i.test(text))return {kind:"time"} as const;
  if(/^(?:what (?:day|date)(?: of the week)? is it(?: today)?|what day is today|(?:what(?:'s| is)|tell me) (?:today's date|the date(?: today)?)|today's date)$/i.test(text))return {kind:"date"} as const;
  if(/^(?:what (?:day|date)(?: of the week)? is (?:it )?tomorrow|what(?:'s| is) tomorrow's date|what day will it be tomorrow)$/i.test(text))return {kind:"date",tomorrow:true} as const;
  if(/^(?:what can (?:i (?:say|ask)|you do)|help(?: me)?|give me (?:an example|some examples))$/i.test(text))return {kind:"help"} as const;
  // These phrases are explicit instructions. A statement about running
  // out, or a duration on its own, never authorizes a change.
  const restock=/^(?:we're|we are|i'm|i am|we ran|i ran|we've run|i've run) out of (.+?)[.,!]? (?:(?:so|and) )?(?:(?:can|could|would) you )?(?:please )?(?:put|add) (?:it|that|them) (?:on|to) (?:the |our |my )?(?:(?:shopping|grocery|groceries) )?list$/i.exec(text);
  if(restock){
    const item=restock[1].trim();
    if(!simpleItem(item)||/\b(?:it|that|those|them|this|something|anything|more|no|never|none|unless|except|without|but|maybe|plus|minus|also|should|please|put|buy|start|stop|forget|do|did|can|could|would|need|want|calendar|remind|reminder|minutes?|seconds?|hours?|\w+n't)\b/i.test(item))
      throw new Refusal(400,"Say one item, like “Add oat milk to the shopping list.”","unrecognized");
    return {kind:"list",text:item} as const;
  }
  const countdown=relativeTimer(text);
  if(countdown)return countdown;
  // A clock parser might mistake "five" in an incomplete countdown for
  // 5 PM. Ask for a duration instead of offering a calendar event.
  if(/\b(?:let (?:me|us) know|tell (?:me|us)|alert (?:me|us)) (?:when|in)\b/i.test(text)&&
    /\b(?:seconds?|minutes?|hours?|mins?|secs?|hrs?|up|passed)\b/i.test(text))
    throw new Refusal(400,"Try one countdown, like “Set a timer for five minutes.”","unrecognized");
  if(/^(?:make|create|build|design)\b.*\bapp live\b/i.test(text))
    throw new Refusal(400,"Did you mean an applet? Try “Build a widget for my garden.”","unrecognized");
  // Keep the complete idea for review, including details after the noun.
  if(/^(?:(?:make|create|build|design)(?: me| us)?|give me|i(?: want| would like|'d like))(?: [\p{L}\p{N}'-]+){0,10} (?:app ?let|widget|app|check ?list|counter|habit tracker)\b/iu.test(text))
    return {kind:"applet",text} as const;
  const m=/^add (.+) to (?:the |our )?(shopping|grocery|groceries) list$/i.exec(text);
  if(m) return {kind:"list",text:m[1]} as const;
  if(/\bcount down\b/i.test(text)||/^give .+ \b(?:seconds?|minutes?|hours?)$/i.test(text))
    throw new Refusal(400,"For a timer, try “Count down five minutes.”","unrecognized");
  if(durationSeconds(text))fail("For a countdown, say “Set a timer” and the duration.");
  const appointment=appointmentDraft(text,today,t);
  if(appointment)return appointment;
  if(/^(?:show(?: me)?|check|read|open) (?:(?:the|my|our|running|active) )?timers?$/i.test(text)||
     /^how (?:much time|long)(?: is| do (?:i|we) have)? (?:left|remaining)(?: on (?:the |my |our )?timer)?$/i.test(text)||
     /^(?:how much longer(?: on (?:the |my |our )?timer)?|(?:are there|do (?:we|i) have) any (?:active |running )?timers(?: running)?|time left)$/i.test(text))
    return {kind:"timers"} as const;
  if(/\btimers?\b/i.test(text)){
    const timer=timerRequest(text);
    if(timer)return timer;
    fail("Give one time between a second and a day. Try “Set a timer for two minutes and thirty seconds.”");
  }
  const message=/\b(?:weather|forecast|temperature|rain|snow)\b/i.test(text)
    ?"I can check one day at your home location. Try “Weather tomorrow” or “Will it rain tonight?”"
    :/\b(?:calendar|schedule|agenda)\b/i.test(text)
    ?"Try “Show my calendar for Wednesday” or “Schedule lunch tomorrow at noon.”"
    :/\b(?:shopping|groceries|grocery|list)\b/i.test(text)
    ?"Try “Show the shopping list” or “Add milk to the shopping list.”"
    :"Try asking one thing at a time. Say “What can I say?” for examples.";
  throw new Refusal(400,message,"unrecognized");
}

// Use the Lists applet's records. The kitchen shortcut only grants permission
// to append. Reading and checking items on a shared screen requires a separate grant.
function groceries(wall:Wall,pinAt?:number){
  const app=wall.reg.applets.get("lists");
  if(!app||wall.library.hidden("lists"))return;
  const records=(kind:string)=>listRecords(wall.db,app.records,"lists",kind).records;
  const lists=records("list");
  // Earlier previews made a hub-* list before Lists had created its fixed
  // shopping record. Keep those items visible without copying unrelated lists.
  const previous=lists.filter(x=>x.id.startsWith("hub-")&&x.data.name==="Shopping");
  const list=lists.find(x=>x.id==="shopping")||previous[0]||
    lists.find(x=>/^(?:shopping|shopping list|groceries|grocery list)$/i.test(String(x.data.name).trim()));
  // A separate list on the painting is an explicit choice for this home.
  // Shopping access alone must never reveal even the name of another list.
  const pin=pinAt===undefined?undefined:lists.find(x=>Number(x.data.pinnedUntil)>pinAt);
  const all=list||pin?records("item"):[];
  const pinned=pin?{name:String(pin.data.name),left:all.filter(x=>x.data.list===pin.id&&!x.data.done).length}:undefined;
  const items=list?all.filter(x=>x.data.list===list.id||previous.some(old=>old.id===x.data.list))
    .map(x=>({id:x.id,rev:x.rev,text:String(x.data.text),done:x.data.done===true,changed:x.changed}))
    .sort((x,y)=>y.changed-x.changed):[];
  return {name:list?String(list.data.name):"Shopping",list:list?.id,items,pinned};
}
function shoppingAccess(wall:Wall,from:Asker){
  const view=wall.household.view(from,wall.settings.people);
  if(from.phone&&!view.member&&!view.canShop)throw new Refusal(403,"Ask the host to share the shopping list under Access.");
  const state=groceries(wall);
  if(!state)fail("Turn on Lists first.");
  return state;
}
function listCall(wall:Wall,from:Asker,method:string,params:Record<string,unknown>){
  if(from.phone)return wall.callFromPhone(from,"applet:lists",method,params);
  return wall.call("applet:lists",method,params);
}
function checkItem(wall:Wall,from:Asker,p:Record<string,unknown>){
  const item=shoppingAccess(wall,from).items.find(x=>x.id===p.id);
  if(!item||item.rev!==p.rev||typeof p.done!=="boolean")fail("This item changed. Check the list and try again.");
  listCall(wall,from,"records.change",{kind:"item",id:item.id,ifRev:item.rev,data:{done:p.done,doneAt:p.done?now():null}});
  // Return only the revision just written so Undo cannot undo a later edit.
  return {ok:true,rev:shoppingAccess(wall,from).items.find(x=>x.id===item.id)?.rev};
}

function overview(wall:Wall,from:Asker,offset:unknown,mine:unknown) {
  const t=now(), people=wall.settings.people;
  const access=from===WALL&&!wall.demo?wall.lock.state(from,people,t):null;
  const view=wall.household.view(from,people);
  const days=typeof offset==="number" && Number.isInteger(offset) && offset>=0 && offset<=730?offset:0;
  const today=dayOf(t), day=addDays(today,days);
  const personal=!!view.member && mine===true;
  const feeds=wall.calendars.list().filter(c=>c.on);
  // The home calendar can accept its very first event without a subscription.
  let calendar=wall.library.hidden("calendar")?"Calendar turned off":"";
  const limited=from.phone && !!wall.phone?.identity && !view.member;
  if(limited&&!view.booking)calendar="Calendar not shared with this screen";
  const canBook=(!from.phone||!!view.member||view.booking)&&!wall.library.hidden("calendar");
  if(!calendar&&!feeds.length&&!wall.calendars.hasLocal()){
    // A household with no subscriptions can't infer that someone is free.
    calendar=(canBook?"Hub is ready for your first event. ":"")+"No shared calendar is linked";
  }
  let events:{title:string,time:string,over:boolean,timed:boolean,appointment?:unknown}[]=[];
  if(!calendar) {
    try {
      if(feeds.some(c=>c.error||!c.readAt||t<c.readAt||t-c.readAt>=CALENDAR_RULES.oldAfterMs)) calendar="Calendar may be out of date";
      events=wall.events(day,day).filter(e=>!personal || !e.who.length || e.who.includes(from.person!))
        .map(e=>({title:e.title,appointment:e.local&&canBook&&!limited?{id:e.id,revision:e.revision,title:e.title,day:e.day,time:e.time,minutes:e.minutes}:undefined,time:e.allDay||e.start===null?"All day":new Date(e.start).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"}),
          timed:!e.allDay&&e.start!==null,over:!e.allDay&&e.end!==null&&e.end<=t}));
    } catch { calendar="Calendar unavailable"; }
  }
  const w=wall.today.weather;
  const timers=wall.library.hidden("timer")?[]:runningTimers(wall.db).map(({id,label,dueAt,requestId})=>({
    id:!from.phone||((view.kitchen||view.member) && requestId.startsWith("kitchen:"+from.device+":"))?id:undefined,
    label:!from.phone||view.kitchen||view.member?label:"Timer",dueAt
  }));
  const shopping=(!from.phone||view.member||view.canShop)?groceries(wall,from===WALL?t:undefined):undefined;
  // Poll only the index. Handwritten notes can contain thousands of points.
  const notes=(from===WALL||view.canReadNotes)&&!wall.library.hidden("note")
    ?wall.db.prepare("SELECT id,revision FROM notes WHERE status='open' ORDER BY posted_at DESC").all():null;
  return { ...view, notes, pinnedList:shopping?.pinned, shopping:shopping?{name:shopping.name,items:shopping.items}:null, version:VERSION, screen:from.phone?from.device.slice(-5):null, tasks:from.phone&&!view.member&&!view.display?[]:view.tasks, today, day, dayTitle:dayText(day), offset:days, mine:personal,
    widgets:visibleWidgets(wall,from,t), ideaCount:from===WALL?widgetIdeas(wall).length:undefined,
    // Never pass wall.state(), personal settings or unapproved cards to a linked screen.
    light:wall.ctx?.sun?{az:wall.ctx.sun.sceneAz,el:wall.ctx.sun.sceneEl,night:wall.ctx.sun.night,
      quiet:wall.ctx.quiet,still:wall.settings.quality==="still"}:null,
    applets:from.phone?undefined:[...wall.reg.applets.values()].filter(a=>a.launcher&&!wall.library.hidden(a.id))
      .sort((a,b)=>a.launcher!.order-b.launcher!.order).map(a=>({id:a.id,label:a.launcher!.label})),
    morning:wall.morningOn,
    events, calendar, canBook, zone:wall.calendars.zone, t, timers, sample:!!wall.opts.calendarSample, demo:wall.demo,
    sampleWeather:wall.settings.town.sample || wall.opts.weatherSample,
    setup:access?{town:!wall.settings.town.sample,people:people.length,paired:!!wall.phone,encrypted:!!wall.phone?.identity,
      pin:access.pin,unlocked:access.open,weather:wall.opts.weather}:undefined,
    weather:w?{title:w.title,detail:w.detail,asOf:w.asOf,stale:!!(wall.weatherError||w.stale)}:null };
}

// Bounded receipts contain no audio, command text or event details. A
// disconnected screen can check its own request without resubmitting it.
type ShoppingChange={id:string;revision:number;reopened:boolean};
type Receipt={changes?:ShoppingChange[];device:string;requestId:string;kind:"list"|"timer";at:number;id:string;revision?:number;reopened?:boolean;undone?:boolean};
const receipts=(wall:Wall)=>getKV<Receipt[]>(wall.db,"hub.receipts",[]);
function remember(wall:Wall,r:Receipt){
  const old=receipts(wall).filter(x=>!(x.device===r.device&&x.kind===r.kind&&x.requestId===r.requestId));
  setKV(wall.db,"hub.receipts",[r,...old.slice(0,63)]);
}
function receipt(wall:Wall,from:Asker,p:Record<string,unknown>,undo:boolean){
  const view=wall.household.view(from,wall.settings.people);
  if(from.phone&&!view.member&&!view.canShop&&!view.kitchen)throw new Refusal(403,"Check screen access.");
  const r=receipts(wall).find(x=>x.requestId===p.requestId&&from.device===x.device);
  if(!undo)return {kind:r?.kind,confirmed:!!r&&!r.undone};
  if(!r||r.kind!=="list"||r.undone||now()-r.at>60000||now()<r.at)fail("Check the shopping list first.");
  if(r.changes)return tx(wall.db,()=>{
    const list=shoppingAccess(wall,from);
    if(!r.changes!.length)fail("Nothing to undo.");
    for(const change of r.changes!){
      const item=list.items.find(x=>x.id===change.id);
      if(!item||item.done||item.rev!==change.revision)fail("Someone changed an item. Check the list.");
    }
    const remove:string[]=[];
    for(const change of r.changes!){
      if(change.reopened)checkItem(wall,from,{id:change.id,rev:change.revision,done:true});
      else remove.push(change.id);
    }
    if(remove.length)listCall(wall,from,"records.remove",{kind:"item",ids:remove});
    remember(wall,{...r,undone:true});
    return {message:r.changes!.length===1?"Shopping addition undone.":"Shopping additions undone."};
  });
  const item=shoppingAccess(wall,from).items.find(x=>x.id===r.id);
  if(!item||item.done||item.rev!==r.revision)fail("Someone changed the item. Check the list.");
  if(r.reopened)checkItem(wall,from,{id:item.id,rev:item.rev,done:true});
  else listCall(wall,from,"records.remove",{kind:"item",ids:[item.id]});
  remember(wall,{...r,undone:true});
  return {message:"Shopping addition undone."};
}

function startKitchenTimer(wall:Wall,from:Asker,p:Record<string,unknown>){
  const {member,kitchen}=wall.household.view(from,wall.settings.people);
  if(from.phone&&!member&&!kitchen)throw new Refusal(403,"Ask the host to allow kitchen controls under Access.");
  const {seconds,requestId}=p;
  if(typeof requestId!=="string"||!/^[\w-]{12,58}$/.test(requestId))fail("Try this request again.");
  if(typeof seconds!=="number"||!Number.isInteger(seconds)||seconds<1||seconds>86400)
    fail("Choose a timer between one second and one day.");
  if(p.label!==undefined&&(typeof p.label!=="string"||p.label.length>30||/[\u0000-\u001f\u007f]/.test(p.label)))
    fail("Use up to 30 characters on one line for a timer name.");
  const label=typeof p.label==="string"&&p.label.trim()||timerLabel(seconds);
  const key=from.phone?"kitchen:"+from.device+":"+requestId:requestId;
  const timer=wall.call("applet:timer","timers.start",{requestId:key,label,seconds},from) as import("./timers.ts").Timer;
  if(timer.status!=="running")return {kind:"timer",message:"That timer already ended."};
  if(timer.label!==label||timer.durationMs!==seconds*1000)fail("An earlier timer used that request. Check the painting.");
  remember(wall,{device:from.device,requestId,kind:"timer",id:timer.id,at:now()});
  // Never repeat a shared label in speech or an Android notification.
  const t=now(),message=timer.dueAt<=t?"Time’s up.":"Started a timer for "+durationWords(seconds)+".";
  return {kind:"timer",message,timer:{id:timer.id,dueAt:timer.dueAt},t};
}

// A correction is not a product name. Never silently truncate to either
// side of a change of mind, including when a follow-up supplied the list.
function correctedItem(text:string){
  return /\b(?:actually|i mean|i meant|make that|scratch that|sorry|oops|wait|stop|forget (?:it|that)|never|never ?mind|no|rather|instead|don['’]?t|do not|not|cancel|undo|except|unless|without|maybe|but)\b/i.test(text);
}
function simpleItem(text:string) {
  return !correctedItem(text) && text.length<=48 && /^[\p{L}\p{N}][\p{L}\p{N} '’-]*$/u.test(text)
    && !/\b(and|or|then|if|instead|don't|not|add|remove|set|cancel|task|list|timer)\b/i.test(text);
}
// A short set of shopping homophones, never an automatic substitution.
export const shoppingSounds=new Map([["peers","pears"],["piers","pears"],["pairs","pears"],["pair","pear"],["flower","flour"],
  ["paris","pears"],["t","tea"],["owed milk","oat milk"]]);

// The only facts available without an addressed request. This accepts a
// parsed question, never a client-selected tool name, grant or screen ID.
function readFact(wall:Wall,from:Asker,c:ReturnType<typeof understand>){
  if(c.kind==="date")return {kind:c.kind,message:"tomorrow" in c?"Tomorrow is "+dayText(addDays(dayOf(now()),1))+".":"Today is "+dayText(dayOf(now()))+"."};
  if(c.kind==="time")return {kind:c.kind,message:"It’s "+new Date(now()).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"})+"."};
  if(c.kind==="weather"){
    const town=wall.settings.town;
    const f=lastForecast(wall.db);
    const sample=town.sample||wall.opts.weatherSample;
    const unavailable=missingForecast(c);
    if(f&&(f.lat!==town.lat||f.lon!==town.lon))return {...c,message:unavailable};
    let message=unavailable;
    if(f)message=forecastAnswer(c,f,now(),!!wall.weatherError);
    else if(c.when==="now"&&c.topic==="weather"&&wall.today.weather){
      const w=wall.today.weather;
      message=wall.weatherError||w.stale?"Forecast may be out of date. "+String(w.detail).replace(/^Now /,""):w.title+". "+w.detail;
    }
    return {...c,message:(sample&&message!==unavailable?"Sample forecast. ":"")+message};
  }
  if(c.kind==="timers"){
    const {member,kitchen}=wall.household.view(from,wall.settings.people);
    if(from.phone&&!member&&!kitchen)throw new Refusal(403,"Ask the host to allow kitchen controls under Access.");
    if(wall.library.hidden("timer"))fail("Turn on Timer first.");
    const timers=runningTimers(wall.db);
    if(!timers.length)return {kind:c.kind,message:"No timers are running."};
    const left=Math.ceil((timers[0].dueAt-now())/1000);
    const status=left>0?durationWords(left)+" left.":"Time’s up.";
    return {kind:c.kind,message:timers.length===1?status:timers.length+" timers. "+(left>0?"The next timer has "+status:status)};
  }
}

function command(wall:Wall,from:Asker,p:Record<string,unknown>,mode?:"list"|"note"|"follow"|"conversation") {
  let c:ReturnType<typeof understand>;
  try {
    // The Shopping field and a reviewed note contain data. Never parse
    // either field as an instruction, even if it sounds like one.
    if(mode==="list"||mode==="note"){
      const text=typeof p.text==="string"?p.text.trim():"";
      if(!text||text.length>500||(mode==="list"&&/[\r\n]/.test(text)))fail("Check the text and try again.");
      c={kind:mode,text};
    }else{
      // Common dictation split of “build a widget”. This rewrite can only
      // produce a preview, never a confirmation or a household action.
      const text=p.widgetBuilder===true&&typeof p.text==="string"?
        p.text.replace(/^building (?:a )?widget\b/i,"build a widget"):p.text;
      c=understand(text,dayOf(now()),now());
    }
  }
  catch(e){
    if(mode==="follow"&&e instanceof Refusal)return {kind:"ignored"};
    if(mode==="conversation"&&e instanceof Refusal){
      if(typeof p.text==="string"&&p.text.length<=500&&/^(?:please[ ,]+)?(?:set|start) (?:me )?(?:a )?timer\b/i.test(p.text))
        return {kind:"review",needsEdit:true,message:"Check the timer duration and include the units, then choose Go."};
      return {kind:"ignored"};
    }
    if(p.quick===true&&e instanceof Refusal)return {kind:"review",needsEdit:true,message:e.message};
    throw e;
  }
  return runHubIntent(wall,from,c,p,mode);
}

const groceryKey=(s:string)=>s.toLowerCase().trim().replace(/’/g,"'").replace(/\s+/g," ");
export function distinctGroceries(items:string[]){
  const seen=new Set<string>();
  return items.filter(item=>{
    const name=groceryKey(item);
    if(seen.has(name))return false;
    seen.add(name);
    return true;
  });
}
export function shoppingNames(names:string[]){
  if(names.length<3)return names.join(" and ");
  return names.slice(0,-1).join(", ")+", and "+names.at(-1);
}

// Keep normal applet access checks, record revisions, undo and the receipt
// in one transaction. A kitchen-only screen cannot read existing groceries.
function addGroceries(wall:Wall,from:Asker,items:string[],requestId:unknown){
  const {member,canShop,kitchen}=wall.household.view(from,wall.settings.people);
  const shared=!from.phone||!!member||canShop;
  if(!shared&&!kitchen)throw new Refusal(403,"Ask the host to allow kitchen controls under Access.");
  if(typeof requestId!=="string"||!/^[\w-]{12,58}$/.test(requestId))fail("Try this request again.");
  if(!items.length||items.length>8||items.some(item=>!simpleItem(item)||shoppingSounds.has(item.toLowerCase())))
    fail("Check the shopping items. Nothing was added.");
  return tx(wall.db,()=>{
    const prior=receipts(wall).find(r=>r.device===from.device&&r.requestId===requestId);
    if(prior)return {kind:"list",message:prior.undone?"Already undone.":"That request already went through."};
    const shop=groceries(wall);
    if(!shop)fail("Turn on Lists first.");
    const list=shop.list||"shopping";
    if(!shop.list)listCall(wall,from,"records.add",{kind:"list",id:list,data:{name:shop.name,order:0}});
    const changes:ShoppingChange[]=[],added:string[]=[];
    for(const [i,text] of items.entries()){
      const name=groceryKey(text);
      const same=shop.items.filter(x=>groceryKey(x.text)===name);
      if(same.some(x=>!x.done))continue;
      const checked=shared&&same[0];
      const id=checked?checked.id:createHash("sha256").update(JSON.stringify([from.device,requestId,i])).digest("hex");
      const saved=(checked?
        listCall(wall,from,"records.change",{kind:"item",id,ifRev:checked.rev,data:{done:false,doneAt:null}}):
        listCall(wall,from,"records.add",{kind:"item",id,data:{list,text,done:false}})) as {rev:number;data:Record<string,unknown>};
      if(saved.data.done||groceryKey(String(saved.data.text))!==name||!checked&&saved.data.list!==list)
        fail("Check the shopping list before trying again.");
      changes.push({id,revision:saved.rev,reopened:!!checked});
      added.push(text);
    }
    remember(wall,{device:from.device,requestId,kind:"list",id:requestId,changes,at:now()});
    const short=(words:string[])=>words.length<=3&&words.join("").length<=65;
    // Give append-only screens the same reply for new and existing items.
    let message=short(items)?"Got it, "+shoppingNames(items)+".":"Got it. Shopping list updated.";
    if(shared)message=!added.length?"Already on the list.":
      short(added)?"Added "+shoppingNames(added)+".":"Added "+added.length+" items.";
    return {kind:"list",undo:shared&&!!changes.length,message};
  });
}

export type HubIntent=ReturnType<typeof understand>|{kind:"list";text:string;items:string[]};
export function runHubIntent(wall:Wall,from:Asker,c:HubIntent,p:Record<string,unknown>,mode?:"list"|"note"|"follow"|"conversation"){
  const fact=readFact(wall,from,c);
  if(fact)return fact;
  // Older displays opted into read-only questions. Only the newer, explicit
  // conversation option permits the same two quick actions as a wake phrase.
  // Never fall back to the general command path for unrecognized speech.
  if(mode==="follow")return {kind:"ignored"};
  if(mode==="conversation"&&c.kind==="help"){
    const {member,kitchen}=wall.household.view(from,wall.settings.people);
    const example=!from.phone||member||kitchen?"Set a timer for two minutes":"What time is it?";
    return {kind:"help",message:"Try “"+example+".” Say “Thanks” to go back to the wake word."};
  }
  if(mode==="conversation"&&c.kind!=="timer"&&c.kind!=="list"&&c.kind!=="applet")return {kind:"ignored"};
  const {member,kitchen,canShop,booking,display,canReadNotes}=wall.household.view(from,wall.settings.people);
  if(c.kind==="add"||c.kind==="note"){
    const note=c.kind==="note";
    let blocked="";
    if(note&&from!==WALL)blocked="Post notes on the device running Hub.";
    else if(note&&wall.library.hidden("note"))blocked="Turn on Leave a note first.";
    else if(!note&&from.phone&&!member)blocked="Add shared tasks on the device running Hub.";
    if(blocked){
      if(p.quick===true)return {kind:"review",message:blocked};
      throw new Refusal(403,blocked);
    }
    if(p.quick===true||p.reviewShared===true)return {kind:"review",draft:{kind:c.kind,text:c.text},
      message:note?"Review the household note before posting.":"Review the shared task before adding it."};
  }
  if(c.kind==="appointment"){
    if(from.phone&&!member&&!booking)throw new Refusal(403,"Ask the host to allow calendar additions under Access.");
    if(wall.library.hidden("calendar"))fail("Turn on Calendar first.");
    return c;
  }
  if(c.kind==="timer"){
    // The small offline tablet recognizer has confused fifty with fifteen.
    // Never guess which duration was meant. Typed or reviewed input can run.
    if(p.quick===true&&(p.tabletSpeech===true||"relative" in c)&&!c.named&&(c.seconds===900||c.seconds===3000))
      return {kind:"review",message:"I heard "+durationWords(c.seconds)+". Check the minutes, then choose Go to start the timer."};
    if(!c.named)return startKitchenTimer(wall,from,{requestId:p.requestId,seconds:c.seconds});
    if(from.phone&&!member&&!kitchen)throw new Refusal(403,"Ask the host to allow kitchen controls under Access.");
    if(wall.library.hidden("timer"))fail("Turn on Timer first.");
    const duration=durationWords(c.seconds);
    return {kind:"review",draft:{kind:"timer",text:c.label,seconds:c.seconds,duration},
      message:"Review the name, then start the timer for "+duration+"."};
  }
  if(c.kind==="list"&&"items" in c)return addGroceries(wall,from,c.items,p.requestId);
  const simple=c.kind==="list" && simpleItem(c.text);
  if(c.kind==="list"&&p.quick===true){
    if(correctedItem(c.text))return mode==="conversation"?{kind:"ignored"}:
      {kind:"review",needsEdit:true,message:"Nothing added. Say one item or edit the request."};
    const suggestion=shoppingSounds.get(c.text.toLowerCase());
    if(suggestion)return {kind:"review",suggestion,message:"Did you mean "+suggestion+"? Check the item before adding it."};
  }
  if(c.kind==="help")return {kind:c.kind,message:"Try “Will it rain tonight?” or “What time is it?” Open Ask for more examples."};
  if(c.kind==="applet"&&p.widgetBuilder==="resume")return {kind:"widgetPending"};
  if(c.kind==="applet"&&p.widgetBuilder===true)return startWidget(wall,from,c.text);
  if(c.kind==="applet"&&p.quick===true)return {kind:"review",message:
    from.phone&&kitchen?"Check your idea, then choose Go to preview it.":"Check your idea, then choose Go to open Applets."};
  if(p.quick===true && !simple) return {kind:"review",message:"Check the words, then choose Go."};
  if(c.kind==="notes"){
    if(from!==WALL&&!canReadNotes)throw new Refusal(403,"Notes aren’t shared with this screen.");
    if(wall.library.hidden("note"))fail("Turn on Leave a note first.");
    return {kind:c.kind,message:"Showing household notes."};
  }
  if(c.kind==="jobs"){
    if(from.phone&&!display&&!member)throw new Refusal(403,"Tasks aren’t shared with this screen.");
    return {kind:c.kind,message:"Showing shared tasks."};
  }
  if(c.kind==="agenda"){
    const day=overview(wall,from,c.offset,c.mine);
    const who=c.mine&&!member?"Showing the household calendar. Use an approved phone for your own view. ":"";
    const entries=day.events.slice(0,3).map(e=>e.time+" "+e.title).join(". ");
    const more=day.events.length>3?" Plus "+(day.events.length-3)+" more.":"";
    const status=day.calendar?day.calendar+". ":"";
    return {...c,mine:day.mine,message:who+day.dayTitle+". "+status+(entries||(!status?"No shared events.":""))+more};
  }
  if(c.kind==="shopping"){
    const open=shoppingAccess(wall,from).items.filter(x=>!x.done);
    const first=open.slice(0,5).map(x=>x.text).join(", ");
    return {kind:"shopping",message:open.length?first+(open.length>5?" and "+(open.length-5)+" more.":"."):"Your shopping list is empty."};
  }
  if(c.kind==="applet") {
    if(wall.lock.isChild(from,wall.settings.people))throw new Refusal(403,"Ask a grown-up.");
    if(from.phone&&(kitchen||wall.phone?.identity))return reviewIdea(wall,from,c.text);
    return c;
  }
  if(from.phone && !member && !(kitchen && simple) && !(canShop && c.kind==="list"))
    throw new Refusal(403,"Ask the host to approve this request under Access.");
  const requestId=p.requestId;
  if(typeof requestId!=="string"||!/^[\w-]{12,58}$/.test(requestId)) fail("Try this request again.");
  if(c.kind==="list") {
    const shop=groceries(wall);
    if(!shop)fail("Turn on Lists first.");
    if(c.text.length>120)fail("Shorten the shopping item first.");
    const prior=receipts(wall).find(r=>r.device===from.device&&r.requestId===requestId&&r.kind==="list");
    if(prior)return {kind:c.kind,message:prior.undone?"Already undone.":"That request already went through."};
    const id=shop.list||"shopping";
    if(!shop.list)listCall(wall,from,"records.add",{kind:"list",id,data:{name:shop.name,order:0}});
    const same=shop.items.find(x=>x.text.toLowerCase()===c.text.toLowerCase());
    if(same && same.id!==requestId && (!from.phone||member||canShop)){
      if(!same.done)return {kind:c.kind,message:c.text+" is already on the shopping list."};
      listCall(wall,from,"records.change",{kind:"item",id:same.id,ifRev:same.rev,data:{done:false,doneAt:null}});
    }else listCall(wall,from,"records.add",{kind:"item",id:requestId,data:{list:id,text:c.text,done:false}});
    const added=groceries(wall)?.items.find(x=>x.id===requestId||same?.done&&x.id===same.id);
    if(!added||added.text.toLowerCase()!==c.text.toLowerCase())fail("Check the shopping list before trying again.");
    remember(wall,{device:from.device,requestId,kind:"list",id:added.id,revision:added.rev,reopened:added.id!==requestId,at:now()});
    return {kind:c.kind,undo:!from.phone||!!member||canShop,message:"Added "+c.text+" to the shopping list."};
  }
  if(c.kind==="add") {
    wall.household.change("add",{requestId,text:c.text},from,wall.settings.people);
    return {kind:c.kind,message:"Added to shared tasks."};
  }
  if(c.kind!=="note"||from!==WALL)throw new Refusal(403,"Post notes on the device running Hub.");
  const posted=wall.call("applet:note","notes.post",{requestId,text:c.text}) as import("./notes.ts").Note;
  if(posted.text!==c.text)fail("An earlier note was saved. Check household notes first.");
  return {kind:c.kind,message:"Posted a note on the wall."};
}

// Include only the household section in packaged builds and on paired screens.
export function history() {
  const log=readFileSync(new URL("../../CHANGELOG.md",import.meta.url),"utf8");
  const body=log.match(/<!-- hub-history -->([\s\S]+?)<!-- \/hub-history -->/)?.[1]??"";
  return body.split(/^## /m).slice(1).map(entry=>{
    const [title,...items]=entry.trim().split(/^- /m);
    return {title:title.trim(),items:items.map(line=>line.trim().replace(/\[([^\]]+)\]\([^)]+\)/g,"$1")
      .replace(/[\x60*]/g,"").replace(/\s+/g," "))};
  });
}

export function hubRequest(wall:Wall,from:Asker,action:string,p:Record<string,unknown>) {
  const people=wall.settings.people;
  if(action==="saveAppointment"||action==="prepareAppointment"){
    const view=wall.household.view(from,people);
    if(from.phone&&!view.member&&(!view.booking || (action==="saveAppointment" && (p.revision!==0 || p.remove || p.delete))))
      throw new Refusal(403,"Only new appointments on approved screens.");
    if(wall.library.hidden("calendar"))fail("Turn on Calendar first.");
    if(action==="prepareAppointment")return appointmentDetails(p,wall.calendars.zone,now());
    if(!from.phone)host(wall,from);
    const result=wall.calendars.changeLocal(p);
    return {...result,offset:result.day?dayNumber(result.day)-dayNumber(dayOf(now())):undefined};
  }
  if(action==="receipt"||action==="undoShopping")return receipt(wall,from,p,action==="undoShopping");
  if(action==="checkItem")return checkItem(wall,from,p);
  if(action==="history")return {version:VERSION,notes:history()};
  if(action==="home")return overview(wall,from,p.offset,p.mine);
  if(action==="widgetTap")return widgetTap(wall,from,p,now());
  if(action==="changeWidget")return changeWidget(wall,from,p);
  if(action==="installWidget")return installWidget(wall,from,p,now());
  if(action==="suggestWidget"){
    const idea=understand(p.text,dayOf(now()),now());
    if(idea.kind!=="applet")fail("Start with “Build a widget” and describe your idea.");
    return suggestWidget(wall,from,idea.text,p.requestId);
  }
  if(action==="widgetIdeas"||action==="dismissIdea"){
    host(wall,from);
    return widgetIdeas(wall,action==="dismissIdea"?p.id:undefined);
  }
  if(action==="readNotes"){
    if(wall.library.hidden("note") || (from!==WALL && !wall.household.view(from,people).canReadNotes))
      throw new Refusal(403,"Notes aren’t shared with this screen.");
    return openNotes(wall.db).map(({id,revision,text,strokes,by})=>({id,revision,text,strokes,by}));
  }
  if(action==="doneNote"||action==="reopenNote"){
    if(from!==WALL)throw new Refusal(403,"Manage notes on the home computer.");
    const {id,revision}=wall.call("applet:note",action==="doneNote"?"notes.done":"notes.reopen",
      {id:p.id,revision:p.revision}) as import("./notes.ts").Note;
    return {id,revision};
  }
  if(action==="startTimer")return startKitchenTimer(wall,from,p);
  if(action==="addItem")return command(wall,from,p,"list");
  if(action==="postNote")return command(wall,from,p,"note");
  if(action==="widgetExample"){
    const text=p.example==="checklist"?"Make a packing checklist with keys and wallet":
      p.example==="counter"?"Build a widget that counts cups of coffee":"";
    if(!text)throw new Refusal(400,"Choose a widget example.");
    return startWidget(wall,from,text);
  }
  if(action==="voiceShortcut")return command(wall,from,{...p,quick:true});
  if(action==="followUp")return command(wall,from,{text:p.text,quick:true},"follow");
  if(action==="conversation")return command(wall,from,{text:p.text,requestId:p.requestId,widgetBuilder:p.widgetBuilder,tabletSpeech:p.tabletSpeech,quick:true},"conversation");
  if(action==="command")return command(wall,from,p);
  if(action==="pairingState"){
    if(from!==WALL || !wall.phone || wall.lock.may(from,people,now())!=="yes")throw new Refusal(403,"Check access first.");
    return {urls:wall.phone.urls(),generation:wall.phone.generation};
  }
  if(action==="pairing"){
    host(wall,from);
    if(wall.demo||!wall.phone)throw new Refusal(403,"Enable home Wi-Fi in the launcher first.");
    return {...wall.phone.invite(),urls:wall.phone.urls(),code:wall.phone.code,generation:wall.phone.generation};
  }
  if(action==="dismissTimer"||action==="cancelTimer"){
    if(from!==WALL){
      const {member,kitchen}=wall.household.view(from,people);
      const own=from.phone&&(kitchen||member)&&runningTimers(wall.db)
        .some(timer=>timer.id===p.id && timer.requestId.startsWith("kitchen:"+from.device+":"));
      if(!own)throw new Refusal(403,"Use the screen that started this timer.");
    }
    return wall.call("applet:timer",action==="dismissTimer"?"timers.ack":"timers.cancel",{id:p.id});
  }
  if(action==="unlinkScreen"){
    host(wall,from);
    wall.call("shell","phone.remove",{device:p.device});
    forgetIdeas(wall,p.device);
    action="manage";
  }
  if(["morning","allowBooking","stopBooking","manage","connect","disconnect","grant","revoke","showTasks","hideTasks","allowKitchen","stopKitchen","showShopping","hideShopping","showNotes","hideNotes","showWidget","hideWidget"].includes(action)) {
    host(wall,from);
    if(action==="morning"){
      if(typeof p.enabled!=="boolean")fail("Choose on or off.");
      setKV(wall.db,"hub.morning",p.enabled);
      wall.morningOn=p.enabled;
      wall.refresh();
      action="manage";
    }
    const devices=wall.phone?.devices()??[];
    const current=wall.phone?.currentIds()??new Set();
    const active=devices.filter(d=>current.has(d.id));
    const inactive=devices.filter(d=>!current.has(d.id)).map(({id,pairedAt})=>({id,pairedAt}));
    const info=wall.household.manage(action,p,people,active,widgetOptions(wall));
    if(action==="stopKitchen")forgetIdeas(wall,p.device);
    return {...info,inactive,morning:wall.morningOn};
  }
  if(["edit","cancel","finishHere","reopenHere"].includes(action))host(wall,from);
  else if(!["add","claim","release","done","undo"].includes(action))fail("Unknown action.");
  return wall.household.change(action,p,from,people);
}
