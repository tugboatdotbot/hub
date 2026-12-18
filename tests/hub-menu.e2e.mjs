// Real Hub pages and disposable homes. No microphone or account setup.
import {runCheck} from "./harness.mjs";

await runCheck({id:"hub-menu",brain:{lan:true,args:["--secure","--photo"]}},async t=>{
  const ctx=await t.newContext({hasTouch:true,reducedMotion:"reduce"});
  const page=await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror",e=>t.errors.push(e.message));
  const $=id=>page.locator("#"+id);
  const focus=id=>$(id).evaluate(b=>document.activeElement===b);
  const key=k=>page.keyboard.press(k);
  const home=t.brain.url+"hub";
  const tools=$("tools-button");
  await page.goto(home);
  await $("later").tap();
  await tools.focus();
  await key("Enter");
  t.check("the labeled button opens one settings panel and announces it",await focus("heading")&&
    await tools.getAttribute("aria-expanded")==="true"&&await $("heading").innerText()==="More & settings");
  t.check("a test home without feedback offers neither logging nor reports",
    await $("feedback-open").isHidden()&&await $("report-bug").isHidden()&&await $("feedback-notice").isHidden());
  for(const [width,height] of [[1280,800],[850,540],[849,540],[686,1097],[390,844],[320,600],[640,320]]){
    await page.setViewportSize({width,height});
    const fits=await $("surface").evaluate(panel=>{
      const r=panel.getBoundingClientRect(),content=document.getElementById("content");
      const controls=[...panel.querySelectorAll("nav>*:not([hidden])")];
      return Math.abs(r.x+r.width/2-innerWidth/2)<1&&r.top>=0&&r.bottom<=innerHeight+1&&
        content.scrollWidth<=content.clientWidth+1&&content.clientHeight>=80&&
        controls.length===4&&controls.every(b=>b.offsetHeight>=44);
    });
    t.check("stable, reachable menu at "+width+" × "+height,fits);
  }
  await key("Escape");
  t.check("Escape returns focus to More",await focus("tools-button")&&await tools.getAttribute("aria-expanded")==="false");
  await page.setViewportSize({width:390,height:844});
  await page.locator('#dock [data-open="today"]').tap();
  const today=page.locator('#today [data-open="tools"]');
  await today.tap();
  await $("getting-started").tap();
  await $("up").tap();
  await $("up").tap();
  t.check("setup returns through More to the Today shortcut",await today.evaluate(b=>document.activeElement===b));
  await $("shop").tap();
  await $("grocery").fill("Green pears");
  await tools.tap();
  t.check("an unfinished shopping item changes the back destination",await $("up").getAttribute("aria-label")==="Back to Shopping list"&&await $("draft-links").isVisible());
  const [settings]=await Promise.all([ctx.waitForEvent("page"),$("home-settings").click()]);
  await settings.locator("#town").waitFor({state:"attached"});
  t.check("settings opens separately with no draft or opener",await settings.evaluate(()=>!window.opener&&!document.body.innerText.includes("Green pears")));
  await settings.close();
  await key("Escape");
  t.check("the unsent item is still editable",await $("grocery").isVisible()&&await $("grocery").inputValue()==="Green pears");
  await $("grocery").fill("");
  await tools.tap();
  await $("getting-started").tap();
  await page.locator("#setup-steps button").filter({hasText:"Voice"}).tap();
  t.check("Voice goes directly to voice settings",await focus("voice-title")&&await $("motion-state").isVisible());
  await $("dismiss").tap();
  await page.goto(home+"#voice");
  await $("voice-title").waitFor();
  t.check("a direct link focuses Voice without turning anything on",await focus("voice-title")&&
    await $("wake").getAttribute("aria-pressed")==="false"&&await $("sheet").isHidden());
  t.check("no script errors",!t.errors.length,t.errors.join(", "));
});
