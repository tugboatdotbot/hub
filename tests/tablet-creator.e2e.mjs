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

await runCheck({id:"tablet-creator",shots:"previews/v0.2/tablet-creator",brain:{lan:false}},async t=>{
  const temp=mkdtempSync(join(tmpdir(),"tablet-creator-"));
  const db=openDatabase(":memory:"),paths={shell:join(OS,"shell"),extensions:join(OS,"extensions"),art:"",sceneBuild:""};
  const wall=new Wall(db,loadRegistry(paths.extensions),{test:false,tickMs:30000,weather:false});
  const servers=[],sent=[],edits=[],calls=[];
  let status="ready",hold;
  const prompt="Make a garden checklist with water and shovel";
  const weather="Show the forecast on Tuesdays and Thursdays at four";
  const rain="Make a garden checklist when rain is likely";
  const vague="Remove the can, add a trowel and move it to 4:30.";
  const combined="Change shovel to small spade, remove the blue can, add a trowel and move it to Wednesday at 4:30.";
  const privateItems="Water\nGarden shovel\nBlue can\nGreen can\nMint cuttings";
  const garden={supported:true,kind:"collection",topic:"garden",tool:"check",feeds:["weather"],when:"daily",scene:"meadow",
    title:"Kitchen herbs",items:["Water","Shovel"],steps:["soil","water"],days:[2,4],time:"16:00"};
  offerInterpretation(wall,{
    ready:async()=>status,
    propose:async(text,context)=>{
      sent.push(text);
      const kind=!context.preview?"widget":/install/i.test(text)?"widgetInstall":/shopping list/i.test(text)?"grocery":"widgetEdit";
      return {kind,day:"",period:"",detail:kind==="grocery"?"bread":""};
    },
    build:async(text,revise,signal)=>{
      calls.push(text);
      if(text==="Show live train arrivals")return {supported:false};
      if(hold)await hold.promise;
      if(signal.aborted)throw Error("cancelled");
      if(text===weather)return {...garden,kind:"card",topic:"forecast",title:"Forecast",tool:"brief",items:[],steps:[]};
      if(text===rain)return {...garden,when:"rain",days:[],time:""};
      if(!revise)return garden;
      edits.push(text);
      if(text===vague||text===combined)return {
        supported:true,addItems:["Trowel"],addFeeds:[],time:"04:30",days:text===combined?[3]:[],keepPeriod:true,
        removeItems:[text===combined?"blue can":"can"],renameItems:text===combined?[{from:"shovel",to:"Small spade"}]:[]
      };
      return {supported:true,addItems:["Prune basil"],addFeeds:["daylight"],time:"17:00",days:[],keepPeriod:false};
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

    const today=()=>tab.locator('#dock [data-open="today"]').click();
    const widgets=async()=>{await today();await tab.locator("#open-widgets").click();};
    const preview=tab.locator("#widget-draft");
    const field=tab.getByLabel("Describe your applet");
    const statusLine=tab.locator("#widget-status");
    // Native recognition may finish after the user has switched screens.
    const begin=async()=>{
      const id=await tab.evaluate(()=>hubVoice.begin(true,false));
      if(!id)throw Error("Unexpected blocked voice turn");
      return id;
    };
    const deliver=id=>tab.evaluate(id=>hubVoice.receive(id,"Hey Tugboat, what time is it?"),id);
    const noRequest=async()=>!calls.length&&!sent.length&&!await tab.locator("#words").inputValue();
    const installed=()=>Object.keys(wall.library.data.installs).length;
    await tab.evaluate(()=>{document.getElementById("read-replies").checked=false;});
    await pc.locator("#tools-button").click();
    await pc.locator("#interpretation summary").click();
    await click(pc,"Use ChatGPT for Ask");
    await pc.locator("#interpret-status").filter({hasText:"Saved on this PC"}).waitFor();
    await pc.locator("#access").click();
    await click(pc,"Allow kitchen controls");
    await click(pc,"Allow ChatGPT for Ask");
    await pc.getByRole("button",{name:"Allow ChatGPT for applets"}).waitFor();
    await sync(tab);
    await tab.waitForFunction(()=>window.hubKitchen);
    await widgets();
    const blocked=await begin();
    await click(tab,"Create with AI");
    await statusLine.filter({hasText:"Allow ChatGPT for applets"}).waitFor();
    await deliver(blocked);
    t.check("a late turn cannot fill hidden Ask during setup",await noRequest());
    t.check("screen approval is explained before entry",await field.isHidden()&&!calls.length);
    await click(tab,"Back to widgets");
    await click(tab,"New checklist");
    await preview.waitFor();
    t.check("manual templates still work with no AI permission",!calls.length&&!sent.length);
    const schedule=tab.getByRole("checkbox",{name:"Schedule a reminder",exact:true});
    const time=tab.locator('#widget-editor input[type="time"]');
    await click(tab,"Edit details");
    await schedule.check();
    await time.fill("18:15");
    await click(tab,"Update preview");
    await preview.getByText("Every day at 6:15 PM").waitFor();
    t.check("linked templates can schedule with no AI grant, request or installation",
      !calls.length&&!sent.length&&!installed()&&await preview.getByText(/No sound/).isVisible());
    await click(tab,"Discard");
    await preview.waitFor({state:"hidden"});
    await click(pc,"Allow ChatGPT for applets");
    await pc.getByRole("button",{name:"Stop ChatGPT for applets"}).waitFor();
    await sync(tab);
    await widgets();
    const previous=await begin();
    status="signed-out";
    await click(tab,"Create with AI");
    await statusLine.filter({hasText:/sign in/i}).waitFor();
    t.check("a signed-out PC explains how to recover without a prompt",await field.isHidden()&&!calls.length);
    status="ready";
    await click(tab,"Check again");
    await field.waitFor();
    await deliver(previous);
    t.check("a turn started outside the creator never becomes a generation",await noRequest()&&!await field.inputValue());
    const leaving=await begin();
    await click(tab,"Back to widgets");
    await deliver(leaving);
    t.check("a creator turn cannot leak into normal Ask after Back",await noRequest());
    await click(tab,"Create with AI");
    await field.waitFor();
    const oldEditor=await begin();
    await click(tab,"Back to widgets");
    await click(tab,"Create with AI");
    await field.waitFor();
    await deliver(oldEditor);
    t.check("reopening an empty creator does not reuse a pending turn",await noRequest()&&!await field.inputValue());
    const editing=await begin();
    const lines=prompt+"\nInclude weather on Tuesdays and Thursdays at 4 pm.";
    await field.fill(lines);
    await deliver(editing);
    t.check("a late result leaves an edited idea intact and Ask empty",await noRequest()&&await field.inputValue()===lines);
    t.check("a typed idea has a full-width field",await field.evaluate(f=>f.offsetWidth>=f.closest("form").clientWidth-40));
    await t.shot("describe",tab);
    await tab.setViewportSize({width:360,height:720});
    t.check("a narrow screen keeps the form inside the panel",await tab.locator("#content").evaluate(c=>c.scrollWidth<=c.clientWidth+1)&&
      await field.evaluate(f=>f.offsetWidth>=200));
    await t.shot("narrow",tab);
    await tab.setViewportSize({width:686,height:1097});
    t.check("typing a multiline idea stays local",!calls.length);
    await click(tab,"Create preview");
    await preview.locator("h3").filter({hasText:"Kitchen herbs"}).waitFor();
    t.check("an explicit request opens a private draft without installing",!installed()&&calls.length===1&&calls[0]===lines);
    await click(tab,"Edit details");
    await tab.getByLabel("Widget name").fill("Patio herbs");
    await click(tab,"Update preview");
    await preview.getByText("Patio herbs").waitFor();
    await ask(tab,"Add pruning basil, include sunset and move it to five");
    await preview.getByText("Prune basil").waitFor();
    const edited=await preview.innerText();
    t.check("revision keeps manual edits and days while updating tasks, time and readings",
      /Patio herbs/.test(edited)&&/Tue, Thu at 5:00 PM/.test(edited)&&/daylight/.test(edited)&&edits.length===1&&!installed());
    t.check("the spoken preview separates list items from the weekday schedule",
      (await tab.locator("#reply").textContent()).includes("Water, Shovel, and Prune basil. Every Tuesday and Thursday at 5 PM."));
    await t.shot("revision",tab);
    await ask(tab,"Add bread to the shopping list");
    await tab.locator("#voice").filter({hasText:/verify/i}).waitFor();
    t.check("a preview cannot add a grocery",!hubRequest(wall,WALL,"home",{}).shopping.items.length&&!installed());
    await tab.locator("#words").fill("");
    await click(tab,"Discard");
    await preview.waitFor({state:"hidden"});
    await tab.locator("#dismiss").click();
    const count=calls.length;
    hold=Promise.withResolvers();
    const poll=()=>tab.waitForResponse(r=>r.url().endsWith("/api/hub")&&r.request().postDataJSON().action==="widgetResult");
    const first=poll();
    await ask(tab,prompt);
    t.check("a linked screen requests a bounded wait for the one pending preview",
      (await first).request().postDataJSON().params.wait===true);
    await poll();
    hold.resolve();
    hold=undefined;
    await preview.waitFor();
    t.check("typed Ask waits for the PC without replaying generation",calls.length===count+1&&calls.at(-1)===prompt&&!installed());
    await click(tab,"Discard");
    await preview.waitFor({state:"hidden"});
    await tab.locator("#dismiss").click();
    await say("Hey Tugboat, "+prompt);
    await preview.waitFor();
    t.check("spoken creation reaches a preview and offers a follow-up",await tab.evaluate(()=>hubVoice.canFollow())&&!installed());
    await say("Add pruning basil and change it to five",true);
    await preview.getByText("Prune basil").waitFor();
    t.check("a spoken revision stays in preview",edits.length===2&&!installed()&&await tab.evaluate(()=>hubVoice.canFollow()));
    await say("Don't install this widget",true);
    t.check("negation never installs",await preview.isVisible()&&!installed());
    await say("Hey Tugboat, Install it");
    await tab.locator("#widgets h3").filter({hasText:"Kitchen herbs"}).waitFor();
    t.check("explicit voice installation shares only the reviewed edition",installed()===1&&
      await tab.getByRole("checkbox",{name:"Prune basil"}).isVisible()&&hubRequest(wall,WALL,"home",{}).widgets.length===1);
    await click(tab,"Create with AI");
    await field.fill(lines);
    hold=Promise.withResolvers();
    await click(tab,"Create preview");
    await tab.locator("#interpret-cancel").waitFor();
    await tab.locator("#interpret-cancel").click();
    await statusLine.filter({hasText:"Stopped"}).waitFor();
    hold.resolve();hold=undefined;
    t.check("cancelling preserves the exact idea",await field.inputValue()===lines&&installed()===1);
    await click(tab,"Check again");
    await statusLine.filter({hasText:"Signed in"}).waitFor();
    hold=Promise.withResolvers();
    const request=tab.waitForResponse(r=>r.url().endsWith("/api/hub")&&r.request().postDataJSON().action==="draftWidget");
    await click(tab,"Create preview");
    await request;
    await click(pc,"Stop ChatGPT for applets");
    await pc.getByRole("button",{name:"Allow ChatGPT for applets"}).waitFor();
    await sync(tab);
    hold.resolve();
    await statusLine.filter({hasText:/Access|permission|Allow ChatGPT/}).waitFor();
    t.check("revocation preserves the idea and suppresses late results",await preview.isHidden()&&await field.inputValue()===lines&&installed()===1);
    await click(pc,"Allow ChatGPT for applets");
    await pc.getByRole("button",{name:"Stop ChatGPT for applets"}).waitFor();
    await click(tab,"Check again");
    await statusLine.filter({hasText:"Signed in"}).waitFor();
    await field.fill("Show live train arrivals");
    await click(tab,"Create preview");
    await statusLine.filter({hasText:/can’t build.*checklist, counter or briefing/i}).waitFor();
    t.check("an unsupported idea is editable without a substituted template",
      await field.inputValue()==="Show live train arrivals"&&await preview.isHidden()&&installed()===1);
    await field.fill(lines);
    await click(tab,"Create preview");
    await preview.waitFor();
    await click(tab,"Edit details");
    await tab.getByLabel("Widget name").fill("Balcony care");
    await tab.getByLabel("Items · One per line, up to 10").fill(privateItems);
    await tab.locator('#widget-editor input[type="time"]').fill("16:15");
    await click(tab,"Monday");
    await click(tab,"Tuesday");
    await tab.setViewportSize({width:360,height:720});
    t.check("schedule controls fit a narrow editor",await tab.locator("#content").evaluate(c=>c.scrollWidth<=c.clientWidth+1));
    await click(tab,"Update preview");
    await preview.getByText("Balcony care").waitFor();
    const items=async()=>(await preview.locator("li").allTextContents()).join("\n");
    const before=async()=>await items()===privateItems&&await preview.getByText("Mon, Thu at 4:15 PM").isVisible();
    const changed=async()=>await items()==="Water\nSmall spade\nGreen can\nMint cuttings\nTrowel"&&
      await preview.getByText("Wed at 4:30 PM").isVisible()&&await preview.getByText("Balcony care").isVisible();
    const change=tab.getByLabel("What would you change?");
    const apply=()=>click(tab,"Revise with ChatGPT");
    const undo=()=>click(tab,"Undo change");
    const original=calls.length,classified=sent.length;
    t.check("manual weekday, clock, item and title edits stay on the PC",await before()&&!calls.includes("Balcony care"));
    await change.fill(vague);
    await click(tab,"Install widget");
    t.check("an unfinished revision blocks voice and installation",await change.inputValue()===vague&&
      await tab.evaluate(()=>hubVoice.begin(true,false))===0&&installed()===1&&calls.length===original);
    await apply();
    await preview.getByRole("alert").filter({hasText:"More than one item matches"}).waitFor();
    t.check("an ambiguous mixed change keeps all edits and its exact words",await before()&&
      await change.inputValue()===vague&&calls.at(-1)===vague&&sent.length===classified);
    t.check("revision and recovery fit a narrow screen",await tab.locator("#content").evaluate(c=>c.scrollWidth<=c.clientWidth+1)&&
      await change.evaluate(f=>f.offsetWidth>=200));
    await t.shot("correct",tab);
    await tab.setViewportSize({width:686,height:1097});
    await widgets();
    await click(tab,"Resume widget preview");
    t.check("resuming the preview keeps the unresolved change",await change.inputValue()===vague&&await before());
    await change.fill(combined);
    await apply();
    await preview.getByText("Small spade",{exact:true}).waitFor();
    t.check("the direct field repairs the request with one call, no Ask history and no install",
      await changed()&&calls.length===original+2&&calls.at(-1)===combined&&sent.length===classified&&!await change.inputValue()&&installed()===1);
    await undo();
    await preview.getByText("Garden shovel",{exact:true}).waitFor();
    t.check("undo restores the edited schedule and list without ChatGPT",await before()&&calls.length===original+2&&
      !await preview.getByRole("button",{name:"Undo change"}).count());
    await change.fill("Add tulips and install this widget");
    await apply();
    await preview.getByRole("alert").filter({hasText:"just the change"}).waitFor();
    t.check("the change field cannot interpret installation",installed()===1&&calls.length===original+2);
    await change.fill(combined);
    hold=Promise.withResolvers();
    const revision=tab.waitForResponse(r=>r.url().endsWith("/api/hub")&&r.request().postDataJSON().action==="draftWidget");
    await apply();
    await revision;
    const cancelled=tab.waitForResponse(r=>r.url().endsWith("/api/hub")&&r.request().postDataJSON().action==="cancelWidgetDraft");
    await tab.locator("#interpret-cancel").click();
    await cancelled;
    hold.resolve();hold=undefined;
    await preview.getByRole("alert").filter({hasText:"Stopped"}).waitFor();
    t.check("cancelling retains the exact change with the preview it belongs to",await before()&&await change.inputValue()===combined&&
      sent.length===classified&&calls.length===original+3);
    await click(tab,"Clear change");
    await ask(tab,"Rename Garden shovel to Small spade");
    await preview.getByText("Small spade",{exact:true}).waitFor();
    t.check("Ask renames an exact task without overwriting the title",await preview.getByText("Balcony care").isVisible()&&
      !await preview.getByText("Garden shovel",{exact:true}).count());
    await undo();
    await preview.getByText("Garden shovel",{exact:true}).waitFor();
    await ask(tab,vague);
    await tab.locator("#reply").filter({hasText:"More than one item matches"}).waitFor();
    t.check("Ask keeps the unclear edit ready for correction",await before()&&await tab.locator("#words").inputValue()===vague);
    await ask(tab,combined);
    await preview.getByText("Small spade",{exact:true}).waitFor();
    t.check("Ask applies the complete edit and keeps private labels out of requests",
      await changed()&&sent.at(-1)===combined&&calls.at(-1)===combined&&installed()===1&&
      ![...calls,...sent].some(text=>/Balcony care|Mint cuttings|Green can|16:15/.test(text)));
    await t.shot("mixed",tab);
    wall.lock.setPin(WALL,[],"4628");
    const pad=tab.locator("dialog.pinpad[open]");
    await click(tab,"Install widget");
    await pad.waitFor();
    t.check("a PIN stays out of speech and generation",installed()===1&&await tab.evaluate(()=>hubVoice.begin(false,false))===0);
    await pad.getByRole("button",{name:"Cancel"}).click();
    await pad.waitFor({state:"hidden"});
    await click(tab,"Install widget");
    await pad.waitFor();
    await tab.keyboard.type("4628");
    await tab.locator("#widgets h3").filter({hasText:"Balcony care"}).waitFor();
    t.check("a tap with the PIN installs the edited draft on this screen",installed()===2&&
      ![...sent,...calls].some(text=>text.includes("4628"))&&await preview.isHidden());
    const task=tab.getByRole("checkbox",{name:"Trowel"});
    await task.click();
    await tab.getByRole("checkbox",{name:"Trowel",checked:true}).waitFor();
    const saved=Object.values(wall.library.data.installs).find(x=>x.config.title==="Balcony care");
    t.check("installed changes work, with the approved schedule and community sharing off",
      saved.config.time==="16:30"&&saved.config.days.join()==="3"&&saved.config.items.includes("Small spade")&&
      !saved.config.items.includes("Blue can")&&!Object.keys(wall.library.data.queue).length&&
      hubRequest(wall,WALL,"home",{}).widgets.some(x=>x.tasks.some(t=>t.text==="Trowel"&&t.done)));
    await click(tab,"Create with AI");
    await field.waitFor();
    const beforeNew=calls.length;
    await say("Hey Tugboat, "+prompt);
    await preview.waitFor();
    t.check("a fresh request in the open editor creates exactly one preview",calls.length===beforeNew+1&&installed()===2);
    for(const description of [rain,weather]){
      await click(tab,"Discard");
      await preview.waitFor({state:"hidden"});
      await widgets();
      await click(tab,"Create with AI");
      await field.fill(description);
      await click(tab,"Create preview");
      await click(tab,"Edit details");
      if(description===rain){
        t.check("a condition cannot be overwritten with a clock",!await schedule.count()&&!await time.count());
        await click(tab,"Cancel edits");
      }else{
        t.check("a timed briefing retains its clock editor without a schedule switch",
          !await schedule.count()&&await time.inputValue()==="16:00");
        await time.fill("07:45");
        await click(tab,"Update preview");
        await preview.getByText("Tue, Thu at 7:45 AM").waitFor();
        t.check("editing that clock makes no extra generation or installation",calls.length===beforeNew+3&&installed()===2);
      }
    }
    t.check("no page errors",!t.errors.length,t.errors.join(" "));
  }finally{
    hold?.resolve();
    for(const s of servers){s.closeAllConnections();s.close();}
    wall.stop();
    db.close();
    rmSync(temp,{recursive:true,force:true,maxRetries:3});
  }
});
