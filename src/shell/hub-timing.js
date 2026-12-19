// Timing stays in this page. No transcripts, command content, recordings,
// identifiers or wall-clock timestamps survive a turn.
const rows=[], turns=new WeakMap();
let paint=()=>{},checking,activeModel,unavailable=false;
const seconds=ms=>(ms/1000).toFixed(2)+" s";
const median=values=>{
  const a=values.slice().sort((x,y)=>x-y);
  return (a[(a.length-1)>>1]+a[a.length>>1])/2;
};

export function beginTiming(signal,timing){
  if(timing&&Number.isFinite(timing.quiet)&&timing.quiet>=0&&timing.quiet<=30000)
    turns.set(signal,timing);
}

export function gotResult(signal,kind){
  const timing=turns.get(signal);
  if(!timing||timing.row||signal.aborted||document.hidden||kind==="ignored")return;
  const now=performance.now();
  const row=timing.row={
    quiet:timing.quiet,recognition:timing.recognition,
    action:now-timing.ready,result:now-timing.closed+timing.quiet,review:kind==="review"
  };
  rows.push(row);
  if(rows.length>20)rows.shift();
  paint();
}

export function playbackMarker(signal){
  const timing=turns.get(signal);
  if(!timing?.row)return;
  return ()=>{
    if(signal.aborted||document.hidden||timing.row.played!=null)return;
    timing.row.played=performance.now()-timing.closed+timing.quiet;
    paint();
  };
}

export function cancelCheck(){
  checking?.abort();
}

// A repeatable, local test for a PC with both packs. Exercise the configured
// endpoints, never the command dispatcher. Discard all audio after each run.
async function sample(signal){
  const header=window.MEADOW_TOKEN?{"X-Meadow-Token":window.MEADOW_TOKEN}:{};
  const post=(url,body,type)=>fetch(window.HUB_PC_DEMO?"/demo"+url:url,{method:"POST",signal,body,redirect:"error",
    headers:{...header,"Content-Type":type}});
  const start=performance.now();
  const clip=await post("/api/hub",JSON.stringify({action:"speakReply",
    params:{text:"Set a timer for fifty minutes.",voice:"heart"}}),"application/json");
  if(!clip.ok||clip.headers.get("Content-Type")!=="audio/wav")throw Error();
  // Hub's fixed 24 kHz mono PCM WAV to 16 kHz. Keep half a second of quiet.
  const wav=await clip.arrayBuffer();
  if(wav.byteLength<50||wav.byteLength>480044||new DataView(wav).getUint32(24,true)!==24000)throw Error();
  const input=new Int16Array(wav,44);
  const n=Math.floor(input.length/3)*2,pcm=new Int16Array(n+8000);
  for(let i=0;i<n;i+=2){
    const j=i/2*3;
    pcm[i]=(input[j]*2+input[j+1])/3;
    pcm[i+1]=(input[j+2]*2+input[j+1])/3;
  }
  const sent=performance.now();
  const response=await post("/api/speech",pcm,"audio/pcm");
  if(!response.ok)throw Error();
  const out=await response.json();
  if(!out.ok||typeof out.result?.text!=="string")throw Error();
  const match=/^set a timer for (?:50|fifty) minutes[.!?]?$/i.test(out.result.text.trim());
  return {recognition:performance.now()-sent,voice:sent-start,match};
}

// The home reports its running decoder separately from the next startup
// choice. A standalone Android home has its own built-in recognizer.
export function displayRecognition(state,kitchen,offline=false){
  const el=id=>document.getElementById(id);
  const tablet=window.HUB_TABLET_HOME===true;
  const linked=window.MEADOW_PHONE&&!tablet;
  const native=linked&&navigator.userAgent.includes("TugboatHubScreen/3");
  const panel=el("recognition");
  if(!tablet&&!state&&!offline){panel.hidden=true;unavailable=false;return;}
  panel.hidden=false;
  let title,why,next="";
  unavailable=offline||!tablet&&!state?.active;
  if(offline){
    title=tablet?"Tablet recognition unavailable":"Home PC unreachable";
    why=tablet?"Wait for the tablet home to reopen.":"Recognition needs the home PC. Reconnect to use speech.";
  }else if(tablet){
    title="Offline English (Vosk) · This tablet";
    why="This tablet runs its own home. Wake detection and requests stay here.";
  }else{
    const label=state.active||(["Off","Unavailable"].includes(state.choice)?"Recognition unavailable":state.choice+" unavailable");
    title=label+" · "+(linked?"Home PC":"This PC");
    why=state.reason;
    next=state.pending||"";
    if(state.active&&native){
      why+=" This tablet checks “Hey Tugboat” locally. Request audio goes to the home PC.";
      if(!kitchen)why+=" Allow kitchen controls on the home PC to use speech.";
    }else if(state.active&&linked)why+=" Request audio goes to the home PC.";
  }
  for(const [id,text] of [["recognition-now",title],["recognition-why",why],["recognition-next",next]]){
    if(el(id).textContent!==text)el(id).textContent=text;
  }
  el("recognition-setup").hidden=offline||tablet||linked||state.choice==="Off"||state.choice==="Custom";
  if(!offline&&state?.active&&activeModel!==state.active){
    if(activeModel){
      cancelCheck();
      rows.length=0;
      el("voice-sample").textContent="";
      el("voice-guide").hidden=true;
      paint();
    }
    activeModel=state.active;
  }
}

