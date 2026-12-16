// The household belongs to the OS user, outside all program versions.
// Hosts, upgrades and moves share one exclusive lease. A process crash
// releases the lease automatically, even if the lock file remains.
import {homedir} from "node:os";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {createServer} from "node:net";
import {existsSync,linkSync,unlinkSync,mkdirSync,writeFileSync} from "node:fs";
import {DatabaseSync,backup} from "node:sqlite";

export const userData=process.env.LOCALAPPDATA || process.env.XDG_DATA_HOME || join(homedir(),".local","share");
export const hubDir=join(userData,"Tugboat Hub");
export const homeDir=join(hubDir,"Home");
export const db=join(homeDir,"household.sqlite3");

const previous=join(userData,"Meadow","os","meadow.sqlite3");
const adopted=join(homeDir,"from-meadow");
export const needsImport=()=>process.platform==="win32"&&existsSync(previous)&&!existsSync(db);
export const homePort=()=>Number(process.env.HUB_HOME_PORT||(existsSync(adopted)?8480:8840));

export async function checkPorts(port,linked){
  const held=[];
  try{
    for(const n of linked?[port,port+1]:[port]){
      const server=createServer(socket=>socket.destroy());
      await new Promise((ok,fail)=>server.once("error",fail).listen(n,
        n===port||process.env.HUB_LOOPBACK_ONLY==="1"?"127.0.0.1":"0.0.0.0",ok));
      held.push(server);
    }
  }finally{for(const server of held)server.close();}
}

// Explicit, one-time adoption. The old installation stays stopped and its
// original DB stays intact. Never overwrite a saved or imported household.
export async function adoptMeadow(){
  if(!needsImport())throw Error("No previous home to import, or Hub already has a home.");
  const lock=acquire(),tmp=join(homeDir,randomUUID()+".copy");
  try{
    await checkPorts(8480,true);
    const {SCHEMA}=await import("../src/core/db.ts");
    const check=source=>{
      const result=source.prepare("PRAGMA integrity_check").get();
      const version=Number(source.prepare("SELECT value FROM kv WHERE key='meadow.schema'").get()?.value);
      if(result.integrity_check!=="ok"||!Number.isInteger(version)||version<=0||version>SCHEMA)
        throw Error("Check the original database and program version.");
    };
    const source=new DatabaseSync(previous,{readOnly:true});
    try{check(source);await backup(source,tmp);}finally{source.close();}
    const copy=new DatabaseSync(tmp,{readOnly:true});
    try{check(copy);}finally{copy.close();}
    writeFileSync(adopted,"8480\n",{mode:0o600});
    linkSync(tmp,db);
    return "Home verified. Leave Meadow stopped and open Hub on port 8480.";
  }finally{lock.close();if(existsSync(tmp))unlinkSync(tmp);}
}

if(import.meta.main&&process.argv[2]==="import-meadow"){
  try{console.log(await adoptMeadow());}
  catch(e){console.error(e.code==="EADDRINUSE"?"Stop the old Meadow host first.":e.message);process.exitCode=1;}
}

export function acquire(dir=homeDir,name="host.lock"){
  mkdirSync(dir,{recursive:true,mode:0o700});
  const lease=new DatabaseSync(join(dir,name));
  try{
    lease.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE");
    return lease;
  }catch(error){
    lease.close();
    if(error.errcode===5)throw Object.assign(new Error("This saved home is already open."),{code:"HUB_IN_USE"});
    throw error;
  }
}
