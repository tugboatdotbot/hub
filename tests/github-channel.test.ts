import {test} from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync} from "node:crypto";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {channelConfig,versionCode,signEntry,verifyEntry,readChannel,assetURL} from "../platforms/github/channel.mjs";
import {checkRelease,stageUpdate} from "../tools/update.mjs";

const {publicKey,privateKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
const pem=publicKey.export({type:"spki",format:"pem"}).toString();
const preview="0.2.0-preview.32", stable="0.2.0", bytes=Buffer.from("inert test file");
test("the signed preview works with the installed Windows updater and a cached installer",async t=>{
  const channel=channelConfig(pem,"preview","windows");
  const e=signEntry(privateKey,"windows",preview,bytes);
  const entry=verifyEntry(channel,e,"windows",preview,bytes);
  assert.equal(entry.url,"https://github.com/tugboatdotbot/hub/releases/download/v0.2.0-preview.32/Tugboat-Hub-0.2.0-preview.32-Setup.exe");
  const dir=mkdtempSync(join(tmpdir(),"hub-channel-"));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  writeFileSync(join(dir,entry.sha256+".exe"),bytes);
  assert.equal((await stageUpdate(channel,"0.2.0-preview.31",dir,async()=>e))?.version,preview);
  assert.equal(checkRelease(channel,e,preview),undefined);
  const file=join(dir,"channel.json");
  writeFileSync(file,JSON.stringify(channel));
  assert.deepEqual(readChannel(file,"windows","preview"),channel);
  writeFileSync(file,JSON.stringify({...channel,url:"https://example.invalid"}));
  assert.throws(()=>readChannel(file,"windows","preview"));
});
test("Android codes increase from preview to stable and across releases",()=>{
  assert.deepEqual([preview,"0.2.0-preview.98",stable,"0.2.1-preview.1","0.3.0","1.0.0"].map(versionCode),[20032,20098,20099,20101,30099,10000099]);
  for(const v of ["0.2.0-preview.99","0.1000.0","0.2.100","210.0.1","1.2.3/../../","00.2.0"])assert.throws(()=>versionCode(v));
});
test("reject changed files, extra channel fields, cross-platform, wrong tag and stale or forged offers",()=>{
  for(const platform of ["windows","android"]){
    const config=channelConfig(pem,"preview",platform);
    const e=signEntry(privateKey,platform,preview,bytes);
    const entry=verifyEntry(config,e,platform,preview,bytes);
    assert.equal(entry.url,assetURL(preview,platform));
    assert.throws(()=>verifyEntry(config,e,platform,preview,Buffer.from("other")));
    assert.throws(()=>verifyEntry(config,e,platform,stable,bytes));
    assert.throws(()=>verifyEntry(config,e,platform,preview,bytes,entry.expires));
    assert.throws(()=>verifyEntry(config,e,platform,preview,bytes,entry.expires-61*86400000));
    assert.throws(()=>verifyEntry(config,{...e,payload:e.payload+" "},platform,preview,bytes));
    assert.throws(()=>verifyEntry(config,e,platform==="android"?"windows":"android",preview,bytes));
    assert.throws(()=>signEntry(privateKey,platform,preview,bytes,Date.now(),"stable"));
    const final=signEntry(privateKey,platform,stable,bytes,Date.now(),"preview");
    assert.equal(verifyEntry(config,final,platform,stable,bytes).version,stable);
  }
});
