// Meadow's local web server. It listens only on this PC. It serves the screen, the extensions and
// the meadow scene, takes requests from the screen, and streams changes back (server-sent events).
// The same routes also serve a screen paired over the home Wi-Fi, through the phone server (phone-server.ts).

import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { Refusal, type Asker, type Wall } from "./wall.ts";
import { getKV, setKV, VERSION, type DB } from "./db.ts";
import { searchPlaces } from "./places.ts";
import { MAX_AUDIO, validateAudio, type Transcriber } from "./speech.ts";
import type { RecognitionStatus } from "./voice-files.ts";
import { prepareReply, replyEnabled, replyInstalled, needsReplyUpgrade, speakReply } from "./replies.ts";
import { paintingFiles } from "./hub-art.ts";
import { hubRequest } from "./hub.ts";
import { feedbackAction, feedbackEpoch, feedbackState, forgetFeedbackScreen } from "./feedback.ts";
import { turnFeedback } from "./turn-feedback.ts";
import { askAction, askState, updateScreens } from "./ask.ts";
import { WALL } from "./lock.ts";
import { now } from "./clock.ts";
import { DesktopDemos } from "./pc-demo.ts";

/** `shared` and `kit`: src/shared and src/kit; left out, they are found beside `shell`. */
export type Paths = {
  desktopDemo?: boolean;
  listen?: Transcriber;
  recognition?: () => RecognitionStatus;
  photo?: boolean; shell: string; extensions: string; sceneBuild: string; art: string; shared?: string; kit?: string;
  /**
   * The household's colors and type as a stylesheet (src/shared/theme.js): the saved theme with no argument, served as
   * /kit/theme.css; or any theme given, served as /kit/theme-<the theme as JSON, base64url>.css, for a screen showing
   * one that someone is still choosing ("Colors and type" on the wall or a phone). Throws on a theme that isn't one.
   */
  theme?: (theme?: unknown) => string;
};

export const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".gltf": "model/gltf+json", ".bin": "application/octet-stream",
  ".woff2": "font/woff2", ".ttf": "font/ttf", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

// Applets run sealed off: they may load their own files, but may not fetch anything, anywhere.
// They talk to Meadow only by messages to the screen, which checks each request.
const APPLET_POLICY = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; frame-ancestors 'self'";

/**
 * A secret only Meadow's own pages carry. Kept across restarts so open screens reconnect by themselves. Made anew
 * when another version of Meadow starts (an update): a wall page from the old version is then refused, and loads
 * again by itself with the new version's files. Pages since v0.0 do that when refused (shell.js, connect), so this
 * reaches a wall that was opened before the update too. See ARCHITECTURE.md, "Updating".
 */
export function screenToken(db: DB): string {
  let token = getKV<string>(db, "server.token", "");
  if (!token || getKV<string>(db, "server.token.version", "") !== VERSION) {
    token = randomBytes(18).toString("base64url");
    setKV(db, "server.token", token);
    setKV(db, "server.token.version", VERSION);
  }
  return token;
}

export function startServer(wall: Wall, paths: Paths, port: number, token: string): Promise<Server> {
  // A tab can carry unsent text across a local update. This key has no
  // authority to sign in, and never goes to linked screens or an assistant.
  let draftKey=getKV<string>(wall.db,"server.drafts","");
  if(!/^[A-Za-z0-9+/]{43}=$/.test(draftKey)){
    draftKey=randomBytes(32).toString("base64");
    setKV(wall.db,"server.drafts",draftKey);
  }
  const handle = wallRoutes(wall, paths, token,draftKey);
  const demos=paths.desktopDemo&&!wall.demo?new DesktopDemos():undefined;
  const server = createServer((req, res) => {
    try {
      const host = req.headers.host ?? "";
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(res, 403, { error: "Open Meadow on this device." });
      // Local listener only. Neither the LAN listener nor the assistant API
      // can start a demo. An expired demo can never fall through to the home.
      if(demos&&req.url?.startsWith("/demo/")){
        void desktopDemo(req,res,demos,paths,port,host).catch(()=>{
          if(!res.headersSent)send(res,500,{error:"Could not start the demo."});
        });
        return;
      }
      if(demos&&req.method==="GET"&&req.url?.split("?")[0]==="/hub")
        return catalogPage(res,paths,false,token,true,{mode:"home"});
      if(req.method==="POST" && req.url==="/api/household/v1") {
        const auth=req.headers.authorization?.match(/^Bearer (hub1_[\w-]{43})$/);
        if(!auth || req.headers.origin!==undefined || req.headers["sec-fetch-site"]!==undefined)
          return send(res,401,{error:"A local assistant connection is required."});
        void hubCall(req,res,wall,()=>WALL,auth[1]);
        return;
      }
      handle(req, res);
    } catch (e) {
      send(res, 500, { error: (e as Error).message });
    }
  });

  return new Promise((ok, fail) => {
    if(demos)server.once("close",()=>demos.close());
    server.once("error", fail);
    server.listen(port, "127.0.0.1", () => ok(server));
  });
}

