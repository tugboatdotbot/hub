// No signed-in account is used by the automated tests.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { readProposal, authoringEnvironment, chatGptRecipe, chatGptStatus, chatGptStructured, windowsCodex } from "../src/core/codex-draft.ts";
import { modelEntry } from "../src/core/studio.ts";
import { Library } from "../src/core/library.ts";
import { openDatabase } from "../src/core/db.ts";
import { loadRegistry } from "../src/core/registry.ts";
import sample from "../src/core/balcony.json" with { type: "json" };

test("a Windows restart can use the npm CLI without running a command shell", () => {
  const path = '.;relative;"C:\\My Tools";C:\\Desktop';
  const bin = "C:\\Desktop\\codex.exe";
  const entry = "C:\\My Tools\\node_modules\\@openai\\codex\\bin\\codex.js";
  const files = new Set(["codex.exe", "relative\\codex.exe", "C:\\My Tools\\codex.cmd"]);
  const exists = (file: any) => files.has(file);
  assert.throws(() => windowsCodex(path, exists), /Sign in/);
  files.add(entry);
  assert.deepEqual(windowsCodex(path, exists), { file: process.execPath, prefix: [entry] });
  files.add(bin);
  assert.deepEqual(windowsCodex(path, exists), { file: bin, prefix: [] });
});
test("personal authoring never inherits provider keys, service addresses or home tokens", () => {
  const environment = authoringEnvironment({
    Path: "local",
    USERPROFILE: "home",
    TEMP: "temporary",
    MEADOW_FEEDS_HA_TOKEN: "private",
    MEADOW_AI_KEY: "private",
    CODEX_API_KEY: "private",
    OPENAI_API_KEY: "private",
    OPENAI_BASE_URL: "remote",
    CODEX_AUTH_JSON: "private",
    NODE_OPTIONS: "private",
    MEADOW_SUBMISSION_KEY: "private",
  });
  assert.deepEqual(environment, { Path: "local", USERPROFILE: "home", TEMP: "temporary" });
});
test("setup checks the CLI locally and returns only the sign-in method", async () => {
  for (const [report, expected] of [
    ["Logged in using ChatGPT\r\n", "ready"],
    ["Notice\nLogged in using ChatGPT\n", "ready"],
    ["Not logged in", "signed-out"],
    ["Logged in using an API key - demo…abcd", "api-key"],
    ["Logged in using ChatGPT\nLogged in using an API key", "api-key"],
    ["Logged in using ChatGPT\nNot logged in", "signed-out"],
    ["Logged in using unknown credentials", "unavailable"],
    ["", "unavailable"],
  ]) {
    let folder = "";
    let calls = 0;
    const status = await chatGptStatus(async (args, dir, text) => {
      calls++;
      assert.deepEqual(args, ["login", "status"]);
      assert.equal(text, undefined);
      assert.ok(existsSync(dir));
      folder = dir;
      return report;
    });
    assert.equal(status, expected);
    assert.equal(calls, 1);
    assert.ok(folder && !existsSync(folder));
  }
  for (const code of ["ENOENT", "EACCES", "ETIMEDOUT"]) {
    const status = await chatGptStatus(async () => { throw Object.assign(Error("private details"), { code }); });
    assert.equal(status, code === "ENOENT" ? "missing" : "unavailable");
  }
});

test("successful setup does not authorize later requests after a sign-in change", async () => {
  let checks = 0;
  const cli = async (args: string[]) => {
    assert.deepEqual(args, ["login", "status"]);
    return ++checks === 1 ? "Logged in using ChatGPT" : "Logged in using an API key";
  };
  assert.equal(await chatGptStatus(cli), "ready");
  await assert.rejects(chatGptRecipe("draft", {}, "private", cli), /Sign in/);
  assert.equal(checks, 2);
});

