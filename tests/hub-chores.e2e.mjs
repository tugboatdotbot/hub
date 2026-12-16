// On the device that runs the home, edits still go through the grown-up
// check. This standalone home has no phone server or live automations.
import {runCheck} from "./harness.mjs";
await runCheck({id:"hub-chores",shots:"previews/v0.2/hub-chores",brain:{lan:false}},async t=>{
  await t.openWall();
  await t.setTime(10,45);
  const family=await t.call("test.family");
  const sam=family.find(x=>x.name==="Sam");
  await t.call("lock.setPin",{pin:"6081"});
  await t.call("lock.close");
  const p=await (await t.newContext({viewport:{width:1097,height:686},reducedMotion:"reduce"})).newPage();
  p.on("pageerror",e=>t.errors.push(e.message));
  p.setDefaultTimeout(7500);
  await p.goto(t.brain.url+"hub");
  const $=id=>p.locator("#"+id);
  const shell=p.frameLocator("#workspace iframe");
  const app=shell.frameLocator("#applet-frame");
  const at=s=>app.locator(s),back=shell.locator("#home"),pad=shell.locator("dialog.pinpad");
  const records=async kind=>(await t.call("records.list",{kind},{as:"applet:chores"})).records;
  const chores=p.getByRole("button",{name:"Chores",exact:true});
  const title="Water the plants", field=at("#f-title input");
  const tick=app.getByRole("checkbox",{name:/Water the plants/});
  await $("shop").waitFor();
  await p.locator('#dock [data-open="today"]').click();
  await chores.click();
  await at("#add").click();
  await field.fill(title);
  await at("#f-who button.who").getByText("Sam",{exact:true}).click();
  await at("#f-stars button").filter({hasText:"2"}).click();
  await t.shot("assign",p);
  t.check("the assignment and reward are visible together on a landscape tablet",await at("#edit").evaluate(el=>{
    const bounds=el.querySelector(".body").getBoundingClientRect();
    return ["#f-title input","#f-who button:last-child","#f-stars"].every(sel=>{
      const b=el.querySelector(sel).getBoundingClientRect();
      return b.top>=bounds.top-1&&b.bottom<=bounds.bottom+1;
    });
  }));
  await at("#f-save").click();
  await pad.waitFor();
  t.check("adding a chore waits for a grown-up on the home computer",!(await records("chore")).length);
  await p.keyboard.type("1111");
  await pad.locator(".error").filter({hasText:/\S/}).waitFor();
  t.check("wrong PIN writes nothing",!(await records("chore")).length);
  await p.keyboard.press("Escape");
  await pad.waitFor({state:"detached"});
  await at("#f-error").filter({hasText:/\S/}).waitFor();
  t.check("cancelling approval leaves the assignment and title intact",await field.inputValue()===title&&
    await at('#f-stars [aria-pressed="true"]').innerText().then(s=>s.includes("2")));
  await p.setViewportSize({width:840,height:320});
  await at("#f-save").click();
  await pad.waitFor();
  await t.shot("short-pin",p);
  t.check("the prompt fits short landscape and keeps focus in the number pad",await pad.evaluate(el=>
    el.contains(document.activeElement)&&el.scrollHeight<=el.clientHeight+1&&el.scrollWidth<=el.clientWidth+1));
  for(const digit of "6081")await pad.getByRole("button",{name:digit,exact:true}).click();
  await pad.waitFor({state:"detached"});
  await tick.waitFor();
  const saved=await records("chore");
  t.check("a single daily chore remembers who earns two stars",saved.length===1&&saved[0].data.title===title&&
    saved[0].data.who===sam.id&&saved[0].data.repeat.every==="day"&&saved[0].data.stars===2);
  await t.call("lock.close");
  await p.setViewportSize({width:686,height:1097});
  // The checkmark updates before the record is saved. Wait for the home to
  // publish this specific change before checking who received the stars.
  const before=(await t.state()).recordRevs?.chores?.done??0;
  await tick.click();
  await at(".tick-row.done").getByText(title,{exact:true}).waitFor();
  const published=await t.waitFor(rev=>(window.__shell.state().recordRevs?.chores?.done??0)>rev,before,5000);
  const done=await records("done");
  t.check("ticking a chore is open to the family and credits just the assigned person",
    published&&done.length===1&&done[0].data.by===sam.id&&done[0].data.stars===2&&await pad.isHidden());
  await t.shot("done",p);
  await back.click();
  await $("workspace").waitFor({state:"hidden"});
  await chores.click();
  await tick.waitFor();
  t.check("completed work survives reopening",await tick.getAttribute("aria-checked")==="true");
  await at("#tabs").getByText("All chores",{exact:true}).click();
  await at(".chore").getByText(title,{exact:true}).click();
  await at("#f-pause").click();
  await pad.waitFor();
  await p.keyboard.type("6081");
  await at(".chore.paused").waitFor();
  t.check("pausing after a lock needs a fresh approval",!!(await records("chore"))[0].data.paused);
  await at(".chore.paused").click();
  await at("#f-remove").click();
  await shell.locator("#undo-btn").waitFor();
  await shell.locator("#undo-btn").click();
  await at(".chore.paused").waitFor();
  t.check("remove and Undo keep the same chore and its history",(await records("chore"))[0].id===saved[0].id&&
    (await records("done")).length===1);
});
