// A home owner can manage a known PIN on the host. No real people, links or PINs.
import { runCheck } from "./harness.mjs";
await runCheck({id:"owner-pin",shots:"previews/v0.2/owner-pin",brain:{lan:true,args:["--secure"]}},async t=>{
  await t.openWall();
  const p=await (await t.newContext({viewport:{width:1097,height:686},reducedMotion:"reduce"})).newPage();
  p.on("pageerror",e=>t.errors.push(e.message));
  p.setDefaultTimeout(8500);
  const $=id=>p.locator("#"+id);
  const dialog=p.locator("dialog.pinpad");
  const heading=words=>dialog.getByRole("heading",{name:words,exact:true}).waitFor();
  const type=async digits=>{for(const digit of digits)await p.keyboard.press(digit);};
  const tap=async digits=>{for(const digit of digits)await dialog.getByRole("button",{name:digit,exact:true}).click();};
  const message=words=>$("pin-msg").getByText(words).waitFor();
  const set=()=>$("pin-set").click();
  const remove=()=>$("pin-remove").click();
  const change=async()=>{
    await set();
    await heading("Choose a new PIN");
    await type("6815");
    await heading("Repeat the new PIN");
    await type("6815");
    await heading("Enter the current PIN");
  };
  const refresh=()=>p.waitForResponse(r=>r.url().includes("/api/events?"));
  await p.goto(t.brain.url+"settings#pin-title");
  await $("pin-now").getByText(/PIN off/).waitFor();
  t.check("the encrypted home uses local owner controls",await $("screen-access").isVisible()&&
    !/phone/i.test(await $("pin-now").innerText()));
  await $("quiet-start").fill("21:32");
  await set();
  await heading("Choose a PIN");
  await t.shot("choose",p);
  for(const [width,height] of [[1097,686],[686,1097],[390,740],[840,320],[320,568]]){
    await p.setViewportSize({width,height});
    const fits=await dialog.evaluate(el=>{
      const targets=[...el.querySelectorAll("h2,.dots,button")];
      return el.matches(":modal")&&el.scrollWidth<=el.clientWidth+1&&targets.length===15&&targets.every(t=>{
        const r=t.getBoundingClientRect();
        return r.top>=0&&r.bottom<=innerHeight+1&&r.right<=innerWidth+1&&r.left>=0&&(!t.matches("button")||r.height>=44);
      });
    });
    t.check("the whole keypad and heading fit at "+width+" × "+height,fits);
    if(width===840)await t.shot("short",p);
  }
  await type("59");
  await p.keyboard.press("Backspace");
  t.check("Backspace removes one digit without showing the sequence",await dialog.locator(".dot.full").count()===1);
  await type("183");
  await heading("Enter it again");
  await type("5184");
  await message(/didn't match/);
  t.check("a mismatch leaves setup unchanged",!(await t.state()).lock.pin);
  await set();
  await heading("Choose a PIN");
  await tap("5183");
  await heading("Enter it again");
  await tap("5183");
  await message("The PIN is set.");
  await $("pin-remove").waitFor();
  t.check("a new PIN leaves the owner's unrelated settings draft intact",await $("quiet-start").inputValue()==="21:32");
  await p.setViewportSize({width:1097,height:686});
  await t.call("lock.unlock",{pin:"5183"});
  const pairing=(await t.state()).phone.generation;
  await change();
  await type("1357");
  await message(/not the PIN/);
  t.check("an earlier unlock cannot approve a PIN change",await $("pin-msg").evaluate(e=>e.classList.contains("bad"))&&
    (await t.state()).lock.pin);
  await change();
  await p.keyboard.press("Escape");
  await dialog.waitFor({state:"detached"});
  t.check("Escape cancels and returns focus",await $("pin-set").evaluate(el=>document.activeElement===el));
  await change();
  await p.evaluate(()=>{
    Object.defineProperty(document,"hidden",{configurable:true,value:true});
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.hidden;
  });
  t.check("leaving the tab cancels the unfinished change",await dialog.count()===0);
  await change();
  await t.shot("confirm",p);
  await Promise.all([refresh(),type("5183")]);
  await message("PIN changed.");
  await t.waitFor(()=>!window.__shell.state().lock.open);
  t.check("the change closes previous unlocks and does not echo the digits",
    !(await t.state()).lock.open&&!/6815|5183/.test(await $("pin-msg").innerText()));
  t.check("a change retires the previous pairing code",(await t.state()).phone.generation>pairing);
  await remove();
  await heading("Remove the PIN?");
  await t.shot("remove",p);
  await dialog.getByRole("button",{name:"Cancel"}).click();
  t.check("cancel leaves protection in place",(await t.state()).lock.pin);
  await remove();
  await heading("Remove the PIN?");
  await type("5183");
  await message(/not the PIN/);
  t.check("the previous PIN cannot turn protection off",(await t.state()).lock.pin);
  await remove();
  await heading("Remove the PIN?");
  // A failed connection must never make the screen report success or
  // quietly resubmit a request that could have reached the home already.
  let tries=0;
  const offline=async route=>{
    if(route.request().postDataJSON()?.method!=="lock.managePin")return route.continue();
    tries++;
    await route.abort();
  };
  await p.route("**/api/call",offline);
  await type("6815");
  await message(/confirm the change/);
  await p.unroute("**/api/call",offline);
  t.check("a lost connection prompts review and no automatic retry",tries===1&&(await t.state()).lock.pin);
  await remove();
  await heading("Remove the PIN?");
  await type("6815");
  await message("The PIN is removed.");
  await $("pin-now").getByText(/PIN off/).waitFor();
  t.check("only the current PIN confirms removal and quiet hours still await Save",
    !(await t.state()).lock.pin&&await $("quiet-start").inputValue()==="21:32"&&(await t.state()).settings.quietHours.start!=="21:32");
});
