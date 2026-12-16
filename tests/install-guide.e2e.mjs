import assert from "node:assert/strict";
import { join } from "node:path";
import { browserLaunch,playwright } from "./harness.mjs";

const browser=await playwright().chromium.launch(browserLaunch());
try{
  const page=await browser.newPage();
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",request=>{if(!request.url().startsWith("file:"))errors.push("External request: "+request.url())});
  await page.goto(new URL("../docs/install.html",import.meta.url).href);
  await page.locator(".brand img").evaluate(img=>img.decode());
  for(const [width,height] of [[1280,830],[360,780]]){
    await page.setViewportSize({width,height});
    for(const mode of ["tablet","pc","both"]){
      await page.locator('[data-mode="'+mode+'"]').click();
      assert.equal(await page.locator("section[id]:visible").count(),1);
      assert(await page.locator("#"+mode).isVisible());
      assert.equal(await page.locator("[data-mode][aria-pressed=true]").count(),1);
      assert.equal(await page.locator("#links a").count(),0,"Review this check before enabling store listings");
      assert(await page.locator("#availability").isVisible());
      const details=page.locator("#"+mode+" details");
      await details.locator("summary").click();
      assert(await details.locator("p").isVisible());
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await details.locator("summary").click();
      if(process.env.HUB_GUIDE_SHOTS && mode==="tablet"){
        await page.screenshot({path:join(process.env.HUB_GUIDE_SHOTS,"guide-"+width+".png"),fullPage:true});
      }
    }
    for(const name of ["today","guide","wall"]){
      await page.locator('[data-shot="'+name+'"]').click();
      await page.locator("#view").evaluate(img=>img.decode());
      assert((await page.locator("#view").getAttribute("src")).endsWith(name+".jpg"));
    }
  }
  assert.deepEqual(errors,[]);
  console.log("6 of 6 setup checks passed");
}finally{await browser.close()}
