// One optional, local database per saved home. Neither a history of Ask
// nor a household record. Never put a reply, raw audio, a device id, a
// request id, a model response or an action payload in this database.
import {createHash,randomUUID} from "node:crypto";
import {closeSync,lstatSync,openSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {now} from "./clock.ts";
import {getKV,setKV,tx,VERSION} from "./db.ts";
import {WALL,type Asker} from "./lock.ts";
import {Refusal} from "./refusal.ts";
import type {Wall} from "./wall.ts";

const week=7*24*60*60_000, reportWindow=10*60_000, capacity=100;
const binding="feedback.installation";
const modes=new Set(["typed","speech","conversation","follow"]);
const reasons=new Set(["clarify","declined","invalid","appointment","shopping","unknown","unavailable"]);
const kinds=new Set(["weather","rain","rainTime","temperature","time","date","timers","timer","groceries","grocery",
  "agenda","appointment","tasks","task","notes","note","widget","widgetEdit","widgetInstall","widgetDiscard",
  "help","clarify","decline","review","list","shopping","jobs","applet","widgetDraft","appletIdea","widgetPreview","command","answer","forecast","appointmentDraft","calendar","unknown"]);
type Turn={requestId?:string,text:string,mode:string,reason?:string,kind?:string};
type Entry={id:string,at:number,text:string,mode:string,reason:string,kind:string,source:"home"|"linked",reported:boolean};
type Recent={device:string,requestId?:string,entry:Entry};
type Store={file:string,epoch:object,db?:DatabaseSync,enabled:boolean,recent:Map<string,Recent>,sweep?:NodeJS.Timeout};
const homes=new WeakMap<Wall,Store>();
const unavailable=()=>new Refusal(503,"Local feedback storage is unavailable. Check free space and restart Hub.");
const denied=()=>new Refusal(403,"Manage feedback on the device that runs this home.");
const expired=()=>new Refusal(409,"That request can no longer be reported.");
const invalid=()=>new Refusal(400,"Check the feedback request.");

function open(file:string){
  const found=lstatSync(file,{throwIfNoEntry:false});
  if(!found)closeSync(openSync(file,"wx",0o600));
  else if(!found.isFile()||found.nlink!==1)throw unavailable();
  const db=new DatabaseSync(file);
  try{
    db.exec("PRAGMA busy_timeout=50; PRAGMA secure_delete=ON; PRAGMA trusted_schema=OFF;");
    // Refuse unrelated databases before any maintenance or deletion.
    if(found&&db.prepare("PRAGMA application_id").get()?.application_id!==0x48554246)throw unavailable();
    if(!found)db.exec(
      "BEGIN; PRAGMA application_id=0x48554246; CREATE TABLE consent (home TEXT PRIMARY KEY NOT NULL);"+
      "CREATE TABLE entries (id TEXT UNIQUE NOT NULL, at INTEGER NOT NULL, source TEXT NOT NULL,"+
      "mode TEXT NOT NULL, reason TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, reported INTEGER NOT NULL,"+
      "version TEXT NOT NULL, image BLOB, receipt TEXT UNIQUE); COMMIT;");
    return db;
  }catch(e){db.close();throw e;}
}
function reset(s:Store,home?:string){
  const db=s.db!;
  tx(db,()=>{
    db.exec("DELETE FROM entries; DELETE FROM consent;");
    if(home)db.prepare("INSERT INTO consent VALUES(?)").run(home);
  });
  s.epoch={};
  s.enabled=!!home;
  s.recent.clear();
}
function sweep(s:Store,t:number){
  for(const [id,{entry}] of s.recent)if(entry.at<=t-reportWindow||entry.at>t)s.recent.delete(id);
  if(!s.enabled)return;
  s.db!.prepare("DELETE FROM entries WHERE at<=? OR at>?").run(t-week,t);
  s.db!.prepare("DELETE FROM entries WHERE rowid IN (SELECT rowid FROM entries ORDER BY at DESC,rowid DESC LIMIT -1 OFFSET ?)").run(capacity);
}
function write(s:Store,e:Entry,image?:Buffer,key?:string){
  const db=s.db!;
  tx(db,()=>{
    db.prepare("INSERT INTO entries (id,at,source,mode,reason,kind,text,reported,version,image,receipt) "+
      "VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET reported=1")
      .run(e.id,e.at,e.source,e.mode,e.reason,e.kind,e.text,+e.reported,VERSION,image??null,key??null);
    sweep(s,now());
  });
}
export function closeFeedback(wall:Wall){
  const s=homes.get(wall);
  if(!s)return;
  homes.delete(wall);
  clearInterval(s.sweep);
  s.recent.clear();
  try{s.db?.close();}catch{/* Storage failure must not block shutdown. */}
}
export function offerFeedback(wall:Wall,dbFile:string){
  closeFeedback(wall);
  if(!dbFile||dbFile===":memory:"||wall.demo||wall.opts.test||wall.opts.calendarSample||wall.opts.weatherSample)return;
  const s:Store={file:dbFile+".feedback.sqlite3",epoch:{},enabled:false,recent:new Map()};
  homes.set(wall,s);
  try{
    if(lstatSync(s.file,{throwIfNoEntry:false})){
      s.db=open(s.file);
      const row=s.db.prepare("SELECT home FROM consent").get();
      s.enabled=!!row?.home&&row.home===getKV(wall.db,binding,"");
      // Never inherit the previous family's consent or reports after a restore.
      if(!s.enabled)reset(s);
      else sweep(s,now());
    }
    s.sweep=setInterval(()=>{try{sweep(s,now());}catch{closeFeedback(wall);}},60_000);
    s.sweep.unref();
  }catch{closeFeedback(wall);}
}
function device(wall:Wall,from:Asker){
  if(from===WALL)return "home";
  if(from.phone&&from.person==null&&wall.phone?.currentIds().has(from.device)&&
    wall.household.view(from,wall.settings.people).kitchen)return "linked:"+from.device;
}
export function feedbackState(wall:Wall,from:Asker){
  const s=homes.get(wall);
  if(!s||wall.demo)return;
  try{
    if(device(wall,from))return {enabled:s.enabled,manage:from===WALL};
  }catch{/* Ask and the rest of the screen remain usable. */}
}
// Compare by identity after a delayed Ask result, before observing the text.
export function feedbackEpoch(wall:Wall){
  const s=homes.get(wall);
  return s?.enabled?s.epoch:undefined;
}
export function forgetFeedbackScreen(wall:Wall,id:string){
  const s=homes.get(wall);
  if(!s)return;
  s.epoch={};
  for(const [key,item] of s.recent)if(item.device==="linked:"+id)s.recent.delete(key);
}
function receipt(entry:Entry){return {id:entry.id,reported:entry.reported};}

// Capture only server-selected fields. A successful turn can be marked
// wrong briefly by the same screen. Otherwise it is never persisted.
export function observeFeedback(wall:Wall,from:Asker,turn:Turn){
  const s=homes.get(wall);
  if(!s?.enabled||wall.demo)return;
  try{
    const owner=device(wall,from);
    if(!owner||typeof turn.text!=="string"||!turn.text.trim()||turn.text.length>500||
       /[\x00-\x1f\x7f]/.test(turn.text)||!modes.has(turn.mode))return;
    const t=now(),requestId=typeof turn.requestId==="string"&&/^[\w-]{1,128}$/.test(turn.requestId)?turn.requestId:undefined;
    if(requestId)for(const item of s.recent.values()){
      if(item.device===owner&&item.requestId===requestId&&item.entry.at>t-reportWindow){
        if(item.entry.text!==turn.text)return;
        return receipt(item.entry);
      }
    }
    const entry:Entry={id:randomUUID(),at:t,text:turn.text,mode:turn.mode,source:from===WALL?"home":"linked",
      kind:turn.kind&&kinds.has(turn.kind)?turn.kind:"",
      reason:turn.reason?(reasons.has(turn.reason)?turn.reason:"unknown"):"",reported:false};
    if(entry.reason)write(s,entry);
    if(s.recent.size>=capacity)s.recent.delete(s.recent.keys().next().value!);
    s.recent.set(entry.id,{entry,device:owner,requestId});
    return receipt(entry);
  }catch{closeFeedback(wall);}
}

const prefix="data:image/jpeg;base64,",maxImage=240*1024;
// Only accept a bounded JPEG from the explicit report form. Do not use
// external URLs, a client-provided MIME type or a filesystem path.
function screenshot(value:unknown){
  if(value===undefined)return;
  if(typeof value!=="string"||!value.startsWith(prefix)||value.length>prefix.length+maxImage*4/3)throw invalid();
  const data=value.slice(prefix.length),bytes=Buffer.from(data,"base64");
  if(bytes.length<18||bytes.length>maxImage||bytes.toString("base64")!==data||
    bytes.readUInt16BE(0)!==0xffd8||bytes.readUInt16BE(bytes.length-2)!==0xffd9)throw invalid();
  let frame=false;
  for(let i=2;i+4<bytes.length;){
    if(bytes[i]!==255)throw invalid();
    const marker=bytes[i+1],length=bytes.readUInt16BE(i+2);
    if(length<2||i+2+length>bytes.length-2)throw invalid();
    if(marker===0xc0||marker===0xc1||marker===0xc2){
      if(length<11)throw invalid();
      const pixels=bytes.readUInt16BE(i+5)*bytes.readUInt16BE(i+7);
      if(!pixels||pixels>32_000_000)throw invalid();
      frame=true;
    }else if(marker===0xda){
      if(!frame||length<8||i+2+length>=bytes.length-2)throw invalid();
      return bytes;
    }
    i+=length+2;
  }
  throw invalid();
}
function report(s:Store,owner:string,p:Record<string,unknown>){
  if(typeof p.text!=="string"||typeof p.requestId!=="string"||!/^[\w-]{12,64}$/.test(p.requestId)||
    Object.keys(p).some(k=>!["requestId","text","image"].includes(k)))throw invalid();
  const text=p.text.trim();
  if(!text||text.length>800||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))throw invalid();
  const image=screenshot(p.image);
  const at=now();
  sweep(s,at);
  // Retrying a submitted form after a lost response returns just its receipt.
  const key=createHash("sha256").update(owner+"\0"+p.requestId).digest("hex");
  const prior=s.db!.prepare("SELECT id,text,image FROM entries WHERE receipt=?").get(key);
  if(prior){
    const sameImage=image?prior.image instanceof Uint8Array&&image.equals(prior.image):prior.image===null;
    if(prior.text!==text||!sameImage)throw new Refusal(409,"This report was already saved. Start a new report.");
    return {id:prior.id as string,reported:true};
  }
  const id=randomUUID();
  write(s,{id,at,text,mode:"typed",reason:"bug",kind:"",source:owner==="home"?"home":"linked",reported:true},image,key);
  return {id,reported:true};
}

