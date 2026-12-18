// This command runs on the home computer. No web endpoint or microphone.
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, readlinkSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { bundled, checkEngine, engineDir, executable, modelChoice, target, voiceSelection } from "../src/core/voice-files.ts";
import { DOWNLOADS, WHISPER_VERSION, dataDir, ensureAsset, ensureModel, matches, toolsDir } from "../src/core/vendor/tugboat-shared/speech.ts";

const win = process.platform==="win32";
const pin = DOWNLOADS.program[target];

function checkVersion(exe){
  const r=spawnSync(exe,["--version"],{cwd:dirname(exe),windowsHide:true,timeout:15000,encoding:"utf8"});
  if(r.status!==0||!(r.stdout+r.stderr).includes("whisper.cpp version: "+WHISPER_VERSION))
    throw Error("The speech engine could not start. Check the installed version and Windows application policy.");
}

function files(folder){
  return Object.fromEntries(readdirSync(folder).filter(n=>n!=="files.json").map(name=>{
    const file=join(folder,name);
    if(!lstatSync(file).isFile())throw Error("Unexpected engine file.");
    const data=readFileSync(file);
    return [name,{bytes:data.byteLength,sha256:createHash("sha256").update(data).digest("hex")}];
  }));
}

function engineFiles(dir){
  for(const entry of readdirSync(dir,{withFileTypes:true})){
    if(entry.name===executable&&entry.isFile())return dir;
    if(entry.isDirectory()){
      const found=engineFiles(join(dir,entry.name));
      if(found)return found;
    }
  }
}

// Only unpack the pinned archive. The host needs the CLI, Whisper and
// CPU libraries, not the upstream demos, server or other model runners.
export function stageEngine(archive,dest){
  if(!pin||!matches(archive,pin))throw Error("Unverified speech engine archive.");
  const parent=dirname(dest);
  mkdirSync(parent,{recursive:true});
  const work=mkdtempSync(join(parent,".voice-"));
  try {
    const tar=win?join(process.env.SystemRoot,"System32","tar.exe"):"tar";
    const extracted=spawnSync(tar,["-xf",archive,"-C",work],{windowsHide:true,timeout:60000});
    if(extracted.status!==0)throw Error("Cannot unpack the voice engine. Check tar and available space.");
    const from=engineFiles(work);
    if(!from)throw Error("Missing speech command.");
    const next=join(work,"private");
    mkdirSync(next);
    for(const f of readdirSync(from,{withFileTypes:true})){
      if(f.name!==executable && !(win?/^(ggml[\w-]*|whisper)\.dll$/i:/^lib(ggml[\w-]*|whisper)\.so(\.\d+)*$/).test(f.name))continue;
      if(!(f.isFile()||(!win&&f.isSymbolicLink())))continue;
      if(f.isSymbolicLink()){
        const link=readlinkSync(join(from,f.name));
        if(!/^lib[\w.-]+$/.test(link))throw Error("Unexpected runtime link.");
      }
      copyFileSync(join(from,f.name),join(next,f.name));
    }
    const manifest={archive:pin.sha256,files:files(next)};
    writeFileSync(join(next,"files.json"),JSON.stringify(manifest,null,2)+"\n");
    const cli=checkEngine(next);
    if(!cli)throw Error("Incomplete speech engine.");
    checkVersion(cli);
    // A failed repair never displaces a working installation.
    const previous=dest+".replaced-"+Date.now();
    if(existsSync(dest)){
      if(!lstatSync(dest).isDirectory())throw Error("Choose a regular voice folder.");
      renameSync(dest,previous);
    }
    try{renameSync(next,dest);}
    catch(e){if(existsSync(previous)&&!existsSync(dest))renameSync(previous,dest);throw e;}
  } finally {
    // This fresh random folder holds only the contents of the pinned release.
    rmSync(work,{recursive:true,force:true,maxRetries:3});
  }
}

