// Exercise the Android shell against the actual standalone Node engine. The
// disposable browser supplies the app's bridge, without microphone or LAN.
import {spawn} from "node:child_process";
import {readFileSync} from "node:fs";
import {createInterface} from "node:readline";
import {join} from "node:path";
import {once} from "node:events";
import {runCheck} from "./harness.mjs";

await runCheck({id:"tablet-kitchen",shots:"previews/v0.2/tablet-kitchen",brain:{lan:false}},async t=>{
  let engine,lines,exited;
  const actions=[];
  function start(path){
    engine=spawn(process.execPath,["tools/tablet-engine.mjs",path],
      {stdio:["pipe","pipe","inherit"],windowsHide:true});
    lines=createInterface({input:engine.stdout})[Symbol.asyncIterator]();
    exited=once(engine,"exit");
  }
  async function openTablet(demo=false){
    const ctx=await t.newContext({userAgent:"Android TugboatHubScreen/3 HubVoice/1 HubPainting/1 HubConversation/2 HubWidget/1",
      viewport:{width:686,height:1097},hasTouch:true});
    const page=await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror",e=>t.errors.push(e.message));
    // TabletHome serves the bundled HTML. The test PC's /hub response can
    // advertise installed PC voices that an offline tablet cannot use.
    const html=readFileSync(new URL("../src/shell/hub.html",import.meta.url),"utf8")
      .replace('window.MEADOW_TOKEN = "__MEADOW_TOKEN__";',
        "window.MEADOW_PHONE=true;window.HUB_TABLET_HOME=true;window.HUB_LOCAL_SPEECH=true;window.HUB_MOTION="+demo+";");
    await page.route(t.brain.url+"hub",route=>route.fulfill({contentType:"text/html; charset=utf-8",body:html}));
    await page.route("**/api/hub",async route=>{
      const body=route.request().postDataJSON();
      actions.push(body.action);
      engine.stdin.write(JSON.stringify(body)+"\n");
      const line=await lines.next();
      if(line.done)throw Error("Tablet engine exited early");
      const json=JSON.parse(line.value);
      await route.fulfill({status:json.status,json});
    });
    await page.goto(t.brain.url+"hub");
    return page;
  }
  start(join(t.brain.dir,"tablet.sqlite"));
  try{
    const page=await openTablet();
    const $=id=>page.locator("#"+id);
    await page.locator("#welcome [data-open=setup]").click();
    t.check("first steps explain local storage and require no permissions",
      /this tablet/.test(await $("home-location").innerText())&&!await page.locator("#setup a").count()&&
      actions.every(action=>action==="home"));
    t.check("standalone recognition stays on the tablet with no PC setup controls",
      /Vosk.*This tablet/.test(await $("recognition-now").textContent())&&await $("recognition-setup").evaluate(el=>el.hidden));
    await t.shot("welcome",page);
    await $("try-shop").click();
    await $("grocery").fill("Basil");
    await page.getByRole("button",{name:"Add shopping item"}).click();
    await $("basket").getByText("Basil").waitFor();
    await page.reload();
    await $("shop").click();
    t.check("a returning tablet skips setup and keeps shopping",await $("welcome").isHidden()&&
      await $("basket").getByText("Basil").isVisible());
    await $("basket").getByRole("checkbox",{name:"Basil"}).click();
    await $("undo-pickup").click();
    await $("basket").getByText("Basil").waitFor();
    t.check("Undo brings back exactly the picked item",await $("basket").locator("label").count()===1&&await $("undo-pickup").isHidden());
    await $("grocery").fill("Rosemary");
    await $("shopping-timer").click();
    await page.getByRole("button",{name:"3 min",exact:true}).click();
    await $("shopping").waitFor();
    // Shopping reopens on confirmation. The next home response supplies the timer.
    await $("timers").waitFor();
    t.check("starting a timer from Shopping brings back the draft",
      await $("grocery").inputValue()==="Rosemary"&&await $("timers").isVisible());
    await $("timers").getByText("Cancel timer").click();
    await $("timers").getByText("Confirm cancel").click();
    await $("timers").waitFor({state:"hidden"});
    await page.setViewportSize({width:1097,height:686});
    await page.evaluate(()=>hubScreen.more(true));
    t.check("standalone settings show local controls without PC voices or access links",
      await $("tablet-help").isVisible()&&await $("reply-voice").isHidden()&&await $("access").isHidden()&&
      !await page.locator("#tools a:visible").count()&&await $("grocery").inputValue()==="Rosemary");
    await t.shot("standalone-settings",page);
    await page.evaluate(()=>hubScreen.more(true));
    t.check("tapping More again returns to the shopping draft",await $("grocery").isVisible()&&await $("grocery").inputValue()==="Rosemary");
    await page.evaluate(()=>hubScreen.more());
    await $("getting-started").click();
    await $("try-timer").click();
    t.check("revisiting setup opens the timer with no timer running",await $("timer").isVisible()&&await $("timers").isHidden());
    await $("dismiss").click();
    const today=()=>page.locator('#dock [data-open="today"]').click();
    const button=name=>page.getByRole("button",{name,exact:true});
    const idea="Make a packing checklist with keys and phone";
    await page.locator('#dock [data-open="request"]').click();
    await $("words").fill(idea);
    await page.locator("#ask .primary").click();
    await $("voice").filter({hasText:"Today → Widgets"}).waitFor();
    t.check("standalone explains how to start a template and keeps the idea",
      await $("words").inputValue()===idea&&await $("widget-draft").isHidden()&&!actions.includes("widgetExample"));
    await $("words").fill("");
    await today();
    await $("open-widgets").click();
    await t.shot("first-widget",page);
    await button("New checklist").click();
    await button("Edit details").click();
    await page.getByLabel("Widget name").fill("School morning");
    const items=page.getByLabel(/Items · One per line/);
    await items.fill("Lunch box\nWater bottle\nLibrary book");
    await $("dismiss").click();
    await today();
    await $("open-widgets").click();
    await button("Resume widget preview").click();
    t.check("returning to Widgets resumes the edited checklist without a silent install",
      (await items.inputValue()).includes("Library book")&&!actions.includes("installWidget"));
    await page.setViewportSize({width:360,height:720});
    await t.shot("editing",page);
    await button("Update preview").click();
    await $("widget-draft").getByText("School morning").waitFor();
    t.check("the reviewed preview fits a narrow touch screen",await $("content").evaluate(el=>el.scrollWidth<=el.clientWidth+1)&&
      await $("widget-draft").locator("li").count()===3&&!actions.includes("installWidget"));
    await button("Install widget").click();
    const item=page.getByRole("checkbox",{name:"Library book"});
    await item.click();
    await page.getByRole("checkbox",{name:"Library book",checked:true}).waitFor();
    await page.reload();
    await today();
    await $("open-widgets").click();
    t.check("the installed checklist and its progress survive a return to Today",await item.isChecked());
    await button("New counter").click();
    await $("widget-draft").getByText("0 today").waitFor();
    await button("Discard").click();
    await $("widget-draft").waitFor({state:"hidden"});
    t.check("discarding a second preview leaves one installation",actions.filter(a=>a==="installWidget").length===1);
    await page.evaluate(()=>hubScreen.more());
    await button("Feedback").tap();
    await button("Turn on feedback").tap();
    await $("feedback-notice").waitFor();
    t.check("a standalone tablet owns its own feedback",/this tablet/.test(await $("feedback-notice").innerText())&&
      await button("Turn off & erase").isVisible());
    await page.evaluate(()=>hubScreen.back());
    await button("Report a bug").tap();
    await $("report-text").fill("A test report on the tablet");
    await page.evaluate(()=>hubScreen.back());
    await button("Keep editing").tap();
    t.check("Android Back protects an unsent report",!actions.includes("feedbackReport")&&
      await $("report-text").inputValue()==="A test report on the tablet");
    await $("report-save").tap();
    await $("hub-report").waitFor({state:"hidden"});
    await page.evaluate(()=>hubScreen.more());
    await button("Feedback").tap();
    await $("feedback-panel").getByText("A test report on the tablet").waitFor();
    t.check("the report was saved locally exactly once",actions.filter(a=>a==="feedbackReport").length===1&&
      /This tablet/.test(await $("feedback-panel").innerText()));
    await t.shot("tablet-feedback",page);
    await page.context().close();
    engine.stdin.end();
    await exited;
    start("--demo");
    const sample=await openTablet(true);
    await sample.locator("#sample-label").filter({hasText:"Offline demo"}).waitFor();
    t.check("a sample skips setup and opens with a clear demo label",await sample.locator("#welcome").isHidden());
    t.check("a demo tablet cannot save feedback",await sample.locator("#feedback-open").evaluate(b=>b.hidden)&&
      await sample.locator("#report-bug").evaluate(b=>b.hidden));
    await sample.locator('#dock [data-open="today"]').click();
    const kitchen=sample.locator("#demo-kitchen"),porch=sample.locator("#demo-porch");
    t.check("the sample shows its forecast and both lights",await sample.locator("#weather").isVisible()&&
      await kitchen.getAttribute("aria-pressed")==="true"&&await porch.getAttribute("aria-pressed")==="false");
    await kitchen.click();
    await sample.locator('#demo-kitchen[aria-pressed="false"]').waitFor();
    // The test WebView has no Android speaker to finish a spoken reply.
    await sample.evaluate(()=>document.getElementById("read-replies").checked=false);
    await sample.evaluate(()=>hubVoice.receive(hubVoice.begin(true),"Hey Tugboat, turn on the porch lights"));
    await sample.locator('#demo-porch[aria-pressed="true"]').waitFor();
    t.check("the same lights work by touch and an Android wake turn",await kitchen.getAttribute("aria-pressed")==="false"&&
      actions.includes("voiceShortcut")&&actions.includes("demoLight"));
    t.check("the demo starts with a still background and offers a follow-up",!await sample.locator("#motion").isChecked()&&
      await sample.evaluate(()=>hubVoice.canFollow()));
    await sample.evaluate(()=>hubVoice.receive(hubVoice.begin(true,true),"Turn on the kitchen light"));
    await sample.locator('#demo-kitchen[aria-pressed="true"]').waitFor();
    t.check("the next light command needs no wake word and keeps the conversation open",actions.includes("conversation")&&
      await sample.evaluate(()=>hubVoice.canFollow()));
    await t.shot("demo",sample);
    await sample.setViewportSize({width:360,height:720});
    t.check("the demo controls fit a small screen",await sample.locator("#content").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await sample.locator("#open-widgets").click();
    await sample.getByText("Picnic checklist",{exact:true}).first().waitFor();
    t.check("no saved tablet widgets are shown",!await sample.getByText("School morning",{exact:true}).count());
    const startDemo=actions.length;
    const tap=name=>sample.getByRole("button",{name,exact:true}).tap();
    await tap("New counter");
    await tap("Edit details");
    await sample.getByLabel("Widget name").fill("Water break");
    await sample.getByRole("checkbox",{name:"Schedule a reminder"}).check();
    await sample.getByLabel("Time",{exact:true}).fill("12:30");
    await tap("Update preview");
    const notice=sample.locator("#widget-draft .widget-placement");
    await notice.getByText("Every day at 12:30 PM").waitFor();
    t.check("the offline counter offers a silent reminder and explains demo resets before installation",
      /No sound.*demo resets on restart/.test(await notice.textContent())&&
      !/Saved on this tablet/.test(await notice.textContent())&&!actions.slice(startDemo).includes("installWidget"));
    await tap("Install widget");
    const added=sample.locator("#widgets article").filter({hasText:"Water break"});
    await added.getByText("Every day at 12:30 PM").waitFor();
    t.check("the demo installs once and opens that counter without a pin or a provider",
      await added.locator("h3").evaluate(n=>n===document.activeElement)&&
      await added.getByRole("button",{name:"Pin on this screen",exact:true}).isVisible()&&
      /demo resets on restart/.test(await sample.locator("#reply").textContent())&&
      actions.slice(startDemo).filter(a=>a!=="home").join()==="widgetExample,changeWidget,installWidget");
  }finally{
    engine.stdin.end();
    await exited;
  }
});
