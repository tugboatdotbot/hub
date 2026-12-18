// Keep permission dialogs, audio hardware, external providers and personal
// lists out of the test. Use Hub's real recorder and control its input stream.
import {runCheck} from "./harness.mjs";

await runCheck({id:"voice-recovery",shots:"previews/v0.2/voice-recovery",brain:{lan:true}},async t=>{
  const p=await (await t.newContext({viewport:{width:390,height:740},reducedMotion:"reduce"})).newPage();
  p.setDefaultTimeout(9000);
  p.on("pageerror",e=>t.errors.push(e.message));
  const queries=[];
  let uploads=0;
  await p.addInitScript(()=>{
    const mode=location.search.slice(1);
    localStorage.setItem("hub.spoken","off");
    window.HUB_NEURAL_VOICE=true;
    window.HUB_LOCAL_SPEECH=mode==="local";
    window.HUB_VOICE_LOCKED=mode==="locked";
    window.mic={error:"NotAllowedError",attempts:0,stopped:0,contexts:0,browserCalls:0};
    window.webkitSpeechRecognition=undefined;
    window.SpeechRecognition=mode==="unsupported"?undefined:class{
      start(){mic.browserCalls++;this.onerror({error:"not-allowed"});}
      abort(){}
    };
    // No real track or sound is ever created. The worklet waits for a manual
    // signal so delayed permission and cancellation can be tested separately.
    window.AudioWorkletNode=class{
      constructor(){this.port={};mic.node=this;}
      connect(){}
      disconnect(){}
    };
    window.AudioContext=class{
      sampleRate=16000;
      audioWorklet={async addModule(){}};
      async resume(){mic.contexts++;}
      async close(){mic.contexts--;}
      createMediaStreamSource(){return {connect(){}};}
    };
    navigator.mediaDevices.getUserMedia=async()=>{
      mic.attempts++;
      if(mic.error)throw new DOMException("Synthetic denial",mic.error);
      if(mic.hold)await new Promise(resolve=>mic.release=resolve);
      return {getTracks:()=>[{stop(){mic.stopped++;}}]};
    };
  });
  await p.route("**/api/speech",r=>{
    uploads++;
    return r.fulfill({json:uploads===1?{ok:false,error:"Local speech is unavailable. Try typing."}:
      {ok:true,result:{text:"Add plums to the shopping list"}}});
  });
  p.on("request",r=>{
    if(r.url().endsWith("/api/hub")&&r.postDataJSON().action==="voiceShortcut")queries.push(r.postDataJSON().params.text);
  });
  const go=async mode=>{
    await p.goto(t.brain.url+"hub?"+mode);
    await p.locator('#dock [data-open="request"]').click();
  };
  const b=p.locator("#speak"),hint=p.locator("#voice"),field=p.locator("#words");
  const wait=text=>hint.filter({hasText:text}).waitFor();
  await go("locked");
  t.check("local-only mode without a model leaves typing and setup guidance",await b.isHidden()&&
    await field.isEnabled()&&/Set up local speech/.test(await hint.textContent()));
  await go("unsupported");
  t.check("missing recognition still allows typing",await b.isHidden()&&await field.isEnabled()&&/Type/.test(await hint.textContent()));
  await go("browser");
  await b.click();
  await wait("permission");
  t.check("browser permission denial gives a recovery action",await hint.innerText().then(s=>s.includes("settings"))&&await b.innerText()==="Speak");
  await go("local");
  await field.fill("Keep this draft");
  await b.click();
  await wait("permission");
  t.check("local denial preserves the draft and releases the audio context",await field.inputValue()==="Keep this draft"&&
    await b.innerText()==="Speak"&&await p.evaluate(()=>mic.contexts===0));
  await t.shot("denied",p);
  for(const [error,words] of [["NotReadableError","Close other recording apps"],["NotFoundError","No microphone found"]]){
    await p.evaluate(error=>mic.error=error,error);
    await b.click();
    await wait(words);
  }
  t.check("a missing and an occupied microphone have separate instructions",await p.evaluate(()=>mic.attempts===3&&mic.contexts===0));
  await field.fill("");
  await p.evaluate(()=>mic.error="NotAllowedError");
  await p.locator("#tools-button").click();
  const wake=p.locator("#wake");
  await wake.click();
  await p.locator("#wake-start").click();
  await p.waitForFunction(()=>mic.attempts===4&&document.querySelector("#wake").getAttribute("aria-pressed")==="false");
  t.check("a declined wake trial stops, leaves Speak usable and sends nothing",await p.locator("#wake-stop").isHidden()&&
    await b.isEnabled()&&await wake.isEnabled()&&!uploads&&!queries.length&&await p.evaluate(()=>mic.contexts===0));
  await p.locator('#dock [data-open="request"]').click();
  await p.evaluate(()=>{mic.error="";mic.hold=true;});
  await b.click();
  await p.waitForFunction(()=>!!mic.release);
  await b.click();
  await p.evaluate(()=>{mic.hold=false;mic.release();});
  await p.waitForFunction(()=>mic.stopped===1&&mic.contexts===0);
  t.check("Stop before a late permission grant releases the stream without recording",!uploads&&!queries.length&&await b.innerText()==="Speak");
  const clip=async()=>{
    await b.click();
    await wait("Listening…");
    await p.evaluate(()=>mic.node.port.onmessage({data:new Int16Array(5000)}));
  };
  await clip();
  await wait("Try typing");
  t.check("a failed local request does not use browser dictation",uploads===1&&!queries.length&&await p.evaluate(()=>!mic.browserCalls));
  await clip();
  await p.locator("#reply").filter({hasText:/Added plums/i}).waitFor();
  t.check("retry succeeds once without reloading or changing provider",uploads===2&&queries.length===1&&
    await p.evaluate(()=>mic.stopped===3&&mic.contexts===0&&!mic.browserCalls));

  // Use the linked app's public voice interface without booting a speech
  // service. The native permission sheet itself needs a physical device.
  await p.addInitScript(()=>{
    Object.defineProperty(navigator,"userAgent",{value:"TugboatHubScreen/3 HubPainting/1"});
  });
  await go("locked");
  t.check("a missing local model leaves no Android speech bridge",
    await p.evaluate(()=>!window.hubVoice&&!mic.browserCalls&&!mic.attempts));
  await go("local");
  await p.locator("#dismiss").click();
  await p.locator('#dock [data-open="today"]').click();
  const canceled=await p.evaluate(()=>{
    const id=hubVoice.begin();
    hubVoice.cancel();
    hubVoice.receive(id,"Add oranges to the shopping list");
    return id>0&&!hubVoice.busy()&&mic.contexts===0;
  });
  t.check("silent Android taps create no playback and a canceled result cannot submit",
    canceled&&queries.length===1&&await field.inputValue()==="");
  await p.evaluate(()=>hubVoice.receive(hubVoice.begin(),"Add pears to the shopping list"));
  await p.locator("#reply").filter({hasText:/Added pears/i}).waitFor();
  t.check("the next native result succeeds once without opening a browser microphone",
    queries.length===2&&uploads===2&&await p.evaluate(()=>!mic.contexts&&!mic.attempts&&!mic.browserCalls));

  const say=(text,wake=false)=>p.evaluate(({text,wake})=>hubVoice.receive(hubVoice.begin(wake),text),{text,wake});
  const submit=p.locator("#ask button.primary");
  await say("Hey Tugboat, what's the weather tomorrow look?",true);
  t.check("a spoken weather question with an internal date goes straight to the forecast",
    await field.isHidden()&&!await field.inputValue()&&/tomorrow/i.test(await p.locator("#reply").innerText()));
  await say("Show me the weather in Rome tomorrow");
  t.check("an unsupported location gives relevant guidance in the review",
    await submit.innerText()==="Edit"&&/home location/.test(await hint.innerText()));
  const sent=queries.length;
  const commands=[];
  p.on("request",r=>{
    if(r.url().endsWith("/api/hub")&&r.postDataJSON().action==="command")commands.push(r.postDataJSON().params.text);
  });
  await submit.click();
  await field.press("Enter");
  t.check("unchanged speech stays editable without sending a second failed command",
    !commands.length&&sent===queries.length&&await field.inputValue()==="Show me the weather in Rome tomorrow"&&
    await field.evaluate(e=>document.activeElement===e)&&await p.locator("#sheet").isHidden());
  await field.fill("How does the weather look tomorrow?");
  t.check("editing restores Go",await submit.innerText()==="Go");
  await submit.click();
  await field.waitFor({state:"hidden"});
  t.check("a correction submits once and returns to the forecast",commands.length===1&&/tomorrow/i.test(await p.locator("#reply").innerText()));
  await p.locator('#dock [data-open="request"]').click();
  await field.fill("What's the weather today and tomorrow?");
  await submit.click();
  await wait("home location");
  t.check("a typed unknown stays in Ask with no unrelated error",await field.isVisible()&&await p.locator("#sheet").isHidden()&&
    !/shopping list/i.test(await hint.innerText())&&!await p.locator("#reply").innerText());
  await field.fill("");
  await p.locator("#dismiss").click();
  await say("Add peers to my shopping list");
  const use=p.locator("#use-item");
  t.check("a review is clearly marked",await p.locator(".review-heading").isVisible()&&await p.evaluate(()=>hubVoice.phase()==="review"));
  await t.shot("correction",p);
  t.check("uncertain groceries offer a specific correction before saving",await use.isVisible()&&/pears/.test(await use.textContent()));
  await say("Actually, I meant pears.");
  t.check("saying the correction edits the draft and still waits for Go",await field.inputValue()==="Add pears to the shopping list"&&
    await use.isHidden()&&queries.at(-1)==="Add peers to my shopping list");
  await field.fill("");
  await say("Add flower to the grocery list.");
  await say("Never mind.");
  t.check("never mind discards only the active review",await field.isHidden()&&await use.isHidden()&&!await field.inputValue());
  await say("Who put the milk away?");
  await p.locator("#dismiss").click();
  t.check("closing a voice review discards only that transcript",await field.inputValue()==="");
  await say("Hey Tugboat, add lemons to the shopping list.");
  t.check("Speak accepts an optional name and submits an independent request",
    queries.at(-1)==="add lemons to the shopping list."&&await field.inputValue()===""&&/Added lemons/.test(await p.locator("#reply").innerText()));
  await say("What is this?");
  await say("What did you mean?");
  t.check("a new Speak replaces an untouched voice review",await field.inputValue()==="What did you mean?");
  await field.fill("My edited question");
  await p.locator("#dismiss").click();
  t.check("a manually edited draft survives dismissal",await field.inputValue()==="My edited question");
  const blocked=await p.evaluate(()=>hubVoice.begin());
  t.check("speech cannot silently append to a hidden typed draft",!blocked&&await field.isVisible()&&
    await field.inputValue()==="My edited question");
  await field.fill("");
  await p.locator("#dismiss").click();
  await say("Schedule lunch tomorrow at noon");
  await p.locator("#close").click();
  t.check("closing an appointment does not leave its spoken prompt behind",await field.inputValue()==="");
  await say("Hey Tugboat, I don't know",true);
  t.check("Android pauses capture for a review",await p.evaluate(()=>hubVoice.busy()&&hubVoice.begin(true)===0));
  await p.locator("#dismiss").click();
  t.check("Android can listen again when review closes",await p.evaluate(()=>!hubVoice.busy()));
  await say("Hey Tugboat, add carrots to the shopping list",true);
  t.check("second wake turn works without a tap on Speak",/Added carrots/.test(await p.locator("#reply").innerText()));
  await say("Check the weather");
  await say("What about tomorrow?");
  t.check("a follow-up asks about tomorrow's weather even with no forecast",
    queries.at(-1)==="Weather tomorrow"&&await field.inputValue()===""&&
    /forecast for tomorrow/.test(await p.locator("#reply").innerText())&&await p.locator("#today").isHidden());
  await say("What time is it?");
  await say("How about tomorrow?");
  t.check("switching topics ends the weather follow-up",
    queries.at(-1)==="How about tomorrow?"&&await field.inputValue()==="How about tomorrow?");
  await p.evaluate(()=>hubScreen.back());
  t.check("Android Back discards an untouched review",await field.inputValue()==="");
  await say("Hey Tugboat, another question",true);
  await p.evaluate(()=>hubVoice.cancel());
  await p.locator("#dismiss").click();
  t.check("Stop during Android review clears the pause without another capture",
    await p.evaluate(()=>!hubVoice.busy()&&!mic.attempts)&&await field.inputValue()==="");
});
