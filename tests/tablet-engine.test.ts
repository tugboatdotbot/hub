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
  function launch(){
    const child=spawn(process.execPath,[engine,join(dir,"home.sqlite")],{cwd:dir,env:{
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
  const preview=await app.call("voiceShortcut",{text:"Make a packing checklist with keys and phone"});
  assert.deepEqual(preview.items,["keys","phone"]);
  const edit=await app.call("changeWidget",{token:preview.token,title:"Travel",items:["wallet","towel"]});
  const held=await app.call("conversation",{text:"Make a gardening widget",widgetBuilder:"resume"});
  assert.equal(held.kind,"widgetPending");
  await app.call("installWidget",{token:preview.token,confirmed:true},409);
  await app.call("installWidget",{token:edit.token,confirmed:true});
  const [card]=(await app.call("home")).widgets;
  await app.call("widgetTap",{id:card.id,revision:card.revision,day:card.day,op:"toggle",index:1});
  const pending=await app.call("conversation",{text:"Make a gardening widget"});
  assert.equal(pending.kind,"widgetDraft");
  await app.close();
  const again=launch();
  const saved=await again.call("home");
  assert.equal(saved.widgets.length,1);
  assert.equal(saved.widgets[0].title,"Travel");
  assert.equal(saved.widgets[0].tasks[1].done,true);
  await again.call("installWidget",{token:pending.token,confirmed:true},409);
  await again.close();
});
