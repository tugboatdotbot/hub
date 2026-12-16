// Shared household controls. The encrypted transport is checked separately
// in private-link.test.ts. Here we exercise the PC and paired web views.
import {runCheck} from "./harness.mjs";

await runCheck({id:"household-screen",shots:"previews/v0.2/household-screen",brain:{lan:true}},async t=>{
  await t.openWall();
  await t.setTime(11,30);
  await t.call("test.family");
  const linked=await t.openPhone();
  const host=await (await t.newContext({viewport:{width:390,height:740},reducedMotion:"reduce"})).newPage();
  for(const p of [host,linked])p.setDefaultTimeout(9000);
  await Promise.all([host.goto(t.brain.url+"hub"),linked.goto(t.brain.phoneUrl+"hub")]);
  const hit=(p,id)=>p.locator("#"+id).click();
  const select=(p,name)=>p.getByRole("button",{name,exact:true}).click();
  const poll=p=>p.evaluate(()=>window.dispatchEvent(new Event("online")));
  await select(host,"Today");
  await hit(host,"open-jobs");
  await host.locator("#task").fill("Water the thyme");
  await host.locator("#task").press("Enter");
  const task=host.locator("#tasks .task").filter({hasText:"Water the thyme"});
  await task.waitFor();
  await t.call("lock.setPin",{pin:"4821"});
  await t.call("lock.close");
  await select(task,"Done");
  await host.locator(".pinpad-cancel").click();
  await host.locator(".pinpad").waitFor({state:"hidden"});
  t.check("canceling the PIN leaves the job open",await task.isVisible()&&await host.locator("#finished").isHidden());
  await select(task,"Done");
  const pin=async digits=>{
    for(const digit of digits)await host.locator(".pinpad .key").filter({hasText:new RegExp("^"+digit+"$")}).click();
  };
  await pin("1111");
  await host.locator(".pinpad .error").filter({hasText:/not/i}).waitFor();
  t.check("a wrong PIN cannot mark a task done",await task.isVisible());
  await pin("4821");
  await host.locator("#finished").waitFor();
  t.check("the correct PIN completes only the selected job",await host.locator("#history").getByText("Water the thyme").count()===1);
  await t.call("notes.post",{text:"Keys by the door",strokes:[{w:.01,pts:[[.2,.1],[.4,.3]]}]},{as:"applet:note"});
  await poll(host);
  await select(linked,"Today");
  t.check("the shared screen starts without notes",await linked.locator("#open-notes").isHidden());
  await hit(host,"tools-button");
  await hit(host,"access");
  await select(host,"Show notes");
  const toggled=host.getByRole("button",{name:"Hide notes",exact:true});
  await toggled.waitFor();
  t.check("changing a permission keeps that screen and its new setting within reach",await toggled.evaluate(b=>{
    const r=b.getBoundingClientRect();
    return document.activeElement===b&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  }));
  await host.getByRole("button",{name:"Hide notes"}).waitFor();
  await poll(linked);
  await hit(linked,"open-notes");
  await linked.locator("#notes svg path").waitFor({state:"attached"});
  t.check("an approved shared screen can read text and drawings without a completion control",
    await linked.locator("#notes").getByText("Keys by the door").isVisible()&&await linked.locator("#notes button").count()===0);
  await select(host,"Hide notes");
  await host.getByRole("button",{name:"Show notes"}).waitFor();
  await poll(linked);
  await linked.locator("#today").waitFor();
  t.check("revocation clears the note and its drawing without reloading",await linked.locator("#notes").innerHTML()===""&&
    await linked.locator("#open-notes").isHidden()&&await linked.locator("#note-alert").textContent()==="");
  await select(host,"Allow calendar additions");
  await host.getByRole("button",{name:"Stop calendar access"}).waitFor();
  await poll(linked);
  await hit(linked,"open-agenda");
  await hit(linked,"new-event");
  await linked.getByLabel("Event title").fill("Community picnic");
  await linked.evaluate(()=>{
    Object.defineProperty(document,"hidden",{configurable:true,value:true});
    document.dispatchEvent(new Event("visibilitychange"));
  });
  t.check("a hidden screen pauses a draft until access is checked again",await linked.locator("#sheet[open] .appointment[hidden][inert]").count()===1);
  await linked.evaluate(()=>{
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await linked.getByLabel("Event title").waitFor();
  t.check("the linked draft returns after rechecking permission",await linked.getByLabel("Event title").inputValue()==="Community picnic");
  await select(host,"Stop calendar access");
  await host.getByRole("button",{name:"Allow calendar additions"}).waitFor();
  await poll(linked);
  await linked.locator("#sheet").waitFor({state:"hidden"});
  await linked.locator(".appointment").waitFor({state:"detached"});
  t.check("revoking a live calendar grant removes the unsaved review",await linked.locator("#events").getByText("Community picnic").count()===0);
  await select(host,"Share shopping list");
  await host.getByRole("button",{name:"Hide shopping list"}).waitFor();
  await poll(linked);
  await hit(linked,"shop");
  const grocery=linked.locator("#grocery");
  await grocery.fill("Green beans");
  let down=true,adds=0;
  await linked.route("**/api/hub",async route=>{
    const {action}=route.request().postDataJSON();
    if(action==="home"&&down)return route.abort();
    if(action==="addItem"){
      // Hub committed the operation, but the reply never reached this device.
      adds++;
      await route.fetch();
      return route.abort();
    }
    return route.continue();
  });
  await poll(linked);
  await linked.locator("#offline").waitFor();
  t.check("a disconnected shopping screen hides its draft",await grocery.isHidden());
  down=false;
  await poll(linked);
  await grocery.waitFor();
  t.check("reconnection restores the draft without submitting it",await grocery.inputValue()==="Green beans"&&adds===0);
  await grocery.press("Enter");
  await linked.locator("#basket").getByText("Green beans",{exact:true}).waitFor();
  await linked.waitForFunction(()=>document.querySelector("#grocery").value==="");
  t.check("a confirmed receipt clears the matching item without sending it twice",
    adds===1&&await linked.locator("#basket").getByText("Green beans",{exact:true}).count()===1);
  await grocery.fill("Ginger");
  await select(host,"Hide shopping list");
  await host.getByRole("button",{name:"Share shopping list"}).waitFor();
  await poll(linked);
  await linked.locator("#shop").waitFor({state:"hidden"});
  t.check("removing list permission discards the draft and the previous list",
    await grocery.inputValue()===""&&await linked.locator("#basket").textContent()==="");
  t.check("permissions fit on a narrow computer screen",await host.locator("#sheet").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
});
