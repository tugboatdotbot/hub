// One host, no phone. Keep the classic wall active to check that editors
// update shared records without stealing a second screen's navigation.
import {runCheck} from "./harness.mjs";
await runCheck({id:"hub-meals",shots:"previews/v0.2/hub-meals",brain:{lan:false}},async t=>{
  await t.openWall();
  await t.setTime(11,30);
  await t.call("wall.focus",{applet:"meals"});
  const other=t.wall.frameLocator("#applet-frame");
  await other.locator(".tonight").waitFor();

  const p=await (await t.newContext({viewport:{width:1097,height:686},reducedMotion:"reduce"})).newPage();
  p.on("pageerror",e=>t.errors.push(e.message));
  p.setDefaultTimeout(9000);
  await p.goto(t.brain.url+"hub");
  const $=id=>p.locator("#"+id);
  const meals=p.getByRole("button",{name:"Meals",exact:true});
  const shell=p.frameLocator("#workspace iframe");
  const app=shell.frameLocator("#applet-frame");
  const at=s=>app.locator(s);
  const field=at("#field input"),back=shell.locator("#home");
  const tonight=at(".tonight"),tomorrow=at(".day").nth(1);
  const go=async()=>{
    await meals.click();
    await at("html[data-ready]").waitFor();
  };
  await $("shop").waitFor();
  if(await $("later").isVisible())await $("later").click();
  await p.locator('#dock [data-open="today"]').click();
  await go();
  t.check("the home offers a seven-day plan and a keyboard without linking",
    await at(".day").count()===7&&await field.isVisible()&&!/on a phone/i.test(await at("body").innerText()));
  await t.shot("empty",p);
  await field.fill("Curry");
  await tonight.click();
  await at("#pick input").waitFor();
  t.check("a meal draft outside the plan stays separate",await field.inputValue()==="");
  await field.fill("Bean tacos");
  await shell.getByRole("button",{name:"Back to Meals"}).click();
  await at("#field-home input").waitFor();
  t.check("Back closes the day first and restores the other draft",await field.inputValue()==="Curry");
  await at("#meal-submit").click();
  await at("#added").waitFor();
  await tonight.click();
  await at("#pick input").waitFor();
  t.check("the day keeps its own draft and offers the newly added meal",
    await field.inputValue()==="Bean tacos"&&await at("#pick .chips").getByText("Curry").isVisible());
  await field.blur();
  await t.shot("plan",p);

  // A typed dinner requires two writes. Hold the first answer until Back.
  const matches=(request,kind)=>request.url().endsWith("/api/call")&&
    request.postDataJSON()?.method==="records.add"&&request.postDataJSON().params.kind===kind;
  let release;
  const wait=new Promise(resolve=>{release=resolve;});
  const slow=async route=>{
    if(matches(route.request(),"meal"))await wait;
    await route.continue();
  };
  await p.route("**/api/call",slow);
  try{
    await Promise.all([p.waitForRequest(r=>matches(r,"meal")),at("#meal-submit").click()]);
    await shell.getByRole("button",{name:"Back to Today"}).click();
    await shell.getByRole("button",{name:"Saving…"}).waitFor();
    t.check("wait for the meal and its plan before removing the editor",await $("workspace").isVisible());
  }finally{release();}
  await $("workspace").waitFor({state:"hidden"});
  await p.unroute("**/api/call",slow);
  await other.locator(".tonight").getByText("Bean tacos").waitFor();
  t.check("the other wall follows the new dinner and keeps its own layout",
    !await other.locator("#field input").count()&&await meals.evaluate(el=>document.activeElement===el));
  await p.setViewportSize({width:686,height:1097});
  await go();
  t.check("the chosen dinner survives reopening",/Bean tacos/.test(await tonight.innerText()));
  await t.shot("week",p);

  // Save the new meal but refuse the plan. A retry should reuse that meal.
  let additions=0;
  const failed=async route=>{
    if(matches(route.request(),"meal"))additions++;
    if(matches(route.request(),"dinner"))return route.fulfill({status:503,json:{ok:false,error:"Meal saved. Check the day."}});
    await route.continue();
  };
  await p.route("**/api/call",failed);
  await tomorrow.click();
  await field.fill("Miso soup");
  await field.press("Enter");
  await at("#wrong").getByText(/Check the day/).waitFor();
  await tomorrow.getByText("Nothing planned").waitFor();
  await tomorrow.click();
  await at("#pick input").waitFor();
  t.check("a failed plan returns its draft to the right day",await field.inputValue()==="Miso soup"&&additions===1);
  await p.unroute("**/api/call",failed);
  await field.press("Enter");
  await other.locator(".day").nth(1).getByText("Miso soup").waitFor();
  await tomorrow.click();
  await at("#pick .chips").waitFor();
  t.check("retry keeps just one copy of the meal",await at("#pick .chips").getByText("Miso soup",{exact:true}).count()===1);
  await at("#pick").getByRole("button",{name:"Clear tomorrow"}).click();
  await other.locator(".day").nth(1).getByText("Nothing planned").waitFor();
  await shell.locator("#undo-btn").click();
  await other.locator(".day").nth(1).getByText("Miso soup").waitFor();
  await tomorrow.getByText("Miso soup").waitFor();
  t.check("clear and undo work on both screens",/Miso soup/.test(await tomorrow.innerText()));
  await at("#edit").click();
  await app.getByRole("button",{name:"Rename Bean tacos"}).click();
  await at("#rename input").fill("Veggie tacos");
  await app.getByRole("button",{name:"Save",exact:true}).click();
  await app.getByRole("button",{name:"Done",exact:true}).click();
  await other.locator(".tonight").getByText("Veggie tacos").waitFor();
  await p.setViewportSize({width:840,height:320});
  await tonight.click();
  await at("#pick input").waitFor();
  await field.fill("Lunch");
  await at("#meal-submit").scrollIntoViewIfNeeded();
  const add=await at("#meal-submit").boundingBox(), cancel=await at("#pick").getByText("Cancel").boundingBox();
  const home=await back.boundingBox();
  const whole=await at("#meal-submit").evaluate(el=>{
    const b=el.getBoundingClientRect(),view=el.closest(".body").getBoundingClientRect();
    return b.top>=view.top-1&&b.bottom<=view.bottom+1;
  });
  t.check("short landscape leaves room for Plan, Cancel and Back",
    whole&&add&&cancel&&home&&add.height>=44&&add.y>=0&&add.y+add.height<=cancel.y+1&&cancel.y+cancel.height<=home.y+1,
    JSON.stringify({add,cancel,home}));
  await t.shot("short",p);
  await back.click();
  await shell.getByRole("button",{name:"Back to Today"}).click();
  await $("workspace").waitFor({state:"hidden"});
  await go();
  t.check("renaming is saved and cancelling does not plan the draft",/Veggie tacos/.test(await tonight.innerText()));
});
