import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { baseEnglish, modelChoice, checkEngine, executable, target, voiceFiles } from "../src/core/voice-files.ts";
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
