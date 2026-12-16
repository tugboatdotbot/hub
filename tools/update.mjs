// Opt-in Windows channel. The installed build carries only a public release
// key. A development build has no channel, makes no request and installs nothing.
import { createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dataDir, ensureAsset } from "../src/core/vendor/tugboat-shared/speech.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const product="tugboat-hub-win-x64";
const secure=value=>{
  const u=new URL(value);
  if(u.protocol!=="https:"||u.username||u.password||u.hash)throw Error("Use an HTTPS release address.");
  return u.href;
};
function version(value){
  const r=typeof value==="string"&&/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-preview\.([1-9]\d{0,5}))?$/.exec(value);
  if(!r)throw Error("Unknown Hub release version.");
  return [Number(r[1]),Number(r[2]),Number(r[3]),r[4]?Number(r[4]):Infinity];
}
export function newer(candidate,running){
  const a=version(candidate), b=version(running);
  for(let n=0;n<4;n++)if(a[n]!==b[n])return a[n]>b[n];
  return false;
}

// P-256 also works on older Android tablets. Keep existing Ed25519 feeds valid.
export function releaseKey(pem){
  if(typeof pem!=="string"||!/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+-----END PUBLIC KEY-----\n?$/.test(pem))return;
  const key=createPublicKey(pem);
  if(key.asymmetricKeyType==="ed25519"||key.asymmetricKeyType==="ec"&&key.asymmetricKeyDetails?.namedCurve==="prime256v1")return key;
}

export function validateChannel(config){
  if(!["preview","stable"].includes(config.channel)||config.product!==product)throw Error("Wrong product or channel.");
  secure(config.url);
  const key=releaseKey(config.publicKey);
  if(!key)throw Error("Use an Ed25519 or P-256 public key.");
  if(Object.keys(config).sort().join(",")!=="channel,product,publicKey,url")throw Error("Unexpected channel fields.");
  return config;
}

export function checkRelease(config,envelope,running,now=Date.now()){
  validateChannel(config);
  if(typeof envelope.payload!=="string"||typeof envelope.signature!=="string"||
    !verify(releaseKey(config.publicKey).asymmetricKeyType==="ec"?"sha256":null,Buffer.from(envelope.payload),config.publicKey,Buffer.from(envelope.signature,"base64")))
    throw Error("Invalid release signature.");
  const entry=JSON.parse(envelope.payload);
  if(entry.product!==product||entry.channel!==config.channel||entry.channel==="stable"&&String(entry.version).includes("-"))
    throw Error("Different release channel.");
  if(!Number.isSafeInteger(entry.expires)||entry.expires<=now||entry.expires>now+60*86400000)
    throw Error("Release information is expired or outside its validity window.");
  if(!Number.isSafeInteger(entry.bytes)||entry.bytes<1||entry.bytes>250_000_000||
    typeof entry.sha256!=="string"||!/^([a-f0-9]{64})$/.test(entry.sha256))throw Error("Invalid package size or checksum.");
  secure(entry.url);
  return newer(entry.version,running)?entry:undefined;
}

const transfer=new AbortController();
async function readFeed(url){
  const res=await fetch(secure(url),{signal:AbortSignal.any([transfer.signal,AbortSignal.timeout(15000)]),redirect:"error"});
  if(!res.ok||!res.body)throw Error("Cannot check for updates.");
  const parts=[];
  let n=0;
  for await(const bytes of res.body){
    n+=bytes.length;
    if(n>16384)throw Error("Unexpected release response.");
    parts.push(bytes);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}

export async function stageUpdate(config,running,dir,read=readFeed){
  validateChannel(config);
  const entry=checkRelease(config,await read(config.url),running);
  if(!entry)return;
  const file=join(dir,entry.sha256+".exe");
  await ensureAsset(entry,file,{signal:transfer.signal});
  return {file,version:entry.version,hash:entry.sha256,expires:entry.expires};
}
if(import.meta.main){
  if(process.env.HUB_SETUP_PIPE==="1")process.stdin.once("end",()=>transfer.abort()).resume();
  try{
    const config=JSON.parse(readFileSync(join(root,"runtime","hub-channel.json"),"utf8"));
    if(process.argv[2]==="validate")validateChannel(config);
    else{
      const current=JSON.parse(readFileSync(join(root,"src","version.json"),"utf8")).version;
      const next=await stageUpdate(config,current,join(dataDir(),"Tugboat Hub","Updates"));
      console.log(next?"READY "+next.version+" "+next.hash+" "+next.expires:"CURRENT");
    }
  }catch{
    console.error("Update unavailable. The installed version is unchanged.");
    process.exitCode=1;
  }finally{if(process.env.HUB_SETUP_PIPE==="1")process.stdin.destroy();}
}
