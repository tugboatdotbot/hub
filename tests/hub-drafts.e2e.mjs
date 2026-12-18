import {runCheck} from "./harness.mjs";

await runCheck({id:"hub-drafts",shots:"previews/v0.2/hub-drafts",brain:{lan:true}},async t=>{
  await t.openWall();
  await t.setTime(13,0);
  await t.call("test.family");
  const p=await (await t.newContext({viewport:{width:1097,height:686},reducedMotion:"reduce"})).newPage();
  p.setDefaultTimeout(11000);
  const $=id=>p.locator("#"+id);
  const open=async id=>{await p.getByRole("button",{name:"Today",exact:true}).click();await $("open-"+id).click();};
  const sent=[];
  p.on("pageerror",e=>t.errors.push(e.message));
  p.on("request",r=>{
    if(!r.url().endsWith("/api/hub"))return;
    const body=r.postDataJSON();
    if(body.action!=="home")sent.push(body.action);
  });
  const refused=await fetch(t.brain.url+"api/hub",{method:"POST",headers:{Origin:new URL(t.brain.url).origin,
    "X-Hub-Drafts":"1","X-Meadow-Token":"invalid-local-page","Content-Type":"application/json"},body:JSON.stringify({action:"home"})});
  t.check("an invalid host token gets no draft key",refused.status===403&&!refused.headers.has("X-Hub-Draft-Key"));
  t.check("a stale PC page can recognize a restart before the next poll",(await refused.json()).code==="page-expired");
  await p.goto(t.brain.url+"hub");
  await $("shop").click();
  await $("grocery").fill("Bartlett pears");
  await $("dismiss").click();
  await open("jobs");
  await $("task").fill("Choose a family photo");
  await $("dismiss").click();
  await p.locator('#dock [data-open="request"]').click();
  await $("words").fill("Leave a note saying dinner at six");
  await $("dismiss").click();
  await open("timer");
  await $("timer-name").fill("Black tea");
  await $("seconds").fill("20");
  await $("timer-name").blur();
  // Widget previews have a short-lived server token and editable fields
  // outside the encrypted handoff. They must stay open on this page.
  const editor=await p.context().newPage();
  editor.setDefaultTimeout(11000);
  editor.on("pageerror",e=>t.errors.push(e.message));
  await editor.goto(t.brain.url+"hub");
  await editor.locator("#shop").click();
  await editor.locator("#grocery").fill("Basil");
  await editor.locator("#dismiss").click();
  const click=async name=>editor.getByRole("button",{name,exact:true}).click();
  await click("Today");
  await editor.locator("#open-widgets").click();
  await click("New checklist");
  await click("Edit details");
  const title=editor.getByLabel("Widget name",{exact:true});
  await title.fill("Garden supplies");
  await title.blur();
  const version="0.2.99-preview.2";
  await t.brain.restart(["--test-version",version]);
  const poll=()=>p.evaluate(()=>window.dispatchEvent(new Event("online")));
  await poll();
  await $("keep-drafts").waitFor();
  const editorPoll=()=>editor.evaluate(()=>window.dispatchEvent(new Event("online")));
  await editorPoll();
  await editor.locator("#new-build").waitFor();
  const blocked=async()=>await editor.locator("#keep-drafts").isHidden()&&
    /widget/i.test(await editor.locator("#update-note").innerText());
  t.check("an edited widget cannot be handed off as an ordinary draft",
    await blocked()&&await title.inputValue()==="Garden supplies"&&await editor.locator("#grocery").inputValue()==="Basil");
  await click("Cancel edits");
  await editorPoll();
  t.check("the preview alone still prevents a partial reload",await blocked()&&await editor.locator("#widget-draft").isVisible());
  await click("Install widget");
  await editor.locator("#reply").filter({hasText:/Copy your widget/}).waitFor();
  t.check("a stale install response leaves the preview available to copy",await editor.locator("#widget-draft").isVisible());
  await click("Discard");
  await editorPoll();
  await editor.locator("#keep-drafts").click();
  await editor.locator("#reply").filter({hasText:/Check your drafts/}).waitFor();
  t.check("discarding just the preview allows the grocery to transfer, with no install",
    await editor.locator("#grocery").inputValue()==="Basil"&&await editor.locator("#widget-draft").isHidden()&&
    !(await t.state()).library.cards.length);
  await editor.close();
  t.check("an expired local page offers recovery without a false connection warning",
    await $("offline").isHidden()&&await $("timer-name").inputValue()==="Black tea"&&sent.length===0);
  await t.shot("update",p);
  for(const [width,height] of [[650,320],[360,740]]){
    await p.setViewportSize({width,height});
    t.check("the reload action is reachable at "+width,await $("keep-drafts").evaluate(button=>{
      const r=button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }));
    await t.shot("update-"+width,p);
  }
  await p.setViewportSize({width:1097,height:686});
  await p.evaluate(()=>{
    const original=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){
      if(k==="hub.update.drafts"&&window.failStorage)throw Error("no storage");
      if(k==="hub.update.drafts")original.call(this,"testCopy",v);
      return original.call(this,k,v);
    };
    window.failStorage=true;
  });
  await $("keep-drafts").click();
  await $("update-note").filter({hasText:/couldn’t keep/}).waitFor();
  t.check("storage unavailable leaves original drafts in place",await $("grocery").inputValue()==="Bartlett pears");
  await p.evaluate(()=>{window.failStorage=false;});
  await $("keep-drafts").click();
  await $("reply").filter({hasText:/Check your drafts/}).waitFor();
  t.check("the new page resumes the timer, never starts or sends anything",
    await p.evaluate(v=>window.HUB_BUILD.startsWith(v+"/"),version)&&await $("timer").isVisible()&&
    await $("timer-name").inputValue()==="Black tea"&&await $("seconds").inputValue()==="20"&&sent.length===0);
  t.check("unsent words appear only in their own controls",
    await $("task").inputValue()==="Choose a family photo"&&await $("words").inputValue()==="Leave a note saying dinner at six"&&
    await $("grocery").inputValue()==="Bartlett pears");
  await t.shot("resumed",p);
  const hidden=await p.evaluate(()=>{
    const temp=sessionStorage.getItem("testCopy");
    return !!temp&&!/pears|photo|dinner|Black tea/.test(temp)&&!sessionStorage.getItem("hub.update.drafts");
  });
  t.check("one encrypted handoff, removed on read",hidden);
  await $("dismiss").click();
  await $("shop").click();
  await $("grocery").press("Enter");
  await $("basket").getByText("Bartlett pears").waitFor();
  t.check("only an explicit tap adds a single grocery after updating",sent.join()==="addItem");
  await p.reload();
  await $("version").waitFor({state:"attached"});
  await p.waitForFunction(()=>document.querySelector("#version").textContent);
  t.check("a second reload never recovers an old draft",await $("words").inputValue()===""&&
    !await $("task").inputValue()&&!await $("timer-name").inputValue());

  await p.evaluate(()=>{
    sessionStorage.setItem("hub.update.drafts",sessionStorage.getItem("testCopy"));
    sessionStorage.removeItem("testCopy");
  });
  await p.addInitScript(()=>{
    const original=Date.now.bind(Date);
    Date.now=()=>original()+61000;
  });
  await p.reload();
  await $("reply").filter({hasText:/draft expired/}).waitFor();
  t.check("an expired handoff cannot refill any field",!await $("words").inputValue()&&!await $("grocery").inputValue()&&
    !await $("timer-name").inputValue()&&!(await p.evaluate(()=>sessionStorage.getItem("hub.update.drafts"))));
  await $("shop").click();
  await $("grocery").fill("Keep on this home only");
  await p.route("**/api/hub",async r=>{
    const response=await r.fetch();
    await r.fulfill({response,status:403,headers:{...response.headers(),"x-hub-build":"changed","x-hub-draft-scope":"other-home"},
      json:{ok:false,error:"Different home"}});
  });
  await poll();
  await $("update-note").filter({hasText:/Copy your drafts/}).waitFor();
  t.check("a different home cannot take over a draft",await $("keep-drafts").isHidden()&&
    await $("grocery").inputValue()==="Keep on this home only"&&!(await p.evaluate(()=>sessionStorage.getItem("hub.update.drafts"))));
});
