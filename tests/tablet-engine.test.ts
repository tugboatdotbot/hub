import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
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
        child.stdin.write(JSON.stringify({action,params})+"\n");
        const response=JSON.parse((await lines.next()).value!);
        assert.equal(response.status,status,response.error);
        return response.result;
      },
      async close(){child.stdin.end();assert.equal((await done)[0],0);}
    };
  }
  const app=launch();
  const first=await app.call("home");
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
  await app.close();
  // Launch the same child with no database path. A demo cannot read or
  // modify the "Travel" widget in this temporary home.
  const demo=launch(true);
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
