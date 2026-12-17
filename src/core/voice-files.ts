// The Windows bundle has a private runtime. Source and portable installs
// can provision the same pinned engine without installing a personal assistant.
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DOWNLOADS, dataDir, matches, modelPaths, toolsDir } from "./vendor/tugboat-shared/speech.ts";

export const target = process.platform+"-"+process.arch;
export const executable = process.platform==="win32"?"whisper-cli.exe":"whisper-cli";
export const bundled = fileURLToPath(new URL("../../runtime/whisper",import.meta.url));

// Only immutable model bytes are shared. The choice belongs to this Hub user.
export const baseEnglish = {
  url:"https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.en.bin",
  bytes:147_964_211,
  sha256:"a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002"
};
export function modelChoice(env:NodeJS.ProcessEnv=process.env,requested?:string){
  const preference=join(dataDir(env),"Tugboat Hub","Voice","model.txt");
  let name=requested;
  if(name===undefined){
    try{name=readFileSync(preference,"utf8").trim();}
    catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;name="small";}
  }
  if(name!=="base.en"&&name!=="small")throw Error("Choose --model base.en or --model small.");
  const paths=modelPaths(env);
  const asset=name==="base.en"?baseEnglish:DOWNLOADS.model;
  return {name,preference,asset,shared:join(dirname(paths.shared),asset.sha256+".bin"),
    legacy:name==="small"?paths.legacy:undefined};
}

export function engineDir(env:NodeJS.ProcessEnv){
  return join(dataDir(env),"Tugboat Hub","Voice",DOWNLOADS.program[target]?.sha256 || target);
}

export function checkEngine(dir:string) {
  const exe=join(dir,executable);
  try {
    if(!isAbsolute(dir)||!lstatSync(dir).isDirectory())return;
    const meta=JSON.parse(readFileSync(join(dir,"files.json"),"utf8"));
    if(!meta.archive || meta.archive!==DOWNLOADS.program[target]?.sha256 || !Object.hasOwn(meta.files,executable))return;
    const names=readdirSync(dir).filter(f=>f!=="files.json");
    if(names.length!==Object.keys(meta.files).length || !names.every(f=>Object.hasOwn(meta.files,f)&&matches(join(dir,f),meta.files[f])))return;
    return exe;
  }catch{return;}
}

export function voiceFiles(env:NodeJS.ProcessEnv=process.env){
  const explicit = env.HUB_WHISPER_BIN;
  const own = engineDir(env);
  const legacyCli = join(toolsDir(env),"whisper","bin",executable);
  const cli = explicit || (existsSync(bundled)?checkEngine(bundled):
    existsSync(own)?checkEngine(own):legacyCli);
  if(!cli || !isAbsolute(cli) || !existsSync(cli))return;
  const override=env.HUB_WHISPER_MODEL;
  if(override)return isAbsolute(override)&&existsSync(override)?{cli,model:override,name:"custom"}:undefined;
  // A damaged preference must not prevent a household from starting.
  let choice;
  try{choice=modelChoice(env);}catch{return;}
  const {shared,legacy,asset,name}=choice;
  const model=matches(shared,asset)?shared:legacy&&matches(legacy,asset)?legacy:undefined;
  if(model)return {cli,model,name};
}
