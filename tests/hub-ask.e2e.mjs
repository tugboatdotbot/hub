// Exercise both real API routes and the speech bridge. Only the provider
// is synthetic. No login, microphone, real home or external service.
import {runCheck,freePort,OS} from "./harness.mjs";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {loadRegistry} from "../src/core/registry.ts";
import {Wall} from "../src/core/wall.ts";
import {openDatabase} from "../src/core/db.ts";
import {Pairing} from "../src/core/phone.ts";
import {privateLink} from "../src/core/private-link.ts";
import {screenToken,startServer} from "../src/core/server.ts";
import {startPhoneServer} from "../src/core/phone-server.ts";
import {offerInterpretation} from "../src/core/ask.ts";
import {hubRequest} from "../src/core/hub.ts";
import {WALL} from "../src/core/lock.ts";

await runCheck({id:"hub-ask",shots:"previews/v0.2/hub-ask",brain:{lan:false}},async t=>{
  const temp=mkdtempSync(join(tmpdir(),"hub-ask-"));
  const db=openDatabase(":memory:"),paths={shell:join(OS,"shell"),extensions:join(OS,"extensions"),art:"",sceneBuild:""};
  const wall=new Wall(db,loadRegistry(paths.extensions),{test:false,tickMs:30000,weather:false});
  const servers=[],sent=[];
  const rain="Should I pack a raincoat tomorrow?",oats="Could you pop oat milk onto our grocery list?";
  const idea=(kind,day="",detail="")=>({kind,day,period:"",detail});
  const items=()=>hubRequest(wall,WALL,"home",{}).shopping.items;
  let ready=0,hold;
  offerInterpretation(wall,{
    ready:async()=>{ready++;return "ready";},
    propose:async text=>{
      sent.push(text);
      if(hold)await hold.promise;
      if(text==="Could you pop grapes onto our grocery list?")return idea("grocery","","grapes");
      if(text===oats)return idea("grocery","","oat milk");
      if(text===rain)return idea("rain","tomorrow");
      return idea("agenda","tomorrow");
    }
  });
  try{
    const a=await freePort(),secret=screenToken(db);
    servers.push(await startServer(wall,paths,a,secret));
    const b=await freePort(),origin="https://127.0.0.1:"+b;
    const pairing=wall.phone=new Pairing(db,b,privateLink(join(temp,"test")));
    servers.push(await startPhoneServer(wall,pairing,paths,b,"127.0.0.1",secret));
    wall.start();
    const pc=await (await t.newContext({viewport:{width:1240,height:800}})).newPage();
    const ctx=await t.newContext({ignoreHTTPSErrors:true,viewport:{width:686,height:1097},hasTouch:true,
      userAgent:"Android TugboatHubScreen/3 HubPainting/1 HubConversation/2"});
    const tab=await ctx.newPage();
    for(const p of [pc,tab]){
      p.setDefaultTimeout(8000);
      p.on("pageerror",e=>t.errors.push(e.message));
    }
    const click=(p,name)=>p.getByRole("button",{name,exact:true}).click();
    const sync=async p=>{
      const next=p.waitForResponse(r=>r.url().endsWith("/api/hub")&&r.request().postDataJSON()?.action==="home");
      await p.evaluate(()=>window.dispatchEvent(new Event("online")));
      await next;
    };
    const ask=async(p,text)=>{
      if(!await p.locator("#words").isVisible())await p.locator('#dock [data-open="request"]').click();
      await p.locator("#words").fill(text);
      await p.locator("#ask .primary").click();
    };
    const say=(words,follow=false)=>tab.evaluate(({words,follow})=>
      hubVoice.receive(hubVoice.begin(true,follow),words),{words,follow});
    await pc.goto("http://127.0.0.1:"+a+"/hub");
    const pair=await ctx.request.post(origin+"/pair",{headers:{Origin:origin},data:{code:hubRequest(wall,WALL,"pairing",{}).code}});
    const {token}=await pair.json();
    if(!token)throw Error("Pairing failed: "+pair.status());
    await tab.route(origin+"/**",r=>r.continue({headers:{...r.request().headers(),authorization:"Bearer "+token}}));
    await tab.addInitScript(()=>{window.HUB_LOCAL_SPEECH=true;});
    await tab.goto(origin+"/hub");
    await tab.locator("#welcome button[data-open=setup]").click();
    await tab.locator("#setup-done").click();
    await ask(pc,rain);
    await pc.locator("#voice").filter({hasText:/try/i}).waitFor();
    t.check("unknown requests remain local by default",!sent.length&&!ready);
    await pc.locator("#words").fill("");
    await pc.locator("#tools-button").click();
    await pc.locator("#interpretation summary").click();
    await click(pc,"Use ChatGPT for Ask");
    await pc.locator("#interpret-status").filter({hasText:"On for this PC"}).waitFor();
    t.check("setup checks readiness only",ready===1&&!sent.length);
    await pc.locator("#access").click();
    await click(pc,"Allow kitchen controls");
    await pc.getByRole("button",{name:"Allow ChatGPT for Ask"}).waitFor();
    await sync(tab);
    await tab.waitForFunction(()=>window.hubKitchen&&window.hubVoice?.conversation===2);
    await tab.evaluate(()=>{const s=document.getElementById("read-replies");if(s.checked)s.click();});
    await say("Hey Tugboat, "+rain);
    await tab.locator("#words[data-voice-review]").waitFor();
    t.check("kitchen controls alone do not send words",!sent.length&&await tab.locator("#interpret-note").isHidden());
    await tab.locator("#dismiss").click();
    await click(pc,"Allow ChatGPT for Ask");
    await pc.getByRole("button",{name:"Stop ChatGPT for Ask"}).waitFor();
    await pc.locator("#close").click();
    await sync(tab);
    await tab.waitForFunction(()=>!document.getElementById("interpretation").hidden);
    await say("Hey Tugboat, what time is it?");
    await say(rain,true);
    t.check("recognized words and open-mic follow-ups stay local",!sent.length);
    await say("Hey Tugboat, "+rain);
    t.check("the addressed question sends only current words and uses local forecast data",
      sent.length===1&&sent[0]===rain&&/rain|forecast|weather|tomorrow/i.test(await tab.locator("#reply").textContent()));
    await say("What about Thursday?",true);
    t.check("context stays local after a forecast",sent.length===1);
    await tab.waitForTimeout(3050); // real server cooldown
    hold=Promise.withResolvers();
    await ask(pc,oats);
    await pc.locator("#interpret-working").waitFor();
    await pc.locator("#interpret-cancel").click();
    await pc.locator("#interpret-working").waitFor({state:"hidden"});
    hold.resolve();hold=null;
    t.check("cancelling keeps typed words without saving or showing a late suggestion",
      await pc.locator("#words").inputValue()===oats&&await pc.locator("#use-item").isHidden()&&!items().length);
    await pc.locator("#words").fill("");
    await pc.locator("#dismiss").click();
    await tab.waitForTimeout(3050);
    await say("Hey Tugboat, "+oats);
    await tab.locator("#use-item").waitFor();
    t.check("a proposed change is visible before any write",
      !items().length&&await tab.locator("#use-item").textContent()==="Add oat milk to the shopping list");
    await tab.locator("#use-item").click();
    await tab.locator("#reply").filter({hasText:"Added oat milk"}).waitFor();
    t.check("one explicit confirmation saves once through the local route",items().length===1&&items()[0].text==="oat milk"&&sent.length===3);
    // Edits while the provider is slow must win even after it replies.
    await pc.waitForTimeout(3050);
    hold=Promise.withResolvers();
    await ask(pc,oats);
    await pc.locator("#interpret-working").waitFor();
    await pc.locator("#words").fill("keep this edit");
    await pc.locator("#interpret-working").waitFor({state:"hidden"});
    hold.resolve();hold=null;
    await sync(pc);
    t.check("an edit while waiting cancels the proposal without resubmitting",
      await pc.locator("#words").inputValue()==="keep this edit"&&await pc.locator("#use-item").isHidden()&&items().length===1);
    await pc.locator("#words").fill("");
    await pc.locator("#dismiss").click();
    await tab.waitForTimeout(3050);
    await ask(tab,"Could you pop grapes onto our grocery list?");
    await tab.locator("#use-item").waitFor();
    await pc.locator("#tools-button").click();
    await pc.locator("#access").click();
    await click(pc,"Stop ChatGPT for Ask");
    await pc.getByRole("button",{name:"Allow ChatGPT for Ask"}).waitFor();
    await sync(tab);
    await tab.locator("#use-item").waitFor({state:"hidden"});
    t.check("revoking removes the proposed action and preserves the typed request",
      await tab.locator("#words").inputValue()==="Could you pop grapes onto our grocery list?"&&items().length===1);
    await click(pc,"Allow ChatGPT for Ask");
    await pc.getByRole("button",{name:"Stop ChatGPT for Ask"}).waitFor();
    await pc.locator("#close").click();
    await sync(tab);
    await tab.waitForFunction(()=>!document.getElementById("interpretation").hidden);
    t.check("a new grant never restores an old confirmation",await tab.locator("#use-item").isHidden());
    if(!await pc.locator("#interpret-toggle").isVisible())await pc.locator("#interpretation summary").click();
    await click(pc,"Turn off ChatGPT for Ask");
    await sync(tab);
    await tab.waitForFunction(()=>document.getElementById("interpretation").hidden);
    t.check("turning off also removes linked access",!await tab.locator("#interpret-note").isVisible());
  }finally{
    hold?.resolve();
    for(const s of servers){s.closeAllConnections();s.close();}
    wall.stop();
    db.close();
    rmSync(temp,{recursive:true,force:true,maxRetries:3});
  }
});
