import test,{type TestContext} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {createServer} from "node:http";
import {once} from "node:events";
import {openDatabase,getKV} from "../src/core/db.ts";
import {Library} from "../src/core/library.ts";
import {Wall} from "../src/core/wall.ts";
import {loadRegistry} from "../src/core/registry.ts";
import {WALL} from "../src/core/lock.ts";
import {Pairing} from "../src/core/phone.ts";
import {hubRequest} from "../src/core/hub.ts";
import {planPublic,type Plan} from "../src/core/public-search.ts";
import {type PublicOptions} from "../src/core/public-widgets.ts";
const registry=loadRegistry(fileURLToPath(new URL("../src/extensions",import.meta.url)));
const prompt="When is the next low tide in Moon Bay?";
const plan:Plan={family:"tides",place:"Moon Bay",direction:"low",topic:"",metric:""};
const station={id:"8000001",name:"Moon Bay",state:"MA"};
const minute=60000;

function home(t:TestContext){
  const dir=mkdtempSync(join(tmpdir(),"public-widget-test-"));
  const db=openDatabase(join(dir,"disposable.sqlite3"));
  let time=Date.parse("2026-12-18T10:00:00Z"),calls=0,offline=false;
  let hold:Promise<void>|undefined;
  const requests:string[]=[];
  let signal:AbortSignal|undefined;
  const options:PublicOptions={
    time:()=>time,
    planner:async input=>{assert.equal(input,prompt);calls++;return plan;},
    transport:(_hosts,s)=>async url=>{
      signal=s;
      requests.push(url);
      await hold;
      if(offline)throw Error("never relay provider errors");
      if(url.includes("/datagetter"))return {predictions:[
        {type:"L",t:"2026-12-18 10:07",v:"0.5"},{type:"L",t:"2026-12-18 22:36",v:"0.1"}
      ]};
      if(url.includes("/8000001.json"))return {stations:[{...station,timezonecorr:-5,observedst:true}]};
      return {stations:[station]};
    }
  };
  const libraries:Library[]=[];
  const make=(enabled=true)=>{
    const lib=new Library(db,registry,()=>{},enabled?{publicData:options,model:{chatgpt:true}}:{});
    libraries.push(lib);return lib;
  };
  const lib=make();
  const request=(a:string,p:any={},local=true)=>lib.request(a,p,local);
  const search=async()=>(await request("publicSearch",{prompt})).choices[0];
  const install=async(c:any)=>request("publicInstall",{token:c.token,title:c.title});
  t.after(()=>{for(const l of libraries)l.stop();db.close();rmSync(dir,{recursive:true,force:true});});
  return {db,lib,make,request,install,search,requests,calls:()=>calls,advance:(n:number)=>time+=n*minute,
    fail:(x:boolean)=>offline=x,hold:(x:Promise<void>)=>hold=x,signal:()=>signal};
}

