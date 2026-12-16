// The catalog has its own database, never a household database or a wall token.
// Only approved bundles are readable by catalog clients. Moderation is local.
import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { ensure, pack, unpack, defaults, describe, type Bundle, type Step } from "./blueprint.ts";
import { checkEntry } from "./library-runtime.ts";

export const ticket = (b: Bundle) => b.id + "-v" + b.recipe.version;
type Decision = "pending" | "approved" | "rejected";
export class Community {
  db: DatabaseSync;
  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA busy_timeout=3000;");
    ensure(
      !this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='kv'").get(),
      "Keep reviews in a separate catalog database."
    );
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS submissions(ticket TEXT PRIMARY KEY, recipe TEXT NOT NULL, decision TEXT NOT NULL, added INTEGER NOT NULL)"
    );
  }
  close() {
    this.db.close();
  }
  submit(raw: unknown) {
    const b = unpack(raw);
    checkEntry({ recipe: b.recipe, config: defaults(b.recipe) });
    const id = ticket(b);
    this.db.prepare("INSERT OR IGNORE INTO submissions VALUES (?,?,'pending',?)").run(id, JSON.stringify(b), Date.now());
    const saved = this.detail(id);
    ensure(saved.bundle.checksum === b.checksum, "A different update already uses this version.");
    return this.status(id);
  }
  revise(id: string, codes: Step[]) {
    const current = this.detail(id);
    const r = current.bundle.recipe;
    ensure(current.status === "approved" && r.tool === "check", "Choose an approved checklist.");
    return this.submit(pack({ ...r, version: r.version + 1, revisedSteps: codes }));
  }
  status(id: string) {
    const row = this.db.prepare("SELECT decision FROM submissions WHERE ticket=?").get(id);
    ensure(row, "Unknown review.");
    return { id, status: row.decision as Decision };
  }
  review(id: string, outcome: Decision) {
    ensure(outcome === "approved" || outcome === "rejected", "Choose approve or reject.");
    const r = this.db.prepare("UPDATE submissions SET decision=? WHERE ticket=?").run(outcome, id);
    ensure(r.changes === 1, "Unknown submission.");
    return this.status(id);
  }
  detail(id: string) {
    const row = this.db.prepare("SELECT recipe,decision FROM submissions WHERE ticket=?").get(id);
    ensure(row, "Unknown submission.");
    const b = unpack(JSON.parse(String(row.recipe)));
    return { ticket: id, status: row.decision, ...describe(b.recipe), sample: defaults(b.recipe), bundle: b };
  }
  pending() {
    return this.db
      .prepare("SELECT ticket FROM submissions WHERE decision='pending' ORDER BY added")
      .all()
      .map((x) => this.detail(String(x.ticket)));
  }
  page(after: number) {
    const rows = this.db
      .prepare("SELECT recipe FROM submissions WHERE decision='approved' ORDER BY ticket LIMIT 101 OFFSET ?")
      .all(after);
    return {
      items: rows.slice(0, 100).map((r) => unpack(JSON.parse(String(r.recipe)))),
      next: rows.length > 100 ? after + 100 : null,
    };
  }
}
export function communityServer(c: Community, key: string) {
  ensure(key.length >= 24, "Set a long, private MEADOW_SUBMISSION_KEY on the review service.");
  const expected = Buffer.from("Bearer " + key);
  const server = createServer(async (req, res) => {
    const reply = (status: number, data: unknown) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(JSON.stringify(data));
    };
    try {
      const u = new URL(req.url ?? "/", "http://localhost");
      if (req.method === "GET" && u.pathname === "/v1/catalog") {
        const offset = Number(u.searchParams.get("after") || 0);
        ensure(Number.isSafeInteger(offset) && offset >= 0 && offset <= 100000, "Invalid page.");
        return reply(200, c.page(offset));
      }
      const presented = Buffer.from(req.headers.authorization ?? "");
      if (expected.length !== presented.length || !timingSafeEqual(expected, presented))
        return reply(401, { error: "Missing submission access." });
      if (req.method === "GET" && /^\/v1\/submissions\/[a-z0-9-]+$/.test(u.pathname))
        return reply(200, c.status(u.pathname.split("/").at(-1)!));
      if (req.method !== "POST" || u.pathname !== "/v1/submissions") return reply(404, { error: "Unknown request." });
      if (!req.headers["content-type"]?.startsWith("application/json")) return reply(415, { error: "Expected JSON." });
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const part of req) {
        bytes += part.length;
        if (bytes > 4096) return reply(413, { error: "Recipe too large." });
        chunks.push(part);
      }
      return reply(200, c.submit(JSON.parse(Buffer.concat(chunks).toString("utf8"))));
    } catch {
      return reply(400, { error: "Invalid recipe or review." });
    }
  });
  server.requestTimeout = 15000;
  return server;
}
