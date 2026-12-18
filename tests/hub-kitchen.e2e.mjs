// A disposable linked screen. No real microphone, device, list or timer.
import {runCheck} from "./harness.mjs";

await runCheck({id:"hub-kitchen",shots:"previews/v0.2/hub-kitchen",brain:{lan:true,args:["--secure"]}},async t=>{
  await t.openWall();
  await t.setTime(13,10);
  const host=await (await t.newContext({viewport:{width:1280,height:810}})).newPage();
  const origin="https://127.0.0.1:"+t.brain.lanPort;
  const ctx=await t.newContext({ignoreHTTPSErrors:true,viewport:{width:686,height:1097},hasTouch:true,
    userAgent:"Android TugboatHubScreen/3 HubPainting/1 HubConversation/2"});
  const p=await ctx.newPage();
  const $=id=>p.locator("#"+id);
  for(const screen of [host,p]){
    screen.setDefaultTimeout(8000);
    screen.on("pageerror",e=>t.errors.push(e.message));
  }
  await host.goto(t.brain.url+"hub");
  const call=(action,params={})=>host.evaluate(async({action,params})=>{
    const r=await fetch("/api/hub",{method:"POST",headers:{"Content-Type":"application/json","X-Meadow-Token":window.MEADOW_TOKEN},
      body:JSON.stringify({action,params})});
    if(!r.ok)throw Error(action+" failed: "+r.status);
    return (await r.json()).result;
  },{action,params});
  const {code}=await call("pairing");
  const pair=await ctx.request.post(origin+"/pair",{headers:{Origin:origin},data:{code}});
  const {token}=await pair.json();
  if(!token)throw Error("Could not pair test screen");
  const device=(await call("manage")).screens[0].id;
  const change=action=>call(action,{device});
  let outage=false;
  const writes=[];
  await p.route(origin+"/**",r=>{
    if(r.request().url().endsWith("/api/hub")){
      const {action}=r.request().postDataJSON();
      if(["addItem","dismissTimer","cancelTimer"].includes(action))writes.push(action);
      if(outage)return r.abort("connectionfailed");
    }
    return r.continue({headers:{...r.request().headers(),authorization:"Bearer "+token}});
  });
  const sync=()=>p.evaluate(()=>window.dispatchEvent(new Event("online")));
  const offline=async down=>{
    outage=down;
    await sync();
    await $("offline").waitFor({state:down?"visible":"hidden"});
  };
  const items=async()=>(await call("home")).shopping.items;
  const draft="Oat biscuits, two boxes";
  const kept=async()=>await $("grocery").inputValue()===draft;
  await p.addInitScript(()=>{window.HUB_LOCAL_SPEECH=true;});
  await p.goto(origin+"/hub");
  await p.locator("#welcome button[data-open=setup]").click();
  t.check("unapproved first use offers neither timer nor shopping",await $("try-shop").isHidden()&&await $("try-timer").isHidden());
  await change("allowKitchen");
  await sync();
  await $("try-timer").waitFor();
  t.check("timer access alone keeps list contents private",await $("try-shop").isHidden());
  await change("showShopping");
  await sync();
  await $("try-shop").click();
  await $("grocery").fill(draft);
  // A tablet may acknowledge only a timer it started.
  const started=await ctx.request.post(origin+"/api/hub",{headers:{Origin:origin,Authorization:"Bearer "+token},
    data:{action:"voiceShortcut",params:{text:"Set a timer for two minutes",requestId:"kitchen-test-timer-one"}}});
  if((await started.json()).result?.kind!=="timer")throw Error("Timer start failed");
  await sync();
  await $("timers").getByText("Cancel timer").waitFor();
  await t.advance(125000);
  await sync();
  const done=$("timers").getByText("Got it");
  await done.waitFor();
  for(const [width,height] of [[686,1097],[1097,686]]){
    await p.setViewportSize({width,height});
    t.check("alert is reachable over the intact draft at "+width,await kept()&&await done.evaluate(b=>{
      const r=b.getBoundingClientRect();
      return r.height>=44&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }));
  }
  await offline(true);
  t.check("connection loss hides the alarm and the unsent draft",await $("grocery").isHidden()&&await $("timers").isHidden()&&await kept());
  await offline(false);
  await done.waitFor();
  await $("grocery").waitFor();
  t.check("reconnection returns to the same draft without submitting",await kept()&&!writes.length&&!(await items()).length);
  await done.click();
  await done.waitFor({state:"hidden"});
  t.check("acknowledgement touches only the timer",await kept()&&writes.join()==="dismissTimer"&&!(await call("home")).timers.length);
  await $("groceries").locator(".primary").click();
  await $("basket").getByText(draft,{exact:true}).waitFor();
  await offline(true);
  t.check("an outage removes rows, counts and previous replies",!(await p.locator("body").textContent()).includes(draft)&&!await $("badge").textContent());
  await offline(false);
  await $("basket").getByText(draft,{exact:true}).waitFor();
  t.check("one deliberate save survives reconnect once",writes.join()==="dismissTimer,addItem"&&(await items()).length===1);
  await $("grocery").fill("Another unfinished item");
  await offline(true);
  await change("hideShopping");
  await offline(false);
  await $("shop").waitFor({state:"hidden"});
  t.check("revocation during a disconnect clears private list contents and pending input",
    !await $("grocery").inputValue()&&!await $("basket").textContent()&&await $("shopping").isHidden());
  await change("showShopping");
  await sync();
  await $("shop").click();
  t.check("reapproval brings back saved data only",!await $("grocery").inputValue()&&(await items()).length===1);
  await $("dismiss").click();
  await p.evaluate(()=>{const s=document.getElementById("read-replies");if(s.checked)s.click();});
  const say=(words,follow=true)=>p.evaluate(({words,follow})=>hubVoice.receive(hubVoice.begin(true,follow),words),{words,follow});
  await p.locator('#dock [data-open="request"]').click();
  await $("words").fill("Show my shopping list");
  await $("ask").locator(".primary").click();
  await p.locator("#reply").filter({hasText:draft}).waitFor();
  await change("hideShopping");
  await sync();
  await $("shop").waitFor({state:"hidden"});
  t.check("a live revocation also removes previously spoken list contents",!(await p.locator("body").textContent()).includes(draft));
  await say("Hey Tugboat, count down five minutes for me",false);
  await say("Add bread to my shopping list");
  await say("Add apples actually pears");
  await say("Don't add milk");
  t.check("a timer and a grocery work in sequence without treating corrections or negations as products",
    (await call("home")).timers.length===1&&(await items()).length===2&&(await items()).some(i=>i.text==="bread"));
  await say("Hey Tugboat, what time is it?",false);
  t.check("an addressed question offers a follow-up",await p.evaluate(()=>hubVoice.canFollow()));
  await say("Thanks");
  t.check("Thanks finishes the exchange",!await p.evaluate(()=>hubVoice.canFollow()||hubVoice.stopRequested()));
});
