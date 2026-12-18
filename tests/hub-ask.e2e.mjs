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
  const servers=[],sent=[],contexts=[],routes=[];
  const rain="Should I pack a raincoat tomorrow?",oats="Could you pop oat milk onto our grocery list?";
  const idea=(kind,day="",detail="")=>({kind,day,period:"",detail});
  const items=()=>hubRequest(wall,WALL,"home",{}).shopping.items;
  const swim="Can you add an appointment at 11 a.m. on Sunday for swimming?";
  let ready=0,hold;
  offerInterpretation(wall,{
    ready:async()=>{ready++;return "ready";},
    propose:async(text,context)=>{
      sent.push(text);
      contexts.push(context);
      if(text===swim)return idea("appointment");
      if(/what time is it/i.test(text))return idea("time");
      if(/^add cream cheese and bananas to my shopping list[.!]?$/i.test(text))
        return {...idea("grocery"),items:["cream cheese","bananas"]};
      if(text==="And add a dozen eggs and green beans too")
        return {...idea("grocery"),items:["a dozen eggs","green beans"]};
      if(text==="And add milk and pears too")return {...idea("grocery"),items:["milk","pears"]};
      if(text==="Don't add butter and oats to my shopping list")
        return {...idea("grocery"),items:["butter","oats"]};
      if(text==="What about Thursday?")return idea("weather","thursday");
      if(text==="Would I want a coat that day?")return idea("temperature","thursday");
      if(text==="Set a timer for five minutes")return idea("timer","","five minutes");
      if(text==="Add an apple to my shopping list")return idea("grocery","","an apple");
      if(text==="And add beans too")return idea("grocery","","beans");
      if(text==="Add bread to the shopping list")throw Error("provider unavailable");
      if(text==="Make a garden checklist with water and shovel"||text==="I would love something to count the birds on my balcony")return idea("widget");
      if(text==="Add mulch")return idea("widgetEdit");
      if(text==="Discard this widget")return idea("widgetDiscard");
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
      userAgent:"Android TugboatHubScreen/3 HubPainting/1 HubConversation/2 HubWidget/1"});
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
    await pc.locator("#interpret-status").filter({hasText:"Saved on this PC"}).waitFor();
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
    for(const screen of [tab,pc]){
      const statuses=await screen.evaluate(async()=>Promise.all(["command","voiceShortcut","conversation","followUp"].map(async action=>{
        const headers={"Content-Type":"application/json"};
        if(window.MEADOW_TOKEN)headers["X-Meadow-Token"]=window.MEADOW_TOKEN;
        return (await fetch("/api/hub",{method:"POST",headers,body:JSON.stringify({action,params:{
          text:"Add rice to my shopping list",widgetBuilder:true
        }})})).status;
      })));
      t.check((screen===tab?"tablet":"PC")+" blocks stale local Ask requests",statuses.every(s=>s===409)&&!items().length);
    }
    for(const screen of [tab,pc])screen.on("request",req=>{
      if(req.url().endsWith("/api/hub"))routes.push(req.postDataJSON().action);
    });
    await say("Hey Tugboat, what time is it?");
    await say(rain,true);
    t.check("both a known command and a six-second follow-up reach AI exactly once",sent.length===2&&sent[1]===rain&&
      contexts[1].turns.length===1&&contexts[1].turns[0].kind==="time");
    await say("What about Thursday?",true);
    await say("Would I want a coat that day?",true);
    t.check("raw follow-ups carry recent context without any pre-rewriting",sent.length===4&&
      sent[2]==="What about Thursday?"&&contexts[3].turns.at(-1).day==="thursday"&&
      /Thursday/i.test(await tab.locator("#reply").textContent()));
    await say("Thanks",true);
    t.check("Thanks ends the recording window locally",sent.length===4&&!await tab.evaluate(()=>hubVoice.canFollow()));
    await say("Hey Tugboat, "+rain);
    t.check("the next conversation starts without prior text",contexts.at(-1).turns.length===0);
    await say("Thanks",true);
    await ask(pc,"What time is it?");
    await pc.locator("#words").waitFor({state:"hidden"});
    t.check("typed Ask uses AI with separate PC context",sent.at(-1)==="What time is it?"&&contexts.at(-1).turns.length===0);
    hold=Promise.withResolvers();
    await ask(pc,oats);
    await pc.locator("#interpret-working").waitFor();
    await pc.locator("#interpret-cancel").click();
    await pc.locator("#interpret-working").waitFor({state:"hidden"});
    t.check("cancelling keeps typed words without saving or showing a late suggestion",
      await pc.locator("#words").inputValue()===oats&&await pc.locator("#use-item").isHidden()&&!items().length);
    await ask(pc,"What time is it?");
    await pc.locator("#words").waitFor({state:"hidden"});
    t.check("a new request can start before the cancelled one returns",sent.at(-1)==="What time is it?");
    hold.resolve();hold=null;
    await say("Hey Tugboat, "+oats);
    await tab.locator("#use-item").waitFor();
    t.check("a proposed change is visible before any write",
      !items().length&&await tab.locator("#use-item").textContent()==="Add oat milk to the shopping list");
    const beforeConfirm=sent.length;
    await tab.locator("#use-item").click();
    await tab.locator("#reply").filter({hasText:"Got it, oat milk."}).waitFor();
    t.check("one explicit confirmation saves once through the local route",items().length===1&&items()[0].text==="oat milk"&&sent.length===beforeConfirm);
    // Edits while the provider is slow must win even after it replies.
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
    // Reproduce Android dropping a local response while its PC request
    // remains open. No provider response is released until the next turn.
    hold=Promise.withResolvers();
    await tab.evaluate(()=>{
      const original=window.fetch;
      window.fetch=(url,options)=>{
        if(url==="/api/hub"&&JSON.parse(options.body).action==="interpretAsk"){
          window.fetch=original;
          return original(url,{...options,signal:undefined});
        }
        return original(url,options);
      };
    });
    const held=tab.waitForRequest(r=>r.url().endsWith("/api/hub")&&r.postDataJSON()?.action==="interpretAsk");
    await ask(tab,oats);
    await held;
    await tab.locator("#interpret-cancel").click();
    await tab.locator("#interpret-working").waitFor({state:"hidden"});
    t.check("paired cancellation frees a PC request that cannot see the Android fetch abort",
      routes.includes("cancelAsk")&&await tab.locator("#words").inputValue()===oats);
    await ask(tab,"What time is it?");
    await tab.locator("#words").waitFor({state:"hidden"});
    hold.resolve();hold=null;
    t.check("the next paired turn succeeds without waiting for the cancelled one",sent.at(-1)==="What time is it?"&&items().length===1);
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
    await click(pc,"Allow calendar additions");
    await pc.getByRole("button",{name:"Stop calendar access"}).waitFor();
    await pc.locator("#close").click();
    await sync(tab);
    await tab.waitForFunction(()=>!document.getElementById("interpretation").hidden);
    t.check("a new grant never restores an old confirmation",await tab.locator("#use-item").isHidden());
    await tab.locator("#words").fill("");
    await tab.locator("#dismiss").click();
    await tab.waitForFunction(()=>!document.getElementById("new-event").hidden);
    await say("Hey Tugboat, "+swim);
    const appointment=tab.locator(".appointment");
    await appointment.waitFor();
    const title=appointment.getByLabel("Event title");
    t.check("a polite spoken question opens the swimming draft at 11 AM on Sunday",
      sent.at(-1)===swim&&await title.inputValue()==="Swimming"&&
      await appointment.getByLabel("Start time").inputValue()==="11:00"&&
      new Date((await appointment.getByLabel("Date",{exact:true}).inputValue())+"T12:00:00").getDay()===0);
    await title.fill("Swimming practice");
    await appointment.getByLabel("Start time").fill("11:30");
    await appointment.getByRole("button",{name:"Cancel",exact:true}).click();
    await tab.locator("#sheet").waitFor({state:"hidden"});
    t.check("manually editing and cancelling the draft never saves an appointment",
      !routes.includes("saveAppointment")&&!db.prepare("SELECT 1 FROM hub_appointments").get());
    const start=sent.length;
    await say("Hey Tugboat, Set a timer for five minutes");
    await say("Add an apple to my shopping list",true);
    await say("And add beans too",true);
    t.check("one explicit timer and two groceries run over AI in one conversation",
      sent.length===start+3&&contexts.at(-1).turns.at(-1).kind==="grocery"&&items().length===3&&
      hubRequest(wall,WALL,"home",{}).timers.length===1);
    await say("Thanks",true);
    await say("Hey Tugboat, Add bread to the shopping list");
    await tab.locator("#words[data-voice-review]").waitFor();
    t.check("a model outage cannot fall back to local saves",items().length===3&&
      /nothing ran/i.test(await tab.locator("#voice").textContent()));
    await tab.locator("#dismiss").click();
    await say("Hey Tugboat, Make a garden checklist with water and shovel");
    await click(tab,"Edit words");
    t.check("Ask can recognize an idea without turning it into a guessed widget",
      await tab.locator("#widget-draft").isHidden()&&await tab.locator("#words").inputValue()==="Make a garden checklist with water and shovel");
    const wording="I would love something to count the birds on my balcony";
    await ask(tab,wording);
    await tab.getByRole("button",{name:"Send idea to PC"}).waitFor();
    const beforeSend=sent.length;
    await click(tab,"Send idea to PC");
    await tab.locator("#reply").filter({hasText:"Idea sent"}).waitFor();
    t.check("sending the reviewed idea preserves unfamiliar phrasing without another interpretation",
      sent.length===beforeSend&&hubRequest(wall,WALL,"widgetIdeas",{})[0].text===wording);
    await tab.locator('#dock [data-open="today"]').click();
    await tab.locator("#open-widgets").click();
    await click(tab,"New checklist");
    await tab.locator("#widget-draft").waitFor();
    await say("Hey Tugboat, Add mulch");
    t.check("a spoken widget edit also reaches AI and edits the preview only",
      contexts.at(-1).preview&&/mulch/i.test(await tab.locator("#widget-draft").textContent())&&items().length===3);
    await say("Discard this widget",true);
    t.check("discarded by explicit request without installation",await tab.locator("#widget-draft").isHidden());
    // Screen-off trial reads current consent on every wake, starts a fresh
    // conversation and can only acknowledge an automatic speech proposal.
    const beforeTrial=sent.length;
    const trial=await tab.evaluate(async()=>{
      const send=async(action,params={})=>(await fetch("/api/hub",{method:"POST",
        headers:{"Content-Type":"application/json"},body:JSON.stringify({action,params})})).json();
      const results=[];
      for(const text of ["Could you pop oat milk onto our grocery list?","Set a timer for five minutes"]){
        const {key}=(await send("home")).ask;
        const requestId=crypto.randomUUID();
        const plan=(await send("interpretAsk",{key,requestId,text,mode:"speech"})).result;
        const result=plan.auto?(await send("commitAsk",{key,requestId,ticket:plan.ticket})).result:plan;
        results.push(result.kind);
      }
      return results;
    });
    t.check("screen-off speech protocol holds uncertain changes and runs a clear timer once",
      trial.join(",")==="review,timer"&&sent.length===beforeTrial+2&&contexts.slice(-2).every(c=>!c.turns.length)&&
      items().length===3&&hubRequest(wall,WALL,"home",{}).timers.length===2);
    const shopping="Add cream cheese and bananas to my shopping list";
    const has=text=>items().filter(x=>x.text===text).length;
    const firstGroup=sent.length,initial=items().length;
    await ask(pc,shopping);
    await pc.locator("#basket").getByText("cream cheese",{exact:true}).waitFor();
    t.check("typed shopping creates two separate rows and one brief answer",
      has("cream cheese")===1&&has("bananas")===1&&items().length===initial+2&&
      /Added cream cheese and bananas\./.test(await pc.locator("#reply").textContent()));
    await click(pc,"Undo addition");
    await pc.locator("#basket").getByText("cream cheese",{exact:true}).waitFor({state:"hidden"});
    t.check("one Undo removes only the two just-added rows",items().length===initial&&!has("bananas"));
    await say("Hey Tugboat, "+shopping);
    t.check("paired wake request adds both groceries on the shared PC home",
      has("cream cheese")===1&&has("bananas")===1&&items().length===initial+2&&
      (await tab.locator("#reply").textContent()).toLowerCase().includes("cream cheese and bananas"));
    await say("And add a dozen eggs and green beans too",true);
    await say("And add milk and pears too",true);
    t.check("two more shopping turns keep quantities and never need another wake phrase",
      has("a dozen eggs")===1&&has("green beans")===1&&has("milk")===1&&has("pears")===1&&
      sent.length===firstGroup+4&&contexts.at(-1).turns.at(-1).items[0]==="a dozen eggs");
    await say("Don't add butter and oats to my shopping list",true);
    t.check("a negated follow-up never adds either item",sent.length===firstGroup+5&&
      !has("oats")&&!has("butter")&&items().length===initial+6);
    await sync(pc);
    await pc.locator("#basket").getByText("green beans",{exact:true}).waitFor();
    t.check("PC sees the paired tablet additions once",await pc.locator("#basket").getByText("bananas",{exact:true}).count()===1);
    t.check("no Ask turn reached the old local command endpoints",!routes.some(name=>
      ["command","voiceShortcut","followUp","conversation"].includes(name)),routes.join(","));
    await pc.locator("#tools-button").click();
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
