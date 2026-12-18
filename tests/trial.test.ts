import test from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { freePort, OS } from "./harness.mjs";
import { packTrial } from "../tools/pack-trial.mjs";

test("the portable wall starts from its own files and keeps a separate household", { timeout: 45_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "meadow trial "));
  const dir = join(root, "Extracted folder");
  const data = join(root, "data");
  const port = await freePort();
  const lanPort = await freePort();
  const url = "http://127.0.0.1:" + port;
  let proc: ChildProcessWithoutNullStreams | undefined;
  let output = "";
  async function start(folder = dir, flags = ["--offline"]) {
    proc = spawn(process.execPath, ["tools/trial.mjs", ...flags], { cwd: folder,
      env: { ...process.env, ...(flags.includes("--chatgpt") ? { CODEX_HOME: join(data, "empty-codex"), PATH: "" } : {}), LOCALAPPDATA: data, XDG_DATA_HOME: data, MEADOW_TRIAL_PORT: String(port), MEADOW_TRIAL_LAN_PORT: String(lanPort), MEADOW_TRIAL_LOOPBACK: "1" } });
    proc.stdout.on("data", (v) => { output += v; });
    proc.stderr.on("data", (v) => { output += v; });
    for (let i = 0; i < 100 && proc.exitCode === null; i++) {
      const res = await fetch(url + "/api/registry").catch(() => null);
      if (res?.ok) return res.json();
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(output);
  }
  async function stop() {
    if (proc && proc.exitCode === null && !proc.signalCode) {
      const ended = once(proc, "exit");
      proc.kill();
      await ended;
    }
  }
  try {
    packTrial(dir);
    assert.throws(() => packTrial(dir), /EEXIST/);
    const names = readdirSync(dir, { recursive: true, encoding: "utf8" });
    assert.ok(!names.some((n) => /sqlite|\.env|\.git|node_modules|\.e2e|\.test\.|\.bin$/i.test(n)));
    const reg = await start();
    assert.equal(reg.photo, true);
    assert.ok(reg.applets.chores && reg.applets.lists);
    assert.equal((await fetch(url + "/scene/meadow/preview.jpg")).headers.get("content-type"), "image/jpeg");
    for (const path of ["/settings", "/shell/connection.js", "/kit/qr.js"]) assert.equal((await fetch(url + path)).status, 200);
    const page = await (await fetch(url)).text();
    const token = /window\.MEADOW_TOKEN = "([\w-]+)"/.exec(page)?.[1];
    assert.ok(token);
    async function call(caller: string, method: string, params: Record<string, unknown>) {
      const res = await fetch(url + "/api/call", { method: "POST", headers: { Origin: url, "x-meadow-token": token! },
        body: JSON.stringify({ caller, method, params }) });
      const reply = await res.json();
      assert.equal(res.status, 200, reply.error);
      return reply.result;
    }
    await call("shell", "settings.set", { quality: "lighter" });
    const note = await call("applet:note", "notes.post", { text: "Trial note", by: "Sam" });
    const timer = await call("applet:timer", "timers.start", { label: "Tea", seconds: 1, requestId: "trial-tea" });
    assert.ok(existsSync(join(data, "MeadowTrial", "meadow.sqlite3")));
    await stop();
    // Let a real timer expire while there is no server. The fresh process
    // must recover its deadline from SQLite without Wi-Fi or a test clock.
    await new Promise(resolve => setTimeout(resolve, Math.max(0, timer.dueAt - Date.now() + 50)));
    await start();
    const events = await fetch(url + "/api/events?token=" + token, { signal: AbortSignal.timeout(5000) });
    const reader = events.body!.getReader();
    let buf = "";
    try {
      while (!/data: [^\n]+\n/.test(buf)) {
        const chunk = await reader.read();
        assert.ok(!chunk.done);
        buf += Buffer.from(chunk.value!).toString();
      }
    } finally { await reader.cancel(); }
    const state = JSON.parse(/data: ([^\n]+)/.exec(buf)![1]);
    assert.equal(state.settings.quality, "lighter");
    assert.equal(state.signals["notes.latest"].data.id, note.id);
    assert.equal(state.signals["notes.latest"].data.text, "Trial note");
    assert.ok(state.alerts.some((x: { id: string, kind: string }) => x.id === timer.id && x.kind === "timer"));
    await call("applet:timer", "timers.ack", { id: timer.id });
    assert.equal(state.phone, null);
    await stop();

    // The catalog launcher uses its own household, with no pairing listener by default.
    const preview = join(root, "Catalog");
    packTrial(preview, { catalog: true });
    assert.ok(existsSync(join(preview, "Meadow with ChatGPT.cmd")));
    await start(preview, ["--catalog"]);
    assert.ok(existsSync(join(data, "MeadowCatalogPreview", "meadow.sqlite3")));
    const catalog = await (await fetch(url + "/catalog")).text();
    const auth = /window\.MEADOW_TOKEN = "([\w-]+)"/.exec(catalog)?.[1];
    assert.ok(auth && auth !== token);
    const result = await fetch(url + "/api/library", {method:"POST",
      headers:{Origin:url,"x-meadow-token":auth,"Content-Type":"application/json"},
      body:JSON.stringify({action:"garden",params:{}})});
    const offer=(await result.json()).result;
    assert.equal(offer.item.config.title,"Evening garden walk");
    assert.equal(offer.library.autoShare,false);
    assert.equal(offer.library.provider,"Offline templates");
    assert.equal(offer.library.items.filter((x:any)=>x.installed&&!x.builtin).length,0);
    for(const path of ["/catalog-preview","/shell/catalog.js","/shell/library-api.js","/shell/library-view.css"])
      assert.equal((await fetch(url + path)).status,200);
    await stop();
    await start(preview, ["--catalog","--lan","--offline","--chatgpt"]);
    const phone = "http://127.0.0.1:" + lanPort;
    const localPage = await (await fetch(url + "/catalog")).text();
    const current = /window\.MEADOW_TOKEN = "([\w-]+)"/.exec(localPage)?.[1];
    const login = await fetch(url+"/api/call",{method:"POST",
      headers:{Origin:url,"x-meadow-token":current!,"Content-Type":"application/json"},
      body:JSON.stringify({caller:"shell",method:"phone.code",params:{}})});
    const {code}=(await login.json()).result;
    const pair = await fetch(phone+"/pair",{method:"POST",headers:{Origin:phone,"Content-Type":"application/json"},body:JSON.stringify({code})});
    assert.equal(pair.status,200);
    const cookie = pair.headers.get("set-cookie")!.split(";")[0];
    const linked = await fetch(phone+"/api/library",{method:"POST",headers:{Origin:phone,Cookie:cookie,"Content-Type":"application/json"},
      body:JSON.stringify({action:"list",params:{}})});
    const shared = (await linked.json()).result;
    assert.equal(shared.items.length,offer.library.items.length);
    assert.ok(!shared.feeds.some((f:any)=>["weather","space"].includes(f.id)&&f.status==="fresh"));
    await stop();
    assert.equal(shared.provider, "Offline templates");
    // Real pairing cookie, new process, no model or account in the test environment.
    await start(preview, ["--catalog", "--lan", "--chatgpt"]);
    async function pairedRequest(action: string, params = {}) {
      const response = await fetch(phone + "/api/library", {method: "POST",
        headers: {Origin: phone, Cookie: cookie, "Content-Type": "application/json"},
        body: JSON.stringify({action, params})});
      return response.json();
    }
    const example = await pairedRequest("balcony");
    assert.equal(example.result.item.config.title, "Balcony Garden Checklist");
    assert.equal(example.result.library.provider, "Offline templates");
    assert.equal(example.result.library.chatGptSetup, undefined);
    const prompt = "Make a garden checklist";
    const blocked = await pairedRequest("draft", {prompt, via: "chatgpt", localHost: true});
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, /host PC/);
    assert.match((await pairedRequest("draft", {prompt, offline: true})).error, /template/);
    assert.match((await pairedRequest("starter", {id: "checklist"})).result.why, /Local template/);
    await stop();
    // Only the small renderer should appear even if both builds exist.
    if (existsSync(join(OS, "..", "build/meadow/tablet/meadow2.html"))) {
      const moving = join(root, "With motion");
      packTrial(moving, { motion: true });
      const built = readdirSync(join(moving, "build"), { recursive: true, encoding: "utf8" });
      assert.equal(built.filter(n => n.endsWith(".js")).length, 1);
      assert.equal(built.filter(n => n.endsWith(".bin")).length, 1);
      assert.equal(built.filter(n => n.endsWith(".jpg")).length, 12);
      const registry = await start(moving);
      assert.equal(registry.photo, false);
      assert.equal(registry.scenes.meadow.entry, "/scene/meadow/tablet/meadow2.html");
      assert.equal((await fetch(url + registry.scenes.meadow.entry)).status, 200);
      assert.equal((await fetch(url + "/scene/meadow/meadow2.html")).status, 404);
      assert.equal((await fetch(url + "/jacaranda_tree/jacaranda_tree.bin")).status, 404);
      const mesh = await fetch(url + "/scene/meadow/tablet/jacaranda_tree/jacaranda_tree.bin");
      assert.equal(mesh.status, 200);
      assert.ok((await mesh.arrayBuffer()).byteLength < 8_000_000);
    }
  } finally {
    await stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
