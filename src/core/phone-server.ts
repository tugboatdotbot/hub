// The phone server: settings from a phone on the home Wi-Fi (started with --lan, port 8481), and the
// whole wall on a second screen there, such as a tablet (decision of 2026-12-10). It is separate from the
// screen's server, which stays on this device only. Everything but the pairing step needs a paired device.
//
//   GET  /             the phone's home page (src/shell/phone.html) if this phone is paired: Today, the applets, Settings
//   GET  /a/<applet>   the same page, showing that applet
//   GET  /settings     the settings page
//   GET  /wall         the wall itself, for a paired screen (a tablet on the kitchen wall)
//   an unpaired phone gets "enter the code" at every address. A scanned address (/#123456) carries the code,
//   and the page hands it in by itself.
//   POST /pair         { code } → a cookie that pairs this phone or screen
//   GET  /meadow.webmanifest, /wall.webmanifest, /icons/…   what a phone needs to put Meadow on its home screen: to
//                      any device, paired or not (browsers fetch them without the cookie, and an iPhone's home-screen
//                      Meadow starts unpaired). They hold nothing of the household's.
//   GET  /f/<key>/…    Meadow's code files for sealed applet frames, which can't carry the cookie. The key is in
//                      the pages a paired phone is given. It is saved with the household's data, so a page that
//                      is open on a phone goes on working after the brain restarts.
//   GET  /api/state    the settings, and whether weather is arriving
//   GET  /api/places   ?q=town or ZIP
//   POST /api/call     { method, params, caller? }: the phone's own pages may change settings, use the number pad and
//                      say whose phone it is; as `applet:<id>` (an applet marked "phone": true) the applet's own requests.
//                      The wall page on a paired screen carries the screen's token and asks as the wall does.
//   GET  /api/phone/state    what a phone's pages show: people, Today, record counters, its applets (no pairing code)
//   GET  /api/phone/events   the same, as a live stream
//   GET  /api/phone/backup   a copy of the whole database, as a file to keep: an adult's phone only
//   the wall's own files, live updates and requests (src/core/server.ts), for a paired screen only

import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { createServer as tlsServer } from "node:https";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { Refusal, type Wall } from "./wall.ts";
import { transcribe, hubCall, hubBuild, hubArt, catalogPage, catalogCall, codeFile, file, send, wallRoutes, MIME, type Paths } from "./server.ts";
import { searchPlaces } from "./places.ts";
import type { Pairing } from "./phone.ts";
import { fileOf, getKV, setKV, type DB } from "./db.ts";
import type { Asker } from "./lock.ts";

const COOKIE = "meadow_phone";
const PAGE_HEADERS = {
  "Content-Type": MIME[".html"], "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
};