test("search plans contain public words only and send no household or service data to the model",async t=>{
  let answer:any=plan;
  const bodies:any[]=[];
  const service=createServer(async(req,res)=>{
    let raw="";for await(const bytes of req)raw+=bytes;
    bodies.push(JSON.parse(raw));
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(answer)}}]}));
  });
  service.listen(0,"127.0.0.1");await once(service,"listening");
  t.after(()=>service.close());
  const address=service.address();
  assert.ok(address&&typeof address!=="string");
  const model={base:"http://127.0.0.1:"+address.port,model:"test",local:true};
  const check=(text:string)=>planPublic(text,model,new AbortController().signal);
  for(const x of ["My home address", "https://example.test","secret=abc","Test@foo.test","Call 555-1234"])
    await assert.rejects(check(x));
  assert.equal(bodies.length,0);
  assert.deepEqual(await check(prompt),plan);
  assert.equal(bodies[0].messages.length,2);
  assert.equal(bodies[0].messages[1].content,prompt);
  assert.equal(bodies[0].store,false);
  assert.equal(bodies[0].response_format.json_schema.name,"public_query");
  answer={...plan,direction:"next"};
  assert.deepEqual(await check("Next high and low tides at Moon Bay"),answer);
  for(const bad of [{place:"Other"},{family:"unsupported"},{url:"https://example.test"},{direction:"high"}]){
    answer={...plan,...bad};await assert.rejects(check(prompt));
  }
  answer={family:"city",topic:"beach",metric:"wind speed",place:"Chicago",direction:"next"};
  assert.deepEqual(await check("Show Chicago beach wind speed"),answer);
  answer.metric="private";
  await assert.rejects(check("Show Chicago beach wind speed"));
});
test("only an eligible PC can search and install a current, unaltered choice, even with auto-sharing",async t=>{
  const h=home(t);
  assert.equal((await h.request("list")).publicData,true);
  assert.equal((await h.request("list",{},false)).publicData,undefined);
  await assert.rejects(h.request("publicSearch",{prompt},false),{status:403});
  await assert.rejects(h.request("publicSearch",{prompt,url:"bad"}));
  await assert.rejects(h.make(false).request("publicSearch",{prompt},true));
  await h.request("autoShare",{enabled:true});
  const c=await h.search();
  assert.equal(h.calls(),1);
  assert.equal(c.lines[0].name,"Next low tide");
  assert.equal(c.expiresAt,c.checkedAt+7*minute);
  assert.equal(h.lib.live(Date.now()).cards.length,0);
  assert.equal(getKV(h.db,"public.widgets.v1",null),null);
  const p={title:"Harbor",token:c.token};
  await assert.rejects(h.request("publicInstall",p,false),{status:403});
  await assert.rejects(h.request("publicInstall",{...p,source:"other"}));
  await assert.rejects(h.request("publicInstall",{...p,title:"<html>"}));
  await assert.rejects(h.make().request("publicInstall",p,true));
  const {added,items,queue}=await h.request("publicInstall",p);
  const item=items.find((a:any)=>a.id===added);
  assert.equal(item.title,"Harbor");
  assert.equal(item.publicSource.status,"fresh");
  assert.equal(item.publicSource.expiresAt,c.expiresAt);
  assert.equal(item.shareable,false);
  assert.deepEqual(queue,[]);
  await assert.rejects(h.request("publicInstall",p));
  for(const action of ["submit","export","configure","update","rollback"])await assert.rejects(h.request(action,{id:added}));
  await assert.rejects(h.request("remove",{id:added},false));
  const stored=JSON.stringify(getKV(h.db,"public.widgets.v1",null));
  for(const privateValue of [prompt,c.token,c.lines[0].value])assert.ok(!stored.includes(privateValue));
  assert.equal(h.calls(),1);
});
test("expired previews and failed readings never install",async t=>{
  const h=home(t);
  const c=await h.search();
  h.advance(7);
  await assert.rejects(h.install(c),/expired/);
  h.fail(true);
  const retry=h.make();
  await assert.rejects(retry.request("publicSearch",{prompt},true),/Couldn’t verify/);
  assert.equal(h.lib.publicWidgets.count,0);
});
test("one read per interval, prediction rollover, loss and recovery, no model on refresh or restart",async t=>{
  const h=home(t);
  await h.install(await h.search());
  const current=()=>h.lib.publicWidgets.cards(Date.now())[0];
  assert.match(current().text,/0.50 ft/);
  const first=h.requests.length;
  h.advance(6);
  await h.lib.publicWidgets.refresh();
  assert.equal(h.requests.length,first);
  h.advance(1);
  assert.deepEqual(current().rows,[]);
  await Promise.all([h.lib.publicWidgets.refresh(),h.lib.publicWidgets.refresh()]);
  assert.equal(h.requests.length,first+2);
  assert.match(current().text,/0.10 ft/);
  h.fail(true);h.advance(15);
  await h.lib.publicWidgets.refresh();
  assert.equal(current().publicSource.status,"stale");
  assert.equal(current().rows.length,0);
  h.fail(false);h.advance(15);
  await h.lib.publicWidgets.refresh();
  assert.equal(current().publicSource.status,"fresh");
  h.lib.stop();
  const count=h.requests.length;
  const offline=h.make(false);
  await offline.publicWidgets.refresh();
  assert.equal(h.requests.length,count);
  assert.equal(offline.publicWidgets.cards(Date.now())[0].publicSource.status,"unavailable");
  const restored=h.make();
  await restored.publicWidgets.refresh();
  assert.match(restored.publicWidgets.cards(Date.now())[0].text,/0.10 ft/);
  assert.equal(h.calls(),1);
});
test("sharing uses one screen and edition, disabling cancels late work and revokes the grant",async t=>{
  const h=home(t);
  const wall=new Wall(h.db,registry,{tickMs:30000,weather:false,test:false});
  wall.library=h.lib;
  const pairing=wall.phone=new Pairing(h.db,8481);
  function screen(){
    const reply=pairing.pair(pairing.code,Date.now());
    if("error" in reply)throw Error(reply.error);
    return {phone:true,device:pairing.device(reply.key)!.id,person:null};
  }
  const linked=screen(),other=screen();
  const list=(who:any)=>(hubRequest(wall,who,"home",{}) as any).widgets;
  const {added:id,items}=await h.install(await h.search());
  const {edit}=items.find((x:any)=>x.id===id);
  assert.equal((await h.request("list",{},false)).items.some((item:any)=>item.id===id),false);
  assert.equal(h.lib.live(Date.now()).cards.some(card=>card.id===id),false);
  assert.deepEqual(list(linked),[]);
  hubRequest(wall,WALL,"showWidget",{device:linked.device,id,edit});
  const [card]=list(linked);
  assert.ok(card.displayKey);assert.match(card.rows[0].summary,/0.50 ft/);
  assert.ok(!JSON.stringify(card).includes("https://"));
  assert.deepEqual(list(other),[]);
  let finish!:()=>void;
  h.hold(new Promise<void>(resolve=>finish=resolve));h.advance(15);
  const ongoing=h.lib.publicWidgets.refresh();
  await h.request("enable",{id,expected:edit,enabled:false});
  assert.equal(h.signal()?.aborted,true);finish();await ongoing;
  assert.deepEqual(list(linked),[]);
  await h.request("enable",{id,enabled:true});
  assert.deepEqual(list(linked),[]);
  await assert.rejects(h.request("remove",{id,expected:edit}));
  await h.request("remove",{id});
  assert.deepEqual(list(WALL),[]);
  assert.equal(h.lib.publicWidgets.count,0);
});
