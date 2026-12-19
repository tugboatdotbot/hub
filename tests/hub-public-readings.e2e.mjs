// A disposable home serves the real Hub. Substitute the installed cards on
// its home response only. The browsers never need a feed URL or provider.
import {runCheck} from "./harness.mjs";

await runCheck({id:"hub-public-readings",shots:"previews/v0.2/hub-public-readings",brain:{lan:true}},async t=>{
  await t.openWall();
  const tab=await t.openPhone({size:{width:1097,height:686}});
  const pc=await (await t.newContext({viewport:{width:1280,height:800},reducedMotion:"reduce"})).newPage();
  const errors=[],outside=[],writes=[];
  const checkedAt=Date.UTC(2026,11,18,14,32);
  const row=(name,summary,status="fresh")=>({id:name,name,summary,status,asOf:checkedAt-60000});
  const base={day:"2026-12-18",when:"manual",tasks:[],tool:"brief",active:false,rows:[]};
  const harbor={...base,id:"gauge",title:"Harbor watch",detail:"Old cache 92 m",
    publicSource:{title:"East pier station",publisher:"Bay Observatory",checkedAt,status:"fresh"},
    rows:[row("Water level","3.72 m"),row("Water temperature","11 °C")]};
  const ordinary={...base,id:"sky",displayKey:"c".repeat(32),title:"Evening sky",rows:[row("Space","Kp 3.1")]};
  const due={...base,id:"bag",displayKey:"d".repeat(32),title:"Pack for school",tool:"check",
    active:true,when:"daily",time:"08:15",tasks:[{index:0,text:"Homework",done:false}]};
  let linked=true,reminder=false;
  await tab.addInitScript(()=>{
    Object.defineProperty(navigator,"userAgent",{value:"Android TugboatHubScreen/3 HubPainting/1 HubConversation/2 HubWidget/1"});
    localStorage.setItem("hub.welcome.linked","later");
    localStorage.setItem("hub.spoken","off");
  });
  await pc.addInitScript(()=>localStorage.setItem("hub.welcome","later"));
  for(const [p,url] of [[pc,t.brain.url],[tab,t.brain.phoneUrl]]){
    p.setDefaultTimeout(6000);
    p.on("pageerror",e=>errors.push(e.message));
    await p.route(u=>/^https?:$/.test(u.protocol)&&u.origin!==new URL(url).origin,r=>{
      outside.push(r.request().url());
      return r.abort();
    });
    await p.route("**/api/hub",async r=>{
      const action=r.request().postDataJSON()?.action;
      if(action!=="home"){writes.push(action);return r.continue();}
      const response=await r.fetch(),json=await response.json();
      const cards=[ordinary];
      if(linked||p===pc)cards.push({...harbor,displayKey:(p===pc?"a":"b").repeat(32)});
      if(reminder)cards.push(due);
      Object.assign(json.result,{widgets:cards,zone:"America/New_York"});
      if(p===tab)json.feedback={enabled:true,manage:false};
      await r.fulfill({response,json});
    });
    await p.goto(url+"hub");
    await p.locator("#dock").waitFor();
  }
  const refresh=p=>p.evaluate(()=>window.dispatchEvent(new Event("online")));
  const card=(p,id="gauge")=>p.locator('#widgets article[data-widget-id="'+id+'"]');
  const pin=(p,id)=>card(p,id).locator(".widget-heading button");
  const launch=p=>p.locator("#wall-widget-open");
  const wallText=(p,text)=>launch(p).filter({hasText:text}).waitFor();
  const shot=(name,p=tab)=>t.shot(name,p,{scale:"css"});
  for(const p of [tab,pc]){
    const screen=p===tab?"Linked":"PC";
    t.check(screen+" begins without an automatic pin",await launch(p).isHidden());
    await p.locator('#dock [data-open="today"]').click();
    await p.locator("#open-widgets").click();
    await card(p).waitFor();
    const text=await card(p).innerText();
    t.check(screen+" lists both measurements, the source and last check in home time",
      ["Water level","3.72 m","Water temperature","11 °C","Bay Observatory","East pier station","Dec 18, 2026","9:32 AM"]
        .every(s=>text.includes(s))&&!text.includes("92 m")&&!await card(p).locator("a").count());
    await pin(p).click();
    await p.locator("#dismiss").click();
    await wallText(p,"3.72 m");
    const label=await launch(p).getAttribute("aria-label");
    t.check(screen+" shows the first complete reading and identifies the pinned widget",
      ["Harbor watch","Water level","3.72 m"].every(s=>label.includes(s))&&
      (await launch(p).innerText()).includes("Water level")&&!(await launch(p).innerText()).includes("11 °C"));
    await shot(screen+"-painting",p);
    await launch(p).click();
    t.check(screen+" opens the correct card and keeps the ordinary brief intact",
      await card(p).locator("h3").evaluate(h=>document.activeElement===h)&&(await card(p,"sky").innerText()).includes("Kp 3.1"));
    await shot(screen+"-widgets",p);
    await p.locator("#dismiss").click();
  }
  const box=tab.locator("#wall-widget"),hide=tab.locator("#wall-widget-hide");
  const tide="Dec 18, 11:34 AM EST · 4.84 ft MLLW";
  harbor.rows=[row("Next high tide",tide)];
  await refresh(tab);
  await wallText(tab,tide);
  for(const [width,height] of [[686,1097],[320,568],[640,320]]){
    await tab.setViewportSize({width,height});
    await tab.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const layout=await box.evaluate(b=>{
      const el=id=>document.getElementById(id),rect=id=>el(id).getBoundingClientRect();
      const {left,right,top,bottom}=b.getBoundingClientRect();
      const gaps=[left,innerWidth-right,top-rect("hero").bottom,rect("dock").top-bottom,rect("wall-widget-hide").width-44];
      const overflow=["wall-title","wall-detail"].flatMap(id=>[el(id).scrollWidth-el(id).clientWidth,el(id).scrollHeight-el(id).clientHeight]);
      return {gaps,overflow};
    });
    const fits=await box.isVisible()&&Math.min(...layout.gaps)>=0&&Math.max(...layout.overflow)<=1;
    t.check("Both parts fit between the clock and the dock at "+width+" × "+height,fits,fits?"":JSON.stringify(layout));
    await shot("linked-"+width);
  }
  await tab.setViewportSize({width:1097,height:686});
  harbor.publicSource.observedAt=checkedAt-3*3600000;
  await refresh(tab);
  await wallText(tab,"3h old");
  t.check("Older observations show their age on the painting and to screen readers",
    (await box.innerText()).includes("3h old")&&(await launch(tab).getAttribute("aria-label")).includes("3h old"));
  delete harbor.publicSource.observedAt;
  reminder=true;
  await Promise.all([refresh(tab),refresh(pc)]);
  await Promise.all([wallText(tab,"Pack for school"),wallText(pc,"Pack for school")]);
  t.check("A due checklist replaces the whole reading",await box.getAttribute("data-reading")===null&&
    !/Harbor|tide|MLLW|Homework/.test(await box.innerText())&&await tab.locator("#wall-progress").innerText()==="0/1");
  await hide.tap();
  await wallText(tab,tide);
  t.check("Hide restores the favorite on this screen only",await hide.innerText()==="Unpin"&&
    (await launch(pc).innerText()).includes("Pack for school"));
  reminder=false;
  harbor.rows=[row("Old level","3.72 m","stale"),row("High water","4.18 m")];
  await Promise.all([refresh(tab),refresh(pc)]);
  await Promise.all([wallText(tab,"4.18 m"),wallText(pc,"4.18 m")]);
  t.check("Refresh uses the first current row and drops stale labels and values",
    !/Old level|3\.72/.test(await launch(tab).getAttribute("aria-label")+await card(tab).textContent()));
  await launch(pc).click();
  harbor.publicSource.status="stale";
  await Promise.all([refresh(tab),refresh(pc)]);
  await wallText(tab,"Reading out of date");
  await card(pc).getByText("Reading out of date").waitFor();
  t.check("Stale publisher clears the painting, accessible name and open full view despite a fresh row",
    !/4\.18|92 m|High water|3\.72/.test(await box.innerText()+await launch(tab).getAttribute("aria-label")+await card(pc).innerText())&&
    (await card(pc).innerText()).includes("9:32 AM")&&await card(pc).locator("h3").evaluate(h=>h===document.activeElement));
  await shot("stale");
  harbor.publicSource.status="unavailable";
  harbor.publicSource.checkedAt=null;
  harbor.rows=[];
  await refresh(tab);
  await wallText(tab,"Reading unavailable");
  await launch(tab).tap();
  t.check("No reading or check time never falls back to old details or the epoch",
    (await card(tab).innerText()).includes("No check recorded")&&!/92 m|1970/.test(await card(tab).innerText()));
  harbor.publicSource={...harbor.publicSource,status:"fresh",checkedAt:checkedAt+60000,publisher:"Bay <img src=x> Observatory"};
  harbor.rows=[row("High water","4.18 m","stale")];
  await refresh(tab);
  await card(tab).getByText("Reading out of date").waitFor();
  t.check("Row status wins even when the publisher is fresh",!(await card(tab).innerText()).includes("4.18 m"));
  harbor.rows=[row("East pier wind speed and direction at the harbor entrance","16 km/h from the northwest")];
  await tab.setViewportSize({width:320,height:568});
  await refresh(tab);
  await card(tab).getByText("16 km/h from the northwest").waitFor();
  t.check("Long metadata and readings wrap as text on a narrow screen",await card(tab).evaluate(c=>
    c.scrollWidth<=c.clientWidth+1&&!c.querySelector("img,a")&&c.textContent.includes("<img src=x>")&&c.textContent.includes("9:33 AM")));
  await shot("small-widgets");
  await tab.locator("#dismiss").tap();
  await wallText(tab,"16 km/h");
  await shot("small-long");
  linked=false;
  await refresh(tab);
  await box.waitFor({state:"hidden"});
  t.check("Revoking access drops the shortcut, content and remembered pin",!await card(tab).count()&&
    !await launch(tab).getAttribute("aria-label")&&!(await box.textContent()).includes("16 km/h")&&
    !await tab.evaluate(()=>localStorage.getItem("hub.widgetDisplay.v1")?.includes("b".repeat(32))));
  await pc.locator("#dismiss").click();
  await refresh(pc);
  await wallText(pc,"16 km/h");
  await pc.locator("#wall-widget-hide").click();
  await launch(pc).waitFor({state:"hidden"});
  await pc.locator('#dock [data-open="today"]').click();
  await pc.locator("#open-widgets").click();
  await pin(pc,"sky").click();
  await pc.locator("#dismiss").click();
  await wallText(pc,"Open to see details");
  t.check("Private brief stays a shortcut on the painting",!(await launch(pc).innerText()).includes("Kp"));
  t.check("No outside requests, writes or browser errors",[...outside,...writes,...errors].length===0,[...outside,...writes,...errors].join(", "));
});
