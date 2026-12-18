// A spoken request produces an editable draft. Saving is a separate action.
// Incoming calendars are read-only. Chrono is the bundled English-only parser.
import type {DatabaseSync} from "node:sqlite";
import type {WallEvent} from "./calendar.ts";
import {dayOf,dayNumber,isDay,isTime,momentAt,dayText} from "../shared/days.js";
import {parse} from "./vendor/chrono-en.js";
import {Refusal} from "./refusal.ts";

const numbers="zero one two three four five six seven eight nine ten eleven twelve".split(" ");
const hour=new RegExp("\\b(at|from|to|around|by) ("+numbers.slice(1).join("|")+")(?: (fifteen|thirty|forty[- ]five))?\\b","ig");
const pad=(n:number)=>String(n).padStart(2,"0");
const starts=/^(?:add|put|schedule|create|make|book(?! club)|set up|plan|i have|i need to (?:schedule|add)|i(?:'d like| want) to (?:schedule|add))\b */i;
// A named private calendar must never silently turn into a household event.
// Only Hub can be written here. Google uses a draft and the others a file.
const targets={
  "google":"google", "apple":"file", "icloud":"file", "outlook":"file", "microsoft":"file", "microsoft 365":"file",
  "hub":"home", "shared":"home", "family":"home", "household":"home",
  "work":"choose", "private":"choose", "personal":"choose", "school":"choose"
} as const;
const names=Object.keys(targets).join("|");
const namedCalendar=new RegExp("\\b("+names+") calendar\\b","ig");
const destination=new RegExp("\\b(?:on|to|in|onto) (?:(?:my|our|the|"+names+") )*calendar\\b","ig");
function calendarTarget(text:string){
  const choices=new Set(Array.from(text.toLowerCase().matchAll(namedCalendar),m=>targets[m[1] as keyof typeof targets]));
  // A named calendar we don't recognize could be private. Keep the words
  // in the editable title and require an explicit destination.
  const unknown=/\b(?:on|to|in|onto) (?:\S+ ){1,4}calendar\b/i.test(text.replace(destination," "));
  return unknown||choices.size>1?"choose":choices.values().next().value||"";
}
export function appointmentDraft(text:string,today:string,t?:number){
  // Ask passes the original transcript. Strip a polite question only when
  // what follows is a scheduling command, never a question about a booking.
  text=text.trim().replace(/’/g,"'").replace(/\s+/g," ");
  if(/\b(?:timers?|not|never|[a-z]+n't)\b/i.test(text))return;
  const request=text.replace(/^(?:please[ ,]+)?(?:(?:can|could|would|will) you[ ,]+)?(?:please[ ,]+)?/i,"");
  if(starts.test(request)&&!/^i\b/i.test(request)){
    text=request.replace(/[.?!]+$/,"").replace(/,? please$/i,"").trim();
  }else if(request!==text)return;
  if(/^(?:leave|note|post|remind|set (?!up)|add (?:a )?task|delete|cancel|move|remove|change|what|show|read|how|when|where|which|who|is|are|do|did|does|can|could|would|will|check|tell|open)\b/i.test(text))return;
  const named=/\b(?:calendar|appointment|meeting|event|schedule|book|set up)\b/i.test(text);
  const explicit=starts.test(text)&&named;
  const target=calendarTarget(text);
  let rest=text.replace(starts,"").replace(/^me /i,"").replace(destination," ")
    .replace(/\b([ap])\.? *m\.?(?=\s|,|$)/gi,"$1m")
    .replace(/\b(half|quarter) past ([a-z]+)\b/ig,(full,m,h)=>numbers.includes(h.toLowerCase())?m+" past "+numbers.indexOf(h.toLowerCase()):full)
    .replace(hour,(_,pre,n,min)=>pre+" "+numbers.indexOf(n.toLowerCase())+(min?":"+({"fifteen":"15","thirty":"30","forty five":"45","forty-five":"45"} as Record<string,string>)[min.toLowerCase()]:""))
    .replace(/\b(half|quarter) past (\d{1,2})\b/ig,(_,m,h)=>h+(m.toLowerCase()==="half"?":30":":15"))
    .replace(/\s+/g," ").trim();
  let minutes=60;
  const duration=/\bfor (an?|one|two|half an|\d{1,3}) (minutes?|hours?)\b/i.exec(rest);
  if(duration){
    minutes=({"half an":.5,a:1,an:1,one:1,two:2} as Record<string,number>)[duration[1].toLowerCase()]??Number(duration[1]);
    if(/^hour/i.test(duration[2]))minutes*=60;
    rest=rest.replace(duration[0]," ").trim();
  }
  const hits=parse(rest,new Date(t??momentAt(today,"08:00")),{forwardDate:true});
  const hit=hits[0], start=hit?.start;
  const dated=start&&(start.isCertain("day")||start.isCertain("weekday"));
  const timed=start?.isCertain("hour");
  if(!explicit&&!(dated&&(timed||named)&&!text.includes("?")))return;
  let day="",time="",ambiguous="",help="";
  if(hits.length>1)help="I heard more than one date or time. Choose one before saving.";
  else if(hit){
    if(dated){
      day=dayOf(start.date());
      if(/\bnext \w+day\b/i.test(hit.text))help="I took that to mean "+dayText(day)+". Check the date before saving.";
    }
    if(timed){
      const h=start.get("hour"),mm=pad(start.get("minute")||0);
      const meridiem=start.isCertain("meridiem")||hit.end?.isCertain("meridiem")||/\b(noon|midnight|morning|afternoon|evening|tonight)\b/i.test(hit.text);
      if(!meridiem&&h>=1&&h<=12)ambiguous=h+":"+mm;
      else time=pad(h)+":"+mm;
      if(hit.end){
        const span=(hit.end.date().getTime()-start.date().getTime())/60000;
        if(span>=1&&span<=1440)minutes=span;
        else help="Choose a start and duration for one appointment.";
      }
    }
    rest=rest.slice(0,hit.index).replace(/\b(?:on|at|from|for|this|by|around) *$/i,"")+" "+rest.slice(hit.index+hit.text.length);
  }
  rest=rest.replace(/\s+/g," ").replace(/^[, :]+|[, :]+$/g,"").trim()
    .replace(/^(?:an? |the )?(?:calendar )?(?:event|appointment|meeting)[ ,]+(?:titled|called|named|for) /i,"")
    .replace(/^(?:(?:an?|the|for|on) )+/i,"").replace(/(?:,| |^)(?:at|on|for|to|in)$/i,"").trim();
  if(/^(?:calendar )?(?:event|appointment|meeting)$/i.test(rest))rest="";
  if(/\b(every|weekly|recurring|repeat|monthly|daily)\b/i.test(text))help="Only one event will be created. Set up repeats in your calendar app.";
  if(/\b(remind|reminder|alert|invite)\b/i.test(text))help="This draft won’t invite anyone or send reminders.";
  const title=rest.charAt(0).toUpperCase()+rest.slice(1);
  return {kind:"appointment" as const,title,day,time,ambiguous,minutes,help,target};
}
type Entry={id:string;revision:number;title:string;day:string;time:string;minutes:number;start:number};
export function createAppointments(db:DatabaseSync){
  db.exec("CREATE TABLE IF NOT EXISTS hub_appointments (id TEXT PRIMARY KEY,revision INTEGER NOT NULL,title TEXT NOT NULL,day TEXT NOT NULL,time TEXT NOT NULL,minutes INTEGER NOT NULL,start INTEGER NOT NULL)");
}
export function hasAppointments(db:DatabaseSync){
  return !!db.prepare("SELECT 1 FROM hub_appointments LIMIT 1").get();
}
export function appointmentEvents(db:DatabaseSync,from:string,to:string):WallEvent[]{
  const rows=db.prepare("SELECT * FROM hub_appointments WHERE day BETWEEN ? AND ?").all(from,to) as Entry[];
  return rows.map(e=>({...e,firstDay:e.day,lastDay:e.day,end:e.start+e.minutes*60000,allDay:false,
    place:null,busy:false,calendars:["hub"],colors:[],who:[],local:true}));
}
function fail(message:string):never{throw new Refusal(400,message);}
export function appointmentDetails(p:Record<string,unknown>,zone:string,t:number){
  const {day,time,minutes}=p;
  const title=typeof p.title==="string"?p.title.trim():"";
  if(!title||title.length>120||/[\u0000-\u001f]/.test(title))fail("Enter a short appointment name.");
  if(typeof day!=="string"||!isDay(day)||typeof time!=="string"||!isTime(time))fail("Choose a valid date and time.");
  if(typeof minutes!=="number"||!Number.isInteger(minutes)||minutes<1||minutes>1440)fail("Choose a duration of 1 to 1,440 minutes.");
  const start=momentAt(day,time,zone);
  const asLocal=(ms:number)=>new Date(ms).toLocaleTimeString("en-GB",{timeZone:zone,hourCycle:"h23",hour:"2-digit",minute:"2-digit"});
  if(asLocal(start)!==time || dayOf(start,zone)!==day)fail("The clock changes then. Choose another time.");
  const delta=dayNumber(day)-dayNumber(dayOf(t,zone));
  if(delta<0||delta>730)fail("Choose a date from today through the next two years.");
  if(dayOf(start+minutes*60000-1,zone)!==day)fail("Choose an end time by midnight for this appointment.");
  return {title,start,day,time,minutes,zone,end:start+minutes*60000};
}

export function changeAppointment(db:DatabaseSync,p:Record<string,unknown>,zone:string,t:number){
  const {id,revision}=p;
  if(typeof id!=="string"||!/^hub-[a-zA-Z0-9_-]{12,58}$/.test(id))fail("Reopen the appointment to try again.");
  const old=db.prepare("SELECT * FROM hub_appointments WHERE id=?").get(id) as Entry|undefined;
  if(p.remove===true){
    if(!old||revision!==old.revision)fail("This appointment changed. Reopen it to check.");
    db.prepare("DELETE FROM hub_appointments WHERE id=?").run(id);
    return {message:"Removed from the Hub calendar."};
  }
  const {title,start,day,time,minutes}=appointmentDetails(p,zone,t);
  if(old&&old.title===title&&old.day===day&&old.time===time&&old.minutes===minutes)return {day,message:"Already on the Hub calendar."};
  if((!old&&revision!==0)||(old&&revision!==old.revision))fail("This appointment changed. Reopen it to check.");
  if(db.prepare("SELECT 1 FROM hub_appointments WHERE title=? COLLATE NOCASE AND start=? AND id<>?").get(title,start,id))
    fail("That appointment is already on the Hub calendar.");
  db.prepare("INSERT INTO hub_appointments VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,title=excluded.title,day=excluded.day,time=excluded.time,minutes=excluded.minutes,start=excluded.start")
    .run(id,(old?.revision||0)+1,title,day,time,minutes,start);
  const at=new Date(start).toLocaleTimeString("en-US",{timeZone:zone,hour:"numeric",minute:"2-digit"});
  return {day,message:title+" · "+dayText(day)+" at "+at+". Saved to Hub."};
}
