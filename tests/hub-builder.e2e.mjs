// Trial taps stay on this page. A reviewed installation is the first write,
// with clean progress even if every preview item has been checked.
import {runCheck} from "./harness.mjs";

await runCheck({id:"hub-builder",shots:"previews/v0.2/hub-builder",brain:{lan:false,weather:false}},async t=>{
  const ctx=await t.newContext({viewport:{width:340,height:740},hasTouch:true});
  const page=await ctx.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror",e=>t.errors.push(e.message));
  await page.addInitScript(()=>localStorage.setItem("hub.welcome","later"));
  const changes=[];
  page.on("request",r=>{
    if(!r.url().endsWith("/api/hub"))return;
    const {action,params}=r.postDataJSON();
    if(action!=="home")changes.push({action,params});
  });
  await page.goto(t.brain.url+"hub");
  const preview=page.locator("#widget-draft"),widgets=page.locator("#widgets");
  const button=name=>page.getByRole("button",{name,exact:true});
  const check=name=>preview.getByRole("checkbox",{name,exact:true});
  const fresh=()=>!changes.some(c=>["widgetTap","installWidget","draftWidget"].includes(c.action));
  const fits=()=>page.locator("#content").evaluate(n=>n.scrollWidth<=n.clientWidth+1);
  await page.locator('#dock [data-open="today"]').tap();
  await page.locator("#open-widgets").tap();
  await button("New checklist").tap();
  await check("keys").tap();
  await check("wallet").tap();
  t.check("checking a sample list is local, shows its destination and fits a small phone",
    await preview.getByText(/All done!/).isVisible()&&/Today → Widgets.*Pin on this screen/.test(await preview.textContent())&&
    fresh()&&await fits());
  await t.shot("checklist",page);
  await button("Edit details").tap();
  await preview.getByLabel("Widget name").fill("Beach bag");
  await preview.getByLabel(/Items/).fill("Towel\nGoggles\nSunscreen");
  await button("Update preview").tap();
  await check("Towel").waitFor();
  t.check("trial progress does not transfer to a revised list",
    await preview.getByRole("checkbox",{checked:false}).count()===3&&fresh());
  await check("Towel").tap();
  await button("Install widget").tap();
  await widgets.getByRole("heading",{name:"Beach bag"}).waitFor();
  const writes=()=>changes.filter(c=>c.action==="installWidget");
  t.check("explicit install opens Widgets with a clean list and no automatic pin",
    writes().length===1&&writes()[0].params.confirmed===true&&await preview.isHidden()&&
    await widgets.getByRole("checkbox",{checked:false}).count()===3&&
    !await widgets.locator('[aria-pressed="true"]').count()&&
    !await page.evaluate(()=>localStorage.getItem("hub.widgetDisplay.v1")));
  await page.setViewportSize({width:1097,height:686});
  await button("New counter").tap();
  const more=button("Increase preview count"),less=button("Decrease preview count");
  await more.tap();
  await less.tap();
  t.check("the preview counter stops at zero",await less.isDisabled()&&await preview.getByText("0 today").isVisible());
  await more.tap();
  await more.tap();
  t.check("trial counts can be changed without touching the installed list",
    await preview.getByText("2 today").isVisible()&&await fits()&&writes().length===1);
  await t.shot("counter",page);
  await button("Install widget").tap();
  await widgets.getByText("0 today",{exact:true}).waitFor();
  t.check("both templates install once, with no progress, sharing or model requests",
    changes.every(c=>["widgetExample","changeWidget","installWidget"].includes(c.action))&&writes().length===2&&
    !await widgets.locator('[aria-pressed="true"]').count()&&await widgets.getByRole("heading",{name:"Beach bag"}).count()===1);
  t.check("no page exceptions",!t.errors.length,t.errors.join(" "));
});
