import test from "node:test";
import assert from "node:assert/strict";
import {existsSync,mkdtempSync,readdirSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {backupsDir,getKV,openDatabase,restoreDatabase,setKV,VERSION} from "../src/core/db.ts";

test("same-schema fixes and rollbacks keep three verified prior homes, independent of ordinary restarts", t=>{
  const dir=mkdtempSync(join(tmpdir(),"hub-version-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,"home.sqlite3"), copies=backupsDir(file);
  const open=()=>openDatabase(file,{at:1800000000000});
  const saved=()=>readdirSync(copies).filter(f=>/^release-\d/.test(f));
  const last=(name:string,key:string)=>{
    const db=new DatabaseSync(name,{readOnly:true});
    try{return getKV(db,key,"");}finally{db.close();}
  };
  open().close();
  open().close();
  assert(!existsSync(copies));
  // Simulate multiple rapid swaps, including going back from a later build.
  for(let i=1;i<=6;i++){
    const before=open();
    setKV(before,"meadow.version","9.0."+i);
    setKV(before,"example","event "+i);
    before.close();
    open().close();
    assert.equal(last(file,"meadow.version"),VERSION);
    assert.equal(last(file,"example"),"event "+i);
    if(i===1)writeFileSync(join(copies,"release-kept.sqlite3"),"personal copy");
    assert(existsSync(join(copies,"release-kept.sqlite3")));
    assert.equal(saved().length,Math.min(i,3));
  }
  assert.deepEqual(saved().map(f=>last(join(copies,f),"meadow.version")).sort(),["9.0.4","9.0.5","9.0.6"]);
  const prior=saved().find(f=>last(join(copies,f),"example")==="event 4")!;
  const {aside}=restoreDatabase(file,join(copies,prior));
  assert.equal(last(aside!,"example"),"event 6");
  assert.equal(last(file,"example"),"event 4");
});

test("a failed pre-update copy never changes the home or leaves a lock", t=>{
  const dir=mkdtempSync(join(tmpdir(),"hub-no-copy-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,"home.sqlite3");
  const before=openDatabase(file);
  setKV(before,"meadow.version","0.2.0-preview.2");
  before.close();
  writeFileSync(backupsDir(file),"occupied");
  assert.throws(()=>openDatabase(file),/pre-update copy/);
  const current=new DatabaseSync(file,{readOnly:true});
  assert.equal(getKV(current,"meadow.version",""),"0.2.0-preview.2");
  current.close();
  rmSync(backupsDir(file));
  openDatabase(file).close();
  assert.equal(readdirSync(backupsDir(file)).length,1);
});
