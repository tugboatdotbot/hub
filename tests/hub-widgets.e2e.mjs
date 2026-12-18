// Two browser contexts and a disposable HTTPS home. Feed synthetic words
// through the same voice bridge as Android. No microphone or cloud provider.
import {runCheck} from "./harness.mjs";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const audio=process.env.HUB_TEST_WIDGET_AUDIO;
const args=audio?["--secure","--local-speech"]:["--secure"];
await runCheck({id:"hub-widgets",shots:"previews/v0.2/hub-widgets",brain:{lan:true,args}},async t=>{
  await t.openWall();
  await t.setTime(13,10);
  const host=await (await t.newContext({viewport:{width:1280,height:810}})).newPage();
  const origin="https://127.0.0.1:"+t.brain.lanPort;
  const ctx=await t.newContext({ignoreHTTPSErrors:true,viewport:{width:686,height:1097},hasTouch:true,
    userAgent:"Android TugboatHubScreen/3 HubPainting/1 HubConversation/2"});
  const tablet=await ctx.newPage();
  for(const p of [host,tablet]){
    p.setDefaultTimeout(9000);
    p.on("pageerror",e=>t.errors.push(e.message));
  }
  const button=(p,name)=>p.getByRole("button",{name,exact:true});
  const update=p=>p.evaluate(()=>window.dispatchEvent(new Event("online")));
  const today=async p=>p.locator('#dock [data-open="today"]').click();
  const access=async()=>{
    await host.locator("#tools-button").click();
    await host.locator("#access").click();
  };
  const pc=t.brain.url+"hub";
  await host.goto(pc);
  const code=await host.evaluate(async()=>{
    const r=await fetch("/api/hub",{method:"POST",headers:{"Content-Type":"application/json","X-Meadow-Token":window.MEADOW_TOKEN},
      body:JSON.stringify({action:"pairing",params:{}})});
    return (await r.json()).result.code;
  });
  const pair=await ctx.request.post(origin+"/pair",{headers:{Origin:origin},data:{code}});
  const {token}=await pair.json();
  if(!token)throw Error("A new test screen could not pair");
  await tablet.route(origin+"/**",r=>r.continue({headers:{...r.request().headers(),authorization:"Bearer "+token}}));
  if(!audio)await tablet.addInitScript(()=>{window.HUB_LOCAL_SPEECH=true;});
  await tablet.goto(origin+"/hub");
  await tablet.locator("#welcome button[data-open=setup]").click();
  t.check("a newly paired screen explains approval without offering restricted shortcuts",
    await tablet.locator("#try-shop").isHidden()&&await tablet.locator("#try-timer").isHidden()&&
    /Access/.test(await tablet.locator("#home-location").innerText())&&!await tablet.locator("#setup a").count());
  await tablet.locator("#setup-done").click();
  await today(tablet);
  t.check("a fresh screen cannot create a widget before approval",await tablet.locator("#open-widgets").isHidden());
  await tablet.evaluate(()=>hubScreen.more(true));
  t.check("the native More shortcut opens the same panel without PC links",
    await tablet.locator("#heading").innerText()==="More & settings"&&await tablet.locator("#tools-button").isHidden()&&
    !await tablet.locator("#tools a:visible").count()&&await tablet.locator("#access").isHidden()&&
    await tablet.locator("#tablet-help").isVisible());
  await tablet.evaluate(()=>hubScreen.back());
  t.check("tablet Back returns to Today",await tablet.locator("#today").isVisible());
  await tablet.evaluate(()=>hubScreen.more());
  await tablet.locator("#getting-started").click();
  await access();
  await button(host,"Allow kitchen controls").click();
  await button(host,"Stop kitchen controls").waitFor();
  await host.locator("#close").click();
  await update(tablet);
  await tablet.waitForFunction(()=>window.hubKitchen&&window.hubVoice?.conversation===2);
  t.check("kitchen controls unlock timers independently of list viewing",await tablet.locator("#try-timer").isVisible()&&await tablet.locator("#try-shop").isHidden());
  await tablet.locator("#setup-done").click();
  // Persist the choice across the upgrade. This simulated WebView has no native speaker.
  await tablet.evaluate(()=>{
    const voice=document.getElementById("read-replies");
    if(voice.checked)voice.click();
  });
  const say=(words,follow)=>tablet.evaluate(({words,follow})=>hubVoice.receive(hubVoice.begin(true,follow),words),{words,follow});
  await say("Hey Tugboat, what time is it?",false);
  const prompt="Make a packing checklist with keys, wallet and phone";
  await say(prompt,true);
  const field=tablet.locator("#words[data-voice-review]");
  await field.waitFor();
  t.check("a follow-up opens only an editable review",await field.inputValue()===prompt&&
    !await tablet.evaluate(()=>hubVoice.canFollow())&&await host.locator("#widget-ideas").isHidden());
  await button(tablet,"Go").click();
  await button(tablet,"Edit words").waitFor();
  t.check("the idea is reviewed verbatim without creating a local widget",await tablet.locator("#inside").getByText(prompt,{exact:true}).isVisible()&&
    !await tablet.locator(".widget li").count()&&!(await t.state()).library.cards.length);
  await t.shot("preview",tablet);
  await button(tablet,"Edit words").click();
  await field.fill(prompt+" charger");
  await button(tablet,"Go").click();
  await button(tablet,"Send idea to PC").click();
  await tablet.locator("#reply").filter({hasText:"Idea sent"}).waitFor();
  await update(host);
  await host.locator("#widget-ideas").click();
  await button(host,"Open in Applets").waitFor();
  t.check("one reviewed suggestion and no catalog access on the linked screen",
    await host.locator("#inside article").count()===1&&await tablet.locator('a[href="/catalog"]').isHidden()&&
    (await ctx.request.get(origin+"/catalog",{headers:{Authorization:"Bearer "+token}})).status()===403);
  await button(host,"Open in Applets").click();
  await host.waitForURL("**/catalog#create");
  t.check("the PC editor receives only the corrected idea",await host.getByLabel("Your idea",{exact:true}).inputValue()===prompt+" charger");
  await button(host,"Checklist Make a checklist with keys and wallet").click();
  await host.getByLabel("List items, one per line").fill("keys\nwallet\nphone charger");
  await host.frameLocator("iframe").getByText("phone charger",{exact:true}).waitFor();
  await host.getByLabel("Title",{exact:true}).fill("Before we leave");
  t.check("the draft can still be abandoned",!(await t.state()).library.cards.length);
  await button(host,"Install").click();
  await host.waitForURL("**#installed");
  await host.goto(pc);
  await today(host);
  await host.locator("#open-widgets").click();
  await host.locator("#widgets").getByText("Before we leave").waitFor();
  await update(tablet);
  await today(tablet);
  t.check("installed on the PC, initially private",await tablet.locator("#open-widgets").isHidden());
  await host.locator("#dismiss").click();
  await access();
  await button(host,"Show widget").click();
  await button(host,"Hide widget").waitFor();
  await update(tablet);
  await tablet.locator("#open-widgets").click();
  const charger=tablet.getByRole("checkbox",{name:"phone charger"});
  await charger.click();
  await tablet.locator('#widgets [aria-checked=true]').waitFor();
  t.check("a tablet checkmark changes the same wall card",(await t.state()).library.cards[0].tasks[2].done);
  await t.shot("portrait",tablet);
  await tablet.reload();
  await today(tablet);
  await tablet.locator("#open-widgets").click();
  await tablet.setViewportSize({width:1097,height:686});
  t.check("progress survives reload and rotation",await charger.isChecked());
  await t.shot("landscape",tablet);
  await tablet.setViewportSize({width:340,height:700});
  t.check("the widget fits a narrow phone",await tablet.locator("#content").evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  await ctx.setOffline(true);
  await update(tablet);
  await tablet.locator("#offline").waitFor();
  t.check("a disconnected screen removes the widget and its title",await tablet.locator("#widgets").textContent()===""&&
    !await tablet.locator("#open-widgets").evaluate(b=>b.textContent.includes("Before we leave")));
  await ctx.setOffline(false);
  await update(tablet);
  await charger.waitFor();
  t.check("reconnect restores saved progress only after rechecking access",await charger.isChecked());
  await button(host,"Hide widget").click();
  await button(host,"Show widget").waitFor();
  await update(tablet);
  await tablet.locator("#today").waitFor();
  t.check("revocation clears labels and controls",await tablet.locator("#widgets").textContent()===""&&await tablet.locator("#open-widgets").isHidden());
  await host.locator("#close").click();
  await host.locator("#widget-ideas").click();
  await button(host,"Dismiss").click();
  await host.getByText("No pending ideas.").waitFor();
  t.check("dismissal leaves the installed checklist alone",(await t.state()).library.cards.length===1);
  await host.locator("#close").click();
  await host.locator("#dismiss").click();
  await host.locator('#dock [data-open="request"]').click();
  await host.locator("#words").fill("Build a widget that counts cups of coffee");
  await button(host,"Go").click();
  await host.waitForURL("**/catalog#create");
  t.check("offline counter creation keeps the request for reference",await host.getByLabel("Your idea",{exact:true}).inputValue()==="Build a widget that counts cups of coffee");
  await button(host,"Counter Count cups of tea").click();
  await host.getByLabel("Title",{exact:true}).fill("Cups of coffee");
  await host.frameLocator("iframe").getByText("Cups of coffee",{exact:true}).waitFor();
  await button(host,"Install").click();
  await host.waitForURL("**#installed");
  await host.goto(pc);
  await today(host);
  await host.locator("#open-widgets").click();
  const plus=button(host,"Increase Cups of coffee"),minus=button(host,"Decrease Cups of coffee");
  await plus.waitFor();
  t.check("a new counter starts at zero",await minus.isDisabled());
  await plus.click();
  await host.locator("#widgets").getByText("1 today").waitFor();
  t.check("counter update preserves focus and leaves the checklist alone",
    await plus.evaluate(b=>b===document.activeElement)&&await host.getByRole("checkbox",{name:"phone charger"}).isChecked());
  await minus.click();
  await host.locator("#widgets").getByText("0 today").waitFor();
  t.check("the counter stops at zero",await minus.isDisabled());

  // Upgrade the same screen in place. No host interactions from here on.
  await tablet.addInitScript(()=>Object.defineProperty(navigator,"userAgent",{value:navigator.userAgent+" HubWidget/1"}));
  await tablet.setViewportSize({width:686,height:1097});
  await tablet.reload();
  await tablet.waitForFunction(()=>window.hubKitchen&&window.hubVoice?.conversation===2);
  const preview=tablet.locator("#widget-draft");
  await today(tablet);
  await tablet.locator("#open-widgets").click();
  t.check("linked kitchen creation stays local to the tablet controls",!await tablet.locator('#widgets a[href="/catalog#create"]').count());
  await button(tablet,"New counter").click();
  await preview.getByText("0 today").waitFor();
  await button(tablet,"Discard").click();
  await preview.waitFor({state:"hidden"});
  await tablet.locator("#dismiss").click();
  t.check("a current linked tablet can preview its first widget without a PC editor",(await t.state()).library.cards.length===2);
  const choose=async name=>{
    await today(tablet);
    await tablet.locator("#open-widgets").click();
    await button(tablet,name).click();
    await preview.waitFor();
  };
  await say("Hey Tugboat, "+prompt,false);
  await button(tablet,"Edit words").waitFor();
  t.check("a spoken idea needs review before leaving this screen",await preview.isHidden()&&
    await tablet.locator("#inside").getByText(prompt,{exact:true}).isVisible()&&(await t.state()).library.cards.length===2);
  await button(tablet,"Edit words").click();
  t.check("the exact words remain editable",await tablet.locator("#words").inputValue()===prompt);
  await tablet.locator("#words").fill("");
  await choose("New checklist");
  await say("Hey Tugboat, Call it Beach day",false);
  await say("Add phone",true);
  await say("Add sunscreen",true);
  await say("Replace wallet with towel",true);
  await say("Remove phone",true);
  t.check("several edits need no name and stay in the preview",await preview.locator("h3").textContent()==="Beach day"&&
    (await preview.locator("li").allTextContents()).join(",")==="keys,towel,sunscreen");
  await t.shot("tablet-builder",tablet);
  await say("yes",true);
  await say("don't install this widget",true);
  await say("add water and install this widget",true);
  t.check("ambiguous confirmations and combined commands never install",await preview.isVisible()&&(await t.state()).library.cards.length===2);
  await say("Install this widget",true);
  await tablet.locator("#widgets").getByText("Beach day").waitFor();
  t.check("direct installation shares only this edition",await tablet.locator("#widgets article").count()===1&&
    (await t.state()).library.cards.length===3&&await preview.isHidden());
  await tablet.getByRole("checkbox",{name:"sunscreen"}).click();
  await tablet.getByRole("checkbox",{name:"sunscreen",checked:true}).waitFor();
  await tablet.reload();
  await today(tablet);
  await tablet.locator("#open-widgets").click();
  t.check("installed widget keeps progress after reloading",await tablet.getByRole("checkbox",{name:"sunscreen"}).isChecked());
  await button(tablet,"New counter").click();
  await preview.locator("h3").filter({hasText:"Cups of coffee"}).waitFor();
  await say("Hey Tugboat, Call it Morning coffee",false);
  await tablet.locator("#dismiss").click();
  await say("Hey Tugboat, make a gardening widget",false);
  await preview.waitFor();
  t.check("edited drafts stay on the tablet without routing another request to the PC inbox",
    await preview.locator("h3").textContent()==="Morning coffee"&&await field.count()===0&&await tablet.locator("#reply").textContent().then(s=>s.includes("unfinished")));
  await tablet.locator("#dismiss").click();
  await say("Hey Tugboat, install this widget",false);
  t.check("a hidden preview cannot be installed",(await t.state()).library.cards.length===3);
  await button(tablet,"Discard").click();
  await preview.waitFor({state:"hidden"});
  t.check("discarding the preview leaves installed widgets alone",(await t.state()).library.cards.length===3);
  if(audio){
    // Same generated 16 kHz audio as the offline Android instrumentation.
    // Go through the real TLS endpoint, local speech and voice bridge.
    await tablet.locator("#dismiss").click();
    const clip=async(name,follow=true)=>{
      const encoded=readFileSync(join(audio,name+".pcm")).toString("base64");
      await tablet.evaluate(({encoded,follow})=>hubVoice.audio(hubVoice.begin(true,follow),encoded,!follow),{encoded,follow});
    };
    await choose("New checklist");
    await clip("name",false);
    await clip("add");
    await clip("negative");
    t.check("generated negation is not approval",await preview.isVisible()&&(await t.state()).library.cards.length===3);
    await clip("install");
    await tablet.locator("#widgets h3").filter({hasText:/summer trip/i}).waitFor();
    t.check("four generated phrases install the correct list through encrypted speech",
      await tablet.getByRole("checkbox",{name:/sunscreen/i}).count()===2&&(await t.state()).library.cards.length===4);
  }
  await t.call("lock.setPin",{pin:"4821"});
  await choose("New counter");
  await say("Hey Tugboat, Call it Garden visits",false);
  const pad=tablet.locator("dialog.pinpad[open]");
  const confirmation=say("Install this widget",true);
  await pad.waitFor();
  t.check("the PIN is touch only",await tablet.evaluate(()=>hubVoice.begin(false,false))===0);
  await pad.getByRole("button",{name:"Cancel"}).click();
  await confirmation;
  t.check("cancel leaves the preview intact",await preview.isVisible()&&(await t.state()).library.cards.length===(audio?4:3));
  await button(tablet,"Install widget").click();
  await pad.waitFor();
  await tablet.keyboard.type("1111");
  await pad.getByText("Check the PIN and try again.").waitFor();
  await tablet.keyboard.type("4821");
  await tablet.locator("#widgets h3").filter({hasText:"Garden visits"}).waitFor();
  t.check("a correct PIN finishes the installation here",await preview.isHidden()&&await pad.count()===0);
});
