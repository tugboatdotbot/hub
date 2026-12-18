// This bridge is only for an update on the device running the home. A linked
// screen can keep editing until it is idle. Never carry a PIN, a recording,
// settings, an approval dialog or a command to execute across a reload.
const $=id=>document.getElementById(id);
const slot="hub.update.drafts";
const fields=["grocery","task","words"];
// Widget previews depend on a live token. Ideas and edits never enter snapshot().
const widget=()=>!!$("widget-idea").value||!$("widget-draft").hidden;
const edited=()=>widget()||$("duration").hasAttribute("data-draft")||fields.some(id=>$(id).value);
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const encode=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
const importKey=key=>crypto.subtle.importKey("raw",decode(key),"AES-GCM",false,["encrypt","decrypt"]);

export function dashboardUpdate({host,busy,current}){
  const notice=$("new-build"),note=$("update-note"),keep=$("keep-drafts");
  let reloading=false,expired=false,scope,key,compatible=false,recover=host,storageFailed=false;
  const report=()=>!!$("hub-report")?.hasAttribute("data-draft");
  const occupied=()=>busy()||document.hidden||report()||document.querySelector("dialog[open]")||
    $("speak").getAttribute("aria-pressed")==="true"||$("wake").getAttribute("aria-pressed")==="true"||window.hubVoice?.busy?.();
  function waitingFor(){
    if(document.querySelector("dialog[open]"))return "Close the open dialog when you’re ready to refresh.";
    if(document.body.dataset.voicePhase==="wake"||$("wake").getAttribute("aria-pressed")==="true"){
      return navigator.userAgent.includes("HubPainting/1")?
        "Hands-free listening is on. To refresh, open Menu → Check voice, then Done.":
        "Hands-free listening is on. Choose Stop listening to refresh.";
    }
    if($("speak").getAttribute("aria-pressed")==="true"||window.hubVoice?.busy?.())
      return "Waiting for voice to finish before refreshing.";
    if(document.activeElement?.matches("input,textarea,[contenteditable=true]"))return "Tap outside the field to refresh.";
    return "Waiting to refresh.";
  }
  function check(res){
    if(reloading)return;
    const build=res.headers.get("X-Hub-Build");
    if(!build||!window.HUB_BUILD)return;
    const fresh=res.headers.get("X-Hub-Draft-Key");
    const target=res.headers.get("X-Hub-Draft-Scope");
    if(host&&res.ok&&fresh&&target){key=fresh;scope=target;}
    // This can also happen when rolling back to the same build after a
    // short-lived upgrade. The previous page token is still invalid.
    expired=host&&res.status===403;
    compatible=!!(expired&&key&&scope===target&&crypto.subtle);
    const changed=expired||build!==window.HUB_BUILD;
    notice.hidden=!changed;
    if(!changed)return;
    const draft=edited();
    keep.hidden=report()||widget()||!compatible||!draft;
    note.textContent=report()&&expired?"Hub updated. Open More → Report a bug and copy your draft before refreshing.":
      report()?"Hub updated. Finish your bug report in More before refreshing.":
      widget()&&expired?"Hub updated. Copy your widget changes before discarding the preview to refresh.":
      !draft?"Hub updated. "+waitingFor():
      storageFailed?"This browser couldn’t keep your drafts. Copy them before reloading.":
      !expired?"Hub changed. Finish your draft to refresh.":
      compatible?"Hub updated. Keep unsent drafts in this tab. Nothing will be sent.":
      "Hub changed. Copy your drafts before clearing them to reload.";
    if(expired&&$("sheet").open&&$("sheet").hasAttribute("data-owner"))$("sheet").close();
    if(draft||occupied()||document.activeElement?.matches("input,textarea,[contenteditable=true]"))return;
    reloading=true;
    location.reload();
  }
  function snapshot(at=Date.now()){
    return JSON.stringify({at,page:current(),
      fields:fields.map(id=>({value:$(id).value,id:$(id).dataset.pending})),
      timer:$("duration").hasAttribute("data-draft")?{
        minutes:$("minutes").value,seconds:$("seconds").value,label:$("timer-name").value,id:$("duration").dataset.pending
      }:null});
  }
  keep.onclick=async()=>{
    if(widget()||report())return;
    if(!compatible||occupied()||reloading){
      note.textContent="Finish the current action or stop speaking, then try again.";
      return;
    }
    const at=Date.now(),body=snapshot(at);
    keep.disabled=true;
    try{
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const data=await crypto.subtle.encrypt({name:"AES-GCM",iv},await importKey(key),new TextEncoder().encode(body));
      if(!compatible||widget()||occupied()||body!==snapshot(at))return;
      sessionStorage.setItem(slot,JSON.stringify({iv:encode(iv),data:encode(data)}));
      reloading=true;
      location.reload();
    }catch{
      storageFailed=true;
      note.textContent="This browser couldn’t keep your drafts. Copy them before reloading.";
    }finally{keep.disabled=false;}
  };
  async function resume(wall,timerForm,reply){
    if(!recover||!key)return;
    recover=false;
    let stored;
    try{
      stored=sessionStorage.getItem(slot);
      if(!stored)return;
      sessionStorage.removeItem(slot);
      const {data,iv}=JSON.parse(stored);
      const clear=await crypto.subtle.decrypt({name:"AES-GCM",iv:decode(iv)},await importKey(key),decode(data));
      const draft=JSON.parse(new TextDecoder().decode(clear));
      const age=Date.now()-draft.at;
      if(!(age>=0&&age<=60000)){
        reply("The draft expired. Nothing was sent.",true);
        return;
      }
      if(edited()||busy())return;
      for(const [i,id] of fields.entries()){
        const field=$(id),entry=draft.fields[i];
        if(!entry.value||id==="grocery"&&$("open-shopping").hidden||id==="task"&&$("open-jobs").hidden)continue;
        field.value=entry.value;
        field.dispatchEvent(new Event("input"));
        if(entry.id)field.dataset.pending=entry.id;
      }
      if(draft.timer&&!$("open-timer").hidden)timerForm.restore(draft.timer);
      if(["shopping","request","timer","jobs","today"].includes(draft.page))wall.open(draft.page,false);
      reply("Hub updated. Check your drafts before sending.");
    }catch{
      if(stored)reply("This tab couldn’t restore its drafts. Nothing was sent.",true);
    }
  }
  return {check,resume,expired:()=>expired,needsKey:()=>!key};
}
