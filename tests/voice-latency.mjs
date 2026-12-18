// Opt-in Windows check. Pass a verified Whisper runtime directory, the shared
// model directory containing Fast English, and the local Kokoro pack directory.
// node tests/voice-latency.mjs <whisper> <models> <replies>
// No real mic, audio output, account, home, cloud service or paired device.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import {browserLaunch,playwright,startBrain} from "./harness.mjs";
import {checkEngine} from "../src/core/voice-files.ts";

const [engine,models,replies]=process.argv.slice(2);
assert(engine&&models&&replies,"Pass the local Whisper, model and reply directories.");
const cli=checkEngine(resolve(engine));
assert(cli,"Unverified Whisper runtime");
const lab=mkdtempSync(join(tmpdir(),"hub-latency-"));
const cases=[
  ["startup","set a timer for fifty minutes."],
  ["warm","add oat milk to the shopping list."],
  ["warm","what's the weather?"],
  ["warm","set a timer for fifteen minutes."],
  ["warm","set a timer for fifty minutes."],
  ["idle","set a timer for fifty minutes."]
];
const homes=[];
let browser;
try{
  Object.assign(process.env,{LOCALAPPDATA:lab,XDG_DATA_HOME:lab,HUB_VOICE:"local",
    HUB_WHISPER_MODEL:"",HUB_WHISPER_BIN:cli,TUGBOAT_MODEL_DIR:resolve(models),
    HUB_REPLY_DIR:resolve(replies),CREW_TOOLS_DIR:join(lab,"tools")});
  const voice=join(lab,"Tugboat Hub","Voice");
  mkdirSync(voice,{recursive:true});
  writeFileSync(join(voice,"model.txt"),"base.en\n");
  const clips=new Map();
  // The native gate strips the name before a linked screen sends PCM.
  const phrase=(request,linked)=>linked?request:"Hey Tugboat, "+request;
  for(const input of new Set(cases.flatMap(([,request])=>[phrase(request,true),phrase(request,false)]))){
    const file=join(lab,"input.wav");
    execFileSync(join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe"),
      ["-NoProfile","-NonInteractive","-Command",[
        "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Speech",
        "$v=[System.Speech.Synthesis.SpeechSynthesizer]::new()",
        "$en=$v.GetInstalledVoices()|Where-Object {$_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'en-US'} | Select-Object -First 1",
        "$v.SelectVoice($en.VoiceInfo.Name)",
        "$fmt=[System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)",
        "try{$v.SetOutputToWaveFile($env:VOICE_FILE,$fmt);$v.Speak($env:VOICE_INPUT)}finally{$v.Dispose()}"
      ].join(";")],{env:{...process.env,VOICE_INPUT:input,VOICE_FILE:file},windowsHide:true,timeout:15000});
    clips.set(input,readFileSync(file).toString("base64"));
  }
  browser=await playwright().chromium.launch(browserLaunch(["--use-fake-device-for-media-stream",
    "--mute-audio","--disable-background-networking","--autoplay-policy=no-user-gesture-required"]));
  for(const linked of [false,true]){
    const brain=await startBrain({lan:linked,weather:"rain",args:["--local-speech",...(linked?["--secure"]:[])]});
    homes.push({brain});
    const local=new URL(brain.url).origin;
    const origin=linked?"https://127.0.0.1:"+brain.lanPort:local;
    const host=await browser.newPage({serviceWorkers:"block"});
    await host.route("**/*",r=>new URL(r.request().url()).origin===local?r.continue():r.abort());
    await host.goto(brain.url+"hub");
    const call=(action,params={})=>host.evaluate(async({action,params})=>{
      const r=await fetch("/api/hub",{method:"POST",headers:{"Content-Type":"application/json","X-Meadow-Token":window.MEADOW_TOKEN},
        body:JSON.stringify({action,params})});
      if(!r.ok)throw Error(action+" failed "+r.status);
      return (await r.json()).result;
    },{action,params});
    const ctx=await browser.newContext({serviceWorkers:"block",...(linked?{ignoreHTTPSErrors:true,
      userAgent:"Android TugboatHubScreen/3 HubPainting/1 HubConversation/2",hasTouch:true}:{})});
    let token;
    if(linked){
      const {code}=await call("pairing");
      const pair=await ctx.request.post(origin+"/pair",{headers:{Origin:origin},data:{code}});
      token=(await pair.json()).token;
      assert(token);
      const device=(await call("manage")).screens[0].id;
      await call("allowKitchen",{device});
      await call("showShopping",{device});
    }
    await ctx.route("**/*",r=>{
      if(new URL(r.request().url()).origin!==origin)return r.abort();
      return token?r.continue({headers:{...r.request().headers(),authorization:"Bearer "+token}}):r.continue();
    });
    Object.assign(homes.at(-1),{ctx,origin,linked,call});
  }
  for(const [state,request] of cases){
    if(state==="idle")await wait(95000); // both workers must really expire
    for(const {ctx,origin,linked,call} of homes){
      const page=await ctx.newPage();
      page.setDefaultTimeout(20000);
      const before=await call("home");
      page.on("pageerror",e=>console.error(e.message));
      await page.addInitScript(instrument,{input:clips.get(phrase(request,linked)),linked});
      await page.goto(origin+"/hub");
      assert(await page.evaluate(()=>window.HUB_LOCAL_SPEECH&&window.HUB_NEURAL_VOICE),"Local voice unavailable");
      if(linked)await page.evaluate(()=>window.simulateTablet());
      else{
        await page.locator("#tools-button").click();
        await page.locator("#wake").click();
        await page.locator("#wake-start").click();
      }
      await page.waitForFunction(()=>window.stats.done).catch(()=>{});
      const m=await page.evaluate(()=>window.stats);
      const row={path:linked?"linked":"PC",state,request,heard:m.heard,answer:m.answer,spoken:m.spoken,
        attempts:m.attempts.map(t=>Math.round(t-m.end)),
        ...Object.fromEntries(["sent","decoded","prepare","action","result","synth","first","done"]
          .map(k=>[k,Math.round(m[k]-m.end)])),clips:m.clips};
      console.log(JSON.stringify(row));
      assert(m.first&&m.done&&m.action>=m.end+1200&&m.synth>=m.result&&m.actions===1,"Missing, early or repeated reply");
      const home=await call("home");
      const added=home.timers.filter(a=>!before.timers.some(b=>a.id===b.id));
      assert.equal(added.length,request.includes("timer")?1:0);
      assert.equal(home.shopping.items.length,before.shopping.items.length+(request.includes("milk")?1:0));
      if(request.includes("timer")){
        const minutes=request.includes("fifty")?50:15;
        assert(Math.abs(added[0].dueAt-home.t-minutes*60000)<10000);
        assert.match(m.answer,new RegExp("\\b"+minutes+" minutes\\b"));
        assert.match(m.spoken.join(" "),new RegExp("\\b"+minutes+" minutes\\b"));
      }else if(request.includes("milk")){
        assert.match(m.spoken.join(" "),/oat milk/i);
        assert.match(home.shopping.items[0].text,/^oat milk$/i);
      }else{
        assert.match(m.answer,/precipitation/);
        assert.equal(m.spoken.join(" "),m.answer);
      }
      await page.close();
    }
  }
}finally{
  await browser?.close();
  for(const {brain} of homes){await brain.stop();brain.remove();}
  rmSync(lab,{recursive:true,force:true});
}