type DemoPage={mode:"home"|"phone"|"demo";phonePath?:string};
async function desktopDemo(req:IncomingMessage,res:ServerResponse,demos:DesktopDemos,paths:Paths,port:number,host:string){
  const url=req.url!;
  if(req.method==="GET"){
    if(url==="/demo/ended"){
      res.writeHead(200,{"Content-Type":MIME[".html"],"Cache-Control":"no-store","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"});
      return res.end('<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Demo ended · Tugboat Hub</title><body style="background:#faf7ef;color:#204535;font:1.15rem system-ui;text-align:center;padding:14vh 1em"><h1>This demo has ended</h1><p>The sample was cleared. You can close this tab.</p><a href="/demo/hub">Start a fresh demo</a></body></html>');
    }
    if(["cross-site","same-site"].includes(String(req.headers["sec-fetch-site"]))||
       (req.headers["sec-fetch-dest"]&&req.headers["sec-fetch-dest"]!=="document"))
      return send(res,403,{error:"Open the demo from More on this PC."});
    if(url==="/demo/hub"){
      const session=await demos.enter(paths.extensions,port);
      if(!session)return send(res,429,{error:"Close an unused demo and try again."});
      if(res.destroyed){demos.end(session);return;}
      return catalogPage(res,paths,false,session.hostToken,true,{mode:"demo",phonePath:"/demo/phone/"+session.invite});
    }
    const match=url.match(/^\/demo\/phone\/([a-f0-9]{40})$/);
    const session=match&&demos.guest(match[1]);
    if(!session){
      res.writeHead(410,{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store"});
      return res.end("This demo has ended. Close this tab.");
    }
    return catalogPage(res,paths,false,session.phoneToken,true,{mode:"phone"});
  }
  if(req.method!=="POST"||req.headers.origin!=="http://"+host)return send(res,403,{error:"Open the demo on this PC."});
  const current=demos.resolve(String(req.headers["x-meadow-token"]??""));
  if(!current)return send(res,410,{error:"This demo has ended.",code:"demo-ended"});
  const {session,from}=current;
  if(url==="/demo/exit"&&from===WALL){
    demos.end(session);
    return send(res,200,{ok:true});
  }
  if(url==="/demo/api/speech"&&from===WALL)return transcribe(req,res,paths.listen,()=>from);
  if(url==="/demo/api/hub")return hubCall(req,res,session.wall,()=>from,undefined,paths.recognition);
  return send(res,403,{error:"That action is unavailable in the demo."});
}

/**
 * The screen's routes: its pages, files, requests and live updates. The caller has already checked who may ask.
 * `from`: which screen is asking, when it isn't the wall's own (a paired tablet showing the wall).
 */
export function wallRoutes(wall: Wall, paths: Paths, token: string, draftKey?: string): (req: IncomingMessage, res: ServerResponse, from?: Asker) => void {
  const scope=draftKey&&createHash("sha256").update(draftKey).digest("base64url");
  return function handle(req: IncomingMessage, res: ServerResponse, from?: Asker) {
    const host = req.headers.host ?? "";
    const url = new URL(req.url ?? "/", `http://${host}`);
    const path = decodeURIComponent(url.pathname);

    if (req.method === "POST" && (path === "/api/library" || path === "/api/hub" || path === "/api/speech")) {
      if(req.headers.origin!=="http://"+host)return send(res,403,{error:"Open Meadow on this device."});
      // An older dashboard may have a token from the previous version.
      if(path==="/api/hub"){
        res.setHeader("X-Hub-Build",hubBuild(paths));
        const drafts=req.headers["x-hub-drafts"];
        if(!from&&draftKey&&scope&&(drafts==="1"||drafts==="known")){
          // A version change invalidates the page token. The older page
          // may check for continuity but still cannot read or change data.
          res.setHeader("X-Hub-Draft-Scope",scope);
          if(drafts==="1"&&req.headers["x-meadow-token"]===token)res.setHeader("X-Hub-Draft-Key",draftKey);
        }
      }
      if(req.headers["x-meadow-token"]!==token)return send(res,403,{
        error:"Open Meadow on this device.",code:path==="/api/hub"?"page-expired":undefined
      });
      if (path === "/api/speech") return void transcribe(req,res,paths.listen,()=>from??WALL);
      if(path==="/api/hub")void hubCall(req,res,wall,()=>from??WALL,undefined,paths.recognition);
      else void catalogCall(req,res,wall,()=>from??WALL);
      return;
    }
    if (req.method === "POST" && path === "/api/call") return call(req, res, host, from);
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: "Not allowed." });

    if (path === "/" || path === "/index.html") return page(res, join(paths.shell, "index.html"));
    if (path === "/hub")return catalogPage(res,paths,false,token,true);
    if (path === "/catalog"||path === "/catalog-preview")return catalogPage(res,paths, path==="/catalog-preview",token);
    if (path === "/settings") return page(res, join(paths.shell, "settings.html"));
    if (path === "/api/events") return events(req, res, url, from);
    if (path === "/api/registry") return send(res, 200, registry());
    if (path === "/api/places") {
      if (url.searchParams.get("token") !== token) return send(res, 403, { error: "Only Meadow's own pages can search." });
      return send(res, 200, { places: searchPlaces(url.searchParams.get("q")) });
    }
    // Meadow's own code, the modules the brain and pages share, the widget kit and the extensions' files.
    // Sealed applet frames load all four.
    if (path.startsWith("/shell/hub-art/")) return hubArt(res,paths,path);
    if (codeFile(res, paths, path)) return;
    // Only this existing, approved still is served from the picture archive.
    if (path === "/icons/hub-mic.svg") return file(res, paths.shell, "icons/hub-mic.svg", {});
    if (path === "/scene/meadow/preview.jpg") return file(res, join(paths.shell, "../../assets/previews"), "painting.jpg", {});
    if (path.startsWith("/scene/meadow/")) return file(res, paths.sceneBuild, path.slice(14), {});
    for (const dir of ["jacaranda_tree", "leafy_grass"]) {
      if (path.startsWith(`/${dir}/`)) return file(res, join(paths.art, dir), path.slice(dir.length + 2), {});
    }
    if (path === "/favicon.ico") { res.writeHead(204); return res.end(); }
    send(res, 404, { error: "Not found." });
  };

  /** The screen's pages carry this run's token, so only they can make requests. */
  function page(res: ServerResponse, file: string) {
    const html = readFileSync(file, "utf8").replace("__MEADOW_TOKEN__", token);
    res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.end(html);
  }

  function call(req: IncomingMessage, res: ServerResponse, host: string, from?: Asker) {
    if (req.headers.origin !== `http://${host}` || req.headers["x-meadow-token"] !== token) {
      return send(res, 403, { error: "Only Meadow's own screen can ask for that." });
    }
    let body = "";
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > 512 * 1024) { req.destroy(); return; }
      body += c;
    });
    req.on("end", () => {
      let msg: { method?: unknown; params?: unknown; caller?: unknown };
      try {
        msg = JSON.parse(body);
      } catch {
        return send(res, 400, { error: "Expected JSON." });
      }
      const caller = typeof msg.caller === "string" && /^(shell|card:[\w.-]+|applet:[\w-]+)$/.test(msg.caller) ? msg.caller : "";
      if (!caller || typeof msg.method !== "string") return send(res, 400, { error: "Say who is asking, and for what." });
      const params = msg.params && typeof msg.params === "object" ? (msg.params as Record<string, unknown>) : {};
      try {
        send(res, 200, { ok: true, result: wall.call(caller, msg.method, params, from) ?? null });
      } catch (e) {
        const status = e instanceof Refusal ? e.status : 400;
        // `code`: what would help ("pin": show the number pad; "grownup": say "Ask a grown-up.").
        send(res, status, { ok: false, error: (e as Error).message, code: e instanceof Refusal ? e.code : undefined });
      }
    });
  }

  function events(req: IncomingMessage, res: ServerResponse, url: URL, from?: Asker) {
    if (url.searchParams.get("token") !== token) return send(res, 403, { error: "Only Meadow's own screen can listen." });
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.write("retry: 1000\n\n");
    // A paired tablet can be removed or reassigned without closing its browser.
    const push = (state: ReturnType<Wall["state"]>) => {
      if (from?.phone) {
        const d = wall.phone?.devices().find((item) => item.id === from.device);
        if (!d) {
          wall.listeners.delete(push);
          res.end("event: unpaired\ndata: {}\n\n");
          return;
        }
        state = wall.forScreen(state, { ...from, person: d.person });
      }
      res.write(`data: ${JSON.stringify(state)}\n\n`);
    };
    wall.listeners.add(push);
    push(wall.state());
    const ping = setInterval(() => res.write("event: heartbeat\ndata: {}\n\n"), 15_000);
    req.on("close", () => {
      clearInterval(ping);
      wall.listeners.delete(push);
    });
  }

  function registry() {
    const r = wall.reg;
    return {
      photo: Boolean(paths.photo),
      cards: Object.fromEntries(r.cards),
      slides: Object.fromEntries(r.slides),
      scenes: Object.fromEntries(r.scenes),
      applets: wall.appletsFor(false),
    };
  }
}