export function startPhoneServer(wall: Wall, pairing: Pairing, paths: Paths, port: number, host = "0.0.0.0", token = "", sampleKey?:string): Promise<Server> {
  if(sampleKey && (host!=="127.0.0.1" || fileOf(wall.db)!==":memory:" || !wall.demo || !wall.opts.calendarSample))
    throw new Error("The example phone requires an isolated local sample household.");
  const wallSide = token ? wallRoutes(wall, paths, token) : null;
  // Sealed applet frames have no origin, so the browser sends no cookie with what they load. A paired page
  // loads them under this instead. It opens the program's files only, never anything of the household's.
  const FILES = `/f/${filesKey(pairing.db)}`;
  const page = (res: ServerResponse, name: string, swap: (html: string) => string) => {
    res.writeHead(200, PAGE_HEADERS);
    res.end(swap(readFileSync(join(paths.shell, name), "utf8")));
  };
  const pairPage = (res: ServerResponse, path: string) => { res.writeHead(200, PAGE_HEADERS); res.end(PAIR_PAGE(path === "/wall" ? "wall" : "meadow")); };
  const route=(req:IncomingMessage,res:ServerResponse)=>{
    try {
      handle(req, res);
    } catch (e) {
      send(res, 500, { error: (e as Error).message });
    }
  };
  const id=pairing.identity;
  const server=id?tlsServer({cert:id.cert,key:id.key,minVersion:"TLSv1.2"},route):createServer(route);

  function key(req: IncomingMessage): string | undefined {
    if(id)return /^Bearer ([\w-]{32})$/.exec(req.headers.authorization??"")?.[1];
    if(sampleKey)return sampleKey;
    for (const part of (req.headers.cookie ?? "").split(";")) {
      const [k, v] = part.trim().split("=");
      if (k === COOKIE) return v;
    }
    return undefined;
  }

  function handle(req: IncomingMessage, res: ServerResponse) {
    const host = req.headers.host ?? "";
    if(sampleKey && host!=="127.0.0.1:"+port)return send(res,403,{error:"Local example only."});
    if (!host) return send(res, 400, { error: "No host." });
    const url = new URL(req.url ?? "/", `http://${host}`);
    const path = url.pathname;
    // Encrypted kitchen screens use app-private credentials. Do not give
    // a shared screen the legacy wall token, settings or phone endpoints.
    if(id){
      if(path!=="/pair"&&!pairing.knows(key(req)))return send(res,401,{error:"Pair this screen in Access."});
      const allowed=req.method==="POST"?["/pair","/api/hub","/api/speech"].includes(path):
        path==="/hub"||/^\/(shell|kit|shared|icons)\//.test(path);
      if(!allowed)return send(res,403,{error:"Use the home computer."});
    }
    const device = pairing.device(key(req));
    const paired = device !== null;
    // Which screen is asking, and whose phone it is: this decides the grown-up things.
    const from: Asker = { device: device?.id ?? "", phone: true, person: device?.person };

    if (req.method === "POST") {
      // Only Meadow's own phone pages may post here (not some other site the phone has open).
      if (req.headers.origin !== (id?"https://":"http://")+host) return send(res, 403, { error: "Open Meadow's settings from its own address." });
      if(sampleKey && path==="/pair")return send(res,403,{error:"This is an example phone."});
      if (path === "/pair") return body(req, res, (b) => {
        const before = pairing.generation;
        const out = pairing.pair(b.code);
        if (pairing.generation !== before) wall.broadcast(); // the wall shows the new code (after a pairing, or a lock)
        if ("error" in out) return send(res, 403, { ok: false, error: out.error });
        if(id)return send(res,200,{ok:true,token:out.key});
        res.setHeader("Set-Cookie", `${COOKIE}=${out.key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`);
        send(res, 200, { ok: true });
      });
      if(path==="/api/library"||path==="/api/hub"||path==="/api/speech"){
        if(!paired)return send(res,401,{error:"Pair this screen first."});
        const who=()=>{
          const active=pairing.device(key(req));
          if(!active)throw new Refusal(401,"Pair this screen first.");
          return {phone:true,device:active.id,person:active.person} as const;
        };
        if(path==="/api/speech")return void transcribe(req,res,paths.listen,()=>{
          const screen=who();
          if(id&&!wall.household.view(screen,wall.settings.people).kitchen)throw new Refusal(403,"Allow kitchen controls on this PC first.");
          return screen;
        });
        if(path==="/api/hub"){
          res.setHeader("X-Hub-Build",hubBuild(paths));
          void hubCall(req,res,wall,who,undefined,paths.recognition);
        }else void catalogCall(req,res,wall,who);
        return;
      }
      if (path === "/api/call") {
        if (!paired) return send(res, 401, { ok: false, error: "Pair this phone first." });
        if (wallSide && req.headers["x-meadow-token"]) return wallSide(req, res, from); // the wall page on a paired screen
        return body(req, res, (b) => {
          const caller = b.caller === undefined ? "shell" : typeof b.caller === "string" && /^(shell|card:[\w.-]+|applet:[\w-]+)$/.test(b.caller) ? b.caller : "";
          if (!caller || typeof b.method !== "string") return send(res, 400, { ok: false, error: "Say who is asking, and for what." });
          try {
            const params = b.params && typeof b.params === "object" ? (b.params as Record<string, unknown>) : {};
            send(res, 200, { ok: true, result: wall.callFromPhone(from, caller, b.method, params) ?? null });
          } catch (e) {
            send(res, e instanceof Refusal ? e.status : 400, { ok: false, error: (e as Error).message, code: e instanceof Refusal ? e.code : undefined });
          }
        });
      }
      return send(res, 404, { error: "Not found." });
    }
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: "Not allowed." });

    if (path === "/shell/settings.js" || path === "/shell/fonts.css" || /^\/shell\/fonts\/[\w.-]+$/.test(path)) return file(res, paths.shell, path.slice(7), {});
    if (path === "/meadow.webmanifest" || path === "/wall.webmanifest" || /^\/icons\/[\w-]+\.(png|svg)$/.test(path)) return file(res, paths.shell, path.slice(1), {});
    if (path.startsWith(`${FILES}/`)) {
      if (codeFile(res, paths, decodeURIComponent(path.slice(FILES.length)), FILES)) return;
      return send(res, 404, { error: "Not found." });
    }
    if (!paired) {
      // Every address a person might open shows the code page; everything else says no.
      if (/^\/api\/|^\/f\/|\.\w+$/.test(path)) return send(res, 401, { error: "Pair this phone first." });
      return pairPage(res, path);
    }
    if (path === "/" || /^\/a\/[\w-]+$/.test(path)) return page(res, "phone.html", (html) => html.replace("__MEADOW_FILES__", FILES));
    // The settings page's own parts (its Calendars section, the number pad): to a paired phone, whether or not this
    // server was also given the wall's files.
    if (SETTINGS_FILES.test(path)) return file(res, paths.shell, path.slice(7), {});
    if(path==="/shell/cards.js")return file(res,paths.shell,"cards.js",{});
    if(path.startsWith("/shell/hub-art/"))return hubArt(res,paths,path);
    if(path==="/hub")return catalogPage(res,paths,false,undefined,true);
    if(path==="/catalog"||path==="/catalog-preview")return catalogPage(res,paths,path==="/catalog-preview");
    if(/^\/shell\/(hub[\w-]*|catalog[\w-]*|library[\w-]*)\.(js|css)$/.test(path))return file(res,paths.shell,path.slice(7),{});
    if (path === "/settings") return page(res, "settings.html", (html) => html.replace(`window.MEADOW_TOKEN = "__MEADOW_TOKEN__";`, "window.MEADOW_PHONE = true;").replace("</head>", `${homeScreen("meadow")}</head>`));
    if (path === "/wall" && wallSide) {
      // The wall page, with this run's token and where its sealed frames load their files from.
      res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      return res.end(readFileSync(join(paths.shell, "index.html"), "utf8").replace("__MEADOW_TOKEN__", token).replace("<head>", `<head>\n  <script>window.MEADOW_FILES = "${FILES}";</script>\n${homeScreen("wall")}`));
    }
    if (path === "/api/phone/state") return send(res, 200, wall.phoneState(from));
    if (path === "/api/phone/backup") {
      try {
        const copy = wall.copyForPhone(from);
        res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${copy.name}"`, "Content-Length": copy.bytes.length, "Cache-Control": "no-store" });
        return res.end(req.method === "HEAD" ? undefined : copy.bytes);
      } catch (e) {
        return send(res, e instanceof Refusal ? e.status : 400, { ok: false, error: (e as Error).message, code: e instanceof Refusal ? e.code : undefined });
      }
    }
    if (path === "/api/phone/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" });
      res.write("retry: 1000\n\n");
      // Whose phone it is can change while the stream is open, so it is looked up for each update.
      const push = () => { const d = pairing.device(key(req)); if (d) res.write(`data: ${JSON.stringify(wall.phoneState({ device: d.id, phone: true, person: d.person }))}\n\n`); else res.end(); };
      wall.listeners.add(push);
      push();
      const ping = setInterval(() => res.write("event: heartbeat\ndata: {}\n\n"), 15_000);
      req.on("close", () => { clearInterval(ping); wall.listeners.delete(push); });
      return;
    }
    if (wallSide && WALL_FILES.test(path)) return wallSide(req, res, from);
    if (path === "/api/state") {
      const s = wall.forScreen(wall.state(), from) as Record<string, unknown> & { signals: Record<string, unknown> };
      return send(res, 200, { settings: s.settings, screen: s.screen, weatherError: s.weatherError, signals: { "weather.hours": s.signals["weather.hours"] ? {} : undefined } });
    }
    if (path === "/api/places") return send(res, 200, { places: searchPlaces(url.searchParams.get("q")) });
    send(res, 404, { error: "Not found." });
  }

  function body(req: IncomingMessage, res: ServerResponse, then: (b: Record<string, unknown>) => void) {
    let text = "";
    req.on("data", (c: Buffer) => {
      text += c;
      if (text.length > 64 * 1024) req.destroy();
    });
    req.on("end", () => {
      let b: unknown;
      try { b = JSON.parse(text); } catch { return send(res, 400, { ok: false, error: "Expected JSON." }); }
      then(b && typeof b === "object" ? (b as Record<string, unknown>) : {});
    });
  }

  return new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(port, host, () => ok(server));
  });
}

