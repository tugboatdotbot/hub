// Personal PC requests only. The signed-in CLI owns authentication throughout.
// Never send a command, a model name, env vars or a filename from a browser.
import { execFile } from "node:child_process";
import { mkdtemp, writeFile, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { existsSync } from "node:fs";
import { join, win32 } from "node:path";
import { ensure } from "./blueprint.ts";

const signIn = "Sign in to Codex with ChatGPT on this PC first.";
const unavailable = "ChatGPT couldn’t answer. Check the Codex sign-in, connection and usage limits.";

export function authoringEnvironment(env: NodeJS.ProcessEnv) {
  const allowed =
    /^(?:PATH|PATHEXT|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|LOCALAPPDATA|APPDATA|PROGRAMDATA|PROGRAMFILES|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|USERNAME|USERDOMAIN|LANG|LC_ALL|CODEX_HOME)$/i;
  return Object.fromEntries(Object.entries(env).filter(([key]) => allowed.test(key)));
}

const disabled = [
  "shell_tool",
  "unified_exec",
  "apps",
  "plugins",
  "hooks",
  "memories",
  "multi_agent",
  "multi_agent_v2",
  "computer_use",
  "view_image",
  "image_generation",
  "code_mode",
];

export const optionsForDraft = [
  "exec",
  "--json",
  "--ignore-user-config",
  "--ephemeral",
  "--skip-git-repo-check",
  "--sandbox",
  "read-only",
  ...disabled.flatMap((feature) => ["--disable", feature]),
  "-c",
  'web_search="disabled"',
  "-c",
  'forced_login_method="chatgpt"',
  "-c",
  "project_doc_max_bytes=0",
  "-c",
  'model_reasoning_effort="low"',
  "--output-schema",
  "recipe.schema.json",
  "--color",
  "never",
  "-",
];

// Windows Explorer may only have the npm launcher on PATH. Resolve the
// executable or its JS entry directly, without executing a command string.
export function windowsCodex(path: string, exists = existsSync) {
  const dirs = path.split(";").map((s) => s.replace(/^"|"$/g, "")).filter((s) => win32.isAbsolute(s));
  for (const dir of dirs) {
    const exe = win32.join(dir, "codex.exe");
    if (exists(exe)) return { file: exe, prefix: [] };
  }
  for (const dir of dirs) {
    const js = win32.join(dir, "node_modules", "@openai", "codex", "bin", "codex.js");
    if (exists(win32.join(dir, "codex.cmd")) && exists(js)) return { file: process.execPath, prefix: [js] };
  }
  throw Object.assign(Error(signIn), { code: "ENOENT" });
}

type Run = (args: string[], dir: string, input?: string, signal?: AbortSignal,
  onClose?: (done: Promise<void>) => void) => Promise<string>;
export type ChatGptStatus = "ready" | "missing" | "signed-out" | "api-key" | "unavailable";

// Never return CLI output to a browser. Even a status check can print part of
// an API key. Fail closed on conflicting messages or an unfamiliar login type.
function loginMethod(report: string): ChatGptStatus {
  if (/\bAPI[ -]key\b/i.test(report)) return "api-key";
  if (/^Not logged in\s*$/im.test(report)) return "signed-out";
  return /^Logged in using ChatGPT\s*$/im.test(report) ? "ready" : "unavailable";
}

// The CLI spends time shutting down after the documented turn.completed
// event. Accept exactly one finished message from one successful turn.
// A complete-looking item alone is never enough to release a proposal.
export function readProposal(accept: (text: string) => void) {
  let pending = "", bytes = 0, started = false, closed = false;
  let message: string | undefined;
  return (chunk: string) => {
    if (closed) return;
    bytes += Buffer.byteLength(chunk);
    if (bytes > 256 * 1024) { closed = true; return; }
    const lines = (pending + chunk).split("\n");
    pending = lines.pop()!;
    for (const line of lines) {
      if (!line.trim()) continue;
      let event;
      try { event = JSON.parse(line); } catch { closed = true; return; }
      if (event?.type === "thread.started" && !started) continue;
      if (event?.type === "turn.started" && !started) { started = true; continue; }
      if (!started) { closed = true; return; }
      if (event?.type === "item.started" || event?.type === "item.completed") {
        const item = event.item;
        if (item?.type === "reasoning") continue;
        if (item?.type !== "agent_message") { closed = true; return; }
        if (event.type === "item.started") continue;
        if (message !== undefined || typeof item.text !== "string") { closed = true; return; }
        message = item.text;
        continue;
      }
      closed = true;
      if (event?.type === "turn.completed" && message !== undefined) accept(message);
      return;
    }
  };
}

const run: Run = (args, dir, input, signal, onClose) =>
  new Promise((resolve, reject) => {
    const fail = () => reject(new Error(input === undefined ? signIn : unavailable));
    const command = process.platform === "win32" ? windowsCodex(process.env.PATH || "") : { file: "codex", prefix: [] };
    const read = input === undefined ? undefined : readProposal(text => {
      if (!signal?.aborted) resolve(text);
      else fail();
    });
    const child = execFile(
      command.file,
      [...command.prefix, ...args],
      {
        cwd: dir,
        env: authoringEnvironment(process.env),
        shell: false,
        windowsHide: true,
        signal,
        timeout: input === undefined ? 9000 : 75000,
        maxBuffer: 256 * 1024,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        if (error && input === undefined) {
          // A signed-out CLI returns a nonzero exit status. A failed
          // command must never enable access, even if it printed "ready".
          if (error.code === "ENOENT") return reject(error);
          if (loginMethod(stdout + "\n" + stderr) === "signed-out") return resolve("Not logged in");
        }
        if (error) return fail();
        if (!read) return resolve(stdout + "\n" + stderr);
        read("\n"); // A final line without a newline is complete only after a clean exit.
        fail(); // No effect after a completed turn, reject truncated streams.
      }
    );
    if (read) {
      onClose?.(new Promise<void>(done => child.once("close", () => done())));
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", read);
    }
    child.stdin?.on("error", fail);
    child.stdin?.end(input);
  });

async function checkLogin(execute: Run, dir: string): Promise<ChatGptStatus> {
  try {
    return loginMethod(await execute(["login", "status"], dir));
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === "ENOENT" ? "missing" : "unavailable";
  }
}

// User-initiated local check only. No prompts, sign-in attempts or cached
// authorization. Each actual request checks again in its own directory.
export async function chatGptStatus(execute: Run = run): Promise<ChatGptStatus> {
  let dir: string | undefined;
  try {
    dir = await mkdtemp(join(tmpdir(), "meadow-signin-"));
    return await checkLogin(execute, dir);
  } catch {
    return "unavailable";
  } finally {
    if (dir) await rmdir(dir).catch(() => {});
  }
}

// The caller owns opt-in and local validation. Neither the connection nor the
// prompt includes any history from another feature, user or request.
export async function chatGptStructured(
  instructions: string, schema: object, text: string, task: "applet" | "intent", execute: Run = run, signal?: AbortSignal,
  onLogin?: (status: ChatGptStatus) => void
): Promise<unknown> {
  const dir = await mkdtemp(join(tmpdir(), "meadow-request-"));
  const file = join(dir, "recipe.schema.json");
  let closed: Promise<void> | undefined;
  try {
    signal?.throwIfAborted();
    // A linked screen can share this request's check, never a previous
    // request's result. Its grant must still be valid before sending text.
    const status = await checkLogin(execute, dir);
    signal?.throwIfAborted();
    onLogin?.(status);
    ensure(status === "ready", signIn);
    signal?.throwIfAborted();
    await writeFile(file, JSON.stringify(schema), { flag: "wx", mode: 0o600 });
    const prompt =
      instructions +
      "\nUse only the supplied request. Do not use tools or inspect files. " +
      (task === "intent" ? "Return one JSON proposal. Never perform an action." : "Return one Meadow JSON draft.") +
      "\nRequest: " +
      JSON.stringify(text);
    signal?.throwIfAborted();
    const raw = await execute([...optionsForDraft], dir, prompt, signal, done => { closed = done; });
    signal?.throwIfAborted();
    ensure(Buffer.byteLength(raw) < 32 * 1024, "The reply is too large. Try a shorter request.");
    try {
      return JSON.parse(raw);
    } catch {
      throw Error(unavailable);
    }
  } finally {
    // The Windows CLI may still hold this directory after reporting a
    // completed turn. Leave it intact until the process and pipes close.
    const release = async () => {
      await unlink(file).catch(() => {});
      await rmdir(dir).catch(() => {});
    };
    if (closed) void closed.then(release);
    else await release();
  }
}

export function chatGptRecipe(instructions: string, schema: object, text: string, execute: Run = run) {
  return chatGptStructured(instructions, schema, text, "applet", execute);
}
