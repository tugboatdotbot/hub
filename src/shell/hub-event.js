// No external request is made while composing. Only a deliberate click on
// the Google link leaves Hub. A calendar file is generated in the browser.
const stamp=ms=>new Date(ms).toISOString().replace(/[-:]/g,"").slice(0,15)+"Z";
function calendarFile(event,id){
  const title=event.title.replace(/[\\,;]/g,"\\$&");
  const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Tugboat Hub//Household//EN","BEGIN:VEVENT",
    "UID:"+id+"@tugboat.local","DTSTAMP:"+stamp(Date.now()),"DTSTART:"+stamp(event.start),
    "DTEND:"+stamp(event.end),"SUMMARY:"+title,"END:VEVENT","END:VCALENDAR",""];
  const utf8=new TextEncoder();
  return lines.map(line=>{
    let column=0,out="";
    for(const char of line){
      const count=utf8.encode(char).length;
      if(column+count>75){out+="\r\n ";column=1;}
      column+=count;out+=char;
    }
    return out;
  }).join("\r\n");
}

const android=globalThis.HUB_PC_DEMO||/\bTugboatHubScreen\/[123]\b/.test(navigator.userAgent);
const targets=[
  ["home","Hub","Hub · Shared household"],
  ["google","Google Calendar","Google Calendar · Review there"],
  ["file","Calendar file","Calendar file · Apple or Outlook"]
];
const key="hub.calendar";
function preferred(){
  try{
    const saved=localStorage.getItem(key);
    if(targets.some(([id])=>id===saved))return saved;
  }catch{}
  return "home";
}
function options(select,sample){
  for(const [id,,label] of targets){
    if(android&&id!=="home")continue;
    select.add(new Option(sample&&id==="home"?"Hub · Sample household":label,id));
  }
}

// Preferences belong to the browser. Never change a draft already in review.
export function setupCalendarDefaults(){
  const panel=document.getElementById("calendar-defaults");
  const select=panel.querySelector("select"),status=panel.querySelector("small");
  const display=()=>{
    select.value=preferred();
    panel.querySelector("span").textContent=targets[select.selectedIndex][1];
    status.textContent="This browser only. You can change it for each event.";
  };
  const remember=value=>{
    try{localStorage.setItem(key,value);display();return "";}
    catch{
      display();
      status.textContent="This browser couldn’t remember the choice. Choose a calendar for each event.";
      return status.textContent;
    }
  };
  select.onchange=()=>remember(select.value);
  panel.ontoggle=()=>{if(panel.open)panel.scrollIntoView({block:"nearest"});};
  window.addEventListener("storage",event=>{
    if(select.length&&(event.key===key||event.key===null))display();
  });
  return {
    show(enabled,sample){
      panel.hidden=android||!enabled;
      if(panel.hidden)panel.open=false;
      else if(!select.length){options(select,sample);display();}
    },
    remember
  };
}