/**
 * Serve one of the program's own files: /shell/, /shared/, /kit/ or /ext/. False if the path is none of those.
 * `prefix`: the files are being served under it (the phone server's /f/<key>, for sealed frames that can't carry
 * the pairing cookie), so the addresses written inside them get it too.
 */
export function codeFile(res: ServerResponse, paths: Paths, path: string, prefix = ""): boolean {
  const rewrite = prefix ? (text: string) => text.replace(/(["'(])\/(kit|shell|shared|ext)\//g, `$1${prefix}/$2/`) : undefined;
  const named = /^\/kit\/theme-([\w-]{1,1400})\.css$/.exec(path);
  if (path === "/kit/theme.css" || named) {
    // Made at each request and never kept, so a page or frame opened after a change reads the new one. A named theme
    // is only shown, never saved: anyone may ask for one, and it says nothing about the household.
    let css: string;
    try {
      const given = named ? JSON.parse(Buffer.from(named[1], "base64url").toString("utf8")) : undefined;
      css = paths.theme ? paths.theme(given) : "/* Meadow's own colors and type */\n";
    } catch {
      send(res, 400, { error: "That isn't a theme." });
      return true;
    }
    res.writeHead(200, { "Content-Type": MIME[".css"], "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff" });
    res.end(rewrite ? rewrite(css) : css);
  } else if (path.startsWith("/shell/")) file(res, paths.shell, path.slice(7), { cors: true, rewrite });
  else if (path.startsWith("/shared/")) file(res, paths.shared ?? resolve(paths.shell, "..", "shared"), path.slice(8), { cors: true, rewrite });
  else if (path.startsWith("/kit/")) file(res, paths.kit ?? resolve(paths.shell, "..", "kit"), path.slice(5), { cors: true, rewrite });
  else if (path.startsWith("/ext/")) {
    const rest = path.slice(5);
    // (Compared in lower case: Windows finds /ext/Applets/…/index.HTML too, and that page must be sealed as well.)
    const low = rest.toLowerCase();
    file(res, paths.extensions, rest, { cors: true, rewrite, policy: low.startsWith("applets/") && /\.html?$/.test(low) ? APPLET_POLICY : undefined });
  } else return false;
  return true;
}

const TEXT = new Set([".html", ".js", ".mjs", ".css"]);
/** Files worth compressing: text. Pictures, sounds and meshes are compressed already, or too big to hold. */
const PACKABLE = new Set([".html", ".js", ".mjs", ".css", ".json", ".webmanifest", ".svg", ".gltf"]);
/** Text files up to this size are read whole, fingerprinted by content and compressed. Larger ones are streamed. */
const WHOLE_MAX = 4 * 1024 * 1024;
/** Compressed copies kept in memory, by fingerprint; emptied when they pass this many bytes. */
const PACKED_MAX = 16 * 1024 * 1024;
const packed = new Map<string, Buffer>();
let packedBytes = 0;

/** True when the browser takes gzip (and hasn't said q=0 for it). */
function takesGzip(req: IncomingMessage | undefined): boolean {
  const header = String(req?.headers["accept-encoding"] ?? "");
  return header.split(",").some((part) => {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    if (name.trim() !== "gzip" && name.trim() !== "*") return false;
    const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    return !q || Number(q.slice(2)) > 0;
  });
}

/** True when the browser already holds the copy with this fingerprint. */
function holds(req: IncomingMessage | undefined, etag: string): boolean {
  const header = req?.headers["if-none-match"];
  if (!header) return false;
  const bare = (t: string) => t.trim().replace(/^W\//, "");
  return header === "*" || header.split(",").some((t) => bare(t) === bare(etag));
}

/**
 * Send one file. Every file carries a fingerprint (ETag), and every load still asks first (`no-cache`): an
 * unchanged file costs a "not modified" of a few bytes, and a changed one is sent at once, so a wall never keeps
 * an old file. Text goes out gzip-compressed when the browser takes it. See ARCHITECTURE.md, "How the brain sends
 * its files".
 */
export function file(res: ServerResponse, root: string, rel: string, o: { cors?: boolean; policy?: string; rewrite?: (text: string) => string }) {
  const base = resolve(root);
  const full = resolve(base, rel);
  if (!(full === base || full.startsWith(base + sep)) || rel.split(/[\\/]/).some((s) => s.startsWith(".")) || !existsSync(full) || !statSync(full).isFile()) {
    return send(res, 404, { error: "Not found." });
  }
  const req = res.req as IncomingMessage | undefined;
  const stat = statSync(full);
  const ext = extname(full).toLowerCase();
  const headers: Record<string, string> = {
    "Content-Type": MIME[ext] ?? "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-cache",
  };
  // Sealed-off applet frames have no origin of their own, so their scripts and styles load as cross-origin.
  if (o.cors) headers["Access-Control-Allow-Origin"] = "*";
  if (o.policy) headers["Content-Security-Policy"] = o.policy;

  if (stat.size > WHOLE_MAX || !(PACKABLE.has(ext) || (o.rewrite && TEXT.has(ext)))) {
    // Large or already compressed: streamed as it is, fingerprinted by size and time last changed.
    headers.ETag = `W/"${stat.size.toString(36)}-${Math.floor(stat.mtimeMs).toString(36)}"`;
    if (holds(req, headers.ETag)) { res.writeHead(304, headers); return res.end(); }
    res.writeHead(200, { ...headers, "Content-Length": String(stat.size) });
    return void createReadStream(full).pipe(res);
  }

  // Text: read whole (rewritten for a phone's frame if asked), fingerprinted by what is sent.
  const body = o.rewrite && TEXT.has(ext) ? Buffer.from(o.rewrite(readFileSync(full, "utf8"))) : readFileSync(full);
  const print = createHash("sha1").update(body).digest("base64url").slice(0, 20);
  const gzip = body.length > 1024 && takesGzip(req);
  headers.Vary = "Accept-Encoding";
  headers.ETag = `"${print}${gzip ? "-gz" : ""}"`;
  if (holds(req, headers.ETag)) { res.writeHead(304, headers); return res.end(); }
  if (!gzip) {
    res.writeHead(200, { ...headers, "Content-Length": String(body.length) });
    return res.end(body);
  }
  let out = packed.get(print);
  if (!out) {
    out = gzipSync(body, { level: 6 });
    if (packedBytes + out.length > PACKED_MAX) { packed.clear(); packedBytes = 0; }
    packed.set(print, out);
    packedBytes += out.length;
  }
  res.writeHead(200, { ...headers, "Content-Encoding": "gzip", "Content-Length": String(out.length) });
  res.end(out);
}

export function send(res: ServerResponse, status: number, data: unknown) {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": MIME[".json"], "Content-Length": Buffer.byteLength(body), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(body);
}

// Configuration and publishing are deliberately outside the applet RPC list.
// The local handler checks its screen token. The LAN handler checks its paired
// cookie again after reading the body. Both already checked the exact origin.
// Speech availability is negotiated at page load. Refresh a linked screen
// when setup finishes even if the product version stayed the same.
function voiceMode(paths:Paths){
  // A missing local pack must never enable browser or Android dictation.
  if(paths.listen)return "local";
  return paths.recognition||process.env.HUB_VOICE==="local"||process.env.HUB_VOICE==="off"?"off":"device";
}
export function hubBuild(paths:Paths){
  return VERSION+"/"+voiceMode(paths);
}

const artPrefix="/shell/hub-art/";
function hasMotion(paths:Paths) {
  return !!paths.sceneBuild && !paths.photo && existsSync(join(paths.sceneBuild,"tablet","meadow2.html"));
}

export function hubArt(res:ServerResponse,paths:Paths,path:string) {
  if(path===artPrefix+"painting.jpg")return file(res,join(paths.shell,"../../assets/previews"),"painting.jpg",{});
  if(hasMotion(paths)){
    const dir=join(paths.sceneBuild,"tablet"), asset=path.slice(artPrefix.length);
    try {
      if(paintingFiles(dir).includes(asset))return file(res,dir,asset,{});
    } catch { /* Incomplete build. The saved painting stays in place. */ }
  }
  return send(res,404,{error:"Painting unavailable."});
}

export function catalogPage(res:ServerResponse,paths:Paths,preview:boolean,token?:string,hub=false,desktop?:DemoPage){
  const file=join(paths.shell,hub?"hub.html":preview?"library-preview.html":"catalog.html");
  const html=readFileSync(file,"utf8").replace('window.MEADOW_TOKEN = "__MEADOW_TOKEN__";',
    (token?"window.MEADOW_TOKEN = "+JSON.stringify(token)+";":"window.MEADOW_PHONE = true;") +
    (desktop?"window.HUB_DESKTOP = "+JSON.stringify(desktop)+";":"") +
    (desktop&&desktop.mode!=="home"?"window.HUB_PC_DEMO = true;":"") +
    (desktop?.mode==="phone"?"window.MEADOW_PHONE = true;window.HUB_VOICE_LOCKED = true;":"") +
    (desktop?.mode==="demo"&&!paths.listen?"window.HUB_VOICE_LOCKED = true;":"") +
    (hub?"window.HUB_BUILD = "+JSON.stringify(hubBuild(paths))+";":"") +
    (hub && hasMotion(paths) ? "window.HUB_MOTION = true;":"") +
    (hub && replyEnabled() ? "window.HUB_NEURAL_VOICE = true;" :
      hub && (replyInstalled()||needsReplyUpgrade()) ? "window.HUB_VOICE_FALLBACK = true;" : "") +
    (paths.listen && !preview && desktop?.mode!=="phone" ? "window.HUB_LOCAL_SPEECH = true;" :
      voiceMode(paths)!=="device"?"window.HUB_VOICE_LOCKED = true;":""));
  res.writeHead(200,{"Content-Type":MIME[".html"],"Cache-Control":"no-store","Referrer-Policy":"no-referrer",
    "X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors "+(preview?"'self'":"'none'")});
  res.end(html);
}

// Voice is an input method. A successful request cannot run a command.
const inUse = new WeakSet<Transcriber>();
export async function transcribe(req: IncomingMessage, res: ServerResponse, listen: Transcriber | undefined, who: () => Asker) {
  const abort = new AbortController();
  const cancel = () => abort.abort();
  res.once("close", cancel);
  try {
    if (!listen) throw new Refusal(503, "Local speech isn’t set up on this home.");
    if (req.headers["content-type"] !== "audio/pcm") throw new Refusal(415, "Use mono 16 kHz PCM.");
    if (Number(req.headers["content-length"]) > MAX_AUDIO) throw new Refusal(413, "Keep it under 15 seconds.");
    const source = who();
    const sameDevice = () => {
      const active = who();
      if (source.device !== active.device || source.person !== active.person)
        throw new Refusal(403, "This screen changed. Please try again.");
    };
    const parts: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_AUDIO) throw new Refusal(413, "Keep it under 15 seconds.");
      parts.push(chunk);
    }
    const pcm = Buffer.concat(parts);
    validateAudio(pcm);
    sameDevice();
    if (abort.signal.aborted) return;
    if (inUse.has(listen)) throw new Refusal(429, "Home speech is busy. Try again in a moment.");
    inUse.add(listen);
    try {
      const text = await listen(pcm, abort.signal);
      sameDevice();
      if (!abort.signal.aborted) send(res, 200, {ok:true, result:{text}});
    } finally { inUse.delete(listen); }
  } catch (e) {
    if (res.destroyed) return;
    const known = e instanceof Refusal;
    send(res, known ? e.status : 503, {ok:false, error:known ? e.message : "Speech unavailable. Try typing."});
  } finally { res.off("close", cancel); }
}

export async function hubCall(req:IncomingMessage,res:ServerResponse,wall:Wall,who:()=>Asker,secret?:string,recognition?:Paths["recognition"]){
  try {
    if(req.headers["content-type"]?.split(";")[0]!=="application/json")throw new Refusal(415,"Send JSON.");
    const epoch=feedbackEpoch(wall);
    const chunks:Buffer[]=[];
    let size=0,limit=8192;
    for await(const part of req.iterator({destroyOnReturn:false})){
      size+=part.length;
      chunks.push(part);
      // Only an explicitly submitted screenshot can use the larger budget.
      // Check the leading action once, then the parsed key too (duplicate
      // JSON keys must not enlarge an unrelated command or a home sync).
      if(size>limit&&limit===8192&&!secret&&epoch&&
         /^\s*\{\s*"action"\s*:\s*"feedbackReport"\s*,/.test(Buffer.concat(chunks,96).toString("utf8")))
        limit=352*1024;
      if(size>limit)break;
    }
    if(size>limit){
      // Release the iterator before discarding the rest of an upload.
      // Otherwise a rejected image can stall the next request on the socket.
      req.resume();
      return send(res,413,{error:"Please shorten that request."});
    }
    let body;
    try {body=JSON.parse(Buffer.concat(chunks).toString("utf8"));}
    catch {throw new Refusal(400,"Check the request.");}
    if(size>8192&&body?.action!=="feedbackReport")return send(res,413,{error:"Please shorten that request."});
    if(secret) return send(res,200,wall.household.exchange(secret,body,wall.settings.people));
    if(typeof body?.action!=="string" || !body.params || typeof body.params!=="object" || Array.isArray(body.params))
      throw new Refusal(400,"Check the request.");
    if(body.action==="speakReply"||body.action==="prepareReply"){
      const check=()=>{
        const from=who();
        if(from.phone){
          const view=wall.household.view(from,wall.settings.people);
          if(!view.member&&!view.kitchen)throw new Refusal(403,"Ask the home computer to enable kitchen controls.");
        }
        return from;
      };
      const from=check();
      if(body.action==="prepareReply"){
        prepareReply();
        return send(res,200,{ok:true});
      }
      if(res.destroyed)return;
      const stop=new AbortController();
      const cancel=()=>stop.abort();
      res.once("close",cancel);
      let audio:Buffer;
      try{audio=await speakReply(body.params.text,body.params.voice,stop.signal);}
      finally{res.off("close",cancel);}
      if(res.destroyed)return;
      if(check().device!==from.device)throw new Refusal(403,"Reconnect this screen.");
      res.writeHead(200,{"Content-Type":"audio/wav","Content-Length":audio.length,
        "Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
      res.end(audio);
      return;
    }
    const from=who(),{action,params}=body;
    if(action.startsWith("feedback")){
      if(action==="feedbackReport"&&epoch!==feedbackEpoch(wall))throw new Refusal(409,"Feedback changed. Check before saving.");
      return send(res,200,{ok:true,result:feedbackAction(wall,from,action,params)});
    }
    const observe=(result:unknown,error?:unknown)=>epoch&&epoch===feedbackEpoch(wall)?
      turnFeedback(wall,from,action,params,result,error):undefined;
    if(["setAskAI","allowAskAI","stopAskAI","allowWidgetAI","stopWidgetAI","widgetAIStatus","draftWidget","widgetResult","cancelWidgetDraft","interpretAsk","cancelAsk","commitAsk"].includes(action)){
      const cancel=new AbortController();
      res.once("close",()=>cancel.abort());
      const result=await askAction(wall,who,action,params,()=>res.destroyed,cancel.signal);
      if(!res.destroyed)send(res,200,{ok:true,result,feedback:observe(result)});
      return;
    }
    // An older tab may still be using the local command protocol.
    if(["command","voiceShortcut","conversation","followUp"].includes(action)&&askState(wall,from)?.enabled)
      throw new Refusal(409,"Ask settings changed. Refresh this screen and ask again.");
    let result;
    try{result=hubRequest(wall,from,action,params);}
    catch(e){
      if(e instanceof Refusal&&e.code==="unrecognized")
        return send(res,e.status,{ok:false,error:e.message,code:e.code,feedback:observe(undefined,e)});
      throw e;
    }
    if(from===WALL){
      updateScreens(wall,action,params.device,result);
      if((action==="stopKitchen"||action==="unlinkScreen")&&typeof params.device==="string")
        forgetFeedbackScreen(wall,params.device);
    }
    send(res,200,{ok:true,result,...action==="home"?
      {recognition:recognition?.(),ask:askState(wall,from),feedback:feedbackState(wall,from)}:
      {feedback:observe(result)}});
  }catch(e){
    if(e instanceof Refusal)return send(res,e.status,{ok:false,error:e.message,code:e.code});
    send(res,400,{ok:false,error:"Could not do that. Check your request and try again."});
  }
}

export async function catalogCall(req:IncomingMessage,res:ServerResponse,wall:Wall,who:()=>Asker){
  try{
    const chunks:Buffer[]=[];
    let bytes=0;
    for await(const part of req){
      bytes+=part.length;
      if(bytes>32*1024)return send(res,413,{error:"That recipe is too large."});
      chunks.push(part);
    }
    const from=who();
    if(wall.lock.isChild(from,wall.settings.people))throw new Refusal(403,"Ask a grown-up.","grownup");
    wall.lock.need(from,wall.settings.people,now());
    let body;
    try{body=JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{throw Error("Expected a catalog request.");}
    if(typeof body?.action!=="string"||!body.params||typeof body.params!=="object"||Array.isArray(body.params))throw Error("Invalid catalog request.");
    if(body.action==="enable"&&body.params.enabled===false&&body.params.id===wall.focus)throw Error("Close the open applet first.");
    const result=await wall.library.request(body.action,body.params,from===WALL);
    send(res,200,{ok:true,result});
  }catch(e){
    const known=e instanceof Refusal;
    send(res,known?e.status:400,{ok:false,error:e instanceof TypeError?"Check this recipe.":(e as Error).message,code:known?e.code:undefined});
  }
}
