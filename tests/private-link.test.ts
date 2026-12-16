import test from "node:test";
import {fileURLToPath} from "node:url";
import {mkdirSync} from "node:fs";
import {Wall} from "../src/core/wall.ts";
import {WALL} from "../src/core/lock.ts";
import {loadRegistry} from "../src/core/registry.ts";
import {hubRequest} from "../src/core/hub.ts";
import {startPhoneServer} from "../src/core/phone-server.ts";
import {linked} from "./linked-client.ts";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {privateLink} from "../src/core/private-link.ts";
import {Pairing} from "../src/core/phone.ts";
import {openDatabase} from "../src/core/db.ts";

test("identity survives changes of address, invitations expire and a replaced home cannot reuse a credential",t=>{
  const root=mkdtempSync(join(tmpdir(),"Hub TLS "));
  const path=join(root,"home"),db=openDatabase(":memory:");
  t.after(()=>{db.close();rmSync(root,{recursive:true,force:true});});
  const id=privateLink(path);
  const a=new Pairing(db,8841,id);
  assert("error" in a.pair(a.code,1));
  a.invite(5);
  assert("error" in a.pair(a.code,90005));
  a.invite(90006);
  const result=a.pair(a.code,90007);
  assert("key" in result);
  const b=new Pairing(db,8481,privateLink(path));
  b.primary="192.168.2.10";
  assert(b.knows(result.key));
  const other=new Pairing(db,8841,privateLink(join(root,"another")));
  assert(!other.knows(result.key));
  assert.equal(other.device(result.key),null);
  assert(!new Pairing(db,8841).knows(result.key));
  writeFileSync(path+".identity","broken");
  assert.throws(()=>privateLink(path));
});

