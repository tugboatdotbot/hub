// A report lives in this tab until the user chooses Save locally. Never put
// the text, image or recording in Ask, local storage or the reload snapshot.
import {setupReportVoice,reportScreenshot} from "./hub-report-voice.js";

const jpeg="data:image/jpeg;base64,";
const maxEncoded=240*1024/3*4;
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
function element(tag,text="",id=""){
  const node=document.createElement(tag);
  if(id)node.id=id;
  node.textContent=text;
  if(tag==="button")node.type="button";
  return node;
}

// Decode pixels locally, discard metadata and cap both edge length and the
// actual encoded size. Preview the same JPEG that will be submitted.
async function picture(source){
  const bitmap=await createImageBitmap(source);
  try{
    const canvas=element("canvas");
    const ctx=canvas.getContext("2d",{alpha:false});
    for(const edge of [1600,1200,900,640]){
      const ratio=Math.min(1,edge/Math.max(bitmap.width,bitmap.height));
      canvas.width=Math.max(1,Math.round(bitmap.width*ratio));
      canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
      ctx.fillStyle="white";
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      for(const quality of [.88,.72,.53]){
        const data=canvas.toDataURL("image/jpeg",quality);
        if(data.startsWith(jpeg)&&data.length<=maxEncoded+jpeg.length)return data;
      }
    }
    throw Error("Image too large");
  }finally{bitmap.close();}
}
function jpegBlob(data){
  if(!data.startsWith(jpeg))throw Error("Expected JPEG");
  return new Blob([Uint8Array.from(atob(data.slice(jpeg.length)),c=>c.charCodeAt(0))],{type:"image/jpeg"});
}
async function attachment(file){
  if(file.size>12*1024*1024)throw Error("Image too large");
  const header=new Uint8Array(await file.slice(0,8).arrayBuffer());
  if(![[255,216,255],[137,80,78,71,13,10,26,10]].some(bytes=>bytes.every((b,i)=>header[i]===b)))
    throw Error("Use a PNG or JPEG");
  return picture(file);
}

// Browser picker hints alone cannot guarantee a capture of this tab. Require
// the short-lived handle we exposed to this origin before reading any pixels.
async function currentTab(check,signal){
  const media=navigator.mediaDevices,handle=crypto.randomUUID();
  const video=element("video");
  video.muted=true;
  let stream,timer;
  const stop=()=>stream?.getTracks().forEach(t=>t.stop());
  media.setCaptureHandleConfig({handle,exposeOrigin:true,permittedOrigins:[location.origin]});
  try{
    stream=await media.getDisplayMedia({video:{displaySurface:"browser"},audio:false,
      preferCurrentTab:true,selfBrowserSurface:"include",surfaceSwitching:"exclude",monitorTypeSurfaces:"exclude"});
    signal.throwIfAborted();
    signal.addEventListener("abort",stop,{once:true});
    const [track]=stream.getVideoTracks();
    const verify=()=>{
      const self=track.getCaptureHandle?.();
      if(!check()||track.readyState!=="live"||track.getSettings().displaySurface!=="browser"||
         self?.handle!==handle||self.origin!==location.origin)throw Error("Choose this Hub tab");
    };
    verify();
    video.srcObject=stream;
    await Promise.race([video.play(),new Promise((_,reject)=>{timer=setTimeout(reject,4000);})]);
    verify();
    return await picture(video);
  }finally{
    clearTimeout(timer);
    signal.removeEventListener("abort",stop);
    stop();
    video.srcObject=null;
    media.setCaptureHandleConfig({});
  }
}

