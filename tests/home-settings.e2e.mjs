// Household edits, one paired browser and a catalog import, all disposable.
import {runCheck} from "./harness.mjs";

await runCheck({id:"home-settings",brain:{lan:true}},async t=>{
  await t.openWall();
  await t.call("test.family");
  const ctx=await t.newContext({hasTouch:true,reducedMotion:"reduce",viewport:{width:1280,height:800}});
  const p=await ctx.newPage();
  const $=id=>p.locator("#"+id);
  p.setDefaultTimeout(8000);
  p.on("pageerror",e=>t.errors.push(e.message));
  await p.goto(t.brain.url+"settings");
  await p.locator("#save:enabled").waitFor();
  await p.locator("#theme .tile").first().waitFor();
  await $("add-bin").tap();
  for(const [width,height] of [[1280,800],[931,620],[768,1024],[640,320],[390,844],[320,640]]){
    await p.setViewportSize({width,height});
    const fits=await p.evaluate(()=>{
      const save=document.getElementById("save"),r=save.getBoundingClientRect();
      return document.documentElement.scrollWidth<=innerWidth+1&&
        [...document.querySelectorAll(".jump a:not([hidden])")].every(a=>a.offsetHeight>=44&&document.querySelector(a.hash))&&
        save.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    });
    t.check("settings, section links and Save fit "+width+" × "+height,fits);
    if(!fits)console.log(await p.evaluate(()=>[document.documentElement.scrollWidth,[...document.querySelectorAll("body *")].filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,8).map(e=>e.outerHTML.slice(0,65))]));
  }
  await p.locator("#bins button").last().click();
  await p.setViewportSize({width:1280,height:820});
  await p.locator('a[href="#picture-title"]').click();
  await $("quality").selectOption("still");
  t.check("the current value and unsaved state are clear",await $("picture-value").innerText()==="Still"&&
    /Unsaved/.test(await $("msg").innerText())&&(await t.state()).settings.quality!=="still");
  const ocean=p.getByRole("button",{name:/^Ocean/});
  await ocean.focus();
  await p.keyboard.press("Space");
  t.check("keyboard changes preserve focus and identify the palette",await ocean.evaluate(b=>document.activeElement===b)&&
    /Ocean/.test(await $("theme-current").innerText()));
  await p.locator('a[href="#theme-preview"]').click();
  t.check("preview is one tap away",await $("theme-preview").evaluate(e=>e.getBoundingClientRect().top<innerHeight));
  await t.shot("preview",p);
  const [catalog]=await Promise.all([ctx.waitForEvent("page"),$("catalog-link").click()]);
  await catalog.waitForURL("**/catalog");
  t.check("the original tab retains unsaved colors and painting",await $("quality").inputValue()==="still"&&
    await ocean.getAttribute("aria-pressed")==="true");
  await catalog.close();
  await $("save").click();
  await $("msg").filter({hasText:/Saved\./}).waitFor();
  await p.reload();
  await p.locator("#save:enabled").waitFor();
  await p.locator("#theme-current").filter({hasText:/Ocean/}).waitFor();
  t.check("saved choices survive reopening",await $("quality").inputValue()==="still"&&await $("picture-value").innerText()==="Still");
  await p.locator('.mast [href="/hub#more"]').click();
  await $("tools").waitFor();
  t.check("More returns to the panel without issuing a grant",await $("sheet").isHidden()&&!await p.locator("meadow-qr").count());
  await p.goto(t.brain.url+"catalog#import");
  await p.getByLabel("Recipe JSON").fill("unfinished sample");
  const [more]=await Promise.all([ctx.waitForEvent("page"),p.locator('.mast [href="/hub#more"]').click()]);
  await more.locator("#tools").waitFor();
  t.check("catalog navigation keeps an import local and unsent",await p.getByLabel("Recipe JSON").inputValue()==="unfinished sample"&&
    await more.evaluate(()=>!window.opener));
  await more.close();
  const phone=await t.openPhone({whose:"Lee"});
  await phone.goto(t.brain.phoneUrl+"settings");
  await phone.locator("#whose button").first().waitFor();
  await phone.locator("#quiet-start").fill("21:23");
  await phone.locator("#whose button").last().click();
  await phone.locator("#whose button.on").last().filter({hasText:/shared/}).waitFor();
  t.check("changing phone identity preserves other settings drafts",
    await phone.locator("#quiet-start").inputValue()==="21:23"&&(await t.state()).settings.quietHours.start!=="21:23");
  t.check("no script errors",!t.errors.length,t.errors.join(", "));
});
