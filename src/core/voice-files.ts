// The Windows bundle has a private runtime. Source and portable installs
// can provision the same pinned engine without installing a personal assistant.
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DOWNLOADS, dataDir, matches, modelPaths, toolsDir } from "./vendor/tugboat-shared/speech.ts";

export const target = process.platform+"-"+process.arch;
export const executable = process.platform==="win32"?"whisper-cli.exe":"whisper-cli";
export const bundled = fileURLToPath(new URL("../../runtime/whisper",import.meta.url));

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
  const legacy = join(toolsDir(env),"whisper","bin",executable);
  const cli = explicit || (existsSync(bundled)?checkEngine(bundled):
    existsSync(own)?checkEngine(own):legacy);
  if(!cli || !isAbsolute(cli) || !existsSync(cli))return;
  const paths=modelPaths(env);
  const model=env.HUB_WHISPER_MODEL || (matches(paths.shared,DOWNLOADS.model)?paths.shared:
    matches(paths.legacy,DOWNLOADS.model)?paths.legacy:undefined);
  if(!model||!isAbsolute(model)||!existsSync(model))return;
  return {cli,model};
}
