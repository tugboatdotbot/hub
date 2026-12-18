// Check the final cascade on actual controls. Reading theme variables alone
// misses a selected control whose background is reset by a later rule.
import {runCheck} from "./harness.mjs";
import {contrast,toHex} from "../src/shared/theme.js";

await runCheck({id:"hub-widget-contrast",shots:"previews/v0.2/hub-widget-contrast",
  brain:{lan:false,weather:false}},async t=>{
  const ctx=await t.newContext({viewport:{width:686,height:1097},hasTouch:true,reducedMotion:"reduce"});
  const page=await ctx.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror",e=>t.errors.push(e.message));
  await page.addInitScript(()=>localStorage.setItem("hub.welcome","later"));
  await page.goto(t.brain.url+"hub");
  const tap=name=>page.getByRole("button",{name,exact:true}).tap();
  const panel=page.locator("#widgets"),preview=page.locator("#widget-draft");
  const editor=page.locator("#widget-editor"),days=editor.locator(".reminder-clock button");
  const color=rgb=>toHex(rgb.match(/\d+/g).map(Number));
  const contrastCheck=async(name,buttons,pseudo="")=>{
    const pairs=await buttons.evaluateAll((nodes,part)=>nodes.map(node=>{
      const style=getComputedStyle(node,part||null);
      return [style.color,style.backgroundColor];
    }),pseudo);
    const values=pairs.map(([fg,bg])=>fg.startsWith("rgb(")&&bg.startsWith("rgb(")?contrast(color(fg),color(bg)):0);
    const least=Math.min(...values);
    t.check(name,values.length>0&&least>=4.5,"Minimum contrast "+least.toFixed(2));
  };
  const fits=buttons=>buttons.evaluateAll(nodes=>{
    const panel=document.getElementById("content");
    return panel.scrollWidth<=panel.clientWidth+1&&nodes.length>0&&nodes.every(b=>
      b.scrollWidth<=b.clientWidth+1&&b.offsetWidth>=44&&b.offsetHeight>=44);
  });
  // Apply the kit's night palette explicitly. Hub's evening painting alone
  // darkens the artwork without switching the controls to the night tokens.
  const theme=night=>page.evaluate(on=>document.documentElement.toggleAttribute("data-night",on),night);
  await page.locator('#dock [data-open="today"]').tap();
  await page.locator("#open-widgets").tap();
  await tap("New checklist");
  await preview.getByRole("checkbox",{name:"wallet",exact:true}).tap();
  t.check("the checked preview keeps its name and exposes its state separately",
    await preview.getByRole("checkbox",{name:"wallet",exact:true,checked:true}).count()===1,await preview.locator('[aria-checked=true]').ariaSnapshot());
  await tap("Edit details");
  const schedule=editor.getByRole("checkbox",{name:"Schedule a reminder",exact:true});
  await schedule.check();
  const weekdays=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
  const chosen=["Tuesday","Thursday"];
  for(const name of weekdays)if(!chosen.includes(name))await tap(name);
  const group=editor.getByRole("group",{name:"Show on"});
  const states=await Promise.all(weekdays.map(name=>group.getByRole("button",{name,exact:true,pressed:chosen.includes(name)}).count()));
  t.check("schedule is checked and full weekday names expose the two selected days",
    await schedule.isChecked()&&states.every(n=>n===1)&&await editor.getByText(/2 days a week/).isVisible());
  await page.setViewportSize({width:280,height:520});
  for(const night of [false,true]){
    await theme(night);
    const mode=night?"night":"day";
    await contrastCheck(mode+" selected weekdays",editor.locator('[aria-pressed=true]'));
    await contrastCheck(mode+" unselected weekdays",editor.locator('[aria-pressed=false]'));
    t.check(mode+" weekdays fit a narrow editor without splitting words",await days.count()===7&&await fits(days)&&
      await days.evaluateAll(nodes=>nodes.every(b=>{
        const label=document.createRange();
        label.selectNodeContents(b);
        return label.getClientRects().length===1;
      })));
    await days.first().scrollIntoViewIfNeeded();
    await t.shot("week-"+mode,page);
  }
  await tap("Thursday");
  t.check("the last selected day remains readable and cannot be deselected",
    await group.getByRole("button",{name:"Tuesday",pressed:true}).isDisabled());
  await contrastCheck("last selected weekday",editor.locator('[aria-pressed=true]'));
  await tap("Cancel edits");
  await tap("Install widget");
  await panel.getByRole("checkbox",{name:"wallet",exact:true}).tap();
  const done=panel.locator('[aria-checked=true]');
  await done.waitFor();
  t.check("the checked row keeps its name and exposes its state separately",
    await panel.getByRole("checkbox",{name:"wallet",exact:true,checked:true}).count()===1,await done.ariaSnapshot());
  await tap("New counter");
  await tap("Install widget");
  await panel.locator("article").filter({hasText:"Cups of coffee"}).getByRole("button",{name:"Pin on this screen"}).tap();
  const pins=panel.locator(".widget-heading button");
  const selected=panel.getByRole("button",{name:"Unpin from this screen",pressed:true,exact:true});
  await selected.waitFor();
  await page.setViewportSize({width:686,height:1097});
  for(const night of [false,true]){
    await theme(night);
    const mode=night?"night":"day";
    await contrastCheck(mode+" selected pin",selected);
    await contrastCheck(mode+" unselected pin",panel.locator('.widget-heading [aria-pressed=false]'));
    await contrastCheck(mode+" completed task",done);
    await contrastCheck(mode+" visible checkmark",done,"::before");
    await t.shot("pins-"+mode,page);
  }
  for(const [width,height] of [[320,568],[568,320],[280,520]]){
    await page.setViewportSize({width,height});
    await selected.scrollIntoViewIfNeeded();
    t.check("both pin controls stay readable and tappable at "+width+"×"+height,await pins.count()===2&&await fits(pins));
  }
  await t.shot("narrow",page);
  await selected.tap();
  t.check("unpin restores both controls",await panel.getByRole("button",{name:"Pin on this screen",pressed:false,exact:true}).count()===2);
  t.check("no page errors",!t.errors.length,t.errors.join(" "));
});
