// A disposable home and a linked browser. No microphone, model or external services.
import {freePort,runCheck} from "./harness.mjs";
import {demo} from "../tools/hub-demo.mjs";

await runCheck({id:"hub-painting-widget",shots:"previews/v0.2/hub-painting-widget",
  brain:{lan:true}},async t=>{
  await t.openWall();
  await t.setTime(8,0);
  const tab=await t.openPhone({size:{width:1097,height:686}});
  const pc=await (await t.newContext({viewport:{width:1290,height:800},reducedMotion:"reduce"})).newPage();
  const errors=[],writes=[];
  for(const page of [pc,tab]){
    page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(7000);
    page.on("request",r=>{
      if(!r.url().endsWith("/api/hub"))return;
      const action=r.postDataJSON()?.action;
      if(action!=="home")writes.push(action);
    });
  }
  await tab.addInitScript(()=>{
    Object.defineProperty(navigator,"userAgent",{value:"Android TugboatHubScreen/3 HubPainting/1 HubConversation/2 HubWidget/1"});
    localStorage.setItem("hub.welcome.linked","later");
    localStorage.setItem("hub.spoken","off");
  });
  await pc.addInitScript(()=>localStorage.setItem("hub.welcome","later"));
  const hub=t.brain.url+"hub";
  await pc.goto(hub);
  await pc.locator("#dock").waitFor();
  const api=(action,params={},path="hub")=>pc.evaluate(async({action,params,path})=>{
    const r=await fetch("/api/"+path,{method:"POST",headers:{"Content-Type":"application/json","X-Meadow-Token":window.MEADOW_TOKEN},
      body:JSON.stringify({action,params})});
    const json=await r.json();
    if(!json.ok)throw Error(json.error);
    return json.result;
  },{action,params,path});
  async function install(template,config){
    const {item}=await api("starter",{id:template},"library");
    const {added}=await api("install",{id:item.id,recipe:item.recipe,config:{...item.config,...config}},"library");
    return added;
  }
  const favorite=await install("counter",{title:"Glasses of water"});
  const other=await install("checklist",{title:"Out the door",items:["Keys","Umbrella"]});
  const due=await install("reminder",{title:"Out the door",time:"08:10",items:["Lunch bag","Library book","Water bottle"]});
  const second=await install("reminder",{title:"Water the herbs",time:"08:12",items:["Basil"]});
  const privateId=await install("morning",{});
  const [screen]=(await api("manage")).screens;
  const device=screen.id;
  const allow=(id,on=true)=>api(on?"showWidget":"hideWidget",{id,device,edit:screen.widgets.find(w=>w.id===id).edit});
  for(const id of [favorite,other,due,second])await allow(id);
  const refresh=async p=>{
    const response=p.waitForResponse(r=>r.url().endsWith("/api/hub")&&r.request().postDataJSON().action==="home");
    await p.evaluate(()=>window.dispatchEvent(new Event("online")));
    await (await response).finished();
  };
  const $=id=>tab.locator("#"+id);
  const card=(p,id)=>p.locator('#widgets article[data-widget-id="'+id+'"]');
  const pin=(p,id)=>card(p,id).locator(".widget-heading button");
  const focused=(p,id)=>card(p,id).locator("h3").evaluate(h=>document.activeElement===h&&
    h.getBoundingClientRect().top>=document.getElementById("content").getBoundingClientRect().top-1&&
    h.getBoundingClientRect().bottom<=document.getElementById("content").getBoundingClientRect().bottom+1);
  const title=text=>$("wall-title").filter({hasText:text}).waitFor();
  const widgets=async p=>{
    await p.locator('#dock [data-open="today"]').click();
    await p.locator("#open-widgets").click();
  };
  const key="hub.widgetDisplay.v1";
  const remembered=()=>tab.evaluate(k=>localStorage.getItem(k),key);
  const box=$("wall-widget"),launch=$("wall-widget-open"),hide=$("wall-widget-hide");
  await tab.goto(t.brain.phoneUrl+"hub");
  await $("dock").waitFor();
  t.check("unscheduled and future widgets stay off the painting",await box.isHidden());
  await t.shot("before-pin",tab,{scale:"css"});
  await widgets(tab);
  t.check("authorized viewers can pin without kitchen or creation access",
    await pin(tab,favorite).isVisible()&&!await $("widgets").locator(".widget-start").count());
  writes.length=0;
  await $("reply").evaluate(r=>{r.textContent="A different reply";});
  await pin(tab,other).tap();
  t.check("pinning leaves unrelated replies intact",await $("reply").textContent()==="A different reply");
  await $("reply").evaluate(r=>r.replaceChildren());
  await pin(tab,favorite).tap();
  t.check("one pin per screen with focus retained, no home write and no stored title",
    await $("widgets").locator('[aria-pressed="true"]').count()===1&&
    await pin(tab,favorite).evaluate(b=>b===document.activeElement)&&!writes.length&&!(await remembered()).includes("Glasses"));
  await $("dismiss").tap();
  await title("Glasses");
  await refresh(pc);
  t.check("pinning changes only this screen",await $("wall-detail").innerText()==="0 today"&&await pc.locator("#wall-widget").isHidden());
  await launch.tap();
  t.check("tap opens the selected counter",await focused(tab,favorite));
  await tab.getByRole("button",{name:"Increase Glasses of water"}).tap();
  await card(tab,favorite).getByText("1 today").waitFor();
  await tab.keyboard.press("Escape");
  await $("wall-detail").filter({hasText:"1 today"}).waitFor();
  t.check("Escape restores keyboard focus to the painting shortcut",await launch.evaluate(b=>b===document.activeElement));
  await tab.reload();
  await title("Glasses");
  await api("allowKitchen",{device});
  // The test clock disables feedback storage. Supply only its status banner.
  await tab.route("**/api/hub",async route=>{
    if(route.request().postDataJSON().action!=="home")return route.continue();
    const response=await route.fetch();
    await route.fulfill({response,json:{...await response.json(),feedback:{enabled:true,manage:false}}});
  });
  await refresh(tab);
  await $("feedback-notice").waitFor();
  await t.shot("pinned",tab,{scale:"css"});
  await t.setTime(8,16);
  await refresh(tab);
  await title("Out the door");
  t.check("one reminder wins with the other counted and no checklist text",await $("wall-reason").innerText()==="Due now · 1 more"&&
    !(await box.textContent()).includes("Lunch")&&await $("wall-progress").innerText()==="0/3");
  await launch.tap();
  await t.shot("opened",tab,{scale:"css"});
  t.check("identical names open the exact edition and move focus into view",await focused(tab,due)&&await box.isHidden());
  await card(tab,due).getByRole("checkbox",{name:"Lunch bag"}).tap();
  await card(tab,due).getByRole("checkbox",{checked:true}).waitFor();
  t.check("the installed reminder shows its schedule inside Widgets only",
    await card(tab,due).locator(".widget-schedule").innerText()==="Every day at 8:10 AM"&&
    !await card(tab,other).locator(".widget-schedule").count()&&!(await box.textContent()).includes("8:10"));
  await t.shot("progress",tab,{scale:"css"});
  await tab.evaluate(()=>hubScreen.back());
  await title("Out the door");
  t.check("progress updates on return",await $("wall-progress").innerText()==="1/3");
  for(const [width,height] of [[1097,686],[686,1097],[320,568],[640,320]]){
    await tab.setViewportSize({width,height});
    // Allow the resize observer to reserve space after rotation.
    await tab.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    t.check("card clears the clock, native controls, dock and feedback at "+width+"×"+height,
      await box.isVisible()&&await box.evaluate(b=>{
        const rect=id=>document.getElementById(id).getBoundingClientRect();
        const {left,right,top,bottom}=b.getBoundingClientRect();
        return left>=0&&right<=innerWidth&&top>=Math.max(78,rect("hero").bottom)&&bottom<=rect("dock").top&&
          rect("dock").bottom<=rect("feedback-notice").top&&rect("feedback-notice").bottom<=innerHeight&&
          b.scrollWidth<=b.clientWidth+1&&rect("wall-widget-hide").width>=44;
      }));
    await t.shot("due-"+width,tab,{scale:"css"});
  }
  await tab.setViewportSize({width:320,height:260});
  await box.waitFor({state:"hidden"});
  t.check("the clock wins when the card cannot fit",await $("hero").isVisible()&&await $("dock").isVisible());
  await tab.setViewportSize({width:1097,height:686});
  await title("Out the door");
  writes.length=0;
  await hide.tap();
  await title("Water the herbs");
  await hide.tap();
  await title("Glasses");
  t.check("Hide skips only each reminder and returns to the favorite without a write",!writes.length&&
    await $("wall-reason").innerText()==="Pinned"&&await hide.innerText()==="Unpin");
  await tab.reload();
  await title("Glasses");
  await hide.focus();
  await tab.keyboard.press("Enter");
  t.check("keyboard unpin clears the favorite",await box.isHidden());
  await widgets(tab);
  await pin(tab,favorite).click();
  await $("dismiss").click();
  await title("Glasses");

  // The host has its own schedule and permissions. Links only select a visible widget.
  await pc.goto(hub+"#widget="+encodeURIComponent(due));
  await card(pc,due).locator("h3:focus").waitFor();
  t.check("PC link focuses the requested widget once with no pin and no private pin controls",
    await focused(pc,due)&&!pc.url().includes("#")&&!await pin(pc,privateId).count()&&
    !await pc.locator('#widgets [aria-pressed="true"]').count());
  await pc.locator("#dismiss").click();
  await pc.locator("#wall-widget").waitFor();
  await t.shot("pc",pc);
  // A PC can stay in hands-free mode for 15 minutes. While it is waiting
  // for its name the listening indicator and Stop must coexist with a card.
  const listening=await (await t.newContext({viewport:{width:1290,height:800},reducedMotion:"reduce"})).newPage();
  listening.setDefaultTimeout(6000);
  listening.on("pageerror",e=>errors.push(e.message));
  await listening.addInitScript(()=>{
    localStorage.setItem("hub.welcome","later");
    localStorage.setItem("hub.spoken","off");
    window.HUB_LOCAL_SPEECH=true;
    navigator.mediaDevices.getUserMedia=()=>{throw Error("No live microphone");};
  });
  await listening.route("**/shell/hub-record.js",route=>route.fulfill({contentType:"text/javascript",body:`
    export function record(signal,start){
      start();
      return new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(signal.reason),{once:true}));
    }
  `}));
  await listening.goto(hub);
  const visible=id=>listening.locator("#"+id).isVisible();
  await listening.locator("#wall-widget").waitFor();
  await listening.locator("#tools-button").click();
  await listening.locator("#wake").click();
  await listening.locator("#wake-start").click();
  await listening.waitForFunction(()=>document.body.dataset.voicePhase==="wake");
  if(await visible("dismiss"))await listening.locator("#dismiss").click();
  await listening.locator("#voice-live").waitFor();
  await listening.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  await t.shot("pc-hands-free",listening);
  t.check("an idle PC shows the reminder alongside the listening indicator and Stop",
    await visible("wall-widget")&&await visible("wake-stop")&&await visible("voice-live")&&
    await listening.evaluate(()=>{
      const rect=id=>document.getElementById(id).getBoundingClientRect();
      return rect("wall-widget").bottom<=rect("voice-live").top&&rect("voice-live").bottom<=rect("dock").top;
    }));
  t.check("a warning takes priority even while waiting for the wake phrase",await listening.evaluate(()=>{
    const reply=document.getElementById("reply");
    reply.textContent="Check the connection.";
    const hidden=!document.getElementById("wall-widget").getClientRects().length;
    reply.replaceChildren();
    return hidden;
  }));
  await listening.locator("#wake-stop").click();
  t.check("Stop remains available without opening the widget",!await visible("wake-stop")&&!await visible("widgets"));
  await listening.close();
  await pc.evaluate(()=>{location.hash="widget=%3Cmissing%3E";});
  await pc.locator("#reply").filter({hasText:"unavailable"}).waitFor();
  t.check("stale link cannot select a different widget",await pc.locator("#widgets").isHidden());

  await tab.locator('#dock [data-open="request"]').click();
  await $("words").fill("Draft to keep");
  await $("dismiss").tap();
  await refresh(tab);
  t.check("a closed Ask draft is untouched and takes priority",await box.isHidden()&&await $("words").inputValue()==="Draft to keep");
  await tab.locator('#dock [data-open="request"]').click();
  await $("words").fill("");
  await $("dismiss").tap();
  await title("Glasses");
  for(const id of ["timers","reply","offline","welcome","new-build","voice-live","moment","grown-ups"]){
    t.check(id+" displaces the card immediately",await tab.evaluate(id=>{
      const node=document.getElementById(id),hidden=node.hidden;
      if(!node.childNodes.length)node.append("Notice");
      node.hidden=false;
      const displaced=!document.getElementById("wall-widget").getClientRects().length;
      node.hidden=hidden;
      if(node.textContent==="Notice")node.replaceChildren();
      return displaced;
    },id));
  }
  await tab.evaluate(()=>hubScreen.more());
  await $("report-bug").tap();
  await $("hub-report").waitFor();
  t.check("no widget behind a report",await box.isHidden());
  await tab.evaluate(()=>hubScreen.back());
  await title("Glasses");
  await tab.evaluate(()=>{
    Object.defineProperty(document,"hidden",{configurable:true,value:true});
    document.dispatchEvent(new Event("visibilitychange"));
  });
  t.check("backgrounding clears the shortcut and its accessible name",await box.isHidden()&&
    await $("wall-title").textContent()===""&&await launch.getAttribute("aria-label")===null);
  await tab.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event("visibilitychange"));});
  await title("Glasses");
  await tab.unroute("**/api/hub");
  await tab.context().setOffline(true);
  await tab.evaluate(()=>window.dispatchEvent(new Event("online")));
  await $("offline").waitFor();
  t.check("offline clears the title and keeps the opaque choice",await $("wall-title").textContent()===""&&!!(await remembered()));
  await tab.context().setOffline(false);
  await refresh(tab);
  await title("Glasses");
  await allow(favorite,false);
  await refresh(tab);
  await box.waitFor({state:"hidden"});
  t.check("revocation removes the favorite, its pin and its label",!await card(tab,favorite).count()&&
    !(await $("widgets").textContent()).includes("Glasses")&&!JSON.parse(await remembered())?.pin);
  await allow(favorite);
  await refresh(tab);
  await card(tab,favorite).waitFor({state:"attached"});
  t.check("regrant does not restore the pin",await box.isHidden());
  await t.setTime(8,15,1);
  await refresh(tab);
  await title("Out the door");
  t.check("tomorrow’s reminder returns with fresh progress",await $("wall-progress").innerText()==="0/3");
  await launch.tap();
  for(const item of ["Lunch bag","Library book","Water bottle"]){
    await card(tab,due).getByRole("checkbox",{name:item}).tap();
    await card(tab,due).getByRole("checkbox",{name:item,checked:true}).waitFor();
  }
  await $("dismiss").tap();
  await title("Water the herbs");
  t.check("finishing a checklist advances the reminder queue",await $("wall-detail").innerText()==="1 step left");

  // The actual offline sample PC has no account integration. Its pin is temporary.
  const sample=await demo({hostPort:await freePort(),phonePort:await freePort()});
  try{
    await pc.goto(sample.url);
    const demoId=await install("checklist",{title:"Things to bring to the neighbourhood swimming pool",items:["Goggles"]});
    await refresh(pc);
    await widgets(pc);
    t.check("the PC sample links to offline templates",await pc.locator('#widgets a[href="/catalog#create"]').innerText()==="More templates");
    await pin(pc,demoId).click();
    await pc.locator("#dismiss").click();
    await pc.setViewportSize({width:320,height:568});
    await pc.locator("#wall-widget").waitFor();
    t.check("a long title fits the phone and keeps its full button name",await pc.locator("#wall-widget").evaluate(b=>b.scrollWidth<=b.clientWidth+1)&&
      (await pc.locator("#wall-widget-open").getAttribute("aria-label")).includes("swimming pool"));
    await t.shot("sample-phone",pc);
    await pc.reload();
    await pc.locator("#dock").waitFor();
    t.check("reloading the sample forgets only the pin",await pc.locator("#wall-widget").isHidden()&&
      await card(pc,demoId).count()===1&&!await pc.evaluate(k=>localStorage.getItem(k),key));
    await widgets(pc);
    await pc.getByRole("button",{name:"New counter"}).click();
    await pc.getByRole("button",{name:"Install widget"}).click();
    await pc.locator("#reply .widget-installed").waitFor();
    const installed=pc.locator("#widgets article").filter({hasText:"Cups of coffee"});
    t.check("install focuses the new card and waits for an explicit pin",
      await installed.locator("h3:focus").count()===1&&await installed.locator("[aria-pressed=false]").count()===1);
    await installed.getByRole("button",{name:"Pin on this screen"}).click();
    await pc.locator("#dismiss").click();
    await pc.locator("#wall-title").filter({hasText:"Cups of coffee"}).waitFor({timeout:1800});
    t.check("the new pin appears immediately without waiting for the install reply to time out",
      await pc.locator("#reply").textContent()==="");
  }finally{sample.close();}
  t.check("no browser errors on either screen",!errors.length,errors.join(", "));
});
