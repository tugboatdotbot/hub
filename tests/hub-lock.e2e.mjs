// One local wall, a second local tab and a separately paired display.
// Only disposable people and a made-up PIN. No physical screen is needed.
import {runCheck} from "./harness.mjs";
await runCheck({id:"hub-lock",shots:"previews/v0.2/hub-lock",brain:{lan:true}},async t=>{
  await t.openWall();
  await t.setTime(13,15);
  await t.call("test.family");
  const linked=await t.openPhone();
  const tab=async options=>{
    const page=await (await t.newContext({viewport:{width:1097,height:686},reducedMotion:"reduce",...options})).newPage();
    page.on("pageerror",e=>t.errors.push(e.message));
    page.setDefaultTimeout(7500);
    return page;
  };
  const p=await tab();
  const $=id=>p.locator("#"+id);
  const pad=p.locator("dialog.pinpad");
  const enter=async page=>{
    await page.locator("dialog.pinpad").waitFor();
    await page.keyboard.type("6158");
    await page.locator("dialog.pinpad").waitFor({state:"detached"});
  };
  const home=async page=>{
    const poll=page.waitForResponse(r=>r.url().endsWith("/api/hub")&&r.request().postDataJSON()?.action==="home");
    await page.evaluate(()=>window.dispatchEvent(new Event("online")));
    return (await (await poll).json()).result;
  };
  await p.goto(t.brain.url+"hub");
  await $("tools-button").click();
  t.check("no permanent control when a PIN isn’t set",await $("lock-now").isHidden());
  await t.call("lock.setPin",{pin:"6158"});
  await $("access").click();
  await pad.waitFor();
  for(const [width,height] of [[1097,686],[650,320],[320,568]]){
    await p.setViewportSize({width,height});
    const fits=await pad.evaluate(d=>{
      const buttons=[...d.querySelectorAll("button,.dots,h2")];
      return d.matches(":modal")&&d.contains(document.activeElement)&&buttons.length===15&&buttons.every(b=>{
        const r=b.getBoundingClientRect();
        return r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1&&(!b.matches("button")||r.height>=44);
      });
    });
    t.check("Access keeps focus and every key in reach at "+width+" × "+height,fits);
    if(width===650)await t.shot("short",p);
  }
  await p.keyboard.press("Escape");
  await pad.waitFor({state:"detached"});
  t.check("Escape dismisses just the PIN and returns focus to Access",await $("access").evaluate(b=>document.activeElement===b)
    &&await $("tools").isVisible()&&await $("sheet").isHidden());
  await p.setViewportSize({width:1097,height:686});

  await $("access").click();
  await pad.waitFor();
  await p.keyboard.type("61");
  await p.evaluate(()=>{
    Object.defineProperty(document,"hidden",{value:true,configurable:true});
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  t.check("leaving the tab discards a partial PIN",await pad.count()===0&&!(await home(p)).setup.unlocked);

  // Cancel between acceptance and delivery. A late approval may not
  // silently leave the next person with grown-up access.
  let release;
  const paused=new Promise(r=>release=r);
  const intercept=async route=>{
    if(route.request().postDataJSON()?.method!=="lock.unlock")return route.continue();
    const response=await route.fetch();
    await p.evaluate(()=>{window.accepted=true;});
    await paused;
    await route.fulfill({response});
  };
  await p.route("**/api/call",intercept);
  await $("access").click();
  await pad.waitFor();
  await p.keyboard.type("6158");
  await p.waitForFunction(()=>window.accepted);
  const closed=p.waitForResponse(r=>r.url().endsWith("/api/call")&&r.request().postDataJSON()?.method==="lock.close");
  await pad.locator(".pinpad-cancel").click();
  release();
  await closed;
  await p.unroute("**/api/call",intercept);
  t.check("a late approval after Cancel is closed again",!(await home(p)).setup.unlocked&&await $("sheet").isHidden());
  await $("access").click();
  await enter(p);
  await $("sheet").waitFor();
  await $("close").click();
  await $("tools").locator("#lock-now").waitFor();
  t.check("More offers Lock now when a grown-up finishes",await $("grown-ups").isVisible());
  await $("dismiss").click();
  await $("messages").locator("#lock-now").waitFor();
  await $("reply").waitFor({state:"hidden"});
  await t.shot("painting",p);
  await linked.goto(t.brain.phoneUrl+"hub");
  await linked.locator("#tools-button").click();
  t.check("a linked screen gets no host lock state",!("setup" in await home(linked))&&await linked.locator("#grown-ups").isHidden());

  const other=await tab({userAgent:"HubPainting/1"});
  await other.goto(t.brain.url+"hub#access");
  await other.locator("#sheet .senders").waitFor();
  const fail=route=>route.request().postDataJSON()?.method==="lock.close"?route.abort():route.continue();
  await p.route("**/api/call",fail);
  await $("lock-now").click();
  await $("reply").filter({hasText:/confirm the lock/}).waitFor();
  t.check("no false success on a failed lock",await $("lock-now").isVisible()&&(await home(p)).setup.unlocked);
  await p.unroute("**/api/call",fail);
  await $("lock-now").click();
  await $("reply").filter({hasText:/access locked/}).waitFor();
  await $("lock-now").waitFor({state:"hidden"});
  await home(other);
  await other.locator("#sheet").waitFor({state:"hidden"});
  t.check("Lock now closes Access in the other local tab on refresh",!(await home(p)).setup.unlocked&&
    await other.locator("#access").isVisible());
  await other.locator("#access").click();
  await enter(other);
  await other.locator("#sheet .senders").waitFor();
  await t.advance(301000);
  await home(other);
  await other.locator("#sheet").waitFor({state:"hidden"});
  t.check("the five minute expiry also hides open owner controls",await other.locator("#lock-now").isHidden());

  // System Back with a keypad over an editable task must not discard it.
  await other.locator("#dismiss").click();
  await other.locator('#dock [data-open="today"]').click();
  await other.locator("#open-jobs").click();
  const field=other.locator("#task");
  await field.fill("Water the plants");
  await field.press("Enter");
  const row=other.locator("#tasks .task").filter({hasText:"Water the plants"});
  await row.getByRole("button",{name:"Edit"}).click();
  const title=other.getByLabel("Task title");
  await title.fill("Water the basil");
  const save=other.getByRole("button",{name:"Save changes"});
  await save.click();
  await other.locator("dialog.pinpad").waitFor();
  await other.evaluate(()=>window.hubScreen.back());
  await other.locator("dialog.pinpad").waitFor({state:"detached"});
  t.check("system Back keeps the parent dialog and the unsaved title",
    await title.isVisible()&&await title.inputValue()==="Water the basil"&&await row.isVisible());
  await save.click();
  await enter(other);
  await other.locator("#tasks .task").getByText("Water the basil").waitFor();
  await other.locator("#dismiss").click();
  await other.locator("#lock-now").click();
  await other.locator("#lock-now").waitFor({state:"hidden"});
  t.check("a protected edit can be approved and locked from the painting",!(await home(other)).setup.unlocked);

  await $("tools-button").click();
  await $("access").click();
  await enter(p);
  await $("close").click();
  await $("tools").locator("#lock-now").click();
  await $("lock-now").waitFor({state:"hidden"});
  t.check("locking from More returns keyboard focus to Access",await $("access").evaluate(b=>document.activeElement===b));
  await $("up").click();
  await $("open-jobs").click();
  await $("tasks").getByRole("button",{name:"Done",exact:true}).click();
  await enter(p);
  const undo=$("reply").getByRole("button",{name:"Undo",exact:true});
  await undo.waitFor();
  await $("dismiss").click();
  await $("lock-now").click();
  await $("lock-now").waitFor({state:"hidden"});
  await $("reply").getByText(/Task finished/).waitFor();
  await undo.click();
  await pad.waitFor();
  t.check("a pending Undo stays available and asks for fresh approval",await $("finished").evaluate(n=>!n.hidden));
  await enter(p);
  await $("reply").getByText(/Task reopened/).waitFor();
});
