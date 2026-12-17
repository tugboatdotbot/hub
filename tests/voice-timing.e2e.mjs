import {runCheck} from "./harness.mjs";

await runCheck({id:"voice-timing",shots:"previews/v0.2/voice-timing",brain:{lan:false}},async t=>{
  const page=await (await t.newContext({userAgent:"Android TugboatHubScreen/3 HubConversation/2 HubStop/1",viewport:{width:420,height:800}})).newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror",e=>t.errors.push(e.message));
  await page.addInitScript(()=>{
    window.HUB_LOCAL_SPEECH=true;
    localStorage.setItem("hub.spoken","off");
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
  await page.close();
});