export function mountAppointment({box,draft,zone,sample,el,button,request,act,saved,close,problem,defaults}){
  const editing=!!draft.id;
  const id=draft.id||"hub-"+Array.from(crypto.getRandomValues(new Uint8Array(14)),v=>v.toString(16).padStart(2,"0")).join("");
  const form=el("form","","appointment");
  const field=(name,type,value)=>{
    const label=el("label",name),input=el("input");
    input.type=type;input.required=true;input.value=value||"";
    input.setAttribute("aria-label",name);
    label.append(input);form.append(label);return input;
  };
  const title=field("Event title","text",draft.title);
  title.placeholder="Dentist appointment";title.maxLength=120;
  const day=field("Date","date",draft.day);
  const time=field("Start time","time",draft.time);
  let pendingHour=draft.ambiguous;
  const choices=el("div","","bar");
  const setHour=(h,m,pm)=>{
    time.value=String(Number(h)%12+(pm?12:0)).padStart(2,"0")+":"+m;
    time.dispatchEvent(new Event("input",{bubbles:true}));
  };
  const offer=()=>{
    choices.replaceChildren();
    if(!pendingHour)return;
    for(const pm of [false,true]){
      const [h,m]=pendingHour.split(":");
      choices.append(button(pendingHour+(pm?" PM":" AM"),()=>setHour(h,m,pm)));
    }
  };
  time.addEventListener("input",()=>{pendingHour="";offer();});
  offer();form.append(choices);
  const minutes=field("Duration in minutes","number",draft.minutes||60);
  minutes.min=1;minutes.max=1440;
  const place=el("select");
  const selectLabel=el("label","Calendar");
  place.setAttribute("aria-label","Calendar");
  // Unsupported or conflicting destinations always need a deliberate choice.
  // The Android app cannot open an external calendar or download a file.
  const requested=editing?"home":draft.target||(android?"home":preferred());
  if(requested==="choose"||(android&&requested!=="home")){
    place.add(new Option("Choose a calendar…",""));
    place.required=true;
  }
  if(editing)place.add(new Option("Hub · Shared household","home"));
  else options(place,sample);
  place.value=requested;
  if(place.selectedIndex===-1)place.selectedIndex=0;
  const remember=el("input");remember.type="checkbox";
  const rememberLabel=el("label","","remember");
  rememberLabel.append(remember,"Use this by default on this browser");
  if(place.length>1){
    selectLabel.append(place);form.append(selectLabel);
    if(!android)form.append(rememberLabel);
  }
  const note=el("p","","appointment-note"),message=el("p","","appointment-help");
  const go=el("button","","primary");go.type="submit";
  const actions=el("div","","bar");
  const out=el("div","","external-draft");
  actions.append(go,button("Cancel",close));
  const update=()=>{
    out.replaceChildren();problem.textContent="";
    go.hidden=go.disabled=!place.value;
    if(android)correction.hidden=!place.value;
    go.textContent=editing?"Save changes":place.value==="google"?"Prepare Google draft":place.value==="file"?"Download .ics":"Save to Hub";
    const unavailable=android?"To use another calendar, open Hub in a browser on the home computer.":
      "Choose a Google draft or calendar file to finish in your own calendar.";
    note.textContent=(!place.value?unavailable:place.value==="google"?"Choose your calendar and save in Google. No Hub event is saved.":
      place.value==="file"?"Import this file in your calendar app. No Hub event is saved.":
      sample?"Visible in the sample home until restart.":"Visible to the household. Connected calendars stay unchanged.")+" Times in "+zone.replaceAll("_"," ")+".";
    const prompts=[];
    if(!title.value.trim())prompts.push("What’s the appointment called?");
    if(!day.value)prompts.push("Which day?");
    if(!time.value)prompts.push(pendingHour?pendingHour+" AM or PM?":"What time?");
    if(draft.help)prompts.push(draft.help);
    if(!place.value)prompts.push(android?"Only the shared Hub calendar is available here.":"Choose a calendar before saving.");
    if(!prompts.length){
      // Preserve the proposed home wall time even on a phone in another zone.
      const date=new Date(day.value+"T"+time.value+"Z");
      if(!Number.isNaN(date.valueOf()))prompts.push(title.value+" · "+date.toLocaleString("en-US",
        {timeZone:"UTC",weekday:"long",month:"long",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"})+
        " · "+place.selectedOptions[0].text+". Review before saving.");
    }
    message.textContent=prompts.join(" ");
  };
  // A correction is confined to this exact form. Spoken confirmation never
  // substitutes for the final, visible Save action.
  form.correct=line=>{
    if(!form.isConnected||!box.closest("dialog[open]"))return "";
    const text=line.trim().toLowerCase().replace(/[.,!?]/g,"").replace(/\s+/g," ");
    if(/^(cancel( that| it| appointment)?|never ?mind|discard)$/.test(text)){
      close();return "";
    }
    const part=text.replace(/^(?:actually |no )?(?:(?:make|change|move) (?:it|that|the time) (?:to )?)?(?:at )?/,"");
    const names="zero one two three four five six seven eight nine ten eleven twelve".split(" ");
    const parsed=/^([a-z]+|\d{1,2})(?::(\d\d)| (fifteen|thirty|forty five))?(?: ?([ap]) ?m)?$/.exec(part);
    const suffix=/^([ap]) ?m$/.exec(part);
    if(suffix&&(pendingHour||time.value)){
      const [h,m]=(pendingHour||time.value).split(":");
      setHour(h,m,suffix[1]==="p");
    }else if(parsed){
      const hour=Number(parsed[1])||names.indexOf(parsed[1]);
      const minutes=parsed[2]||({"fifteen":"15","thirty":"30","forty five":"45"})[parsed[3]]||"00";
      if(hour<1||hour>12||Number(minutes)>59)return "Say a time like four PM, or change the fields.";
      if(parsed[4])setHour(hour,minutes,parsed[4]==="p");
      else {
        pendingHour=hour+":"+minutes;
        time.value="";offer();out.replaceChildren();update();
      }
    }else return "Say a time like four PM, or say cancel.";
    return message.textContent;
  };
  const correction=el("small","Tap Speak to change the time or say Cancel.");
  if(android)form.append(correction);
  else if(!document.getElementById("speak")?.hidden){
    form.append(button("Speak a correction",()=>document.getElementById("speak").click()));
  }
  form.oninput=update;
  place.onchange=update;
  if(editing){
    const remove=button("Remove",()=>{
      actions.replaceChildren(button("Confirm removal",()=>act(async()=>{
        const result=await request("saveAppointment",{id,revision:draft.revision,remove:true});
        saved(result);
      }),"primary"),button("Keep",()=>actions.replaceChildren(go,button("Cancel",close),remove)));
    },"quiet");
    actions.append(remove);
  }
  form.onsubmit=e=>{
    e.preventDefault();
    if(!form.reportValidity()||!place.value)return;
    const values={id,revision:draft.revision||0,title:title.value,day:day.value,time:time.value,minutes:minutes.valueAsNumber};
    const target=place.value;
    const store=()=>remember.checked?defaults.remember(target):"";
    act(async()=>{
      if(target==="home"){
        const result=await request("saveAppointment",values);
        if(form.isConnected){
          const warning=store();
          saved(warning?{...result,message:result.message+" "+warning}:result);
        }
        return;
      }
      const event=await request("prepareAppointment",values);
      if(!form.isConnected||place.value!==target||values.title!==title.value||values.day!==day.value||values.time!==time.value||values.minutes!==minutes.valueAsNumber)return;
      const warning=store();
      const link=el("a");
      if(target==="file"){
        const blob=new Blob([calendarFile(event,id)],{type:"text/calendar;charset=utf-8"});
        const url=URL.createObjectURL(blob);
        link.href=url;link.download="appointment.ics";link.textContent="Download again";
        out.replaceChildren(link);link.click();
        setTimeout(()=>{URL.revokeObjectURL(url);link.remove();},60000);
      }else{
        const params=new URLSearchParams({action:"TEMPLATE",text:event.title,dates:stamp(event.start)+"/"+stamp(event.end),stz:event.zone,etz:event.zone});
        link.href="https://calendar.google.com/calendar/r/eventedit?"+params;
        link.rel="noopener noreferrer";link.target="_blank";link.textContent="Open draft in Google Calendar ↗";
        out.replaceChildren(el("p","Opens Google with the title, time and date. Save there to finish."),link);
        link.focus();
      }
      if(warning)out.append(el("small",warning));
    });
  };
  form.append(message,note,actions,out);box.append(form);update();
  const focus=!title.value?title:!day.value?day:!time.value?time:!place.value?place:time;
  focus.focus({preventScroll:true});
}
