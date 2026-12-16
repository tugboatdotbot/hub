import {createPrivateKey,createPublicKey,generateKeyPairSync,X509Certificate} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {applicationId,channelConfig,sha256,writeJson} from "./channel.mjs";

export function identity(path){
  const i=JSON.parse(readFileSync(path,"utf8"));
  if(Object.keys(i).sort().join(",")!=="androidCertificate,applicationId,publicKey"||
     i.applicationId!==applicationId||!/^[a-f0-9]{64}$/.test(i.androidCertificate))throw Error("Wrong Hub identity.");
  channelConfig(i.publicKey,"preview","windows");
  return i;
}
export function unlock(folder,pinned){
  const key=createPrivateKey({key:readFileSync(join(folder,"updates.pem")),passphrase:process.env.HUB_KEY_PASSWORD});
  if(createPublicKey(key).export({format:"pem",type:"spki"}).toString()!==pinned.publicKey)throw Error("Update identity changed.");
  return key;
}
if(import.meta.main){
  const dir=process.argv[2],passphrase=process.env.HUB_KEY_PASSWORD;
  if(!passphrase||passphrase.length<16)throw Error("Run keys.ps1 to create your signing identity.");
  const cert=new X509Certificate(readFileSync(join(dir,"android.cer")));
  if(Date.parse(cert.validTo)<Date.now()+25*365*86400000)throw Error("A long-lived Android certificate is required.");
  const {publicKey,privateKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
  writeFileSync(join(dir,"updates.pem"),privateKey.export({type:"pkcs8",format:"pem",cipher:"aes-256-cbc",passphrase}),{flag:"wx",mode:0o600});
  const file=join(dir,"identity.json");
  writeJson(file,{applicationId,androidCertificate:sha256(cert.raw),publicKey:publicKey.export({format:"pem",type:"spki"}).toString()});
  unlock(dir,identity(file));
}
