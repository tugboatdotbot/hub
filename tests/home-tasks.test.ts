import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../src/core/db.ts";
import { HomeTasks } from "../src/core/home-tasks.ts";
import { WALL } from "../src/core/lock.ts";
import type { Person } from "../src/core/people.ts";

const people: Person[] = [
  {id:"a",name:"Ari",kind:"adult",color:1},
  {id:"b",name:"Bo",kind:"adult",color:2},
  {id:"c",name:"Cam",kind:"child",color:3},
];
const devices = people.map(x=>({id:"phone-"+x.id,person:x.id,pairedAt:1}));
const [a,b,c] = devices.map(d=>({device:d.id, person:d.person,phone:true}));
const {toMeadow: packet,toAssistant: replies}=JSON.parse(readFileSync(new URL("./fixtures/household-task.v1.json",import.meta.url),"utf8"));
const poll={version:1,shareId:packet.shareId};
function setup(path=":memory:") {
  const db=openDatabase(path);
  const h=new HomeTasks(db);
  const manage=(action:string,p={})=>h.manage(action,p,people,devices);
  const key=manage("connect",{person:"a"}).secret!;
  const send=(p:Record<string,unknown>)=>h.exchange(key,p,people);
  const current=()=>h.view(WALL,people).tasks[0];
  return {db,h,key,manage,send,current};
}

test("the household can finish and reopen unclaimed work without impersonating a member",t=>{
  const {db,h,send,current,manage}=setup();
  t.after(()=>db.close());
  send(packet);
  const first=current();
  manage("grant",b);
  assert.equal(first.unassigned,true);
  for(const who of [a,b,c,{device:"screen",phone:true}])
    assert.throws(()=>h.change("finishHere",first,who,people),{status:403});
  h.change("finishHere",first,WALL,people);
  assert.deepEqual(send(poll),{...replies[0],homeRevision:2,status:"done"});
  assert.throws(()=>h.change("finishHere",first,WALL,people),{status:409});
  assert.throws(()=>h.change("reopenHere",current(),b,people),{status:403});
  h.change("reopenHere",current(),WALL,people);
  assert.deepEqual(send(poll),{...replies[0],homeRevision:3,status:"open"});
  h.change("claim",current(),b,people);
  assert.equal(current().unassigned,false);
  assert.throws(()=>h.change("finishHere",current(),WALL,people),{status:403});
  h.change("done",current(),b,people);
  assert.throws(()=>h.change("reopenHere",current(),WALL,people),{status:403});
});

test("a long-standing job stays first in Recently finished and can be reopened",t=>{
  const {db,h,current,send}=setup();
  t.after(()=>db.close());
  send(packet);
  const first=current();
  for(let i=0;i<11;i++){
    h.change("add",{requestId:"newer-local-job-"+i,text:"Job "+i},WALL,people);
    h.change("finishHere",current(),WALL,people);
  }
  h.change("finishHere",first,WALL,people);
  assert.equal(current().id,first.id);
  assert.equal(h.view(WALL,people).tasks.length,10);
  h.change("reopenHere",current(),WALL,people);
  assert.equal(current().status,"open");
});

test("the shared example survives retries, a race, undo and a restart",t=>{
  const dir=mkdtempSync(join(tmpdir(),"hub-"));
  const file=join(dir,"home.sqlite");
  const {db,h,key,manage,send,current}=setup(file);
  assert.deepEqual(send(packet),replies[0]);
  assert.deepEqual(send(packet),replies[0]);
  assert.equal(h.view(WALL,people).tasks.length,1);
  const first=current();
  for(const who of [WALL,a,c])assert.throws(()=>h.change("claim",first,who,people),{status:403});
  assert.throws(()=>manage("grant",c),{status:409});
  manage("grant",b);
  manage("grant",a);
  h.change("claim",first,b,people);
  assert.throws(()=>h.change("claim",first,a,people),{status:409});
  assert.throws(()=>h.change("done",current(),a,people),{status:403});
  assert.equal(current().by,undefined);
  assert.equal(h.view(a,people).tasks[0].by,"Bo");
  assert.deepEqual(send(poll),replies[1]);
  h.change("done",current(),b,people);
  assert.deepEqual(send(packet),replies[2]);
  db.close();
  const reopened=openDatabase(file);
  t.after(()=>{ reopened.close(); rmSync(dir,{recursive:true,force:true}); });
  const fresh=new HomeTasks(reopened);
  assert.deepEqual(fresh.exchange(key,poll,people),replies[2]);
  fresh.change("undo",fresh.view(b,people).tasks[0],b,people);
  assert.deepEqual(fresh.exchange(key,poll,people),{...replies[1],homeRevision:4});
});

