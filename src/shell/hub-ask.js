// Only opaque continuations stay in this tab. Voice windows and deliberate
// typed/tap requests have separate context, cleared on any grant change.
const $=id=>document.getElementById(id);
export function askHelper({api,request,act,host}){
  const setting=$("interpretation"),toggle=$("interpret-toggle"),status=$("interpret-status");
  const progress=$("interpret-working"),field=$("words");
  let key="",widgetKey="",paused=false,pending,manual="",voice="";
  function endWake(){voice="";}
  function show(state){
    const on=!!state?.enabled;
    if(key!== (state?.key||"")){
      pending?.abort();
      voice=manual="";
      field.dispatchEvent(new Event("hub:interpretation-ended"));
    }
    const next=state?.widgetKey||"",pause=!!state?.widgetPaused;
    const changed=key!==(state?.key||"")||widgetKey!==next||paused!==pause;
    key=state?.key||"";
    widgetKey=next;
    paused=pause;
    if(changed)field.dispatchEvent(new Event("hub:applet-access"));
    setting.hidden=!state;
    $("interpret-current").textContent=on?"On":"Off";
    toggle.hidden=!host;
    toggle.textContent=on?"Turn off ChatGPT for Ask":"Use ChatGPT for Ask";
    status.textContent=on?host?"On · Saved on this PC. Choose kitchen screens in Access.":"On · Saved for this screen by the PC owner.":"Off. Ask works locally.";
    $("interpret-note").hidden=!on;
    $("interpret-wake").hidden=!on;
  }
  toggle.onclick=()=>act(async()=>{
    const enable=!key;
    toggle.disabled=true;
    try{
      status.textContent=enable?"Checking Codex sign-in on this PC…":"Turning off…";
      show(await request("setAskAI",{enabled:enable}));
    }catch(e){
      status.textContent=e.message;
      throw e;
    }finally{toggle.disabled=false;}
  });
  function ticket(){return key;}
  async function interpret(text,consent,signal,{requestId,mode,wake,preview=false,hasWidget=false}){
    if(!consent||consent!==key||document.hidden||signal?.aborted)return;
    const control=pending=new AbortController();
    const cancel=()=>control.abort();
    // The Android bridge cannot propagate a fetch abort to the PC. A
    // separate, grant-bound cancellation releases the interpreter promptly.
    const stopRemote=()=>{if(!host)api("cancelAsk",{key:consent,requestId}).catch(()=>{});};
    control.signal.addEventListener("abort",stopRemote,{once:true});
    const options={signal:control.signal};
    progress.hidden=false;
    $("interpret-cancel").addEventListener("click",cancel,options);
    field.addEventListener("input",cancel,options);
    field.addEventListener("hub:leave",cancel,options);
    window.addEventListener("pagehide",cancel,options);
    document.addEventListener("click",e=>{
      if(e.target.closest?.("button[data-open],#painting"))cancel();
    },options);
    document.addEventListener("visibilitychange",cancel,options);
    signal?.addEventListener("abort",cancel,{once:true});
    try{
      if(wake)manual="";
      else voice="";
      const continuation=wake?voice:manual;
      const result=await api("interpretAsk",{text,key:consent,requestId,mode,continuation,preview,hasWidget},undefined,control.signal);
      if(!control.signal.aborted&&key===consent)return result;
    }catch(e){
      if(!control.signal.aborted)return {kind:"review",needsEdit:true,feedback:e.feedback,message:e.status===403?
        "Ask access changed. Nothing ran. Check the setting on the home PC.":
        "ChatGPT didn’t answer. Nothing ran. Check the connection and try again."};
    }finally{
      signal?.removeEventListener("abort",cancel);
      control.signal.removeEventListener("abort",stopRemote);
      control.abort();
      pending=null;
      progress.hidden=true;
    }
  }
  function remember(wake,result){
    if(wake)voice=result.continuation||"";
    else manual=result.continuation||"";
  }
  return {show,ticket,interpret,remember,endWake,applet:()=>({key,widgetKey,paused})};
}
