// The home computer and standalone tablet have no need for a second device.
// Exercise the real sandbox and the same records as the painting's quick list.
import {runCheck} from "./harness.mjs";
await runCheck({id:"hub-lists",shots:"previews/v0.2/hub-lists",brain:{lan:false}},async t=>{
  await t.openWall();
  await t.setTime(10,30);
  const p=await (await t.newContext({viewport:{width:1097,height:686},reducedMotion:"reduce"})).newPage();
  p.on("pageerror",e=>t.errors.push(e.message));
  p.setDefaultTimeout(9000);
  await p.goto(t.brain.url+"hub");
  const $=id=>p.locator("#"+id);
  const lists=p.getByRole("button",{name:"All lists"});
  const shell=p.frameLocator("#workspace iframe");
  const frame=shell.frameLocator("#applet-frame");
  const field=frame.locator("#field input"), back=shell.locator("#home");
  const item=name=>frame.getByRole("checkbox",{name,exact:true});
  const type=async (el,words)=>{await el.fill(words);await el.press("Enter");};
  await $("shop").waitFor();
  if(await $("later").isVisible())await $("later").click();
  await $("shop").click();
  await type($("grocery"),"Green apples");
  await $("basket").getByText("Green apples").waitFor();
  await $("up").click();
  await t.call("wall.focus",{applet:"timer"});
  await t.wall.locator("#applet-name").getByText("Timer",{exact:true}).waitFor();
  await lists.click();
  await item("Green apples").waitFor();
  t.check("opening a Hub editor leaves the classic wall on its timer",
    await t.wall.evaluate(()=>window.__shell.state().focus)==="timer");
  t.check("same Shopping on an offline home, with no phone prompt",
    await field.isVisible()&&await frame.locator("#hint").isHidden()&&
    await shell.locator("#applet-frame").getAttribute("sandbox")==="allow-scripts");
  await type(field,"Olive oil, Oats, Basil, Garlic, Coffee");
  await item("Coffee").waitFor();
  t.check("comma-separated items and the original grocery appear once",
    await frame.getByRole("checkbox").count()===6&&await field.inputValue()==="");
  await field.blur();
  await t.shot("landscape",p);
  const rotate=async(width,height)=>{
    await p.setViewportSize({width,height});
    // The wall iframe resizes on a later frame than its parent.
    await p.waitForFunction(w=>{
      const stage=document.querySelector("#workspace iframe").contentDocument.getElementById("stage");
      return Math.abs(stage.getBoundingClientRect().width-w)<1;
    },width);
  };
  for(const [width,height] of [[686,1097],[390,740],[840,320]]){
    await rotate(width,height);
    const target=await back.boundingBox();
    t.check("back stays in reach at "+width+" × "+height,target&&target.height>=44&&target.x>=0&&
      target.y+target.height<=height+1&&target.x+target.width<=width+1,JSON.stringify(target));
    if(width===686)await t.shot("portrait",p);
  }
  await item("Coffee").click();
  await frame.locator("#clear").click();
  await item("Coffee").waitFor({state:"detached"});
  await shell.locator("#undo-btn").click();
  await item("Coffee").waitFor();
  t.check("a short landscape window can check, clear and restore the last item",
    await item("Coffee").getAttribute("aria-checked")==="true");
  await rotate(686,1097);
  await frame.locator("#switch").click();
  await shell.getByRole("button",{name:"Back to Lists"}).click();
  await shell.getByRole("button",{name:"Back to Today"}).waitFor();
  t.check("the first Back only closes the chooser",await frame.locator("#new-list").isHidden()&&await field.isVisible());
  await field.fill("Sourdough");
  await t.call("wall.focus",{applet:null});
  await t.wall.locator("#applet").waitFor({state:"hidden"});
  await frame.locator("#switch").click();
  await frame.locator("#new-list").click();
  await type(frame.locator("#name-field input"),"Packing");
  await frame.locator("#switch-name").getByText("Packing",{exact:true}).waitFor();
  t.check("a grocery draft never appears on a new list",await field.inputValue()==="");
  await field.fill("Sun hat");
  await frame.locator("#add").click();
  await item("Sun hat").waitFor();
  t.check("a new list is separate from Shopping",await item("Olive oil").count()===0);
  await frame.locator("#switch").click();
  await frame.locator("#switch-lists").getByRole("button",{name:/Shopping/}).click();
  await item("Green apples").waitFor();
  t.check("the grocery draft survives a wall returning home and switching lists",await field.inputValue()==="Sourdough");
  await field.fill("");
  await frame.getByRole("button",{name:"Green apples",exact:true}).click();
  await type(frame.locator("#item-field input"),"Granny Smith apples");
  await item("Granny Smith apples").waitFor();
  await shell.getByRole("button",{name:"Back to Today"}).waitFor();
  await back.click();
  await $("workspace").waitFor({state:"hidden"});
  t.check("Back lands on the launcher in Today",await $("today").isVisible()&&
    await lists.evaluate(el=>document.activeElement===el));
  await $("open-shopping").click();
  await $("basket").getByText("Granny Smith apples").waitFor();
  t.check("quick Shopping reflects changes made in All lists and excludes packing",
    await $("basket").locator(".grocery-row").count()===5&&await $("bought-items").getByText("Coffee").count()===1&&
    await $("basket").getByText("Sun hat").count()===0);

  // Hold a save so Back arrives before the remaining groceries.
  await $("up").click();
  await lists.click();
  await item("Granny Smith apples").waitFor();
  const isAdd=(req,text)=>req.url().endsWith("/api/call")&&req.postDataJSON()?.method==="records.add"&&
    req.postDataJSON().params.data.text===text;
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  const delay=async route=>{
    if(isAdd(route.request(),"Tomatoes"))await held;
    await route.continue();
  };
  await p.route("**/api/call",delay);
  try{
    await Promise.all([p.waitForRequest(req=>isAdd(req,"Tomatoes")),type(field,"Tomatoes, Onions, Peppers")]);
    await back.click();
    await shell.getByRole("button",{name:"Saving…"}).waitFor();
    t.check("Back waits for the whole batch while a save is in progress",await $("workspace").isVisible());
  }finally{release();}
  await $("workspace").waitFor({state:"hidden"});
  await p.unroute("**/api/call",delay);
  await $("open-shopping").click();
  await $("basket").getByText("Peppers").waitFor();
  t.check("the quick list contains all three additions exactly once",await $("basket").locator(".grocery-row").count()===8);

  // Fail the second grocery after saving the first. Back must not erase
  // the error, and a retry must skip the part that has already arrived.
  await $("up").click();
  await lists.click();
  await item("Peppers").waitFor();
  const stalled=new Promise(resolve=>{release=resolve;});
  const fail=async route=>{
    if(!isAdd(route.request(),"Limes"))return route.continue();
    await stalled;
    await route.fulfill({status:503,json:{ok:false,error:"Check your list and try again."}});
  };
  await p.route("**/api/call",fail);
  try{
    await Promise.all([p.waitForRequest(req=>isAdd(req,"Limes")),type(field,"Lemons, Limes, Oranges")]);
    await back.click();
    await shell.getByRole("button",{name:"Saving…"}).waitFor();
  }finally{release();}
  await frame.locator("#wrong").getByText("Check your list and try again.").waitFor();
  await item("Limes").waitFor({state:"detached"});
  await p.unroute("**/api/call",fail);
  t.check("a failed save keeps the entry available to review",await field.inputValue()==="Lemons, Limes, Oranges"&&
    await item("Lemons").count()===1&&await item("Oranges").count()===0);
  await field.press("Enter");
  await item("Oranges").waitFor();
  await back.click();
  await $("open-shopping").click();
  await $("basket").getByText("Oranges").waitFor();
  t.check("retry keeps items that arrived once and adds the missing ones",
    await $("basket").locator(".grocery-row").count()===11);

  // The editor can finish on a different list from the one put on display.
  await $("up").click();
  await lists.click();
  await item("Oranges").waitFor();
  const choose=async name=>{
    await frame.locator("#switch").click();
    await frame.locator("#switch-lists").getByRole("button",{name}).click();
  };
  const pin=$("pinned-list"), shortcut=$("open-pinned");
  const toggle=async()=>{
    await frame.locator("#options").click();
    await frame.locator("#opt-pin").click();
  };
  await choose(/Packing/);
  await item("Sun hat").waitFor();
  await toggle();
  await choose(/Shopping/);
  await item("Oranges").waitFor();
  await back.click();
  await shortcut.waitFor();
  t.check("Today names the pinned list without showing its contents",
    /Packing/.test(await shortcut.innerText())&&!/Sun hat/.test(await $("today").innerText()));
  await shortcut.click();
  await item("Sun hat").waitFor();
  t.check("the shortcut opens Packing even after switching to Shopping",await item("Oranges").count()===0);
  await back.click();
  await $("workspace").waitFor({state:"hidden"});
  t.check("return to the same Today shortcut",await shortcut.evaluate(el=>document.activeElement===el));
  await p.reload();
  await pin.waitFor();
  t.check("the painting remembers the pin after reloading",
    await pin.getAttribute("aria-label")==="Pinned list, Packing, 1 left"&&!/Sun hat/.test(await p.locator("body").innerText()));
  await t.shot("pinned",p);
  await t.call("notes.post",{text:"Keys by the door"},{as:"applet:note"});
  await p.setViewportSize({width:840,height:320});
  await p.reload();
  await $("note-alert").waitFor();
  await p.evaluate(()=>document.documentElement.style.fontSize="200%");
  t.check("the list and a note both fit a short wall with large text",
    await pin.isVisible()&&await $("messages").evaluate(el=>
      el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1));
  await p.evaluate(()=>document.documentElement.style.removeProperty("font-size"));
  await p.setViewportSize({width:686,height:1097});
  await pin.focus();
  await p.keyboard.press("Enter");
  await item("Sun hat").click();
  await back.click();
  await pin.locator("strong").getByText("All clear").waitFor();
  t.check("Back returns to the painting with a live count and keyboard focus",
    await $("surface").isHidden()&&await pin.evaluate(el=>document.activeElement===el));
  await pin.click();
  await toggle();
  await back.click();
  await $("workspace").waitFor({state:"hidden"});
  await pin.waitFor({state:"hidden"});
  t.check("taking a list off the painting clears both shortcuts and returns focus",await shortcut.evaluate(el=>el.hidden)
    &&await $("painting").evaluate(el=>document.activeElement===el));
  await p.keyboard.press("Enter");
  await lists.click();
  await choose(/Packing/);
  await toggle();
  await back.click();
  await shortcut.waitFor();
  await t.setTime(23,15);
  await p.reload();
  await $("shop").waitFor();
  t.check("quiet hours keep the painting clear while the shortcut remains in Today",
    await pin.isHidden()&&await shortcut.evaluate(el=>!el.hidden));
  await t.setTime(10,30,1);
  await p.reload();
  await $("shop").waitFor();
  t.check("the pin expires after midnight even across a reload",
    await pin.isHidden()&&await shortcut.evaluate(el=>el.hidden));
});
