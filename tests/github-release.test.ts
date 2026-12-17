import {test} from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,randomBytes} from "node:crypto";
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync,existsSync,readdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {applicationId,assetURL,fileName,sha256} from "../platforms/github/channel.mjs";
import {identity,unlock} from "../platforms/github/identity.mjs";
import {prepare,makeIndexes,promote,readDownloads,site,draftArgs,notesFor,checkExpiry} from "../platforms/github/release.mjs";

const commit="a".repeat(40),v="0.2.0-preview.32";
const platforms=["windows","android"];
const {publicKey,privateKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
const pem=publicKey.export({type:"spki",format:"pem"}).toString();
const bytes=(p:string)=>Buffer.from("test bytes for "+p);
const fetchFile=async (url:string)=>bytes(url.endsWith(".exe")?"windows":"android");
function tmp(t:any){
  const path=mkdtempSync(join(tmpdir(),"hub-gh-"));
  t.after(()=>rmSync(path,{recursive:true,force:true}));
  return path;
}
function fixture(root:string,version=v,parts=platforms,now=Date.now()){
  const work=join(root,version+"-"+parts.join("-")+"-"+now);
  mkdirSync(join(work,"packages"),{recursive:true});
  prepare(work,pem,version,parts,commit);
  for(const p of parts)writeFileSync(join(work,"packages",fileName(version,p)),bytes(p));
  return makeIndexes(work,pem,privateKey,version,parts,now);
}
test("offline identity pins the public key, rejects private fields and requires the correct backup",t=>{
  const folder=tmp(t),file=join(folder,"identity.json"),passphrase=randomBytes(24).toString("hex");
  const info={publicKey:pem,androidCertificate:sha256(bytes("certificate")),applicationId};
  writeFileSync(file,JSON.stringify({...info,secret:"no"}));
  assert.throws(()=>identity(file));
  writeFileSync(file,JSON.stringify(info));
  const previous=process.env.HUB_KEY_PASSWORD;
  try{
    writeFileSync(join(folder,"updates.pem"),privateKey.export({format:"pem",type:"pkcs8",cipher:"aes-256-cbc",passphrase}));
    process.env.HUB_KEY_PASSWORD="wrong";
    assert.throws(()=>unlock(folder,identity(file)));
    process.env.HUB_KEY_PASSWORD=passphrase;
    assert.equal(unlock(folder,identity(file)).asymmetricKeyType,"ec");
    assert.throws(()=>unlock(folder,{...info,publicKey:"wrong"}));
  }finally{if(previous===undefined)delete process.env.HUB_KEY_PASSWORD;else process.env.HUB_KEY_PASSWORD=previous;}
});
test("release notes must describe exactly the current version and exclude older entries",()=>{
  const entry="## v"+v+" · Title\r\n\r\n- New check.";
  const history="# Changes\r\n\r\n"+entry+"\r\n\r\n## v0.1.0 · Older\n- Older change.";
  const notes=notesFor(history,v);
  assert.equal(notes,entry.replaceAll("\r\n","\n"));
  assert.throws(()=>notesFor(history,"0.1.0"));
  assert.throws(()=>notesFor(history+"\n"+entry,v));
  assert.throws(()=>notesFor("## v"+v+"\n",v));
  const args=draftArgs("stage",v,platforms,commit,notes);
  assert(args[args.indexOf("--notes")+1].startsWith(notes+"\n\n"));
});
test("a draft includes only requested packages and their checksums, requires a tag and cannot publish",()=>{
  const args=draftArgs("build",v,platforms,commit);
  assert(args.includes("--draft")&&args.includes("--prerelease")&&args.includes("--latest=false")&&args.includes("--verify-tag"));
  assert.deepEqual(args.slice(-3),[...platforms.map(p=>fileName(v,p)),"SHA256SUMS.txt"].map(n=>join("build","packages",n)));
  assert(!args.join(" ").match(/\.pem|\.p12|secret|indexes\.json/));
  const android=draftArgs("build","0.2.0",["android"],commit);
  assert(!android.includes("--prerelease")&&!android.join(" ").includes(".exe"));
});
test("no download page or channel changes until both public files match the signed packages",async t=>{
  const root=tmp(t),live=join(root,"live"),indexes=fixture(root);
  await assert.rejects(promote(live,pem,v,platforms,indexes,async u=>u.endsWith(".exe")?bytes("windows"):bytes("wrong")));
  assert(!existsSync(live));
  assert.throws(()=>site(join(root,"site"),{}));
  await promote(live,pem,v,platforms,indexes,fetchFile);
  const downloads=readDownloads(live,pem);
  for(const p of platforms)assert.equal(downloads[p].url,assetURL(v,p));
  const out=join(root,"site");
  site(out,downloads);
  assert.deepEqual(readdirSync(out).sort(),["fonts","icons","index.html","previews"]);
  assert(!readFileSync(join(out,"index.html"),"utf8").includes("PRIVATE KEY"));
  assert.throws(()=>readDownloads(live,pem,Date.now()+31*86400000));
  await assert.rejects(promote(live,pem,"0.2.0-preview.31",platforms,fixture(root,"0.2.0-preview.31"),fetchFile));
  assert.deepEqual(readDownloads(live,pem),downloads);
});
test("Android can go first, renew the same release and graduate preview users to stable",async t=>{
  const root=tmp(t),live=join(root,"live"),android=["android"],now=Date.now();
  const first=fixture(root,v,android,now);
  await promote(live,pem,v,android,first,fetchFile,now);
  assert.deepEqual(Object.keys(readDownloads(live,pem)),android);
  const later=now+25*86400000;
  checkExpiry(live,pem,now);
  assert.throws(()=>checkExpiry(live,pem,later),/Renew/);
  await promote(live,pem,v,android,fixture(root,v,android,later),fetchFile,later);
  checkExpiry(live,pem,later);
  assert.equal(readDownloads(live,pem,later+10*86400000).android.version,v);
  await promote(live,pem,"0.2.0",android,fixture(root,"0.2.0",android,later),fetchFile,later);
  assert.equal(readDownloads(live,pem,later).android.version,"0.2.0");
  assert.equal(JSON.parse(JSON.parse(readFileSync(join(live,"preview-android.json"),"utf8")).payload).version,"0.2.0");
});
