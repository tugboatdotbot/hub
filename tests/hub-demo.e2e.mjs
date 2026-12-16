// Follow “Try a shared task” in the README with a disposable home and its sample phone.
import assert from "node:assert/strict";
import { demo } from "../tools/hub-demo.mjs";
import { browserLaunch, freePort, playwright } from "./harness.mjs";

const home = await demo({ hostPort: await freePort(), phonePort: await freePort() });
let browser;
try {
  browser = await playwright().chromium.launch(browserLaunch());
  const page = await browser.newPage({ viewport: { width: 1100, height: 920 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const text = "Pack the green towel";
  async function openTasks() {
    await page.getByRole("button", { name: "Today", exact: true }).click();
    await page.getByRole("button", { name: /^Shared tasks/ }).click();
  }

  await page.goto(home.url);
  await openTasks();
  await page.getByRole("link", { name: /Try Lee’s phone/ }).click();
  const task = page.locator("#tasks .task").filter({ hasText: text });
  await task.getByRole("button", { name: "I’ll do it" }).click();
  await task.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByText(/^Recently finished/).waitFor();

  await page.getByRole("link", { name: /Household screen/ }).click();
  await openTasks();
  await page.getByText(/^Recently finished/).click();
  await page.locator("#history").getByText(text, { exact: true }).waitFor();
  assert.equal(await task.count(), 0);
  assert.deepEqual(errors, []);
  console.log("1 of 1 checks passed. The task finished on Lee’s phone appears in the household history.");
} finally {
  home.close();
  await browser?.close();
}
