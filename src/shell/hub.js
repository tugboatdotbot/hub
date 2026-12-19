import { gotResult, setupTiming, displayRecognition } from "/shell/hub-timing.js";
import { drawing } from "/shell/cards.js";
import { wallScreen } from "/shell/hub-wall.js";
import { setupDesktopDemo } from "/shell/hub-demo.js";
import { senderSettings, showSenderKey } from "/shell/hub-assistants.js";
import { mountAppointment, setupCalendarDefaults } from "/shell/hub-event.js";
import { dashboardUpdate } from "/shell/hub-update.js";
import { mountTimer, timerAlerts, timerControl } from "/shell/hub-timer.js";
import { reviewShare, updateShareAccess } from "/shell/hub-share.js";
import { callWithPin } from "/shell/pinpad.js";
import { dictation, sendIdea, readAloud, setupReplies } from "/shell/hub-voice.js";
import { askHelper } from "/shell/hub-ask.js";
import { feedbackUI } from "/shell/hub-feedback.js";
import { bugReporter } from "/shell/hub-report.js";
import { questionMemory } from "/shell/hub-context.js";
import { mountWidgets, previewIdea, ideaList } from "/shell/hub-widgets.js";
import { widgetCreator } from "/shell/hub-creator.js";
import { widgetBuilder } from "/shell/hub-builder.js";
const $ = id => document.getElementById(id);
const phone = !!window.MEADOW_PHONE;
const host = !phone;
const inDemo=!!window.HUB_PC_DEMO;
const localHome=window.HUB_TABLET_HOME===true;
const protectedScreen=phone&&navigator.userAgent.includes("TugboatHubScreen/3");
if(protectedScreen)$("connection").textContent="Connecting…";
let offset=0, mine=false, data, last, tick, busy=false, epoch=0, adminGeneration=0;
const el=(tag,text="",cls="")=>{
  const element=document.createElement(tag);
  element.textContent=text;
  if(cls)element.className=cls;
  return element;
};
const button=(label,fn,cls="soft")=>{
  const b=el("button",label,cls);
  b.type="button";
  b.onclick=fn;
  return b;
};
let timerNotice;
function reply(message,error=false,timer) {
  feedback.clear();
  timerNotice=timer?.id;
  $("reply").textContent=message;
  $("reply").classList.toggle("error",error);
}
function widgetReply(message,kind){
  if(kind!=="widgetInstalled")return reply(message,kind===true);
  // Pinning completes this instruction. Leave unrelated replies and alerts intact.
  reply("");
  $("reply").append(el("span",message,"widget-installed"));
}
let uncertain;
if(!inDemo)try{uncertain=sessionStorage.getItem("hub.pending");}catch{}
function track(id){
  uncertain=id;
  if(inDemo)return;
  try{if(id)sessionStorage.setItem("hub.pending",id);else sessionStorage.removeItem("hub.pending");}catch{}
}
async function reconcile(){
  if(!uncertain||busy)return;
  const requestId=uncertain;
  try{
    const result=await api("receipt",{requestId});
    if(requestId!==uncertain||busy)return;
    if(result.confirmed){
      track(null);
      if(result.kind==="timer")timerForm.confirmed(requestId);
      reply(result.kind==="timer"?"Timer request received. Check timers.":"Shopping request received. Check the list.");
      for(const id of ["words","grocery"]){
        const field=$(id);
        if(field.dataset.pending!==requestId)continue;
        field.value="";
        field.dispatchEvent(new Event("input"));
      }
    }
  }catch{/* A reconnect never resends a command or a recording. */}
}
function showError(e) {
  const message=e.name==="TimeoutError"||e instanceof TypeError?"No response. Check the screen before trying again.":e.message;
  if($("sheet").open) $("problem").textContent=message;
  else {
    reply(message,true);
    feedback.offer(e.feedback);
    $("reply").scrollIntoView({block:"nearest"});
  }
}
const update=dashboardUpdate({host,busy:()=>busy,current:()=>wall.current()});
async function api(action,params={},poll,cancel){
  const receive=feedback.receive();
  const lock=action==="lock.unlock"||action==="lock.close";
  const headers={"Content-Type":"application/json"};
  if(host||inDemo)headers["X-Meadow-Token"]=window.MEADOW_TOKEN;
  if(host&&!inDemo&&action==="home")headers["X-Hub-Drafts"]=update.needsKey()?"1":"known";
  const timeout=AbortSignal.timeout(action==="interpretAsk"?23500:["setAskAI","widgetAIStatus","draftWidget"].includes(action)?12500:8500);
  const res=await fetch(inDemo?"/demo/api/hub":lock?"/api/call":"/api/hub",{
    method:"POST",headers,signal:cancel?AbortSignal.any([timeout,cancel]):timeout,
    body:JSON.stringify(lock?{caller:"shell",method:action,params}:{action,params})
  });
  if(inDemo&&res.status===410){
    if(!document.body.dataset.leavingDemo)location.replace("/demo/ended");
    throw Error("Demo ended.");
  }
  if(!inDemo&&action==="home"&&poll===epoch)update.check(res);
  const obj=await res.json();
  if(host&&res.status===403&&res.headers.get("X-Hub-Build")&&(obj.code==="page-expired"||update.expired())){
    // The PC can restart between polls. A stale page token is distinct from
    // a revoked widget grant, which must still close the preview.
    if(obj.code==="page-expired"&&(action==="changeWidget"||action==="installWidget"))
      throw new Error("Hub updated. Copy your widget changes before discarding the preview.");
    throw Object.assign(new Error("Hub updated. Check the update notice before sending."),{status:403});
  }
  const token=receive(obj.feedback);
  if(!obj.ok)throw Object.assign(new Error(obj.error||"Please reload this screen."),{code:obj.code,status:res.status,feedback:token});
  if(token)obj.result.feedback=token;
  if(action==="home"&&poll===epoch){
    displayRecognition(obj.recognition,obj.result.kitchen);
    interpreter.show(obj.ask);
    feedback.update(obj.feedback,obj.result,obj.ask);
    updateReporter(obj.feedback??{enabled:false});
  }
  return obj.result;
}
const request=(action,p={})=>callWithPin(api,action,p,{modal:true});
async function act(fn){
  if(busy)return;
  busy=true;
  $("problem").textContent="";
  reply("");
  try {return await fn();}
  catch(e) {showError(e);}
  finally {busy=false; await refresh();}
}
const interpreter=askHelper({api,request,act,host});
function date(day,add=0) {
  const d=new Date(day+"T12:00:00");
  d.setDate(d.getDate()+add);
  return d;
}
const updateTimerAlerts=timerAlerts();
function clock() {
  if(!data)return;
  const time=data.t+performance.now()-tick;
  const [digits,period]=new Date(time).toLocaleTimeString("en-US",{timeZone:data.zone,hour:"numeric",minute:"2-digit"}).split(/\s+/);
  if($("clock").textContent!==digits+period)$("clock").replaceChildren(digits,el("span",period));
  updateTimerAlerts(data.timers,time,host||window.hubKitchen);
  const timers=$("timers");
  timers.hidden=!data.timers.length;
  const key=JSON.stringify(data.timers.map(t=>[t.id,t.label,t.dueAt,time>=t.dueAt]));
  if(timers.dataset.key!==key){
    timers.dataset.key=key;
    timers.replaceChildren(...data.timers.map(timer=>{
      const due=time>=timer.dueAt;
      const line=el("div","","line");
      const label=el("span");
      label.append(el("small",timer.label),el("strong"));
      line.append(label);
      if(due)line.setAttribute("role","alert");
      if(host||timer.id)line.append(timerControl({button,timer,due,act,api}));
      return line;
    }));
    if(data.timers.some(t=>time>=t.dueAt))$("messages").scrollTop=0;
  }
  const done=data.timers.filter(timer=>time>=timer.dueAt).length;
  if(timerNotice&&!data.timers.some(t=>t.id===timerNotice&&time<t.dueAt))reply("");
  const summary=done?done+" finished":data.timers.length?data.timers.length+" running":"Start a timer";
  if($("summary-timer").textContent!==summary)$("summary-timer").textContent=summary;
  data.timers.forEach((timer,i)=>{
    const secs=Math.max(0,Math.ceil((timer.dueAt-time)/1000));
    const pad=n=>String(n).padStart(2,"0");
    const mins=Math.floor(secs/60);
    const left=(mins>=60?Math.floor(mins/60)+":"+pad(mins%60):mins)+":"+pad(secs%60);
    const label=secs?left+" left":"Time’s up";
    const target=timers.children[i].querySelector("strong");
    if(target.textContent!==label)target.textContent=label;
  });
}
let guideKey;
function setupGuide(setup) {
  if(!host||!setup||data.sample)return;
  const key=JSON.stringify(setup);
  if(key===guideKey)return;
  guideKey=key;
  const steps=$("setup-steps");
  steps.replaceChildren();
  function step(title,description,go) {
    const link=typeof go==="string"?el("a"):button("",go,"");
    if(typeof go==="string")link.href=go;
    const copy=el("span");
    copy.append(el("strong",title),el("small",description));
    link.append(copy,el("span","›"));
    steps.append(link);
  }
  step("Town and forecast",setup.town?"Town saved. Change the forecast location.":"Pick a town for local weather and daylight.","/settings#town-title");
  step("People",setup.people?setup.people+" added. Manage names and colors.":"Add household members for shared tasks and calendars.","/settings#people-title");
  step("Privacy",setup.pin?"PIN on. Manage who can change settings.":"A PIN can protect settings and device approvals.","/settings#pin-title");
  step("Calendar","View shared events and choose what appears on the wall.","/settings#calendars");
  step("Link a screen",setup.encrypted?"Scan a one-use code in the Android app, then approve each permission.":
    setup.paired?"See connection options for this home.":"Enable encrypted Android screens in the Windows launcher first.",
    ()=>act(setup.paired?showPairing:()=>manage()));
  step("Voice","Check speech recognition and choose a separate voice for replies.",()=>wall.voice());
}
function calendar() {
  $("date").textContent=date(data.today).toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric"});
  $("identity").textContent=[data.sample?"Sample home":localHome?"Tablet home":host?"Home PC":protectedScreen?"Linked tablet":"Linked screen",data.member].filter(Boolean).join(" · ");
  if(data.demo){
    const box=$("sample");
    box.hidden=false;
    const link=box.querySelector("a");
    link.hidden=!!data.demo.kitchen;
    link.textContent=host?"Try Lee’s phone →":"← Household screen";
    if(!link.hidden)link.href="http://127.0.0.1:"+(host?data.demo.phonePort:data.demo.hostPort)+"/hub"+(host?"#jobs":"");
    box.querySelector("span").textContent="Sample data · Resets on restart"+(data.demo.sender?" · "+data.demo.sender:"");
    if(inDemo){
      $("identity").textContent=host?"Demo · Sample home":"Demo · Lee’s phone";
      box.querySelector("span").textContent=host?"Try the sample phone in another tab.":"Return to the wall in the original tab.";
      link.hidden=phone;
      if(host){link.href=window.HUB_DESKTOP.phonePath+"#jobs";link.target="_blank";link.rel="noopener";}
      else link.removeAttribute("href");
    }
  }
  $("version").textContent="Tugboat Hub "+data.version;
  setupGuide(data.setup);
  $("demo-lights").hidden=!data.demoLights;
  if(data.demoLights){
    $("sample-label").textContent="Offline demo";
    for(const room of ["kitchen","porch"]){
      const toggle=$("demo-"+room),on=data.demoLights[room];
      toggle.setAttribute("aria-pressed",String(on));
      toggle.textContent=(room==="kitchen"?"Kitchen":"Porch")+(on?" · On":" · Off");
      toggle.onclick=()=>act(async()=>reply((await api("demoLight",{room,on:!on})).message));
    }
  }
  const w=data.weather;
  $("weather").hidden=localHome&&!w;
  if(w?.stale){
    $("weather").replaceChildren(el("strong","Forecast may be out of date"),w.detail.replace(/^Now /,""));
    if(Number.isFinite(w.asOf))$("weather").append(el("small","Saved "+new Date(w.asOf).toLocaleString("en-US",
      {timeZone:data.zone,weekday:"short",hour:"numeric",minute:"2-digit"})));
  }else $("weather").replaceChildren(el("strong",w?.title||"Forecast unavailable"),w?.detail||"");
  if(!data.sample && data.sampleWeather && w)$("weather").append(el("small","Sample forecast"));
  $("new-event").hidden=!data.canBook;
  defaults.show(data.canBook,!!data.demo);
  const jump=$("jump-day");
  jump.min=data.today;
  const max=date(data.today,730);
  jump.max=[max.getFullYear(),String(max.getMonth()+1).padStart(2,"0"),String(max.getDate()).padStart(2,"0")].join("-");
  if(document.activeElement!==jump)jump.value=data.day;
  jump.onchange=()=>{
    if(!jump.value||!jump.validity.valid)return;
    offset=Math.round((Date.parse(jump.value)-Date.parse(data.today))/86400000);
    refresh();
  };
  $("week").replaceChildren(...Array.from({length:7},(_,i)=>{
    const d=date(data.today,i);
    const b=button(d.toLocaleDateString("en-US",{weekday:"short"}),()=>{
      offset=i;
      refresh();
    });
    b.setAttribute("aria-label",d.toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric"}));
    b.setAttribute("aria-pressed",String(i===data.offset));
    b.append(el("strong",d.getDate()));
    return b;
  }));
  $("scope").hidden=!data.member;
  $("scope").textContent=data.mine?"Show everyone":"My events";
  $("scope").onclick=()=>{mine=!mine;refresh();};
  $("chosen").textContent=data.dayTitle+(data.mine?" · You and everyone":"");
  $("source").textContent=data.calendar;
  const next=!data.offset && !data.calendar && data.events.find(e=>e.timed && !e.over);
  const ordered=next?[next,...data.events.filter(e=>e!==next)]:data.events;
  $("events").replaceChildren(...ordered.map(e=>{
    const row=el("div","","event"+(e.over?" over":""));
    if(e===next)row.classList.add("upcoming");
    row.append(el("time",e.time));
    if(e.appointment){
      const b=button(e.title,()=>appointment(e.appointment),"event-edit");
      b.title="Edit Hub appointment";b.setAttribute("aria-label","Edit "+e.title);
      row.append(b);
    }else row.append(el("span",e.title));
    return row;
  }));
  if(!data.events.length&&!data.calendar)$("events").append(el("div","Nothing on the shared calendar.","empty"));
}
let pickup,undoTimer;
function clearPickup(){
  pickup=null;
  clearTimeout(undoTimer);
  const undo=$("undo-pickup");
  undo.hidden=true;
  undo.textContent="";
  undo.onclick=null;
}
function shopping(disconnected=false){
  const shop=data.shopping;
  const picked=pickup&&shop?.items.find(i=>i.id===pickup.id&&i.rev===pickup.rev&&i.done);
  if(!picked)clearPickup();
  else{
    const undo=$("undo-pickup");
    undo.textContent="Undo pickup · "+picked.text;
    undo.hidden=false;
    undo.onclick=()=>act(async()=>{
      await api("checkItem",{id:picked.id,rev:picked.rev,done:false});
      clearPickup();
    });
  }
  const basket=$("basket"),bought=$("bought-items");
  basket.replaceChildren();bought.replaceChildren();
  $("needed").textContent="";
  $("bought").hidden=true;
  if(!shop){
    $("bought").querySelector("summary").textContent="";
    // Hide the list immediately on an outage. Keep unsent input only in
    // this page, and clear it on a confirmed permission change.
    if(!disconnected){
      $("grocery").value="";
      $("grocery").dispatchEvent(new Event("input"));
    }
    return;
  }
  for(const item of shop.items){
    const row=el("label","","grocery-row");
    const check=el("input");
    check.type="checkbox";
    check.checked=item.done;
    check.onchange=()=>{
      check.checked=item.done;
      act(async()=>{
        const result=await api("checkItem",{id:item.id,rev:item.rev,done:!item.done});
        clearPickup();
        if(!item.done&&result.rev!=null){
          pickup={id:item.id,rev:result.rev};
          undoTimer=setTimeout(clearPickup,15000);
        }
      });
    };
    row.append(check,el("span",item.text));
    (item.done?bought:basket).append(row);
  }
  $("needed").textContent=basket.childElementCount?basket.childElementCount+" left":"";
  if(!basket.childElementCount)basket.append(el("div",bought.childElementCount?"All picked up.":"Your list is empty.","empty"));
  $("bought").hidden=!bought.childElementCount;
  $("bought").querySelector("summary").textContent="Picked up · "+bought.childElementCount;
}
function taskRow(task) {
  const row=el("div","","task");
  const title=el("div",task.text);
  const actions=el("div","","actions");
  const id={id:task.id,revision:task.revision};
  const action=(name,label,style)=>actions.append(button(label,()=>act(()=>api(name,id)),style));
  const done=task.status==="done";
  if(task.status==="accepted")title.append(el("small",task.mine?"You took this":task.by?"Taken by "+task.by:"Taken"));
  if(task.mine) {
    if(done)action("undo","Reopen");
    else {action("release","Release","quiet");action("done","Done","primary");}
  } else if(!done && data.member && task.status==="open")action("claim","I’ll do it","primary");
  if((host||localHome)&&task.unassigned){
    actions.append(button(done?"Reopen":"Done",()=>act(async()=>{
      await request(done?"reopenHere":"finishHere",id);
      if(done){reply("Task reopened.");return;}
      reply("Task finished.");
      $("reply").append(" ",button("Undo",()=>act(async()=>{
        await request("reopenHere",{id:task.id,revision:task.revision+1});
        reply("Task reopened.");
      })));
    }),done?"soft":"primary"));
  }
  if(host && !done)actions.append(button("Edit",()=>edit(task)));
  row.append(title,actions);
  return row;
}
function tasks() {
  const open=data.tasks.filter(t=>t.status!=="done");
  const done=data.tasks.filter(t=>t.status==="done");
  $("how").textContent=data.demo&&host?"Try the sample phone to claim and finish a task.":host||localHome?"Finish an open task here. Reopen it under Recently finished.":data.member?"Take a job here, then mark it done.":data.display?"Read only. Use the home computer to finish an open task.":"Ask the host to approve "+(data.screen?"screen "+data.screen:"this screen")+" under Access on the home computer.";
  $("add").hidden=!host&&!localHome&&!data.member;
  $("count").textContent=host||data.member||data.display?open.filter(t=>t.status==="open").length+" open":"";
  $("tasks").replaceChildren(...open.map(taskRow));
  if(!open.length&&(host||data.member||data.display))$("tasks").append(el("div","No outstanding jobs.","empty"));
  $("finished").hidden=!done.length;
  $("finished").querySelector("summary").textContent="Recently finished · "+done.length;
  $("history").replaceChildren(...done.map(taskRow));
}
// A scheduled poll must not supersede the last poll before its 8.5 s timeout.
// User actions and foregrounding may still request a newer view immediately.
let refreshing=false;
async function refresh(){
  const current=++epoch;
  refreshing=true;
  try {
    const result=await api("home",{offset,mine},current);
    if(current!==epoch)return;
    // Spoken list and calendar answers can outlive their panel. Remove
    // the text, playback and any attached undo control on loss of access.
    if(phone&&data&&["shopping","canBook","kitchen","member","display","canReadNotes"].some(k=>data[k]&&!result[k])){
      reply("");
      readAloud("");
    }
    data=result;
    // Access may have expired or been locked in another local tab. Only
    // dismiss owner information, never a task or an appointment draft.
    if(sheet.open&&sheet.hasAttribute("data-owner")&&data.setup?.pin&&data.setup.unlocked===false)sheet.close();
    if(sheet.open&&host){
      const shown=$("inside").querySelectorAll("article[data-expires]");
      if(shown.length>data.ideaCount||[...shown].some(card=>Number(card.dataset.expires)<=Date.now()))sheet.close();
    }
    window.hubKitchen=!!(host||data.member||data.kitchen);
    updateReplyAccess();
    const draft=$("inside").querySelector(".appointment");
    if(draft&&!result.canBook){
      sheet.close();
      reply(phone?"Calendar access ended on this screen.":"Calendar is turned off.",true);
    }else if(draft?.dataset.paused&&!document.hidden){
      const disconnected=draft.dataset.paused==="offline";
      delete draft.dataset.paused;
      draft.hidden=false;
      draft.inert=false;
      $("problem").textContent=disconnected?"Back online. Review the draft before saving.":"";
    }
    tick=performance.now();
    clock();
    mine=data.mine;
    $("offline").hidden=true;
    if(protectedScreen){
      $("connection").textContent=localHome?"On this tablet · Offline":"Connected · Encrypted";
    }
    const {t,light,applets,tasks:jobs,shopping:items,widgets,ideaCount,...rest}=data;
    widgetView.update(data,host||!!(buildsWidgets&&data.kitchen&&!data.member));
    $("widget-ideas").hidden=inDemo||!host||!ideaCount;
    $("widget-ideas").textContent=ideaCount?"Applet ideas · "+ideaCount:"";
    const groceries=JSON.stringify(items);
    if(groceries!==last?.groceries)shopping();
    const agenda=JSON.stringify(rest), list=JSON.stringify([jobs,data.member,data.display,data.screen]);
    if(agenda!==last?.agenda){calendar();suggestions(data);}
    if(list!==last?.list)tasks();
    last={agenda,list,groceries};
    wall.update(data);
    if(host&&!busy)widgetView.openLink();
    if($("open-timer").hidden)timerForm.reset();
    if(phone)updateShareAccess(data);
    // Direct navigation from Settings opens Access, never an invitation or grant.
    if(host&&!inDemo&&location.hash==="#access"&&!busy){
      history.replaceState(null,"",location.pathname+location.search);
      wall.open("tools",false);
      void act(()=>manage());
    }
    await update.resume(wall,timerForm,reply);
    if(uncertain)void reconcile();
  } catch(e) {
    if(current!==epoch)return;
    feedback.update();
    widgetView.update();
    updateReporter();
    if(host&&sheet.open&&$("inside").querySelector("article[data-expires]"))sheet.close();
    window.hubKitchen=false;
    displayRecognition(null,false,true);
    updateReplyAccess();
    if(phone)readAloud("");
    $("offline").hidden=host&&update.expired()&&e.status===403;
    if(protectedScreen)$("connection").textContent="Reconnecting…";
    $("offline").textContent=localHome?"Reopening this tablet home…":host&&data?"Connection lost. Showing the last update. Reconnecting…":"Waiting for the home computer. Reconnecting…";
    if(phone) {
      interpreter.show(null);
      updateShareAccess(null);
      // A screen can lose access while disconnected. Hide counts and controls
      // with the rows, even when the user is scrolled past the top banner.
      $("identity").textContent="Offline";
      defaults.show(false);
      if(data){data.shopping=null;shopping(true);}
      for(const id of ["tasks","history","events","week","count","chosen"])$(id).replaceChildren();
      $("jump-day").value="";
      for(const id of ["finished","add","scope","new-event"])$(id).hidden=true;
      const draft=$("inside").querySelector(".appointment");
      if(draft){
        draft.dataset.paused="offline";
        draft.inert=true;
        $("problem").textContent="Offline. Draft paused. Check your calendar after reconnecting.";
      }
      $("how").textContent=$("source").textContent="Reconnecting…";
      last=null;
      data=null;
      $("examples").replaceChildren();
    }
    wall.disconnect();
  } finally {
    if(current===epoch){
      refreshing=false;
      // A slow module load used to show Today before it could handle taps.
      // Wait for the first home view or the explicit offline state.
      if(!$("opening").hidden){
        $("opening").hidden=true;
        for(const id of ["painting","utilities","dock"])$(id).hidden=false;
      }
    }
  }
}
const sheet=$("sheet");
const feedback=feedbackUI({api,request,act,dialog,button,el,host,localHome});
function dialog(title,owner=false) {
  sheet.toggleAttribute("data-owner",owner);
  $("topic").textContent=title;
  $("inside").replaceChildren();
  $("inside").scrollTop=sheet.scrollTop=0;
  $("problem").textContent="";
  if(!sheet.open)sheet.showModal();
  return $("inside");
}
const defaults=setupCalendarDefaults();
function appointment(draft,done=()=>{}){
  const box=dialog(draft.id?"Edit appointment":"New appointment");
  mountAppointment({box,draft,defaults,zone:data.zone,sample:!!data.demo,el,button,request,act,
    close:()=>{sheet.close();done("Draft discarded.");},problem:$("problem"),saved:result=>{
      sheet.close();
      if(Number.isInteger(result.offset)){offset=result.offset;mine=false;}
      reply(result.message);
      done(result.message);
      wall.open("agenda");
    }});
  sheet.scrollTop=0;
}
$("new-event").onclick=()=>{if(!busy&&data?.canBook)appointment({day:data.day});};
function edit(task) {
  const box=dialog("Change task");
  const field=el("input");
  field.value=task.text;
  field.maxLength=160;
  field.setAttribute("aria-label","Task title");
  const id={id:task.id,revision:task.revision};
  const save=()=>act(async()=>{
    await request("edit",{...id,text:field.value});
    sheet.close();
  });
  const bar=el("div","","bar");
  bar.append(button("Save changes",save,"primary"),button("Remove",()=>{
    bar.replaceChildren(button("Confirm removal",()=>act(async()=>{
      await request("cancel",id);
      sheet.close();
    }),"primary"),button("Keep",()=>edit(task)));
  }));
  box.append(el("p","Changing a task makes it available for someone to take again."),field,bar);
  field.focus();
}
async function showPairing(){
  const ticket=++adminGeneration;
  const info=await request("pairing");
  await import("/kit/qr.js");
  if(ticket!==adminGeneration || document.hidden)return;
  const box=dialog("Link a screen",true);
  const name=info.urls.find(u=>u.includes(".local:"));
  const address=info.urls.find(u=>!u.includes(".local:"));
  if(!address&&!name){
    box.append(el("p","Connect this computer to your home Wi-Fi and try again."));
    return;
  }
  let base=address||name, path="/hub";
  const tabs=el("div","","bar"),card=el("div","","pairing");
  const modes=info.pin?[]:[["Hub","/hub"],["Wall","/wall"],["Phone","/"]];
  const draw=()=>{
    const url=base+path;
    const qr=el("meadow-qr");
    if(info.pin){
      const destination=new URL(base);
      qr.setAttribute("text",["hub1",destination.host,info.local,info.pin,info.code].join("|"));
      qr.setAttribute("label","Scan with Link this screen in the Hub Android app");
      card.replaceChildren(qr,el("p",destination.host),el("strong",info.pin.slice(0,16).match(/..../g).join(" ").toUpperCase()),
        el("p","Match this home ID before entering the code."),el("strong",info.code.slice(0,3)+" "+info.code.slice(3)));
      return;
    }
    qr.setAttribute("text",url+"#"+info.code);
    qr.setAttribute("label","Scan to connect a trusted device on the same Wi-Fi");
    card.replaceChildren(qr,el("strong",info.code.slice(0,3)+" "+info.code.slice(3)),el("p",url));
    [...tabs.children].forEach((b,i)=>b.setAttribute("aria-pressed",String(path===modes[i][1])));
    if(name&&address)card.append(button(base===name?"Use IP address":"Use computer name",()=>{
      base=base===name?address:name;draw();
    }));
  };
  for(const [label,route] of modes)tabs.append(button(label,()=>{path=route;draw();}));
  box.append(el("p",info.pin?"Open the Android app and scan within 90 seconds, or enter the address and check the home ID.":"On trusted home Wi-Fi, scan this code or enter the address and six digits on the other screen."),tabs,card,
    el("p",info.pin?"After connecting, approve the screen’s controls under Access. Keep this computer awake.":"For personal tasks choose Phone, select the owner, then approve it under Access. Keep this computer awake."));
  draw();
  const check=setInterval(async()=>{
    if(ticket!==adminGeneration || !sheet.open || !card.isConnected){clearInterval(check);return;}
    try{
      const state=await api("pairingState");
      if(state.generation!==info.generation || !state.urls.includes(base)){
        clearInterval(check);
        if(ticket===adminGeneration && sheet.open){
          card.replaceChildren(el("p","This code has changed. Check the other screen."));
          tabs.replaceChildren(button("Review devices",()=>act(()=>manage())));
        }
      }
    }catch{clearInterval(check);if(ticket===adminGeneration)sheet.close();}
  },2000);
  // Do not keep digits visible on an unattended screen.
  setTimeout(()=>{if(ticket===adminGeneration && sheet.open)sheet.close();},90000);
}
async function manage(action="manage",p={},review=false,anchor=null) {
  const generation=++adminGeneration;
  let info;
  try{info=await request(action,p);}
  catch(error){
    if(generation!==adminGeneration||document.hidden)return;
    if(!review||action==="manage"||!(error.name==="TimeoutError"||error instanceof TypeError))throw error;
    const box=dialog("Check your keys",true);
    box.append(el("p",action==="connect"?"Hub may have created a key. Disconnect any new key you didn’t save before trying again.":"Hub didn’t confirm the change. Check which keys remain."),
      button("Review keys",()=>act(()=>manage("manage",{},true))));
    sheet.scrollTop=0;
    return;
  }
  if(adminGeneration!==generation || document.hidden)return;
  const name=id=>info.adults.find(a=>a.id===id)?.name||"Former member";
  if(info.secret)return showSenderKey({box:dialog("Personal Tugboat",true),sheet,info,name,el,button});
  const box=dialog("Household access",true);
  let target;
  const connection=(text,label,action,p,parent=box,setting=action)=>{
    const row=el("div","","line connection");
    const control=button(label,()=>{
      if(action==="unlinkScreen"&&!confirm("Disconnect this screen? It will need a new code."))return;
      const point={setting,device:p.device,top:control.getBoundingClientRect().top};
      act(()=>manage(action,p,false,point));
    });
    if(anchor?.setting===setting&&anchor.device===p.device)target=control;
    row.append(el("span",text),control);
    parent.append(row);
  };
  if(data?.setup?.paired)box.append(button("Link a screen",()=>act(showPairing),"primary"));
  else if(data?.setup)box.append(el("p","To link screens, run this home on a PC with home Wi-Fi enabled. In the Windows ZIP menu, choose 3."));
  box.append(el("h3","Morning overview"),el("p","Show a brief morning update between 6 and 9:30 am. Each screen can show only what you’ve shared with it."));
  connection(info.morning?"Enabled on walls":"Off",info.morning?"Turn off":"Turn on","morning",{enabled:!info.morning});
  if(info.screens.length){
    box.append(el("h3","Shared screens"),el("p","Match the last five characters in More on the screen. Each permission applies to anyone who can use that screen."));
    for(const d of info.screens){
      const group=el("section","","permission-set");
      group.append(el("strong","Screen "+d.id.slice(-5)),el("small","Linked "+new Date(d.pairedAt).toLocaleDateString()));
      const grant=(text,on,label,stop,enable,disable)=>connection(
        text+" · "+(on?"On":"Off"),on?stop:label,on?disable:enable,{device:d.id},group,enable);
      grant("Timers, grocery additions and local widget creation",d.kitchen,"Allow kitchen controls","Stop kitchen controls","allowKitchen","stopKitchen");
      if(typeof d.askAI==="boolean")grant("All Ask requests and follow-ups use the PC owner’s ChatGPT plan, including after restart",d.askAI,"Allow ChatGPT for Ask","Stop ChatGPT for Ask","allowAskAI","stopAskAI");
      if(typeof d.widgetAI==="boolean")grant("Anyone on this screen can create and revise applets with your ChatGPT plan, including after restart. Each preview needs confirmation to install",d.widgetAI,"Allow ChatGPT for applets","Stop ChatGPT for applets","allowWidgetAI","stopWidgetAI");
      grant("View and update groceries",d.shopping,"Share shopping list","Hide shopping list","showShopping","hideShopping");
      grant("Read the calendar and add events",d.booking,"Allow calendar additions","Stop calendar access","allowBooking","stopBooking");
      grant("Read household notes and drawings",d.notes,"Show notes","Hide notes","showNotes","hideNotes");
      grant("Read task titles",d.approved,"Show tasks","Hide tasks","showTasks","hideTasks");
      if(d.widgets?.length){
        group.append(el("strong","Widgets"),el("p","Anyone on this screen can read shared widgets and update their progress. Share again after editing."));
        for(const w of d.widgets){
          if(!w.shareable){group.append(el("p",w.title+" · Home PC only"));continue;}
          connection(w.title+" · "+(w.shown?"On":"Off"),w.shown?"Hide widget":"Show widget",w.shown?"hideWidget":"showWidget",
            {device:d.id,id:w.id,edit:w.edit},group,"widget-"+w.id);
        }
      }
      connection("Remove all access","Disconnect screen","unlinkScreen",{device:d.id},group);
      box.append(group);
    }
  }
  if(info.inactive?.length){
    const old=el("details");
    old.append(el("summary","Earlier connections · "+info.inactive.length),
      el("p","These devices need a new invitation to use this home. Disconnect an unused entry to free its place."));
    for(const d of info.inactive)connection("Device "+d.id.slice(-5)+" · "+new Date(d.pairedAt).toLocaleDateString(),
      "Disconnect screen","unlinkScreen",{device:d.id},old);
    box.append(old);
  }
  const canPairPhone=data?.setup?.paired&&!data.setup.encrypted;
  if(canPairPhone||info.phones.length)box.append(el("h3","Personal phones"),el("p","Approve only a phone you recognize. Removing the last approval returns its unfinished jobs to the household."));
  for(const d of info.phones)connection(name(d.person)+" · "+new Date(d.pairedAt).toLocaleString("en-US",{dateStyle:"short",timeStyle:"short"})+" · "+d.id.slice(-5),
    d.approved?"Revoke":"Approve",d.approved?"revoke":"grant",{person:d.person,device:d.id},box,"phone");
  if(canPairPhone&&!info.phones.length)box.append(el("p","Link a phone and choose a grown-up as its owner first."));
  senderSettings({box,info,name,el,button,review,disconnected:action==="disconnect",sample:data?.sample,
    update:(action,p)=>act(()=>manage(action,p,true))});
  // A screen can have several similar settings. Keep the changed control
  // under the user's finger when rebuilding the list from the saved grants.
  if(target){
    const scroller=box.scrollHeight>box.clientHeight?box:sheet;
    scroller.scrollTop+=target.getBoundingClientRect().top-anchor.top;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:"nearest"});
  }else if(anchor)$("close").focus();
}
$("history-open").onclick=()=>act(async()=>{
  const {version,notes}=await api("history");
  const box=dialog("What’s new");
  box.append(el("p","This home runs Tugboat Hub "+version+"."));
  for(const entry of notes){
    const list=el("ul");
    for(const item of entry.items)list.append(el("li",item));
    box.append(el("h3",entry.title),list);
  }
  sheet.scrollTop=0;
});
$("lock-now").onclick=()=>{
  if(!host||!data?.setup?.unlocked)return;
  // Keep an Undo with the action it belongs to, even after relocking.
  feedback.clear();
  const prior=$("reply").querySelector("button")?[...$("reply").childNodes]:[];
  act(async()=>{
    try{await api("lock.close");}
    catch{throw new Error("Couldn’t confirm the lock. Check the connection and try again.");}
    data.setup.unlocked=false;
    wall.update(data);
    reply("Grown-up access locked.");
    if(prior.length)$("reply").append(document.createElement("br"),...prior);
  });
};
$("access").hidden=phone||inDemo;
$("access").onclick=()=>act(()=>manage());
async function showIdeas(id){
  const generation=++adminGeneration;
  const ideas=await request(id?"dismissIdea":"widgetIdeas",{id});
  if(generation!==adminGeneration||document.hidden)return;
  ideaList({box:dialog("Applet ideas",true),el,button,ideas,open:sendIdea,dismiss:id=>act(()=>showIdeas(id))});
}
$("widget-ideas").onclick=()=>act(()=>showIdeas());
$("close").onclick=()=>{ $("inside").replaceChildren(); sheet.close(); };
sheet.onclose=()=>{adminGeneration++;$("inside").replaceChildren();};
$("back").textContent=phone?"Phone home":"All wall applets";
const spoken=$("read-replies");
const displayReplies=setupReplies(spoken);
const displayTiming=setupTiming();
const updateReplyAccess=()=>{displayReplies();displayTiming?.();};
spoken.onchange=()=>{
  if(!inDemo)try{localStorage.setItem("hub.spoken",spoken.checked?"on":"off");}catch{}
  if(!spoken.checked)readAloud("");
};
const manual=questionMemory(), conversation=questionMemory(true);
const buildsWidgets=protectedScreen&&(window.HUB_TABLET_HOME||navigator.userAgent.includes("HubWidget/1"));
// A previous Android app explicitly offered read-only follow-ups.
async function readOnlyFollowUp(words,signal){
  if(!words||busy||document.hidden||signal.aborted)return;
  const current=()=>!signal.aborted&&!busy&&!document.hidden&&!$("words").value&&!document.querySelector("dialog[open]");
  try{
    const consent=interpreter.ticket();
    const result=consent?await interpreter.interpret(words,consent,signal,{
      requestId:crypto.randomUUID(),mode:"follow",wake:true
    }):await api("followUp",{text:conversation.resolve(words)});
    if(!current()||!result||result.kind==="ignored")return;
    if(consent)interpreter.remember(true,result);
    gotResult(signal,result.kind);
    conversation.remember(result);
    reply(result.message);
    feedback.offer(result.feedback);
    if(spoken.checked)readAloud(result.message,false,signal);
    return result.kind;
  }catch(e){if(current())showError(e);}
}
function submit(id,field,action) {
  const input=$(field), form=$(id);
  const correction=field==="words"?$("use-item"):null;
  const primary=form.querySelector("button.primary");
  let key="", dictated=false, needsEdit=false;
  input.addEventListener("input",()=>{
    delete input.dataset.pending;
    delete input.dataset.voiceReview;
    if(field==="words")delete $("voice").dataset.review;
    if(needsEdit){
      needsEdit=false;
      primary.textContent="Go";
      $("voice").textContent="";
    }
    if(correction){
      correction.hidden=true;
      correction.onclick=null;
      delete correction.dataset.proposal;
      delete input.dataset.suggestion;
    }
    key="";
    if(!input.value)dictated=false;
  });
  if(correction)input.addEventListener("hub:interpretation-ended",()=>{
    if(!correction.dataset.proposal)return;
    correction.hidden=true;
    correction.textContent="";
    correction.onclick=null;
    delete correction.dataset.proposal;
    $("voice").textContent="Ask settings changed. Nothing was saved. Edit your words to try again.";
  });
  function clear(){
    input.value="";
    input.dispatchEvent(new Event("input"));
  }
  if(field==="words")input.addEventListener("hub:leave",()=>{
    // Only an untouched transcription is disposable. Keep typed edits and
    // unresolved saves, including their retry identifiers, across navigation.
    if(input.dataset.voiceReview){
      clear();
      readAloud("");
    }
  });
  if(field==="words")input.addEventListener("hub:discard",()=>{
    if(input.dataset.voiceReview)wall.open("rest");
  });
  const send=(quick,signal,wake=false,follow="",confirmation)=>{
    const words=follow||input.value.trim();
    if(!words||busy||document.hidden)return;
    if(follow&&(signal.aborted||input.value||document.querySelector("dialog[open]")||words.length>input.maxLength))return;
    if(confirmation){
      if(confirmation.consent!==interpreter.ticket())return;
      key=confirmation.id;
    }
    if(follow||!key)key=(!follow&&input.dataset.pending)||Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
    const requestId=key;
    const memory=wake?conversation:manual;
    const consent=field==="words"?interpreter.ticket():"";
    const text=field==="words"&&!consent?memory.resolve(words):words;
    const voice=field==="words"&&(dictated||!!follow);
    const canSpeak=()=>voice&&spoken.checked&&!document.hidden&&!signal?.aborted;
    const go=form.querySelector("button.primary");
    go.disabled=true;
    return act(async()=>{
      let result;
      const generate=async text=>{
        clear();
        memory.clear();
        const out=await creator.create(text,signal);
        if(quick&&out.kind)gotResult(signal,out.kind);
        if(canSpeak())readAloud(out.message,false,signal);
        return out.kind;
      };
      if(field==="words"&&creator.visible()){
        if(creator.canSpeak())return generate(words);
        return;
      }
      const before=interpreter.applet().widgetKey;
      if(consent){
        const preview=builder.visible(),hasWidget=builder.has();
        if(quick&&!follow)input.dataset.voiceReview="true";
        const plan=confirmation||await interpreter.interpret(words,consent,signal,{
          requestId,mode:follow?"conversation":quick?"speech":"typed",wake,preview,hasWidget
        });
        if(requestId!==key)return;
        if(!plan||signal?.aborted||document.hidden||sheet.open||consent!==interpreter.ticket()){
          key="";
          if(input.dataset.voiceReview)clear();
          $("voice").textContent="Cancelled. Nothing was changed.";
          return;
        }
        if(plan.ticket&&(confirmation||plan.auto)){
          // Only acknowledge the exact, still-current proposal. The server
          // looks up its typed action and checks access again at execution.
          if(!follow)input.dataset.pending=requestId;
          if(confirmation)correction.hidden=true;
          delete input.dataset.voiceReview;
          track(requestId);
          const carry=feedback.receive();
          try{result=await api("commitAsk",{key:consent,ticket:plan.ticket,requestId});}
          catch(e){
            if(e.status){
              track(null);
              delete input.dataset.pending;
              key="";
              if(quick&&!follow)input.dataset.voiceReview="true";
            }
            throw e;
          }
          result.feedback??=carry(plan.feedback);
          track(null);
        }else result=plan;
        if(requestId===key)interpreter.remember(wake,result);
        if(result.kind==="idea"&&buildsWidgets&&before===interpreter.applet().widgetKey&&creator.canStart()&&!builder.has())
          return generate(result.text);
      }
      if(!consent&&field==="words"&&builder.resume(words)){
        if(quick)gotResult(signal,"widgetDraft");
        clear();
        const prompt="Review this preview first. Say install this widget to confirm.";
        reply(prompt);
        if(canSpeak())readAloud(prompt,false,signal);
        return "widgetDraft";
      }
      if(field==="words"&&builder.visible()&&(!consent||result.kind==="previewInstruction")){
        if(quick)clear();
        try{
          const out=await builder.run(words,result?.operation,signal);
          if(quick&&out.kind)gotResult(signal,out.kind);
          if(!quick&&key===requestId&&!out.keep)clear();
          if(out.message){
            widgetReply(out.message,out.kind);
            if(canSpeak())readAloud(out.message,false,signal);
          }
          return out.kind;
        }catch(e){
          if(canSpeak())readAloud(e.message,false,signal);
          throw e;
        }
      }
      if(!consent){
        if(!follow)input.dataset.pending=requestId;
        if(quick||field==="grocery")track(requestId);
        // Local mode and direct form controls stay available without AI.
        try{result=await api(follow?"conversation":quick?"voiceShortcut":action,{text,requestId,
          ...(quick&&localHome?{tabletSpeech:true}:{}),
          ...(field==="words"?{reviewShared:true,widgetBuilder:builder.has()?"resume":!!buildsWidgets}:{})});}
        catch(e){
          if(!(e instanceof TypeError||e.name==="TimeoutError")&&uncertain===requestId)track(null);
          if(!quick&&field==="words"&&requestId===key&&e.code==="unrecognized"){
            delete input.dataset.pending;
            key="";
            $("voice").textContent=e.message;
            input.focus();
            feedback.offer(e.feedback,$("voice"));
            return;
          }
          if(quick&&requestId===key&&e.status>=400&&e.status<500){
            clear();
            if(canSpeak())readAloud(e.message,false,signal);
          }
          throw e;
        }
        if(uncertain===requestId)track(null);
      }
      if(follow&&(signal.aborted||document.hidden||requestId!==key||document.querySelector("dialog[open]"))){
        if(requestId===key)key="";
        return;
      }
      if(quick&&requestId===key)gotResult(signal,result.kind);
      if(follow&&result.kind==="ignored"){
        key="";
        if(!consent&&!input.value&&memory.retryItem(words)){
          const message="I didn’t add anything. For another grocery, say “add” and the item.";
          reply(message);
          if(canSpeak())readAloud(message,false,signal);
          return "repeatItem";
        }
        return;
      }
      if(result.kind==="widgetDraft"||result.kind==="widgetPending"){
        if(requestId!==key||signal?.aborted||document.hidden||sheet.open)return;
        clear();
        memory.clear();
        if(result.kind==="widgetPending"){
          builder.reopen();
          const message="You have an unfinished widget. Finish it or say “Discard this widget” to start over.";
          reply(message);
          if(canSpeak())readAloud(message,false,signal);
          return "widgetDraft";
        }
        const prompt=builder.show(result,true,quick);
        if(canSpeak())readAloud(prompt,false,signal);
        return result.kind;
      }
      if(!consent&&field==="words"&&!signal?.aborted&&!document.hidden&&requestId===key)memory.remember(result);
      if(result.kind==="appointment"){
        if(requestId!==key||document.hidden||sheet.open)return;
        // The appointment form takes ownership, including when closed by X.
        if(quick)clear();
        appointment(result,message=>{
          if(requestId===key)clear();
          if(canSpeak())readAloud(message,false,signal);
        });
        feedback.offer(result.feedback,$("inside").querySelector(".appointment-help"));
        if(canSpeak())readAloud($("inside").querySelector(".appointment-help").textContent||"Review the appointment, then save it.",false,signal);
        return;
      }
      if(result.kind==="review"){
        if(requestId===key&&!document.hidden&&!document.querySelector("dialog[open]")){
          if(follow){
            input.value=words;
            dictated=true;
          }
          if(quick)input.dataset.voiceReview="true";
          if(result.needsEdit){
            // There is no action to confirm. Retrying identical words would
            // only send the same failed request as a typed command.
            delete input.dataset.pending;
            key="";
            needsEdit=true;
            primary.textContent="Edit";
          }
          if(result.draft){
            reviewShare({draft:result.draft,requestId,api,refresh,wall,done:(message,timer)=>{
              if(key===requestId)clear();
              $("voice").textContent="Request complete.";
              reply(message,false,timer);
              if(canSpeak())readAloud(message,false,signal);
            }});
            if(phone)updateShareAccess(data);
            if($("share-review").open)feedback.offer(result.feedback,$("share-count"));
            if(canSpeak()&&$("share-review").open)readAloud(result.message,false,signal);
            return;
          }
          wall.open("request",!quick);
          $("voice").dataset.review="true";
          $("voice").textContent=result.message;
          feedback.offer(result.feedback,$("voice"));
          if(result.proposal&&correction){
            const proposed=result.proposal;
            correction.dataset.proposal="true";
            correction.textContent=proposed;
            correction.hidden=false;
            correction.onclick=()=>{
              if(busy||correction.hidden||consent!==interpreter.ticket())return;
              readAloud("");
              send(false,undefined,false,"",{ticket:result.ticket,id:requestId,consent,feedback:feedback.current(result.feedback)});
            };
          }
          if(quick&&result.suggestion&&correction){
            input.dataset.suggestion=result.suggestion;
            correction.textContent="Use “"+result.suggestion+"”";
            correction.hidden=false;
            correction.onclick=()=>{
              readAloud("");
              input.value="Add "+result.suggestion+" to the shopping list";
              input.dispatchEvent(new Event("input"));
              $("voice").textContent="Check the item, then choose Go to add it.";
              go.focus();
            };
          }
          if(canSpeak())readAloud(result.message,false,signal);
        }
        return;
      }
      if(result.kind==="applet"||result.kind==="idea"){
        if(requestId!==key||document.hidden||sheet.open)return;
        if(inDemo){reply("In this demo, use Today → Widgets to try a checklist or counter.");return;}
        if(result.kind==="applet"){sendIdea(result.text);return;}
        if(follow){input.value=result.text;dictated=true;}
        if(quick)input.dataset.voiceReview="true";
        delete input.dataset.pending;
        // A wake phrase can start on any panel. Keep the reviewed words
        // visible behind the dialog, including after Edit words or Close.
        wall.open("request",false);
        previewIdea({box:dialog("Applet idea"),el,button,result,setup:buildsWidgets?creator.setup():"",
          edit:()=>{sheet.close();input.focus();},
          send:()=>act(async()=>{
            if(key!==requestId)return;
            const sent=await api("suggestWidget",{requestId,text:result.text});
            if(key!==requestId)return;
            sheet.close();
            clear();
            wall.open("rest");
            reply(sent.message);
            if(canSpeak())readAloud(sent.message,false,signal);
          })
        });
        return;
      }
      if(result.kind==="agenda"){
        offset=result.offset;mine=result.mine;
      }
      if(requestId===key)clear();
      const message=result.message||"Added to shared tasks.";
      reply(message,false,result.timer);
      const answer=$("reply").firstChild;
      if(result.kind==="list"&&result.undo){
        const undo=button("Undo addition",()=>act(async()=>{
          reply((await api("undoShopping",{requestId})).message);
        }));
        $("reply").append(" ",undo);
        setTimeout(()=>undo.remove(),45000);
      }
      if(voice&&!document.hidden&&!signal?.aborted){
        $("voice").textContent=canSpeak()&&!readAloud(message,false,signal)?"No local voice available. The answer is below.":"Request complete.";
      }
      if(result.kind==="shopping"||result.kind==="list"&&!voice&&field==="words"){
        await refresh();
        if(data?.shopping)wall.open("shopping");
      }else if(result.kind==="jobs"||result.kind==="notes"){
        await refresh();
        wall.open(result.kind);
      }else if(result.kind==="agenda")wall.open("agenda");
      else if(result.kind==="demoLight")wall.open("today");
      else if(result.kind==="weather")wall.open(["today","now"].includes(result.when)?"today":"rest");
      else if(result.kind==="timer"||result.kind==="timers")wall.open("rest");
      else if(field==="words"&&wall.current()==="request")wall.open("rest");
      if(field==="words"&&answer&&$("reply").firstChild===answer)feedback.offer(result.feedback);
      return result.kind;
    }).finally(()=>{go.disabled=false;});
  };
  form.onsubmit=e=>{
    e.preventDefault();
    if(needsEdit){input.focus();input.select();return;}
    send(false);
  };
  if(field==="words")dictation(input,$("speak"),$("voice"),(signal,wake)=>{
    dictated=true;
    if(wake)manual.clear();
    return send(true,signal,wake);
  },(words,signal,actions)=>actions?send(true,signal,true,words):readOnlyFollowUp(words,signal),()=>{conversation.clear();interpreter.endWake();});
}
submit("ask","words","command");
submit("add","task","add");
submit("groceries","grocery","addItem");
const wall=wallScreen({
  host,busy:()=>busy,renderNotes,refresh,onNavigate:feedback.clear,
  resetDate:()=>{offset=0;mine=false;refresh();}
});
const timerForm=mountTimer({api,act,busy:()=>busy,track,reply,wall});
setupDesktopDemo(wall,()=>busy||!!uncertain);
const reporter=bugReporter({api,reply,wall});
let reportsEnabled=false;
function reportEntry(){
  const draft=reporter.hasDraft();
  // A PC update can expire the page token. Let the author copy a kept
  // report without enabling any capture, submission or history access.
  $("report-bug").hidden=!reportsEnabled&&!(host&&draft);
  $("report-hint").textContent=draft?(reportsEnabled?"Continue your draft":"Review your offline draft"):"Describe a problem";
}
function updateReporter(state){
  reportsEnabled=!!state?.enabled;
  reporter.update(state);
  reportEntry();
}
$("report-bug").onclick=()=>{
  if(busy||$("report-bug").hidden||wall.current()!=="tools"||document.querySelector("dialog[open]"))return;
  wall.leaveTools();
  reporter.open();
};
$("hub-report").addEventListener("close",reportEntry);
const builder=widgetBuilder({api,act,wall,refresh,reply:widgetReply,el,button,busy:()=>busy,
  installed:id=>widgetView.open(id),demo:()=>!!data?.demo,revise:(...args)=>creator.revise(...args)});
