import {runCheck} from "./harness.mjs";

await runCheck({id:"voice-timing",shots:"previews/v0.2/voice-timing",brain:{lan:false}},async t=>{
  const page=await (await t.newContext({userAgent:"Android TugboatHubScreen/3 HubConversation/2 HubStop/1",viewport:{width:420,height:800}})).newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror",e=>t.errors.push(e.message));
  await page.addInitScript(()=>{
    window.HUB_LOCAL_SPEECH=window.HUB_NEURAL_VOICE=true;
    localStorage.setItem("hub.spoken","off");
    localStorage.setItem("hub.replyVoice","heart");
    window.voiceRequests=[];
    const send=window.fetch;
    window.fetch=(url,options)=>{
      if(url==="/api/hub"){
        const body=JSON.parse(options.body);
        if(["prepareReply","speakReply"].includes(body.action))voiceRequests.push(body);
      }
      return send(url,options);
    };
  });
  const speech=[],commands=[];
  await page.route("**/api/speech",async route=>{
    const n=route.request().postDataBuffer()[0];
    speech.push(n);
    const text=n===1?"Set a timer for fifteen minutes.":"What time is it?";
    await route.fulfill({json:{ok:true,result:{text}}});
  });
  page.on("request",r=>{
    if(r.url().endsWith("/api/hub")&&r.postDataJSON().action==="voiceShortcut")commands.push(r.postDataJSON().params.text);
  });
  await page.goto(t.brain.url+"hub");
  await page.waitForFunction(()=>window.hubVoice?.local&&window.hubKitchen);
  async function pause(clip){
    const response=page.waitForResponse(r=>r.url().endsWith("/api/speech"));
    const id=await page.evaluate(clip=>{
      const id=hubVoice.begin();
      hubVoice.preview(id,clip);
      hubVoice.preview(id,clip);
      return id;
    },clip);
    await response;
    return id;
  }
  const one=await pause("AQ==");
  t.check("a plausible partial timer never runs or fills Ask",commands.length===0&&!await page.locator("#words").inputValue()&&speech.length===1);
  await page.evaluate(id=>hubVoice.audio(id,"Ag==",false,1400),one);
  t.check("the changed final recording wins even at the same length",speech.join()==="1,2"&&commands.join()==="What time is it?");
  const two=await pause("Ag==");
  await page.evaluate(id=>Promise.all([hubVoice.audio(id,"Ag==",false,1400),hubVoice.audio(id,"Ag==",false,1400)]),two);
  t.check("an exact match shares one decode and runs once",speech.length===3&&commands.length===2);
  const three=await pause("AQ==");
  await page.evaluate(id=>{hubVoice.cancel();return hubVoice.audio(id,"AQ==",false,1400);},three);
  t.check("Stop discards the pending utterance",speech.length===4&&commands.length===2);
  const summary=await page.locator("#voice-recent").textContent();
  t.check("only finished requests count, without a transcript or playback claim",
    summary.includes("2 recent requests")&&!/timer|time is it|playback/i.test(summary));
  await page.evaluate(()=>document.getElementById("voice-forget").click());
  t.check("clearing timings removes the last result",!(await page.locator("#voice-last").textContent())&&
    !(await page.locator("#voice-recent").textContent()));
  const advice=await page.evaluate(async()=>{
    const {advice}=await import("/shell/hub-timing.js");
    return [[400,350,true],[2700,450,true],[400,1800,true],[400,350,false]].map(args=>advice(...args));
  });
  t.check("local, slow transcription, slow replies and missed numbers have distinct advice",
    /keep local/i.test(advice[0])&&/slow here.*Fast English/i.test(advice[1])&&/device voice/i.test(advice[2])&&/review/i.test(advice[3]));
  // Simulate a linked screen after the native wake check. Neither an
  // overlapping request nor a third preview can replace the second one.
  const clip=n=>Buffer.alloc(n*4000,n).toString("base64");
  for(const stop of [true,false]){
    const start=speech.length;
    const id=await page.evaluate(()=>hubVoice.begin(true));
    for(const n of [1,2]){
      const response=page.waitForResponse(r=>r.url().endsWith("/api/speech"));
      await page.evaluate(([id,pcm,longer])=>{
        hubVoice.preview(id,pcm);
        hubVoice.preview(id,longer);
      },[id,clip(n),clip(3)]);
      await (await response).finished();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    }
    await page.evaluate(([id,pcm])=>hubVoice.preview(id,pcm),[id,clip(3)]);
    t.check("renewed linked preview awaits the final clip"+(stop?" before Stop":" before completion"),
      speech.slice(start).join()==="1,2"&&commands.length===2&&!await page.locator("#words").inputValue());
    await page.evaluate(([id,pcm,stop])=>{
      if(stop)hubVoice.cancel();
      return hubVoice.audio(id,pcm,true,1400);
    },[id,clip(2),stop]);
    t.check(stop?"Stop discards both previews and late audio":"a matching renewed preview runs only the final question once",
      speech.slice(start).join()==="1,2"&&commands.length===(stop?2:3)&&commands.at(-1)==="What time is it?");
  }
  const warm=await page.evaluate(async()=>{
    const off=hubVoice.begin(true);
    hubVoice.preview(off,"AQ==");
    hubVoice.cancel();
    if(voiceRequests.length)return false;
    document.getElementById("read-replies").checked=true;
    const id=hubVoice.begin(true);
    if(voiceRequests.length)return false;
    hubVoice.preview(id,"AQ==");
    hubVoice.preview(id,"AQ==");
    const early=JSON.stringify(voiceRequests);
    hubVoice.cancel();
    await hubVoice.audio(id,"AQ==",true,1400);
    return early===JSON.stringify([{action:"prepareReply",params:{}}])&&voiceRequests.length===1;
  });
  t.check("a wake preview only warms an enabled local voice once, without content, action or speech after Stop",
    warm&&commands.length===3&&!await page.locator("#words").inputValue());
  await page.close();
  const host=await (await t.newContext()).newPage();
  host.on("pageerror",e=>t.errors.push(e.message));
  await host.addInitScript(()=>{
    window.HUB_LOCAL_SPEECH=window.HUB_NEURAL_VOICE=true;
    navigator.mediaDevices.getUserMedia=()=>{throw Error("Unexpected microphone");};
  });
  const wav=Buffer.alloc(48044);
  wav.writeUInt32LE(24000,24);
  let clips=0,heard=0,actions=0;
  await host.route("**/api/hub",r=>{
    const {action}=r.request().postDataJSON();
    if(action==="speakReply"){clips++;return r.fulfill({body:wav,contentType:"audio/wav"});}
    if(["voiceShortcut","command","conversation","startTimer"].includes(action))actions++;
    return r.continue();
  });
  await host.route("**/api/speech",r=>{
    heard++;
    return r.fulfill({json:{ok:true,result:{text:"Set a timer for 50 minutes."}}});
  });
  await host.goto(t.brain.url+"hub");
  await host.locator("#clock").waitFor();
  await host.evaluate(()=>document.getElementById("setup").hidden=false);
  await host.waitForFunction(()=>document.getElementById("voice-guide").textContent.includes("Keep local"),null,{timeout:6000});
  t.check("setup checks both local engines without running a command",clips===2&&heard===2&&!actions);
  await host.evaluate(()=>{
    const setup=document.getElementById("setup");
    setup.hidden=true;setup.hidden=false;
  });
  t.check("reopening setup does not restart the check",!await host.locator("#voice-measure").isDisabled()&&heard===2);
  await host.close();

  // Two plausible partial commands followed by a correction. The PC
  // worklet may offer both, but only a matching final clip has authority.
  const pc=await (await t.newContext()).newPage();
  pc.setDefaultTimeout(6000);
  pc.on("pageerror",e=>t.errors.push(e.message));
  await pc.addInitScript(()=>{
    window.HUB_LOCAL_SPEECH=true;
    localStorage.setItem("hub.spoken","off");
    navigator.mediaDevices.getUserMedia=()=>{throw Error("Unexpected microphone");};
  });
  await pc.route("**/shell/hub-record.js",r=>r.fulfill({contentType:"text/javascript",body:`
    export function record(signal,start,wake,quiet,preview){
      start();
      return new Promise((resolve,reject)=>{
        window.pauseAt=n=>preview(new Int16Array(n*2000));
        window.sealAt=n=>resolve(new Int16Array(n*2000));
        signal.addEventListener("abort",()=>reject(signal.reason),{once:true});
      });
    }
  `}));
  const lengths=[],sent=[];
  await pc.route("**/api/speech",r=>{
    const length=r.request().postDataBuffer().length/4000;
    lengths.push(length);
    const text="Hey Tugboat, "+(length===3?"what time is it?":"set a timer for "+(length===1?15:50)+" minutes.");
    return r.fulfill({json:{ok:true,result:{text}}});
  });
  pc.on("request",r=>{
    if(r.url().endsWith("/api/hub")&&r.postDataJSON().action==="voiceShortcut")sent.push(r.postDataJSON().params.text);
  });
  await pc.goto(t.brain.url+"hub");
  await pc.locator("#tools-button").click();
  await pc.locator("#wake").click();
  await pc.locator("#wake-start").click();
  await pc.waitForFunction(()=>window.pauseAt);
  for(const n of [1,2]){
    const completed=pc.waitForResponse(r=>r.url().endsWith("/api/speech"));
    await pc.evaluate(n=>window.pauseAt(n),n);
    await (await completed).finished();
    await pc.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  }
  t.check("two PC wake pauses never submit or display either timer",lengths.join()==="1,2"&&sent.length===0&&!await pc.locator("#words").inputValue());
  const answered=pc.waitForResponse(r=>r.url().endsWith("/api/hub")&&r.request().postDataJSON().action==="voiceShortcut");
  await pc.evaluate(()=>window.sealAt(3));
  await answered;
  t.check("a correction after both pauses runs only the final question",lengths.join()==="1,2,3"&&sent.join()==="what time is it?");
  await pc.close();
});
