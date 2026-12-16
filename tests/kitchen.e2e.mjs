import {readFileSync} from "node:fs";
import {runCheck} from "./harness.mjs";

await runCheck({id:"kitchen",shots:"previews/v0.2/kitchen",brain:{lan:true}},async t=>{
  await t.openWall();
  await t.setTime(7,40);
  await t.call("test.family");
  const page=await (await t.newContext({viewport:{width:1280,height:852}})).newPage();
  page.setDefaultTimeout(6500);
  page.on("pageerror",e=>t.errors.push(e.message));
  await page.goto(t.brain.url+"hub");
  const ask=async text=>{
    if(!await page.locator("#words").isVisible())await page.locator('#dock [data-open="request"]').click();
    await page.locator("#words").fill(text);
    await page.locator("#words").press("Enter");
  };
  const click=label=>page.getByRole("button",{name:label,exact:true}).click();
  const basket=page.locator("#basket");
  await ask("Please add milk to my grocery list");
  await basket.getByText("milk",{exact:true}).waitFor();
  await page.locator("#grocery").fill("Fresh basil");
  await click("Add shopping item");
  await basket.getByText("Fresh basil",{exact:true}).waitFor();
  await ask("Show me the shopping list");
  await page.locator("#reply").filter({hasText:"Fresh basil"}).waitFor();
  t.check("both input paths show one list",await basket.locator("label").count()===2);
  await basket.getByRole("checkbox",{name:"milk"}).click();
  await page.locator("#bought summary").waitFor();
  await page.reload();
  await page.locator("#shop").click();
  await page.locator("#bought summary").click();
  await page.locator("#bought").getByRole("checkbox",{name:"milk"}).click();
  await basket.getByText("milk",{exact:true}).waitFor();
  t.check("ticking survives reload and can be undone",await basket.locator("label").count()===2);
  await t.shot("shopping",page);
  await ask("Add peaches to the shopping list");
  await basket.getByText("peaches",{exact:true}).waitFor();
  await click("Undo addition");
  await basket.getByText("peaches",{exact:true}).waitFor({state:"detached"});
  t.check("undo leaves the other groceries intact",await basket.locator("label").count()===2);
  await ask("Schedule lunch with Sam tomorrow at noon");
  const sheet=page.locator("#sheet"), title=sheet.getByLabel("Event title");
  const destination=sheet.getByLabel("Calendar",{exact:true});
  await title.waitFor();
  t.check("calendar request is a draft",await title.inputValue()==="Lunch with Sam"&&await sheet.getByLabel("Start time").inputValue()==="12:00"&&await page.locator("#events").getByText("Lunch with Sam").count()===0);
  await t.shot("appointment",page);
  await click("Save to Hub");
  await click("Edit Lunch with Sam");
  await title.fill("Lunch with Sam");
  await click("Save changes");
  await page.getByRole("button",{name:"Edit Lunch with Sam"}).waitFor();
  await click("Edit Lunch with Sam");
  await click("Remove");
  await click("Confirm removal");
  await sheet.waitFor({state:"hidden"});
  await page.getByRole("button",{name:"Edit Lunch with Sam"}).waitFor({state:"detached"});
  t.check("event can be edited and removed",true);
  await page.reload();
  await click("Today");
  await page.locator("#open-agenda").click();
  await page.locator("#new-event").waitFor();
  await ask("Add a dentist appointment to my calendar tomorrow at three");
  await click("3:00 PM");
  await destination.selectOption("google");
  await sheet.getByRole("checkbox").check();
  await click("Prepare Google draft");
  const url=new URL(await sheet.locator(".external-draft a").getAttribute("href"));
  t.check("Google draft is local until expressly opened",url.origin==="https://calendar.google.com"&&url.searchParams.get("text")==="Dentist appointment"&&url.searchParams.get("dates")?.includes("/"));
  await click("Cancel");
  await sheet.waitFor({state:"hidden"});
  await click("Today");
  await page.locator("#open-agenda").click();
  await click("+ Event");
  await title.waitFor();
  t.check("remembers the chosen destination",await destination.inputValue()==="google");
  await destination.selectOption("file");
  await title.fill("Dinner, tea; "+("é".repeat(48)));
  await sheet.getByLabel("Start time").fill("19:00");
  const [file]=await Promise.all([page.waitForEvent("download"),click("Download .ics")]);
  const ics=readFileSync(await file.path(),"utf8");
  t.check("calendar import has UTC times, escaped punctuation and folded UTF-8 lines",ics.includes("SUMMARY:Dinner\\, tea\\; ")&&/DTSTART:\d{8}T\d{6}Z/.test(ics)&&ics.split("\r\n").every(line=>Buffer.byteLength(line)<=75));
  await click("Cancel");
  await page.reload();
  await click("Today");
  await page.locator("#open-agenda").click();
  await page.locator("#new-event").waitFor();
  t.check("remote drafts did not write to Hub",await page.locator("#events").getByText("Dinner, tea").count()===0);
  // Use a controllable clip source so cancellation races never touch a mic.
  const trial=await (await t.newContext({viewport:{width:1000,height:820}})).newPage();
  trial.setDefaultTimeout(5500);
  trial.on("pageerror",e=>t.errors.push(e.message));
  await trial.addInitScript(()=>{
    window.HUB_LOCAL_SPEECH=true;
    window.fakeClips=0;
    navigator.mediaDevices.getUserMedia=()=>{throw Error("Do not open a real microphone");};
  });
  await trial.route("**/shell/hub-record.js",r=>r.fulfill({contentType:"text/javascript",body:`
    export function record(signal,start,wake,quiet){
      if(!wake)throw Error("Expected a hands-free clip");
      window.fakeClips++;
      window.quiet=quiet;
      start();
      return new Promise((resolve,reject)=>{
        window.finishClip=()=>resolve(new Int16Array(5000));
        signal.addEventListener("abort",()=>{window.finishClip=null;reject(signal.reason);},{once:true});
      });
    }
  `}));
  let pending;
  const commands=[];
  trial.on("request",req=>{
    if(req.url().endsWith("/api/hub")&&req.postDataJSON().action==="voiceShortcut")commands.push(req.postDataJSON().params.text);
  });
  const transcripts=["Add oranges to the shopping list","Hey, Tug Boat, add peaches to the shopping list","Hey Tugboat, schedule lunch tomorrow at noon"];
  await trial.route("**/api/speech",async r=>{
    const text=transcripts.shift();
    if(!text)await new Promise(resolve=>{pending=resolve;});
    await r.fulfill({json:{ok:true,result:{text:text||"Hey Tugboat, add coffee to the shopping list"}}});
  });
  await trial.goto(t.brain.url+"hub");
  await trial.locator("#tools-button").click();
  const wake=trial.locator("#wake");
  await trial.locator("#read-replies").uncheck();
  await wake.click();
  await trial.locator("#wake-cancel").click();
  t.check("declining the wake trial leaves the microphone alone",await trial.evaluate(()=>!window.fakeClips));
  const begin=async()=>{
    await wake.click();
    await trial.locator("#wake-start").click();
  };
  const clip=async n=>{
    await trial.waitForFunction(i=>window.fakeClips===i,n);
    await trial.evaluate(()=>window.finishClip());
  };
  await begin();
  await clip(1);
  await clip(2);
  await clip(3);
  await trial.locator(".appointment").waitFor();
  t.check("only prefixed commands run and calendar review stops listening",
    commands.length===2&&commands[0]==="add peaches to the shopping list"&&await wake.getAttribute("aria-pressed")==="false");
  await trial.locator("#close").click();
  await trial.locator('#dock [data-open="request"]').click();
  await trial.locator("#words").fill("");
  await trial.locator("#tools-button").click();
  await begin();
  await clip(4);
  for(let i=0;i<100&&!pending;i++)await trial.waitForTimeout(15);
  if(!pending)throw Error("Missing delayed transcription");
  await wake.click();
  pending();
  await trial.waitForTimeout(150);
  t.check("a late transcript after Stop is discarded",commands.length===2&&await trial.locator("#words").inputValue()==="");
  await begin();
  await trial.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
  t.check("leaving Hub closes capture",await trial.evaluate(()=>!window.finishClip)&&await wake.getAttribute("aria-pressed")==="false");
  transcripts.push("Hey Tugboat, here's a question", "Hey Tugboat, add melon to the shopping list", "Hey Tugboat, another question");
  const beforeReview=await trial.evaluate(()=>fakeClips);
  await begin();
  await clip(beforeReview+1);
  await trial.locator("#voice").filter({hasText:"paused"}).waitFor();
  t.check("the PC releases capture during review and keeps Stop available",
    await trial.evaluate(()=>!window.finishClip)&&await trial.locator("#wake-stop").isVisible());
  await trial.locator("#dismiss").click();
  await clip(beforeReview+2);
  await trial.locator("#reply").filter({hasText:"Added melon"}).waitFor();
  t.check("closing review resumes the existing PC session for a clean turn",
    commands.at(-1)==="add melon to the shopping list"&&await wake.getAttribute("aria-pressed")==="true");
  await clip(beforeReview+3);
  await trial.locator("#voice").filter({hasText:"paused"}).waitFor();
  await trial.locator("#wake-stop").click();
  await trial.locator("#dismiss").click();
  t.check("Stop while paused disarms the PC even after closing review",
    await wake.getAttribute("aria-pressed")==="false"&&await trial.evaluate(i=>fakeClips===i&&!window.finishClip,beforeReview+3));
  await trial.locator("#tools-button").click();
  const follows=[];
  trial.on("request",req=>{
    if(req.url().endsWith("/api/hub")&&req.postDataJSON().action==="conversation")follows.push(req.postDataJSON().params.text);
  });
  const startAt=await trial.evaluate(()=>fakeClips);
  transcripts.push("Hey Tugboat, weather today","What about tomorrow?","Will it rain?","What time?",
    "What about Thursday?","Hey Tugboat, check the weather","Thanks!","What about tomorrow?");
  await wake.click();
  await trial.locator("#wake-follow").check();
  await trial.locator("#wake-start").click();
  await clip(startAt+1);
  await trial.waitForFunction(()=>!!window.quiet);
  await clip(startAt+2);
  await clip(startAt+3);
  await clip(startAt+4);
  await trial.waitForFunction(n=>fakeClips===n&&!!window.quiet,startAt+5);
  t.check("a PC conversation keeps listening after every reply",await trial.locator("#voice-label").filter({hasText:"No name needed"}).isVisible());
  await trial.evaluate(()=>quiet());
  await clip(startAt+5);
  await clip(startAt+6);
  await clip(startAt+7);
  await clip(startAt+8);
  await trial.waitForFunction(n=>fakeClips===n,startAt+9);
  t.check("the PC remembers the day, then requires the name after silence or thanks",
    follows.join()==="Weather tomorrow,Will it rain tomorrow,What time will it rain tomorrow"&&commands.at(-1)==="check the weather");
  const actions=await trial.evaluate(()=>fakeClips);
  transcripts.push("Hey Tugboat, what day is it?", "Set a timer for six minutes", "How much longer?",
    "Add tea to the shopping list", "Add coffee too", "Add peers to the shopping list", "Add jam to the shopping list");
  await clip(actions);
  await clip(actions+1);
  await trial.locator("#reply").filter({hasText:"Started a timer"}).waitFor();
  await clip(actions+2);
  await trial.locator("#reply").filter({hasText:"left"}).waitFor();
  await clip(actions+3);
  await trial.locator("#reply").filter({hasText:"Added tea"}).waitFor();
  await clip(actions+4);
  await trial.locator("#reply").filter({hasText:"Added coffee"}).waitFor();
  t.check("a PC conversation crosses questions, timers and groceries without repeating the name",
    follows.slice(-4).join("|")==="Set a timer for six minutes|Show timers|Add tea to the shopping list|Add coffee to the shopping list");
  await clip(actions+5);
  await trial.locator("#voice").filter({hasText:"paused"}).waitFor();
  t.check("an uncertain item during a conversation enters review without saving",await trial.locator("#use-item").isVisible()&&
    await trial.locator("#words").inputValue()==="Add peers to the shopping list");
  await trial.locator("#dismiss").click();
  await clip(actions+6);
  await trial.waitForFunction(n=>fakeClips===n,actions+7);
  t.check("closing a review requires the name again",follows.at(-1)==="Add peers to the shopping list"&&
    await trial.locator("#words").inputValue()==="");
  await trial.locator("#wake-stop").click();
  await trial.locator("#tools-button").click();
  await wake.click();
  t.check("the next PC session asks again",!await trial.locator("#wake-follow").isChecked());
  const boundary=await trial.evaluate(()=>{
    const timer=window.setTimeout;
    window.setTimeout=(run,ms,...args)=>{
      if(ms===15*60*1000){
        window.expireTrial=run;
        window.setTimeout=timer;
      }
      return timer(run,ms,...args);
    };
    return fakeClips;
  });
  transcripts.push("Hey Tugboat, weather today","And tomorrow?");
  await trial.locator("#wake-follow").check();
  await trial.locator("#wake-start").click();
  await clip(boundary+1);
  await trial.waitForFunction(n=>fakeClips===n&&!!window.quiet,boundary+2);
  await trial.evaluate(()=>expireTrial());
  await clip(boundary+2);
  await trial.waitForFunction(n=>fakeClips===n&&!!window.quiet,boundary+3);
  await trial.evaluate(()=>quiet());
  t.check("the trial finishes a conversation then disarms instead of starting a new wait",
    follows.at(-1)==="Weather tomorrow"&&await wake.getAttribute("aria-pressed")==="false"&&await trial.evaluate(()=>!window.finishClip));
  const atStop=await trial.evaluate(()=>fakeClips);
  transcripts.push("Stop listening", "Hey Tugboat, stop listening.");
  if(!await wake.isVisible())await trial.locator("#tools-button").click();
  await begin();
  await clip(atStop+1);
  await clip(atStop+2);
  await trial.waitForFunction(()=>document.getElementById("wake").getAttribute("aria-pressed")==="false");
  t.check("only an addressed stop ends wake capture and releases the PC mic",
    await trial.evaluate(n=>fakeClips===n&&!window.finishClip,atStop+2));
  await trial.reload();
  await trial.locator("#tools-button").click();
  await wake.waitFor();
  t.check("listening never restarts after refresh",await trial.evaluate(()=>!window.fakeClips));
  // The real Android service polls hubVoice.busy() between utterances.
  // Hold playback open until the test ends it. No live microphone or voice model.
  const linked=await (await t.newContext({userAgent:"Android TugboatHubScreen/2",viewport:{width:700,height:950}})).newPage();
  linked.setDefaultTimeout(7000);
  linked.on("pageerror",e=>t.errors.push(e.message));
  await linked.addInitScript(()=>{
    window.HUB_NEURAL_VOICE=true;
    window.played=0;
    window.AudioContext=class {
      state="running";
      async resume(){}
      async decodeAudioData(){return {};}
      createBufferSource(){
        return {connect(){},disconnect(){},start(){
          window.played++;
          window.endVoice=()=>this.onended();
        },stop(){this.onended?.();}};
      }
    };
  });
  const voices=[];
  let failVoice=false;
  await linked.route("**/api/hub",r=>{
    const {action,params}=r.request().postDataJSON();
    if(action!=="speakReply")return r.continue();
    voices.push(params.voice);
    return r.fulfill({status:failVoice?503:200,contentType:"audio/wav",body:Buffer.alloc(100)});
  });
  await linked.goto(t.brain.url+"hub");
  await linked.waitForFunction(()=>window.hubKitchen&&window.hubVoice);
  await linked.locator("#tools-button").click();
  await linked.locator("#reply-voice").selectOption("michael");
  await linked.locator("#hear-voice").click();
  await linked.waitForFunction(()=>window.played===1);
  await linked.evaluate(()=>window.endVoice());
  await linked.locator("#reply-state").filter({hasText:"Sound test finished"}).waitFor();
  t.check("tablet can check the speaker with no recording",voices.join()==="michael");
  await linked.evaluate(()=>{hubVoice.receive(hubVoice.begin(true),"Hey Tugboat, add spinach to the shopping list");});
  await linked.waitForFunction(()=>window.played===2);
  t.check("tablet waits for spoken feedback before listening again",await linked.evaluate(()=>hubVoice.busy())&&voices.join()==="michael,michael");
  await linked.evaluate(()=>window.endVoice());
  await linked.waitForFunction(()=>!hubVoice.busy());
  t.check("spoken additions leave the active panel in place",await linked.locator("#tools").isVisible());
  await linked.locator("#shop").click();
  await linked.locator("#basket").getByText("spinach",{exact:true}).waitFor();
  await linked.evaluate(()=>{
    window.nativeLines=[];
    const channel=new MessageChannel();
    channel.port1.onmessage=e=>window.nativeLines.push(e.data);
    window.dispatchEvent(new MessageEvent("message",{data:"hub-replies",ports:[channel.port2]}));
  });
  failVoice=true;
  await linked.evaluate(()=>{hubVoice.receive(hubVoice.begin(true),"Hey Tugboat, add onions to the shopping list");});
  await linked.waitForFunction(()=>window.nativeLines.some(line=>line.includes("onions"))&&!hubVoice.busy());
  t.check("failed PC speech falls back once without repeating the action",await linked.locator("#basket").getByText("onions",{exact:true}).count()===1&&await linked.evaluate(()=>window.nativeLines.filter(Boolean).length===1));
  failVoice=false;
  await linked.evaluate(()=>{hubVoice.receive(hubVoice.begin(true),"Hey Tugboat, add lemons to the shopping list");});
  await linked.waitForFunction(()=>window.played===3);
  await linked.evaluate(()=>window.hubVoice.cancel());
  await linked.waitForFunction(()=>!hubVoice.busy());
  t.check("Stop cancels audio without invoking the fallback voice",await linked.evaluate(()=>window.nativeLines.filter(Boolean).length===1));
  await linked.locator("#tools-button").click();
  await linked.locator("#read-replies").uncheck();
  await linked.locator("#shop").click();
  await linked.evaluate(()=>hubVoice.receive(hubVoice.begin(true),"Hey Tugboat, add limes to the shopping list"));
  await linked.locator("#basket").getByText("limes",{exact:true}).waitFor();
  t.check("silent mode skips both PC and tablet voices",voices.length===4&&await linked.evaluate(()=>window.nativeLines.filter(Boolean).length===1));
  const say=words=>linked.evaluate(line=>hubVoice.receive(hubVoice.begin(),line),words);
  await say("Schedule a dentist appointment tomorrow at three");
  const event=linked.locator("dialog .appointment");
  await event.waitFor();
  await say("Actually, make it four.");
  t.check("a spoken time correction still requires AM or PM",(await event.locator(".appointment-help").textContent()).includes("AM or PM"));
  await say("P.M.");
  const at=event.getByLabel("Start time");
  t.check("time, date and destination are read back before saving",await at.inputValue()==="16:00"&&
    /4:00 PM.*Hub/.test(await event.locator(".appointment-help").textContent()));
  const late=await linked.evaluate(()=>hubVoice.begin());
  await at.fill("15:30");
  await linked.evaluate(id=>hubVoice.receive(id,"Make it five PM"),late);
  t.check("a late correction cannot overwrite an edit",await at.inputValue()==="15:30");
  await say("Cancel");
  await event.waitFor({state:"hidden"});
  t.check("cancel discards the draft and original utterance",await linked.locator("#words").inputValue()==="");
});
