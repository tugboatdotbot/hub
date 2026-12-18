// A new saved home on loopback. No microphone, model, account or real device.
import {runCheck} from "./harness.mjs";

await runCheck({id:"hub-feedback",shots:"previews/v0.2/hub-feedback",
  brain:{lan:true,test:false,weather:false,args:["--saved-home"]}},async t=>{
  await t.openWall();
  const tab=await t.openPhone({size:{width:1097,height:686}});
  await tab.addInitScript(()=>{
    Object.defineProperty(navigator,"userAgent",{value:"Android TugboatHubScreen/3 HubPainting/1 HubVoice/1 HubConversation/2 HubStop/1"});
    window.HUB_LOCAL_SPEECH=true;
    localStorage.setItem("hub.spoken","off");
    localStorage.setItem("hub.welcome.linked","later");
  });
  const pc=await (await t.newContext({viewport:{width:1240,height:800},reducedMotion:"reduce"})).newPage();
  pc.on("pageerror",e=>t.errors.push(e.message));
  const calls=[];
  for(const p of [pc,tab]){
    p.setDefaultTimeout(6000);
    p.on("request",r=>{
      if(!r.url().endsWith("/api/hub"))return;
      const {action,params}=r.postDataJSON();
      if(action!=="home")calls.push({p,action,params});
    });
  }
  const $=id=>pc.locator("#"+id);
  const click=(p,name)=>p.getByRole("button",{name,exact:true}).click();
  const flag=p=>p.getByRole("button",{name:"That’s wrong",exact:true});
  const counter=action=>calls.filter(c=>c.action===action).length;
  const sync=async p=>{
    const response=p.waitForResponse(r=>r.url().endsWith("/api/hub")&&r.request().postDataJSON()?.action==="home");
    await p.evaluate(()=>window.dispatchEvent(new Event("online")));
    return (await response).json();
  };
  const ask=async text=>{
    if(!await $("words").isVisible())await pc.locator('#dock [data-open="request"]').click();
    await $("words").fill(text);
    await $("words").press("Enter");
  };
  const say=words=>tab.evaluate(text=>hubVoice.receive(hubVoice.begin(true,false),"Hey Tugboat, "+text),words);
  await pc.addInitScript(()=>localStorage.setItem("hub.welcome","later"));
  await pc.goto(t.brain.url+"hub");
  await tab.goto(t.brain.phoneUrl+"hub");
  await tab.waitForFunction(()=>window.hubScreen&&document.getElementById("opening").hidden);
  await $("tools-button").click();
  await $("feedback-open").waitFor();
  t.check("a saved home starts off and an unapproved tablet has no entry",
    await $("feedback-notice").isHidden()&&await $("report-bug").isHidden()&&
    await tab.locator("#feedback-open").evaluate(b=>b.hidden));
  await click(pc,"Access");
  await click(pc,"Allow kitchen controls");
  await pc.getByRole("button",{name:"Stop kitchen controls"}).waitFor();
  await $("close").click();
  await click(pc,"Feedback");
  await t.shot("opt-in",pc);
  await click(pc,"Turn on feedback");
  await $("feedback-notice").waitFor();
  await $("close").click();
  await t.shot("more",pc);
  await $("dismiss").click();
  await sync(tab);
  await tab.locator("#feedback-notice").waitFor();
  t.check("linked notice says where typed and spoken text goes",/text.*home PC/.test(await tab.locator("#feedback-notice").innerText()));
  await tab.evaluate(()=>hubScreen.more());
  await click(tab,"Feedback");
  await tab.locator("#feedback-panel").waitFor();
  t.check("linked screens explain logging without offering history or controls",
    !(await tab.locator("#feedback-panel button,#feedback-panel article").count())&&
    !calls.some(c=>c.p===tab&&c.action==="feedbackList"));
  await t.shot("linked-feedback",tab);
  await tab.evaluate(()=>{hubScreen.back();hubScreen.back();});
  // Android ends quiet windows every six seconds. Inspect a rendered frame
  // *between* fail and the next begin, when a brief banner used to appear.
  const quiet=await tab.evaluate(async()=>{
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    const visible=id=>!!document.getElementById(id).getClientRects().length;
    const silence="No speech detected.";
    let steady=true;
    for(let i=0;i<3;i++){
      const id=hubVoice.begin(true);
      await frame();
      steady&&=id>0&&hubVoice.busy()&&!visible("voice-live");
      hubVoice.fail(id,silence);
      await frame();
      steady&&=!hubVoice.busy()&&!visible("voice-live")&&visible("feedback-notice");
    }
    hubVoice.fail(hubVoice.begin(false),silence);
    await frame();
    const manual=visible("voice-live")&&document.getElementById("voice-label").textContent===silence;
    const error="Wake listening unavailable. Use Speak or Check voice.";
    hubVoice.fail(hubVoice.begin(true),error);
    await frame();
    return {steady,manual,failure:visible("voice-live")&&document.getElementById("voice-label").textContent===error};
  });
  t.check("quiet hands-free retries leave the linked wall steady",quiet.steady&&!calls.some(c=>c.p===tab));
  t.check("manual silence and actual hands-free errors remain visible",quiet.manual&&quiet.failure);
  await say("what time is it");
  await flag(tab).waitFor();
  t.check("silence ends the follow-up without flashing or replacing the answer",await tab.evaluate(async()=>{
    if(!hubVoice.canFollow())return false;
    hubVoice.fail(hubVoice.begin(true,true),"No speech detected.");
    await new Promise(resolve=>requestAnimationFrame(resolve));
    return !hubVoice.busy()&&!hubVoice.canFollow()&&document.getElementById("voice-live").hidden;
  })&&await flag(tab).isVisible());
  await t.shot("linked-voice",tab);
  const touch=await flag(tab).boundingBox();
  await flag(tab).tap();
  await tab.locator("#reply").filter({hasText:"Flagged"}).waitFor();
  t.check("one tablet tap flags that answer without repeating the command",touch.height>=44&&
    counter("feedbackWrong")===1&&counter("voiceShortcut")===1&&!await flag(tab).count());
  await ask("Please fold the rainbow");
  await flag(pc).waitFor();
  t.check("unrecognized typed requests stay editable beside the report button",await $("words").inputValue()==="Please fold the rainbow");
  await t.shot("typed-review",pc);
  await flag(pc).click();
  await $("request").getByText("Flagged",{exact:true}).waitFor();
  t.check("flagging a review never replays it",counter("command")===1&&await $("words").inputValue()==="Please fold the rainbow");
  await $("words").fill("A draft to finish later");
  t.check("editing ends the association",!(await pc.locator(".feedback-mark").count()));
  await $("tools-button").click();
  await click(pc,"Feedback");
  await $("feedback-panel").getByText("Please fold the rainbow",{exact:true}).waitFor();
  const history=await $("feedback-panel").innerText();
  t.check("the owner sees words, version, source, request type, reason and flag",
    /Not understood/.test(history)&&/Linked screen · Voice · Time/.test(history)&&/This PC · Typed/.test(history)&&/v\d+\.\d+/.test(history)&&
    (history.match(/Flagged/g)||[]).length===2);
  await t.shot("history",pc);
  await $("close").click();
  await $("up").click();
  t.check("leaving More keeps the Ask draft",await $("words").inputValue()==="A draft to finish later");
  await $("tools-button").click();
  await click(pc,"Report a bug");
  await $("report-text").fill("A test report about a clipped heading");
  await click(pc,"Keep draft");
  await $("tools-button").click();
  t.check("the bug report returns to the unfinished Ask and survives closing",
    await $("words").inputValue()==="A draft to finish later"&&await $("home-settings").getAttribute("target")==="_blank"&&
    await $("report-bug").innerText().then(s=>s.includes("Continue")));
  const upgraded=r=>r.request().postDataJSON().action==="home"?
    r.fulfill({status:403,headers:{"X-Hub-Build":"next/build"},json:{ok:false}}):r.continue();
  await pc.route("**/api/hub",upgraded);
  await sync(pc);
  await $("update-note").filter({hasText:"copy your draft"}).waitFor();
  await $("report-hint").filter({hasText:"offline draft"}).waitFor();
  await click(pc,"Report a bug");
  t.check("an expired PC page keeps a report reachable without capture, reload or submission",
    await $("report-text").inputValue()==="A test report about a clipped heading"&&await $("report-save").isDisabled()&&
    await $("report-capture").isHidden()&&await $("keep-drafts").isHidden()&&!counter("feedbackReport"));
  await click(pc,"Keep draft");
  await pc.unroute("**/api/hub",upgraded);
  await sync(pc);
  await $("feedback-notice").waitFor();
  await $("tools-button").click();
  await click(pc,"Report a bug");
  t.check("reporting from Ask leaves both drafts in place",
    await $("request").isVisible()&&await $("report-text").inputValue()==="A test report about a clipped heading");
  await click(pc,"Discard report");
  await click(pc,"Discard");
  await ask("Schedule a checkup tomorrow at noon");
  await pc.locator(".appointment .feedback-mark").waitFor();
  await t.shot("appointment",pc);
  await flag(pc).click();
  await pc.locator(".appointment").getByText("Flagged").waitFor();
  const title=pc.locator(".appointment").getByLabel("Event title");
  await title.fill("Edited appointment");
  t.check("the report never saves the appointment and editing retires the old marker",
    !counter("saveAppointment")&&await title.inputValue()==="Edited appointment"&&!await pc.locator(".feedback-mark").count());
  await click(pc,"Cancel");
  await ask("Add a task to water the plants");
  await $("share-review").locator(".feedback-mark").waitFor();
  await flag(pc).click();
  await $("share-review").getByText("Flagged").waitFor();
  t.check("a shared draft can be flagged without posting or undoing it",
    !counter("add")&&!counter("undoShopping")&&await $("share-text").inputValue()==="water the plants");
  await click(pc,"Cancel");

  // Hold the acknowledgement across the next turn. A stale response
  // must not relabel or submit the current answer.
  const hold=Promise.withResolvers(),started=Promise.withResolvers();
  const delay=async r=>{
    if(r.request().postDataJSON().action!=="feedbackWrong")return r.continue();
    const response=await r.fetch();
    started.resolve();
    await hold.promise;
    await r.fulfill({response});
  };
  await pc.route("**/api/hub",delay);
  await ask("What time is it?");
  const before=counter("feedbackWrong");
  await flag(pc).evaluate(b=>{b.click();b.click();});
  await started.promise;
  await ask("What day is tomorrow?");
  await flag(pc).waitFor();
  const ack=pc.waitForResponse(r=>r.url().endsWith("/api/hub")&&r.request().postDataJSON()?.action==="feedbackWrong");
  hold.resolve();
  await ack;
  await pc.unroute("**/api/hub",delay);
  await sync(pc);
  t.check("double tap sends one ID and a late success cannot label a new answer",counter("feedbackWrong")===before+1&&
    await flag(pc).isVisible()&&!/Flagged/.test(await $("reply").innerText()));
  const refuse=r=>r.request().postDataJSON().action==="feedbackWrong"?r.abort():r.continue();
  await pc.route("**/api/hub",refuse);
  await flag(pc).click();
  await $("reply").filter({hasText:"Couldn’t confirm"}).waitFor();
  t.check("a lost acknowledgement is explicit and cannot fire a second call",
    counter("feedbackWrong")===before+2&&!await flag(pc).count());
  await pc.unroute("**/api/hub",refuse);
  // Simulate an interpretation ticket without a provider or a live login.
  // commitAsk returns a result but no new feedback ID.
  const interpreted=async r=>{
    const {action,params}=r.request().postDataJSON();
    if(action==="home"){
      const response=await r.fetch();
      return r.fulfill({response,json:{...await response.json(),ask:{enabled:true,key:"fixture"}}});
    }
    if(action==="interpretAsk")return r.fulfill({json:{ok:true,result:{kind:"review",needsEdit:true,
      ticket:"fixture-ticket",proposal:"Show the time",message:"Check my suggestion."},feedback:{id:"fixture-id",reported:false}}});
    if(action==="commitAsk")return r.fulfill({json:{ok:true,result:{kind:"time",message:"The time is 3 PM."}}});
    if(action==="feedbackWrong")return r.fulfill({json:{ok:true,result:{id:params.id,reported:true}}});
    return r.continue();
  };
  await pc.route("**/api/hub",interpreted);
  await sync(pc);
  await pc.waitForFunction(()=>!document.getElementById("interpret-note").hidden);
  await ask("Give me the time");
  await $("use-item").click();
  await $("reply").filter({hasText:"3 PM"}).waitFor();
  await flag(pc).click();
  await $("reply").getByText("Flagged").waitFor();
  t.check("a confirmed proposal uses the interpretation ID without another action",counter("commitAsk")===1&&
    counter("interpretAsk")===1&&calls.filter(c=>c.action==="feedbackWrong").at(-1).params.id==="fixture-id");
  await pc.unroute("**/api/hub",interpreted);
  await sync(pc);
  await pc.waitForFunction(()=>document.getElementById("interpret-note").hidden);

  const waiting=Promise.withResolvers();
  const slow=async r=>{
    if(r.request().postDataJSON().action!=="command")return r.continue();
    const response=await r.fetch();
    await waiting.promise;
    await r.fulfill({response});
  };
  await pc.route("**/api/hub",slow);
  const pending=pc.waitForRequest(r=>r.url().endsWith("/api/hub")&&r.postDataJSON()?.action==="command");
  await ask("a slow request");
  await pending;
  await $("words").fill("My replacement text");
  waiting.resolve();
  await $("reply").filter({hasText:/try/i}).waitFor();
  await pc.unroute("**/api/hub",slow);
  t.check("no stale token lands on an edit made in flight",!await flag(pc).count()&&
    await $("words").inputValue()==="My replacement text");
  await ask("A request awaiting correction");
  await flag(pc).waitFor();
  await $("tools-button").click();
  await $("up").click();
  t.check("switching panels clears stale feedback, leaving the editable words",
    !await flag(pc).count()&&await $("words").inputValue()==="A request awaiting correction");

  // A coloured test rectangle, never a capture of a desktop or device.
  const seeded=await pc.evaluate(async()=>{
    const canvas=document.createElement("canvas");
    canvas.width=320;canvas.height=80;
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#265045";ctx.fillRect(0,0,320,80);
    ctx.fillStyle="white";ctx.font="20px sans-serif";ctx.fillText("Example report",18,46);
    const params={requestId:"test-report-fixture",text:"The heading was cut off.",image:canvas.toDataURL("image/jpeg")};
    const res=await fetch("/api/hub",{method:"POST",headers:{"Content-Type":"application/json","X-Meadow-Token":window.MEADOW_TOKEN},
      body:JSON.stringify({action:"feedbackReport",params})});
    return (await res.json()).ok;
  });
  t.check("a local report fixture is saved",seeded);
  await t.call("lock.setPin",{pin:"6158"});
  await sync(pc);
  await $("tools-button").click();
  await click(pc,"Feedback");
  const pad=pc.locator("dialog.pinpad");
  await pad.waitFor();
  t.check("locked history stays out of the page until PIN approval",!await $("feedback-panel").count()&&!counter("feedbackImage"));
  await pc.keyboard.type("6158");
  await $("feedback-panel").getByText("Bug report",{exact:true}).waitFor();
  t.check("history lists a bug without fetching its screenshot or calling it a wrong answer",
    !counter("feedbackImage")&&!await $("feedback-panel").locator("article").first().locator(".feedback-flag").count());
  await click(pc,"View screenshot");
  await $("feedback-panel").locator("canvas").waitFor();
  t.check("only an explicit view fetches one image",counter("feedbackImage")===1);
  await t.shot("bug",pc);
  await t.call("lock.close",{});
  await sync(pc);
  await $("feedback-panel").waitFor({state:"detached"});
  t.check("relocking elsewhere clears visible text and image",await $("sheet").isHidden()&&!await $("inside").locator("canvas").count());
  await click(pc,"Feedback");
  await pad.waitFor();
  await pc.keyboard.type("6158");
  const bug=$("feedback-panel").locator("article").filter({hasText:"Bug report"});
  await bug.getByRole("button",{name:"Delete",exact:true}).click();
  await click(pc,"Cancel");
  t.check("cancel keeps the report",!counter("feedbackDelete")&&await bug.isVisible());
  await bug.getByRole("button",{name:"Delete",exact:true}).click();
  await click(pc,"Delete entry");
  await bug.waitFor({state:"detached"});
  t.check("individual deletion leaves the other requests",counter("feedbackDelete")===1&&
    await $("feedback-panel").locator("article").count()>0);
  for(const [width,height] of [[320,568],[640,320]]){
    await pc.setViewportSize({width,height});
    t.check("the owner panel fits at "+width+" × "+height,await $("sheet").evaluate(d=>
      [d,d.querySelector("#inside")].every(node=>node.scrollWidth<=node.clientWidth+1)));
    if(width===320)await t.shot("small",pc);
  }
  await pc.setViewportSize({width:1240,height:800});
  await say("what time is it");
  await flag(tab).waitFor();
  await click(pc,"Clear all");
  await click(pc,"Cancel");
  t.check("clearing is never implicit",!counter("feedbackClear"));
  await click(pc,"Clear all");
  await click(pc,"Erase all");
  await $("feedback-panel").getByText("No feedback saved yet.").waitFor();
  t.check("clear keeps feedback enabled",await $("feedback-notice").isVisible()&&counter("feedbackClear")===1);
  await flag(tab).tap();
  await tab.locator("#reply").filter({hasText:"Feedback expired."}).waitFor();
  t.check("clearing also expires outstanding report IDs without attaching to another turn",!await flag(tab).count());
  await $("close").click();
  await say("what time is it");
  await flag(tab).waitFor();
  await click(pc,"Access");
  await click(pc,"Stop kitchen controls");
  await pc.getByRole("button",{name:"Allow kitchen controls"}).waitFor();
  await sync(tab);
  await tab.locator("#feedback-notice").waitFor({state:"hidden"});
  t.check("revocation removes tablet notice, button and report access",!await flag(tab).count()&&
    await tab.locator("#report-bug").evaluate(b=>b.hidden)&&!calls.some(c=>c.p===tab&&/^feedback(?!Wrong)/.test(c.action)));
  await $("close").click();
  await click(pc,"Feedback");
  await click(pc,"Turn off & erase");
  await click(pc,"Cancel");
  t.check("disabling also needs a separate confirmation",counter("feedbackSet")===1);
  await click(pc,"Turn off & erase");
  await click(pc,"Turn off & erase");
  await $("feedback-notice").waitFor({state:"hidden"});
  await $("close").click();
  await $("up").click();
  t.check("turning feedback off preserves an unrelated draft",counter("feedbackSet")===2&&
    await $("words").inputValue()==="A request awaiting correction");
});
