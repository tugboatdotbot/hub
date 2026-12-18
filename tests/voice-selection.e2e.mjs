import {createHash} from "node:crypto";
import {mkdirSync,writeFileSync} from "node:fs";
import {dirname} from "node:path";
import {demo} from "../tools/hub-demo.mjs";
import {baseEnglish,modelChoice} from "../src/core/voice-files.ts";
import {DOWNLOADS} from "../src/core/vendor/tugboat-shared/speech.ts";
import {freePort,runCheck} from "./harness.mjs";

await runCheck({id:"voice-selection",shots:"previews/v0.2/voice-selection",brain:{lan:false}},async t=>{
  // The real sample host and paired phone, with tiny packs for this test
  // process only. No decoder, speech service or microphone should be used.
  const dir=t.brain.dir;
  Object.assign(process.env,{LOCALAPPDATA:dir,XDG_DATA_HOME:dir,CREW_TOOLS_DIR:dir,TUGBOAT_MODEL_DIR:dir,
    HUB_VOICE:"",HUB_WHISPER_BIN:process.execPath,HUB_WHISPER_MODEL:""});
  for(const [pin,bytes] of [[baseEnglish,"base"],[DOWNLOADS.model,"slow"]]){
    Object.assign(pin,{bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")});
  }
  const fast=modelChoice(process.env,"base.en"),standard=modelChoice(process.env,"small");
  mkdirSync(dirname(fast.preference),{recursive:true});
  writeFileSync(fast.preference,"auto\n");
  writeFileSync(fast.shared,"oops");
  writeFileSync(standard.shared,"slow");
  const start=async()=>demo({voice:true,hostPort:await freePort(),phonePort:await freePort()});
  let home=await start(),sent=0;
  async function screen(url,android=false){
    const ctx=await t.newContext({viewport:{width:android?390:820,height:820},reducedMotion:"reduce",
      ...(android?{userAgent:"Android TugboatHubScreen/3 HubConversation/2"}:{})});
    const page=await ctx.newPage();
    page.setDefaultTimeout(7000);
    page.on("pageerror",e=>t.errors.push(e.message));
    await page.addInitScript(()=>{
      window.voiceAttempts=0;
      window.SpeechRecognition=class{constructor(){window.voiceAttempts++;throw Error("Browser recognition");}};
      navigator.mediaDevices.getUserMedia=()=>{window.voiceAttempts++;throw Error("Microphone");};
    });
    await page.route("**/*",r=>{
      const u=new URL(r.request().url());
      if(u.hostname!=="127.0.0.1"||u.pathname==="/api/speech"){sent++;return r.abort();}
      return r.continue();
    });
    await page.goto(url);
    await page.locator("#tools-button").click();
    await page.locator("#recognition-now").waitFor();
    return page;
  }
  const poll=page=>page.evaluate(()=>window.dispatchEvent(new Event("online")));
  try{
    const pc=await screen(home.url);
    const text=page=>page.locator("#recognition").innerText();
    t.check("Automatic explains a rejected pack and the verified fallback",/Standard.*This PC[\s\S]*Automatic.*verification/.test(await text(pc)));
    await pc.locator("#recognition-setup summary").click();
    t.check("setup explains selection and restart",/restart.*Automatic.*Fast English.*Standard/is.test(await text(pc)));
    await t.shot("automatic",pc);
    const linked=await screen(home.phone,true);
    t.check("linked requests go to the PC and wake stays on the tablet",/Standard.*Home PC[\s\S]*tablet checks.*locally.*audio goes to the home PC/.test(await text(linked))&&
      !await linked.locator("#recognition-setup").isVisible());
    await t.shot("linked",linked);
    writeFileSync(fast.shared,"base");
    writeFileSync(fast.preference,"base.en\n");
    await poll(pc);
    await pc.locator("#recognition-next").filter({hasText:/Restart.*Fast English/}).waitFor();
    t.check("pending setup does not relabel the running model",(await pc.locator("#recognition-now").innerText()).includes("Standard"));
    home.close();
    await poll(linked);
    await linked.locator("#recognition-now").filter({hasText:/PC unreachable/}).waitFor();
    t.check("a dropped PC link cannot enable a different provider",await linked.evaluate(()=>hubVoice.local&&!window.voiceAttempts));
    await pc.close();
    await linked.close();
    home=await start();
    const fresh=await screen(home.url);
    t.check("the saved pin applies after restart",/Fast English.*This PC[\s\S]*Selected in voice setup/.test(await text(fresh)));
    t.check("speed advice knows Fast English is already active",await fresh.evaluate(async()=>
      /already active/.test((await import("/shell/hub-timing.js")).advice(3100,300,true))));
    await fresh.close();
    home.close();
    writeFileSync(fast.shared,"oops");
    home=await start();
    for(const [url,android] of [[home.url,false],[home.phone,true]]){
      const locked=await screen(url,android);
      t.check((android?"linked":"host")+" pin failure blocks alternate recognition",/Fast English unavailable.*verification/is.test(await text(locked))&&
        await locked.evaluate(()=>window.HUB_VOICE_LOCKED&&!window.hubVoice&&!window.HUB_LOCAL_SPEECH&&!window.voiceAttempts&&document.getElementById("speak").hidden));
      await locked.close();
    }
    t.check("no speech or external request during setup and reconnect",sent===0&&!t.errors.length,t.errors.join(", "));
  }finally{home.close();}
});
