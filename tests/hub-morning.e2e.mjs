// Only the stale forecast response is substituted. The real Hub clock,
// visibility rules, preference, calendar privacy and time boundaries run here.
import {runCheck} from "./harness.mjs";
await runCheck({id:"hub-morning",shots:"previews/v0.2/hub-morning",brain:{lan:true,weather:"rain",args:["--calendar-sample"]}},async t=>{
  const wall=await t.openWall();
  await t.setTime(5,57);
  await t.call("test.family");
  await t.call("test.calendars",{add:true});
  await wall.waitForFunction(()=>window.__shell.state().slices.calendar.calendars.length===3);
  const p=await (await t.newContext({viewport:{width:1097,height:686},reducedMotion:"reduce"})).newPage();
  p.setDefaultTimeout(14000);
  p.on("pageerror",e=>t.errors.push(e.message));
  let stale=false;
  await p.route("**/api/hub",async route=>{
    if(!stale||route.request().postDataJSON().action!=="home")return route.continue();
    const response=await route.fetch();
    const json=await response.json();
    json.result.weather={title:"Rain likely now",detail:"Now 8°C · Light rain",asOf:json.result.t-6000000,stale:true};
    return route.fulfill({response,json});
  });
  const refresh=async()=>{
    const reply=p.waitForResponse(r=>r.url().endsWith("/api/hub")&&r.request().postDataJSON().action==="home"&&r.ok());
    await p.evaluate(()=>window.dispatchEvent(new Event("online")));
    const d=(await (await reply).json()).result;
    const clock=new Date(d.t).toLocaleTimeString("en-US",{timeZone:d.zone,hour:"numeric",minute:"2-digit"});
    await p.waitForFunction(h=>document.querySelector("#clock").innerText.includes(h),clock.split(/\s+/)[0]);
    return d;
  };
  const time=async(h,m)=>{await t.setTime(h,m);return refresh();};
  const brief=p.locator("#moment"),glance=p.locator("#glance");
  await p.goto(t.brain.url+"hub");
  await p.locator("#clock").waitFor();
  await p.locator("#tools-button").click();
  await p.locator("#access").click();
  await p.getByRole("button",{name:"Turn on",exact:true}).click();
  await p.getByText("Enabled on walls").waitFor();
  await p.locator("#close").click();await p.locator("#dismiss").click();
  const early=await refresh();
  t.check("before six the opt-in brief stays hidden",early.morning&&await brief.isHidden());
  await t.shot("early",p);
  const am=await time(7,41);
  await brief.waitFor();
  t.check("a shared next event appears once in the morning",!!(await brief.innerText())&&!/standup/i.test(await brief.innerText())&&!am.light.quiet);
  await t.shot("early-brief",p);
  await brief.click();
  await p.locator("#agenda").waitFor();
  await p.locator("#dismiss").click();
  await refresh();
  t.check("after returning to the painting the same brief stays dismissed",await brief.isHidden());
  await p.reload();
  await p.locator("#clock").waitFor();
  t.check("the same brief stays dismissed after refresh",await brief.isHidden());
  await time(9,30);
  // Simulate a second screen with no morning history at the 9:30 cutoff.
  await p.evaluate(()=>localStorage.removeItem("hub.morning.day"));
  await refresh();
  t.check("a screen opened at 9:30 stays quiet",await brief.isHidden());
  await time(13,0);
  await t.shot("day",p);
  t.check("daylight and reduced motion agree",await p.evaluate(()=>!document.body.classList.contains("night")&&!document.querySelector("#sky iframe")));
  stale=true;
  await refresh();
  await glance.filter({hasText:"Forecast out of date"}).waitFor();
  await glance.click();
  t.check("a stale forecast is labeled in the glance and full panel",await p.locator("#weather").innerText().then(s=>s.includes("out of date")&&s.includes("Saved")&&s.includes("8°C")&&!/\bnow\b/i.test(s)));
  await t.shot("stale",p);
  await p.locator("#dismiss").click();
  stale=false;await time(23,47);
  t.check("the evening uses the dimmed painting, clears the stale label and hides the brief",
    await p.evaluate(()=>document.body.classList.contains("night")&&!document.querySelector("#sky iframe"))&&
    !/out of date/.test(await glance.textContent())&&await brief.isHidden());
  await t.shot("night",p);
});
