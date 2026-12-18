// The PC explicitly opts in. Only the original, directly addressed turn
// can go to the provider. Never use stored context or ambient follow-ups.
const $=id=>document.getElementById(id);
export function askHelper({api,request,act,host}){
  const setting=$("interpretation"),toggle=$("interpret-toggle"),status=$("interpret-status");
  const progress=$("interpret-working"),field=$("words");
  let key="",pending;
  function show(state){
    const on=!!state?.enabled;
    if(key&&key!==state?.key){
      pending?.abort();
      field.dispatchEvent(new Event("hub:interpretation-ended"));
    }
    key=state?.key||"";
    setting.hidden=!state;
    toggle.hidden=!host;
    toggle.textContent=on?"Turn off ChatGPT for Ask":"Use ChatGPT for Ask";
    status.textContent=on?host?"On for this PC until Hub stops. Choose individual kitchen screens in Access.":"On for this screen until the home stops. Ask the PC owner to turn it off.":"Off. Ask works locally.";
    $("interpret-note").hidden=!on;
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
  // Capture consent with the original request. A settings change while
  // local matching is in flight cannot turn an earlier phrase into consent.
  function ticket(){return key;}
  async function interpret(text,consent,signal){
    if(!consent||consent!==key||document.hidden||signal?.aborted)return;
    const control=pending=new AbortController();
    const cancel=()=>control.abort();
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
      const result=await api("interpretAsk",{text,key:consent},undefined,control.signal);
      if(!control.signal.aborted&&key===consent)return result;
    }catch(e){
      if(!control.signal.aborted)return {kind:"review",needsEdit:true,message:e.status===403?
        "ChatGPT is off for this screen. Edit your words or try a local command.":
        "ChatGPT didn’t answer. Edit your words or try a local command."};
    }finally{
      signal?.removeEventListener("abort",cancel);
      control.abort();
      pending=null;
      progress.hidden=true;
    }
  }
  return {show,ticket,interpret};
}