const creator=widgetCreator({api,act,wall,builder,interpreter,busy:()=>busy,refresh,reply});
const widgetView=mountWidgets({el,button,api,act,host,wall,reply,linked:buildsWidgets&&!localHome,create(example){
  if(busy)return;
  if(builder.has()){builder.reopen();return;}
  if(!example)return;
  if($("words").value.trim()){
    wall.open("request");
    reply("Finish or clear your request before starting a widget.");
    return;
  }
  act(async()=>{
    if(example==="ai")return creator.check();
    const result=await api("widgetExample",{example});
    if(result.kind!=="widgetDraft")throw Error("Could not open the template. Try again.");
    builder.show(result,wall.current()==="widgets"&&!document.hidden);
  });
}});
// Fetch drawings only while the panel is open. A late response must not
// restore a closed, offline or revoked screen.
let noteKey=null,noteGeneration=0;
async function renderNotes(index){
  const key=index?JSON.stringify(index):null;
  if(key===noteKey)return;
  noteKey=key;
  const version=++noteGeneration,box=$("notes");
  box.replaceChildren();
  if(!index)return;
  if(!index.length){box.textContent="No notes on the wall.";return;}
  box.textContent="Opening notes…";
  try{
    const notes=await api("readNotes");
    if(version!==noteGeneration)return;
    box.replaceChildren(...notes.map(n=>{
      const item=el("article");
      if(n.text)item.append(el("p",n.text));
      if(n.strokes)item.append(drawing(n.strokes));
      const row=el("div","","line");
      row.append(el("small",n.by==="Someone"?"Household":n.by));
      if(host)row.append(button("Mark done",()=>act(async()=>{
        const done=await api("doneNote",{id:n.id,revision:n.revision});
        reply("Note cleared.");
        $("reply").append(" ",button("Undo",()=>act(async()=>{
          await api("reopenNote",done);
          reply("Note restored.");
        })));
      })));
      item.append(row);
      return item;
    }));
  }catch{
    if(version!==noteGeneration)return;
    box.textContent="Unable to open notes. Checking access…";
    noteKey=null;
  }
}

