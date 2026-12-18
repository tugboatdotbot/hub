// The optional voice pack lives outside the home database. Only this PC
// chooses the code and model paths. No text is passed on a command line.
import {existsSync} from "node:fs";
import {fork,spawnSync,type ChildProcess} from "node:child_process";
import {fileURLToPath} from "node:url";
import {join,resolve} from "node:path";
import {Refusal} from "./refusal.ts";
import {interactiveSpeech,wave} from "./speech.ts";

// This voice pack reads lexicon entries. Bare digits and degree symbols
// can disappear entirely. Keep display text and other speech engines intact.
const ones="zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const tens="twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
function sayNumber(digits:string):string{
  if(digits.length>4||/^0\d/.test(digits))return [...digits].map(d=>ones[Number(d)]).join(" ");
  const n=Number(digits);
  if(n<20)return ones[n];
  const scale=n<100?10:n<1000?100:1000;
  const head=scale===10?tens[Math.floor(n/10)-2]:
    ones[Math.floor(n/scale)]+(scale===100?" hundred":" thousand");
  return n%scale?head+" "+sayNumber(String(n%scale)):head;
}

export function spokenNumbers(text:string){
  return text
    .replace(/[’‘]/g,"'")
    .replace(/\b([01]?\d|2[0-3]):([0-5]\d)(?:\s*([ap])m\b)?/gi,(_,h:string,m:string,period?:string)=>{
      const mins=m==="00"?(period?"":" o'clock"):" "+(m[0]==="0"?"oh ":"")+sayNumber(String(Number(m)));
      return sayNumber(String(Number(h)))+mins+(period?" "+period.toLowerCase()+" m":"");
    })
    .replace(/\b(\d{1,2})\s*([ap])m\b/gi,"$1 $2 m")
    .replace(/(^|[\s(])[-−](?=\d)/g,"$1minus ")
    .replace(/(\d)°([CF])?/gi,(_,d:string,unit?:string)=>d+" degrees"+(unit?unit.toUpperCase()==="C"?" Celsius":" Fahrenheit":""))
    .replace(/(\d)%/g,"$1 percent")
    .replace(/\d+(?:\.\d+)?/g,match=>{
      const [whole,fraction]=match.split(".");
      return sayNumber(whole)+(fraction?" point "+[...fraction].map(d=>ones[Number(d)]).join(" "):"");
    });
}

export const runtimeVersion="1.31.1";
export const modelName="kokoro-int8-multi-lang-v1_0";
export const modelFiles=["model.int8.onnx","tokens.txt","voices.bin","lexicon-us-en.txt","LICENSE"];
export function replyPath(env=process.env) {
  if(env.HUB_REPLY_DIR)return resolve(env.HUB_REPLY_DIR);
  if(env.LOCALAPPDATA)return join(env.LOCALAPPDATA,"Tugboat Hub","Voices","kokoro-v1.0-ort-"+runtimeVersion);
}
export function replyInstalled(env=process.env) {
  const dir=replyPath(env);
  return !!dir&&process.platform==="win32"&&process.arch==="x64"&&env.HUB_VOICE!=="off"
    &&modelFiles.every(f=>existsSync(join(dir,modelName,f)))
    &&["onnxruntime-node","onnxruntime-common"].every(id=>existsSync(join(dir,"node_modules",id,"package.json")));
}

// A previous pack can supply verified model data during setup. Never load
// its native module. Keep device replies available until the upgrade.
export function needsReplyUpgrade(env=process.env) {
  if(env.HUB_REPLY_DIR||!env.LOCALAPPDATA||env.HUB_VOICE==="off"||
     process.platform!=="win32"||process.arch!=="x64")return false;
  return existsSync(join(env.LOCALAPPDATA,"Tugboat Hub","Voices","kokoro-v1.0-sherpa-2.0.4",modelName,"model.int8.onnx"));
}

// Windows can allow installation but reject the native module. Check it
// once per pack and process, outside the home and without loading the model.
const workerFile=fileURLToPath(new URL("./reply-worker.mjs",import.meta.url));
const workerEnv=()=>({SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP});
const verified=new Map<string,boolean>();
export function replyEnabled(env=process.env){
  if(!replyInstalled(env))return false;
  const dir=replyPath(env)!;
  if(!verified.has(dir)){
    const check=spawnSync(process.execPath,[workerFile,dir,modelName,"--probe"],{
      cwd:dir,env:workerEnv(),windowsHide:true,timeout:3000,stdio:"ignore"
    });
    verified.set(dir,check.status===0);
  }
  return verified.get(dir)!;
}

let worker:ChildProcess|undefined;
let busy=false;
let idle:NodeJS.Timeout|undefined;
function close(child:ChildProcess){
  if(child===worker)worker=undefined;
  if(child.exitCode===null)child.kill();
}
function engine(){
  if(worker?.connected)return worker;
  const dir=replyPath()!;
  // Isolate native code. A failed model load cannot take down the home.
  const child=worker=fork(workerFile,[dir,modelName],{
    cwd:dir,execArgv:[],windowsHide:true,serialization:"advanced",stdio:["ignore","ignore","ignore","ipc"],
    env:workerEnv()
  });
  child.on("error",()=>{if(child===worker)worker=undefined;});
  child.on("exit",()=>{if(child===worker)worker=undefined;});
  if(process.platform==="win32")interactiveSpeech(child.pid);
  child.unref();
  child.channel?.unref();
  return child;
}
// Start loading while a person is asking. No text or recording is needed.
export function prepareReply(){
  if(busy||!replyEnabled())return;
  clearTimeout(idle);
  const child=engine();
  idle=setTimeout(()=>close(child),90000).unref();
}

// Both local voices pad each clip. Remove only quiet edges before the
// transfer to the screen. Keep 60 ms before soft consonants and 180 ms
// after speech so adjacent sentences still have a natural pause.
export function trimReply(pcm:Buffer){
  const bytesPerMs=48; // signed 16-bit mono at 24 kHz
  const cap=450*bytesPerMs;
  const quiet=(i:number)=>Math.abs(pcm.readInt16LE(i))<=49;
  let start=0,end=pcm.length;
  while(start<end&&start<cap+60*bytesPerMs&&quiet(start))start+=2;
  while(end>start&&pcm.length-end<cap+180*bytesPerMs&&quiet(end-2))end-=2;
  if(start===end)return pcm;
  return pcm.subarray(Math.max(0,start-60*bytesPerMs),Math.min(pcm.length,end+180*bytesPerMs));
}

export async function speakReply(text:unknown,voice:unknown,signal?:AbortSignal) {
  if(typeof text!=="string"||!text.trim()||text.length>360||/[\x00-\x1f]/.test(text)||(voice!=="heart"&&voice!=="michael"))
    throw new Refusal(400,"Choose a voice and a short reply.");
  const words=spokenNumbers(text);
  if(words.length>720)throw new Refusal(400,"Choose a shorter reply.");
  if(!replyEnabled())throw new Refusal(503,"Local reply voices are unavailable.");
  if(busy)throw new Refusal(429,"The voice is busy. Try again shortly.");
  signal?.throwIfAborted();
  busy=true;
  clearTimeout(idle);
  try {
    const child=engine();
    return await new Promise<Buffer>((resolve,reject)=>{
      const finish=()=>{
        clearTimeout(timer);
        signal?.removeEventListener("abort",fail);
        child.off("error",fail);
        child.off("exit",fail);
        child.off("message",audio);
        child.channel?.unref();
      };
      function fail(){
        finish();
        close(child);
        reject(new Refusal(503,"The local voice could not read that reply."));
      }
      function audio(pcm:unknown) {
        if(!Buffer.isBuffer(pcm)||pcm.length<2||pcm.length%2||pcm.length>48000*45)return fail();
        finish();
        idle=setTimeout(()=>close(child),90000).unref();
        resolve(wave(trimReply(pcm),24000));
      }
      const timer=setTimeout(fail,20000);
      child.channel?.ref();
      child.once("error",fail);
      child.once("exit",fail);
      child.once("message",audio);
      signal?.addEventListener("abort",fail,{once:true});
      child.send({text:words,sid:voice==="heart"?3:16});
    });
  }finally{busy=false;}
}
