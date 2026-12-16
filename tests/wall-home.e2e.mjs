// Wall and touch journeys on a clean household. No live microphone or calendar.
import {runCheck} from "./harness.mjs";
await runCheck({id:"wall-home",shots:"previews/v0.2/wall-home",brain:{lan:true,weather:"rain"}},async t=>{
  await t.openWall();
  await t.setTime(8,30);
  await t.call("test.family");
  const p=await (await t.newContext({viewport:{width:686,height:1097},reducedMotion:"reduce"})).newPage();
  p.on("pageerror",e=>t.errors.push(e.message));
  p.setDefaultTimeout(8000);
  await p.goto(t.brain.url+"hub");
  const $=id=>p.locator("#"+id);
  const tap=id=>$(id).click();
  const today=()=>p.locator('#dock [data-open="today"]').click();
  await $("clock").waitFor();
  await $("shop").waitFor();
  t.check("painting and shopping are available before any setup",await $("surface").isHidden()&&
    await $("sky").evaluate(el=>getComputedStyle(el,"::before").backgroundImage.includes("painting.jpg")));
  t.check("reduced motion skips the canvas",await p.locator("#sky iframe").count()===0);
  await tap("shop");
  await $("grocery").fill("Green apples");
  await today();
  await p.setViewportSize({width:1097,height:686});
  await tap("open-shopping");
  t.check("a grocery draft survives rotation and switching sheets",await $("grocery").inputValue()==="Green apples");
  await $("grocery").press("Enter");
  await $("badge").getByText("1",{exact:true}).waitFor();
  await tap("up");
  await tap("open-agenda");
  await tap("new-event");
  const field=p.getByLabel("Event title");
  await field.fill("Meet the neighbors");
  await p.evaluate(()=>{
    Object.defineProperty(document,"hidden",{configurable:true,value:true});
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await p.evaluate(()=>{
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  t.check("switching tabs keeps an unsaved appointment without creating an event",
    await field.isVisible()&&await field.inputValue()==="Meet the neighbors"&&
    await $("events").getByText("Meet the neighbors").count()===0);
  if(await field.isVisible())await $("sheet").getByRole("button",{name:"Cancel",exact:true}).click();
  await p.setViewportSize({width:320,height:568});
  await p.evaluate(()=>{document.documentElement.style.fontSize="32px";});
  t.check("at double text size all seven days fit within a small screen",await $("week").evaluate(week=>{
    const days=Array.from(week.querySelectorAll("button"));
    return days.length===7&&days.every(d=>d.getBoundingClientRect().right<=innerWidth&&d.scrollWidth<=d.clientWidth+1);
  }));
  await p.evaluate(()=>{document.documentElement.style.fontSize="";});
  await p.setViewportSize({width:1097,height:686});
  await tap("up");
  await tap("open-jobs");
  await $("task").fill("Water the basil");
  await $("task").press("Enter");
  const basil=$("tasks").locator(".task").filter({hasText:"Water the basil"});
  await basil.getByRole("button",{name:"Done"}).click();
  await $("finished").waitFor();
  await $("reply").getByRole("button",{name:"Undo"}).click();
  await basil.waitFor();
  await basil.getByRole("button",{name:"Done"}).click();
  await $("finished").locator("summary").click();
  await $("history").locator(".task").filter({hasText:"Water the basil"}).getByRole("button",{name:"Reopen"}).click();
  await basil.waitFor();
  t.check("a household without personal phones can finish, undo and reopen tasks",true);
  await tap("up");
  await tap("open-timer");
  await p.getByRole("button",{name:"5 min",exact:true}).click();
  await $("timers").waitFor();
  t.check("a touch timer returns to the painting",await $("surface").isHidden());
  await p.getByRole("button",{name:"Cancel timer"}).click();
  await p.getByRole("button",{name:"Confirm cancel"}).click();
  await $("timers").waitFor({state:"hidden"});
  await today();
  await p.getByRole("button",{name:"All lists"}).click();
  const shell=p.frameLocator("#workspace iframe");
  await shell.locator("#applet").waitFor();
  t.check("original Lists runs in the existing applet host",await shell.locator("#applet-name").innerText()==="Lists");
  await shell.locator("#home").click();
  await $("workspace").waitFor({state:"hidden"});
  t.check("applet back returns to the same Today",await $("today").isVisible());
  await tap("dismiss");
  await p.locator('#dock [data-open="request"]').click();
  await $("words").fill("Start a timer");
  await p.keyboard.press("Escape");
  await p.locator('#dock [data-open="request"]').click();
  t.check("Escape preserves an unfinished question",await $("words").inputValue()==="Start a timer");
  await $("words").fill("Leave a note: Back by six");
  await $("words").press("Enter");
  await $("share-review").waitFor();
  t.check("Ask shows the audience and literal note before posting",await $("share-text").inputValue()==="Back by six"&&
    /note access/.test(await $("share-audience").innerText()));
  await $("share-save").click();
  await $("notes").getByText("Back by six",{exact:true}).waitFor();
  await tap("dismiss");
  await today();
  await tap("open-notes");
  await $("notes").getByText("Back by six",{exact:true}).waitFor();
  t.check("Ask posts to the same household notes shown in Today",true);
  await $("notes").getByRole("button",{name:"Mark done"}).click();
  await $("notes").getByText("No notes on the wall.").waitFor();
  await $("reply").getByRole("button",{name:"Undo"}).click();
  await $("notes").getByText("Back by six",{exact:true}).waitFor();
  t.check("a cleared note can be restored without leaving the panel",true);
  await tap("dismiss");
  await today();
  await p.evaluate(()=>{const d=Date.now;Date.now=()=>d()+95000;});
  await $("surface").waitFor({state:"hidden"});
  t.check("idle browsing returns to the wall",true);
  for(const [width,height] of [[320,620],[390,380],[686,1097],[1097,686]]){
    await p.setViewportSize({width,height});
    await tap("shop");
    const fits=await p.evaluate(()=>{
      const el=document.getElementById("content"),add=document.querySelector("#groceries button");
      return el.scrollWidth<=el.clientWidth+1&&add.getBoundingClientRect().right<=innerWidth;
    });
    t.check("shopping fits at "+width+" × "+height,fits);
    await tap("dismiss");
  }
});
