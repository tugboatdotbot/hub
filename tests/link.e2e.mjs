import { runCheck } from "./harness.mjs";

await runCheck({ id: "link" }, async (t) => {
  await t.openWall();
  const ctx = await t.newContext();
  const pc = await ctx.newPage();
  const page = t.brain.url + "shell/pair.html";
  const art = "**/scene/meadow/tablet/meadow2.html";
  await pc.route(art, r => r.fulfill({ status: 404 }));
  await pc.goto(page + "?picture=tablet");
  await pc.locator("meadow-qr").waitFor();
  t.check("without a tablet build its shortcut offers the saved picture",
    await pc.inputValue("#picture") === "photo" && !(await pc.locator("#picture option[value=tablet]").count()));
  await pc.unroute(art);
  await pc.route(art, r => r.fulfill({ status: 200 }));
  await pc.goto(page);
  const code = pc.locator("meadow-qr");
  await code.locator("svg").waitFor({ timeout: 6000 });
  const link = new URL(await code.getAttribute("text"));
  t.check("the shortcut shows this brain’s tablet code", link.pathname === "/wall" && link.hash === "#" + (await t.state()).phone.code);
  for (const value of ["tablet", "photo", ""]) {
    await pc.selectOption("#picture", value);
    const selected = new URL(await code.getAttribute("text"));
    const expected = link.origin + "/wall" + (value ? "?picture=" + value : "");
    t.check("QR and manual address agree for " + (value || "standard") + " without changing the code",
      selected.href === expected + link.hash && await pc.locator("#manual b").first().innerText() === expected);
  }
  await pc.goto(page + "?picture=tablet&check=1&ignore=anything");
  await code.waitFor();
  t.check("the overnight shortcut passes just the picture and counter options",
    new URL(await code.getAttribute("text")).search === "?picture=tablet&check=1");
  await pc.goto(page);
  await code.waitFor();
  await pc.selectOption("#picture", "");
  link.host = new URL(t.brain.phoneUrl).host;
  const tablet = await (await t.newContext()).newPage();
  await tablet.goto(link.href);
  await tablet.waitForFunction(() => window.__shell?.state(), null, { timeout: 8000 });
  await code.waitFor({ state: "detached", timeout: 5000 });
  t.check("the shortcut clears on use", !(await pc.innerText("#manual")) && await pc.locator("#options").isHidden());
  await t.call("lock.setPin", { pin: "4821" });
  await pc.reload();
  await pc.getByText(/The wall has a PIN/).waitFor({ timeout: 5000 });
  t.check("a PIN-protected wall never shows a code here", !(await code.count()));
});