export function feedbackAction(wall:Wall,from:Asker,action:string,p:Record<string,unknown>){
  const s=homes.get(wall);
  if(!s||wall.demo)throw denied();
  if(!p||typeof p!=="object"||Array.isArray(p))throw invalid();
  if(action!=="feedbackWrong"&&action!=="feedbackReport"){
    if(from!==WALL)throw denied();
    wall.lock.need(from,wall.settings.people,now());
  }
  try{
    if(action==="feedbackReport"){
      const owner=device(wall,from);
      if(!s.enabled||!owner)throw denied();
      return report(s,owner,p);
    }
    if(action==="feedbackWrong"){
      if(!s.enabled)throw denied();
      if(typeof p.id!=="string"||Object.keys(p).length!==1)throw invalid();
      const item=s.recent.get(p.id),owner=device(wall,from);
      if(!owner)throw denied();
      if(!item||item.device!==owner||item.entry.at<=now()-reportWindow||item.entry.at>now())throw expired();
      if(!item.entry.reported){
        const entry={...item.entry,reported:true,reason:item.entry.reason||"wrong"};
        write(s,entry);
        item.entry=entry;
      }
      return receipt(item.entry);
    }
    if(action==="feedbackSet"){
      if(typeof p.enabled!=="boolean"||Object.keys(p).length!==1)throw invalid();
      if(p.enabled!==s.enabled){
        s.db??=open(s.file);
        if(p.enabled){
          // This random pairing value is the only information in the home.
          // It is not consent and cannot reconstruct any report.
          const home=randomUUID();
          setKV(wall.db,binding,home);
          reset(s,home);
        }else reset(s);
      }
    }else if(action==="feedbackClear"){
      if(Object.keys(p).length)throw invalid();
      if(s.enabled){s.db!.exec("DELETE FROM entries");s.recent.clear();s.epoch={};}
    }else if(action==="feedbackImage"||action==="feedbackDelete"){
      if(!s.enabled)throw denied();
      if(typeof p.id!=="string"||Object.keys(p).length!==1)throw invalid();
      sweep(s,now());
      if(action==="feedbackDelete"){
        const {changes}=s.db!.prepare("DELETE FROM entries WHERE id=?").run(p.id);
        s.recent.delete(p.id);
        s.epoch={};
        if(!changes)throw expired();
        return {id:p.id,deleted:true};
      }
      const row=s.db!.prepare("SELECT image FROM entries WHERE id=?").get(p.id);
      if(!(row?.image instanceof Uint8Array))throw expired();
      return {image:prefix+Buffer.from(row.image).toString("base64")};
    }else if(action==="feedbackList"){
      if(Object.keys(p).length)throw invalid();
      sweep(s,now());
      return {entries:s.enabled?s.db!.prepare("SELECT id,at,source,mode,reason,kind,text,reported,version,image IS NOT NULL AS hasImage FROM entries ORDER BY at DESC,rowid DESC")
        .all().map(row=>({...row,reported:!!row.reported,hasImage:!!row.hasImage})):[]};
    }else throw invalid();
    return {enabled:s.enabled,manage:true};
  }catch(error){
    if(error instanceof Refusal)throw error;
    closeFeedback(wall);
    throw unavailable();
  }
}