/**
 * The key sealed frames load the program's files under. Kept across restarts (an update, a power cut): the page a
 * phone has open keeps its applet, and what someone was typing in it, and new frames load under the same key.
 */
function filesKey(db: DB): string {
  let key = getKV<string>(db, "phone.filesKey", "");
  if (!key) { key = randomBytes(18).toString("base64url"); setKV(db, "phone.filesKey", key); }
  return key;
}

/** What the phone's settings page loads beside settings.js. */
const SETTINGS_FILES = /^\/shell\/(settings-calendars\.js|settings-theme\.js|pinpad\.js|pinpad\.css)$/;
/** What the wall page loads: its own code, extensions, the painting and its art, and its live updates. */
const WALL_FILES = /^\/(shell|shared|kit|ext|scene\/meadow|jacaranda_tree|leafy_grass)\/|^\/api\/(registry|events)$/;

/**
 * The lines that put Meadow on a home screen: its icon, its name, and opening without the browser's bars where the
 * phone allows it. "meadow": the phone's pages (src/shell/phone.html carries the same); "wall": the wall on a tablet.
 * The phone's pages are paper colored; the wall's surround is dark day and night (--wall-behind in src/kit/tokens.css,
 * also in src/shell/wall.webmanifest), so its bar is dark too. "black" keeps the page below an iPad's status bar.
 */