function instrument({input,linked}){
  localStorage.setItem("hub.spoken","on");
  localStorage.setItem("hub.replyVoice","heart");
  const now=()=>performance.now();
  const m=window.stats={actions:0,attempts:[],spoken:[],clips:[],ended:0};
  const fetcher=window.fetch.bind(window);
  window.fetch=async(url,opts)=>{
    const {action,params}=url==="/api/hub"?JSON.parse(opts.body):{};
    if(url==="/api/speech")m.attempts.push(m.sent=now());
    if(action==="prepareReply")m.prepare=now();
    if(action==="voiceShortcut"){m.actions++;m.action=now();}
    if(action==="speakReply"){m.synth??=now();m.spoken.push(params.text);}
    const r=await fetcher(url,opts);
    if(url==="/api/speech"){m.decoded=now();m.heard=(await r.clone().json()).result?.text;}
    if(action==="voiceShortcut"){m.result=now();m.answer=(await r.clone().json()).result?.message;}
    return r;
  };
  const start=AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start=function(...args){
    if(!this.testInput&&this.buffer&&m.synth){
      const data=this.buffer.getChannelData(0),rate=this.buffer.sampleRate;
      const onset=data.findIndex(v=>Math.abs(v)>.01),end=data.findLastIndex(v=>Math.abs(v)>.01);
      if(onset<0)throw Error("Silent reply");
      const offset=args[1]||0;
      m.first??=now()+1000*(onset/rate-offset);
      m.clips.push({ms:Math.round(1000*this.buffer.duration),head:Math.round(1000*onset/rate),
        skip:Math.round(1000*offset),tail:Math.round(1000*(data.length-end)/rate)});
      this.addEventListener("ended",()=>{
        if(++m.ended===m.spoken.length)m.done=now();
      });
    }
    return start.apply(this,args);
  };
  const audio=new AudioContext({sampleRate:16000});
  const samples=async()=>{
    await audio.resume();
    const buf=await audio.decodeAudioData(Uint8Array.from(atob(input),c=>c.charCodeAt(0)).buffer);
    const x=buf.getChannelData(0);
    return x.slice(x.findIndex(v=>Math.abs(v)>.01),x.findLastIndex(v=>Math.abs(v)>.01)+1);
  };
  navigator.mediaDevices.getUserMedia=async()=>{
    if(linked||m.end)throw Error("Unexpected capture");
    const x=await samples();
    const dest=audio.createMediaStreamDestination();
    const source=audio.createBufferSource();
    source.buffer=audio.createBuffer(1,x.length,16000);
    source.buffer.copyToChannel(x,0);
    source.testInput=true;
    source.connect(dest);
    source.onended=()=>{m.end=now();};
    source.start(audio.currentTime+.42);
    return dest.stream;
  };
  // Replay just the native bridge after an on-device wake match. Excludes
  // Android hardware, wake inference and Wi-Fi. Real HTTPS and PC processing.
  window.simulateTablet=async()=>{
    const x=await samples();
    const pcm=new Int16Array(6720+x.length+7680);
    pcm.set(x.map(v=>Math.round(v*32767)),6720);
    const encoded=btoa(Array.from(new Uint8Array(pcm.buffer),n=>String.fromCharCode(n)).join(""));
    const id=hubVoice.begin(true);
    if(!id)throw Error("Wake unavailable");
    m.end=now();
    setTimeout(()=>hubVoice.preview(id,encoded),480);
    setTimeout(()=>hubVoice.audio(id,encoded,true,1400),1400);
  };
}
