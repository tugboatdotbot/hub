// Optional local synthesis for Windows x64. Uses verified release archives,
// no package manager, installer scripts, microphone or account.
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {copyFileSync,readFileSync,existsSync,mkdirSync,mkdtempSync,renameSync,rmSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {ensureAsset} from "../src/core/vendor/tugboat-shared/speech.ts";
import {runtimeVersion,modelFiles,modelName,replyPath,replyEnabled,replyInstalled} from "../src/core/replies.ts";

// Only the public JS API and signed Windows x64 binaries are used. Avoid
// postinstall scripts, optional accelerator downloads and other platforms.
const packages=[
  ["onnxruntime-common",72322,"967acac0c2a22122461e526aeda07305da7289d94f276920d8a6919483f07bfc",["package/dist/cjs"]],
  ["onnxruntime-node",115391311,"d7a3de2b1bba92614abc74af909cc0ba4f4dd5347735418794edeb58cfef2d22",
    ["package/dist","package/bin/napi-v6/win32/x64"]]
];
const notices=[
  ["LICENSE",1073,"2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c"],
  ["ThirdPartyNotices.txt",338088,"143764b952fdb1a7c69ce653bfba74a7744d6a8a573bfb73e235fba356c83de3"]
];
// Reuse only the verified model data, never code from the previous engine.
const hashes={
  "model.int8.onnx":"75635ea3b85a32d00094dcdd61a258aba87c160f7c264c304a7b3ae9d734195e",
  "lexicon-us-en.txt":"7daaab53a181be9885b853a8582bf1838186317e5dadacbcef9c426d6fa0da14",
  "tokens.txt":"6ebb6bb288f20f3ae8d004d3c2ca27697da27c037d75e81a60e2a6a663f95425",
  "voices.bin":"1c5a5b983d3d50d8586d437a51f3faa2da7919ce76a013c081e65671a3447c29",
  "LICENSE":"cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30"
};
function reuseModel(root,output){
  const from=join(root,"kokoro-v1.0-sherpa-2.0.4",modelName);
  const to=join(output,modelName);
  if(!existsSync(from))return false;
  try{
    mkdirSync(to);
    for(const name of modelFiles){
      const path=join(to,name);
      copyFileSync(join(from,name),path);
      if(createHash("sha256").update(readFileSync(path)).digest("hex")!==hashes[name])throw Error("Model changed.");
    }
    return true;
  }catch{
    rmSync(to,{recursive:true,force:true});
    return false;
  }
}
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
    for(const [name,bytes,sha256,parts] of packages){
      const filename=name+"-"+runtimeVersion+".tgz";
      await extract(filename,{bytes,sha256,url:"https://registry.npmjs.org/"+name+"/-/"+filename},
        join(output,"node_modules",name),["--strip-components=1","package/package.json",...parts]);
    }
    for(const [name,bytes,sha256] of notices){
      const filename="onnxruntime-"+name;
      const url="https://raw.githubusercontent.com/microsoft/onnxruntime/v"+runtimeVersion+"/"+name;
      const source=process.env.HUB_REPLY_SOURCE?join(process.env.HUB_REPLY_SOURCE,filename):undefined;
      await ensureAsset({bytes,sha256,url},join(output,filename),{source,offline:args.includes("--offline")});
    }
    if(!reuseModel(root,output))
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
