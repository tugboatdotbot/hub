// Exercise the real PC catalog and library client. Only fixture data may
// reach a browser request. No provider, live account or public endpoint.
import { runCheck } from "./harness.mjs";

await runCheck({ id: "catalog-public", shots: "previews/v0.2/catalog-public", brain: { lan: false, weather: false } }, async t => {
  const ctx = await t.newContext({ viewport: { width: 1280, height: 850 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(7000);
  await page.addInitScript(() => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    window.timeouts = [];
    AbortSignal.timeout = ms => { window.timeouts.push(ms); return timeout(ms); };
  });
  page.on("pageerror", e => t.errors.push(e.message));
  const calls = [], external = [], previews = [];
  const now = Date.now();
  const idea = "  Chicago beach wind speed  ";
  const choices = ["Harbor Beach", "North Beach", "West Beach"].map((place, i) => ({
    token: "private-choice-" + i, title: "Wind speed · " + place, publisher: "City of Chicago",
    source: "Beach weather stations", url: "https://data.example.invalid/weather/" + i,
    checkedAt: now, observedAt: now - (i + 1) * 60000, refreshMinutes: 15, expiresAt: now + 600000,
    lines: [{ name: "Wind speed", value: (7 + i) + " mph" }, { name: "Station", value: place }]
  }));
  const state = { publicData: true, provider: "Offline templates", chatGptSetup: true, items: [], feeds: [], queue: [], autoShare: true };
  const id = "public-wind-2";
  let login = "ready", paired = false, search = "ok", rejectInstall = true, pending;
  const count = method => calls.filter(c => c.action === method).length;
  const answer = (route, result) => route.fulfill({ json: { ok: true, result } });
  const refuse = (route, error, code) => route.fulfill({ status: 400, json: { ok: false, error, code } });
  await ctx.route("**/*", async r => {
    if (!r.request().url().startsWith(t.brain.url)) { external.push(r.request().url()); return r.abort(); }
    return r.continue();
  });
  await page.route("**/catalog", async r => {
    if (!paired) return r.continue();
    const response = await r.fetch();
    await r.fulfill({ response, body: (await response.text()).replace(/window\.MEADOW_TOKEN = [^;]+;/, "window.MEADOW_PHONE = true;") });
  });
  await page.route("**/catalog-preview", r => {
    previews.push(r.request().url());
    return r.fulfill({ contentType: "text/html", body: "<title>Template preview</title>" });
  });
  await page.route("**/api/library", async r => {
    const call = r.request().postDataJSON(), { action, params } = call;
    calls.push(call);
    switch (action) {
      case "list": return answer(r, state);
      case "chatGptSetup": {
        const enabled = login === "ready" && params.enabled !== false;
        state.provider = enabled ? "Cloud · ChatGPT via Codex on this PC" : "Offline templates";
        return answer(r, { status: enabled ? "ready" : params.enabled === false ? "off" : login, enabled, provider: state.provider });
      }
      case "starter": return answer(r, { similar: [], checks: [], item: {
        id: "count", kind: "applet", title: "Cups of tea", recipe: { tool: "count", when: "manual", feeds: [] },
        config: { title: "Cups of tea" }, editable: true, version: 1, permissions: [], requires: []
      } });
      case "draft": return refuse(r, "This idea needs a different source.", "unsupported-idea");
      case "publicSearch":
        if (pending) await pending;
        if (search === "fail") return refuse(r, "Choose a public topic and city.");
        if (search === "empty") return answer(r, { choices: [] });
        if (search === "bad") return answer(r, { choices: [{ ...choices[0], token: "", lines: [] }] });
        if (search === "tide") return answer(r, { choices: [{
          token: "tidal-prediction", title: "Boston low tide", source: "Tide predictions", publisher: "Example tides",
          url: "https://data.example.invalid/boston", checkedAt: now, expiresAt: now + 600000, refreshMinutes: 15,
          lines: [{ name: "Next low tide", value: "Dec 19, 6:31 AM EST · 1.95 ft MLLW" }]
        }] });
        return answer(r, { choices });
      case "publicInstall": {
        if (rejectInstall) return refuse(r, "Check the source and try again.");
        const { source, publisher, url, lines, checkedAt, refreshMinutes } = choices.find(c => c.token === params.token);
        state.items = [{
          id, installed: true, enabled: true, edit: "edition-a", kind: "applet", category: "Public data", title: params.title,
          description: source, author: publisher, version: 1, editable: false, shareable: false, config: { title: params.title },
          recipe: { tool: "brief", when: "manual", feeds: [] }, requires: [], permissions: [],
          publicSource: { publisher, title: source, url, checkedAt, status: "fresh", lines, refreshMinutes, expiresAt: now + 1800000 }
        }];
        return answer(r, { ...state, added: id });
      }
      case "enable": state.items[0].enabled = params.enabled; return answer(r, state);
      case "remove": state.items = []; return answer(r, state);
      default: t.errors.push(action); return refuse(r, "Unexpected call");
    }
  });
  const create = t.brain.url + "catalog#create";
  const button = name => page.getByRole("button", { name, exact: true });
  const link = name => page.getByRole("link", { name, exact: true });
  const searchButton = button("Find public data"), install = button("Install widget");
  const prompt = page.getByLabel("Describe your idea", { exact: true });
  const name = page.getByLabel("Widget name", { exact: true });
  const result = page.locator(".public-reading"), options = page.locator(".public-option");
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const idle = () => page.locator("main[aria-busy]").waitFor({ state: "hidden" });
  const noExport = async () => !await button("Submit for review").count() && !await button("Export recipe").count();
  await page.goto(create);
  await prompt.fill(idea);
  const privacy = await page.locator("#search-privacy").innerText();
  t.check("a ready PC explains what leaves before the click, with no search or model call",
    /public topic.*city.*AI sees.*search terms.*chat history.*home.*private location/.test(privacy) &&
    await searchButton.isVisible() && calls.every(c => ["list","chatGptSetup"].includes(c.action)));
  await t.shot("create", page);
  await button("Create with ChatGPT").click();
  await button("Edit idea").waitFor();
  t.check("unsupported drafts offer discovery without silently searching",
    count("draft") === 1 && !count("publicSearch") && await prompt.inputValue() === idea &&
    (await page.getByRole("alert").innerText()).includes("Find public data"));
  await button("Counter Count cups of tea").click();
  await page.getByLabel("Title", { exact: true }).fill("Keep this draft");
  await link("Back to creator").click();
  await searchButton.waitFor();
  const frames = previews.length;
  for (search of ["fail", "empty", "bad"]) {
    await searchButton.click();
    await button("Edit idea").click();
    t.check(search + " search leaves the exact request editable and installs nothing",
      await prompt.inputValue() === idea && await prompt.evaluate(n => n === document.activeElement && !n.readOnly) &&
      !await install.count() && !count("publicInstall") && !await page.locator("iframe").count());
    await prompt.fill(idea);
  }
  search = "ok";
  choices[2].lines[1].value = "<img src=https://example.invalid/pixel>";
  await searchButton.click();
  await result.waitFor();
  const snapshot = await result.innerText();
  t.check("search sends only the trimmed idea, and the top match has two live readings, provenance and timestamps",
    JSON.stringify(calls.at(-1)) === JSON.stringify({ action: "publicSearch", params: { prompt: idea.trim() } }) &&
    await options.count() === 3 && await name.inputValue() === choices[0].title && snapshot.includes("7 mph") &&
    snapshot.includes("Station") && snapshot.includes(choices[0].publisher) && snapshot.includes(choices[0].url) &&
    /Observed/.test(snapshot) && /Checked/.test(snapshot) && /15 minutes without AI/.test(snapshot) && !await page.locator("iframe").count());
  const beforeSelect = calls.length;
  const labels = await options.allTextContents();
  t.check("station names distinguish results from one dataset", choices.every((c, i) => labels[i].includes(c.title)));
  const timeouts = await page.evaluate(() => window.timeouts);
  t.check("only public searches use the longer timeout", timeouts.filter(ms => ms === 105000).length === count("publicSearch") &&
    timeouts.filter(ms => ms === 95000).length === count("draft") && timeouts.includes(55000));
  await name.fill("Harbor breeze");
  await options.nth(2).click();
  t.check("alternative data stays inert", (await result.textContent()).includes("<img") && !await result.locator("img,a").count());
  await options.first().click();
  t.check("comparing matches preserves each title without new requests", await name.inputValue() === "Harbor breeze" && calls.length === beforeSelect);
  await options.nth(1).click();
  await name.fill("North shore wind");
  await name.press("Enter");
  t.check("renaming and Enter do not install", !count("publicInstall") && await name.getAttribute("maxlength") === "60");
  await t.shot("review", page);
  await page.setViewportSize({ width: 340, height: 740 });
  t.check("review fits a narrow display", await fits());
  await t.shot("narrow", page);
  await name.fill("   ");
  await install.click();
  t.check("blank titles never reach the API", !count("publicInstall"));
  await name.fill("North shore wind");
  await install.click();
  await page.getByRole("alert").waitFor();
  t.check("a failed install preserves the chosen source and title",
    await name.inputValue() === "North shore wind" && (await result.innerText()).includes(choices[1].source));
  await link("Edit idea").click();
  await link("Resume public preview").click();
  t.check("the same preview resumes with no query in the address", await name.inputValue() === "North shore wind" &&
    page.url() === t.brain.url + "catalog#public" && count("publicSearch") === 4);
  rejectInstall = false;
  await install.click();
  await page.waitForURL("**#installed");
  t.check("install sends only the selected token and name, and links to that exact widget",
    JSON.stringify(calls.at(-1)) === JSON.stringify({ action: "publicInstall", params: { token: choices[1].token, title: "North shore wind" } }) &&
    await link("Find in Widgets").getAttribute("href") === "/hub#widget=" + id &&
    !await link("Open now").count() && (await page.locator(".open-added").innerText()).includes("More → Access"));
  t.check("Find in Widgets protects the separate edited draft in its original tab", await link("Find in Widgets").evaluate(a => {
    a.addEventListener("click", e => e.preventDefault(), { once: true });
    a.click();
    return a.target === "_blank" && a.rel === "noopener";
  }));
  const modelCalls = calls.filter(c => ["draft","publicSearch"].includes(c.action)).length;
  await page.locator(".item").filter({ hasText: "North shore wind" }).click();
  await result.waitFor();
  t.check("installed public data has its own readings rather than a sample, recipe or community controls",
    await fits() && await noExport() && !await page.locator("iframe,.revision").count() && !await button("Save changes").count() &&
    (await result.innerText()).includes("8 mph") && await link("Find in Widgets").isVisible() && !await link("Open now").count());
  await page.setViewportSize({ width: 1280, height: 850 });
  await t.shot("installed", page);
  const source = state.items[0].publicSource;
  await page.clock.install({ time: now });
  source.expiresAt = now + 60000;
  await button("Check status").click();
  await idle();
  const beforeExpiry = calls.length;
  await page.clock.fastForward(65000);
  await result.getByText("Out of date").waitFor();
  t.check("an installed reading expires on an open page without a request",
    !(await result.innerText()).includes("8 mph") && calls.length === beforeExpiry);
  delete source.expiresAt;
  source.status = "stale";
  await button("Check status").click();
  await result.getByText("Out of date").waitFor();
  t.check("stale readings hide values and keep their check time", (await result.innerText()).includes("Checked") &&
    !(await result.innerText()).includes("8 mph"));
  source.status = "unavailable";
  source.checkedAt = null;
  await button("Check status").click();
  await result.getByText("Unavailable").waitFor();
  t.check("an unavailable reading hides old values", !(await result.innerText()).includes("8 mph"));
  await button("Disable").click();
  await button("Enable").waitFor();
  t.check("disabled public widgets offer no open action", !await link("Find in Widgets").count() && !await link("Open now").count());
  await button("Enable").click();
  await button("Remove").click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await page.waitForURL("**#installed");
  t.check("management uses checked editions with no AI, sample frames, downloads or export",
    !state.items.length && calls.filter(c => ["enable","remove"].includes(c.action)).every(c => c.params.expected === "edition-a") &&
    modelCalls === calls.filter(c => ["draft","publicSearch"].includes(c.action)).length && frames === previews.length && !external.length);
  await page.goto(create);
  await link("Resume draft · Keep this draft").click();
  t.check("the edited template survives an unrelated public search and install",
    await page.getByLabel("Title", { exact: true }).inputValue() === "Keep this draft");
  await link("Back to creator").click();
  await prompt.fill("Next low tide in Boston");
  let release;
  pending = new Promise(resolve => { release = resolve; });
  await searchButton.click();
  await page.locator("main[aria-busy]").waitFor();
  await link("Installed").click();
  release();
  await idle();
  t.check("a late search cannot replace another page", page.url().endsWith("#installed") && !await install.count());
  login = "signed-out";
  await page.reload();
  await page.goto(create);
  await button("Check again").waitFor();
  t.check("no search while signed out", !await searchButton.count());
  login = "ready";
  await button("Check again").click();
  await searchButton.waitFor();
  await button("Turn off ChatGPT").click();
  await button("Use ChatGPT").waitFor();
  t.check("turning off ChatGPT also removes discovery", !await searchButton.count());
  state.publicData = false;
  state.chatGptSetup = false;
  state.provider = "Local model · fictional";
  await page.reload();
  await prompt.waitFor();
  t.check("configured AI alone does not enable discovery", !await searchButton.count());
  state.publicData = true;
  await page.reload();
  await prompt.fill(idea);
  choices[0].expiresAt = now + 120000;
  await searchButton.click();
  await name.fill("Keep my title");
  const beforeTimeout = calls.length;
  await page.clock.fastForward(70000);
  t.check("expiry blocks install, hides both copies of the reading and preserves the focused edit",
    await install.isDisabled() && await name.inputValue() === "Keep my title" && await name.evaluate(n => n === document.activeElement) &&
    !((await page.locator("main").innerText()).includes("7 mph")) && calls.length === beforeTimeout);
  await options.nth(1).click();
  t.check("a second unexpired station stays usable", await install.isEnabled() && (await result.innerText()).includes("8 mph"));
  await link("Edit idea").click();
  await page.setViewportSize({ width: 340, height: 740 });
  search = "tide";
  await prompt.fill("Next low tide in Boston");
  await searchButton.click();
  await result.waitFor();
  t.check("a single prediction fits without an empty chooser or implied observation",
    await fits() && !await options.count() && await name.inputValue() === "Boston low tide" &&
    (await result.innerText()).includes("1.95 ft MLLW") && !(await result.innerText()).includes("Observed"));
  paired = true;
  await link("Edit idea").click();
  await page.reload();
  await prompt.waitFor();
  t.check("a remote screen cannot search even with a mistaken capability", !await searchButton.count() && await page.evaluate(() => window.MEADOW_PHONE));
  t.check("no errors or external navigation", !t.errors.length && !external.length, t.errors.join(" "));
});
