// Temporary keys only. No personal sender, system clipboard or live home.
import {runCheck} from "./harness.mjs";

await runCheck({id:"hub-assistants",shots:"previews/v0.2/hub-assistants",brain:{lan:false}},async t=>{
  await t.openWall();
  await t.call("test.family");
  const p=await (await t.newContext({viewport:{width:390,height:780},reducedMotion:"reduce"})).newPage();
  p.setDefaultTimeout(6500);
  p.on("pageerror",e=>t.errors.push(e.message));
  await p.addInitScript(()=>{
    // Test the timer callback without advancing Hub's clock or waiting 90s.
    const defer=window.setTimeout.bind(window);
    window.setTimeout=(fn,delay,...args)=>{
      if(delay===90000)window.expireKey=fn;
      return defer(fn,delay,...args);
    };
    Object.defineProperty(navigator,"clipboard",{value:{writeText:async value=>{
      if(window.copyBlocked)throw Error("Clipboard unavailable");
      window.copiedExpected=value===document.querySelector(".sender-key input[type=password]")?.value;
    }}});
  });
  const click=label=>p.getByRole("button",{name:label,exact:true}).click();
  const key=p.getByLabel("Private connection key");
  const panel=p.locator(".senders");
  const summary=panel.locator("summary");
  const fits=()=>p.locator("#sheet,#inside").evaluateAll(nodes=>nodes.every(d=>d.scrollWidth<=d.clientWidth+1));
  const open=async()=>{
    await click("Access");
    await summary.click();
    await panel.locator("select").waitFor();
  };
  await p.goto(t.brain.url+"hub#access");
  await summary.waitFor();
  t.check("a new home can ignore personal Tugboats",!await panel.evaluate(n=>n.open)&&!await key.count());
  t.check("a home without screen linking skips personal phone instructions",
    !await p.getByRole("heading",{name:"Personal phones"}).count());
  await summary.click();
  await click("Create key");
  await key.waitFor();
  const secret=await key.inputValue();
  const tag=(await p.locator(".sender-key strong").textContent()).slice(-6);
  t.check("setup shows a local address with the host port and masks the new key",
    await key.getAttribute("type")==="password"&&!!secret&&await fits()&&
    await p.getByLabel("Hub address for Tugboat").inputValue()===new URL(t.brain.url).origin);
  // Capture only the masked field. No test ever writes the value to a log.
  await t.shot("setup",p);
  await click("Show key");
  t.check("the owner can inspect the new key",await key.getAttribute("type")==="text");
  await click("Hide key");
  await click("Copy key");
  await p.getByText(/Key copied/).waitFor();
  t.check("copy uses the masked value",await p.evaluate(()=>window.copiedExpected));
  await p.evaluate(()=>window.copyBlocked=true);
  await click("Copy key");
  await p.getByText(/selected key/).waitFor();
  t.check("a blocked clipboard leaves the whole value selected",await key.evaluate(e=>
    e.selectionStart===0&&e.selectionEnd===e.value.length&&document.activeElement===e));
  await p.evaluate(()=>window.expireKey());
  await key.waitFor({state:"detached"});
  t.check("the unattended dialog closes without storing the key",await p.locator("#sheet").isHidden()&&
    await p.evaluate(()=>![localStorage,sessionStorage].some(s=>JSON.stringify(s).includes("hub1_"))));
  await open();
  await panel.getByText("No tasks received yet").waitFor();
  t.check("an unused connection can be identified after dismissal",!await key.count()&&(await panel.innerText()).includes(tag));

  const offer={version:1,shareId:"receipt-test-13",sourceRevision:1,text:"Water the peppers"};
  const send=async body=>{
    const res=await fetch(t.brain.url+"api/household/v1",{method:"POST",body:JSON.stringify(body),
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+secret}});
    await res.arrayBuffer();
    return res.status;
  };
  const first=await send(offer),again=await send(offer);
  await click("Refresh status");
  await panel.getByText("1 task received · 1 unfinished").waitFor();
  t.check("retries count once and status omits task titles",first===200&&again===200&&!(await panel.innerText()).includes(offer.text));
  t.check("Close stays in reach with the last permission in view",await p.locator("#close").evaluate(b=>{
    const box=b.getBoundingClientRect();
    return b.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
  }));
  await t.shot("received",p);
  await click("Disconnect");
  await click("Keep connected");
  t.check("canceling a disconnect preserves the sender",await send(offer)===200);
  await click("Disconnect");
  await p.setViewportSize({width:320,height:630});
  t.check("the disconnect choices fit a narrow screen",await fits());
  await p.evaluate(()=>document.documentElement.style.fontSize="32px");
  const intact=await p.locator("#topic").evaluate(element=>{
    const range=document.createRange();
    for(const word of element.textContent.matchAll(/\S+/gu)){
      range.setStart(element.firstChild,word.index);
      range.setEnd(element.firstChild,word.index+word[0].length);
      if(range.getClientRects().length!==1)return false;
    }
    return true;
  });
  t.check("large type leaves the title legible and Close reachable",intact&&await fits()&&
    await p.getByRole("button",{name:"Close",exact:true}).isVisible());
  await p.evaluate(()=>document.documentElement.style.fontSize="");
  await click("Disconnect now");
  await panel.getByText(/household keeps the tasks/).waitFor();
  t.check("disconnect revokes the key",await send(offer)===401&&await panel.locator("section").count()===0);
  await click("Close");
  await click("Today");
  await p.locator("#open-jobs").click();
  await p.getByText(offer.text,{exact:true}).waitFor();
  t.check("the household keeps the shared task",await p.getByText(offer.text,{exact:true}).count()===1);

  // Let Hub create a key but drop the response. The screen must not
  // create another key to recover or show the existing one again.
  await p.goto(t.brain.url+"hub#access");
  await summary.click();
  let requests=0;
  await p.route("**/api/hub",async route=>{
    if(route.request().postDataJSON()?.action==="connect"){
      requests++;
      await route.fetch();
      return route.abort();
    }
    await route.continue();
  });
  await click("Create key");
  await click("Review keys");
  await panel.getByText("No tasks received yet").waitFor();
  t.check("a lost creation reply leads back to the single unused key",requests===1&&!await key.count()&&
    await panel.locator("section").count()===1&&await fits());
  await p.unroute("**/api/hub");
  await click("Create key");
  await key.waitFor();
  await p.evaluate(()=>{
    Object.defineProperty(document,"hidden",{value:true,configurable:true});
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await key.waitFor({state:"detached"});
  t.check("leaving the tab dismisses the key and the access dialog",await p.locator("#sheet").isHidden());
  t.check("no page errors",!t.errors.length,t.errors.slice(0,2).join(" | "));
});
