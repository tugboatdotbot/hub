// The browser receives made-up transcripts and records reply strings.
// No microphone, speech service, speakers or personal household.
import {runCheck} from "./harness.mjs";
import {speechFixture} from "./hub-speech-fixture.mjs";

await runCheck({id:"hub-share",shots:"previews/v0.2/hub-share",brain:{lan:true,args:["--secure"]}},async t=>{
  await t.openWall();
  await t.setTime(13,10);
  await t.call("test.family");
  const p=await (await t.newContext({viewport:{width:1097,height:686},reducedMotion:"reduce"})).newPage();
  p.setDefaultTimeout(8500);
  p.on("pageerror",e=>t.errors.push(e.message));
  const hear=await speechFixture(p);
  await p.goto(t.brain.url+"hub");
  const $=id=>p.locator("#"+id);
  const modal=$("share-review"),field=$("share-text"),apply=$("share-save"),cancel=$("share-cancel");
  const sent=[];
  p.on("request",r=>{
    if(!r.url().endsWith("/api/hub"))return;
    const b=r.postDataJSON();
    if(["add","postNote","addItem"].includes(b.action))sent.push(b);
  });
  const speakDraft=async words=>{await hear(words);await modal.waitFor();};
  await speakDraft("Could you leave a note for the family saying dinner is in the fridge?");
  t.check("speech shows the note and its audience before sharing",
    await field.inputValue()==="dinner is in the fridge"&&await apply.innerText()==="Post note"&&
    /note access/.test(await $("share-audience").innerText())&&!sent.length);
  await t.shot("note",p);
  await field.fill("Back at six");
  await p.keyboard.press("Escape");
  await $("words").waitFor();
  t.check("Escape keeps the correction without posting it",await $("words").inputValue()==="Leave a note: Back at six"&&!sent.length);
  await $("words").press("Enter");
  await cancel.click();
  t.check("Cancel discards a typed review",!sent.length&&!(await $("words").inputValue())&&await modal.isHidden());

  await speakDraft("Add a task to add tea to the shopping list.");
  t.check("a nested request stays a shared task",await field.inputValue()==="add tea to the shopping list"&&
    await apply.innerText()==="Add task"&&!sent.length);
  await p.setViewportSize({width:360,height:740});
  await field.fill("Collect the library books");
  await field.blur();
  await t.shot("task",p);
  await field.fill("W".repeat(161));
  t.check("overlong speech stays editable",await apply.isDisabled()&&await $("share-error").isVisible()&&
    (await field.inputValue()).length===161);
  await field.fill("Collect the library books");
  await p.setViewportSize({width:650,height:320});
  await field.blur();
  await t.shot("short",p);
  t.check("the short view fits horizontally",await modal.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  await p.setViewportSize({width:1097,height:686});
  const noReply=async route=>{
    if(route.request().postDataJSON()?.action!=="add")return route.continue();
    await route.fetch();
    await route.abort();
  };
  await p.route("**/api/hub",noReply);
  await apply.click();
  await $("share-error").filter({hasText:/No confirmation/}).waitFor();
  await p.unroute("**/api/hub",noReply);
  t.check("a missing response offers an explicit retry and review",
    await apply.innerText()==="Retry"&&await field.evaluate(e=>e.readOnly)&&await cancel.innerText()==="Check tasks");
  await t.shot("retry",p);
  await apply.click();
  await $("tasks").getByText("Collect the library books").waitFor();
  t.check("the same retry adds one task and leaves the shopping list alone",
    sent.length===2&&sent.every(x=>x.action==="add")&&sent[0].params.requestId===sent[1].params.requestId&&
    await $("tasks").locator(".task").count()===1&&await $("badge").isHidden());
  await $("dismiss").click();
  await speakDraft("Write a note that I am at the store");
  await field.fill("Set a five minute timer");
  await apply.click();
  await $("notes").getByText("Set a five minute timer").waitFor();
  t.check("a corrected note is never reinterpreted as a command",
    await $("timers").isHidden()&&sent.at(-1).action==="postNote"&&await $("notes").locator("article").count()===1);
  const replies=await p.evaluate(()=>window.responses);
  t.check("spoken prompts and confirmations use no note or task contents",
    replies.some(s=>/Review the household note/.test(s))&&replies.includes("Posted a note on the wall.")&&
    replies.includes("Added to shared tasks.")&&!replies.some(s=>/library|dinner|store|five minute/i.test(s)));
  await $("dismiss").click();
  await $("shop").click();
  await $("grocery").fill("a note saying this is food");
  await $("grocery").press("Enter");
  await $("shopping").getByText("a note saying this is food").waitFor();
  t.check("typed groceries stay literal too",sent.at(-1).action==="addItem"&&await modal.isHidden());
  await $("dismiss").click();
  for(const [words,panel] of [["Show me the household notes","notes"],["Open shared tasks","jobs"],["Open the calendar","agenda"]]){
    await hear(words);
    await $("voice").filter({hasText:/choose Go/}).waitFor();
    await $("ask").getByRole("button",{name:"Go",exact:true}).click();
    await $(panel).waitFor();
    t.check(words+" opens the existing view on confirmation",sent.length===4);
    await $("dismiss").click();
  }
});
