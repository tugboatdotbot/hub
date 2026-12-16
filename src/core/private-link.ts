// A separate TLS identity per saved home. Never put its key in a household
// export, a QR code, the database, or a log. Losing it requires a new pairing.
import {generateKeyPairSync,randomBytes,sign,X509Certificate,createPrivateKey} from "node:crypto";
import {existsSync,readFileSync,writeFileSync} from "node:fs";
import {hostname} from "node:os";
import {createRequire} from "node:module";

const hex=(s:string)=>Buffer.from(s,"hex");
function field(tag:number,...parts:Buffer[]){
  const value=Buffer.concat(parts), n=value.length;
  return Buffer.concat([Buffer.from(n<128?[tag,n]:n<256?[tag,129,n]:[tag,130,n>>8,n&255]),value]);
}
const seq=(...v:Buffer[])=>field(48,...v);
const date=(t:number)=>field(23,Buffer.from(new Date(t).toISOString().replace(/\D/g,"").slice(2,14)+"Z"));

// Fixed X.509 v3 profile. The tablet trusts the exact SHA-256 digest from
// the owner console, never a network-provided hostname or a system CA.
function createIdentity(){
  const {privateKey,publicKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
  const label=hostname().split(".")[0].toLowerCase();
  const local=(/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(label)?label:"hub-"+randomBytes(6).toString("hex"))+".local";
  const name=seq(field(49,seq(hex("0603550403"),field(12,Buffer.from(local)))));
  const algorithm=hex("300a06082a8648ce3d040302"); // ecdsa-with-SHA256
  const now=Date.now();
  const tbs=seq(hex("a003020102"),field(2,hex("01"),randomBytes(15)),algorithm,name,
    seq(date(now-86400000),date(now+3652*86400000)),name,
    publicKey.export({type:"spki",format:"der"}),
    field(163,seq(seq(hex("0603551d11"),field(4,seq(field(130,Buffer.from(local))))))));
  const raw=seq(tbs,algorithm,field(3,hex("00"),sign("sha256",tbs,privateKey)));
  return {cert:new X509Certificate(raw).toString(),key:privateKey.export({type:"pkcs8",format:"pem"})};
}

export function privateLink(file:string){
  if(file===":memory:")throw Error("Encrypted links need a saved household.");
  const path=file+".identity";
  if(!existsSync(path))writeFileSync(path,JSON.stringify(createIdentity()),{flag:"wx",mode:0o600});
  const {cert,key}=JSON.parse(readFileSync(path,"utf8"));
  const x=new X509Certificate(cert);
  if(!x.verify(x.publicKey)||!x.checkPrivateKey(createPrivateKey(key))||Date.now()>Date.parse(x.validTo))
    throw Error("Check the saved home identity before linking screens.");
  return {cert,key,pin:x.fingerprint256.replaceAll(":","").toLowerCase(),local:x.subject.slice(3)};
}
export type Identity=ReturnType<typeof privateLink>;

export function announce(id:Identity,port:number){
  // Discovery is advisory. On isolated networks the saved address and
  // manual recovery both work without multicast.
  const fail=()=>console.warn("Local discovery unavailable. Use the address in Access.");
  const {Bonjour}=createRequire(import.meta.url)("./vendor/discovery.cjs");
  const bus=new Bonjour({},fail);
  bus.server.mdns.on("error",fail);
  const service=bus.publish({name:"Tugboat-"+id.pin.slice(0,16),type:"tugboathub",port,probe:false});
  service.on("error",fail);
  return ()=>bus.destroy();
}