function homeScreen(which: "meadow" | "wall"): string {
  const [color, bar] = which === "wall" ? ["#0b120d", "black"] : ["#f7f5ee", "default"];
  return `  <link rel="manifest" href="/${which}.webmanifest">
  <link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png">
  <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
  <meta name="theme-color" content="${color}">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="Tugboat Hub">
  <meta name="apple-mobile-web-app-status-bar-style" content="${bar}">
`;
}

/**
 * The code page. On an iPhone, Meadow opened from the home screen keeps its own cookies, apart from Safari's, so it
 * starts here once even on a paired phone; it then says why, and that the code is typed (a scan opens Safari).
 */
const PAIR_PAGE = (which: "meadow" | "wall") => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tugboat Hub · Link a screen</title>
${homeScreen(which)}<style>
  body { margin: 0; background: #f7f5ee; color: #263b30; font: 18px/1.5 system-ui, "Segoe UI", sans-serif; }
  main { max-width: 440px; margin: 0 auto; padding: 48px 24px; }
  h1 { font: 400 38px/1.1 Georgia, serif; margin: 0 0 10px; }
  p { color: #56665b; }
  input { font: 600 34px/1 ui-monospace, monospace; letter-spacing: .25em; width: 100%; box-sizing: border-box; padding: 14px; border: 1px solid #c9cbbd; border-radius: 10px; background: #fffdf7; text-align: center; }
  button { margin-top: 16px; width: 100%; font: 600 20px/1 inherit; padding: 16px; border: 0; border-radius: 10px; background: #2d503c; color: #fffdf1; }
  #msg { min-height: 1.5em; color: #9a3a10; }
  body.scanned form, body.scanned #how { visibility: hidden; }
</style></head>
<body><main>
  <h1>Tugboat Hub</h1>
  <p id="how">Enter the six-digit code from Access → Link a screen on your home computer, or tap the painting to connect.</p>
  <form id="f"><input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000 000" autofocus>
  <button type="submit">Pair</button></form>
  <p id="msg" role="status"></p>
</main>
<script>
  const msg = document.getElementById("msg");
  async function pair(code) {
    msg.textContent = "";
    const res = await fetch("/pair", { signal: AbortSignal.timeout(10000), method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) }).catch(() => null);
    const out = res ? await res.json().catch(() => ({ ok: false, error: "Meadow didn't answer." })) : { ok: false, error: "Can't reach Meadow. Are you on the home Wi-Fi?" };
    if (out.ok) location.replace(location.pathname + location.search); // (without the code, which is used up)
    return out;
  }
  document.getElementById("f").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = await pair(document.getElementById("code").value);
    if (!out.ok) msg.textContent = out.error;
  });
  // Opened from the home screen as its own app (an iPhone): it has its own pairing, and a scan would open Safari.
  if (navigator.standalone === true || matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches) {
    document.getElementById("how").textContent = "Tugboat Hub on the home screen pairs once more, on its own. Type the six-digit code the wall shows: touch the painting, then Connect a phone. Scanning it would open the browser instead.";
  }
  // Scanned from the wall: the address ends in the six digits, so nothing is typed.
  function scanned() {
    const m = /^#(\\d{6})$/.exec(location.hash);
    if (!m) return;
    document.body.classList.add("scanned");
    pair(m[1]).then((out) => {
      if (out.ok) return;
      history.replaceState(null, "", location.pathname + location.search);
      document.body.classList.remove("scanned");
      msg.textContent = out.error + " Enter the code the wall shows now.";
    });
  }
  addEventListener("hashchange", scanned);
  scanned();
</script>
</body></html>`;
