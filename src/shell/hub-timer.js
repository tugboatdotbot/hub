import {ring} from "./hub-chime.js";

const $=id=>document.getElementById(id);

// Touch starts use a literal label and duration. Reuse the request ID until
// the host confirms, the user clears the attempt or access is taken away.
export function mountTimer({api,act,busy,track,reply,wall}){
  const form=$("duration"),minutes=$("minutes"),seconds=$("seconds"),name=$("timer-name");
  const save=$("timer-start"),clear=$("timer-clear"),problem=$("timer-problem");
  let attempt=null,sending=false,dirty=false;
  const fields=[minutes,seconds,name],presets=[];
  if(window.HUB_TABLET_HOME)$("timer-audience").textContent="This timer stays on this tablet.";
  const edited=()=>dirty||fields.some(f=>f.value!==f.defaultValue||f.validity.badInput);
  function show(){
    const draft=edited()||!!attempt;
    form.toggleAttribute("data-draft",draft);
    if(attempt)form.dataset.pending=attempt.requestId;else delete form.dataset.pending;
    clear.hidden=!draft;
    clear.disabled=sending;
    save.disabled=sending;
    save.textContent=sending?"Starting…":attempt?"Retry":"Start timer";
    for(const field of fields)field.readOnly=!!attempt;
    for(const button of presets)button.disabled=!!attempt;
    $("timer-hint").textContent=attempt?"":draft?"Change minutes":"Quick start";
    $("timer-quick").hidden=!!attempt;
  }
  function reset(){
    form.reset();
    dirty=false;
    problem.textContent="";
    sending=false;
    attempt=null;
    show();
  }
  function confirmed(id){
    if(attempt?.requestId!==id)return;
    reset();
    wall.timerStarted();
  }
  function error(text){
    problem.textContent=text;
    problem.scrollIntoView({block:"nearest"});
  }
  function start(){
    if(sending||busy()||document.hidden||!window.hubKitchen)return;
    const total=minutes.valueAsNumber*60+seconds.valueAsNumber;
    if(!Number.isInteger(total)||total<1||total>86400){
      error("Choose a time from 1 second to 24 hours.");
      return;
    }
    attempt??={
      seconds:total,label:name.value.trim(),
      requestId:Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("")
    };
    const current=attempt;
    sending=true;
    show();
    problem.textContent="";
    act(async()=>{
      track(current.requestId);
      try{
        const result=await api("startTimer",current);
        if(current!==attempt)return;
        track(null);
        confirmed(current.requestId);
        reply(result.message,false,result.timer);
      }catch(e){
        if(current!==attempt)return;
        sending=false;
        const lost=e instanceof TypeError||e instanceof SyntaxError||e.name==="TimeoutError"||e.status>=500;
        if(!lost){track(null);attempt=null;}
        show();
        error(lost?"No confirmation. Check the painting or retry the same timer.":e.message);
      }
    });
  }
  form.oninput=()=>{dirty=true;problem.textContent="";show();};
  form.onsubmit=e=>{e.preventDefault();start();};
  clear.onclick=()=>{reset();minutes.focus();};
  for(const n of [1,3,5,10,15,30]){
    const button=document.createElement("button");
    button.type="button";
    button.className="soft";
    button.textContent=n+" min";
    button.onclick=()=>{
      if(attempt||busy())return;
      const quick=!edited();
      minutes.value=n;
      if(quick)start();
      else{problem.textContent="";show();}
    };
    presets.push(button);
    $("presets").append(button);
  }
  show();
  function restore(draft){
    minutes.value=draft.minutes;
    seconds.value=draft.seconds;
    name.value=draft.label;
    dirty=true;
    if(draft.id){
      attempt={requestId:draft.id,seconds:minutes.valueAsNumber*60+seconds.valueAsNumber,label:name.value.trim()};
      error("Check for this timer before retrying.");
    }
    show();
  }
  return {confirmed,reset,restore};
}

// Require a second tap on this same running timer. A different control,
// a timeout or a rebuilt row (including expiry) clears the confirmation.
export function timerControl({button,timer,due,act,api}){
  let timeout;
  const reset=()=>{
    clearTimeout(timeout);
    control.textContent="Cancel timer";
    control.classList.remove("confirm");
  };
  const control=button(due?"Got it":"Cancel timer",()=>{
    if(!due&&!control.classList.contains("confirm")){
      control.focus({preventScroll:true});
      control.classList.add("confirm");
      control.textContent="Confirm cancel";
      timeout=setTimeout(reset,5000);
      return;
    }
    if(!due)reset();
    act(()=>api(due?"dismissTimer":"cancelTimer",{id:timer.id}));
  },due?"primary":"quiet");
  if(!due)control.onblur=reset;
  control.setAttribute("aria-description",timer.label);
  return control;
}

// Only an explicit tap plays a sample and enables this tab. Android sends its
// own notifications. A browser can't promise a wakeup with the screen asleep.
export function timerAlerts(){
  const toggle=$("timer-chime"),state=$("timer-sound");
  if(navigator.userAgent.includes("TugboatHubScreen/")){
    toggle.hidden=true;
    state.textContent="For sound, choose Menu → Timer alerts on this tablet.";
    return ()=>{};
  }
  let audio,seen=new Set();
  const off=(message="Visual alerts only")=>{
    const previous=audio;
    audio=null;
    if(previous){
      previous.onstatechange=null;
      previous.close().catch(()=>{});
    }
    toggle.textContent="Play & enable chime";
    toggle.setAttribute("aria-pressed","false");
    state.textContent=message;
  };
  const failed=()=>off("No sound. Check browser audio and try again.");
  if(!window.AudioContext){
    toggle.hidden=true;
    return ()=>{};
  }
  toggle.onclick=async()=>{
    if(audio){off();return;}
    if(document.hidden)return;
    toggle.disabled=true;
    try{
      const ctx=audio=new AudioContext();
      if(ctx.state!=="running")await Promise.race([
        ctx.resume(),new Promise(resolve=>setTimeout(resolve,2000))
      ]);
      if(audio!==ctx)return;
      if(document.hidden||ctx.state!=="running"){failed();return;}
      ctx.onstatechange=()=>{if(audio===ctx&&ctx.state!=="running")failed();};
      ring(ctx);
      state.textContent="Chime on · Keep this tab visible";
      toggle.textContent="Turn off chime";
      toggle.setAttribute("aria-pressed","true");
    }catch{failed();}
    finally{toggle.disabled=false;}
  };
  window.addEventListener("pagehide",()=>off());
  return (timers,time,allowed)=>{
    if(!allowed){
      if(audio)off();
      seen.clear();
      return;
    }
    if(document.hidden||!$("offline").hidden)return;
    // On linked screens only timers from this device have an ID. Group
    // simultaneous deadlines. An old alert mustn't ring on enabling sound.
    const due=timers.filter(t=>t.id&&t.dueAt<=time);
    const fresh=due.some(t=>!seen.has(t.id)&&time-t.dueAt<60000);
    seen=new Set(due.map(t=>t.id));
    if(!fresh||!audio||toggle.disabled)return;
    try{ring(audio);}catch{failed();}
  };
}