function suggestions(d){
  const has=id=>!d.applets||d.applets.some(a=>a.id===id);
  const examples=[];
  if(d.canBook)examples.push("Schedule lunch with Sam tomorrow at noon","What’s my schedule for Wednesday?");
  if(d.demoLights)examples.push("Turn on the porch light");
  if(d.weather)examples.push("What’s the weather tomorrow?","Will it rain this afternoon?");
  if(d.shopping||d.kitchen)examples.push("Add milk to the shopping list");
  if(host||d.member)examples.push("Add a task to pack the swim bag");
  if(host&&!inDemo)examples.push("Make me a gardening applet");
  if(d.kitchen&&!localHome)examples.push("Make a packing checklist with keys, wallet and phone");
  if(window.hubKitchen&&has("timer"))examples.push("Set a five minute timer");
  if(host&&has("note"))examples.push("Leave a note: Back by six");
  $("examples").parentElement.hidden=!examples.length;
  $("examples").replaceChildren(...examples.map(example=>button(example,()=>{
    $("words").value=example;
    $("words").dispatchEvent(new Event("input"));
    $("words").focus();
  })));
  if(protectedScreen&&!builder.has())$("words").placeholder=d.kitchen?"Set a timer or add a grocery":d.shopping?"Add an item to the shopping list":
    d.canBook?"Ask about the calendar":"Ask about the weather";
}
document.addEventListener("visibilitychange",()=>{
  if(!document.hidden){refresh();return;}
  widgetView.clearPainting();
  readAloud("");
  manual.clear();
  conversation.clear();
  adminGeneration++;
  // Keep an appointment in this live tab only. Never keep an invitation,
  // secret or access dialog on a backgrounded screen.
  const draft=$("inside").querySelector(".appointment");
  if(!draft){sheet.close();return;}
  if(phone){
    draft.dataset.paused="returning";
    draft.hidden=true;
    draft.inert=true;
    $("problem").textContent="Checking calendar access…";
  }
});
window.addEventListener("pagehide",()=>{widgetView.clearPainting();adminGeneration++;sheet.close();$("inside").replaceChildren();});
window.addEventListener("offline",()=>widgetView.update());
window.addEventListener("hashchange",()=>{if(host&&!busy&&location.hash.startsWith("#widget="))refresh();});
window.addEventListener("pageshow",refresh);
window.addEventListener("online",refresh);
setInterval(()=>{if(!busy&&!refreshing&&!document.hidden)refresh();},4000);
setInterval(clock,1000);
refresh();
