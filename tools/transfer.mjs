// One closed home, one encrypted file, one fresh random recovery code.
// Transfer only the SQLite snapshot. Never unpack a directory or run any
// imported program. The destination must be an unused home on this device.
import {createCipheriv,createDecipheriv,randomBytes} from "node:crypto";
import {constants,renameSync,copyFileSync,createReadStream,createWriteStream,existsSync,linkSync,lstatSync,
  mkdtempSync,openSync,closeSync,readSync,rmSync,appendFileSync,writeFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {pipeline} from "node:stream/promises";
import {DatabaseSync} from "node:sqlite";
import {SCHEMA} from "../src/core/db.ts";
import {acquire,homeDir} from "./home-data.mjs";

// Bind the source type to the encrypted bytes. A linked computer's private
// settings must never be imported into a less privileged tablet interface.
const format=Buffer.from("TUGBOAT-HOME\x01");
const tabletFormat=Buffer.from("TUGBOAT-HOME\x02");
const nonceBytes=12,tagBytes=16,headerSize=format.length+nonceBytes;
const algorithm="aes-128-gcm";
const invalid="Use a complete Hub transfer file and its matching recovery code.";

function verify(file){
  const probe=new DatabaseSync(file,{readOnly:true});
  try{
    probe.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;");
    if(probe.prepare("PRAGMA quick_check").get().quick_check!=="ok")throw Error("Damaged household database.");
    const schema=JSON.parse(probe.prepare("SELECT value FROM kv WHERE key='meadow.schema'").get()?.value??"null");
    if(!Number.isInteger(schema)||schema<1)throw Error("This is not a saved Hub home.");
    if(schema>SCHEMA)throw Error("This home requires a newer Hub version.");
    for(const name of ["kv","timers","notes","records"]){
      if(!probe.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))
        throw Error("The household database is incomplete.");
    }
  }finally{probe.close();}
}

async function transfer(dir,tablet,operation){
  const lease=acquire(dir);
  let scratch;
  try{
    scratch=mkdtempSync(join(dir,".transfer-"));
    return await operation(join(dir,tablet?"tablet-home.sqlite":"household.sqlite3"),join(scratch,"snapshot.sqlite3"));
  }finally{
    try{if(scratch)rmSync(scratch,{recursive:true,force:true,maxRetries:3});}
    finally{lease.close();}
  }
}

export async function exportHome(destination,dir=homeDir,tablet=false){
  const out=resolve(destination);
  if(!out.toLowerCase().endsWith(".tugboat"))throw Error("Use a new file ending in .tugboat.");
  if(existsSync(out))throw Error("That file exists. Choose a different name.");
  return transfer(dir,tablet,async(file,snapshot)=>{
    if(!existsSync(file))throw Error("There is no saved home on this device.");
    const source=new DatabaseSync(file,{readOnly:true});
    try{
      source.prepare("VACUUM INTO ?").run(snapshot);
    }finally{source.close();}
    verify(snapshot);
    const key=randomBytes(16),nonce=randomBytes(nonceBytes);
    const header=Buffer.concat([tablet?tabletFormat:format,nonce]);
    const cipher=createCipheriv(algorithm,key,nonce,{authTagLength:tagBytes});
    cipher.setAAD(header);
    const packed=snapshot+".sealed";
    writeFileSync(packed,header,{flag:"wx",mode:0o600});
    await pipeline(createReadStream(snapshot),cipher,createWriteStream(packed,{flags:"a"}));
    appendFileSync(packed,cipher.getAuthTag());
    copyFileSync(packed,out,constants.COPYFILE_EXCL);
    return key.toString("hex").match(/.{4}/g).join("-");
  });
}

async function decrypt(source,code,snapshot,tablet){
  const key=code.replace(/[\s-]/g,"");
  if(!/^[\da-f]{32}$/i.test(key))throw Error(invalid);
  const info=lstatSync(source);
  if(!info.isFile()||info.size<=headerSize+tagBytes)throw Error(invalid);
  const header=Buffer.alloc(headerSize),tag=Buffer.alloc(tagBytes);
  const fd=openSync(source,"r");
  try{
    if(readSync(fd,header,0,headerSize,0)!==headerSize||!header.subarray(0,format.length).equals(tablet?tabletFormat:format)||
        readSync(fd,tag,0,tagBytes,info.size-tagBytes)!==tagBytes)throw Error(invalid);
    const cipher=createDecipheriv(algorithm,Buffer.from(key,"hex"),header.subarray(format.length),{authTagLength:tagBytes});
    cipher.setAAD(header);
    cipher.setAuthTag(tag);
    // Until the tag verifies, the output is an isolated, untrusted temp file.
    await pipeline(createReadStream(source,{fd,autoClose:false,start:headerSize,end:info.size-tagBytes-1}),cipher,
      createWriteStream(snapshot,{flags:"wx",mode:0o600}));
  }catch(e){
    if(e.code==="ENOSPC")throw Error("Free up space on this device and try again.");
    throw Error(invalid);
  }finally{closeSync(fd);}
}

