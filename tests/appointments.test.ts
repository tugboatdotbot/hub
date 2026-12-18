import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {openCalendars} from "../src/core/calendar.ts";
import {understand} from "../src/core/hub.ts";
import {appointmentDetails,appointmentDraft} from "../src/core/appointments.ts";
import {dayOf,momentAt} from "../src/shared/days.js";
const today="2026-12-14",now=momentAt(today,"07:40");
test("voice and typed appointment wording become drafts with editable fields",()=>{
  const cases=[
    ["Please add a dentist appointment to my calendar for tomorrow at 3 PM","Dentist appointment","2026-12-15","15:00"],
    ["Put lunch with Sam on our calendar Wednesday at noon","Lunch with Sam","2026-12-16","12:00"],
    ["Add an appointment on my calendar tomorrow at three thirty","", "2026-12-15","","3:30"],
    ["Schedule a haircut next Friday at 11","Haircut","2026-12-25","","11:00"],
    ["Can you book an appointment with Alex tomorrow at 3:30 p.m.?","Appointment with Alex","2026-12-15","15:30"],
    ["Lunch with Sam Wed from 2 to 3 pm","Lunch with Sam","2026-12-16","14:00"],
    ["Haircut in two hours","Haircut",today,"09:40"],
    ["Dentist on 12/20 at 8","Dentist","2026-12-20","","8:00"],
    ["Add soccer practice to my Google calendar for January 23rd at 9 am for 30 minutes","Soccer practice","2027-01-23","09:00"],
    ["Create an event called reading time tomorrow at 4 in the afternoon","Reading time","2026-12-15","16:00"],
    ["Schedule my visit to the vet tomorrow at 3:30 PM","My visit to the vet","2026-12-15","15:30"],
    ["Book club on Friday at 5","Book club","2026-12-18","","5:00"],
    ["Lunch tomorrow at half past three","Lunch","2026-12-15","","3:30"],
    ["Add an appointment to my calendar","","",""],
  ];
  for(const [raw,title,day,time,ambiguous] of cases){
    const p=understand(raw,today,now);
    if(p.kind!=="appointment")assert.fail(raw);
    assert.deepEqual([p.title,p.day,p.time,p.ambiguous],[title,day,time,ambiguous||""],raw);
    if(raw.includes("Google")){assert.equal(p.target,"google");assert.equal(p.minutes,30);}
  }
  for(const raw of ["What's on the calendar tomorrow?","Start a two minute timer","Add milk to the shopping list","Start a timer for 2 minutes","Add task call the dentist tomorrow at 3 pm"])
    assert.notEqual(understand(raw,today,now).kind,"appointment");
  const repeat=understand("Schedule yoga every Tuesday at 3 pm",today,now);
  assert(repeat.kind==="appointment"&&repeat.help.includes("one event"));
});

test("direct appointment drafts handle polite questions and spoken punctuation",()=>{
  for(const words of [
    "Can you add an appointment at 11 a.m. on Sunday for swimming?",
    "Can you add an appointment at 11 a.m. on Sunday for swimming",
    "Could you please add an appointment, at 11 A. M., on Sunday, for swimming?",
    "Would you add an appointment on Sunday, at 11:00 AM, for swimming, please?",
    "Will you schedule swimming on Sunday at eleven AM?",
    "Please, can you book an appointment for swimming Sunday at eleven a.m.?",
    "Can you add swimming on Sunday at 11 am?",
    "Please add an appointment at eleven a m on Sunday for swimming."
  ]){
    const draft=appointmentDraft(words,today,now);
    assert.ok(draft,words);
    assert.deepEqual([draft.title,draft.day,draft.time,draft.ambiguous,draft.target],
      ["Swimming","2026-12-20","11:00","",""],words);
  }
  const ambiguous=appointmentDraft("Can you add an appointment at eleven on Sunday for swimming?",today,now);
  assert.equal(ambiguous?.time,"");
  assert.equal(ambiguous?.ambiguous,"11:00");
  for(const words of [
    "Can you tell me when my swimming appointment is Sunday at 11 AM?",
    "Could you show the swimming appointment Sunday at 11 AM",
    "Please show the swimming appointment Sunday at 11 AM",
    "Did you add swimming on Sunday at 11 AM",
    "Can we go swimming on Sunday at 11 AM?",
    "Swimming Sunday at 11 AM?",
    "Can you not add swimming on Sunday at 11 AM?",
    "Please don’t add an appointment for swimming on Sunday at eleven AM.",
    "Can you add an appointment at 11 AM on Sunday for swimming? Actually, don't."
  ])assert.equal(appointmentDraft(words,today,now),undefined,words);
});

test("a named calendar overrides the browser preference without becoming part of the title",()=>{
  for(const [name,target] of [
    ["Google","google"],["iCloud","file"],["Apple","file"],["Microsoft Outlook","file"],["Microsoft 365","file"],
    ["Outlook","file"],["household","home"],["shared","home"],["family","home"],["Hub","home"],
    ["work","choose"],["personal","choose"],["private","choose"],["school","choose"]
  ]){
    const p=understand("Put lunch on my "+name+" calendar tomorrow at noon",today,now);
    assert(p.kind==="appointment");
    assert.deepEqual([p.title,p.target,p.time],["Lunch",target,"12:00"],name);
  }
  const both=understand("Add dinner to Google calendar and my shared calendar tomorrow at six",today,now);
  assert(both.kind==="appointment"&&both.target==="choose");
  const custom=understand("Add a call to my office calendar tomorrow at noon",today,now);
  assert(custom.kind==="appointment"&&custom.target==="choose");
  const generic=understand("Add lunch to my calendar tomorrow at noon",today,now);
  assert(generic.kind==="appointment"&&generic.target==="");
});

test("local appointments stay independent of calendar feeds, reject stale edits and never change a feed",()=>{
  const db=new DatabaseSync(":memory:");
  const cal=openCalendars({db,now:()=>now});
  const event={id:"hub-appointment-test",title:"Dentist",day:today,time:"15:30",minutes:45,revision:0};
  assert.equal(cal.list().length,0);
  const put=(p={})=>cal.changeLocal({...event,...p});
  const row=()=>cal.eventsBetween(today,today)[0];
  put();put();
  assert.equal(cal.eventsOn(today).length,1);
  assert.equal(row().title,"Dentist");
  assert.equal(row().end!-row().start!,2700000);
  assert.equal(cal.list().length,0);
  assert.equal(cal.state().calendars[0].id,"hub");
  assert.throws(()=>put({id:"hub-other-appointment"}),/already/);
  assert.throws(()=>put({day:"2026-02-30"}),/valid/);
  assert.throws(()=>put({time:"26:00"}),/valid/);
  assert.throws(()=>put({minutes:0}),/duration/);
  assert.throws(()=>put({minutes:540}),/midnight/);
  assert.throws(()=>put({revision:0,title:"later"}),/changed/);
  put({revision:1,title:"Changed"});
  assert.throws(()=>put({revision:1,remove:true}),/changed/);
  assert.equal(row().title,"Changed");
  put({revision:2,remove:true});
  assert.equal(cal.hasLocal(),false);
  assert.equal(cal.eventsOn(today).length,0);
  db.close();
});
test("the home clock rejects spring-forward gaps",()=>{
  const zone="America/New_York",at=Date.parse("2027-03-13T14:30:00Z");
  const event={title:"Morning",day:"2027-03-14",time:"02:30",minutes:60};
  assert.equal(dayOf(at,zone),"2027-03-13");
  assert.throws(()=>appointmentDetails(event,zone,at),/clock changes/);
});
