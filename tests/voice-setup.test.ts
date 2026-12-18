import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { baseEnglish, modelChoice, checkEngine, executable, target, voiceFiles, voiceSelection } from "../src/core/voice-files.ts";
import { localRecognition } from "../src/core/speech.ts";
import { setupVoice } from "../tools/voice.mjs";
import { DOWNLOADS } from "../src/core/vendor/tugboat-shared/speech.ts";

test("the managed engine detects modified or unexpected files without executing them", {skip:!DOWNLOADS.program[target]},t=>{
  const dir=mkdtempSync(join(tmpdir(),"voice fixture "));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cli=join(dir,executable);
  const contents=Buffer.from("test executable placeholder");
  writeFileSync(cli,contents);
  const info={bytes:contents.length,sha256:createHash("sha256").update(contents).digest("hex")};
  writeFileSync(join(dir,"files.json"),JSON.stringify({archive:DOWNLOADS.program[target].sha256,files:{[executable]:info}}));
  assert.equal(checkEngine(dir),cli);
  writeFileSync(cli,Buffer.alloc(contents.length));
  assert.equal(checkEngine(dir),undefined);
  writeFileSync(cli,contents);
  writeFileSync(join(dir,"other.dll"),contents);
  assert.equal(checkEngine(dir),undefined);
});

test("voice setup is explicit, offline recovery preserves existing files and the home stays untouched",t=>{
  const dir=mkdtempSync(join(tmpdir(),"hub setup "));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const env={...process.env,CREW_TOOLS_DIR:dir,LOCALAPPDATA:dir,XDG_DATA_HOME:dir,TUGBOAT_MODEL_DIR:dir,
    HUB_WHISPER_BIN:process.execPath,HUB_WHISPER_MODEL:""};
  const file=join(dir,DOWNLOADS.model.sha256+".bin");
  writeFileSync(file,"old");
  assert.equal(voiceFiles(env),undefined);
  const run=spawnSync(process.execPath,["tools/voice.mjs","install","--offline"],{env,encoding:"utf8",windowsHide:true});
  assert.equal(run.status,1);
  assert.match(run.stderr,/Offline/);
  assert.equal(readFileSync(file,"utf8"),"old");
  assert.ok(!existsSync(join(dir,"Tugboat Hub","Home")));
  assert.equal(voiceFiles({...env,HUB_WHISPER_MODEL:file})?.model,file);
});

test("Hub remembers its own model without changing the shared Small path or allowing an unchecked switch",t=>{
  const dir=mkdtempSync(join(tmpdir(),"hub models "));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const env={...process.env,HOME:dir,LOCALAPPDATA:dir,XDG_DATA_HOME:dir,TUGBOAT_MODEL_DIR:dir,
    HUB_WHISPER_BIN:process.execPath,HUB_WHISPER_MODEL:""};
  const standard=modelChoice(env);
  const fast=modelChoice(env,"base.en");
  assert.equal(standard.name,"small");
  assert.equal(standard.shared,join(dir,DOWNLOADS.model.sha256+".bin"));
  assert.equal(fast.shared,join(dir,baseEnglish.sha256+".bin"));
  assert.notEqual(fast.shared,standard.shared);
  assert.equal(fast.legacy,undefined);
  assert.equal(fast.asset.bytes,147964211);
  assert.match(fast.asset.url,/\/resolve\/[a-f0-9]{40}\/ggml-base\.en\.bin$/);
  mkdirSync(dirname(fast.preference),{recursive:true});
  writeFileSync(fast.preference,"base.en\n");
  assert.equal(modelChoice(env).name,"base.en");
  assert.equal(modelChoice(env,"small").name,"small");
  const bad=join(dir,"wrong.bin");
  writeFileSync(bad,"invalid");
  for(const args of [["--model","small","--model-file",bad],["--model","small","--model","base.en"],
    ["--model"],["--model","../../outside"],["--model","small"]]){
    const result=spawnSync(process.execPath,["tools/voice.mjs","install","--offline",...args],{env,encoding:"utf8",windowsHide:true});
    assert.equal(result.status,1);
    assert.equal(modelChoice(env).name,"base.en");
  }
  writeFileSync(fast.preference,"corrupt");
  assert.equal(voiceFiles(env),undefined);
  assert.equal(voiceFiles({...env,HUB_WHISPER_MODEL:bad})?.name,"custom");
  assert.equal(modelChoice(env,"small").name,"small");
});

