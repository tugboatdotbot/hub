import {beginTiming,playbackMarker,cancelCheck} from "./hub-timing.js";
import {record} from "./hub-record.js";
import {endsConversation,stopsListening} from "./hub-context.js";

const android=/\bTugboatHubScreen\/[123]\b/.test(navigator.userAgent);
// Preview 27's native checkbox promised read-only follow-ups. A host
// upgrade alone must never broaden what that checkbox authorized.
const kitchenTurns=!android||navigator.userAgent.includes("HubConversation/2");
let next=0;
let replyPort,tabletPlayback;
if(android)window.addEventListener("message",event=>{
  if(event.data!=="hub-replies"||!event.ports?.length)return;
  replyPort?.close();
  replyPort=event.ports[0];
  replyPort.onmessage=e=>{
    if(e.data==="started"){tabletPlayback?.();tabletPlayback=null;}
  };
});
const neural=window.HUB_NEURAL_VOICE===true&&!!window.AudioContext;
let context,playing,download,silence;
let playback=Promise.resolve();
let inputPhase="",soundPhase="";
// The tablet reads the same bounded state as the wall. A review is still
// waiting after its spoken prompt ends. Stop must clear both channels.
function phase(){return soundPhase||inputPhase||"idle";}
function stage(value,audio=false){
  if(audio)soundPhase=value;
  else inputPhase=value;
  if(document.body.dataset.voicePhase!==phase())document.body.dataset.voicePhase=phase();
}
const choices=()=>window.speechSynthesis?.getVoices().filter(v=>v.localService&&/^en\b/i.test(v.lang))||[];
function chosen(){
  return document.getElementById("reply-voice")?.value||"";
}
function preparePlayback(){
  if(!neural||!["heart","michael"].includes(chosen()))return;
  try{
    context??=new AudioContext();
    context.resume().catch(()=>{});
  }catch{}
}
function stopPlayback(){
  tabletPlayback=null;
  // A cancelled fetch can terminate the host's voice process mid-sentence.
  // The next question gets a fresh chance to warm it during capture.
  if(download)lastWarm=-Infinity;
  download?.abort();
  download=null;
  if(playing)playing.stop();
  playing=null;
  silence?.();
  silence=null;
  window.speechSynthesis?.cancel();
  stage("",true);
}
export function setupReplies(checkbox){
  const menu=document.getElementById("reply-voice");
  const test=document.getElementById("hear-voice");
  document.getElementById("stop-reply").onclick=()=>readAloud("");
  let saved="";
  const fallback=window.HUB_VOICE_FALLBACK===true&&!neural;
  checkbox.checked=android||neural||fallback;
  try{
    const setting=localStorage.getItem("hub.spoken");
    if(setting)checkbox.checked=setting==="on";
    saved=localStorage.getItem("hub.replyVoice")||"";
  }catch{}
  const display=()=>{
    const restricted=window.MEADOW_PHONE&&!window.hubKitchen;
    menu.hidden=!menu.length||(android&&restricted);
    test.hidden=menu.hidden||menu.value==="tablet"||(restricted&&["heart","michael"].includes(menu.value));
  };
  if(android&&!neural){
    if(fallback)soundStatus("PC reply voice unavailable. Using the tablet voice for replies.");
    return ()=>{};
  }
  function options(){
    const value=menu.value||saved;
    menu.replaceChildren();
    if(neural){
      menu.add(new Option(android?"Heart · Home PC":"Heart · Local","heart"));
      menu.add(new Option(android?"Michael · Home PC":"Michael · Local","michael"));
    }
    if(android)menu.add(new Option("Tablet voice","tablet"));
    else for(const v of choices())menu.add(new Option(v.name,"device:"+v.voiceURI));
    if(Array.from(menu.options).some(o=>o.value===value))menu.value=value;
    if(fallback)soundStatus(menu.length?"Reply pack unavailable. Using a local device voice.":"No local English voice available. Replies appear on screen.");
    display();
  }
  options();
  if(!android)window.speechSynthesis?.addEventListener("voiceschanged",options);
  if(android)document.addEventListener("pointerup",()=>{if(checkbox.checked)preparePlayback();});
  menu.onchange=()=>{
    readAloud("");
    display();
    if(checkbox.checked)preparePlayback();
    if(!window.HUB_PC_DEMO)try{localStorage.setItem("hub.replyVoice",menu.value);}catch{}
  };
  test.onclick=()=>{
    if(window.hubVoice?.busy()){soundStatus("Tap Stop before testing the speaker.");return;}
    preparePlayback();
    readAloud("Hello. Your kitchen speaker is ready.",true);
  };
  return display;
}
function voiceHeaders(){
  const headers={"Content-Type":"application/json"};
  if(window.MEADOW_TOKEN)headers["X-Meadow-Token"]=window.MEADOW_TOKEN;
  return headers;
}
let lastWarm=-Infinity;
function warmVoice(){
  if(!neural||!["heart","michael"].includes(chosen())||performance.now()-lastWarm<30000||
      (!window.MEADOW_TOKEN&&!window.hubKitchen))return;
  lastWarm=performance.now();
  // Do not block the microphone on a model load. Older homes can ignore this.
  fetch(window.HUB_PC_DEMO?"/demo/api/hub":"/api/hub",{method:"POST",headers:voiceHeaders(),redirect:"error",signal:AbortSignal.timeout(3000),
    body:JSON.stringify({action:"prepareReply",params:{}})}).catch(()=>{lastWarm=-Infinity;});
}
async function loadClip(text,voice,controller){
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(23000)]);
  const r=await fetch(window.HUB_PC_DEMO?"/demo/api/hub":"/api/hub",{method:"POST",headers:voiceHeaders(),signal,redirect:"error",
    body:JSON.stringify({action:"speakReply",params:{text,voice}})});
  if(!r.ok||r.headers.get("Content-Type")!=="audio/wav")throw Error("Voice unavailable");
  const clip=await context.decodeAudioData(await r.arrayBuffer());
  signal.throwIfAborted();
  return clip;
}
async function neuralReply(words,voice,controller){
  // One clip playing, at most one being prepared. Every request goes
  // through the normal screen permissions. Never replay a partial answer.
  const sentences=(words.length>55||words.includes("°"))&&Intl.Segmenter?
    Array.from(new Intl.Segmenter("en",{granularity:"sentence"}).segment(words),s=>s.segment.trim()):[words];
  // Keep a percentage and its time together, without waiting through the
  // whole forecast for the model to pronounce the numbers.
  const phrases=sentences.flatMap(s=>{
    const match=/^(.*chance of precipitation) (peaks at \d+%.*)$/i.exec(s);
    return match?[match[1],match[2]]:[s];
  });
  const parts=phrases.length>6?[...phrases.slice(0,5),phrases.slice(5).join(" ")]:phrases;
  const fetchPart=i=>loadClip(parts[i],voice,controller).then(clip=>({clip}),error=>({error}));
  let next=fetchPart(0);
  for(let i=0;i<parts.length;i++){
    const {clip,error}=await next;
    if(document.hidden||controller!==download||controller.signal.aborted)return;
    if(error||context.state!=="running")throw error||Error("Playback unavailable");
    const source=playing=context.createBufferSource();
    source.buffer=clip;
    source.connect(context.destination);
    try{
      const ended=new Promise(resolve=>{source.onended=resolve;});
      // Some voices prepend a few hundred ms of silence. Keep 60 ms
      // ahead of the first quiet consonant. Leave sentence joins intact.
      const samples=i===0&&clip.getChannelData?.(0);
      const onset=samples?samples.findIndex(x=>Math.abs(x)>.0015):-1;
      const skip=onset>0?Math.min(.45,Math.max(0,onset/clip.sampleRate-.06)):0;
      source.start(0,skip);
      if(i===0)controller.mark?.();
      controller.started=true;
      stage("speaking",true);
      soundStatus("Speaking…");
      if(i+1<parts.length)next=fetchPart(i+1);
      await ended;
    }finally{
      source.disconnect();
      if(playing===source)playing=null;
    }
  }
}
function soundStatus(text){
  const status=document.getElementById("reply-state");
  if(status)status.textContent=text;
}
function sendToTablet(words,mark){
  if(!replyPort)return false;
  try{tabletPlayback=mark;replyPort.postMessage(words);return true;}
  catch{return false;}
}
export function readAloud(text,preview=false,signal) {
  const mark=playbackMarker(signal);
  const words=text.trim().replace(/\s+/g," ").slice(0,360);
  const voice=chosen();
  stopPlayback();
  soundStatus("");
  if(!words){
    if(android)sendToTablet("");
    return true;
  }
  // The Android toolbar cannot unlock a Web Audio context on the page.
  // Use the offline device voice until a touch enables local PC playback.
  const pcVoice=neural&&(voice==="heart"||voice==="michael");
  if(pcVoice&&navigator.userAgent.includes("TugboatHubScreen/3"))preparePlayback();
  if(android&&(!pcVoice||!window.hubKitchen||(!preview&&context?.state!=="running"&&!navigator.userAgent.includes("TugboatHubScreen/3")))){
    if(pcVoice&&window.hubKitchen)soundStatus("Using the tablet for replies. Tap Hear voice to enable the PC reply voice.");
    return sendToTablet(words,mark);
  }
  if(pcVoice){
    preparePlayback();
    const controller=download=new AbortController();
    controller.mark=mark;
    const current=()=>controller===download&&!controller.signal.aborted&&!document.hidden;
    stage("preparing",true);
    soundStatus("Preparing voice on the home computer…");
    playback=neuralReply(words,voice,controller).then(()=>{
      if(!current())return false;
      soundStatus(preview?"Sound test finished. If it was quiet, check media volume.":"");
      return true;
    }).catch(()=>{
      if(!current())return false;
      lastWarm=-Infinity;
      if(controller.started){soundStatus("Voice interrupted. The answer is on screen.");return false;}
      const native=android&&!preview&&sendToTablet(words,mark);
      const device=!android&&!preview&&choices()[0];
      if(device&&speakOnDevice(words,device,mark)){
        soundStatus("PC reply voice unavailable. Using a local device voice.");
        return playback;
      }
      soundStatus(native?"PC reply voice unavailable. Using the tablet voice for replies.":"Couldn’t play the PC voice. Check the connection and try Hear voice.");
      return native;
    }).finally(()=>{
      if(controller===download){download=null;if(!silence)stage("",true);}
    });
    return true;
  }
  const device=choices().find(v=>"device:"+v.voiceURI===voice);
  if(!device){
    soundStatus("No local English voice available. Replies appear on screen.");
    return false;
  }
  return speakOnDevice(words,device,mark);
}
function speakOnDevice(words,device,mark){
  const line=new SpeechSynthesisUtterance(words);
  line.voice=device;
  if(mark)line.onstart=()=>{if(silence===line.onend)mark();};
  stage("speaking",true);
  playback=new Promise(resolve=>{
    silence=line.onend=line.onerror=event=>{
      if(silence===line.onend){silence=null;stage("",true);}
      resolve(event?.type==="end");
    };
    window.speechSynthesis.speak(line);
  });
  return true;
}