test("refuse an API-key or signed-out CLI before sending any user text", async () => {
  for (const status of ["Not logged in", "Logged in using an API key"]) {
    let calls = 0;
    await assert.rejects(
      chatGptRecipe("instructions", {}, "private", async (args, dir, input) => {
        calls++;
        assert.deepEqual(args, ["login", "status"]);
        assert.equal(input, undefined);
        return status;
      }),
      /Sign in/
    );
    assert.equal(calls, 1);
  }
});
test("one typed idea travels on stdin in an ephemeral, read-only session and returns data", async () => {
  let directory = "";
  const idea = "A garden checklist – keep the basil happy";
  const draft = await chatGptRecipe("format", { type: "object" }, idea, async (args, dir, input) => {
    if (args[0] === "login") return "Logged in using ChatGPT\n";
    assert.equal(args[0], "exec");
    for (const option of [
      "--json",
      "--ephemeral",
      "read-only",
      "--ignore-user-config",
      "--output-schema",
      "shell_tool",
      "plugins",
      "apps",
      "multi_agent",
    ])
      assert.ok(args.includes(option));
    assert.equal(args.at(-1), "-");
    assert.ok(!args.join(" ").includes(idea));
    assert.ok(input?.includes(idea));
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "recipe.schema.json"), "utf8")), { type: "object" });
    directory = dir;
    return JSON.stringify(sample);
  });
  assert.ok(directory && !existsSync(directory));
  assert.deepEqual(modelEntry(draft).config.days, [1, 5]);
  assert.throws(() => modelEntry({ ...draft, executable: "no" }), /Unexpected/);
  await assert.rejects(
    chatGptRecipe("format", {}, idea, async (args) => (args[0] === "login" ? "Logged in using ChatGPT" : "bad response")),
    /couldn’t/
  );
});
test("an intent uses the same isolated CLI with its own contract and no earlier draft", async () => {
  const spoken = "Let me know when the tea is ready in five minutes";
  const schema = { type: "object", properties: { kind: { type: "string" } } };
  const dirs = new Set<string>();
  const plan = await chatGptStructured("Classify this request.", schema, spoken, "intent", async (args, dir, input) => {
    dirs.add(dir);
    if (!input) return "Logged in using ChatGPT";
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "recipe.schema.json"), "utf8")), schema);
    assert.match(input, /proposal\. Never perform an action/);
    assert.ok(input.endsWith(JSON.stringify(spoken)));
    assert.doesNotMatch(input, /Meadow JSON draft/);
    assert.ok(args.includes("read-only") && args.includes("--ephemeral") && !args.join(" ").includes(spoken));
    return '{"kind":"timer"}';
  });
  assert.deepEqual(plan, { kind: "timer" });
  assert.equal(dirs.size, 1);
  for (const dir of dirs) assert.ok(!existsSync(dir));
  await assert.rejects(chatGptStructured("", {}, "private", "intent", async () => "Not logged in"), /Sign in/);
});
test("a linked device and a stale offline form cannot spend the owner's allowance", async (t) => {
  const db = openDatabase(":memory:");
  const reg = loadRegistry(fileURLToPath(new URL("../src/extensions", import.meta.url)));
  const c = new Library(db, reg, () => {}, { model: { chatgpt: true } });
  t.after(() => {
    c.stop();
    db.close();
  });
  const prompt = "Make a garden checklist";
  await assert.rejects(c.request("draft", { prompt, via: "chatgpt", localHost: true }, false), /host PC/);
  await assert.rejects(c.request("draft", { prompt }, true), /host PC/);
  await assert.rejects(c.request("draft", { prompt, offline: true }, false), /template/);
  assert.match((await c.request("starter", { id: "checklist" }, false)).why, /Local template/);
  assert.equal((await c.request("balcony")).item.config.title, "Balcony Garden Checklist");
  assert.equal(c.live(Date.now()).cards.length, 0);
});

test("proposal waits for one successful terminal event across arbitrary chunks", () => {
  const message = JSON.stringify({ title: "Café du matin" });
  const item = JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: message } });
  const start = '{"type":"thread.started"}\r\n{"type":"turn.started"}\n';
  const end = '{"type":"turn.completed"}\n';
  const seen: string[] = [];
  const read = readProposal(text => seen.push(text));
  for (const ch of start + '{"type":"item.completed","item":{"type":"reasoning"}}\n' + item + "\r\n" + end.trim()) read(ch);
  assert.deepEqual(seen, []);
  read("\n");
  read(end + item + "\n" + end);
  assert.deepEqual(seen, [message]);
  for (const invalid of [
    item + "\n" + end, start + end, start + item, start + item + "\n",
    ...[item, "bad", "null", '{"type":"turn.failed"}', '{"type":"error"}',
      '{"type":"item.started","item":{"type":"command_execution"}}', '{"type":"turn.started"}',
      " ".repeat(256 * 1024)].map(line => start + item + "\n" + line + "\n" + end)
  ]) {
    const got: string[] = [];
    readProposal(text => got.push(text))(invalid);
    assert.deepEqual(got, []);
  }
});

test("response can finish before process cleanup and cancellation wins over a late result", async () => {
  const done = Promise.withResolvers<void>();
  let directory = "";
  const result = await chatGptStructured("Rules", {}, "example", "intent", async (_args, dir, input, _signal, close) => {
    if (!input) return "Logged in using ChatGPT";
    directory = dir;
    close!(done.promise);
    return '{"kind":"date"}';
  });
  assert.deepEqual(result, { kind: "date" });
  assert.ok(existsSync(join(directory, "recipe.schema.json")));
  done.resolve();
  for (let i = 0; i < 100 && existsSync(directory); i++) await new Promise(r => setTimeout(r, 10));
  assert.ok(!existsSync(directory));
  const cancel = new AbortController();
  await assert.rejects(chatGptStructured("Rules", {}, "example", "intent", async (_a, _d, input) => {
    if (!input) return "Logged in using ChatGPT";
    cancel.abort();
    return '{"kind":"timer"}';
  }, cancel.signal), { name: "AbortError" });
});
