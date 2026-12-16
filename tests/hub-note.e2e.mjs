// Type, draw and sign a note on Hub without changing the original wall.
// Interrupt the post before and after it reaches a disposable home.
import {runCheck} from "./harness.mjs";

await runCheck({id:"hub-note",shots:"previews/v0.2/hub-note",brain:{lan:true,args:["--secure"]}},async t=>{
  await t.openWall();
  await t.setTime(14,15);
  await t.call("test.family");
  await t.call("wall.focus",{applet:"note"});
  const original=t.wall.frameLocator("#applet-frame");
  await original.locator("#pad").waitFor();
  const wide={width:1097,height:686};
  const p=await (await t.newContext({viewport:wide,reducedMotion:"reduce"})).newPage();
  p.on("pageerror",e=>t.errors.push(e.message));
  p.setDefaultTimeout(9000);
  await p.goto(t.brain.url+"hub");
  const $=id=>p.locator("#"+id);
  const shell=p.frameLocator("#workspace iframe"),app=shell.frameLocator("#applet-frame");
  const at=css=>app.locator(css);
  const open=p.getByRole("button",{name:"Leave a note",exact:true});
  const field=app.getByLabel("Household note",{exact:true});
  const post=at("#post"),back=shell.locator("#home"),pad=at("#pad");
  const click=label=>app.getByRole("button",{name:label,exact:true}).click();
  const message="I left you a slice of pie.\nIt’s in the fridge.";
  await p.locator('#dock [data-open="today"]').click();
  await open.click();
  await at("#from button").first().waitFor();
  await field.fill("   ");
  t.check("the wall stays on its original pad and whitespace alone cannot be posted",
    await original.locator("#message").isHidden()&&await original.locator("#pad").isVisible()&&await post.isDisabled());
  await field.fill("a".repeat(240));
  await field.press("b");
  t.check("the editor stops at the household limit",await field.inputValue()==="a".repeat(240)&&
    await at("#remaining").innerText()==="0 left");
  await field.fill(message);
  await click("Back soon");
  await click("Gone for a walk");
  t.check("quick notes are editable choices",await field.inputValue()==="Gone for a walk"&&
    await at("#ready [aria-pressed=true]").count()===1);
  await click("Gone for a walk");
  await click("Sam");
  t.check("toggling the preset off returns to the message",await field.inputValue()===message&&
    await at("#from [aria-pressed=true]").innerText()==="Sam");

  // A drawing is stored relative to the paper, even after rotation.
  const stroke=async points=>{
    const rect=await pad.boundingBox();
    const xy=([x,y])=>[rect.x+x*rect.width,rect.y+y*rect.height];
    await p.mouse.move(...xy(points[0]));
    await p.mouse.down();
    for(const point of points.slice(1))await p.mouse.move(...xy(point),{steps:3});
    await p.mouse.up();
  };
  await stroke([[.1,.15],[.2,.4]]);
  await click("Clear drawing");
  await stroke([[.50,.82],[.22,.47],[.20,.35],[.22,.24],[.30,.18],[.39,.19],[.50,.32],
    [.61,.19],[.7,.18],[.78,.24],[.8,.35],[.78,.47],[.50,.82]]);
  await stroke([[.09,.7],[.15,.8]]);
  await click("Undo stroke");
  t.check("drawing controls preserve the message",await at("#undo").isEnabled()&&await field.inputValue()===message);
  await post.focus();
  await t.shot("landscape",p);
  for(const [width,height] of [[686,1097],[320,568],[650,320],[1097,686]]){
    await p.setViewportSize({width,height});
    await field.scrollIntoViewIfNeeded();
    const fits=await at("#composer").evaluate(c=>{
      const r=id=>document.getElementById(id).getBoundingClientRect();
      const sheet=r("sheet"),text=r("message"),submit=r("post");
      const buttons=[...c.querySelectorAll("button")].filter(b=>b.getClientRects().length);
      return c.scrollWidth<=c.clientWidth+1&&Math.abs(sheet.width/sheet.height-4/3)<.02&&
        (sheet.left>=text.right||sheet.top>=text.bottom)&&submit.bottom<=innerHeight+1&&submit.height>=44&&
        submit.top>=c.getBoundingClientRect().bottom-1&&buttons.every(b=>b.offsetHeight>=44);
    });
    t.check("separate paper, message and reachable Post at "+width+" × "+height,fits);
    if(width===686)await t.shot("portrait",p);
    if(width===650)await t.shot("short",p);
  }
  const posting=r=>r.url().endsWith("/api/call")&&r.postDataJSON()?.method==="notes.post";
  const refuse=route=>route.fulfill({status:503,json:{ok:false,error:"No reply. Try again."}});
  let release;
  const hold=new Promise(r=>release=r);
  const delayed=async route=>{
    if(!posting(route.request()))return route.continue();
    await hold;
    await refuse(route);
  };
  await p.route("**/api/call",delayed);
  try{
    await Promise.all([p.waitForRequest(posting),post.click()]);
    await back.click();
    await shell.getByRole("button",{name:"Saving…"}).waitFor();
    t.check("Back waits for the post",await $("workspace").isVisible()&&await post.isDisabled());
  }finally{release();}
  await at("#error").getByText(/No reply/).waitFor();
  await p.unroute("**/api/call",delayed);
  t.check("a failed save keeps the message, author, drawing and retry",await field.inputValue()===message&&
    await at("#from .on").innerText()==="Sam"&&await at("#undo").isEnabled()&&await post.isEnabled()&&await back.isEnabled());

  const drop=async route=>{
    if(!posting(route.request()))return route.continue();
    const response=await route.fetch();
    if(!response.ok())return route.fulfill({response});
    await route.fulfill({status:503,json:{ok:false,error:"Reply lost."}});
  };
  await p.route("**/api/call",drop);
  await post.click();
  await at("#error").getByText(/Reply lost/).waitFor();
  await p.unroute("**/api/call",drop);
  await post.click();
  await $("workspace").waitFor({state:"hidden"});
  await $("open-notes").click();
  await $("notes").getByText("Sam",{exact:true}).waitFor();
  t.check("retry after a lost acknowledgment leaves one signed note with one stroke",
    await $("notes").locator("article").count()===1&&await $("notes").locator("svg path").count()===1&&
    await $("notes").locator("p").textContent()===message);
  t.check("the author and Mark done fit below the drawing on a landscape tablet",
    await $("notes").locator("article").evaluate(el=>{
      const box=document.getElementById("content").getBoundingClientRect();
      const bounds=el.getBoundingClientRect();
      return bounds.top>=box.top-1&&bounds.bottom<=box.bottom+1;
    }));
  await t.shot("read",p);
  await $("notes").getByRole("button",{name:"Mark done"}).click();
  await $("notes").getByText(/No notes/).waitFor();
  await $("reply").getByRole("button",{name:"Undo"}).click();
  await $("notes").locator("svg").waitFor();
  t.check("Undo restores text and drawing",await $("notes").locator("p").textContent()===message);
  await $("up").click();
  await open.click();
  await field.fill("Left the mail by the door");
  await p.route("**/api/call",drop);
  await post.click();
  await at("#error").getByText(/Reply lost/).waitFor();
  await p.unroute("**/api/call",drop);
  await field.fill("Left the mail on the table");
  await post.click();
  await at("#error").getByText(/earlier note/).waitFor();
  t.check("a different draft cannot silently take the place of an earlier post",await field.inputValue()==="Left the mail on the table");
  await back.click();
  await $("open-notes").click();
  await $("notes").getByText("Left the mail by the door").waitFor();
  t.check("leaving that draft alone creates no duplicate",await $("notes").locator("article").count()===2&&
    await $("notes").getByText("Left the mail on the table").count()===0);
});
