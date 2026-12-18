// Real wall and paired phone. Recognition is the only simulated browser service.
import {runCheck} from "./harness.mjs";
import {readFileSync} from "node:fs";
const {toMeadow,toAssistant}=JSON.parse(readFileSync(new URL("./fixtures/household-task.v1.json",import.meta.url)));
await runCheck({id:"hub",shots:"previews/v0.2/hub",brain:{lan:true,weather:"rain",args:["--calendar-sample"]}},async t=>{
  const wall=await t.openWall();
  await t.setTime(7,40);
  await t.call("test.family");
  await t.call("test.calendars",{add:true});
  await wall.waitForFunction(()=>window.__shell.state().slices.calendar.calendars.length===3);
  const phone=await t.openPhone({whose:"Lee"});
  const context=await t.newContext({viewport:{width:1280,height:800}});
  const page=await context.newPage();
  page.on("pageerror",e=>t.errors.push(e.message));
  page.setDefaultTimeout(8500);
  phone.setDefaultTimeout(8500);
  const click=(p,name)=>p.getByRole("button",{name,exact:true}).click();
  const ask=async text=>{
    if(!await page.locator("#words").isVisible())await page.locator('#dock [data-open="request"]').click();
    await page.locator("#words").fill(text);
    await click(page,"Go");
    await page.waitForFunction(()=>!document.querySelector("#words").value);
  };
  const fits=p=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
  await page.addInitScript(()=>{
    window.SpeechRecognition=class {
      start(){ window.heard=this; }
      abort(){ window.stopped=true; }
    };
  });
  await page.goto(t.brain.url+"hub");
  await page.locator("#clock").waitFor();
  t.check("the wall opens on the painting with no forms",await page.locator("#surface").isHidden());
  await page.locator("#painting").click({position:{x:10,y:280}});
  await page.locator("#open-agenda").click();
  await page.locator(".event").first().waitFor();
  await click(page,"More");
  await click(page,"What’s new");
  const version=JSON.parse(readFileSync(new URL("../src/version.json",import.meta.url),"utf8")).version;
  t.check("current release notes match the running Hub",(await page.locator("#inside h3").first().innerText()).startsWith("v"+version+" "));
  await click(page,"Close");

  // A link click commits navigation before the browser has fetched the
  // modules. Reproduce a cold start without relying on a specific CPU speed.
  const release=Promise.withResolvers();
  await phone.route("**/shell/hub.js",async route=>{
    await release.promise;
    await route.continue();
  },{times:1});
  const opening=phone.locator('a[href="/hub"]').click();
  try{
    await phone.locator("#opening a").waitFor();
    t.check("a slow start offers a retry and no unresponsive shortcuts",
      await phone.locator("#opening a").isVisible()&&await phone.locator("#dock").isHidden()&&
      await phone.locator("#painting").isHidden()&&await phone.locator("#utilities").isHidden());
  }finally{release.resolve();await opening;}
  await click(phone,"Today");
  await phone.locator("#open-jobs").click();
  await phone.getByText(/Ask the host to approve/).waitFor();
  await click(page,"Access");
  await click(page,"Link a screen");
  await page.getByRole("heading",{name:"Link a screen"}).waitFor();
  if((await t.state()).phone.urls.length){
    const qr=page.locator(".pairing meadow-qr");
    await qr.waitFor();
    await page.locator("#inside").getByRole("button",{name:"Wall",exact:true}).click();
    t.check("wall pairing uses a one-use fragment",/\/wall#\d{6}$/.test(await qr.getAttribute("text")));
    await page.locator("#inside").getByRole("button",{name:"Phone",exact:true}).click();
    t.check("phone pairing opens the owner choice",/\/#\d{6}$/.test(await qr.getAttribute("text")));
  }
  await click(page,"Close");
  t.check("closing clears the pairing digits",!await page.locator("meadow-qr").count());
  await click(page,"Access");
  await click(page,"Turn on");
  await page.getByText("Enabled on walls").waitFor();
  await wall.waitForFunction(()=>window.__shell.state().morningOn);
  t.check("real morning preference reaches the wall",!!(await t.state()).morningOn);
  await click(page,"Approve");
  await page.getByText("Revoke",{exact:true}).waitFor();
  await page.locator(".senders summary").click();
  await click(page,"Create key");
  const secret=await page.getByLabel("Private connection key").inputValue();
  await click(page,"Close");
  t.check("key disappears on dismissal",await page.locator("#inside input").count()===0);
  const post=(data,headers={},url=t.brain.url)=>fetch(url+"api/household/v1",{
    method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+secret,...headers},body:JSON.stringify(data)});
  const poll={version:1,shareId:toMeadow.shareId};
  const receipt=async (i,p=poll)=>{
    const r=await post(p);
    t.check("receipt "+(i+1)+" is limited to this job",r.ok&&JSON.stringify(await r.json())===JSON.stringify(toAssistant[i]));
  };
  t.check("browser requests rejected",(await post(toMeadow,{Origin:t.brain.url.slice(0,-1)})).status===401);
  t.check("no device-side exchange",!(await post(toMeadow,{Origin:t.brain.phoneUrl.slice(0,-1)},t.brain.phoneUrl)).ok);
  await receipt(0,toMeadow);
  await click(page,"Today");
  await page.locator("#open-jobs").click();
  await page.locator("#task").fill("Water the kitchen herbs");
  await click(page,"Add");
  await page.getByText("Water the kitchen herbs",{exact:true}).waitFor();
  await page.locator("#up").click();
  await page.locator("#open-agenda").click();
  await page.locator(".upcoming").waitFor();
  await page.locator("#up").click();
  await page.locator("#open-jobs").click();
  await phone.getByText(toMeadow.text,{exact:true}).waitFor();
  const job=phone.locator(".task").filter({hasText:toMeadow.text});
  await job.getByText("I’ll do it").click();
  await job.getByText("You took this").waitFor();
  await receipt(1);
  await page.getByText("Taken",{exact:true}).waitFor();
  t.check("wall hides the claimant",!(await page.locator("#tasks").innerText()).includes("Lee"));
  t.check("calendar honors hidden detail",!/standup/i.test(await page.locator("#events").innerText()));
  t.check("phone fits",await fits(phone));
  await phone.locator("#jobs").scrollIntoViewIfNeeded();
  await t.shot("phone",phone);
  await job.getByText("Done",{exact:true}).click();
  await phone.locator("#finished summary").filter({hasText:/Recently finished/}).waitFor();
  await receipt(2,toMeadow);
  // A slow request must be able to time out even if the next poll comes due.
  // Hold the response for longer than one poll, then simulate a lost connection.
  const outage=await phone.evaluate(async()=>{
    const real=window.fetch;
    let polls=0;
    const pending=Promise.withResolvers();
    window.fetch=(url,options)=>{
      if(url!=="/api/hub"||JSON.parse(options.body).action!=="home")return real(url,options);
      polls++;
      return pending.promise;
    };
    try{
      window.dispatchEvent(new Event("pageshow"));
      await new Promise(resolve=>setTimeout(resolve,4300));
      pending.reject(new DOMException("Timed out","TimeoutError"));
      await new Promise(resolve=>setTimeout(resolve,0));
      const get=id=>document.getElementById(id);
      return {polls,offline:!get("offline").hidden,
        hidden:get("finished").hidden&&get("add").hidden&&!get("count").textContent&&
          !get("tasks").children.length&&!get("events").children.length&&get("how").textContent.includes("Reconnecting")};
    }finally{window.fetch=real;}
  });
  t.check("slow refreshes never overlap or hide a timeout",outage.polls===1&&outage.offline,JSON.stringify(outage));
  t.check("offline phone clears old counts, private rows and actions",outage.hidden);
  await phone.locator("#offline").waitFor({state:"hidden"});
  await phone.locator("#finished summary").filter({hasText:/Recently finished/}).waitFor();
  t.check("approved phone recovers its tasks without reloading",await phone.locator("#add").isVisible()&&
    (await phone.locator("#tasks").innerText()).includes("Water the kitchen herbs")&&
    (await phone.locator("#history").textContent()).includes(toMeadow.text));
  await page.locator("#finished summary").filter({hasText:/Recently finished/}).waitFor();
  await page.locator("#dismiss").click();
  for(const [name,width,height] of [["landscape",1280,800],["portrait",686,1097],["tablet",1097,686],["compact",360,780]]) {
    await page.setViewportSize({width,height});
    t.check(name+" fits",await fits(page));
    await page.evaluate(()=>window.scrollTo(0,0));
    await t.shot(name,page);
    await click(page,"Today");
    t.check(name+" Today fits",await fits(page)&&await page.locator("#today").isVisible());
    await t.shot(name+"-today",page);
    await page.locator("#dismiss").click();
  }
  await ask("What’s my schedule for Wednesday?");
  await page.locator("#chosen").filter({hasText:"Wednesday"}).waitFor();
  t.check("shared screen explains personal queries",(await page.locator("#reply").innerText()).includes("approved phone"));
  await ask("Set a five minute timer");
  await page.locator("#timers").filter({hasText:"left"}).waitFor();
  await click(page,"Cancel timer");
  await click(page,"Confirm cancel");
  await page.locator("#timers").waitFor({state:"hidden"});
  await ask("Set a 1 second timer");
  await click(page,"Got it");
  await page.locator("#timers").waitFor({state:"hidden"});
  t.check("started, canceled and acknowledged from Hub",true);
  await click(page,"Speak");
  await click(page,"Stop");
  await page.evaluate(()=>window.heard.onresult({results:[[{transcript:"Add task do not send"}]]}));
  t.check("stopping discards late words",await page.locator("#words").inputValue()==="");
  const dictate=async text=>{
    await click(page,"Speak");
    await page.evaluate(transcript=>window.heard.onresult({results:[[{transcript}]]}),text);
  };
  await dictate("Start a timer for two minutes");
  await page.locator("#timers").filter({hasText:"left"}).waitFor();
  t.check("dictated timer starts without Go",await page.locator("#words").inputValue()==="");
  await click(page,"Cancel timer");
  await click(page,"Confirm cancel");
  await page.locator("#timers").waitFor({state:"hidden"});
  await dictate("Add apples to our shopping list");
  await page.locator("#reply").filter({hasText:"Added apples"}).waitFor();
  t.check("simple dictated shopping addition runs once",await page.locator("#words").inputValue()==="");
  await dictate("Show our calendar Wednesday");
  await page.locator("#voice").filter({hasText:"choose Go"}).waitFor();
  await click(page,"Go");
  await page.locator("#chosen").filter({hasText:"Wednesday"}).waitFor();
  await ask("How about Thursday?");
  await page.locator("#chosen").filter({hasText:"Thursday"}).waitFor();
  t.check("follow-up uses the last calendar question",true);
  await click(page,"Speak");
  await page.evaluate(()=>window.heard.onresult({results:[[{transcript:"Make me a gardening applet"}]]}));
  t.check("dictation alone changes nothing",await page.locator("#words").inputValue()==="Make me a gardening applet"&&page.url().endsWith("/hub"));
  await page.locator("#words").fill("Make me a gardening applet for herbs");
  await click(page,"Go");
  await page.waitForURL("**/catalog#create");
  t.check("only a draft prompt reaches the editor",await page.getByLabel("Your idea",{exact:true}).inputValue()==="Make me a gardening applet for herbs");
  await click(page,"Speak");
  await page.evaluate(()=>window.heard.onresult({results:[[{transcript:"and mint"}]]}));
  t.check("catalog dictation remains editable",(await page.getByLabel("Your idea",{exact:true}).inputValue()).endsWith("and mint"));
  await page.reload();
  await page.getByRole("heading",{name:"Start from a template"}).waitFor();
  t.check("prompt is used once",!(await page.getByLabel("Your idea",{exact:true}).count()));
  await page.goto(t.brain.url+"hub");
  await click(page,"More");
  await click(page,"Access");
  const android=await (await t.newContext({userAgent:"TugboatHubScreen/2"})).newPage();
  android.setDefaultTimeout(8500);
  await android.goto(t.brain.url+"hub");
  await android.waitForFunction(()=>window.hubKitchen&&window.hubVoice);
  const hear=text=>android.evaluate(s=>hubVoice.receive(hubVoice.begin(true),s),text);
  const shortcuts=[];
  android.on("request",r=>{
    if(r.url().endsWith("/api/hub")&&r.postDataJSON()?.action==="voiceShortcut")shortcuts.push(r.postDataJSON().params.text);
  });
  await hear("Add pears to the shopping list");
  await hear("Hey Tugboats add pears to the shopping list");
  await hear("Hey, Tug Boat! Add pears to the shopping list");
  await android.locator("#reply").filter({hasText:"Added pears"}).waitFor();
  t.check("Android requires the wake phrase and submits only once",shortcuts.length===1&&shortcuts[0]==="Add pears to the shopping list");
  await hear("Hey Tugboat, show our calendar Wednesday");
  await android.locator("#voice").filter({hasText:"choose Go"}).waitFor();
  t.check("Android waits for review and protects the draft",await android.evaluate(()=>hubVoice.begin(true)===0&&document.querySelector("#words").value==="show our calendar Wednesday"));
  await android.close();
  await page.locator(".senders summary").click();
  await click(page,"Disconnect");
  await click(page,"Disconnect now");
  await page.getByRole("button",{name:"Disconnect"}).waitFor({state:"detached"});
  t.check("revocation stops both uploads and status checks",(await post(toMeadow)).status===401&&(await post(poll)).status===401);
});