test("corrections release the claimant, require the current version and cannot overwrite household edits",t=>{
  const {db,send,manage,current,h}=setup();
  t.after(()=>db.close());
  send(packet);
  manage("grant",b);
  h.change("claim",current(),b,people);
  const edit={...packet,sourceRevision:2,baseHomeRevision:2,text:"Pack the blue towel"};
  assert.throws(()=>send({...edit,baseHomeRevision:1}),{status:409});
  assert.deepEqual(send(edit),{...replies[0],homeRevision:3});
  assert.equal(current().text,edit.text);
  assert.deepEqual(send(edit),send(packet));
  assert.throws(()=>send({...edit,text:"different"}),{status:409});
  h.change("edit",{...current(),text:"Household correction"},WALL,people);
  assert.throws(()=>send({...edit,sourceRevision:3,baseHomeRevision:4}),{status:409});
  h.change("cancel",current(),WALL,people);
  assert.equal(send(packet).status,"canceled");
  assert.equal(current(),undefined);
});

test("links are scoped, minimal and revocable even with pending work",t=>{
  const {db,h,manage,send,key}=setup();
  t.after(()=>db.close());
  assert.throws(()=>send({...packet,mail:"private"}),{status:400});
  assert.throws(()=>send({...packet,text:"See https://example.com"}),{status:400});
  assert.throws(()=>send({...packet,text:key}),{status:400});
  const other=manage("connect",{person:"b"}).secret!;
  send(packet);
  assert.throws(()=>h.exchange(other,poll,people),{status:404});
  assert.deepEqual(h.exchange(other,packet,people),replies[0]);
  assert.equal(send({...poll,sourceRevision:2,cancel:true,baseHomeRevision:1}).status,"canceled");
  assert.equal(send(packet).status,"canceled");
  const admin=manage("manage");
  assert.ok(!JSON.stringify(admin).includes(key));
  manage("disconnect",admin.links[0]);
  assert.throws(()=>send(packet),{status:401});
  assert.deepEqual(h.exchange(other,poll,people),replies[0]);
  h.reconcile(people.slice(0,1));
  assert.throws(()=>h.exchange(other,packet,people),{status:401});
});

test("Access counts received and unfinished tasks per key without including private details",t=>{
  const {db,h,manage,send,current}=setup();
  t.after(()=>db.close());
  const first=manage("manage").links[0];
  const other=manage("connect",{person:"a"});
  assert.equal(other.created!.id,other.links[1].id);
  assert.equal(other.created!.owner,"a");
  const counts=()=>manage("manage").links.map(link=>[link.received,link.unfinished]);
  assert.deepEqual(counts(),[[0,0],[0,0]]);
  send(packet);
  send(packet);
  const shared=current();
  manage("grant",b);
  h.change("claim",shared,b,people);
  assert.deepEqual(counts(),[[1,1],[0,0]]);
  h.change("done",current(),b,people);
  assert.deepEqual(counts(),[[1,0],[0,0]]);
  h.exchange(other.secret!,packet,people);
  assert.deepEqual(counts(),[[1,0],[1,1]]);
  h.change("cancel",current(),WALL,people);
  const admin=manage("manage");
  assert.deepEqual(admin.links[0],{...first,received:1,unfinished:0});
  assert.deepEqual(admin.links[1],{...other.created,received:1,unfinished:0});
  assert.equal(admin.secret,undefined);
  assert.equal(admin.created,undefined);
  assert.ok(!JSON.stringify(admin).includes(packet.text));
  manage("disconnect",{id:first.id});
  assert.deepEqual(counts(),[[1,0]]);
  assert.equal(current().status,"done");
});

test("a reassigned or forgotten phone loses its grant and outstanding work reopens",t=>{
  const {db,h,manage,current}=setup();
  t.after(()=>db.close());
  const p={text:"Bring milk",requestId:"a-new-request"};
  h.change("add",p,WALL,people);
  h.change("add",p,WALL,people);
  assert.equal(h.view(a,people).tasks.length,1);
  manage("grant",a);
  h.change("claim",current(),a,people);
  h.reconcile(people,[{...devices[0],person:"b"}]);
  assert.equal(current().status,"open");
  assert.throws(()=>h.change("claim",current(),a,people),{status:403});
  manage("grant",a);
  h.change("claim",current(),a,people);
  manage("revoke",a);
  assert.equal(current().revision,5);
  assert.equal(h.view(a,people).member,null);
});
