// A published tag names immutable assets. The small signed indexes move only
// after both public downloads have been checked against the local release.
import {createHash, createPublicKey, sign, verify} from "node:crypto";
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {checkRelease, newer, releaseKey, validateChannel} from "../../tools/update.mjs";

export const applicationId="bot.tugboat.hub";
export const repo="tugboatdotbot/hub";
export const github="https://github.com/"+repo;
export const products={windows:"tugboat-hub-win-x64",android:"tugboat-hub-android"};
export const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
export const channelOf=v=>v.includes("-")?"preview":"stable";
export const indexName=(channel,platform)=>channel+"-"+platform+".json";
export function versionCode(v){
  newer(v,"0.0.0");
  const [major,minor,patch,preview]=v.split(/\.|-preview\./).map(Number);
  const code=major*10000000+minor*10000+patch*100+(preview??99);
  if(minor>999||patch>99||preview>98||code<1||code>2100000000)throw Error("Invalid Android version code.");
  return code;
}
export function fileName(v,platform){
  versionCode(v);
  if(!Object.hasOwn(products,platform))throw Error("Unknown platform.");
  return "Tugboat-Hub-"+v+(platform==="windows"?"-Setup.exe":"-Android.apk");
}
export const assetURL=(v,p)=>github+"/releases/download/v"+v+"/"+fileName(v,p);
export function channelConfig(publicKey,channel,platform){
  if(releaseKey(publicKey)?.asymmetricKeyType!=="ec"||!Object.hasOwn(products,platform))throw Error("Expected a P-256 Hub channel.");
  const url="https://raw.githubusercontent.com/"+repo+"/main/platforms/github/live/"+indexName(channel,platform);
  validateChannel({publicKey,product:products.windows,url,channel});
  return {publicKey,product:products[platform],url,channel};
}
export function readChannel(file,platform,channel){
  const actual=JSON.parse(readFileSync(file,"utf8"));
  const config=channelConfig(actual.publicKey,channel,platform);
  if(Object.keys(actual).length!==4||Object.keys(config).some(k=>actual[k]!==config[k]))throw Error("Wrong GitHub update configuration.");
  return config;
}
export function signEntry(privateKey,platform,version,bytes,now=Date.now(),channel=channelOf(version)){
  const publicKey=createPublicKey(privateKey).export({format:"pem",type:"spki"}).toString();
  const config=channelConfig(publicKey,channel,platform);
  const entry={product:config.product,channel,version,url:assetURL(version,platform),
    bytes:bytes.length,sha256:sha256(bytes),expires:now+30*86400000};
  if(platform==="android")Object.assign(entry,{applicationId,versionCode:versionCode(version)});
  const payload=JSON.stringify(entry);
  const envelope={payload,signature:sign("sha256",Buffer.from(payload),privateKey).toString("base64")};
  verifyEntry(config,envelope,platform,version,bytes,now);
  return envelope;
}
export function verifyEntry(config,envelope,platform,version,bytes,now=Date.now()){
  const expected=channelConfig(config.publicKey,config.channel,platform);
  if(config.url!==expected.url||config.product!==expected.product)throw Error("Wrong platform or URL.");
  if(!verify("sha256",Buffer.from(envelope.payload),config.publicKey,Buffer.from(envelope.signature,"base64")))throw Error("Invalid signature.");
  const entry=JSON.parse(envelope.payload);
  if(entry.version!==version||entry.channel!==config.channel||entry.product!==config.product||
     config.channel==="stable"&&channelOf(version)!=="stable"||entry.url!==assetURL(version,platform)||
     !Number.isSafeInteger(entry.expires)||entry.expires<=now||entry.expires>now+60*86400000||
     !Number.isSafeInteger(entry.bytes)||entry.bytes<1||entry.bytes>250000000||!/^[a-f0-9]{64}$/.test(entry.sha256)||
     bytes!==undefined&&(entry.bytes!==bytes.length||entry.sha256!==sha256(bytes)))throw Error("Release does not match the signed download.");
  if(platform==="windows")checkRelease(config,envelope,"0.0.0",now);
  else if(entry.applicationId!==applicationId||entry.versionCode!==versionCode(version))throw Error("Wrong Android identity.");
  return entry;
}
export const writeJson=(file,value)=>writeFileSync(file,JSON.stringify(value)+"\n",{flag:"wx"});
if(import.meta.main){
  const [op,file,version,out]=process.argv.slice(2);
  versionCode(version);
  const channel=channelOf(version);
  if(op==="prepare"){
    const publicKey=readFileSync(file,"utf8");
    for(const platform of Object.keys(products))writeJson(join(out,platform+".json"),channelConfig(publicKey,channel,platform));
  }else if(op==="android"){
    const c=readChannel(file,"android",channel);
    writeJson(out,{url:c.url,channel,publicKey:createPublicKey(c.publicKey).export({type:"spki",format:"der"}).toString("base64")});
  }else throw Error("Expected prepare or android.");
}
