import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,writeFileSync,existsSync,mkdirSync,readdirSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";
import {getKV,openDatabase,setKV,SCHEMA} from "../src/core/db.ts";
import {HomeTasks} from "../src/core/home-tasks.ts";
import {WALL} from "../src/core/lock.ts";
import {acquire} from "../tools/home-data.mjs";
import {exportHome,importHome} from "../tools/transfer.mjs";
import {packTrial} from "../tools/pack-trial.mjs";

function fixture(t:any){
  const root=mkdtempSync(join(tmpdir(),"Hub's trip "));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}));
  const from=join(root,"old","Tugboat Hub","Home"),to=join(root,"new","Tugboat Hub","Home");
  mkdirSync(from,{recursive:true});
  const file="household.sqlite3";
  const source=join(from,file),target=join(to,file);
  const db=openDatabase(source);
  setKV(db,"settings",{town:"A remarkable house"});
  setKV(db,"phone.devices",[{id:"kitchen-01",person:"Alex",hash:"sample"}]);
  setKV(db,"server.token","temporary");
  setKV(db,"server.drafts","this device only");
  setKV(db,"backup.last",{file:"private"});
  db.close();
  return {root,source,from,to,target,save:join(root,"Test Home.tugboat")};
}
test("a transfer carries settings and permissions, leaves local paths and wall tokens behind, preserves original",async t=>{
  const {root,source,from,to,target,save}=fixture(t);
  const code=await exportHome(save,from);
  assert.equal(readFileSync(save).includes("A remarkable house"),false);
  assert.match(code,/^([a-f0-9]{4}-){7}[a-f0-9]{4}$/);
  await assert.rejects(exportHome(save,from),/exists/);
  await importHome(save,code.toUpperCase(),to);
  const db=openDatabase(target);
  try{
    assert.deepEqual(getKV(db,"settings",null),{town:"A remarkable house"});
    assert.deepEqual(getKV(db,"phone.devices",[]),[{id:"kitchen-01",person:"Alex",hash:"sample"}]);
    assert.equal(getKV(db,"backup.last",null),null);
    assert.equal(getKV(db,"server.token",null),null);
    assert.equal(getKV(db,"server.drafts",null),null);
    setKV(db,"settings",{town:"New town"});
  }finally{db.close();}
  await assert.rejects(importHome(save,code,to),/already has/);
  const original=openDatabase(source);
  assert.equal(getKV(original,"server.token",null),"temporary");
  original.close();
  const newer=openDatabase(target);
  assert.deepEqual(getKV(newer,"settings",{}),{town:"New town"});
  newer.close();
  assert.ok(existsSync(root));
});
test("a move keeps the sender’s permissions and prior receipts without copying its key",async t=>{
  const {source,from,to,target,save}=fixture(t);
  const people=[{id:"a",name:"Ari",kind:"adult" as const,color:1}];
  const db=openDatabase(source);
  const old=new HomeTasks(db);
  const {secret,created}=old.manage("connect",{person:"a"},people,[]);
  const offer={version:1,shareId:"shared-item-1",sourceRevision:1,text:"Bring the markers"};
  const receipt=old.exchange(secret!,offer,people);
  db.close();
  await importHome(save,await exportHome(save,from),to);
  assert.ok(!readFileSync(target).includes(secret!));
  const copy=openDatabase(target);
  try{
    const home=new HomeTasks(copy);
    assert.deepEqual(home.exchange(secret!,offer,people),receipt);
    const info=home.manage("manage",{},people,[]);
    assert.deepEqual(info.links,[{...created,received:1,unfinished:1}]);
    home.manage("disconnect",{id:created!.id},people,[]);
    assert.throws(()=>home.exchange(secret!,offer,people),{status:401});
    const {tasks}=home.view(WALL,people);
    assert.equal(tasks.length,1);
    assert.equal(tasks[0].text,offer.text);
  }finally{copy.close();}
});

