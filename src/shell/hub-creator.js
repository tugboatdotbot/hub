// Linked kitchen screens only. A description creates a private preview on
// the PC. The tablet never sends a recipe, an installation or a PIN here.
const $=id=>document.getElementById(id);
export function widgetCreator({api,act,wall,builder,interpreter,busy,refresh,reply}){
  const box=$("widget-create"),field=$("widget-idea"),words=$("words");
  const state=$("widget-status"),submit=$("widget-submit"),again=$("widget-check");
  const progress=$("interpret-working"),cancel=$("interpret-cancel");
  const visible=()=>!box.hidden&&wall.current()==="request";
  const allowed=()=>!!interpreter.applet().widgetKey&&!interpreter.applet().paused;
  let active,ready=false,session=0;

  function waitForResult(signal,delay){
    return new Promise(resolve=>{
      const done=()=>{
        clearTimeout(timer);
        signal.removeEventListener("abort",done);
        resolve();
      };
      const timer=setTimeout(done,delay);
      signal.addEventListener("abort",done,{once:true});
      if(signal.aborted)done();
    });
  }
  function message(){
    const {key,widgetKey,paused}=interpreter.applet();
    if(paused)return "Applet creation is paused. On the home PC, open Today → Widgets → Create with AI and choose Use ChatGPT.";
    if(!key)return "On the home PC, open More → Voice and turn on ChatGPT for Ask. In More → Access, allow ChatGPT for Ask and for applets on this screen.";
    if(!widgetKey)return "On the home PC, open More → Access. Choose Allow ChatGPT for applets for this screen.";
    return "";
  }
  function paint(text,enabled=false){
    ready=enabled;
    state.textContent=text;
    field.parentElement.hidden=!enabled&&!field.value;
    submit.hidden=!enabled;
    again.hidden=enabled;
    submit.disabled=!field.value.trim();
    if(visible())words.readOnly=!enabled||!!field.value.trim();
  }
  function leave(){
    active?.abort();
    if(!box.hidden){
      box.dataset.session=String(++session);
      box.hidden=true;
      words.readOnly=false;
      ready=false;
    }
  }
  function open(){
    box.dataset.session=String(++session);
    box.hidden=false;
    wall.open("request",false);
    $("heading").textContent="Create with AI";
  }
  function update(){
    active?.abort();
    if(visible())paint(message()||"Access changed. Check again before creating a preview.");
  }
  words.addEventListener("hub:leave",leave);
  words.addEventListener("hub:applet-access",update);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)active?.abort();});
  window.addEventListener("pagehide",()=>active?.abort());

  async function check(){
    open();
    const issue=message();
    if(issue){paint(issue);return;}
    again.disabled=true;
    paint("Checking ChatGPT on the home PC…");
    again.hidden=true;
    const control=active=new AbortController();
    try{
      const {key,widgetKey}=interpreter.applet();
      await api("widgetAIStatus",{key,widgetKey},undefined,control.signal);
      if(!control.signal.aborted&&visible())paint("Signed in on the home PC. Describe a checklist, counter or briefing. Include days and a time for a reminder on the painting.",true);
    }catch(e){
      if(visible())paint(message()||(e.status?e.message:"Check the home PC connection, then try again."));
    }finally{
      again.disabled=false;
      if(active===control)active=null;
    }
  }

  async function generate(text,token,signal){
    const {key,widgetKey}=interpreter.applet();
    const issue=message();
    if(issue)throw Error(issue);
    const control=active=new AbortController();
    const stop=()=>control.abort();
    const auth={key,widgetKey};
    const send=(action,p)=>api(action,{...auth,...p},undefined,control.signal);
    // The Android bridge drops an aborted response locally. Give the PC a
    // way to stop the request even before it returns the generation ID.
    const cancelId=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
    let id;
    const label=progress.querySelector("span"),before=label.textContent;
    label.textContent=token?"Revising with ChatGPT…":"Creating a preview with ChatGPT…";
    progress.hidden=false;
    cancel.addEventListener("click",stop);
    signal?.addEventListener("abort",stop,{once:true});
    words.addEventListener("input",stop);
    field.readOnly=submit.disabled=again.disabled=$("widget-back").disabled=true;
    try{
      if(signal?.aborted||document.hidden)stop();
      ({id}=await send("draftWidget",{text,token,cancelId}));
      // Never replay generation. Each poll reads only this screen's job.
      const deadline=performance.now()+98000;
      while(performance.now()<deadline){
        if(control.signal.aborted)break;
        const result=await send("widgetResult",{id,wait:true});
        if(control.signal.aborted||document.hidden||wall.current()!=="request")break;
        if(!result.pending){id=null;return result;}
        await waitForResult(control.signal,100);
      }
      throw Error("Stopped.");
    }catch(e){
      if(!id&&e.status)id=null;
      if(control.signal.aborted)throw Error(message()||"Stopped. Your words are still here.");
      if(e.code==="unsupported-idea")throw Error("Hub can’t build that applet here. Try a checklist, counter or briefing with weather, daylight or space readings.");
      if(e.status)throw e;
      throw Error("No preview received. Check the home PC connection and try again.");
    }finally{
      if(id!==null)api("cancelWidgetDraft",{...auth,id,cancelId}).catch(()=>{});
      cancel.removeEventListener("click",stop);
      signal?.removeEventListener("abort",stop);
      words.removeEventListener("input",stop);
      field.readOnly=again.disabled=$("widget-back").disabled=false;
      submit.disabled=!field.value.trim();
      progress.hidden=true;
      label.textContent=before;
      if(active===control)active=null;
    }
  }

  async function create(text,signal){
    field.value=text;
    open();
    paint("Review your preview before installing.");
    again.hidden=true;
    try{
      const result=await generate(text,undefined,signal);
      field.value="";
      leave();
      const message=builder.show(result);
      return {kind:"widgetDraft",message};
    }catch(e){
      if(visible()){
        paint(e.message,allowed()&&e.code!=="sign-in"&&e.status!==403);
        again.hidden=false;
      }
      return {message:e.message};
    }
  }
  field.oninput=()=>{
    words.readOnly=!ready||!!field.value.trim();
    submit.disabled=!field.value.trim();
  };
  box.onsubmit=e=>{
    e.preventDefault();
    if(!ready||busy()||!field.value.trim())return;
    act(async()=>{const out=await create(field.value);if(out.kind)reply(out.message);});
  };
  again.onclick=()=>act(async()=>{await refresh();if(visible())await check();});
  $("widget-back").onclick=()=>{if(!busy())wall.open("widgets",false);};
  return {check,create,visible,setup:message,canSpeak:()=>visible()&&ready&&!field.value.trim(),
    canStart:()=>allowed()&&!field.value.trim(),revise:generate};
}
