import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { checkEngine, executable, target, voiceFiles } from "../src/core/voice-files.ts";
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