export function advice(recognition,voice,match,model=activeModel){
  if(!match)return "Hub didn’t hear the sample as expected. Review timer durations before starting them. Try another local model for better recognition.";
  if(recognition>2500&&model==="Fast English")return "Fast English is already active. Repeat the check when the home PC is less busy.";
  if(recognition>2500)return "Recognition is slow here. On the home PC, try Fast English in voice setup and repeat this check. Both local models keep audio at home.";
  if(voice>1400)return "Recognition is working. For faster replies, choose an offline device voice if available or turn off spoken replies.";
  return "Keep local speech. Response times look good. Try asking a question with the kitchen fan on.";
}

export function setupTiming(){
  if(window.HUB_LOCAL_SPEECH!==true||window.HUB_VOICE_LOCKED)return;
  const el=id=>document.getElementById(id);
  const button=el("voice-measure"),status=el("voice-sample"),guide=el("voice-guide");
  const tablet=window.HUB_TABLET_HOME===true;
  const enabled=()=>!unavailable&&!tablet&&window.HUB_NEURAL_VOICE===true&&!!(window.MEADOW_TOKEN||window.hubKitchen);
  let tested=false;
  el("voice-speed").hidden=false;
  const initial=()=>tablet?"Speech stays on the tablet. For more reliable numbers and groceries, use a linked home PC. Try Menu → Check voice before relying on it.":
    enabled()?"Test local recognition and reply speed with a generated phrase. The microphone stays off. No timer will start.":
      "The speed check needs recognition and a reply voice pack on the home PC.";
  function access(){
    el("voice-speed").hidden=unavailable;
    const disabled=!enabled();
    if(!status.textContent||button.hidden!==disabled)status.textContent=initial();
    button.hidden=disabled;
    if(tablet){guide.hidden=false;guide.textContent=initial();}
  }
  access();
  paint=()=>{
    const last=rows.at(-1);
    const plays=rows.filter(r=>r.played!=null);
    el("voice-forget").hidden=!last;
    el("voice-recent").textContent=last?
      rows.length+" recent "+(rows.length===1?"request":"requests")+" · "+rows.filter(r=>r.review).length+" for review. Median from last sound to result "+seconds(median(rows.map(r=>r.result)))+
      (plays.length?" · to playback "+seconds(median(plays.map(r=>r.played)))+" ("+plays.length+" spoken).":"."):"";
    el("voice-last").textContent=last?"Last request · pause "+seconds(last.quiet)+" · recognition "+seconds(last.recognition)+" · Hub "+seconds(last.action)+
      (last.played!=null?" · reply preparation "+seconds(last.played-last.result):"")+". Recognition can overlap the pause.":"";
    el("voice-advice").textContent=rows.length>=3&&!tablet?
      advice(median(rows.map(r=>r.recognition)),plays.length?median(plays.map(r=>r.played-r.result)):0,true):"";
  };
  paint();
  el("voice-forget").onclick=()=>{rows.length=0;paint();};
  async function run(){
    if(!enabled()||checking||document.hidden)return;
    if(window.hubVoice?.busy()||!["idle",undefined,""].includes(document.body.dataset.voicePhase)){
      status.textContent="Finish speaking or stop listening before running the check.";
      return;
    }
    const control=checking=new AbortController();
    button.disabled=true;
    const show=text=>{guide.hidden=false;guide.textContent=status.textContent=text;};
    show("Checking the home PC with a generated phrase. Microphone off…");
    try{
      const signal=AbortSignal.any([control.signal,AbortSignal.timeout(35000)]);
      // Separate startup from a second, warm request on the same machine.
      const first=await sample(signal);
      const warm=await sample(signal);
      signal.throwIfAborted();
      tested=true;
      show(advice(warm.recognition,warm.voice,first.match&&warm.match)+" Recognition "+seconds(warm.recognition)+
        " · voice generation "+seconds(warm.voice)+" · first run combined "+seconds(first.voice+first.recognition)+".");
    }catch{
      show(control.signal.aborted?initial():"Couldn’t complete the check. Check recognition and the reply voice pack on the home PC.");
    }finally{checking=null;button.disabled=false;}
  }
  button.onclick=run;
  const panel=el("setup");
  if(enabled()&&window.MEADOW_TOKEN){
    const opened=()=>{if(!panel.hidden&&!tested&&!document.hidden)run();};
    new MutationObserver(opened).observe(panel,{attributes:true,attributeFilter:["hidden"]});
    opened();
  }
  document.addEventListener("visibilitychange",()=>{if(document.hidden)cancelCheck();});
  window.addEventListener("pagehide",cancelCheck);
  return access;
}
