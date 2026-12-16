// Actual version switches on the PC and a paired screen. Keep edits local
// until the person finishes them, then replace old code exactly once.
import {runCheck} from "./harness.mjs";

await runCheck({id:"hub-update",shots:"previews/v0.2/hub-update",brain:{lan:true}},async t=>{
  await t.openWall();
  await t.setTime(7,40);
  await t.call("test.family");
  const linked=await t.openPhone({whose:"Lee"});
  const host=await (await t.newContext()).newPage();
  await Promise.all([host.goto(t.brain.url+"hub"),linked.goto(t.brain.phoneUrl+"hub")]);
  const pages=[host,linked];
  const loads=[0,0];
  for(const [i,p] of pages.entries()){
    await p.waitForFunction(()=>document.getElementById("version")?.textContent);
    // Artwork in its own frame may still be loading when Hub is usable.
    // Count document navigations before checking the new page's version.
    p.on("framenavigated",frame=>{if(frame===p.mainFrame())loads[i]++;});
  }
  const now=await host.evaluate(()=>window.HUB_BUILD);
  const next="0.2.99-preview.1";
  const poll=p=>p.evaluate(()=>window.dispatchEvent(new Event("online")));
  // HUB_BUILD is in the head. While a response is streaming the footer may
  // not exist yet, especially on a slower runner. Require both matches.
  const onVersion=(p,version)=>p.waitForFunction(v=>window.HUB_BUILD?.startsWith(v+"/")&&
    document.getElementById("version")?.textContent.includes(v),version,{timeout:20000});
  await linked.locator('#dock [data-open="request"]').click();
  await linked.locator("#words").fill("An unfinished request");
  await t.brain.restart(["--test-version",next]);
  await linked.locator("#new-build").waitFor({timeout:15000});
  await onVersion(host,next);
  t.check("the host replaces its expired page token after an update",loads[0]===1);
  t.check("the linked screen keeps its draft during an upgrade",loads[1]===0&&
    await linked.locator("#words").inputValue()==="An unfinished request");
  await t.shot("request-pending",linked);
  await linked.locator("#words").fill("");
  await linked.locator("#words").blur();
  await poll(linked);
  await onVersion(linked,next);
  t.check("clearing the field lets the linked screen load the new build once",loads[1]===1);
  await t.brain.restart(["--test-version",next]);
  for(const p of pages){
    const response=p.waitForResponse(r=>r.url().endsWith("/api/hub")&&r.ok(),{timeout:10000});
    await poll(p);
    await response;
  }
  t.check("same version reconnects without a second page load",loads.every(n=>n===1));
  await host.locator("#tools-button").click();
  await host.getByRole("button",{name:"What’s new"}).click();
  await linked.locator("#speak").evaluate(b=>b.setAttribute("aria-pressed","true"));
  await t.brain.restart();
  for(const p of pages)await p.locator("#new-build").waitFor({state:"attached"});
  await Promise.all(pages.map(p=>p.waitForFunction(()=>document.querySelector("#new-build")?.hidden===false)));
  t.check("an open dialog and a current recording both postpone a refresh",loads.every(n=>n===1));
  await host.getByRole("button",{name:"Close",exact:true}).click();
  await linked.locator("#speak").evaluate(b=>b.setAttribute("aria-pressed","false"));
  for(const p of pages)await onVersion(p,now.split("/")[0]);
  t.check("both screens follow the host back to the original version",loads.every(n=>n===2),JSON.stringify(loads));
});