test("bad codes, damaged files, busy hosts and newer schemas never overwrite or create a home",async t=>{
  const {from,to,source,target,save}=fixture(t);
  const live=acquire(from);
  try{await assert.rejects(exportHome(save,from),/already open/);}finally{live.close();}
  const code=await exportHome(save,from);
  const dest=acquire(to);
  try{await assert.rejects(importHome(save,code,to),/already open/);}finally{dest.close();}
  const wrong=(code[0]==="a"?"b":"a")+code.slice(1);
  await assert.rejects(importHome(save,wrong,to),/recovery code/);
  const bytes=readFileSync(save);
  bytes[100]^=1;
  writeFileSync(save,bytes);
  await assert.rejects(importHome(save,code,to),/recovery code/);
  writeFileSync(save,bytes.subarray(0,24));
  await assert.rejects(importHome(save,code,to),/recovery code/);
  assert(!existsSync(target));
  assert(!readdirSync(to).some(x=>x.startsWith(".transfer-")));
  const db=openDatabase(source);
  setKV(db,"meadow.schema",SCHEMA+1);
  db.close();
  await assert.rejects(exportHome(save+".tugboat",from),/newer/);
  assert(!existsSync(save+".tugboat"));
});
test("packaged menu moves a home offline and returns to the menu without starting it",t=>{
  const {root,save,target}=fixture(t);
  const cwd=join(root,"package");
  packTrial(cwd,{catalog:true});
  const run=(user:string,input:string)=>{
    const profile=join(root,user);
    const r=spawnSync(process.execPath,["tools/home.mjs","--choose","--offline"],{
      cwd,input,env:{...process.env,LOCALAPPDATA:profile,XDG_DATA_HOME:profile},windowsHide:true,encoding:"utf8",timeout:12000});
    assert.equal(r.status,0,r.stderr);
    assert.doesNotMatch(r.stdout,/Hub is ready/);
    return r;
  };
  const first=run("old","5\n"+save+"\nQ\n");
  const code=first.stdout.match(/Recovery code: ([a-f0-9-]{39})/)?.[1];
  assert.ok(code,first.stderr);
  const second=run("new",'6\n"'+save+'"\n'+code+'\nQ\n');
  assert.match(second.stdout,/Home imported/);
  assert.ok(existsSync(target));
  assert(!second.stdout.includes(code));
  assert(!second.stderr.includes(code));
});

test("native backup and restore use separate encrypted formats and leave existing homes alone", t=>{
  const {root,save,source,target}=fixture(t);
  const tablet=join(root,"tablet"), fresh=join(root,"fresh");
  mkdirSync(tablet);
  const db=openDatabase(join(tablet,"tablet-home.sqlite"));
  setKV(db,"packing-list","Sunscreen");
  const run=(mode:string,device:string,folder:string,path:string,key="")=>{
    const result=spawnSync(process.execPath,[join(import.meta.dirname,"../tools/transfer.mjs"),device,mode],{
      encoding:"utf8",env:{...process.env,HOME:folder,LOCALAPPDATA:folder},input:path+"\n"+key+"\n"
    });
    if(key)assert(!result.stderr.includes(key));
    return result;
  };
  const backup=join(root,"My café tablet.tugboat");
  let key:string;
  try{key=run("save","tablet",tablet,backup).stdout.trim();}finally{db.close();}
  assert.match(key,/^[a-f0-9]{4}(-[a-f0-9]{4}){7}$/);
  assert(!readFileSync(backup).includes("Sunscreen"));
  assert.equal(run("restore","desktop",join(root,"new"),backup,key).status,1);
  assert(!existsSync(target));
  const copy=join(fresh,"tablet-home.sqlite");
  assert.equal(run("restore","tablet",fresh,backup,"0".repeat(32)).status,1);
  assert(!existsSync(copy));
  const damaged=join(root,"partial.tugboat");
  writeFileSync(damaged,readFileSync(backup).subarray(0,-1));
  assert.equal(run("restore","tablet",fresh,damaged,key).status,1);
  assert(!existsSync(copy));
  assert.equal(run("restore","tablet",fresh,backup,key.toUpperCase()).stdout.trim(),"RESTORED");
  const restored=openDatabase(copy);
  assert.equal(getKV(restored,"packing-list",""),"Sunscreen");
  restored.close();
  assert.equal(run("restore","tablet",fresh,backup,key).status,1);
  const computerKey=run("save","desktop",join(root,"old"),save).stdout.trim();
  assert.equal(run("restore","tablet",join(root,"empty"),save,computerKey).status,1);
  assert.equal(run("restore","desktop",join(root,"new"),save,computerKey).status,0);
  assert(existsSync(source)&&existsSync(target));
});
