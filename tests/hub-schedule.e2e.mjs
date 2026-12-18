// Use local templates, the real preview API and a fictional clock.
import {runCheck} from "./harness.mjs";

await runCheck({id:"hub-schedule",shots:"previews/v0.2/hub-schedule",brain:{lan:false,weather:false}},async t=>{
  await t.openWall();
  // Don't jump several days while a background applet is sending today's
  // expiry time to the test home (the same clock guard as the chores test).
  await t.waitFor(()=>{
    if(window.__shell.host().unseen){window.quietSince=0;return false;}
    window.quietSince ||= performance.now();
    return performance.now()-window.quietSince>300;
  });
  const today=new Date((await t.state()).now).getDay();
  await t.setTime(16,28,(2-today+7)%7);
  const ctx=await t.newContext({viewport:{width:340,height:740},hasTouch:true});
  const page=await ctx.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror",e=>t.errors.push(e.message));
  await page.addInitScript(()=>localStorage.setItem("hub.welcome","later"));
  const requests=[],edits=[];
  page.on("request",r=>{
    if(!r.url().endsWith("/api/hub"))return;
    const {action,params}=r.postDataJSON();
    if(action!=="home")requests.push(action);
    if(action==="changeWidget")edits.push(params);
  });
  await page.goto(t.brain.url+"hub");
  const draft=page.locator("#widget-draft"),editor=page.locator("#widget-editor");
  const switcher=editor.getByRole("checkbox",{name:"Schedule a reminder"});
  const time=editor.getByLabel("Time",{exact:true}),plan=draft.locator(".widget-placement");
  const button=name=>page.getByRole("button",{name,exact:true});
  const tap=name=>button(name).tap();
  const open=async name=>{
    await page.locator('#dock [data-open="today"]').tap();
    await page.locator("#open-widgets").tap();
    await tap(name);
    await tap("Edit details");
  };
  const painting=page.locator("#wall-widget");
  const refresh=async()=>{
    const home=page.waitForResponse(r=>r.url().endsWith("/api/hub")&&r.request().postDataJSON().action==="home");
    await page.evaluate(()=>window.dispatchEvent(new Event("online")));
    await (await home).finished();
  };
  await open("New checklist");
  t.check("local examples start unscheduled",!await switcher.isChecked()&&await time.isHidden());
  await switcher.check();
  await tap("Update preview");
  t.check("adding a reminder requires a chosen time",await time.isVisible()&&
    await time.evaluate(n=>n.validity.valueMissing)&&!edits.length);
  await editor.getByLabel("Widget name").fill("Swim night");
  await editor.getByLabel(/Items/).fill("Towel\nBottle");
  await time.fill("16:30");
  for(const day of ["Sunday","Monday","Wednesday","Friday","Saturday","Thursday"])await tap(day);
  t.check("at least one day stays selected",await button("Tuesday").isDisabled());
  await tap("Thursday");
  await switcher.uncheck();
  await switcher.check();
  await button("Update preview").scrollIntoViewIfNeeded();
  t.check("a switch back retains time and weekdays on a narrow screen",await time.inputValue()==="16:30"&&
    await editor.getByText(/2 days a week/).isVisible()&&await editor.locator('[aria-pressed=true]').count()===2&&
    await page.locator("#content").evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  await t.shot("days",page);
  await tap("Update preview");
  await plan.getByText("Tue, Thu at 4:30 PM").waitFor();
  t.check("explicit request previews the chosen days, silent reminder and time limit",
    edits[0].schedule===true&&edits[0].time==="16:30"&&edits[0].days.join()==="2,4"&&
    /painting.*hour.*No sound/.test(await plan.textContent())&&!(await t.state()).library.cards.length);
  await tap("Edit details");
  await switcher.uncheck();
  await tap("Cancel edits");
  t.check("cancel keeps the original reminder",await plan.getByText("Tue, Thu at 4:30 PM").isVisible()&&edits.length===1);
  await tap("Edit details");
  await time.fill("16:31");
  await tap("Update preview");
  await plan.getByText("Tue, Thu at 4:31 PM").waitFor();
  t.check("an existing clock edit preserves the trigger and items",
    !("schedule" in edits[1])&&edits[1].days.join()==="2,4"&&edits[1].items.join()==="Towel,Bottle");
  await tap("Install widget");
  await page.locator("#widgets").getByRole("heading",{name:"Swim night"}).waitFor();
  await page.reload();
  await page.locator("#dock").waitFor();
  t.check("a future reminder installs without a pin",await painting.isHidden()&&!await page.evaluate(()=>localStorage.getItem("hub.widgetDisplay.v1")));
  await t.advance(3*60000);
  await refresh();
  await painting.getByText("Swim night",{exact:true}).waitFor();
  t.check("on Tuesday the scheduled card appears without tasks or a timer",
    !/Towel|Bottle/.test(await painting.textContent())&&await page.locator("#timers").isHidden());
  await t.shot("due",page);
  await t.advance(60*60000);
  await refresh();
  await painting.waitFor({state:"hidden"});
  t.check("after one hour the reminder leaves the painting",await painting.isHidden());
  await page.setViewportSize({width:1097,height:686});
  await open("New counter");
  await switcher.check();
  await time.fill("00:00");
  await t.shot("counter",page);
  await tap("Update preview");
  await plan.getByText("Every day at 12:00 AM").waitFor();
  await tap("Edit details");
  await switcher.uncheck();
  await tap("Update preview");
  await plan.getByText(/Pin on this screen/).waitFor();
  const off=edits.at(-1);
  t.check("removing a counter schedule sends no stale time or days",off.schedule===false&&!("days" in off)&&!("time" in off));
  await tap("Undo change");
  await plan.getByText("Every day at 12:00 AM").waitFor();
  await tap("Discard");
  await draft.waitFor({state:"hidden"});
  t.check("undo and discard stay local without installing a second widget or sending an idea",
    (await t.state()).library.cards.length===1&&requests.filter(a=>a==="installWidget").length===1&&
    requests.every(a=>["widgetExample","changeWidget","installWidget"].includes(a)));
  t.check("no page exceptions",!t.errors.length,t.errors.join(" "));
});
