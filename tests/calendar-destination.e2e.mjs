// Every path stops at review. No provider, real microphone or personal account.
import {runCheck} from "./harness.mjs";

await runCheck({id:"calendar-destination",shots:"previews/v0.2/calendar-destination",brain:{lan:true}},async t=>{
  await t.openWall();
  await t.setTime(7,40);
  const pc=await (await t.newContext({viewport:{width:390,height:740},reducedMotion:"reduce"})).newPage();
  let writes=0,external=0;
  const watch=p=>{
    p.setDefaultTimeout(9000);
    p.on("request",r=>{
      if(r.url().endsWith("/api/hub")&&r.postDataJSON().action==="saveAppointment")writes++;
    });
  };
  pc.on("pageerror",e=>t.errors.push(e.message));
  watch(pc);
  await pc.route("https://calendar.google.com/**",r=>{external++;return r.abort();});
  const go=(p,id)=>p.locator("#"+id).click();
  const openDefault=async p=>{
    await go(p,"tools-button");
    await p.locator("#calendar-defaults summary").click();
    return p.getByLabel("Default calendar",{exact:true});
  };
  const ask=async line=>{
    if(!await pc.locator("#words").isVisible())await pc.locator('#dock [data-open="request"]').click();
    await pc.locator("#words").fill(line);
    await pc.locator("#words").press("Enter");
    await pc.locator(".appointment").waitFor();
  };
  const cancel=async p=>{
    await p.locator(".appointment").getByRole("button",{name:"Cancel",exact:true}).click();
    await p.locator("#sheet").waitFor({state:"hidden"});
  };
  await pc.goto(t.brain.url+"hub");
  await go(pc,"later");
  await pc.locator('#dock [data-open="today"]').click();
  await go(pc,"open-agenda");
  await pc.locator("#source").waitFor();
  t.check("a new home invites a first event without implying its calendars are linked",
    await pc.locator("#new-event").isVisible()&&/first event.*No shared calendar/.test(await pc.locator("#source").textContent()));
  const pref=await openDefault(pc);
  t.check("a new browser starts with the shared home",await pref.inputValue()==="home");
  await pc.waitForFunction(()=>{
    const r=document.querySelector("#calendar-defaults select").getBoundingClientRect();
    return r.bottom<=document.querySelector("#content").getBoundingClientRect().bottom+1;
  });
  await pref.selectOption("google");
  await t.shot("calendar-default",pc);
  await pc.reload();
  const destination=pc.locator(".appointment select");
  await ask("Schedule a checkup tomorrow at noon");
  t.check("the browser remembers a destination chosen before creating any event",
    await destination.inputValue()==="google"&&writes===0);
  await cancel(pc);
  await ask("Put lunch on my Outlook calendar tomorrow at noon");
  t.check("Outlook overrides the default with a calendar file",await destination.inputValue()==="file"&&
    await pc.getByLabel("Event title").inputValue()==="Lunch");
  await cancel(pc);
  await ask("Put lunch on my work calendar tomorrow at noon");
  t.check("an unavailable calendar cannot fall through to either default",await destination.inputValue()===""&&
    await pc.locator(".appointment button.primary").isDisabled());
  await destination.selectOption("home");
  t.check("switching to the shared calendar still needs a separate Save",writes===0&&
    await pc.getByRole("button",{name:"Save to Hub",exact:true}).isEnabled());
  await cancel(pc);
  await ask("Add lunch to the family calendar tomorrow at noon");
  t.check("the family calendar means Hub and a one-time choice keeps the preference",
    await destination.inputValue()==="home"&&await pc.evaluate(()=>localStorage.getItem("hub.calendar")==="google"));
  await cancel(pc);
  t.check("choosing and canceling destinations sends nothing to Google or Hub calendars",!writes&&!external);

  // Simulate the native toolbar in a paired browser. Real TLS permissions
  // and the Android scanner have separate tests.
  const linked=await t.openPhone();
  await linked.addInitScript(()=>{
    Object.defineProperty(navigator,"userAgent",{value:"TugboatHubScreen/3 HubPainting/1"});
    localStorage.setItem("hub.spoken","off");
    localStorage.setItem("hub.calendar","google");
  });
  watch(linked);
  await linked.goto(t.brain.phoneUrl+"hub");
  await go(pc,"tools-button");
  await go(pc,"access");
  await pc.getByRole("button",{name:"Allow calendar additions"}).click();
  await pc.getByRole("button",{name:"Stop calendar access"}).waitFor();
  await linked.evaluate(()=>window.dispatchEvent(new Event("online")));
  await linked.waitForFunction(()=>window.hubVoice&&!document.querySelector("#new-event").hidden);
  const hear=async text=>{
    await linked.evaluate(words=>hubVoice.receive(hubVoice.begin(),words),text);
    await linked.locator(".appointment").waitFor();
  };
  await hear("Add lunch to my Google Calendar tomorrow at noon");
  const select=linked.locator(".appointment select");
  t.check("Android asks before substituting the household calendar for a Google request",
    await select.inputValue()===""&&await linked.locator(".appointment button.primary").isDisabled()&&
    await linked.locator(".appointment-note").textContent().then(s=>s.includes("browser")));
  await t.shot("android-destination",linked);
  await select.selectOption("home");
  await cancel(linked);
  await hear("Schedule lunch tomorrow at noon");
  t.check("an ordinary tablet draft is local and cannot inherit an external default",
    await select.count()===0&&await linked.getByRole("button",{name:"Save to Hub"}).isVisible()&&writes===0);
  await cancel(linked);
  await go(pc,"close");

  await pc.reload();
  const local=await openDefault(pc);
  await pc.evaluate(()=>{Storage.prototype.setItem=()=>{throw new DOMException("Storage blocked");};});
  await local.selectOption("file");
  t.check("blocked storage explains the fallback and preserves the previous choice",
    await local.inputValue()==="google"&&await pc.locator("#calendar-defaults small").textContent().then(s=>s.includes("couldn’t remember")));
});
