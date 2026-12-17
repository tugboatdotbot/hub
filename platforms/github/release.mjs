// Build offline and promote only an already published, re-downloaded tag.
// Only the explicit draft command writes to GitHub. Nothing pushes main.
import {execFileSync} from "node:child_process";
import {copyFileSync,existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {newer} from "../../tools/update.mjs";
import {assetURL,channelConfig,channelOf,fileName,github,indexName,products,readChannel,
  repo,sha256,signEntry,verifyEntry,versionCode,writeJson} from "./channel.mjs";
import {identity,unlock} from "./identity.mjs";

const folder=import.meta.dirname,root=resolve(folder,"../.."),live=join(folder,"live");
const json=file=>JSON.parse(readFileSync(file,"utf8"));
const git=(...args)=>execFileSync("git",args,{cwd:root,encoding:"utf8"}).trim();
const selected=value=>{
  if(value==="both")return Object.keys(products);
  if(!Object.hasOwn(products,value))throw Error("Choose android, windows or both.");
  return [value];
};
const feeds=version=>channelOf(version)==="preview"?["preview"]:["stable","preview"];
const tag=v=>"v"+v;

export function prepare(work,key,v,platforms,commit){
  versionCode(v);
  for(const p of platforms)writeJson(join(work,p+".json"),channelConfig(key,channelOf(v),p));
  writeJson(join(work,"source.json"),{version:v,commit,platforms});
}

function bytesFor(work,v,p){
  return readFileSync(join(work,"packages",fileName(v,p)));
}
function sums(work,v,platforms){
  return platforms.map(p=>sha256(bytesFor(work,v,p))+"  "+fileName(v,p)+"\n").join("");
}
export function makeIndexes(work,key,privateKey,v,platforms,now=Date.now()){
  const indexes={};
  for(const p of platforms){
    const config=readChannel(join(work,p+".json"),p,channelOf(v));
    if(config.publicKey!==key)throw Error("The build uses a different key.");
    const bytes=bytesFor(work,v,p);
    for(const channel of feeds(v)){
      const envelope=signEntry(privateKey,p,v,bytes,now,channel);
      verifyEntry(channelConfig(key,channel,p),envelope,p,v,bytes,now);
      indexes[indexName(channel,p)]=envelope;
    }
  }
  return indexes;
}

export async function download(url,expected){
  const response=await fetch(url,{signal:AbortSignal.timeout(300000),redirect:"follow",credentials:"omit"});
  const final=new URL(response.url);
  if(!response.ok||!response.body||final.protocol!=="https:"||
     !["github.com","release-assets.githubusercontent.com","objects.githubusercontent.com"].includes(final.hostname))
    throw Error("Download unavailable. Leave the current live files in place.");
  let size=0;
  const parts=[];
  for await(const chunk of response.body){
    size+=chunk.length;
    if(size>expected||size>250000000)throw Error("Oversized download.");
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

// Even an expired previous index protects against rollback or replacing bytes
// under a version already installed. Stable builds can graduate preview users.
function checkPrevious(file,key,channel,p,next){
  if(!existsSync(file))return true;
  const envelope=json(file),prior=JSON.parse(envelope.payload);
  const config=channelConfig(key,channel,p);
  verifyEntry(config,envelope,p,prior.version,undefined,prior.expires-1);
  if(newer(prior.version,next.version)){
    if(channel==="preview"&&channelOf(next.version)==="stable")return false;
    throw Error("Refusing to roll back "+p);
  }
  if(prior.version===next.version&&(prior.sha256!==next.sha256||prior.expires>next.expires))
    throw Error("Never replace a release or shorten its validity.");
  return true;
}
export async function promote(directory,key,v,platforms,indexes,fetchBytes=download,now=Date.now()){
  const changes=[];
  for(const p of platforms){
    const main=indexes[indexName(channelOf(v),p)];
    const offer=verifyEntry(channelConfig(key,channelOf(v),p),main,p,v,undefined,now);
    const downloaded=await fetchBytes(offer.url,offer.bytes);
    for(const channel of feeds(v)){
      const name=indexName(channel,p),envelope=indexes[name],file=join(directory,name);
      const next=verifyEntry(channelConfig(key,channel,p),envelope,p,v,downloaded,now);
      if(checkPrevious(file,key,channel,p,next))changes.push([file,envelope]);
    }
  }
  // No change until every selected platform passes. The Git commit is atomic.
  mkdirSync(directory,{recursive:true});
  for(const [file,envelope] of changes){
    const temp=file+".tmp";
    writeJson(temp,envelope);renameSync(temp,file);
  }
}

// Check both tracks, including preview when the site offers stable.
export function checkExpiry(directory,key,now=Date.now()){
  const reminders=[];
  for(const p of Object.keys(products))for(const channel of ["stable","preview"]){
    const file=join(directory,indexName(channel,p));
    if(!existsSync(file))continue;
    const envelope=json(file),v=JSON.parse(envelope.payload).version;
    const e=verifyEntry(channelConfig(key,channel,p),envelope,p,v,undefined,now);
    if(e.expires-now<=10*86400000)reminders.push(indexName(channel,p)+" expires "+new Date(e.expires).toISOString());
  }
  if(reminders.length)throw Error("Renew the signed update information. "+reminders.join(", "));
}

export function readDownloads(directory,key,now=Date.now()){
  const downloads={};
  for(const p of Object.keys(products)){
    for(const channel of ["stable","preview"]){
      const file=join(directory,indexName(channel,p));
      if(!existsSync(file))continue;
      const envelope=json(file),v=JSON.parse(envelope.payload).version;
      const entry=verifyEntry(channelConfig(key,channel,p),envelope,p,v,undefined,now);
      downloads[p]={version:v,url:entry.url,bytes:entry.bytes,sha256:entry.sha256};
      break;
    }
  }
  return downloads;
}

export function site(out,downloads){
  if(!Object.keys(downloads).length)throw Error("No verified downloads.");
  for(const [p,e] of Object.entries(downloads)){
    if(e.url!==assetURL(e.version,p)||!/^[a-f0-9]{64}$/.test(e.sha256)||!Number.isSafeInteger(e.bytes))throw Error("Unexpected site entry.");
  }
  const template=readFileSync(join(root,"docs/install.html"),"utf8");
  if(!template.includes("const downloads={};"))throw Error("Unexpected download page.");
  const html=template.replace("const downloads={};","const downloads="+JSON.stringify(downloads)+";")
    .replaceAll("../src/shell/","./").replaceAll("../assets/previews/","./previews/");
  mkdirSync(out,{recursive:true});
  for(const [dir,names] of Object.entries({"icons":["icon-192.png"],"fonts":["gelasio.ttf","selawk.woff2","selawksb.woff2","GELASIO-OFL.txt","SELAWIK-OFL.txt"],"previews":["wall.jpg","today.jpg","guide.jpg"]})){
    mkdirSync(join(out,dir),{recursive:true});
    for(const name of names)copyFileSync(join(root,dir==="previews"?"assets":"src/shell",dir,name),join(out,dir,name));
  }
  writeFileSync(join(out,"index.html"),html);
}

// Always describe the reviewed version, even when several previews share a branch.
export function notesFor(markdown,version){
  const sections=markdown.replaceAll("\r\n","\n").split(/^## /m).slice(1);
  const matches=sections.filter(s=>s.split(/\s/,1)[0]==="v"+version);
  if(matches.length!==1||matches[0]!==sections[0]||!matches[0].includes("\n")||
     !matches[0].slice(matches[0].indexOf("\n")).trim())
    throw Error("Start CHANGELOG.md with one entry for v"+version+".");
  return "## "+matches[0].trim();
}

export function draftArgs(work,v,platforms,commit,notes=""){
  if(!/^[0-9a-f]{40}$/.test(commit))throw Error("Expected a reviewed source commit.");
  return ["release","create",tag(v),"--repo",repo,"--draft","--verify-tag","--title","Tugboat Hub "+v,
    ...(channelOf(v)==="preview"?["--prerelease","--latest=false"]:[]),
    "--notes",(notes?notes+"\n\n":"")+"Choose the installer for your device. Read the [setup guide]("+github+"/blob/"+commit+"/docs/guide/README.md) before updating. Back up your home first.",
    ...platforms.map(p=>join(work,"packages",fileName(v,p))),join(work,"packages","SHA256SUMS.txt")];
}

async function run(){
  const [op,path,which,keys]=process.argv.slice(2);
  if(op==="expiry"&&!existsSync(live))return;
  const pinned=identity(join(folder,"identity.json")),key=pinned.publicKey;
  if(op==="expiry")return checkExpiry(live,key);
  if(op==="site"){
    const downloads=readDownloads(live,key);
    for(const entry of Object.values(downloads)){
      const bytes=await download(entry.url,entry.bytes);
      if(bytes.length!==entry.bytes||sha256(bytes)!==entry.sha256)throw Error("Public download changed.");
    }
    site(join(root,"build/github/site"),downloads);
    return;
  }
  if(!path&&op!=="notes")throw Error("Supply a release directory.");
  const work=resolve(path||".");
  const v=json(join(root,"src/version.json")).version,commit=git("rev-parse","HEAD");
  const notes=()=>notesFor(readFileSync(join(root,"CHANGELOG.md"),"utf8"),v);
  if(op==="notes")return console.log(notes());
  if(op==="prepare"){
    notes();
    return prepare(work,key,v,selected(which),commit);
  }
  const source=json(join(work,"source.json")),version=source.version;
  const platforms=selected(source.platforms.length===2?"both":source.platforms[0]);
  if(JSON.stringify(platforms)!==JSON.stringify(source.platforms)||!versionCode(version))throw Error("Unexpected release record.");
  const checksum=join(work,"packages","SHA256SUMS.txt"),index=join(work,"indexes.json");
  if(op==="sign"){
    if(source.commit!==commit||version!==v||git("status","--porcelain")||which!==(platforms.length===2?"both":platforms[0]))
      throw Error("The build source changed.");
    const signed=makeIndexes(work,key,unlock(keys,pinned),version,platforms);
    writeFileSync(checksum,sums(work,version,platforms),{flag:"wx"});
    writeJson(index,signed);
    return;
  }
  if(readFileSync(checksum,"utf8")!==sums(work,version,platforms))throw Error("Package changed after signing.");
  const indexes=json(index);
  for(const p of platforms){
    const bytes=bytesFor(work,version,p);
    for(const c of feeds(version)){
      const e=indexes[indexName(c,p)];
      const when=op==="renew"?JSON.parse(e.payload).expires-1:Date.now();
      verifyEntry(channelConfig(key,c,p),e,p,version,bytes,when);
    }
  }
  if(op==="verify")return console.log("Signed packages match "+tag(version)+" at "+source.commit);
  if(op==="renew"){
    const next=makeIndexes(work,key,unlock(which,pinned),version,platforms);
    writeJson(index+".new",next);renameSync(index+".new",index);return;
  }
  if(op==="draft"&&which==="--confirm-draft"){
    if(version!==v||source.commit!==commit||git("status","--porcelain"))throw Error("Draft from the clean tagged source.");
    const ref="refs/tags/"+tag(version);
    const rows=git("ls-remote",github+".git",ref,ref+"^{}").split("\n");
    if(rows.at(-1).split(/\s/)[0]!==source.commit)throw Error("The public tag must match the reviewed build.");
    execFileSync("gh",draftArgs(work,version,platforms,source.commit,notes()),{stdio:"inherit"});
    return;
  }
  if(op==="promote"){
    await promote(live,key,version,platforms,indexes);
    console.log("Verified the public assets. Review platforms/github/live/ locally. No push was made.");
    return;
  }
  throw Error("Expected prepare, sign, verify, draft --confirm-draft, promote, renew or site.");
}
if(import.meta.main)await run();