const transfer=new AbortController();
export async function setupVoice(argv=process.argv.slice(2)){
  const [mode="status",...args]=argv;
  const index=args.indexOf("--archive");
  const archive=index<0?undefined:args[index+1];
  const source=args.indexOf("--model-file");
  const model=source<0?undefined:args[source+1];
  if(mode==="bundle"){
    if(args.length!==3||index!==0||!archive||existsSync(resolve(args[2])))throw Error("Supply --archive <verified file> <new destination>.");
    stageEngine(resolve(archive),resolve(args[2]));
    return;
  }
  if(mode==="status"){
    const {files,status}=voiceSelection();
    if(!files)throw Error(status.choice+". "+status.reason);
    if(!process.env.HUB_WHISPER_BIN)checkVersion(files.cli);
    console.log("Local speech ready. Model "+files.name+". Next start on this PC · "+status.active+". "+status.reason);
    return;
  }
  const select=args.indexOf("--model");
  const requested=select<0?undefined:args[select+1];
  const seen=new Set();
  for(let i=0;i<args.length;i++){
    const key=args[i];
    if(seen.has(key))throw Error("Duplicate voice setup option.");
    seen.add(key);
    if(key==="--offline")continue;
    if(!["--archive","--model-file","--model"].includes(key))throw Error("Invalid voice setup option.");
    const value=args[++i];
    if(!value||value.startsWith("--"))throw Error("Missing value for "+key+".");
  }
  if(mode!=="install")throw Error("Use status or install [--model auto|base.en|small] [--offline] [--archive FILE] [--model-file FILE].");
  if(process.env.HUB_WHISPER_MODEL&&(requested||model))throw Error("Clear HUB_WHISPER_MODEL before selecting a model.");
  const choice=process.env.HUB_WHISPER_MODEL?undefined:modelChoice(process.env,requested);
  const offline=args.includes("--offline");
  const env=process.env;
  const legacy=join(toolsDir(env),"whisper","downloads");
  if(env.HUB_WHISPER_BIN){
    if(!isAbsolute(env.HUB_WHISPER_BIN)||!existsSync(env.HUB_WHISPER_BIN))throw Error("Check HUB_WHISPER_BIN.");
  }else if(existsSync(bundled)){
    const cli=checkEngine(bundled);
    if(!cli)throw Error("The packaged engine needs repair. Reinstall the Hub package.");
    checkVersion(cli);
  }else{
    if(!pin)throw Error("Set HUB_WHISPER_BIN to your installed whisper-cli first.");
    const dir=engineDir(env);
    const cli=checkEngine(dir);
    if(!cli){
      const cached=join(dataDir(env),"Tugboat Hub","Downloads",pin.sha256+(win?".zip":".tar.gz"));
      const seed=archive?resolve(archive):join(legacy,new URL(pin.url).pathname.split("/").pop());
      if(archive&&!matches(seed,pin))throw Error("The supplied release archive did not match its checksum.");
      console.log("Preparing the speech engine…");
      await ensureAsset(pin,cached,{offline,source:seed,signal:transfer.signal});
      stageEngine(cached,dir);
    }else checkVersion(cli);
  }
  if(env.HUB_WHISPER_MODEL){
    if(!isAbsolute(env.HUB_WHISPER_MODEL)||!existsSync(env.HUB_WHISPER_MODEL))throw Error("Check HUB_WHISPER_MODEL.");
  }else{
    // An offline seed may be either verified pack in Automatic. Resolve the
    // actual recognizer again after installation, before saving the mode.
    const pack=choice.mode==="auto"&&model?
      modelChoice(env,matches(resolve(model),DOWNLOADS.model)?"small":"base.en"):choice;
    const {shared,asset,legacy,name}=pack;
    const seed=model?resolve(model):legacy;
    if(model&&!matches(seed,asset))throw Error("The supplied model did not match its checksum.");
    console.log("Checking the speech model…");
    let last=-1;
    const state=await ensureModel(shared,{source:seed,offline,signal:transfer.signal,progress:(n,total)=>{
      const percent=Math.floor(n*100/total);
      if(percent!==last){last=percent;console.log("Preparing voice "+percent+"%");}
    }},asset);
    console.log("Model "+name+" "+state+".");
  }
  const {files:ready,status}=voiceSelection({...env,HUB_VOICE:"local"},requested);
  if(!ready)throw Error(status.reason);
  if(requested){
    transfer.signal.throwIfAborted();
    const {preference}=choice;
    mkdirSync(dirname(preference),{recursive:true});
    const temp=preference+"."+randomUUID();
    try{
      writeFileSync(temp,choice.mode+"\n",{flag:"wx",mode:0o600});
      renameSync(temp,preference);
    }finally{rmSync(temp,{force:true});}
  }
  console.log("Local speech ready. "+status.active+" on this PC. "+status.reason+" Restart the home to apply changes.");
}
if(import.meta.main){
  if(process.env.HUB_SETUP_PIPE==="1")process.stdin.once("end",()=>transfer.abort()).resume();
  process.once("SIGINT",()=>transfer.abort());
  try{await setupVoice();}
  catch(error){
    console.error(transfer.signal.aborted?"Voice setup canceled.":"Voice setup failed. "+error.message);
    process.exitCode=1;
  }finally{if(process.env.HUB_SETUP_PIPE==="1")process.stdin.destroy();}
}
