// Set up a reward, add people through Settings, earn stars in Chores,
// finish with a manual gift and redeem once. Only a local disposable home.
import { runCheck } from "./harness.mjs";
await runCheck({id:"hub-stars",shots:"previews/v0.2/hub-stars",brain:{lan:true,args:["--secure"]}},async t=>{
  await t.openWall();
  await t.setTime(14,15);
  const p=await (await t.newContext({viewport:{width:1097,height:686},reducedMotion:"reduce"})).newPage();
  p.on("pageerror",e=>t.errors.push(e.message));
  p.setDefaultTimeout(9500);
  await p.goto(t.brain.url+"hub");
  const $=id=>p.locator("#"+id);
  const shell=p.frameLocator("#workspace iframe"),app=shell.frameLocator("#applet-frame");
  const at=css=>app.locator(css), back=shell.locator("#home"), pad=shell.locator("dialog.pinpad");
  const go=name=>p.getByRole("button",{name,exact:true}).click();
  const button=name=>app.getByRole("button",{name,exact:true});
  const records=async kind=>(await t.call("records.list",{kind},{as:"applet:stars"})).records;
  const tab=name=>app.getByRole("tab",{name,exact:true}).click();
  const action=name=>at("#sheet .actions").getByRole("button",{name,exact:true});
  const input=at("#sheet input");
  const approve=async()=>{
    await pad.waitFor();
    await p.keyboard.type("6039");
    await pad.waitFor({state:"detached"});
  };
  await $("later").click();
  await p.locator('#dock [data-open="today"]').click();
  await go("Stars");
  await $("starSetup").waitFor();
  t.check("an empty home offers people setup and can plan rewards first",
    await $("starSetup").locator("a").getAttribute("href")==="/settings#people-title"&&await $("plan-rewards").isVisible());
  await t.shot("start",p);
  await $("plan-rewards").click();
  await button("Add reward").click();
  await input.fill("Choose a movie");
  await button("5").click();
  await action("Add").click();
  await at(".reward-row").getByText("Choose a movie").waitFor();
  await tab("Stars");
  t.check("no gift can be given to an empty home",await button("Give stars").count()===0);
  await back.click();
  await $("workspace").waitFor({state:"hidden"});
  await $("starSetup").locator("a").click();
  await p.waitForURL("**/settings#people-title");
  await p.waitForFunction(()=>document.querySelector("#town").value);
  for(const [name,kind] of [["Rowan","adult"],["Jo","child"]]){
    await $("add-person").click();
    await $("people").locator("input.name").last().fill(name);
    await $("people").getByLabel("Adult or child").last().selectOption(kind);
  }
  await $("save").click();
  await $("msg").filter({hasText:/Saved/}).waitFor();
  await p.locator('a[href="/hub"]').click();
  await p.locator('#dock [data-open="today"]').click();
  await go("Chores");
  await at("#add").click();
  await at("#f-title input").fill("Bring in the mail");
  await at("#f-who button.who").getByText("Jo",{exact:true}).click();
  await at("#f-stars button").filter({hasText:"2"}).click();
  await at("#f-save").click();
  await app.getByRole("checkbox",{name:/Bring in the mail/}).click();
  await at(".tick-row.done").getByText("Bring in the mail").waitFor();
  await back.click();
  await $("workspace").waitFor({state:"hidden"});
  await t.call("lock.setPin",{pin:"6039"});
  await t.call("lock.close");
  await go("Stars");
  const person=at("section.panel").filter({hasText:"Jo"});
  await person.getByText("2 of 5").waitFor();
  t.check("the real Settings and Chores flow credits the child",await at("section.panel").count()===1);
  await t.shot("progress",p);
  await tab("Rewards");
  await at(".reward-row").click();
  await input.fill("Movie night");
  await action("Save").click();
  await pad.waitFor();
  await pad.locator(".pinpad-cancel").click();
  await at("#sheet .error").filter({hasText:/\S/}).waitFor();
  t.check("a cancelled PIN preserves the edit and leaves the reward unchanged",await input.inputValue()==="Movie night"
    &&(await records("reward"))[0].data.title==="Choose a movie");
  await action("Save").click();
  await approve();
  await at(".reward-row").getByText("Movie night").waitFor();
  await tab("Stars");
  await t.call("lock.close");
  await p.setViewportSize({width:686,height:1097});
  await button("Give stars").click();
  await button("3 stars").click();
  await input.fill("Helped with groceries");
  await input.blur();
  await t.shot("give",p);
  await action("Give stars").click();
  await pad.waitFor();
  await p.keyboard.press("Escape");
  await at("#sheet .error").filter({hasText:/\S/}).waitFor();
  t.check("cancelling a gift keeps the reason and gives no stars",
    await input.inputValue()==="Helped with groceries"&&(await records("gift")).length===0);

  // Lose the acknowledgment after Hub accepted the gift. Repeat the same
  // submission. The total must stay at five, even if another view refreshed.
  const dropped=async route=>{
    const req=route.request().postDataJSON();
    if(req?.method!=="records.add"||req.params.kind!=="gift")return route.continue();
    const response=await route.fetch();
    if(!response.ok())return route.fulfill({response});
    await route.fulfill({status:503,json:{ok:false,error:"Gift response unavailable."}});
  };
  await p.route("**/api/call",dropped);
  await action("Give stars").click();
  await approve();
  await at("#sheet .error").getByText(/response unavailable/).waitFor();
  await p.unroute("**/api/call",dropped);
  await action("Give stars").click();
  await at("#sheet dialog").waitFor({state:"hidden"});
  await button("Give reward").waitFor();
  t.check("a lost answer and a retry credit the same gift only once",
    (await records("gift")).length===1&&await person.getAttribute("aria-label")==="Jo: 5 stars");
  await t.call("lock.close");
  await button("Give reward").click();
  await pad.waitFor();
  t.check("giving a reward needs adult approval after relocking",!(await records("spent")).length);
  await approve();
  await person.getByText("0 of 5").waitFor();
  await shell.locator("#undo-text").getByText(/Movie night given/).waitFor();
  await shell.locator("#undo-btn").click();
  await button("Give reward").waitFor();
  t.check("undo puts the stars back",!(await records("spent")).length&&await person.getAttribute("aria-label")==="Jo: 5 stars");
  await button("See what happened").click();
  await at("#sheet .history-list").waitFor();
  t.check("the history contains the chore credit and the one gift",await at(".history-list li").count()===2&&
    /Helped with groceries/.test(await at(".history-list").innerText()));
  await t.shot("history",p);
});
