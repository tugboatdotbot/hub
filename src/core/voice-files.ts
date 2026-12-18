// The Windows bundle has a private runtime. Source and portable installs
// can provision the same pinned engine without installing a personal assistant.
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from "node:fs";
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
type Model = "base.en"|"small";
type Mode = Model|"auto";
const modelLabel = {"base.en":"Fast English",small:"Standard",auto:"Automatic",custom:"Custom"} as const;

// The shared verifier caches successful hashes. A screen polls every four
// seconds, so also avoid hashing an unchanged damaged pack on every poll.
const rejected=new Map<string,string>();
function verifiedModel(path:string,asset:typeof baseEnglish){
  try{
    const file=lstatSync(path,{bigint:true});
    if(!file.isFile()||file.size!==BigInt(asset.bytes))return false;
    const key=[asset.sha256,file.dev,file.ino,file.ctimeNs,file.mtimeNs].join(":");
    if(rejected.get(path)===key)return false;
    const ok=matches(path,asset);
    if(ok)rejected.delete(path);
    else rejected.set(path,key);
    return ok;
  }catch{return false;}
}

function modelFiles(env:NodeJS.ProcessEnv,name:Model){
  const paths=modelPaths(env);
  const asset=name==="base.en"?baseEnglish:DOWNLOADS.model;
  const shared=join(dirname(paths.shared),asset.sha256+".bin");
  const legacy=name==="small"?paths.legacy:undefined;
  const model=verifiedModel(shared,asset)?shared:legacy&&verifiedModel(legacy,asset)?legacy:undefined;
  return {name,asset,shared,legacy,model,damaged:!model&&(existsSync(shared)||!!legacy&&existsSync(legacy))};
}

export function modelChoice(env:NodeJS.ProcessEnv=process.env,requested?:string){
  const preference=join(dataDir(env),"Tugboat Hub","Voice","model.txt");
  let mode=requested,defaulted=false;
  if(mode===undefined){
    // Earlier releases used Standard without writing a preference.
    try{mode=readFileSync(preference,"utf8").trim();}
    catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;mode="small";defaulted=true;}
  }
  if(mode!=="base.en"&&mode!=="small"&&mode!=="auto")throw Error("Choose --model auto, base.en or small.");
  // Both PC decoders use English. Base was faster on short command trials.
  // Decide from installed files alone, before the microphone opens.
  const first=modelFiles(env,mode==="small"?"small":"base.en");
  const fallback=mode==="auto"&&!first.model?modelFiles(env,"small"):undefined;
  const selected=fallback?.model?fallback:first;
  let reason=defaulted?"Standard is the default until you choose a model.":"Selected in voice setup.";
  if(mode==="auto"){
    if(first.model)reason="Automatic prefers Fast English for short English requests.";
    else if(fallback?.model)reason="Automatic chose Standard because Fast English "+(first.damaged?"failed verification.":"isn’t installed.");
    else reason=first.damaged||fallback?.damaged?"Automatic found no usable model. A file failed verification.":
      "Automatic needs Fast English or Standard installed.";
  }else if(!first.model)reason=modelLabel[mode]+(first.damaged?" failed verification.":" isn’t installed.");
  return {mode:mode as Mode,preference,...selected,reason};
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

function regular(path:string){
  try{return isAbsolute(path)&&statSync(path).isFile();}catch{return false;}
}

export type VoiceFiles={cli:string;model:string;name:Model|"custom";valid:()=>boolean};
// Only these fixed labels and explanations may travel to a screen.
export type RecognitionStatus={choice:string;active?:string;reason:string;pending?:string};
type Selection={files?:VoiceFiles;status:RecognitionStatus};

export function voiceSelection(env:NodeJS.ProcessEnv=process.env,requested?:string):Selection{
  if(env.HUB_VOICE==="off")return {status:{choice:"Off",reason:"Recognition is turned off on the home PC."}};
  const override=env.HUB_WHISPER_MODEL;
  let selected;
  try{selected=override?undefined:modelChoice(env,requested);}
  catch{return {status:{choice:"Unavailable",reason:"Check the saved voice choice and model folder on the home PC."}};}
  const choice=selected?modelLabel[selected.mode]:modelLabel.custom;
  const own=engineDir(env);
  const legacy=join(toolsDir(env),"whisper","bin",executable);
  // Keep explicit operator overrides and existing legacy installs. Automatic
  // never discovers an unchecked executable in an older tools directory.
  const dir=existsSync(bundled)?bundled:existsSync(own)?own:undefined;
  const cli=env.HUB_WHISPER_BIN||(dir?checkEngine(dir):selected?.mode==="auto"?undefined:legacy);
  if(!cli||!regular(cli)){
    const reason=env.HUB_WHISPER_BIN?"The custom speech program is unavailable.":
      dir?"The speech engine failed verification.":DOWNLOADS.program[target]?"Install the local speech engine on the home PC.":
        "Hub has no packaged speech engine for this PC.";
    return {status:{choice,reason}};
  }
  const engineReady=()=>dir&&!env.HUB_WHISPER_BIN?checkEngine(dir)===cli:regular(cli);
  if(!selected){
    if(!override||!regular(override))return {status:{choice,reason:"The custom model is unavailable."}};
    return {files:{cli,model:override,name:"custom",valid:()=>engineReady()&&regular(override)},
      status:{choice,active:choice,reason:"A custom model overrides voice setup."}};
  }
  const {model,name,reason,asset}=selected;
  if(!model)return {status:{choice,reason}};
  return {files:{cli,model,name,valid:()=>engineReady()&&verifiedModel(model,asset)},status:{choice,active:modelLabel[name],reason}};
}

export function voiceFiles(env:NodeJS.ProcessEnv=process.env){
  return voiceSelection(env).files;
}