function microphoneIssue(error){
  switch(error){
    case "not-allowed":
    case "NotAllowedError":
    case "SecurityError":
      return "Microphone permission is off. Allow it in this site’s settings, then try again or type.";
    case "NotFoundError":
    case "audio-capture":
      return "No microphone found. Check the input device or type your request.";
    case "NotReadableError":
      return "Can’t open the microphone. Close other recording apps, then try again or type.";
    case "service-not-allowed":
      return "Browser speech is blocked. Type your request or set up speech on the home computer.";
    case "network":
      return "The browser speech service is unavailable. Check the connection or type your request.";
  }
}

// One utterance. The local path never switches to a hosted provider on error.
// Only the empty Hub field can request an automatic timer or shopping addition.
export function dictation(field, button, hint, onWords, onFollow, forget=()=>{}) {
  const local=window.HUB_LOCAL_SPEECH===true;
  const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  const canRecord=window.isSecureContext && navigator.mediaDevices?.getUserMedia && window.AudioWorkletNode;
  let active,inserting=false,responding,paused=false,handsFree,offer=false,stopRequested=false;
  const help=onWords?"Simple timers and shopping additions run immediately. Review other requests before saving.":"Review the draft before sending.";
  const source=window.HUB_TABLET_HOME?"Speech stays on this tablet.":
    local?(window.MEADOW_PHONE?"Audio goes to your home PC for recognition.":"Speech stays on this PC."):
    android?"Android may process audio online.":"Your browser may process audio online.";
  const guide=android?"Menu → Listen for Hey Tugboat":"More → Hey Tugboat";
  const idle=(onWords?"Tap Speak and ask directly. ":"")+source+" "+help;
  hint.setAttribute("role","status");
  button.type="button";
  button.textContent="Speak";
  button.hidden=android;
  if(window.HUB_VOICE_LOCKED){
    button.hidden=true;
    hint.textContent="Voice is off. Set up local speech on the home PC and restart Hub. See More for details. Typing still works.";
    return;
  }
  if(!android && (local?!canRecord:!window.isSecureContext||!Recognition)){
    button.hidden=true;
    hint.textContent=local?"For home speech, use the Android app or this computer.":"Type or use the keyboard microphone.";
    return;
  }
  hint.textContent=idle;
  if(onWords&&local&&(android||window.MEADOW_TOKEN)){
    const tip=document.getElementById("voice-tip");
    tip.textContent="For hands-free use, choose "+guide+".";
    tip.hidden=false;
  }
  field.addEventListener("input",()=>{
    if(!inserting&&!active&&onWords)hint.textContent=idle;
    if(!active&&inputPhase==="review")stage("");
    paused=false;
  });
  function stop(message) {
    const previous=active;
    active=null;
    if(previous){
      clearTimeout(previous.timer);
      previous.control.abort();
      try{previous.recognition?.abort();}catch{}
      window.removeEventListener("pagehide",cancel);
      document.removeEventListener("visibilitychange",cancel);
      window.removeEventListener("hashchange",cancel);
      field.removeEventListener("input",cancel);
      field.form?.removeEventListener("submit",cancel);
    }
    button.textContent="Speak";
    button.setAttribute("aria-pressed","false");
    stage("");
    hint.textContent=message||idle;
  }
  function endConversation(){
    offer=false;
    forget();
  }
  function cancel(){
    paused=false;
    endConversation();
    if(android){
      responding?.abort();
      responding=null;
      readAloud("");
    }
    stop("Stopped. "+idle);
  }
  // A tablet can finish a turn after the user opened or left the creator.
  // Check before sending audio and again when recognition returns.
  const creatorSession=()=>document.getElementById("widget-create")?.dataset.session;
  const acceptsTurn=()=>field.isConnected&&!field.disabled&&!field.readOnly&&!document.querySelector("#hub-report[open]")&&
    active.creator===creatorSession()&&
    active.widget===document.querySelector("#request:not([hidden]) #widget-draft")?.dataset.token;
  function start(wake=false,follow=false){
    if(active){cancel();return 0;}
    if(responding)return 0;
    stopRequested=false;
    follow=!!(wake&&follow&&offer&&onFollow);
    if(!follow)forget();
    offer=false;
    const modal=document.querySelector("dialog[open]");
    const draft=!wake&&modal?.querySelector(".appointment");
    if(!field.isConnected||document.hidden||field.disabled||field.readOnly||(modal&&(!draft?.correct||draft.inert)))return 0;
    if(wake&&field.value.trim())return 0;
    const retry=!!field.dataset.voiceReview;
    if(onWords&&!draft&&field.value.trim()&&!retry&&field.closest("[hidden]")){
      field.dispatchEvent(new Event("hub:review"));
      hint.textContent="Finish or clear this draft before asking something new.";
      return 0;
    }
    const control=new AbortController();
    cancelCheck();
    const session=active={id:++next,control,before:field.value,wake,follow,retry,draft,revision:draft&&Array.from(draft.elements,e=>e.value).join("\n"),
      creator:creatorSession(),widget:document.querySelector("#request:not([hidden]) #widget-draft")?.dataset.token};
    if(!wake)readAloud("");
    if(document.getElementById("read-replies")?.checked){
      preparePlayback();
      if(!wake)warmVoice();
    }
    button.textContent="Stop";
    button.setAttribute("aria-pressed","true");
    stage(follow?"follow":wake?"wake":"listening");
    hint.textContent=follow?"Listening… No name needed.":wake?"Listening for “Hey Tugboat”…":"Listening… Pause when you’re done.";
    window.addEventListener("pagehide",cancel);
    document.addEventListener("visibilitychange",cancel);
    window.addEventListener("hashchange",cancel);
    field.addEventListener("input",cancel);
    field.form?.addEventListener("submit",cancel);
    session.timer=setTimeout(()=>fail(session.id,"Stopped. Please try again."),wake&&!android?15*60*1000:24000);
    return session.id;
  }
  function fail(id,message) {
    if(!active||active.id!==id)return;
    // Android restarts a quiet hands-free window after 100 ms. End this
    // turn normally without flashing a failure between recording windows.
    const quiet=android&&active.wake&&message==="No speech detected.";
    endConversation();
    stop(quiet?undefined:message);
  }
  // The next window belongs to the recorder, after the last spoken word.
  // A cancelled response must never arm the mic or clear a newer turn.
  async function finishReply(turn,kind,wake,previous){
    const finished=(!wake&&!android)||turn.signal.aborted||playback===previous||await playback;
    if(responding!==turn)return;
    const eligible=["time","date","weather","timers","timer","demoLight","repeatItem","widgetDraft","widgetInstalled"].includes(kind)||
      (["list","help"].includes(kind)&&(kitchenTurns||navigator.userAgent.includes("HubConversation/1")));
    if(wake&&eligible&&finished&&!turn.signal.aborted&&!paused&&!document.hidden&&!field.value.trim()&&
      !document.querySelector("dialog[open]"))
      offer=true;
    else endConversation();
  }
  async function answer(wake,task,timing){
    // Wait for the command, its screen update and all spoken feedback
    // before arming either recorder again. Pause on an editable review.
    const turn=responding=new AbortController(),previous=playback;
    beginTiming(turn.signal,timing);
    stage("thinking");
    try{
      const kind=await task(turn.signal);
      if(responding!==turn||turn.signal.aborted)return false;
      stage(field.dataset.voiceReview?"review":"");
      if(field.dataset.voiceReview){
        if(wake&&(android||handsFree)){
          paused=true;
          hint.textContent+=" Hands-free paused. Close this review to listen again.";
        }else hint.textContent+=" Tap Speak to replace this request or close to discard it.";
      }
      await finishReply(turn,kind,wake,previous);
      return !field.value.trim();
    }finally{if(responding===turn)responding=null;}
  }
  function receive(id,words,localWake=false){
    if(active?.id!==id)return;
    if(!acceptsTurn())return cancel();
    const {before,wake,follow,retry,draft,revision,timing}=active;
    let text=words?.trim();
    // A nameless turn goes to a narrower route. Keep unrelated room
    // speech out of Ask, including when the request is refused.
    const name=onWords&&/^hey[, ]+tug[ -]?boat(?:[,.!?:\s-]+|$)/i.exec(text||"");
    const phrase=text?.slice(name?.[0].length)||"";
    // Only an addressed request or an opted-in turn can end the foreground
    // session. The native recorder owns the microphone on Android.
    if(wake&&(follow||name||localWake)&&stopsListening(phrase)){
      endConversation();
      if(handsFree)handsFree.end("Listening stopped.");
      else{
        stopRequested=true;
        stop(navigator.userAgent.includes("HubStop/1")?"Listening stopped.":"Tap Stop to end listening.");
      }
      return false;
    }
    if(follow&&endsConversation(phrase)){
      endConversation();
      stop();
      return true;
    }
    if(wake&&!name&&(follow||!localWake)){
      stop();
      if(!follow||!text||field.value.trim()||document.hidden||document.querySelector("dialog[open]")){
        endConversation();
        return true;
      }
      return answer(wake,signal=>onFollow(text,signal,kitchenTurns),timing);
    }
    if(name)text=text.slice(name[0].length).trim();
    if(!text){endConversation();stop("No words received. Try again.");return wake;}
    if(draft){
      stop();
      if(document.hidden||!draft.isConnected||!draft.closest("dialog[open]")||
        revision!==Array.from(draft.elements,e=>e.value).join("\n"))return;
      const message=draft.correct(text);
      if(message&&document.getElementById("read-replies")?.checked)readAloud(message);
      return;
    }
    if(!field.isConnected||before!==field.value||document.hidden||document.querySelector("dialog[open]"))return cancel();
    if(retry){
      const correction=text.toLowerCase().replace(/^(?:actually[ ,]+)?(?:i meant |use )?/,"").replace(/[.!?]+$/,"");
      if(/^(?:never ?mind|cancel(?: that)?|forget it)$/.test(correction)){
        stop();
        field.dispatchEvent(new Event("hub:discard"));
        return;
      }
      if(correction&&correction===field.dataset.suggestion){
        stop();
        document.getElementById("use-item").click();
        return;
      }
    }
    const value=retry?text:[before.trim(),text].filter(Boolean).join(" ");
    if(field.maxLength>0&&value.length>field.maxLength)return stop("Too long. Try a shorter request.");
    stop("Check the wording.");
    field.value=value;
    inserting=true;
    try{field.dispatchEvent(new Event("input",{bubbles:true}));}finally{inserting=false;}
    if((retry||!before.trim())&&onWords)return answer(wake,signal=>onWords(signal,wake),timing);
    field.dispatchEvent(new Event("hub:review"));
    field.focus();
  }
  async function recognize(session,pcm) {
    const start=performance.now();
    const headers={"Content-Type":"audio/pcm"};
    if(window.MEADOW_TOKEN)headers["X-Meadow-Token"]=window.MEADOW_TOKEN;
    try{
      const r=await fetch(window.HUB_PC_DEMO?"/demo/api/speech":"/api/speech",{method:"POST",headers,body:pcm,signal:session.control.signal,redirect:"error"});
      const out=await r.json();
      if(!r.ok||!out.ok)return {error:out.error||"Speech unavailable. Try again."};
      return {text:out.result.text,ms:performance.now()-start};
    }catch{return {error:window.HUB_TABLET_HOME?"Tablet recognition unavailable. Try again or type.":
      "Can’t reach the home PC for recognition. Reconnect or type."};}
  }
  // One local transcription at a time. No display, action, draft or
  // conversation state until the microphone confirms the end of the turn.
  function candidate(id,pcm){
    if(!local||!onWords||active?.id!==id||active.sealed||document.hidden)return;
    // One longer preview after a continuation. Never queue it behind a
    // slow decode. Both capture paths require 120 ms of new speech.
    const previous=active.early;
    if(previous&&(!previous.done||previous.renewed||pcm.byteLength<previous.pcm.byteLength+3840))return;
    if(!acceptsTurn())return cancel();
    const early=active.early={pcm,result:recognize(active,pcm),done:false,renewed:!!previous};
    early.result.then(()=>{early.done=true;});
    // Overlap loading an opted-in reply voice with recognition. No text
    // or audio in this request. Quiet listening still starts no worker.
    if(active.wake&&document.getElementById("read-replies")?.checked)warmVoice();
  }
  async function decode(id,pcm,localWake=false,quiet=1400) {
    if(active?.id!==id||active.sealed||!local||document.hidden)return;
    if(!acceptsTurn())return cancel();
    const session=active;
    session.sealed=true;
    const closed=performance.now();
    stage("transcribing");
    hint.textContent=window.HUB_TABLET_HOME?"Transcribing on this tablet…":"Transcribing on the home computer…";
    if(session.wake&&document.getElementById("read-replies")?.checked)warmVoice();
    const {early}=session;
    const same=early&&early.pcm.length===pcm.length&&pcm.every((v,i)=>v===early.pcm[i]);
    // The recognizer has one slot. Drain a superseded request before
    // decoding a continuation, even if the partial text was a valid action.
    let result=await early?.result;
    if(active!==session||document.hidden)return;
    if(!same)result=await recognize(session,pcm);
    if(active!==session||document.hidden)return;
    if(result.error)return fail(id,result.error);
    session.timing={closed,quiet,recognition:result.ms,ready:performance.now()};
    return receive(id,result.text,localWake);
  }
  // Only the Android toolbar can open the native microphone. No Java object
  // or device permissions are exposed to the page.
  if(android){
    window.hubVoice={
      local,conversation:onFollow?2:0,begin:start,fail,receive,cancel,phase,
      stopRequested:()=>stopRequested,
      canFollow:()=>offer&&!active&&!responding&&!download&&!paused&&!document.hidden&&!field.value.trim()&&!document.querySelector("dialog[open]"),
      busy:()=>!!active||!!responding||!!download||paused,
      preview:(id,encoded)=>candidate(id,Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))),
      audio:(id,encoded,gated,elapsed)=>decode(id,Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)),gated===true&&navigator.userAgent.includes("TugboatHubScreen/3"),elapsed)
    };
    return;
  }
  // The PC trial owns a single visible session. It is never restored from
  // storage. Each clip releases its tracks before transcription or playback.
  const wakeButton=document.getElementById("wake");
  if(onWords&&local&&window.MEADOW_TOKEN&&wakeButton){
    // An open report never borrows an Ask recording, including push-to-talk.
    document.addEventListener("hub:report-open",()=>{if(active&&!active.wake)cancel();});
    const info=document.getElementById("wake-info");
    const startListening=document.getElementById("wake-start");
    const followOption=document.getElementById("wake-follow");
    const preview=document.getElementById("hear-voice");
    const menu=document.getElementById("reply-voice");
    const empty=()=>!field.value.trim()&&!document.hidden&&!document.querySelector("dialog[open]");
    wakeButton.hidden=false;
    wakeButton.onclick=()=>{
      if(handsFree){
        responding?.abort();
        handsFree.end("Listening stopped.");
        readAloud("");
        return;
      }
      if(active){cancel();return;}
      if(!empty()){
        hint.textContent="Finish or clear your request before starting hands-free mode.";
        return;
      }
      followOption.checked=false;
      info.showModal();
    };
    document.getElementById("wake-cancel").onclick=()=>info.close();
    startListening.onclick=async()=>{
      info.close();
      if(handsFree||active||!empty())return;
      const followEnabled=followOption.checked;
      endConversation();
      readAloud("");
      if(document.getElementById("read-replies")?.checked)preparePlayback();
      const lifetime=new AbortController();
      const {signal}=lifetime;
      function end(message){
        if(signal.aborted)return;
        lifetime.abort();
        clearTimeout(timer);
        observer.disconnect();
        handsFree=null;
        responding?.abort();
        paused=false;
        endConversation();
        if(active)stop();
        wakeButton.textContent="Hey Tugboat";
        wakeButton.setAttribute("aria-pressed","false");
        button.disabled=preview.disabled=menu.disabled=false;
        if(message)hint.textContent=message;
      }
      const leave=()=>end("Listening stopped.");
      let report;
      const observer=new MutationObserver(()=>{
        const modal=document.querySelector("dialog[open]");
        if(!modal)return;
        if(modal.id!=="hub-report"||document.querySelector("dialog[open]:not(#hub-report)"))return leave();
        if(report)return;
        if(!active?.wake||expired||responding||paused)return leave();
        report=modal;
        talking=false;
        endConversation();
        stop("Listening paused while reporting.");
      });
      // Finish an opted-in conversation across the trial boundary, but
      // never start a fresh wake-word wait once the trial has expired.
      let expired=false, talking=false;
      const done=()=>end("Hands-free trial finished. Choose Hey Tugboat to start again.");
      const timer=setTimeout(()=>{
        expired=true;
        if(!talking)done();
      },15*60*1000);
      handsFree={end};
      window.addEventListener("pagehide",leave,{signal});
      window.addEventListener("hashchange",leave,{signal});
      document.addEventListener("visibilitychange",leave,{signal});
      document.addEventListener("input",e=>{
        if(!report?.contains(e.target)&&(e.isTrusted||e.target!==field||!inserting))leave();
      },{signal});
      field.form.addEventListener("submit",leave,{signal});
      observer.observe(document.body,{subtree:true,attributes:true,attributeFilter:["open"]});
      wakeButton.textContent="Stop listening";
      wakeButton.setAttribute("aria-pressed","true");
      button.disabled=preview.disabled=menu.disabled=true;
      try{
        while(!signal.aborted&&empty()){
          const id=start(true,followEnabled);
          if(!id)break;
          talking=active.follow;
          button.textContent="Speak";
          button.setAttribute("aria-pressed","false");
          stage("opening");
          const pcm=await record(active.control.signal,()=>{
            if(active?.id===id)stage(talking?"follow":"wake");
          },true,talking?()=>{
            if(active?.id!==id||!active.follow)return;
            talking=active.follow=false;
            endConversation();
            if(expired)return done();
            stage("wake");
            hint.textContent="Listening for “Hey Tugboat”…";
          }:undefined,pcm=>candidate(id,pcm)).catch(error=>{if(!report)throw error;});
          const repeat=!signal.aborted&&!report&&empty()&&await decode(id,pcm);
          if(report){
            // Keep the original trial timer. Stop, backgrounding or an
            // expired trial cancels the wait without starting another mic.
            if(report.open&&!signal.aborted)await new Promise(resolve=>{
              const finish=()=>{
                report.removeEventListener("close",finish);
                signal.removeEventListener("abort",finish);
                resolve();
              };
              signal.addEventListener("abort",finish);
              report.addEventListener("close",finish);
            });
            report=null;
            if(expired||signal.aborted||!empty())break;
            continue;
          }
          talking=followEnabled&&offer;
          if(expired&&!offer){done();break;}
          if(paused&&!signal.aborted){
            // No open microphone while reading. A closing X clears the
            // temporary field. Typing, Stop and leaving this tab still end it.
            await new Promise(resolve=>{
              const finish=()=>{
                field.removeEventListener("input",finish);
                signal.removeEventListener("abort",finish);
                resolve();
              };
              field.addEventListener("input",finish);
              signal.addEventListener("abort",finish);
            });
          }else if(!repeat)break;
          if(signal.aborted||!empty())break;
          await playback;
        }
      }catch(e){
        if(!signal.aborted)end(microphoneIssue(e.name)||e.message||"Listening stopped.");
      }finally{end();}
    };
  }
  button.onclick=async()=>{
    const id=start();
    if(!id)return;
    if(local){
      hint.textContent="Opening microphone…";
      stage("opening");
      try{
        const pcm=await record(active.control.signal,()=>{
          if(active?.id!==id)return;
          stage("listening");
          hint.textContent="Listening… Pause when you’re done.";
        },false,undefined,onWords?pcm=>candidate(id,pcm):undefined);
        await decode(id,pcm);
      }catch(e){fail(id,microphoneIssue(e.name)||e.message||"Please try again.");}
      return;
    }
    try{
      const recognition=active.recognition=new Recognition();
      recognition.lang="en-US";
      recognition.continuous=false;
      recognition.interimResults=false;
      recognition.onresult=e=>receive(id,e.results?.[0]?.[0]?.transcript);
      recognition.onerror=e=>fail(id,microphoneIssue(e?.error)||"Couldn’t hear that. Try again or type.");
      recognition.onend=()=>fail(id,"No words received. Try again.");
      recognition.start();
    }catch(e){fail(id,microphoneIssue(e.name)||"Speech input unavailable. Type instead.");}
  };
}

// Carry the text to this tab’s editor once. Never put it in a URL or a log.
const key="hub.applet.idea";
export function sendIdea(text) {
  sessionStorage.setItem(key,JSON.stringify({text,until:Date.now()+60000}));
  location.assign("/catalog#create");
}
export function takeIdea() {
  try {
    const raw=sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    const item=JSON.parse(raw);
    if(item?.until>Date.now() && typeof item.text==="string")return item.text.slice(0,500);
  } catch {}
  return "";
}
