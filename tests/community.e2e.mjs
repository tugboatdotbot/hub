// Two independent Meadow brains, a browser per home, and a third process for
// moderation. Only this test's loopback ports and temporary databases are used.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { freePort, runCheck } from "./harness.mjs";

await runCheck({ id: "community", shots: "previews/v0.2/community" }, async (t) => {
  const dir = t.brain.dir;
  const children = [];
  const secret = randomBytes(24).toString("hex");
  const baseEnv = { ...process.env };
  for (const name of Object.keys(baseEnv)) if (name.startsWith("MEADOW_")) delete baseEnv[name];
  const hubPort = await freePort();
  const catalog = "http://127.0.0.1:" + hubPort;
  const cli = "tools/catalog-service.mjs";
  const service = {
    ...baseEnv,
    MEADOW_SUBMISSION_KEY: secret,
    MEADOW_REVIEW_DB: join(dir, "desk.sqlite3"),
    MEADOW_REVIEW_PORT: String(hubPort),
  };
  const admin = (...args) =>
    execFileSync(process.execPath, [cli, ...args], { env: service, encoding: "utf8", windowsHide: true });

  async function start(args, env, ready) {
    const proc = spawn(process.execPath, args, { env, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    children.push(proc);
    let errors = "";
    proc.stderr.on("data", (e) => {
      errors += e;
    });
    for (let n = 0; n < 90 && proc.exitCode === null; n++) {
      const res = await fetch(ready).catch(() => null);
      if (res?.ok) {
        await res.body?.cancel();
        return;
      }
      await pause(100);
    }
    throw Error(errors || "Test service not ready.");
  }
  async function home(id, submit) {
    const port = await freePort();
    const url = "http://127.0.0.1:" + port + "/catalog";
    const env = { ...baseEnv, MEADOW_CATALOG_URL: catalog };
    if (submit) env.MEADOW_SUBMISSION_KEY = secret;
    await start(
      ["src/core/main.ts", "--photo", "--no-weather", "--port", String(port), "--db", join(dir, id + ".sqlite3")],
      env,
      url
    );
    const page = await (await t.newContext({ viewport: { width: 1180, height: 810 } })).newPage();
    page.setDefaultTimeout(8000);
    const click = (name) => page.getByRole("button", { name, exact: true }).click();
    const go = async (hash) => {
      await page.goto(url + "#" + hash);
      await page.locator("main h1").first().waitFor();
    };
    const refresh = async () => {
      await go("browse");
      await click("Refresh community catalog");
      await page.getByText("Community catalog refreshed.", { exact: true }).waitFor();
    };
    return { page, click, go, refresh };
  }
  try {
    await start([cli, "serve"], service, catalog + "/v1/catalog");
    const a = await home("author", true),
      b = await home("reader", false);
    await a.go("sharing");
    await a.click("Turn on");
    await a.click("Turn on automatic sending");
    await a.page.getByRole("button", { name: "Turn off", exact: true }).waitFor();
    await a.go("garden");
    await a.page.getByLabel("Title", { exact: true }).fill("My private basil pots");
    await a.page.getByLabel("Time", { exact: true }).fill("17:42");
    await a.click("Install");
    await a.page.waitForURL("**#installed");
    const pending = JSON.parse(admin("pending"));
    t.check("one opt-in, one new automatic submission", pending.length === 1);
    const id = pending[0].ticket;
    const report = admin("show", id);
    t.check(
      "a moderator sees reusable steps and no household setup",
      report.includes("Pick ripe produce") && !/basil|herb pots|tomatoes|17:42/i.test(report) && !report.includes(secret)
    );
    const listing = b.page.locator('a.item[href="#item/' + pending[0].bundle.id + '"]');
    await b.refresh();
    t.check("the second home cannot find a pending recipe", (await listing.count()) === 0);
    admin("approve", id);
    await b.refresh();
    await listing.waitFor();
    t.check("the read-only home can discover an approved recipe", (await listing.innerText()).includes("Community"));
    await listing.click();
    await b.page.getByLabel("Title", { exact: true }).waitFor();
    t.check(
      "the second home starts with its own setup",
      (await b.page.getByLabel("Title", { exact: true }).inputValue()) === "Garden round" &&
        (await b.page.getByLabel("Time", { exact: true }).inputValue()) !== "17:42" &&
        (await b.page.getByLabel("List items, one per line").inputValue()).includes("Pick ripe produce")
    );
    await b.page.getByLabel("Title", { exact: true }).fill("Balcony garden");
    await b.click("Install");
    await b.page.waitForURL("**#installed");
    // The install receipt also names the widget. Check the installed entry itself.
    await b.page.getByRole("link", { name: /^Balcony garden\b/ })
      .getByRole("heading", { name: "Balcony garden", exact: true }).waitFor();
    t.check("using a shared recipe never submits another copy", JSON.parse(admin("pending")).length === 0);
    await a.go("sharing");
    await a.click("Check decisions");
    await a.page.getByText("Approved", { exact: true }).waitFor();
    await a.page.locator(".submission").click();
    const dlg = a.page.getByRole("dialog");
    await dlg.getByLabel("Recipe JSON").waitFor();
    t.check(
      "approved recipes cannot be withdrawn or submitted twice",
      (await dlg.isVisible()) && !(await dlg.getByText(/Withdraw|Send for review/).count())
    );
    t.check(
      "review status and the sample package reach the creator without the service key",
      (await dlg.innerText()).includes("meadow.recipe/1") && !(await a.page.content()).includes(secret)
    );
    await t.shot("approved", a.page);
    await a.page.keyboard.press("Escape");
    const revision = JSON.parse(admin("revise", id, "soil", "pick", "weeds", "tools"));
    admin("approve", revision.id);
    await b.refresh();
    await listing.click();
    await b.click("Update");
    const confirm = b.page.getByRole("dialog");
    t.check(
      "the new standard tasks are visible before accepting an update",
      (await confirm.innerText()).includes("Pull weeds")
    );
    await confirm.getByRole("button", { name: "Update", exact: true }).click();
    await b.page.getByRole("button", { name: "Roll back", exact: true }).waitFor();
    t.check(
      "a reviewed update keeps the title and replaces the standard tasks",
      (await b.page.getByLabel("Title", { exact: true }).inputValue()) === "Balcony garden" &&
        (await b.page.getByLabel("List items, one per line").inputValue()).includes("Pull weeds")
    );
    await b.click("Roll back");
    await confirm.getByRole("button", { name: "Roll back", exact: true }).click();
    await b.page.getByRole("button", { name: "Update", exact: true }).waitFor();
    t.check(
      "rollback restores the original steps",
      (await b.page.getByLabel("List items, one per line").inputValue()).includes("Water if needed")
    );
    await a.go("installed");
    t.check("the first home kept its own label", await a.page.getByText("My private basil pots", { exact: true }).isVisible());
  } finally {
    for (const child of children.reverse())
      if (child.exitCode === null && !child.signalCode) {
        const stopped = once(child, "exit");
        child.kill();
        await stopped;
      }
  }
});
