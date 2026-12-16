// Android Chrome can reopen a script-free snapshot even when Node is
// still listening on loopback. Replay saved markup with scripting disabled.
import { runCheck } from "./harness.mjs";

await runCheck({ id: "saved-wall", shots: "build/checks/saved-wall", brain: { lan: false } }, async t => {
  const live = await t.openWall({ path: "/?check=1&picture=photo&other=omit", ready: false });
  await live.waitForFunction(() => window.__shell?.health().connected);
  const link = "#saved-wall a";
  t.check("no warning covers the live painting", await live.locator("#saved-wall").count() === 1 &&
    !await live.locator(link).isVisible() && await live.locator("#stage").isVisible());
  const copy = await live.content();
  const c = await t.newContext({ javaScriptEnabled: false, viewport: { width: 1097, height: 686 } });
  const saved = await c.newPage();
  await saved.route(live.url(), r => r.fulfill({ contentType: "text/html", body: copy }), { times: 1 });
  await saved.goto(live.url());
  for (const [width, height] of [[1097, 686], [686, 1097]]) {
    await saved.setViewportSize({ width, height });
    const box = await saved.locator(link).boundingBox({ timeout: 2500 });
    t.check("saved copy hides stale controls and offers a reachable link at " + width, box && box.height >= 44 &&
      box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height &&
      !await saved.locator("#stage").isVisible());
  }
  await saved.locator(link).click({ timeout: 3000 });
  const next = new URL(saved.url());
  t.check("fresh local address keeps check and picture only", next.origin === new URL(live.url()).origin &&
    next.pathname === "/" && next.searchParams.has("resume") && next.searchParams.get("check") === "1" &&
    next.searchParams.get("picture") === "photo" && !next.searchParams.has("other"));
  await live.goto(next.href);
  await live.waitForFunction(() => window.__shell?.health().connected);
  t.check("each return link is fresh", await live.locator(link).getAttribute("href") !== next.href);
});