test("ten address changes keep two screens, reconcile one write and revoke just one screen",async t=>{
  const profile=mkdtempSync(join(tmpdir(),"Hub recovery "));
  const root=join(profile,"Tugboat Hub","Home");
  mkdirSync(root,{recursive:true});
  const path=join(root,"household.sqlite3");
  const ext=fileURLToPath(new URL("../src/extensions",import.meta.url));
  const reg=loadRegistry(ext);
  const paths={extensions:ext,shell:fileURLToPath(new URL("../src/shell",import.meta.url)),sceneBuild:join(profile,"scene"),art:"",theme:()=>""};
  t.after(()=>rmSync(profile,{recursive:true,force:true,maxRetries:5}));
  let key="",other="",device="",deadline=0;
  const pin=privateLink(path).pin;
  for(let cycle=0;cycle<=10;cycle++){
    const db=openDatabase(path);
    const wall=new Wall(db,reg,{tickMs:30000,test:false,weather:false});
    const address=cycle%2?"127.0.0.2":"127.0.0.1";
    const pairing=wall.phone=new Pairing(db,0,privateLink(path));
    const server=await startPhoneServer(wall,pairing,paths,0,address);
    try{
      const port=(server.address() as import("node:net").AddressInfo).port;
      const tablet=linked(profile,"https://"+address+":"+port,pin);
      const post=async(action:string,params={},token=key)=>{
        const res=await tablet("/api/hub",token,{action,params});
        assert.equal(res.status,200);
        return (await res.json()).result;
      };
      const requestId="retry-grocery-0001";
      if(!cycle){
        for(let i=0;i<2;i++){
          pairing.invite();
          const token=(await (await tablet("/pair","",{code:pairing.code})).json()).token;
          if(i===0)key=token;else other=token;
        }
        device=pairing.device(key)!.id;
        const older=new Pairing(db,0);
        const old=older.pair(older.code);
        assert("key" in old);
        const overview=hubRequest(wall,WALL,"manage",{}) as {screens:{id:string}[],inactive:{id:string}[]};
        assert.deepEqual(overview.inactive.map(d=>d.id),[old.device]);
        assert.equal(overview.screens.length,2);
        assert.throws(()=>hubRequest(wall,WALL,"allowKitchen",{device:old.device}));
        assert.ok(older.knows(old.key),"access review alone must not delete an older device");
        const still="/shell/hub-art/painting.jpg";
        assert.equal((await tablet(still)).status,401);
        const jpg=await tablet(still,key);
        assert.equal(jpg.status,200);
        assert.deepEqual([...new Uint8Array(await jpg.arrayBuffer()).slice(0,3)],[255,216,255]);
        const dir=join(paths.sceneBuild,"tablet");
        mkdirSync(join(dir,"assets"),{recursive:true});
        writeFileSync(join(dir,"meadow2.html"),'<script src="./assets/meadow2-current.js"></script>');
        for(const name of ["current","previous"])writeFileSync(join(dir,"assets","meadow2-"+name+".js"),"");
        assert.equal((await tablet("/shell/hub-art/assets/meadow2-current.js",key)).status,200);
        assert.equal((await tablet("/shell/hub-art/assets/meadow2-previous.js",key)).status,404);
        for(const route of ["/wall","/settings","/scene/meadow/meadow2.html","/api/registry"])
          assert.equal((await tablet(route,key)).status,403);
        assert.equal((await post("home")).applets,undefined);
        assert.equal((await tablet("/api/hub",other,{action:"receipt",params:{requestId}})).status,403);
        hubRequest(wall,WALL,"allowKitchen",{device:pairing.device(other)!.id});
        for(const action of ["allowKitchen","showShopping"])hubRequest(wall,WALL,action,{device});
        await post("voiceShortcut",{requestId,text:"Add limes to the shopping list"});
        wall.call("applet:note","notes.post",{text:"Bread in the oven",strokes:[{w:.01,pts:[[.2,.1],[.3,.4]]}]});
        assert.equal((await post("home")).notes,null);
        assert.equal((await tablet("/api/hub",key,{action:"readNotes",params:{}})).status,403);
        assert.equal((await tablet("/api/hub",key,{action:"showNotes",params:{device}})).status,403);
        hubRequest(wall,WALL,"showNotes",{device});
        for(const path of ["/shell/hub-timer.js","/shell/hub-chime.js","/shell/hub-share.js"]){
          assert.equal((await tablet(path,key)).status,200);
          assert.equal((await tablet(path)).status,401);
        }
        assert.equal((await tablet("/shell/cards.js",key)).status,200);
        assert.equal((await tablet("/shell/cards.js")).status,401);
        const [n]=await post("readNotes");
        assert.equal(n.text,"Bread in the oven");
        assert.equal(n.strokes.length,1);
        for(const action of ["doneNote","reopenNote"])
          assert.equal((await tablet("/api/hub",key,{action,params:{id:n.id,revision:n.revision}})).status,403);
      }
      const start={label:"Brown rice",seconds:1500,requestId:"rice-timer-001"};
      const saved=await post("startTimer",start);
      if(!cycle)deadline=saved.timer.dueAt;
      assert.equal(saved.timer.dueAt,deadline);
      const state=await post("home");
      assert.equal(state.timers.length,1);
      assert.equal(state.timers[0].id,saved.timer.id);
      const second=(await post("home",{},other)).timers[0];
      assert.equal(second.label,"Brown rice");
      assert.equal(second.id,undefined);
      assert.equal((await tablet("/api/hub",other,{action:"cancelTimer",params:{id:saved.timer.id}})).status,403);
      assert.equal(state.display,false);
      assert.deepEqual(Object.keys(state.notes[0]).sort(),["id","revision"]);
      assert.equal((await post("home",{},other)).notes,null);
      assert.equal((await post("home")).shopping.items.length,1);
      assert.equal((await post("receipt",{requestId})).confirmed,true);
      assert.equal((await post("receipt",{requestId},other)).confirmed,false);
      if(cycle===10){
        await post("undoShopping",{requestId});
        await post("voiceShortcut",{requestId,text:"Add limes to the shopping list"});
        assert.equal((await post("home")).shopping.items.length,0);
        hubRequest(wall,WALL,"hideNotes",{device});
        assert.equal((await post("home")).notes,null);
        assert.equal((await tablet("/api/hub",key,{action:"readNotes",params:{}})).status,403);
        hubRequest(wall,WALL,"stopKitchen",{device});
        assert.equal((await post("home")).timers[0].label,"Timer");
        assert.equal((await tablet("/api/hub",key,{action:"startTimer",params:start})).status,403);
        pairing.remove(device);
        assert.equal((await tablet("/hub",key)).status,401);
        assert.equal((await tablet("/hub",other)).status,200);
      }
    }finally{
      await new Promise<void>(ok=>{server.close(()=>ok());server.closeAllConnections();});
      wall.stop();db.close();
    }
  }
});
