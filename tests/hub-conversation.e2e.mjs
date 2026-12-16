import {runCheck} from "./harness.mjs";

await runCheck({id:"hub-conversation",shots:"previews/v0.2/hub-conversation",brain:{lan:true}},async t=>{
  const page=await (await t.newContext({userAgent:"Android TugboatHubScreen/3 HubConversation/1",viewport:{width:686,height:1097}})).newPage();
  page.setDefaultTimeout(7000);
  page.on("pageerror",e=>t.errors.push(e.message));
  await page.addInitScript(()=>{
    window.HUB_NEURAL_VOICE=window.HUB_LOCAL_SPEECH=true;
    window.played=0;
    window.warms=0;
    const fetch=window.fetch;
    window.fetch=(url,options)=>{
      if(url==="/api/hub"&&JSON.parse(options.body).action==="prepareReply")window.warms++;
      return fetch(url,options);
    };
    window.AudioContext=class {
      state="running";
      async resume(){}
      async decodeAudioData(){return {};}
      createBufferSource(){
        return {connect(){},disconnect(){},start(){
          window.played++;
          window.finish=()=>this.onended();
        },stop(){this.onended?.();}};
      }
    };
  });
  const parts=[];
  const commands=[];
  let fail=0;
  let resumeVoice,requested;
  const pendingVoice=new Promise(resolve=>{requested=resolve;});
  let waitVoice=false;
  await page.route("**/api/hub",async r=>{
    const {action,params}=r.request().postDataJSON();
    if(action==="voiceShortcut"||action==="followUp")commands.push([action,params.text]);
    if(action!=="speakReply")return r.continue();
    if(waitVoice)await new Promise(resolve=>{resumeVoice=resolve;requested();});
    parts.push(params.text);
    return r.fulfill({status:parts.length===fail?503:200,contentType:"audio/wav",body:Buffer.alloc(64)});
  });
  await page.goto(t.brain.url+"hub");
  await page.waitForFunction(()=>window.hubKitchen&&window.hubVoice);
  await page.evaluate(()=>{
    window.nativeLines=[];
    const channel=new MessageChannel();
    channel.port1.onmessage=e=>{if(e.data)nativeLines.push(e.data);};
    window.postMessage("hub-replies","*",[channel.port2]);
  });
  const line="Tomorrow, mostly cloudy. The high is 45 degrees. The low is 32 degrees.";
  const forecast=async()=>{
    parts.length=0;
    const second=page.waitForResponse(r=>r.url().endsWith("/api/hub")&&r.request().postDataJSON()?.params?.text==="The high is 45 degrees.");
    await page.evaluate(async text=>{
      window.played=0;
      (await import("/shell/hub-voice.js")).readAloud(text);
    },line);
    await page.waitForFunction(()=>window.played===1);
    await second;
  };
  await forecast();
  t.check("speaking has an accessible stop button",await page.evaluate(()=>hubVoice.phase()==="speaking")&&
    await page.getByRole("button",{name:"Stop reply"}).isVisible());
  await t.shot("speaking",page);
  t.check("only one sentence is fetched ahead of playback",parts.length===2&&parts[0]==="Tomorrow, mostly cloudy.");
  for(const count of [2,3]){
    await page.evaluate(()=>finish());
    await page.waitForFunction(n=>played===n,count);
  }
  t.check("no listening until the last sentence finishes",parts.join(" ")===line&&await page.evaluate(()=>hubVoice.busy()));
  await page.evaluate(()=>finish());
  await page.waitForFunction(()=>!hubVoice.busy());
  const details="Tomorrow, sunny at noon. The high is 45°. The low is 32°. The chance of precipitation peaks at 30% around 4 PM.";
  parts.length=0;
  await page.evaluate(async text=>{
    window.played=0;
    (await import("/shell/hub-voice.js")).readAloud(text);
  },details);
  for(let n=1;n<=5;n++){
    await page.waitForFunction(count=>window.played===count,n);
    await page.evaluate(()=>finish());
  }
  await page.waitForFunction(()=>!hubVoice.busy());
  t.check("temperature and precipitation clips preserve every word, percentage and time",parts.join(" ")===details&&
    parts[1]==="The high is 45°."&&parts[2]==="The low is 32°."&&parts[4]==="peaks at 30% around 4 PM.");
  await forecast();
  await page.locator("#stop-reply").click();
  await page.waitForFunction(()=>!hubVoice.busy());
  t.check("Stop discards prefetched speech",parts.length===2&&await page.evaluate(()=>played===1));
  fail=2;
  await forecast();
  await page.evaluate(()=>finish());
  await page.waitForFunction(()=>!hubVoice.busy());
  t.check("a failed second sentence never replays the whole reply",await page.evaluate(()=>!nativeLines.length&&played===1)&&
    /interrupted/.test(await page.locator("#reply-state").textContent()));
  await page.evaluate(()=>hubVoice.fail(hubVoice.begin(true),"No speech detected."));
  t.check("quiet wake checks never launch the voice engine",await page.evaluate(()=>warms===0));
  waitVoice=true;
  await page.evaluate(()=>{hubVoice.receive(hubVoice.begin(),"What time is it?");});
  await page.locator("#voice-label").filter({hasText:"Preparing reply"}).waitFor();
  await pendingVoice;
  t.check("voice preparation is distinct from playback",await page.evaluate(()=>hubVoice.phase()==="preparing"));
  await page.evaluate(()=>hubVoice.cancel());
  waitVoice=false;
  resumeVoice();
  await page.waitForFunction(()=>hubVoice.phase()==="idle"&&!hubVoice.busy());
  t.check("a new tap after Stop can reload the voice immediately",await page.evaluate(()=>{
    const id=hubVoice.begin();
    hubVoice.cancel();
    return id>0&&warms===2;
  }));
  commands.length=0;
  const ready=()=>page.evaluate(()=>hubVoice.canFollow());
  await page.evaluate(()=>{
    window.played=0;
    hubVoice.receive(hubVoice.begin(true),"Hey Tugboat, what time is it?");
  });
  await page.waitForFunction(()=>played===1);
  t.check("a hands-free reply blocks the next window until audio ends",!await ready());
  await page.evaluate(()=>finish());
  await page.waitForFunction(()=>hubVoice.canFollow());
  await page.evaluate(()=>{hubVoice.receive(hubVoice.begin(true,true),"What day is it?");});
  await page.waitForFunction(()=>played===2);
  t.check("a follow-up also waits for its own spoken reply",!await ready());
  await page.locator("#stop-reply").click();
  await page.waitForFunction(()=>!hubVoice.busy());
  t.check("interrupting an answer closes the conversation",!await ready());
  commands.length=0;
  await page.evaluate(()=>document.getElementById("read-replies").checked=false);
  const say=(text,follow=false)=>page.evaluate(({text,follow})=>hubVoice.receive(hubVoice.begin(true,follow),text),{text,follow});
  await say("Hey Tugboat, how is the weather?");
  t.check("an answered question offers a follow-up",await page.evaluate(()=>hubVoice.canFollow()));
  await say("What about tomorrow?",true);
  t.check("a follow-up keeps the topic and offers another turn",commands.at(-1).join("|")==="followUp|Weather tomorrow"&&await ready());
  for(const [question,expected] of [
    ["Will I need an umbrella?","Will it rain tomorrow"],
    ["What about Thursday?","Will it rain thursday"],
    ["What time?","What time will it rain thursday"],
    ["And in the afternoon?","What time will it rain thursday afternoon"],
    ["How cold will it get?","Temperature thursday afternoon"],
    ["And tomorrow morning?","Temperature tomorrow morning"],
    ["What time is it?","What time is it?"],
    ["What day is it?","What day is it?"],
    ["What about tomorrow?","What day is it tomorrow?"],
    ["Show timers","Show timers"],
    ["And now?","Show timers"]
  ]){
    await say(question,true);
    t.check(question+" → "+expected,commands.at(-1).join("|")==="followUp|"+expected&&await ready());
  }
  await say("How about Thursday?",true);
  t.check("the new subject forgot the forecast and ignored unrelated speech",commands.at(-1)[1]==="How about Thursday?"&&!await ready());
  for(const goodbye of ["Thanks!","OK, thank you.","Never mind.","That’s all.","Hey Tugboat, stop."]){
    await say("Hey Tugboat, weather tomorrow");
    const before=commands.length;
    await say(goodbye,true);
    await say("Will it rain?",true);
    t.check(goodbye+" ends the exchange without sending a command",commands.length===before&&!await ready());
  }
  await say("Hey Tugboat, weather tomorrow");
  await page.evaluate(()=>hubVoice.fail(hubVoice.begin(true,true),"No speech detected."));
  await say("What about Thursday?",true);
  t.check("native silence expires the window",commands.at(-1)[0]==="voiceShortcut"&&!await ready());
  await say("Hey Tugboat, what about Thursday?");
  t.check("a new conversation inherits no day or topic",commands.at(-1)[1]==="what about Thursday?"&&!await ready());
  await page.locator("#dismiss").click();
  await say("Hey Tugboat, what time is it?");
  await say("Add cheese to the shopping list",true);
  t.check("the old Android consent stays read-only after a host upgrade",
    commands.at(-1)[0]==="followUp"&&!await ready()&&!await page.locator("#words").inputValue()&&
    !await page.evaluate(()=>sessionStorage.getItem("hub.pending")||document.body.innerText.includes("cheese")));
  await say("Hey Tugboat, what time is it?");
  const beforeStop=commands.length;
  await page.evaluate(()=>hubVoice.cancel());
  await say("What's the weather?",true);
  t.check("Stop revokes an unused follow-up",commands.length===beforeStop);
  await page.route("**/api/speech",r=>r.fulfill({json:{ok:true,result:{text:"Check the weather"}}}));
  await page.evaluate(async()=>{
    const seen=[];
    const watch=new MutationObserver(()=>seen.push(hubVoice.phase()));
    watch.observe(document.body,{attributes:true,attributeFilter:["data-voice-phase"]});
    const id=hubVoice.begin();
    await Promise.resolve();
    await hubVoice.audio(id,"AA==",false);
    watch.disconnect();
    window.states=seen;
  });
  t.check("listening, transcription and thinking end in idle",await page.evaluate(()=>
    /listening.*transcribing.*thinking.*idle/.test(states.join())&&hubVoice.phase()==="idle"));

  const current=await (await t.newContext({userAgent:"Android TugboatHubScreen/3 HubConversation/2",viewport:{width:686,height:1097}})).newPage();
  current.setDefaultTimeout(7000);
  current.on("pageerror",e=>t.errors.push(e.message));
  await current.addInitScript(()=>{window.HUB_LOCAL_SPEECH=true;});
  const requests=[];
  current.on("request",req=>{
    if(req.url().endsWith("/api/hub")&&req.postDataJSON().action==="conversation")requests.push(req.postDataJSON().params);
  });
  await current.goto(t.brain.url+"hub");
  await current.waitForFunction(()=>window.hubKitchen&&window.hubVoice?.conversation===2);
  await current.evaluate(()=>document.getElementById("read-replies").checked=false);
  const speak=(words,follow=true)=>current.evaluate(({words,follow})=>hubVoice.receive(hubVoice.begin(true,follow),words),{words,follow});
  const waiting=()=>current.evaluate(()=>hubVoice.canFollow());
  await speak("Hey Tugboat, what's the weather?",false);
  await speak("Set a timer for 7 minutes",false);
  t.check("opting out still requires the wake phrase",requests.length===0);
  await speak("Hey Tugboat, what time is it?",false);
  await speak("Set a timer for 7 minutes");
  await speak("Start another one for 9 minutes");
  t.check("a new tablet can start two distinct timers while talking",requests.at(-1).text==="Set a timer for 9 minutes"&&
    /Started a timer for 9 minutes/.test(await current.locator("#reply").innerText())&&await waiting());
  await speak("Add bread to my shopping list");
  await speak("And add apples too.");
  t.check("the next addition keeps the shopping subject and gets its own receipt",await waiting()&&
    /Added apples/.test(await current.locator("#reply").innerText())&&new Set(requests.map(p=>p.requestId)).size===4);
  await current.locator("#reply button").click();
  await current.locator("#reply").filter({hasText:"undone"}).waitFor();
  await speak("Add something to my calendar.");
  t.check("another subject cannot silently become a grocery",!await waiting()&&
    requests.at(-1).text==="Add something to my calendar."&&await current.locator("#words").inputValue()==="");
  await speak("Hey Tugboat, add plums to the shopping list",false);
  await speak("An ad bananas too.");
  t.check("an unclear extra item offers a spoken retry without a write or a draft",await waiting()&&
    /didn’t add anything/.test(await current.locator("#reply").innerText())&&await current.locator("#words").inputValue()===""&&
    !await current.evaluate(()=>sessionStorage.getItem("hub.pending")||document.body.innerText.includes("bananas")));
  await speak("Add bananas.");
  t.check("the next clear instruction works with no new wake phrase",await waiting()&&
    /Added bananas/.test(await current.locator("#reply").innerText()));
  await speak("Add a carton of milk to.");
  t.check("a trailing preposition is never added as part of a product",await waiting()&&
    /didn’t add anything/.test(await current.locator("#reply").innerText()));
  await speak("And cheese as well.");
  t.check("an uncertain second attempt cannot keep listening indefinitely",!await waiting());
  await speak("Hey Tugboat, what time is it?",false);
  await speak("An ad bananas too.");
  t.check("these sounds outside the shopping topic get no retry",!await waiting());
  await speak("Hey Tugboat, what time is it?",false);
  await speak("Did you get that private letter?");
  t.check("unsupported speech ends without visible text, a draft or pending receipt",!await waiting()&&
    !await current.evaluate(()=>sessionStorage.getItem("hub.pending")||document.body.innerText.includes("private letter")));
  await speak("Hey Tugboat, what day is it?",false);
  await speak("Add piers to the shopping list.");
  t.check("a homophone pauses the new tablet for review",await current.evaluate(()=>hubVoice.busy()&&!hubVoice.canFollow())&&
    await current.locator("#use-item").isVisible());
  await current.locator("#dismiss").click();
  await speak("Set a timer for 9 minutes");
  t.check("a dismissed review never reopens the six-second window",requests.at(-1).text==="Add piers to the shopping list."&&
    await current.locator("#words").inputValue()==="");
});
