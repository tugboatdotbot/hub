// Optional release check for the extracted Windows build. Use a generated
// English voice. A virtual MediaStream replaces the microphone, so recording,
// pause detection, local Whisper, permissions and the UI all run as shipped.
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import assert from "node:assert/strict";
import {playwright,browserLaunch} from "../../tests/harness.mjs";

const cases=[
  ["Add milk to the shopping list.", "list", /milk/i],
  ["What's on our calendar Wednesday?", "review", /Wednesday/i],
  ["Tell me what the weather is going to be tomorrow.", "weather", /tomorrow/i],
  ["What's the weather tomorrow look?", "weather", /tomorrow/i],
  ["Let me know when five minutes are up.", "timer", /(?:five|5) minutes/i],
  ["Add oat milk to the shopping list. Actually, don't.", "review", /oat milk.*(?:don't|do not)/i, 0],
  ["We're out of oat milk. Put it on the list.", "list", /oat milk.*put it on the list/i, 1],
  ["Is it going to rain tonight?", "weather", /tonight/i],
  ["What about this afternoon?", "weather", /afternoon/i],
  ["What time is it?", "time", /time/i],
  ["Set a five minute timer.", "timer", /(?:five|5)[ -]minute/i],
  ["How much time is left on the timer?", "timers", /left/i],
  ["Make me a gardening applet.", "review", /gardening/i],
  ["Schedule a dentist appointment tomorrow at three P M.", "appointment", /dentist/i],
];

function synthesize(text,folder){
  const script=String.raw`
    $ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Speech
    $voice=[System.Speech.Synthesis.SpeechSynthesizer]::new()
    try{
      $english=$voice.GetInstalledVoices() | Where-Object {$_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'en-US'} | Select-Object -First 1
      if(!$english){throw 'This check needs an installed US English speech voice.'}
      $voice.SelectVoice($english.VoiceInfo.Name)
      $format=[System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
      $voice.SetOutputToWaveFile($env:VOICE_FILE,$format)
      $voice.Speak($env:VOICE_INPUT)
    }finally{$voice.Dispose()}
  `;
  const file=join(folder,"request.wav");
  const result=spawnSync(join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe"),
    ["-NoProfile","-NonInteractive","-Command",script],{
      windowsHide:true,encoding:"utf8",timeout:15000,env:{...process.env,VOICE_FILE:file,VOICE_INPUT:text},
    });
  assert.equal(result.status,0,result.stderr||String(result.error));
  return readFileSync(file).toString("base64");
}

export async function checkSpeech(origin,folder,recognizer){
  const {chromium}=playwright();
  const browser=await chromium.launch(browserLaunch(["--use-fake-device-for-media-stream","--mute-audio"]));
  try{
    const page=await browser.newPage();
    await page.route("**/*",route=>new URL(route.request().url()).hostname==="127.0.0.1"?route.continue():route.abort());
    await page.addInitScript(()=>{
      navigator.mediaDevices.getUserMedia=async()=>{
        const ctx=new AudioContext({sampleRate:16000});
        await ctx.resume();
        const out=ctx.createMediaStreamDestination(), source=ctx.createBufferSource();
        const clip=window.clips?window.clips.shift():window.clip;
        if(clip){
          const bytes=Uint8Array.from(atob(clip),c=>c.charCodeAt(0));
          source.buffer=await ctx.decodeAudioData(bytes.buffer);
          source.connect(out);
          // Estimate the end of speech on the page's clock. Synthesized
          // WAV files include a variable quiet tail. Leave the audio intact.
          const pcm=source.buffer.getChannelData(0);
          const last=pcm.findLastIndex(sample=>Math.abs(sample)>.01);
          if(last<0)throw Error("Silent test clip");
          window.lastSound=performance.timeOrigin+performance.now()+420+(last+1)*1000/source.buffer.sampleRate;
          source.start(ctx.currentTime+.42);
        }
        window.track=out.stream.getTracks()[0];
        window.audio=ctx;
        return out.stream;
      };
    });
    const sent=[];
    page.on("request",req=>{
      if(req.url()===origin+"/api/hub" && req.method()==="POST"){
        const action=req.postDataJSON().action;
        if(["voiceShortcut","command","followUp","conversation"].includes(action))sent.push(action);
      }
    });
    await page.goto(origin+"/hub");
    const ask=page.locator('#dock [data-open="request"]');
    await ask.click();
    assert.equal(await page.evaluate(()=>window.HUB_LOCAL_SPEECH),true);
    await page.locator("#voice").filter({hasText:"Speech stays on this PC."}).waitFor({timeout:5000});
    // This is the active recognizer reported by the running home, even
    // when setup has saved a different model for the next restart.
    if(recognizer)await page.locator("#recognition-now").filter({hasText:recognizer}).waitFor({state:"attached",timeout:5000});
    const field=page.locator("#words");
    const answersMs=[];
    // A pause can yield a speculative transcript. Only the final audio
    // response and the command it ultimately produced belong in the report.
    let audio;
    const received=r=>{if(r.url()===origin+"/api/speech")audio=r;};
    page.on("response",received);
    for(const [request,kind,keyword,oatCount] of cases){
      audio=undefined;
      if(!await field.isVisible())await ask.click();
      assert.equal(await field.inputValue(),"","A new request inherited old words");
      await page.evaluate(data=>window.clip=data,synthesize(request,folder));
      const [action]=await Promise.all([
        page.waitForResponse(r=>r.url()===origin+"/api/hub" && r.request().postDataJSON()?.action==="voiceShortcut"),
        page.getByRole("button",{name:"Speak",exact:true}).first().click(),
      ]);
      assert.ok(audio,"No audio response for "+request);
      const transcript=(await audio.json()).result?.text;
      const command=action.request().postDataJSON().params.text;
      assert.match(transcript,keyword);
      if(oatCount!==undefined){
        assert.equal(command,transcript);
        const items=await page.evaluate(async()=>{
          const res=await fetch("/api/hub",{method:"POST",headers:{"Content-Type":"application/json","X-Meadow-Token":window.MEADOW_TOKEN},
            body:JSON.stringify({action:"home",params:{}})});
          return (await res.json()).result.shopping.items.map(x=>x.text.toLowerCase());
        });
        assert.equal(items.filter(x=>x==="oat milk").length,oatCount,command);
      }
      const response=(await action.json()).result;
      assert.equal(response?.kind,kind);
      if(kind==="timer")assert.match(response.message,/\b5 minutes\b/i);
      if(kind==="list")assert.match(response.message,/milk.*shopping/i);
      if(kind==="appointment"){
        await page.locator(".appointment").waitFor();
        assert.match(await page.getByLabel("Event title").inputValue(),/dentist/i);
        assert.equal(await page.getByLabel("Start time").inputValue(),"15:00");
        await page.getByRole("button",{name:"Cancel",exact:true}).click();
      }else if(kind==="review"){
        await page.locator("#words[data-voice-review]").waitFor();
        assert.equal(await field.inputValue(),transcript);
        await page.locator("#dismiss").click();
      }
      await page.waitForFunction(()=>!document.querySelector("#words").value);
      assert.equal(await page.evaluate(()=>window.track.readyState),"ended");
      await page.evaluate(()=>window.audio.close());
      assert.deepEqual(sent.splice(0),["voiceShortcut"]);
      const timing=audio.request().timing();
      const answer=action.request().timing();
      const end=await page.evaluate(()=>window.lastSound);
      const elapsed=Math.round(answer.startTime+answer.responseEnd-end);
      assert(answer.responseEnd>=0&&elapsed>=0,"Missing or premature command response");
      answersMs.push(elapsed);
      console.log("Generated:",request,"Heard:",transcript,...(command===transcript?[]:["Resolved:",command]),"→",kind,
        "(recognition request",Math.round(timing.responseEnd),"ms, last sound to answer",elapsed,"ms)");
    }
    page.off("response",received);
    answersMs.sort((a,b)=>a-b);
    const mid=answersMs.length/2;
    console.log("Last sound to command response, excluding spoken playback. Median",
      Math.round((answersMs[Math.floor(mid)]+answersMs[Math.ceil(mid)-1])/2),"ms, slowest",answersMs.at(-1),"ms.");
    // Real worklet and Whisper, with synthetic room speech and no hardware.
    await page.reload();
    await page.locator("#tools-button").click();
    await page.locator("#wake").waitFor();
    await page.locator("#read-replies").uncheck();
    await page.evaluate(clips=>window.clips=clips,[
      synthesize("Add pears to the shopping list.",folder),
      synthesize("Hey Tugboat, add bananas to the shopping list.",folder)
    ]);
    const heard=[];
    page.on("response",async r=>{
      if(r.url()===origin+"/api/speech"){
        const words=(await r.json()).result?.text;
        heard.push(words);
        console.log("Trial:",words);
      }
    });
    await page.locator("#wake").click();
    await page.locator("#wake-start").click();
    await page.locator("#shop").click();
    await page.locator("#basket").getByText("bananas",{exact:true}).waitFor({timeout:38000});
    await page.waitForFunction(()=>window.track?.readyState==="live");
    await page.locator("#wake-stop").click();
    await page.waitForFunction(()=>window.track?.readyState==="ended");
    // A comma can be long enough to start a speculative transcription of
    // just the name. Only the complete addressed turn may reach the home.
    assert.ok(heard.length===2||heard.length===3,JSON.stringify(heard));
    assert.match(heard[0],/^add .*shopping list/i);
    if(heard.length===3)assert.match(heard[1],/^hey[, ]+tug[ -]?boat[,.!? ]*$/i);
    assert.match(heard.at(-1),/^hey[, ]+tug[ -]?boat.*bananas.*shopping list/i);
    assert.deepEqual(sent,["voiceShortcut"]);
    assert.equal(await page.locator("#basket").getByText("pears",{exact:true}).count(),0);

    // Exercise the actual worklet, recognizer and kitchen actions across
    // several turns. The sample can lack a forecast, but each query must
    // still refer to the right subject and day.
    sent.length=0;
    await page.reload();
    await page.locator("#tools-button").click();
    await page.locator("#read-replies").uncheck();
    const lines=["Hey Tugboat, check the weather.", "What about tomorrow?", "Will it rain?", "What time?",
      "Set a seven minute timer.", "Add apples to the shopping list.", "And add bananas too.", "Thank you."];
    await page.evaluate(clips=>window.clips=clips,[...lines.map(s=>synthesize(s,folder)),null]);
    const answers=[];
    page.on("response",r=>{
      if(r.url()===origin+"/api/hub"&&["voiceShortcut","conversation"].includes(r.request().postDataJSON()?.action))
        answers.push(r.json().then(body=>body.result));
    });
    await page.locator("#wake").click();
    await page.locator("#wake-follow").check();
    await page.locator("#wake-start").click();
    await page.waitForFunction(()=>!window.clips.length&&window.track?.readyState==="live"&&
      document.body.dataset.voicePhase==="wake",null,{timeout:75000});
    await page.locator("#wake-stop").click();
    assert.deepEqual(sent,["voiceShortcut",...Array(6).fill("conversation")]);
    const replies=await Promise.all(answers);
    assert.deepEqual(replies.slice(0,4).map(a=>[a.topic,a.when,!!a.timing]),[
      ["weather","now",false],["weather","tomorrow",false],["rain","tomorrow",false],["rain","tomorrow",true]
    ]);
    assert.equal(replies[4].kind,"timer");
    assert.match(replies[4].message,/7 minutes/);
    assert.equal(replies[5].kind,"list");
    assert.match(replies[5].message,/apples.*shopping/i);
    assert.equal(replies[6].kind,"list");
    assert.match(replies[6].message,/bananas.*already.*shopping/i);
    console.log("Conversation: four answers, one timer, a grocery and a duplicate check, then back to the wake phrase.");

    // Speech opens review. Only a template choice starts a local preview.
    await page.reload();
    await ask.click();
    await page.evaluate(data=>window.clip=data,synthesize("Build a widget for my garden.",folder));
    const click=name=>page.getByRole("button",{name,exact:true}).first().click();
    const requested=page.waitForResponse(r=>r.url()===origin+"/api/hub"&&r.request().postDataJSON().action==="voiceShortcut");
    await click("Speak");
    const draft=await requested;
    const idea=draft.request().postDataJSON().params.text;
    assert.match(idea,/widget.*garden/i);
    assert.equal((await draft.json()).result.kind,"review");
    const preview=page.locator("#widget-draft");
    await page.locator("#words[data-voice-review]").waitFor();
    assert.equal(await page.locator("#words").inputValue(),idea);
    assert.ok(await preview.isHidden());
    await page.locator("#dismiss").click();
    await page.locator('#dock [data-open="today"]').click();
    await page.locator("#open-widgets").click();
    await click("New checklist");
    await preview.getByText("Packing checklist",{exact:true}).waitFor();
    await click("Edit details");
    await page.locator("#widget-editor").getByRole("textbox",{name:"Widget name",exact:true}).fill("Kitchen herbs");
    await page.locator("#widget-editor textarea").fill("Check the basil\nWater the mint");
    await click("Update preview");
    await preview.getByText("Kitchen herbs",{exact:true}).waitFor();
    await preview.getByText("Water the mint",{exact:true}).waitFor();
    await page.evaluate(data=>window.clip=data,synthesize("Install this widget.",folder));
    const installed=page.waitForResponse(r=>r.url()===origin+"/api/hub"&&r.request().postDataJSON().action==="installWidget");
    await click("Speak");
    assert.equal((await installed).ok(),true);
    await preview.waitFor({state:"hidden"});
    await page.waitForFunction(()=>document.getElementById("voice-recent").textContent.includes("2 recent requests"));
    await page.goto(origin+"/hub");
    const open=async()=>{
      await page.locator('#dock [data-open="today"]').click();
      await page.locator("#open-widgets").click();
      await page.locator("#widgets").getByText("Kitchen herbs",{exact:true}).waitFor();
    };
    await open();
    await page.getByRole("checkbox",{name:"Water the mint"}).click();
    await page.locator('#widgets [aria-checked=true]').waitFor();
    await page.reload();
    await open();
    assert(await page.getByRole("checkbox",{name:"Water the mint"}).isChecked());
    console.log("Widget:",idea,"→ reviewed, edited, installed and checked after reload.");
  }finally{await browser.close();}
}
