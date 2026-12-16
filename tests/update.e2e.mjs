// Update check. A household updates Meadow by putting the new files in place and restarting the brain. A wall page
// that was open from before, on this PC or on a tablet, must then load again by itself, once, to run the new files;
// an ordinary restart (a power cut) must not reload it. The brain here says it is another version with
// --test-version (src/core/db.ts), so nothing is really updated. How it works: ARCHITECTURE.md, "Updating".
//
//   node tests/update.e2e.mjs

import { runCheck } from "./harness.mjs";

const NEXT = "0.1.99"; // the version the "updated" brain says it is

await runCheck({ id: "update", label: "update checks" }, async (t) => {
  const { check } = t;
  const wall = await t.openWall();
  // The wall on a tablet: the phone server's /wall, paired with the wall's code.
  const tabCtx = await t.newContext({ viewport: { width: 800, height: 1280 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const tab = await tabCtx.newPage();
  tab.on("pageerror", (e) => t.errors.push(e.message));
  // A state update can arrive before the HTTP call that caused it has finished.
  // Let ordinary requests drain before deliberately cutting the live streams.
  const pending = new Set();
  for (const page of [wall, tab]) {
    page.on("request", (r) => { if (r.resourceType() !== "eventsource") pending.add(r); });
    page.on("requestfinished", (r) => pending.delete(r));
    page.on("requestfailed", (r) => {
      pending.delete(r);
      if (r.failure()?.errorText === "net::ERR_EMPTY_RESPONSE")
        console.log("Empty response during update check", r.method(), new URL(r.url()).pathname);
    });
  }
  await tab.goto(`${t.brain.phoneUrl}wall`);
  await t.pair(tab);
  check("the tablet shows the wall", await t.waitFor(() => window.__shell?.state(), null, 15_000, tab));

  const pages = { wall, tablet: tab };
  const loads = { wall: 0, tablet: 0 };
  for (const [name, page] of Object.entries(pages)) page.on("load", () => loads[name]++);
  const first = await wall.evaluate(() => ({ version: window.__shell.state().version, token: window.MEADOW_TOKEN }));
  const boots = async () => Object.fromEntries(await Promise.all(Object.entries(pages).map(async ([n, p]) => [n, await p.evaluate(() => window.__shell.state()?.boot)])));
  // Before each restart: no applet loading unseen on either page (a restart in the middle of one is another story).
  const idle = async () => {
    const ready = await Promise.all(Object.values(pages).map((p) => t.waitFor(() => {
      const shell = window.__shell;
      return shell?.state()?.boot && !shell.host().unseen && !shell.state().stale?.length;
    }, null, 20_000, p)));
    if (!ready.every(Boolean)) throw new Error("An applet was still loading before restart.");
    const until = Date.now() + 10_000;
    while (pending.size && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 25));
    if (pending.size) throw new Error("Requests still open before restart: " +
      Array.from(pending, (r) => new URL(r.url()).pathname).join(", "));
  };
  const backOn = (b, version) => Promise.all(Object.entries(pages).map(([n, p]) =>
    t.waitFor(([boot, v]) => { const s = window.__shell?.state(); return Boolean(s && s.boot !== boot && s.version === v); }, [b[n], version], 30_000, p)));

  // ---- an ordinary restart: the same version comes back; the pages reconnect without loading again ----
  await idle();
  let before = await boots();
  await t.brain.restart();
  let back = await backOn(before, first.version);
  check("after an ordinary restart the wall and the tablet reconnect by themselves", back.every(Boolean), back.join(", "));
  check("an ordinary restart doesn't load either page again", loads.wall === 0 && loads.tablet === 0, JSON.stringify(loads));

  // ---- an update: the brain comes back as another version; each page loads again, once ----
  await idle();
  before = await boots();
  const reloaded = Object.values(pages).map((p) => p.waitForEvent("load", { timeout: 30_000 }).then(() => true, () => false));
  await t.brain.restart(["--test-version", NEXT]);
  const fresh = await Promise.all(reloaded);
  back = await backOn(before, NEXT);
  check(`after an update (${first.version} to ${NEXT}) the wall and the tablet load again by themselves`, fresh.every(Boolean) && back.every(Boolean), `loaded ${fresh.join(", ")}; on ${NEXT} ${back.join(", ")}`);
  check("each loads once", loads.wall === 1 && loads.tablet === 1, JSON.stringify(loads));
  const token = await wall.evaluate(() => window.MEADOW_TOKEN);
  const old = await fetch(`${t.brain.url}api/events?token=${encodeURIComponent(first.token)}`).then((r) => { const s = r.status; r.body?.cancel().catch(() => {}); return s; });
  // A page from v0.0 reloads only when its stream is refused (src/shell/shell.js, connect): the old token must be.
  check("the update made a new token and the old one is refused, so a page from v0.0 loads again too", token !== first.token && old === 403, `old token: ${old}`);

  // ---- another restart of the updated brain: no second load, no loop ----
  await idle();
  before = await boots();
  await t.brain.restart(["--test-version", NEXT]);
  back = await backOn(before, NEXT);
  check("a restart after the update reconnects without loading again", back.every(Boolean) && loads.wall === 1 && loads.tablet === 1, `${back.join(", ")}; ${JSON.stringify(loads)}`);

  // Expected while the brain is away: refused connections, and the refused stream with the old token.
  const real = t.errors.filter((e) => !/ERR_CONNECTION_(RESET|REFUSED)|ERR_SOCKET_NOT_CONNECTED|ERR_INCOMPLETE_CHUNKED_ENCODING|status of 403|EventSource/.test(e));
  check("no page errors", real.length === 0, real.slice(0, 3).join(" | "));
});
