// A saved PC wall and its in-memory example on one listener. No real account,
// microphone, personal data or LAN devices.
import {runCheck} from "./harness.mjs";

await runCheck({id:"pc-demo",shots:"previews/v0.2/pc-demo",
  brain:{lan:true,test:false,weather:false,args:["--saved-home"]}},async t=>{
  await t.openWall();
  const linked=await t.openPhone({size:{width:1097,height:686}});
  await linked.goto(t.brain.phoneUrl+"hub");
  const ctx=await t.newContext({viewport:{width:1200,height:790},reducedMotion:"reduce"});
  const pc=await ctx.newPage();
  pc.setDefaultTimeout(7000);
  pc.on("pageerror",e=>t.errors.push(e.message));
  const $=id=>pc.locator("#"+id);
  const ready=p=>p.waitForFunction(()=>document.getElementById("version")?.textContent&&document.getElementById("opening").hidden);
  const top=()=>pc.evaluate(()=>({v:window.HUB_BUILD,token:window.MEADOW_TOKEN,mode:window.HUB_DESKTOP?.mode}));
  const api=(path,action,params={},token)=>pc.evaluate(async args=>{
    const res=await fetch(args.path,{method:"POST",headers:{"Content-Type":"application/json",
      "X-Meadow-Token":args.token??window.MEADOW_TOKEN},body:JSON.stringify({action:args.action,params:args.params})});
    return {status:res.status,...await res.json()};
  },{path,action,params,token});
  const home="/api/hub",sample="/demo/api/hub";
  const reach=async mode=>{
    await pc.waitForFunction(mode=>window.HUB_DESKTOP?.mode===mode,mode);
    await ready(pc);
  };
  const enter=async()=>{
    await $("tools-button").click();
    await pc.getByRole("button",{name:"Enter demo",exact:true}).click();
    await reach("demo");
  };
  const leave=async()=>{
    await $("tools-button").click();
    await pc.getByRole("button",{name:"Exit demo",exact:true}).click();
    await reach("home");
  };
  await pc.goto(t.brain.url+"hub");
  await ready(pc);
  await ready(linked);
  const before=await top();
  t.check("only the saved PC advertises entry",before.mode==="home"&&
    await linked.evaluate(()=>!window.HUB_DESKTOP&&document.getElementById("desktop-demo").hidden));
  const add=(path,text)=>api(path,"addItem",{text,requestId:"check-demo-12345678"});
  t.check("saved home accepts a fictional grocery",(await add(home,"lemons")).ok);
  await $("tools-button").click();
  await t.shot("home",pc);
  await $("dismiss").click();
  await pc.locator('#dock [data-open="request"]').click();
  await $("words").fill("Keep this draft");
  await $("tools-button").click();
  await $("desktop-demo").click();
  t.check("an unsent draft blocks entry and stays editable",await $("demo-note").isVisible()&&
    (await top()).mode==="home"&&await $("words").inputValue()==="Keep this draft");
  await $("tools-button").click();
  await $("words").fill("");
  const keep=await pc.evaluate(()=>{
    localStorage.setItem("hub.spoken","off");
    localStorage.setItem("hub.replyVoice","heart");
    localStorage.setItem("hub.calendar","google");
    return JSON.stringify(localStorage);
  });
  await enter();
  const demo=await top();
  t.check("the demo uses the same origin, installed build and a new credential",demo.v===before.v&&
    demo.token!==before.token&&pc.url()===t.brain.url+"demo/hub");
  const state=await api(sample,"home");
  t.check("a fresh home contains sample tasks, no real grocery, settings, AI or feedback",state.ok&&
    state.result.demo&&state.result.sample&&state.result.tasks.some(x=>x.text==="Pack the green towel")&&
    !JSON.stringify(state).includes("lemons")&&!state.result.setup&&!state.ask&&!state.feedback);
  t.check("the two page credentials cannot cross homes",(await api(home,"home")).status===403&&
    (await api(sample,"home",{},before.token)).status===410);
  t.check("a demo grocery stays in the demo",(await add(sample,"bananas")).ok&&
    JSON.stringify((await api(sample,"home")).result.shopping).includes("bananas"));
  t.check("a demo cannot pair, request ChatGPT or review feedback",
    !(await api(sample,"pairing")).ok&&!(await api(sample,"setAskAI",{enabled:true})).ok&&
    !(await api(sample,"feedbackList")).ok);
  const widget=await api(sample,"widgetExample",{example:"checklist"});
  t.check("the sample can preview an offline checklist",widget.result?.kind==="widgetDraft");
  await t.shot("painting",pc);
  await $("tools-button").click();
  t.check("More has a clear exit and no links to real settings or catalog",await $("desktop-demo").isVisible()&&
    await $("access").isHidden()&&await pc.locator('#tools a[href]:not([href^="/demo/"])').count()===0);
  await t.shot("demo",pc);
  await $("read-replies").click();
  t.check("demo speaker changes stay in this tab",await pc.evaluate(()=>JSON.stringify(localStorage))===keep);
  const [phone]=await Promise.all([ctx.waitForEvent("page"),pc.getByRole("link",{name:"Try Lee’s phone"}).click()]);
  phone.setDefaultTimeout(7000);
  await ready(phone);
  t.check("the sample phone cannot exit the PC demo",await phone.evaluate(async()=>{
    const response=await fetch("/demo/exit",{method:"POST",headers:{"X-Meadow-Token":window.MEADOW_TOKEN}});
    return response.status===403;
  }));
  const row=phone.locator("#tasks .task").filter({hasText:"Pack the green towel"});
  await row.getByRole("button",{name:"I’ll do it"}).click();
  await row.getByRole("button",{name:"Done",exact:true}).click();
  await phone.getByText(/^Recently finished/).waitFor();
  t.check("Lee can claim and complete the example on this wall", (await api(sample,"home")).result.tasks
    .some(x=>x.text==="Pack the green towel"&&x.status==="done"));
  await pc.bringToFront();
  await $("dismiss").click();
  await leave();
  const saved=await api(home,"home");
  t.check("exit returns directly to the saved home and its original list",pc.url()===t.brain.url+"hub"&&
    saved.ok&&!saved.result.demo&&JSON.stringify(saved).includes("lemons")&&!JSON.stringify(saved).includes("bananas"));
  await pc.waitForFunction(async token=>(await fetch("/demo/api/hub",{method:"POST",
    headers:{"X-Meadow-Token":token,"Content-Type":"application/json"},body:'{"action":"home","params":{}}'})).status===410,demo.token);
  await phone.bringToFront();
  await phone.evaluate(()=>dispatchEvent(new Event("online")));
  await phone.waitForURL("**/demo/ended");
  t.check("an old demo phone cannot become the saved home",await phone.getByText("This demo has ended").isVisible());
  await phone.close();
  await pc.bringToFront();
  await enter();
  const next=await api(sample,"home");
  t.check("re-entry resets both the task and the list",(await top()).token!==demo.token&&
    !JSON.stringify(next).includes("bananas")&&next.result.tasks.some(x=>x.text==="Pack the green towel"&&x.status==="open"));
  await pc.setViewportSize({width:360,height:680});
  await $("tools-button").click();
  await t.shot("narrow",pc);
  t.check("More still fits a narrow screen",await pc.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)&&
    await $("desktop-demo").isVisible());
  await $("desktop-demo").click();
  await reach("home");
  await pc.reload();
  await ready(pc);
  await enter();
  await pc.reload();
  await reach("demo");
  t.check("reloading the demo stays in the demo",!JSON.stringify(await api(sample,"home")).includes("lemons"));
  await t.brain.restart();
  await pc.evaluate(()=>window.dispatchEvent(new Event("online")));
  await pc.waitForURL("**/demo/ended");
  t.check("a restart never exposes the saved home to an old demo tab",await pc.getByText("This demo has ended").isVisible());
  await pc.getByRole("link",{name:"Start a fresh demo"}).click();
  await reach("demo");
  await leave();
});
