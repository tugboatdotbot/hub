import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,existsSync,readdirSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";
import {getKV,openDatabase,setKV,VERSION} from "../src/core/db.ts";
import {packTrial} from "../tools/pack-trial.mjs";

test("standalone tablet package runs privately and its transfer prompts preserve the saved home",t=>{
  const root=mkdtempSync(join(tmpdir(),"hub-tablet-"));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:3}));
  const cwd=join(root,"Hub-"+VERSION);
  packTrial(cwd,{standalone:true});
  assert.deepEqual(readdirSync(cwd).sort(),["CHANGELOG.md","LICENSE","NOTICE.md","Read me.txt","assets","src","start-home.sh","tools"]);
  assert(readFileSync(join(cwd,"Read me.txt"),"utf8").includes("Hub-"+VERSION+"/start-home.sh"));
  const launch=readFileSync(join(cwd,"start-home.sh"),"utf8");
  assert(!launch.includes("\r")&&!launch.includes("--lan"));
  assert.match(launch,/start\) exec node tools\/host.mjs run --offline/);
  assert.match(launch,/export HUB_VOICE=off/);
  assert.throws(()=>packTrial(cwd,{standalone:true,catalog:true}));
  const home=(user:string)=>join(root,user,"Tugboat Hub","Home","household.sqlite3");
  const run=(user:string,action:string,input="")=>{
    const data=join(root,user);
    const env={...process.env,LOCALAPPDATA:data,XDG_DATA_HOME:data};
    const win=process.platform==="win32";
    return spawnSync(win?process.execPath:"sh",win?["tools/tablet-transfer.mjs",action]:["start-home.sh",action],
      {cwd,env,input,encoding:"utf8",timeout:10000,windowsHide:true});
  };
  if(process.platform!=="win32"){
    assert.match(run("new","status").stdout,/stopped/);
    assert.equal(run("new","--lan").status,1);
    assert(!existsSync(home("new")));
  }
  const db=openDatabase(home("tablet"));
  setKV(db,"example","Basil");
  db.close();
  const path=join(root,"Transfer file.tugboat");
  const out=run("tablet","export",path+"\n");
  assert.equal(out.status,0,out.stderr);
  const code=out.stdout.match(/Recovery code: ([0-9a-f-]+)/)?.[1];
  assert.ok(code);
  const input=path+"\n"+code+"\n";
  const moved=run("pc","import",input);
  assert.equal(moved.status,0,moved.stderr);
  assert.equal(run("pc","import",input).status,1);
  for(const user of ["pc","tablet"]){
    const saved=openDatabase(home(user));
    try{assert.equal(getKV(saved,"example",""),"Basil");}finally{saved.close();}
  }
});
