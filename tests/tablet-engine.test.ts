import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {spawn} from "node:child_process";
import {createInterface} from "node:readline";
import {once} from "node:events";

test("tablet brain runs privately over pipes, confirms a draft and restores only saved state",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"hub-embedded-"));
  const engine=fileURLToPath(new URL("../tools/tablet-engine.mjs",import.meta.url));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  function launch(demo=false){
    const child=spawn(process.execPath,[engine,demo?"--demo":join(dir,"home.sqlite")],{cwd:dir,env:{
      SystemRoot:process.env.SystemRoot,HOME:dir,TMPDIR:dir,USERPROFILE:dir,TEMP:dir
    }});
    const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
    const done=once(child,"exit");
    t.after(()=>{if(child.exitCode===null)child.kill();});
    return {
      async call(action:string,params={},status=200){
        return (await this.response(action,params,status)).result;
      },
      async response(action:string,params={},status=200){
        child.stdin.write(JSON.stringify({action,params})+"\n");
        const response=JSON.parse((await lines.next()).value!);
        assert.equal(response.status,status,response.error);
        return response;
      },
      async close(){child.stdin.end();assert.equal((await done)[0],0);}
    };
  }
  const app=launch();
  const initial=await app.response("home");
  assert.deepEqual(initial.feedback,{enabled:false,manage:true});
  const first=initial.result;
  assert.equal(first.screen,"local");
  assert.equal(first.kitchen,true);
  assert.equal(first.setup,undefined);
  for(const name of ["pairing","manage","allowKitchen","suggestWidget","speakReply","library.request"])
    await app.call(name,{},403);
  const example=await app.call("widgetExample",{example:"counter"});
  assert.equal(example.kind,"widgetDraft");
  await app.call("widgetExample",{example:"Add tea to my shopping list"},400);
  const idea=await app.call("voiceShortcut",{text:"Make a packing checklist with keys and phone"});
  assert.equal(idea.kind,"review");
  assert.match(idea.message,/Today → Widgets/);
  assert.equal(idea.token,undefined);
  const preview=await app.call("widgetExample",{example:"checklist"});
  assert.deepEqual(preview.items,["keys","wallet"]);
  const edit=await app.call("changeWidget",{token:preview.token,title:"Travel",items:["wallet","towel"]});
  const held=await app.call("conversation",{text:"Make a gardening widget",widgetBuilder:"resume"});
  assert.equal(held.kind,"widgetPending");
  await app.call("installWidget",{token:preview.token,confirmed:true},409);
  await app.call("installWidget",{token:edit.token,confirmed:true});
  const [card]=(await app.call("home")).widgets;
  await app.call("widgetTap",{id:card.id,revision:card.revision,day:card.day,op:"toggle",index:1});
  assert.equal((await app.call("conversation",{text:"Make a gardening widget"})).kind,"review");
  const pending=await app.call("widgetExample",{example:"counter"});
  assert.equal(pending.kind,"widgetDraft");
  await app.call("feedbackSet",{enabled:true});
  const bad=await app.response("command",{text:"Why are the stars green?"},400);
  assert.equal(bad.feedback.reported,false);
  const spoken=await app.response("voiceShortcut",{text:"Why are the stars green?"});
  assert.equal(spoken.feedback.reported,false);
  const answer=await app.response("voiceShortcut",{text:"What time is it?"});
  assert.equal((await app.call("feedbackList")).entries.length,2);
  const wrong=await app.call("feedbackWrong",{id:answer.feedback.id});
  assert.equal(wrong.reported,true);
  const image="data:image/jpeg;base64,"+readFileSync(new URL("../assets/previews/guide.jpg",import.meta.url)).toString("base64");
  const input={text:"Menu is too small",image,requestId:"tablet-report-001"};
  await app.call("command",input,413);
  await app.call("feedbackReport",{...input,image:"x".repeat(352*1024)},413);
  const report=await app.call("feedbackReport",input);
  assert.equal(report.reported,true);
  assert.deepEqual(await app.call("feedbackImage",{id:report.id}),{image});
  await app.close();
  // Launch the same child with no database path. A demo cannot read or
  // modify the "Travel" widget in this temporary home.
  const demo=launch(true);
  assert.equal((await demo.response("home")).feedback,undefined);
  for(const action of ["feedbackSet","feedbackReport","feedbackImage","feedbackList","feedbackWrong","feedbackDelete","feedbackClear"])
    await demo.call(action,{enabled:true},403);
  const family=await demo.call("home");
  assert.equal(family.sample,true);
  assert.ok(family.weather?.title&&family.events.length);
  const weather=await demo.call("conversation",{text:"What’s the weather tomorrow?"});
  assert.equal(weather.kind,"weather");
  assert.match(weather.message,/Sample forecast\. Tomorrow.*°/);
  assert.equal((await demo.call("conversation",{text:"Set a five minute timer",requestId:"example-timer-1"})).kind,"timer");
  assert.equal(family.tasks.length,2);
  assert.equal(family.shopping.items.length,3);
  assert.deepEqual(family.widgets.map((w:{title:string})=>w.title),["Picnic checklist"]);
  assert.deepEqual(family.demoLights,{kitchen:true,porch:false});
  await demo.call("pairing",{},403);
  await demo.call("demoLight",{room:"bedroom",on:true},400);
  await demo.call("demoLight",{room:"porch",on:"no"},400);
  await demo.call("demoLight",{room:"porch",on:true});
  await demo.call("conversation",{text:"Switch the kitchen lights off."});
  await demo.call("addItem",{text:"Demo only",requestId:"demo-only-food"});
  const altered=await demo.call("home");
  assert.deepEqual(altered.demoLights,{kitchen:false,porch:true});
  assert.equal(altered.shopping.items.length,4);
  await demo.close();
  const reset=launch(true);
  const fresh=await reset.call("home");
  assert.deepEqual(fresh.demoLights,family.demoLights);
  assert.equal(fresh.shopping.items.length,3);
  assert.equal(fresh.timers.length,0);
  await reset.close();
  const again=launch();
  assert.deepEqual((await again.response("home")).feedback,{enabled:true,manage:true});
  const rows=(await again.call("feedbackList")).entries;
  assert.equal(rows.length,4);
  assert.ok(rows.every((row:any)=>!row.image));
  await again.call("feedbackWrong",{id:answer.feedback.id},409);
  await again.call("feedbackDelete",{id:report.id});
  await again.call("feedbackImage",{id:report.id},409);
  await again.call("feedbackClear");
  assert.equal((await again.call("feedbackList")).entries.length,0);
  await again.call("feedbackSet",{enabled:false});
  const saved=await again.call("home");
  assert.equal(saved.demoLights,undefined);
  assert.equal(saved.shopping.items.length,0);
  await again.call("demoLight",{room:"porch",on:true},403);
  assert.equal(saved.widgets.length,1);
  assert.equal(saved.widgets[0].title,"Travel");
  assert.equal(saved.widgets[0].tasks[1].done,true);
  await again.call("installWidget",{token:pending.token,confirmed:true},409);
  await again.close();
});
