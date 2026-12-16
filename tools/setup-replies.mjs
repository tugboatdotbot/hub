// Optional local synthesis for Windows x64. Uses verified release archives,
// no package manager, installer scripts, microphone or account.
import {execFileSync} from "node:child_process";
import {existsSync,mkdirSync,mkdtempSync,renameSync,rmSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {ensureAsset} from "../src/core/vendor/tugboat-shared/speech.ts";
import {modelFiles,modelName,replyPath,replyEnabled,replyInstalled} from "../src/core/replies.ts";

const packages=[
  ["sherpa-onnx-node",15399,"0e843137db4beaf61519041dbb3e319055e1c5e6f89f89f47fe69f8f3a806c8a"],
  ["sherpa-onnx-win-x64",9321134,"c06fd841b2b3c62b2c4f31b47a5262c4924d30872c2f4b6ba415f8cc40e44cee"]
];
const model={url:"https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/"+modelName+".tar.bz2",
  bytes:132353410,sha256:"72c347230107ef8a31098ec4d468a605244beef5f1ed00db97efa13518800653"};

export async function setupReplies(args=[]){
  if(args.some(a=>a!=="--offline"))throw Error("Usage: node tools/setup-replies.mjs [--offline]");
  const dir=replyPath();
  if(!dir||process.platform!=="win32"||process.arch!=="x64")throw Error("This reply pack currently needs Windows x64.");
  const available=env=>{
    if(!replyInstalled(env))return false;
    if(!replyEnabled(env))throw Error("Windows could not load the optional voice pack. Keep Windows protections on. Use a device voice in More instead.");
    return true;
  };
  if(available({...process.env,HUB_VOICE:"local"}))return;
  if(existsSync(dir))throw Error("An incomplete voice folder already exists. Move it aside and try again.");
  const root=dirname(dir);
  mkdirSync(root,{recursive:true});
  const temp=mkdtempSync(join(root,".voice-"));
  const output=join(temp,"ready");
  const extract=async (name,asset,dest,parts)=>{
    const path=join(temp,name);
    const source=process.env.HUB_REPLY_SOURCE?join(process.env.HUB_REPLY_SOURCE,name):undefined;
    await ensureAsset(asset,path,{source,offline:args.includes("--offline")});
    mkdirSync(dest,{recursive:true});
    execFileSync(join(process.env.SystemRoot,"System32","tar.exe"),["-xf",path,"-C",dest,...parts],{windowsHide:true});
  };
  try{
    for(const [name,bytes,sha256] of packages)
      await extract(name+".tgz",{bytes,sha256,url:"https://registry.npmjs.org/"+name+"/-/"+name+"-2.0.4.tgz"},
        join(output,"node_modules",name),["--strip-components=1"]);
    await extract(modelName+".tar.bz2",model,output,modelFiles.map(n=>modelName+"/"+n));
    if(!available({HUB_REPLY_DIR:output}))throw Error("Missing voice files.");
    renameSync(output,dir);
  }finally{rmSync(temp,{recursive:true,force:true,maxRetries:3});}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    await setupReplies(process.argv.slice(2));
    console.log("Reply voices ready. Reload Hub to choose a voice.");
  }catch(e){console.error(e.message);process.exitCode=1;}
}