export function bugReporter({api,reply,wall}){
  const dialog=element("dialog","","hub-report");
  dialog.setAttribute("aria-labelledby","report-title");
  const title=element("h2","Report a bug","report-title");
  title.tabIndex=-1;
  title.autofocus=true;
  const intro=element("p","Only this home receives your report. Leave out PINs and private details.");
  const field=element("textarea","","report-text");
  field.rows=4;
  field.required=true;
  field.maxLength=800;
  field.placeholder="What did you try? What happened? What did you expect?";
  const label=element("label","What went wrong?");
  label.htmlFor=field.id;
  const dictate=element("button","Dictate","report-dictate");
  const counter=element("small");
  const speech=element("small","","report-speech");
  speech.setAttribute("role","status");
  const imageTitle=element("h3","Screenshot (optional)");
  const capture=element("button","Capture screen","report-capture");
  const attach=element("button","Attach image");
  const file=element("input");
  file.type="file";
  file.accept="image/jpeg,image/png";
  file.hidden=true;
  const hint=element("small");
  const preview=element("canvas","","report-preview");
  preview.setAttribute("role","img");
  preview.setAttribute("aria-label","Attached screenshot");
  const remove=element("button","Remove image");
  const status=element("p","","report-status");
  status.setAttribute("role","status");
  const save=element("button","Save locally","report-save");
  save.className="primary";
  const dismiss=element("button","Close");
  const abandon=element("button","Discard report");
  const form=element("div","","report-body"),confirm=element("div","");
  const keep=element("button","Keep editing"),discard=element("button","Discard");
  keep.className="primary";
  const bar=(...children)=>{
    const row=element("div");
    row.className="bar";
    row.append(...children);
    return row;
  };
  const actions=bar(save,dismiss,abandon);
  actions.id="report-actions";
  form.append(intro,label,field,bar(dictate,counter),speech,imageTitle,hint,bar(capture,attach,remove),file,preview,status);
  confirm.append(element("p","Discard this report and its image?"),bar(keep,discard));
  confirm.hidden=true;
  dialog.append(title,form,actions,confirm);
  document.body.append(dialog);

  const android=navigator.userAgent.includes("TugboatHubScreen/");
  const native=android&&navigator.userAgent.includes("HubReport/1");
  attach.hidden=android;
  const browser=!!(navigator.mediaDevices?.getDisplayMedia&&navigator.mediaDevices.setCaptureHandleConfig&&
    window.MediaStreamTrack?.prototype.getCaptureHandle);
  const voice=setupReportVoice({dialog,field,button:dictate,status:speech});
  let enabled=false,image="",requestId="",saving=false,work;
  const hasDraft=()=>!!(field.value||image);
  const available=()=>enabled&&dialog.open&&!document.hidden&&confirm.hidden;
  const safe=()=>available()&&!document.querySelector("dialog[open]:not(#hub-report)")&&
    ((wall.current()==="rest"&&document.getElementById("surface").hidden)||
     (wall.current()==="today"&&!document.getElementById("today").hidden));
  function render(){
    const active=voice.active(),pending=!!work||saving;
    dialog.toggleAttribute("data-draft",hasDraft());
    counter.textContent=field.value.length+" / 800";
    field.readOnly=saving;
    dictate.inert=pending||!available();
    save.disabled=!available()||pending||active||!field.value.trim()||field.value.length>field.maxLength;
    dismiss.disabled=saving;
    dismiss.textContent=hasDraft()?"Keep draft":"Close";
    abandon.hidden=!hasDraft();
    abandon.disabled=saving;
    preview.hidden=remove.hidden=!image;
    capture.hidden=!(android?native:browser)||!safe();
    capture.disabled=attach.disabled=remove.disabled=!available()||pending||active;
    hint.textContent=image?"Check for private details before saving.":capture.hidden?
      (android?"Screen capture is unavailable here. You can save just the text.":"Attach a JPEG or PNG without private details, or skip this step."):
      native?"Capture the Hub screen behind this report.":"Choose this Hub tab in the browser picker.";
  }
  function stop(){
    if(work)status.textContent="Image selection stopped. Your draft is unchanged.";
    work?.abort();
    work=undefined;
    dialog.classList.remove("report-capturing");
    voice.stop();
  }
  function reset(){
    stop();
    field.value=image=requestId=status.textContent=speech.textContent="";
    preview.width=preview.height=0;
    saving=false;
    render();
  }
  function askDiscard(){
    if(saving)return;
    stop();
    if(!hasDraft()){dialog.close();return;}
    form.hidden=actions.hidden=true;
    confirm.hidden=false;
    keep.focus();
  }
  keep.onclick=()=>{
    confirm.hidden=true;
    form.hidden=actions.hidden=false;
    render();
    field.focus();
  };
  discard.onclick=()=>{reset();dialog.close();};
  dismiss.onclick=()=>{if(!saving)dialog.close();};
  abandon.onclick=askDiscard;
  dialog.oncancel=e=>{
    e.preventDefault();
    if(confirm.hidden)askDiscard();else keep.click();
  };
  dialog.onclose=()=>{stop();render();};
  field.oninput=()=>{status.textContent="";render();};
  new MutationObserver(render).observe(speech,{childList:true,subtree:true,characterData:true});
  remove.onclick=()=>{
    image=status.textContent="";
    preview.width=preview.height=0;
    render();
  };
  async function choose(source){
    if(!available()||work||saving||voice.active()||(!source&&!safe()))return;
    const control=work=new AbortController();
    const valid=()=>!control.signal.aborted&&available();
    const check=()=>valid()&&safe()&&getComputedStyle(dialog).opacity==="0";
    render();
    status.textContent="Preparing image…";
    try{
      let data;
      if(source)data=await attachment(source);
      else{
        dialog.classList.add("report-capturing");
        if(!check())throw Error("Capture unavailable");
        if(native){
          await nextFrame();
          await nextFrame();
          if(!check())throw Error("Capture no longer available");
          const screenshot=await reportScreenshot();
          if(!check())throw Error("Capture no longer available");
          data=await picture(jpegBlob(screenshot));
        }else data=await currentTab(check,control.signal);
        if(!check())throw Error("Capture no longer available");
      }
      if(!valid())return;
      const frame=await createImageBitmap(jpegBlob(data));
      try{
        if(!valid())return;
        preview.width=frame.width;
        preview.height=frame.height;
        preview.getContext("2d").drawImage(frame,0,0);
        image=data;
        status.textContent="Image attached. Review it before saving.";
      }finally{frame.close();}
    }catch{
      if(valid())status.textContent=source?"Choose a JPEG or PNG up to 12 MB.":
        "Screen not captured. Try again, attach an image or save just the text.";
    }finally{
      if(work===control){
        work=undefined;
        dialog.classList.remove("report-capturing");
        render();
        status.scrollIntoView({block:"nearest"});
      }
    }
  }
  capture.onclick=()=>choose();
  attach.onclick=()=>file.click();
  file.onchange=()=>{
    const selected=file.files[0];
    file.value="";
    if(selected)choose(selected);
  };
  save.onclick=async()=>{
    render();
    if(save.disabled)return;
    voice.stop();
    saving=true;
    render();
    status.textContent="Saving in this home…";
    requestId||=crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
    const params={requestId,text:field.value.trim()};
    if(image)params.image=image;
    try{
      const result=await api("feedbackReport",params);
      if(requestId!==params.requestId)return;
      if(result?.reported!==true||!result.id)throw Error();
      reset();
      dialog.close();
      reply("Bug report saved in this home.");
    }catch(error){
      if(requestId!==params.requestId)return;
      saving=false;
      if(error.status===409&&/already saved/i.test(error.message)){
        requestId="";
        status.textContent="The earlier report was saved. Choose Save locally again to save your edits as a new report.";
      }else status.textContent="Save wasn’t confirmed. Your draft is here. Check the connection and try again.";
      render();
      status.scrollIntoView({block:"nearest"});
    }
  };
  function update(state){
    const wasEnabled=enabled;
    enabled=state?.enabled===true;
    if(state?.enabled===false){
      if(dialog.open)dialog.close();
      if(hasDraft()||saving||work)reset();
    }else if(!enabled&&dialog.open&&wasEnabled){
      stop();
      status.textContent="Offline. Your draft stays in this tab.";
    }else if(enabled&&!wasEnabled&&(dialog.open||hasDraft())&&!saving){
      status.textContent="Back online. Review your draft before saving.";
    }
    render();
  }
  function open(){
    if((!enabled&&!hasDraft())||document.hidden||document.querySelector("dialog[open]"))return;
    if(!enabled)status.textContent="Offline. Copy your text before discarding the report or refreshing.";
    confirm.hidden=true;
    form.hidden=actions.hidden=false;
    dialog.showModal();
    render();
    dialog.scrollTop=form.scrollTop=0;
  }
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden)stop();
    render();
  });
  window.addEventListener("pagehide",stop);
  window.addEventListener("beforeunload",event=>{
    if(hasDraft()){event.preventDefault();event.returnValue=true;}
  });
  return {open,update,hasDraft};
}
