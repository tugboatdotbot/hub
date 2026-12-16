import {runCheck} from "./harness.mjs";
import {speechFixture} from "./hub-speech-fixture.mjs";

await runCheck({id:"hub-timer",shots:"previews/v0.2/hub-timer",brain:{lan:true}},async t=>{
  await t.openWall();
  await t.setTime(13,10);
  await t.call("test.family");
  const p=await (await t.newContext({viewport:{width:1097,height:686},reducedMotion:"reduce"})).newPage();
  p.setDefaultTimeout(8500);
  p.on("pageerror",e=>t.errors.push(e.message));
  const hear=await speechFixture(p);
  // Run the actual chime synthesis into memory with no audio device.
  await p.addInitScript(()=>{
    window.samples=[];
    window.AudioContext=class {
      constructor(){
        this.state="running";
        this.make();
        window.chimeContext=this;
      }
      make(){
        this.ctx=new OfflineAudioContext(1,3*24000,24000);
        this.destination=this.ctx.destination;
        this.currentTime=0;
        this.starts=0;
      }
      createOscillator(){this.starts++;return this.ctx.createOscillator();}
      createGain(){return this.ctx.createGain();}
      async measure(){
        const buffer=await this.ctx.startRendering();
        const level=buffer.getChannelData(0).reduce((v,x)=>Math.max(v,Math.abs(x)),0);
        window.samples.push({level,starts:this.starts});
        this.make();
        return level>.01&&level<1;
      }
      close(){this.state="closed";return Promise.resolve();}
    };
  });
  await p.goto(t.brain.url+"hub");
  const $=id=>p.locator("#"+id);
  const click=(page,name)=>page.getByRole("button",{name,exact:true}).click();
  const poll=async page=>{
    const step=page.waitForResponse(r=>r.url().endsWith("/api/hub")&&r.request().postDataJSON()?.action==="home");
    await page.evaluate(()=>window.dispatchEvent(new Event("online")));
    await step;
  };
  const timers=$("timers"),rows=timers.locator(".line"),modal=$("share-review");
  const start=$("timer-start"),name=$("timer-name"),minutes=$("minutes"),seconds=$("seconds");
  const touch=async()=>{await click(p,"Today");await $("open-timer").click();};
  const finish=async()=>{
    await click(p,"Cancel timer");
    t.check("one accidental tap cannot cancel a running timer",await timers.isVisible()&&
      await timers.getByText("Confirm cancel").isVisible());
    await click(p,"Confirm cancel");
    await timers.waitFor({state:"hidden"});
  };
  const sent=[];
  p.on("request",r=>{
    if(!r.url().endsWith("/api/hub"))return;
    const {action,params}=r.postDataJSON();
    if(action==="startTimer")sent.push(params);
  });
  await hear("Could you set a timer for two minutes and thirty seconds?");
  await rows.filter({hasText:"2 minutes and 30 seconds"}).waitFor();
  t.check("one mixed duration starts on speech with a spoken duration",
    (await p.evaluate(()=>responses)).includes("Started a timer for 2 minutes and 30 seconds.")&&await modal.isHidden());
  await finish();
  await hear("Set a timer for 1:30");
  await $("voice").filter({hasText:/one time/}).waitFor();
  t.check("ambiguous dictation offers a specific example and runs nothing",
    await timers.isHidden()&&await $("words").inputValue()==="Set a timer for 1:30");
  await $("words").fill("");
  await $("dismiss").click();

  await hear("Set a pasta timer for ten minutes");
  await modal.waitFor();
  t.check("a spoken label needs a separate start",await $("share-text").inputValue()==="pasta"&&
    /10 minutes/.test(await $("share-heading").innerText())&&await timers.isHidden()&&!sent.length);
  await t.shot("named",p);
  await $("share-text").fill("Spaghetti");
  await p.keyboard.press("Escape");
  await $("words").press("Enter");
  await modal.waitFor();
  t.check("review after Back keeps the edited timer name",await $("share-text").inputValue()==="Spaghetti");
  await $("share-cancel").click();
  t.check("cancelling the review leaves the painting clear",await timers.isHidden()&&!sent.length);
  await hear("Set a timer for twenty-five minutes for the lasagna");
  await $("share-text").fill("Lasagna");
  await $("share-save").click();
  await rows.filter({hasText:"Lasagna"}).waitFor();
  t.check("only confirmed words appear on the wall and speech leaves out the label",
    sent.length===1&&sent[0].label==="Lasagna"&&sent[0].seconds===1500&&
    !(await p.evaluate(()=>responses)).some(s=>/lasagna|pasta|spaghetti/i.test(s)));
  await touch();
  t.check("no timer sound without a tap",await $("timer-chime").getAttribute("aria-pressed")==="false"&&
    await p.evaluate(()=>!window.chimeContext));
  await $("timer-chime").click();
  t.check("the sample renders a two-note chime in memory",await p.evaluate(()=>chimeContext.measure())&&
    await $("timer-chime").getAttribute("aria-pressed")==="true");
  await minutes.fill("0");
  await seconds.fill("0");
  await start.click();
  await $("timer-problem").filter({hasText:"1 second"}).waitFor();
  await minutes.fill("1440");
  await seconds.fill("1");
  await start.click();
  t.check("zero and more than a day wait for correction",sent.length===1);
  await seconds.fill("30");
  await name.fill("Tea");
  await click(p,"3 min");
  t.check("changing minutes on a draft leaves the seconds and name alone",
    await minutes.inputValue()==="3"&&await seconds.inputValue()==="30"&&await name.inputValue()==="Tea"&&sent.length===1);
  await t.shot("custom",p);
  await p.keyboard.press("Escape");
  await touch();
  t.check("Back leaves a touch draft intact",await name.inputValue()==="Tea"&&await minutes.inputValue()==="3");
  for(const [width,height] of [[360,740],[650,320],[1097,686]]){
    await p.setViewportSize({width,height});
    await start.scrollIntoViewIfNeeded();
    t.check("touch controls fit at "+width,await start.evaluate(button=>{
      const r=button.getBoundingClientRect(),box=document.querySelector("#content");
      return box.scrollWidth<=box.clientWidth+1&&button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }));
    if(width===360)await t.shot("portrait",p);
  }
  // The server receives the request, but both this reply and the first
  // check for a receipt disappear. A manual retry must use the same ID.
  const drop=async route=>{
    const action=route.request().postDataJSON()?.action;
    if(action==="startTimer")await route.fetch();
    if(action==="receipt"||action==="startTimer")return route.abort();
    return route.continue();
  };
  await p.route("**/api/hub",drop);
  await start.click();
  await $("timer-problem").filter({hasText:/No confirmation/}).waitFor();
  await rows.filter({hasText:"Tea"}).waitFor();
  t.check("an uncertain start keeps its label and offers an explicit retry",await name.evaluate(n=>n.readOnly)&&
    await start.innerText()==="Retry"&&sent.length===2);
  await p.unroute("**/api/hub",drop);
  await start.click();
  await $("surface").waitFor({state:"hidden"});
  t.check("retry cannot duplicate a timer",sent.length===3&&sent[1].requestId===sent[2].requestId&&
    sent[2].seconds===210&&await rows.count()===2&&await name.inputValue()==="");
  await t.shot("pair",p);
  await $("shop").click();
  await $("grocery").fill("Farm bread");
  await rows.filter({hasText:"Tea"}).getByText("Cancel timer").click();
  await $("grocery").focus();
  t.check("a tap away disarms cancellation",await timers.getByText("Confirm cancel").count()===0);
  await t.advance(212000);
  await poll(p);
  const tea=rows.filter({hasText:"Tea"});
  await tea.getByText("Got it").waitFor();
  t.check("the start notice leaves when the timer finishes",!await $("reply").textContent());
  await poll(p);
  t.check("one chime at expiry across repeated polls",await p.evaluate(async()=>await chimeContext.measure()&&
    samples.length===2&&samples.every(s=>s.starts===6)));
  for(const [width,height] of [[686,1097],[360,720],[650,320],[1097,686]]){
    await p.setViewportSize({width,height});
    t.check("an alarm stays reachable over Shopping at "+width,await tea.getByText("Got it").evaluate(b=>{
      const r=b.getBoundingClientRect(),m=document.getElementById("messages");
      return m.scrollWidth<=m.clientWidth+1&&r.height>=44&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }));
    if(width===686||width===1097)await t.shot("shopping-"+width,p);
  }
  await tea.getByText("Got it").click();
  t.check("acknowledging a timer preserves unsent groceries",await $("grocery").inputValue()==="Farm bread"&&await $("shopping").isVisible());
  await $("grocery").fill("");
  await $("dismiss").click();
  await tea.waitFor({state:"hidden"});
  t.check("acknowledgment leaves the other timer running",await rows.count()===1&&
    await rows.getByRole("button").getAttribute("aria-description")==="Lasagna");

  await touch();
  await $("timer-chime").click();
  t.check("turning the chime off releases the audio device",await p.evaluate(()=>chimeContext.state==="closed")&&
    await $("timer-chime").getAttribute("aria-pressed")==="false");
  await $("dismiss").click();
  const linked=await t.openPhone();
  linked.setDefaultTimeout(8500);
  await linked.addInitScript(()=>{window.AudioContext=undefined;});
  await linked.goto(t.brain.phoneUrl+"hub");
  const on=id=>linked.locator("#"+id);
  await on("timers").filter({hasText:/left/}).waitFor();
  t.check("a screen awaiting approval has no label or controls",
    !/Lasagna/.test(await on("timers").innerText())&&!await on("timers").locator("button").count());
  await $("tools-button").click();
  await $("access").click();
  await click(p,"Allow kitchen controls");
  await p.getByRole("button",{name:"Stop kitchen controls"}).waitFor();
  await poll(linked);
  await on("timers").filter({hasText:"Lasagna"}).waitFor();
  await click(linked,"Today");
  await on("open-timer").click();
  t.check("no audio support still offers visual timers",await on("timer-chime").isHidden()&&
    /Visual alerts only/.test(await on("timer-sound").innerText()));
  await on("timer-name").fill("Bread");
  await on("minutes").fill("90");
  await on("timer-start").click();
  await on("timers").locator(".line").filter({hasText:"Bread"}).locator("strong").filter({hasText:/^1:/}).waitFor();
  t.check("an approved screen can cancel only its own timers",await on("timers").locator("button").count()===1);
  const dropHome=route=>route.request().postDataJSON()?.action==="home"?route.abort():route.continue();
  await linked.route("**/api/hub",dropHome);
  await linked.evaluate(()=>window.dispatchEvent(new Event("online")));
  await on("offline").waitFor();
  t.check("an outage hides the household names and controls",!await on("timers").textContent());
  await linked.unroute("**/api/hub",dropHome);
  await poll(linked);
  await on("timers").filter({hasText:"Bread"}).waitFor();
  t.check("unchanged timers return after a connection break",/Lasagna/.test(await on("timers").innerText()));
  await click(linked,"Cancel timer");
  await click(linked,"Confirm cancel");
  await on("timers").filter({hasText:"Bread"}).waitFor({state:"hidden"});
  await click(linked,"Today");
  await on("open-timer").click();
  await on("timer-name").fill("Private draft");
  await linked.locator('#dock [data-open="request"]').click();
  await on("words").fill("Start a 5 minute timer for eggs");
  await on("words").press("Enter");
  await on("share-review").waitFor();
  await click(p,"Stop kitchen controls");
  await p.getByRole("button",{name:"Allow kitchen controls"}).waitFor();
  await poll(linked);
  await on("share-review").waitFor({state:"hidden"});
  t.check("revocation withdraws the review and clears both drafts",!await on("words").inputValue()&&
    !await on("share-text").inputValue()&&!await on("timer-name").inputValue()&&!/Lasagna/.test(await on("timers").innerText()));
  await $("close").click();
  await $("dismiss").click();
  await finish();
});
