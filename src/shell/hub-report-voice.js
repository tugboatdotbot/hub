// A report is always a draft. This module has no command or save path.
import {record} from "./hub-record.js";

const android=navigator.userAgent.includes("TugboatHubScreen/");
const native=android&&navigator.userAgent.includes("HubReport/1");
const jpegPrefix="data:image/jpeg;base64,";
const visible=dialog=>dialog?.open&&dialog.isConnected&&!document.hidden&&
  !document.querySelector("dialog[open]:not(#hub-report)");
let port,pending,sequence=0;
if(native)window.addEventListener("message",event=>{
  if(event.data!=="hub-report-tools"||!event.ports?.length)return;
  port?.close();
  pending?.cancel();
  port=event.ports[0];
  port.onmessage=event=>{
    let data;
    try{data=JSON.parse(event.data);}catch{return;}
    if(pending&&pending.id===data.id)pending.receive(data);
  };
  if(visible(document.getElementById("hub-report")))port.postMessage("open");
});

// The Android app confirms each request in native UI. Only final text or a
// bounded JPEG can come back. A stopped or superseded turn cannot fill a draft.
function request(action,signal,onListening){
  if(!port||pending)throw Error("Tablet controls unavailable. Try again.");
  const channel=port,id=++sequence;
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    const finish=(error,value)=>{
      if(pending?.id!==id)return;
      pending=null;
      signal.removeEventListener("abort",cancel);
      if(error)reject(error);else resolve(value);
    };
    const cancel=()=>{
      finish(Error("Stopped."));
      channel.postMessage("cancel:"+id);
    };
    pending={id,cancel,receive:data=>{
      if(data.listening){onListening?.();return;}
      finish(data.error?Error(data.error):null,data);
    }};
    signal.addEventListener("abort",cancel,{once:true});
    try{channel.postMessage(action+":"+id);}catch(error){finish(error);}
  });
}

export async function reportScreenshot(){
  if(!native)return null;
  const dialog=document.getElementById("hub-report");
  const safe=()=>visible(dialog)&&dialog.classList.contains("report-capturing")&&
    (document.getElementById("surface")?.hidden||document.getElementById("today")?.hidden===false);
  if(!safe())throw Error("Return to the painting or Today to take a screenshot.");
  const {image}=await request("capture",AbortSignal.timeout(30000));
  if(!safe()||typeof image!=="string"||image.length>jpegPrefix.length+240*1024/3*4||
      !/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]*={0,2}$/.test(image))
    throw Error("Couldn’t capture this screen.");
  return image;
}

export function setupReportVoice({dialog,field,button,status}){
  let current;
  const location=window.HUB_TABLET_HOME?"this tablet":window.MEADOW_PHONE?"the home PC":"this PC";
  const available=()=>window.HUB_LOCAL_SPEECH===true&&!window.HUB_VOICE_LOCKED&&
    (android?native:!!(window.isSecureContext&&navigator.mediaDevices?.getUserMedia&&window.AudioWorkletNode));
  const edit=()=>visible(dialog)&&field.isConnected&&!field.disabled&&!field.readOnly;
  const stop=(message="Stopped. Your text is unchanged.")=>{
    if(!current)return;
    const previous=current;
    current=null;
    previous.abort();
    button.textContent="Dictate";
    button.setAttribute("aria-pressed","false");
    status.textContent=message;
  };
  function sync(){
    if(!visible(dialog)){
      stop("");
      pending?.cancel();
      port?.postMessage("close");
      return;
    }
    port?.postMessage("open");
    document.dispatchEvent(new Event("hub:report-open"));
    button.disabled=!available();
    status.textContent=available()?"Speech is recognized on "+location+". Review the text before saving.":
      "Local dictation unavailable. Type your report.";
  }
  new MutationObserver(sync).observe(dialog,{attributes:true,attributeFilter:["open"]});
  document.addEventListener("visibilitychange",sync);
  window.addEventListener("pagehide",()=>{stop("");pending?.cancel();});
  field.addEventListener("input",()=>stop("Dictation stopped. Kept your edit."));
  if(dialog.open)sync();
  button.type="button";
  button.addEventListener("click",async()=>{
    if(current){stop();return;}
    if(!available()||!edit())return;
    const before=field.value;
    const turn=current=new AbortController();
    const signal=AbortSignal.any([turn.signal,AbortSignal.timeout(45000)]);
    const listening=()=>{status.textContent="Listening… Pause when you’re done.";};
    button.textContent="Stop";
    button.setAttribute("aria-pressed","true");
    try{
      let text;
      if(native){
        status.textContent="Confirm dictation on the tablet.";
        ({text}=await request("dictate",signal,listening));
      }else{
        status.textContent="Opening microphone…";
        const pcm=await record(signal,listening);
        if(turn!==current||!edit()||field.value!==before)return;
        status.textContent="Transcribing on "+location+"…";
        const headers={"Content-Type":"audio/pcm"};
        if(window.MEADOW_TOKEN)headers["X-Meadow-Token"]=window.MEADOW_TOKEN;
        const response=await fetch("/api/speech",{method:"POST",body:pcm,headers,redirect:"error",signal});
        if(!response.ok)throw Error();
        const out=await response.json();
        if(!out.ok)throw Error();
        text=out.result?.text;
      }
      if(turn!==current||signal.aborted||!edit()||field.value!==before)return;
      if(typeof text!=="string"||!text.trim())throw Error();
      const value=before+(before&&!/\s$/.test(before)?" ":"")+text.trim();
      if(value.length>field.maxLength){stop("Too long. Your text is unchanged. Try a shorter phrase.");return;}
      stop("Review your words before saving.");
      field.value=value;
      field.dispatchEvent(new Event("input",{bubbles:true}));
      field.focus();
    }catch(error){
      if(turn===current)stop(native&&error.message?error.message:"Couldn’t transcribe on "+location+". Try again or type.");
    }finally{if(turn===current)stop();}
  });
  return {stop:()=>{stop();pending?.cancel();},active:()=>!!current};
}