test("Automatic verifies both packs offline, preserves pins and reports the running decoder separately",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"hub auto "));
  const original=process.env;
  const env=process.env={...original,LOCALAPPDATA:dir,XDG_DATA_HOME:dir,TUGBOAT_MODEL_DIR:dir,
    CREW_TOOLS_DIR:dir,HUB_WHISPER_BIN:process.execPath,HUB_WHISPER_MODEL:"",HUB_VOICE:"local"};
  t.after(()=>{process.env=original;rmSync(dir,{recursive:true,force:true});});
  // Tiny pinned test packs, with the real shared file verifier and installer.
  for(const [pin,bytes] of [[baseEnglish,"base"],[DOWNLOADS.model,"slow"]] as const){
    const before={...pin};
    t.after(()=>{Object.assign(pin,before);});
    Object.assign(pin,{bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")});
  }
  t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected transfer"));
  const standard=modelChoice(env);
  const fast=modelChoice(env,"base.en");
  const install=(...args:string[])=>setupVoice(["install","--offline",...args]);
  const pick=(mode:string,...args:string[])=>install("--model",mode,...args);
  const saved=()=>readFileSync(fast.preference,"utf8").trim();
  await assert.rejects(pick("auto"),/Offline/);
  assert.equal(existsSync(fast.preference),false);
  const seed=join(dir,"test.bin");
  writeFileSync(seed,"slow");
  await pick("auto","--model-file",seed);
  assert.equal(saved(),"auto");
  assert.equal(voiceFiles(env)?.model,standard.shared);
  assert.match(voiceSelection(env).status.reason,/Standard.*Fast English.*installed/);
  writeFileSync(fast.shared,"fake");
  assert.match(voiceSelection(env).status.reason,/Standard.*verification/);
  const beforeRepair=localRecognition(env);
  await assert.rejects(pick("base.en"),/Offline/);
  assert.equal(saved(),"auto");
  writeFileSync(fast.shared,"base");
  assert.equal(beforeRepair.recognition().active,"Standard");
  assert.match(beforeRepair.recognition().pending!,/Restart.*Automatic.*Fast English/);
  await install();
  assert.equal(saved(),"auto");
  assert.equal(voiceFiles(env)?.model,fast.shared);
  const running=localRecognition(env);
  assert.equal(running.recognition().choice,"Automatic");
  assert.equal(running.recognition().active,"Fast English");
  await pick("small");
  assert.equal(saved(),"small");
  assert.equal(running.recognition().active,"Fast English");
  assert.match(running.recognition().pending!,/Restart.*Standard/);
  assert.equal(localRecognition(env).recognition().active,"Standard");
  writeFileSync(standard.shared,"oops");
  assert.equal(voiceFiles(env),undefined);
  assert.match(voiceSelection(env).status.reason,/Standard failed/);
  await pick("base.en");
  await install();
  assert.equal(saved(),"base.en");
  writeFileSync(standard.shared,"slow");
  rmSync(fast.shared);
  assert.equal(voiceFiles(env),undefined);
  assert.match(voiceSelection(env).status.reason,/Fast English.*installed/);
  assert.equal(running.recognition().active,undefined);
  await assert.rejects(running.listen!(Buffer.alloc(6400),new AbortController().signal),/voice setup/);
  assert.equal(saved(),"base.en");
  const missing=localRecognition(env);
  await pick("auto");
  assert.equal(missing.recognition().active,undefined);
  assert.match(missing.recognition().reason,/when Hub started/);
  assert.match(missing.recognition().pending!,/Restart.*Automatic.*Standard/);
  assert.equal(localRecognition(env).recognition().active,"Standard");
  assert.equal(localRecognition({...env,HUB_VOICE:"off"}).listen,undefined);
  assert.equal(voiceSelection({...env,HUB_WHISPER_MODEL:seed}).status.active,"Custom");
  assert.equal(voiceSelection({...env,HUB_WHISPER_MODEL:dir}).files,undefined);
  assert.equal(voiceSelection({...env,HUB_WHISPER_BIN:""}).files,undefined);
  assert.doesNotMatch(JSON.stringify(running.recognition()),/hub auto|\.bin|whisper-cli|\.exe/);
});
