import {painting} from "/shell/hub-painting.js";

const $=id=>document.getElementById(id);
const names={today:"Today",agenda:"Calendar",jobs:"Shared tasks",shopping:"Shopping list",widgets:"Widgets",
  timer:"Timer",request:"Ask Hub",tools:"More & settings",setup:"Set up home",notes:"Household notes",starSetup:"Stars"};
const android=navigator.userAgent.includes("TugboatHubScreen/");
const floating=navigator.userAgent.includes("HubPainting/1");
const nativeVoice=android&&navigator.userAgent.includes("TugboatHubScreen/3");

// Panels share one foreground. The forms stay mounted across updates and
// navigation so an unfinished list item, question or task never vanishes.
export function wallScreen({host,resetDate,busy,renderNotes,refresh,onNavigate}) {
  const art=painting();
  const space=$("workspace");
  let page="rest", resume, model, lastTouch=Date.now(), lastLaunchers="", replyTimeout, voiceTimeout;
  const hasDraft=()=>$("hub-report")?.hasAttribute("data-draft")||!$("widget-draft").hidden||
    $("duration").hasAttribute("data-draft")||["words","task","grocery","widget-idea"].some(id=>$(id).value.length>0);
  const recording=()=>$("speak").getAttribute("aria-pressed")==="true"||$("wake").getAttribute("aria-pressed")==="true";
  const locked=()=>busy()||document.querySelector("dialog[open]")||recording()||window.hubVoice?.busy?.();
  document.body.classList.toggle("native",floating);
  if(nativeVoice){
    $("tools").querySelectorAll("a").forEach(a=>a.hidden=true);
    $("tablet-help").hidden=false;
    $("words").placeholder="Set a timer or add a grocery";
  }
  const tablet=!!window.HUB_TABLET_HOME;
  const guide=d=>d&&!d.sample&&(host?!!d.setup:nativeVoice);
  const welcomeKey=host?"hub.welcome":tablet?"hub.welcome.tablet":"hub.welcome.linked";
  let dismissed=false;
  try{dismissed=localStorage.getItem(welcomeKey)==="later";}catch{}
  const firstVisit=d=>guide(d)&&!dismissed&&!d.timers.length&&(!host||!d.setup.town&&!d.setup.people);
  function dismissWelcome(){
    dismissed=true;
    $("welcome").hidden=true;
    try{localStorage.setItem(welcomeKey,"later");}catch{}
  }
  $("later").onclick=dismissWelcome;
  $("setup-done").onclick=()=>open("rest");
  function touch(){lastTouch=Date.now();}
  for(const event of ["pointerdown","keydown","input","wheel","touchmove"])
    document.addEventListener(event,touch,{passive:true});
  let timerFromShopping=false, setupFromTools=false, origin;
  // Keep drafts in the document that owns them. Never serialize a form or
  // screen permission into a link, history entry or another window.
  function protectDraft(){
    const draft=hasDraft();
    $("draft-links").hidden=!draft||nativeVoice;
    for(const a of document.querySelectorAll("#tools a,#setup a,#starSetup a")){
      a.target=draft||a.id==="demo-phone"?"_blank":"_self";
      a.rel="noopener";
    }
  }
  function openVoice(){
    open("tools");
    $("voice-title").focus();
    $("voice-title").scrollIntoView({block:"start"});
  }
  function settingsLink(){
    if(!model||!["#more","#voice"].includes(location.hash)||document.querySelector("dialog[open]"))return;
    const focusVoice=location.hash==="#voice";
    history.replaceState(null,"",location.pathname+location.search);
    if(focusVoice)openVoice();else open("tools");
  }
  window.addEventListener("hashchange",settingsLink);
  function open(target,focus=true){
    touch();
    if(target!=="rest"&&!Object.hasOwn(names,target))return;
    if(target==="notes"&&!model?.notes)return;
    if(target==="widgets"&&(!model||$("open-widgets").hidden))return;
    if(target==="setup"&&!guide(model))return;
    if(target==="starSetup"&&(!host||model?.setup?.people!==0))return;
    if(target==="shopping"&&!model?.shopping)return;
    if(target==="timer"&&!window.hubKitchen)return;
    if(target==="setup")dismissWelcome();
    if(target==="today"&&(model?.offset||model?.mine))resetDate();
    resume=null;
    const from=page;
    if(target!==from)onNavigate();
    if(target==="tools"&&from!=="tools"&&!(from==="setup"&&setupFromTools)){
      origin={page:from,trigger:document.activeElement,scroll:$("content").scrollTop,timerFromShopping};
    }
    setupFromTools=target==="setup"&&from==="tools";
    timerFromShopping=target==="timer"&&(from==="shopping"||from==="tools"&&origin?.timerFromShopping);
    const parent=target==="tools"&&origin?.page!=="rest"?origin?.page:setupFromTools?"tools":null;
    $("up").setAttribute("aria-label",timerFromShopping?"Back to Shopping":"Back to "+(names[parent]||"Today"));
    if(from==="request"&&target!=="request")$("words").dispatchEvent(new Event("hub:leave"));
    page=target;
    const rest=target==="rest";
    $("welcome").hidden=!rest||!firstVisit(model);
    document.body.classList.toggle("open",!rest);
    $("surface").hidden=rest;
    $("painting").setAttribute("aria-label",rest?"Open Today":"Return to painting");
    $("heading").textContent=names[target]||"";
    $("up").hidden=target==="today";
    for(const id of Object.keys(names))$(id).hidden=id!==target;
    $("tools-button").setAttribute("aria-expanded",String(target==="tools"));
    if(["tools","setup","starSetup"].includes(target))protectDraft();
    for(const b of document.querySelectorAll("#dock button"))
      b.setAttribute("aria-pressed",String(b.dataset.open===target));
    $("content").scrollTop=0;
    $("moment").hidden=true;
    showNotices();
    art.pause(!rest||space.open);
    if(focus){
      let el=target==="request"?$("words"):$("heading");
      if(rest){
        el=document.querySelector('#dock [data-open="'+from+'"]')||$("painting");
        if(from==="tools"&&!floating)el=$("tools-button");
        if(from==="widgets"&&$("wall-widget-open").offsetHeight&&!$("wall-widget").hasAttribute("data-crowded"))
          el=$("wall-widget-open");
      }
      el.focus({preventScroll:true});
    }
  }
  function leaveTools(){
    const previous=origin;
    if(!previous||previous.page==="rest")return open("rest");
    // A permission or the content of a panel may have changed while away.
    const id=previous.page;
    if($("open-"+id)?.hidden||!model)return open("today");
    open(id);
    if(page==="tools")return open("today");
    $("content").scrollTop=previous.scroll;
    if(previous.trigger?.closest("#"+id)&&previous.trigger.getClientRects().length)
      previous.trigger.focus({preventScroll:true});
  }
  function back(){
    if(document.querySelector("dialog[open]")||page==="rest")return false;
    if(page==="tools")leaveTools();
    else if(setupFromTools)open("tools");
    else open("rest");
    return true;
  }
  // Native calls carry no credentials and cannot request microphone access.
  if(floating)window.hubScreen={
    back(){
      const cancel=document.querySelector("dialog.pinpad[open] .pinpad-cancel");
      if(cancel){cancel.click();return true;}
      const dialog=document.querySelector("dialog[open]");
      if(dialog){
        // Never lose a reviewed appointment because of a system Back gesture.
        if(dialog.id==="share-review"||dialog.id==="hub-report")dialog.dispatchEvent(new Event("cancel",{cancelable:true}));
        else if(dialog===space)backInApplet();
        else if(dialog.querySelector(".appointment"))$("problem").textContent="Choose Cancel to discard this draft or review it to save.";
        else dialog.close();
        return true;
      }
      if(document.activeElement?.matches("input,textarea")){document.activeElement.blur();return true;}
      return back();
    },
    more:(toggle=false)=>{
      if(document.querySelector("dialog[open]"))return false;
      if(page==="tools"&&toggle)leaveTools();else open("tools");
      return true;
    }
  };
  $("words").addEventListener("hub:review",()=>open("request"));
  $("painting").onclick=()=>open(page==="rest"?"today":"rest");
  for(const b of document.querySelectorAll("button[data-open]"))b.onclick=()=>{
    const toggle=b.closest("#dock,#utilities")&&page===b.dataset.open;
    if(page==="tools"&&(toggle||b===$("up")&&origin?.page!=="rest"))return leaveTools();
    if(b===$("up")&&setupFromTools)return open("tools");
    open(b===$("up")&&timerFromShopping&&model?.shopping?"shopping":toggle?"rest":b.dataset.open);
  };
  document.addEventListener("keydown",event=>{
    if(event.key==="Escape"&&!event.defaultPrevented&&!event.isComposing&&back())event.preventDefault();
  });
  setInterval(()=>{
    if(page!=="rest"&&!document.hidden&&Date.now()-lastTouch>90000&&!hasDraft()&&!locked()&&
       !document.activeElement?.matches("input,select,textarea,[contenteditable=true]"))open("rest",false);
  },3000);

  // The PC can open the installed applets with their original permissions,
  // host and lifecycle. A linked screen never receives the PC launchers.
  let launcher;
  function launch(button,applet,view=""){
    if(!host||!applet||space.open||window.HUB_PC_DEMO)return;
    launcher=button;
    const frame=document.createElement("iframe");
    frame.title=applet.label;
    frame.src="/?picture=photo&hub="+encodeURIComponent(applet.id)+(view?"&view="+encodeURIComponent(view):"");
    space.replaceChildren(frame);
    space.showModal();
    art.pause(true);
  }
  for(const button of [$("pinned-list"),$("open-pinned")]){
    button.onclick=()=>launch(button,model?.applets?.find(a=>a.id==="lists"),"pinned");
  }
  $("plan-rewards").onclick=()=>launch($("plan-rewards"),model?.applets?.find(a=>a.id==="stars"),"rewards");
  function applets(list=[]){
    if(!host)return;
    const visible=list.filter(a=>!["calendar","timer"].includes(a.id));
    const key=JSON.stringify(visible);
    if(lastLaunchers===key)return;
    lastLaunchers=key;
    $("extras").hidden=!visible.length;
    $("extras").replaceChildren(...visible.map(a=>{
      const b=document.createElement("button");
      b.textContent=a.id==="lists"?"All lists":a.label;
      b.onclick=()=>a.id==="stars"&&model?.setup?.people===0?open("starSetup"):launch(b,a);
      return b;
    }));
  }
  function backInApplet(){
    space.querySelector("iframe")?.contentWindow?.postMessage("hub:back",location.origin);
  }
  space.oncancel=e=>{e.preventDefault();backInApplet();};
  window.addEventListener("message",e=>{
    if(!host||!space.open||e.origin!==location.origin||e.source!==space.querySelector("iframe")?.contentWindow)return;
    if(e.data==="hub:closed"){
      const trigger=launcher;
      launcher=null;
      space.close();
      space.replaceChildren();
      const setup=trigger===$("plan-rewards")&&page==="starSetup";
      open(trigger===$("pinned-list")?"rest":setup?"starSetup":"today",false);
      if(trigger?.isConnected&&trigger.getClientRects().length)trigger.focus();
      else $(page==="rest"?"painting":"heading").focus({preventScroll:true});
      refresh();
    }
  });
  function expireReply(){
    clearTimeout(replyTimeout);
    replyTimeout=setTimeout(()=>{
      if($("reply").contains(document.activeElement)||["preparing","speaking"].includes(document.body.dataset.voicePhase))return expireReply();
      $("reply").replaceChildren();
    },$("reply").classList.contains("error")?18000:10000);
  }
  new MutationObserver(expireReply).observe($("reply"),{childList:true});
  const voice=$("voice"), live=$("voice-live");
  const help=voice.textContent;
  const phases={
    opening:"Opening microphone…",listening:"Listening…",wake:"Listening for “Hey Tugboat”",
    follow:"Listening… No name needed",transcribing:"Transcribing at home…",
    thinking:"Thinking…",preparing:"Preparing reply…",speaking:"Speaking…"
  };
  function feedback(){
    const state=document.body.dataset.voicePhase;
    const label=phases[state];
    const message=label||voice.textContent;
    const audio=state==="preparing"||state==="speaking";
    const nativeBar=label&&navigator.userAgent.includes("HubVoice/1")&&window.hubVoice?.busy();
    clearTimeout(voiceTimeout);
    live.hidden=!!nativeBar||!message||message===help||message==="Request complete."||
      message==="Check the wording."||message==="Ready"||(page==="request"&&!audio&&state!=="thinking")||$("sheet").open;
    $("voice-label").textContent=live.hidden?"":message;
    $("stop-reply").hidden=!audio||recording();
    live.classList.toggle("active",!!label);
    if(live.hidden)return;
    if(!recording()&&!label)voiceTimeout=setTimeout(()=>{live.hidden=true;},8000);
  }
  new MutationObserver(feedback).observe(voice,{childList:true});
  new MutationObserver(feedback).observe(document.body,{attributes:true,attributeFilter:["data-voice-phase"]});
  $("wake-stop").onclick=()=>$("wake").click();
  new MutationObserver(()=>{
    const listening=$("wake").getAttribute("aria-pressed")==="true";
    $("wake-stop").hidden=!listening;
    $("speak").classList.toggle("listening",listening);
  }).observe($("wake"),{attributes:true,attributeFilter:["aria-pressed"]});

  // Opt-in brief. Never project a phone's personal filter or an event from a
  // different day. The timer tray takes precedence over everything else.
  function brief(d,next){
    const card=$("moment");
    if(!d.morning){card.hidden=true;return;}
    const time=new Date(d.t).toLocaleTimeString("en-GB",{timeZone:d.zone,hour:"2-digit",minute:"2-digit"});
    if(!next||d.light?.quiet||d.timers.length||time<"06:00"||time>="09:30"||
       d.offset||d.mine||document.hidden||page!=="rest"||locked()||hasDraft()){
      card.hidden=true;return;
    }
    if(!card.hidden&&card.dataset.day===d.today){
      card.textContent=next.time+" · "+next.title;
      return;
    }
    try{
      if(localStorage.getItem("hub.morning.day")===d.today)return;
      localStorage.setItem("hub.morning.day",d.today);
    }catch{return;}
    card.dataset.day=d.today;
    card.textContent=next.time+" · "+next.title;
    card.hidden=false;
    setTimeout(()=>{card.hidden=true;},30000);
  }
  function showNotices(){
    $("wall-widget").toggleAttribute("data-draft",!!hasDraft());
    // A single shortcut on the painting or in More. No permanent button,
    // and never project the local owner's PIN state onto a linked screen.
    const lock=$("grown-ups"), tools=page==="tools";
    const focused=lock.contains(document.activeElement);
    lock.hidden=!host||!model?.setup?.unlocked||(!tools&&page!=="rest");
    if(!lock.hidden){
      if(tools&&lock.parentNode!==$("tools"))$("tools").prepend(lock);
      if(!tools&&lock.parentNode!==$("messages"))$("messages").append(lock);
    }else if(focused)$(tools?"access":page==="rest"?"painting":"heading").focus({preventScroll:true});
    const n=model?.notes?.length||0;
    const label=n===1?"1 household note":n+" household notes";
    $("open-notes").hidden=!n;
    const quiet=page!=="rest"||!!model?.light?.quiet||!!model?.timers.length;
    $("note-alert").hidden=!n||quiet;
    const pin=host&&model?.pinnedList;
    for(const button of [$("pinned-list"),$("open-pinned")]){
      const focused=document.activeElement===button;
      button.hidden=!pin||(button.id==="pinned-list"&&quiet);
      if(focused&&button.hidden)$(page==="rest"?"painting":"heading").focus({preventScroll:true});
      const label=pin?pin.name:"";
      const count=pin?(pin.left?pin.left+" left":"All clear"):"";
      const description=pin?"Pinned list, "+label+", "+count:"";
      if(button.getAttribute("aria-label")!==description){
        button.querySelector("span").textContent=label;
        button.querySelector("strong").textContent=count;
        button.setAttribute("aria-label",description);
      }
    }
    $("note-alert").textContent=$("open-notes").textContent=n?label:"";
    renderNotes(page==="notes"?model?.notes:null);
  }
  function update(d){
    const first=!model;
    model=d;
    art.update(d.light,!!d.demoLights);
    const qty=d.shopping?.items.filter(i=>!i.done).length||0;
    $("shop").hidden=$("open-shopping").hidden=!d.shopping;
    $("badge").hidden=!qty;
    $("badge").textContent=qty>99?"99+":String(qty);
    $("summary-list").textContent=qty?qty+" to pick up":"List is empty";
    $("open-agenda").hidden=!d.canBook&&!!d.calendar;
    $("open-jobs").hidden=nativeVoice&&!d.member&&!d.display;
    $("open-timer").hidden=!window.hubKitchen||!!d.applets&&!d.applets.some(a=>a.id==="timer");
    $("shopping-timer").hidden=$("open-timer").hidden;
    const jobs=d.tasks.filter(t=>t.status!=="done").length;
    $("summary-tasks").textContent=jobs?jobs+" remaining":!host&&!d.member&&!d.display?"Needs approval":"All clear";
    const next=!d.offset&&!d.mine&&!d.calendar&&(d.events.find(e=>e.timed&&!e.over)||d.events.find(e=>!e.over));
    $("next-event").textContent=next?next.time+" · "+next.title:d.offset||d.mine?"View today":d.calendar?"View calendar":"Nothing scheduled";
    $("sample-label").hidden=!d.sample;
    $("welcome").hidden=page!=="rest"||!firstVisit(d);
    $("getting-started").hidden=!guide(d);
    if(guide(d)){
      const timer=!$("open-timer").hidden;
      $("try-shop").hidden=!d.shopping;
      $("try-timer").hidden=!timer;
      $("home-location").textContent=host?"This computer keeps your home. Set up only what you need. You can return here from More.":
        tablet?"Your home and English speech stay on this tablet. Use Menu → Back up tablet home before uninstalling.":
        "Your home lives on the computer. Keep it awake and on the same network. Manage this screen under More → Access on the computer.";
      const speak=(nativeVoice&&!window.HUB_VOICE_LOCKED)||!$("speak").hidden;
      $("try-hint").textContent=timer?(speak?"Tap Speak or type in Ask.":"Type in Ask.")+" Try “Set a timer for two minutes.”":
        nativeVoice&&!host&&!tablet?"Try “What time is it?” in Ask. For timers, allow kitchen controls on the computer. Shopping has its own permission.":
        "Open Ask and type “What time is it?”";
    }
    const needsAccess=nativeVoice&&!d.canReadNotes&&!d.canBook&&!d.shopping&&!d.kitchen&&!d.display&&!d.member&&!d.widgets?.length;
    $("awaiting").hidden=!needsAccess;
    if(needsAccess)$("awaiting").textContent="Linked as screen "+d.screen+". On the home computer, choose More → Access and select what to share.";
    $("screen-access").hidden=!nativeVoice;
    if(nativeVoice)$("tablet-help").textContent=d.demoLights?"Use Menu for voice checks and demo controls.":
      "Use Menu for hands-free listening, sleep and timer alerts.";
    if(nativeVoice)$("screen-access").textContent=d.demoLights?"Offline demo · Changes reset when you restart Hub.":window.HUB_TABLET_HOME?
      "Home on this tablet · Data stays in this app. Uninstalling the app deletes this home.":
      "Screen "+d.screen+" · Change permissions on the home computer under More → Access.";
    const w=d.weather;
    $("glance").hidden=!w;
    if(w){
      const temp=w.detail?.match(/-?\d+°C?/)?.[0];
      $("glance").textContent=w.stale?"Forecast out of date":
        [temp,w.title,!d.sample&&d.sampleWeather?"Sample":""].filter(Boolean).join(" · ");
    }
    applets(d.applets);
    if(first&&resume&&page==="rest")open(resume,false);
    else if(first&&location.hash==="#jobs"&&!$("open-jobs").hidden)open("jobs",false);
    else if(first&&page==="rest")settingsLink();
    resume=null;
    if((page==="shopping"&&!d.shopping)||(page==="timer"&&$("open-timer").hidden)||
      (page==="jobs"&&$("open-jobs").hidden)||(page==="agenda"&&$("open-agenda").hidden))open("today",false);
    if(page==="notes"&&!d.notes)open("today",false);
    if(page==="widgets"&&$("open-widgets").hidden)open("today",false);
    if(page==="starSetup"&&(d.setup?.people!==0||!d.applets?.some(a=>a.id==="stars")))open("today",false);
    showNotices();
    brief(d,next);
  }
  function disconnect(){
    $("moment").hidden=true;
    if(host)return;
    model=null;
    $("screen-access").hidden=true;
    $("getting-started").hidden=$("welcome").hidden=true;
    delete $("timers").dataset.key;
    showNotices();
    for(const id of ["next-event","summary-list","summary-tasks","summary-timer","badge","reply","glance","weather","timers","moment"])$(id).replaceChildren();
    for(const id of ["shop","open-shopping","open-agenda","open-jobs","open-timer","glance","timers"])$(id).hidden=true;
    if(!["tools","request","rest"].includes(page)){
      const previous=page;
      open("rest",false);
      resume=previous;
    }
  }
  return {open,voice:openVoice,update,disconnect,current:()=>page,leaveTools,hasDraft,
    timerStarted:()=>{if(page==="timer")open(timerFromShopping&&model?.shopping?"shopping":"rest");}};
}