export async function importHome(source,code,dir=homeDir,tablet=false){
  return transfer(dir,tablet,async(file,snapshot)=>{
    if(["","-wal","-shm","-journal"].some(suffix=>existsSync(file+suffix)))
      throw Error("This device already has a home. Import into an empty profile.");
    await decrypt(resolve(source),code,snapshot,tablet);
    verify(snapshot);
    // Forget paths and the old local browser token. Retain paired screen
    // permissions. A different host address may still need a fresh pairing.
    const copy=new DatabaseSync(snapshot);
    try{
      copy.exec("PRAGMA trusted_schema=OFF; PRAGMA journal_mode=DELETE;");
      copy.exec("DELETE FROM kv WHERE key IN ('backup.last','server.token','server.token.version','server.drafts')");
    }finally{copy.close();}
    verify(snapshot);
    // Android blocks hard links even inside Termux's own private storage.
    // The home lease excludes other launchers. Reserve the final name
    // exclusively and replace only our empty placeholder with the verified
    // SQLite file. Both paths are on the same filesystem.
    if(tablet||process.platform==="android"){
      writeFileSync(file,"",{flag:"wx",mode:0o600});
      try{renameSync(snapshot,file);}
      catch(error){rmSync(file,{force:true});throw error;}
    }else linkSync(snapshot,file);
  });
}

export async function moveMenu(choice,ask){
  const saving=choice==="5";
  console.log(saving?"Stop the saved home before exporting. Only copy files between devices you control.":
    "Import a file from your own Hub only. The old host must stay stopped.");
  const raw=await ask(saving?"New file path ending in .tugboat (blank cancels): ":"Path to your .tugboat file (blank cancels): ");
  const path=raw?.trim().replace(/^"(.*)"$/,"$1");
  if(!path)return;
  if(saving){
    const key=await exportHome(path);
    console.log("Saved "+resolve(path)+"\nRecovery code: "+key+
      "\nStore this code separately. You need it to open this file. The original home stays in place.");
  }else{
    const key=await ask("Recovery code (blank cancels): ");
    if(!key?.trim())return;
    await importHome(path,key);
    console.log("Home imported. Keep the old host stopped. Start this one and check your data before linking screens.");
  }
}

// Private native launcher pipe. Keep both file names and recovery codes out
// of command lines, browser requests and logs. Read just one bounded message.
async function nativeTransfer(){
  const [, ,device,operation]=process.argv;
  if(!["desktop","tablet"].includes(device)||!["save","restore"].includes(operation))throw Error(invalid);
  process.stdin.setEncoding("utf8");
  let input="";
  for await(const chunk of process.stdin){
    input+=chunk;
    if(input.length>8192)throw Error(invalid);
  }
  const [file,code="",...extra]=input.replaceAll("\r\n","\n").trimEnd().split("\n");
  if(!file||extra.length||!file.toLowerCase().endsWith(".tugboat"))throw Error(invalid);
  const tablet=device==="tablet";
  const dir=tablet?process.env.HOME:homeDir;
  if(!dir)throw Error(invalid);
  if(operation==="save")return exportHome(file,dir,tablet);
  await importHome(file,code,dir,tablet);
  return "RESTORED";
}
if(import.meta.main){
  try{process.stdout.write(await nativeTransfer()+"\n");}
  catch(e){
    const message=e.code==="HUB_IN_USE"?"Stop your home before backing it up.":
      e.code==="ENOSPC"?"Free up space and try again.":
      e.message?.includes("already has a home")?"There is already a saved home here.":
      e.message?.includes("requires a newer")?"Update Hub before restoring this backup.":
      process.argv[3]==="save"?"Choose a new file and check free space.":"Check the backup, device type and recovery code.";
    process.stderr.write(message+"\n");
    process.exitCode=1;
  }
}
