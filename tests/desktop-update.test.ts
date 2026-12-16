import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { checkRelease, newer, stageUpdate, validateChannel } from "../tools/update.mjs";

const {publicKey,privateKey}=generateKeyPairSync("ed25519");
const config={product:"tugboat-hub-win-x64",channel:"preview",publicKey:publicKey.export({format:"pem",type:"spki"}).toString(),url:"https://example.invalid/hub"};
const bytes=Buffer.from("inert package fixture");
const asset={product:config.product,channel:config.channel,url:"https://example.invalid/download",
  version:"0.2.0-preview.10",expires:Date.now()+60000,bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")};
const envelope=(changes={})=>{
  const payload=JSON.stringify({...asset,...changes});
  return {payload,signature:sign(null,Buffer.from(payload),privateKey).toString("base64")};
};
test("Hub update metadata is signed, channel specific, bounded and time limited",()=>{
  assert.ok(newer(asset.version,"0.2.0-preview.9"));
  assert.ok(newer("0.2.0",asset.version));
  assert.ok(!newer(asset.version,"0.2.0"));
  assert.equal(checkRelease(config,envelope(),"0.3.0"),undefined);
  assert.throws(()=>newer("1.0.1/../","0.0.1"));
  assert.throws(()=>validateChannel({...config,privateKey:"forbidden"}));
  for(const bad of [{product:"tugboat"},{channel:"stable"},{url:"http://example.invalid"},{expires:0},
    {bytes:250000001},{sha256:"no"},{version:"1.2.3-extra"}])
    assert.throws(()=>checkRelease(config,envelope(bad),"0.1.0"));
  assert.throws(()=>checkRelease(config,{...envelope(),payload:"{}"},"0.1.0"),/signature/);
  assert.throws(()=>checkRelease({...config,channel:"stable"},envelope({channel:"stable"}),"0.1.0"));
});
test("the updater accepts a verified cached installer and never launches anything",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"signed trial "));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const installer=join(dir,asset.sha256+".exe");
  writeFileSync(installer,bytes);
  const staged=await stageUpdate(config,"0.1.0",dir,async()=>envelope());
  assert.equal(staged?.file,installer);
  assert.equal(staged?.expires,asset.expires);
  assert.deepEqual(readFileSync(installer),bytes);
  assert.throws(()=>checkRelease(config,envelope(), "0.1.0",staged!.expires),/expired/);
  assert.equal(await stageUpdate(config,asset.version,dir,async()=>envelope()),undefined);
  await assert.rejects(stageUpdate(config,"0.1.0",dir,async()=>envelope({expires:0})));
});

test("the offline release tool writes only verified metadata and refuses to replace an existing feed", t=>{
  const dir=mkdtempSync(join(tmpdir(),"hub-release-metadata-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const root=join(import.meta.dirname,"..");
  const {version}=JSON.parse(readFileSync(join(root,"src/version.json"),"utf8"));
  const key=join(dir,"fixture.key"),channel=join(dir,"channel.json"),file=join(dir,"release.json");
  const setup=join(dir,"Tugboat-Hub-"+version+"-Setup.exe");
  writeFileSync(key,privateKey.export({type:"pkcs8",format:"pem"}),{mode:0o600});
  writeFileSync(channel,JSON.stringify(config));
  writeFileSync(setup,bytes);
  const run=(address:string)=>spawnSync(process.execPath,[join(root,"platforms/windows/release.mjs"),channel,setup,address,file],
    {env:{...process.env,HUB_RELEASE_KEY_FILE:key},encoding:"utf8"});
  assert.notEqual(run("http://example.invalid/setup").status,0);
  const generated=run(asset.url);
  assert.equal(generated.status,0,generated.stderr);
  const json=readFileSync(file,"utf8");
  const release=checkRelease(config,JSON.parse(json),"0.0.0");
  assert.equal(release.version,version);
  assert.equal(release.sha256,asset.sha256);
  assert.equal(release.bytes,bytes.length);
  assert(!json.includes("PRIVATE KEY"));
  assert.notEqual(run(asset.url).status,0);
  assert.equal(readFileSync(file,"utf8"),json);
});
