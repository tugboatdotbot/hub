// Applet catalog. Each page is addressable, but prompts, imports and draft
// edits stay in memory. The brain owns validation, access and all persistence.
import { request } from "/shell/library-api.js";
import { icon, tile, valley } from "./catalog-art.js";
import { displayTime, repeatDays, placement, pinHint } from "./hub-placement.js";

const $ = (id) => document.getElementById(id);
const main = $("content"), sheet = $("sheet");
const types = { applet: "Applet", card: "Card", slide: "Slide", scene: "Scene", automation: "Automation", collection: "Collection", feed: "Source" };
const pages = { browse: "Browse", installed: "Installed", sources: "Sources", sharing: "Sharing", create: "your idea", import: "Import" };
const status = { fresh: "Up to date", missing: "Unavailable", stale: "Out of date", error: "Couldn’t refresh", sample: "Sample data" };
const reviewState = { pending: "Pending review", approved: "Approved", rejected: "Declined", sent: "Sent for review" };
const filters = () => ({ search: "", kind: "", category: "" });
const choices = { browse: filters(), installed: filters() };
let data, draft, discovery, busy = false, noticeTimer, route = "", promptText = "", jsonText = "";
let origin = "browse", lastCard, draftSource, draftInput, scroll = 0, view = 0;

// Never interpret item, prompt or bundle text as markup.
function el(tag, cls = "", ...children) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}
function attr(node, values) {
  for (const [key, value] of Object.entries(values)) node.setAttribute(key, String(value));
  return node;
}
const text = (s, cls = "muted") => el("p", cls, s);
const eyebrow = (s) => el("div", "eyebrow", s);
const label = (name, field) => el("label", "field", el("span", "", name), field);
const badge = (s, style = "") => el("span", "badge " + style, s);
function button(name, go, glyph, cls = "") {
  const b = el("button", cls, glyph && icon(glyph), name);
  b.type = "button";
  b.onclick = () => { if (!busy) go(b); };
  return b;
}
const action = (name, go, glyph) => button(name, go, glyph, "primary");
const link = (name, target, glyph, cls = "") => attr(el("a", "button " + cls, glyph && icon(glyph), name), { href: "#" + target });
const back = (page) => link("Back to " + pages[page], page, "back", "plain backlink");
const find = (id) => data.items.find((item) => item.id === id);
const itemLink = (item) => "item/" + encodeURIComponent(item.id);
const providerName = () => window.MEADOW_PHONE && data.provider?.includes("ChatGPT via Codex") ? "Offline templates" : (data.provider || "Offline templates");
const publicPC = () => data.publicData === true && !window.MEADOW_PHONE;
const createLabel = "Create an applet";
const missing = (f) => !f || ["missing", "stale", "error"].includes(f.status);
function sourcesFor(item) {
  return (item.requires ?? []).map((id) => data.feeds.find((f) => f.id === id) ?? { id, name: id, status: "missing" });
}
function error(message) {
  const box = $("error");
  box.hidden = !message;
  if (message) box.replaceChildren(icon("info"), el("span", "", message),
    attr(button("", () => error(""), "close", "plain"), { "aria-label": "Dismiss error" }));
}
function notice(message = "") {
  clearTimeout(noticeTimer);
  $("notice").textContent = message;
  if (message) noticeTimer = setTimeout(() => notice(), 3800);
}

// A PIN pad from library-api must be able to appear above the page. Close
// confirmation dialogs before starting any request.
async function run(message, work) {
  if (busy) return;
  error("");
  notice();
  busy = true;
  const start = view;
  const fields = [...main.querySelectorAll("textarea, input:not([type=search])")].filter(field => !field.readOnly);
  for (const field of fields) field.readOnly = true;
  main.setAttribute("aria-busy", "true");
  $("progress").textContent = message;
  const timer = setTimeout(() => { $("progress").hidden = false; }, 250);
  try { await work(() => start === view); } catch (e) { error(e.message || "Couldn’t reach Meadow. Try again."); }
  finally {
    busy = false;
    for (const field of fields) field.readOnly = false;
    clearTimeout(timer);
    $("progress").hidden = true;
    main.removeAttribute("aria-busy");
  }
}

function dialog(title, content, go, cancel = "Cancel", danger = false) {
  const close = () => sheet.close();
  const actions = el("div", "actions", button(cancel, close));
  sheet.replaceChildren(
    el("div", "dialog-top", attr(el("h2", "", title), { id: "sheet-heading" }),
      attr(button("", close, "close", "plain"), { "aria-label": "Close" })),
    el("div", "dialog-content", content), actions);
  sheet.showModal();
  if (go) actions.append(button(go.label, () => { close(); go.confirm(); }, null, danger ? "danger" : "primary"));
  actions.firstChild.focus();
  return actions;
}

function change(method, params, message, destination) {
  const start = route;
  const installing = method === "install" || method === "publicInstall";
  const focused = document.activeElement?.textContent;
  return run("Saving changes…", async () => {
    // Another screen may have changed or removed the item since we opened it.
    const item = find(params.id);
    if (item?.edit && ["configure","enable","update","rollback","remove","submit"].includes(method)) {
      params = { ...params, expected: item.edit };
      if (method === "update") params.version = item.nextVersion;
    }
    data = received(await request(method, params));
    if (installing) {
      choices.installed = filters();
      if (method === "publicInstall") {
        if (promptText === discovery?.prompt) promptText = "";
        discovery = null;
      } else if (start === "draft") {
        // Installing a template must not discard a separate idea or import.
        if (draftInput === promptText && draftSource === "create") promptText = "";
        if (draftInput === jsonText && draftSource === "import") jsonText = "";
        draft = draftInput = null;
      }
    }
    if (route === start && destination && destination !== route) {
      history.replaceState(null, "", "#" + destination);
      render();
    } else {
      const y = window.scrollY;
      render(false);
      window.scrollTo(0, y);
      const node = [...main.querySelectorAll("button")].find((b) => b.textContent === focused && !b.disabled)
        ?? main.querySelector(".manage button, .contributions button");
      (node ?? main).focus({ preventScroll: true });
    }
    if (!installing || !main.querySelector(".open-added")) notice(message);
  });
}

function hero() {
  return el("section", "hero", valley(),
    el("div", "hero-copy", el("h1", "", "Applet catalog"),
      text("Find something for your home or make your own."),
      el("div", "actions", link(createLabel, "create", "spark", "primary"), link("Import", "import", "import", "secondary"))));
}

function itemCard(item, installedOnly) {
  const detail = [types[item.kind], item.category].filter(Boolean).join(" · ");
  const state = item.update ? badge("Update", "gold") : item.installed && !item.enabled ? badge("Off") :
    item.installed && !installedOnly ? badge("Installed") : null;
  const info = sourcesFor(item).filter(missing);
  const byline = item.author === "Community" ? detail + " · Community" : detail;
  const card = attr(el("a", "item", el("div", "row", tile(item),
    el("div", "grow", el("h3", "", item.title), el("span", "meta", byline)), icon("next")),
    text(item.description, "description"),
    (state || info.length > 0) && el("div", "flags", state, info.map((f) => badge(f.name + " · " + status[f.status], "gold")))),
    { href: "#" + itemLink(item) });
  card.onclick = () => { lastCard = item.id; scroll = window.scrollY; };
  return card;
}

function select(name, options, value, onChange) {
  const node = attr(el("select"), { "aria-label": name });
  for (const [id, title] of options) node.add(new Option(title, id));
  node.value = value;
  node.onchange = () => onChange(node.value);
  return el("div", "select", node, icon("down"));
}

function openHere(id, style = "primary") {
  return attr(el("a", "button " + style, icon("next"), "Open now"), {href:"/?library=" + encodeURIComponent(id)});
}
function inWidgets(id) {
  return attr(el("a", "button primary", "Find in Widgets", icon("next")), {href:"/hub#widget=" + encodeURIComponent(id)});
}
function afterInstall(item, config) {
  if (item.publicSource) return "Use More → Access on the home PC to show this widget on a linked screen.";
  const plan = placement(item.recipe ?? {}, config);
  if (!plan) return "Open it on the home PC in Today → Widgets.";
  const schedule = item.recipe.when === "manual" ? "" : plan.label + " · ";
  return schedule + plan.detail;
}
function installedWidget(item) {
  const pc = !window.MEADOW_PHONE;
  const title = attr(el("h2", "", item.title), { tabindex: -1 });
  const plan = !item.publicSource && placement(item.recipe ?? {}, item.config);
  const detail = el("div", "grow",
    el("div", "check", icon("check"), pc ? "Ready in Today → Widgets" : "Ready on the home PC"),
    title, text(afterInstall(item, item.config)),
    plan && item.recipe.when !== "manual" && text(pinHint, "meta"));
  // Follow the returned installation ID. A second copy of the same recipe
  // can have the same title but a different list, schedule and progress.
  return el("section", "open-added", tile(item), detail,
    pc && el("div", "actions", inWidgets(item.id), !item.publicSource && openHere(item.id, "secondary")));
}

function library(installed) {
  origin = installed ? "installed" : "browse";
  const q = choices[origin];
  const items = data.items.filter((i) => i.kind !== "feed" && (!installed || i.installed));
  const results = el("div", "results");
  const summary = attr(el("span", "sr"), { role: "status" });
  const search = attr(el("input"), { type: "search", placeholder: installed ? "Search installed items" : "Search the catalog", "aria-label": "Search catalog" });
  search.value = q.search;
  search.oninput = () => { q.search = search.value; showItems(); };
  const options = (key, name, choices) => {
    if (!choices.some(([v]) => v === q[key])) q[key] = "";
    return select(name, [["", name], ...choices], q[key], (v) => { q[key] = v; showItems(); });
  };
  const kinds = options("kind", "All types", Object.entries(types).filter(([k]) => items.some((i) => i.kind === k)));
  const categories = options("category", "All categories",
    [...new Set(items.map((i) => i.category).filter(Boolean))].sort().map((v) => [v, v]));
  const reset = button("Clear filters", () => {
    Object.assign(q, filters());
    search.value = "";
    for (const x of [categories, kinds]) x.firstChild.value = "";
    search.focus();
    showItems();
  }, "close", "plain");
  const tools = el("div", "tools", el("div", "search", icon("search"), search), kinds, categories);
  function showItems() {
    const tokens = q.search.toLowerCase().trim().split(/\s+/);
    const matches = items.filter((i) => {
      const str = [i.title, i.description, i.author, types[i.kind], i.category, i.publicSource?.publisher, i.publicSource?.title].join(" ").toLowerCase();
      return (!q.kind || q.kind === i.kind) && (!q.category || q.category === i.category) && tokens.every((w) => str.includes(w));
    });
    const filtering = q.search.trim() || q.kind || q.category;
    summary.textContent = matches.length === 1 ? "1 result" : matches.length + " results";
    results.replaceChildren();
    const group = (title, list) => {
      if (!list.length) return;
      results.append(el("section", "group",
        el("div", "group-head", el("h2", "", title, el("span", "count", list.length)), filtering && reset),
        el("div", "grid", list.map((i) => itemCard(i, installed)))));
    };
    if (!matches.length) {
      results.append(el("div", "empty", icon("search"), el("h2", "", filtering ? "No matches" : "Nothing here yet"),
        filtering ? text("Try another search or clear your filters.") : text("Create a draft or import a Meadow recipe."),
        filtering ? reset : link(createLabel, "create", "spark")));
    } else if (filtering) group("Results", matches);
    else if (installed) {
      group("Updates available", matches.filter((i) => i.update));
      group("Added to your home", matches.filter((i) => !i.update && !i.builtin));
      group("Built into Hub", matches.filter((i) => !i.update && i.builtin));
    } else {
      group("Explore", matches.filter((i) => !i.installed));
      group("Already installed", matches.filter((i) => i.installed));
    }
  }
  main.append(installed
    ? el("div", "intro", el("h1", "", "Installed"), text("Manage what’s available in Today and on the wall."))
    : hero(), tools, summary, results);
  const added = installed && data.added && find(data.added);
  if (added?.enabled && added.installed) main.firstChild.append(installedWidget(added));
  showItems();
  if (!installed && (data.canBrowse || data.remote)) main.append(el("div", "actions end",
    button("Refresh community catalog", () => change("refresh", {}, "Community catalog refreshed."), "refresh")));
}

// A catalog is a snapshot. Expire a value on screen even if Wi-Fi drops.
function received(next) {
  for (const f of next.feeds) if (Number.isFinite(f.validFor)) f.until = Date.now() + f.validFor;
  return next;
}
function sourceRow(f) {
  const when = f.asOf == null ? "" : new Date(f.asOf).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const row = el("div", "source", el("div", "spread", el("strong", "", f.name), badge(status[f.status] ?? f.status, missing(f) ? "gold" : "green")),
    f.summary && text(f.summary), when && text("Last reading · " + when, "meta"));
  if (f.until) setTimeout(() => {
    if (!row.isConnected) return;
    row.replaceChildren(el("div", "spread", el("strong", "", f.name), badge("Refresh needed", "gold")),
      text("Check Sources for a new reading."));
  }, Math.max(0, f.until - Date.now()));
  return row;
}

function sources() {
  const feeds = [...data.feeds];
  for (const item of data.items) {
    if (item.kind !== "feed" || feeds.some((f) => f.id === item.id || f.name === item.title)) continue;
    if (!sourcesFor(item).some((f) => feeds.some((known) => known.id === f.id))) {
      feeds.push({ id: item.id, name: item.title, summary: item.description, status: "missing" });
    }
  }
  main.append(el("div", "narrow", el("div", "intro", el("h1", "", "Sources"),
    text("Check what your wall can use and when each source last updated."),
    button("Refresh readings", () => change("list", {}, "Source status updated."), "refresh", "plain")),
    el("div", "panel", feeds.length ? feeds.map(sourceRow) : text("No sources are available yet.")),
    attr(el("a", "button quiet", "Open settings", icon("arrow")), { href: "/settings" })));
}

// The server selects a fixed plan from this ID. The examples are display text only.
const starters = [
  ["checklist", "Checklist", "Make a checklist with keys and wallet", "list"],
  ["reminder", "Daily reminder", "Remind me to stretch at 4 pm", "clock"],
  ["counter", "Counter", "Count cups of tea", "star"],
  ["plants", "Plant care", "Check the soil and water plants", "garden"],
  ["morning", "Morning briefing", "See the event count and forecast", "sun"],
  ["windows", "Window check", "Good time to open the windows?", "window"],
];
function replacingDraft(proceed) {
  const edited = draft?.edits && JSON.stringify(draft.edits) !== JSON.stringify(draft.item.config);
  if (!edited && !draft?.previous && !draft?.followUp?.trim() && !draft?.pasted?.trim()) return proceed();
  dialog("Replace your edited draft?", text("Starting a new draft will discard the changes to “" +
    (draft.edits?.title || draft.item.title) + "”. Nothing has been installed."),
    { label: "Replace draft", confirm: proceed }, "Keep draft", true);
}
function chatInstructions() {
  void run("Getting the recipe format…", async (current) => {
    const brief = await request("brief");
    if (!current()) return;
    const box = attr(el("textarea"), { rows: 5, readonly: "", "aria-label": "Instructions for an AI chat" });
    box.value = brief;
    const status = attr(text("The instructions contain no household data or typed idea."), { role: "status" });
    const controls = dialog("Use an AI chat", [
      text("Copy the instructions into a chat you trust. Add your idea there without personal details."),
      box, status, text("Paste the JSON answer into Import to review it. Recipes can only use Hub’s built-in tools and data sources.")
    ], null, "Done");
    controls.append(button("Copy instructions", async () => {
      try {
        await navigator.clipboard.writeText(brief);
        status.textContent = "Copied. Add your idea at the end in your chat.";
      } catch {
        box.focus();
        box.select();
        status.textContent = "Instructions selected. Use Copy on this device.";
      }
    }, null, "primary"), link("Import", "import", "import", "secondary"));
    controls.lastChild.addEventListener("click", () => sheet.close());
  });
}
import { dictation, takeIdea } from "/shell/hub-voice.js";

// Readiness never sends a prompt. Keep the template buttons usable while a
// PC checks its CLI. A late reply cannot replace a different page or draft.
function ideaPanel() {
  const box = el("section", "panel compose ai-panel");
  const heading = attr(el("h2", "", "Create with AI"), { id: "ai-heading" });
  box.setAttribute("aria-labelledby", heading.id);
  const state = attr(el("div", "provider"), { role: "status", tabindex: -1 });
  const content = el("div", "ai-content");
  box.append(heading, state, content);
  const canCheck = data.chatGptSetup && !window.MEADOW_PHONE;
  const messages = {
    missing: "Hub couldn’t find Codex on this PC. Ask whoever set up Hub to install the Codex CLI and sign in with ChatGPT. Then check again.",
    "signed-out": "Open Codex on this PC and sign in with ChatGPT. Then check again here.",
    "api-key": "Codex is using an API key. Sign in with ChatGPT in Codex to use your plan here.",
    unavailable: "Hub couldn’t check the Codex sign-in. Make sure Codex opens on this PC, then check again.",
    off: "Choose Use ChatGPT to check sign-in and turn it back on for applets.",
    disconnected: "Reconnect this PC to the internet, then check again. Templates work offline.",
  };
  function say(message, glyph = "info") {
    state.replaceChildren(icon(glyph), el("span", "", message));
  }
  async function check(params, focus = true) {
    const initial = view;
    say("Checking ChatGPT on this PC…", "refresh");
    content.replaceChildren(text("Only the local Codex sign-in is checked. No idea is sent.", "prompt-note"));
    let result;
    try { result = await request("chatGptSetup", params); }
    catch { result = { status: "unavailable", provider: "Offline templates" }; }
    if (view !== initial || !box.isConnected) return;
    data.provider = result.provider;
    show(result.enabled && navigator.onLine === false ? "disconnected" : result.status);
    if (focus) state.focus({ preventScroll: true });
  }
  function show(status) {
    const provider = providerName();
    const chatgpt = provider.includes("ChatGPT via Codex");
    const ready = !provider.startsWith("Offline") && (!canCheck || status === "ready");
    content.replaceChildren();
    if (ready) {
      say(chatgpt ? "Signed in to ChatGPT on this PC" : "Configured · " + provider, provider.startsWith("Cloud") ? "cloud" : "locked");
    } else {
      const off = status === "off";
      say(off ? "ChatGPT is off" : data.modelIssue ? "AI setup is incomplete"
        : canCheck ? "ChatGPT needs attention" : "AI unavailable here", "locked");
      const reason = canCheck ? messages[status] || messages.unavailable
        : window.MEADOW_PHONE ? "On the home PC, open Today → Widgets → Create with AI. You can edit a template here."
        : data.modelIssue ? "Ask whoever set up Hub to check the AI service address, model name and key on this PC, then restart Hub. Templates still work."
        : "Open your saved home on an online PC and choose Today → Widgets → Create with AI. Templates work here without AI.";
      content.append(text(reason));
      if (canCheck) content.append(button(off ? "Use ChatGPT" : "Check again",
        () => check(off ? { enabled: true } : { open: true }), off ? "spark" : "refresh", "secondary"));
    }
    // Keep a handed-off or edited idea visible even after a failed check.
    // A new empty input belongs only to a ready provider.
    if (ready || promptText) {
      const findPublic = ready && publicPC();
      const field = attr(el("textarea"), {
        rows: findPublic ? 3 : 4, maxlength: 1200, required: "", "aria-describedby": "prompt-note",
        placeholder: "For swim practice on Tuesdays at 4 pm, remind us to pack goggles and a towel. Show sunset too.",
      });
      field.value = promptText;
      const form = el("form", "idea-form");
      const speak = el("button", "secondary");
      const hint = el("p", "prompt-note");
      const controls = el("div", "actions", speak);
      const note = !ready ? "Your idea stays in this tab. Templates start with their own examples."
        : findPublic && chatgpt ? "Both AI actions use your ChatGPT plan through Codex. Leave out private details."
        : chatgpt ? "Create with ChatGPT sends this idea and Hub’s instructions through Codex. It uses your plan’s limits. Leave out private details."
        : provider.startsWith("Cloud") ? "Creating a draft sends this text to your configured cloud AI. Leave out private details."
        : publicPC() ? "Create with AI uses the local model on this PC." : "Your idea is processed locally.";
      form.append(label(ready ? "Describe your idea" : "Your idea", field),
        attr(text(note, "prompt-note"), { id: "prompt-note" }), controls, hint);
      content.append(form);
      dictation(field, speak, hint);
      const submit = action(chatgpt ? "Create with ChatGPT" : "Create with AI", () => {}, "spark");
      const sendLabel = submit.textContent;
      submit.type = "submit";
      if (ready) controls.append(submit);
      const failure = attr(el("div", "callout"), { hidden: "", role: "alert" });
      form.append(failure);
      if (findPublic) {
        const privacy = attr(text("For public data, enter only a public topic and city. AI sees your idea when you search. Public catalogs receive only search terms. Hub leaves out your chat history, home details and private location.", "prompt-note"), { id: "search-privacy" });
        const search = attr(button("Find public data", () => {
          if (!field.value.trim()) {
            field.setCustomValidity("Enter a public topic and city first.");
            field.reportValidity();
            return;
          }
          failure.hidden = true;
          searchPublic(field.value, message => {
            failure.replaceChildren(el("strong", "", "No public preview yet"), text(message),
              button("Edit idea", () => field.focus(), null, "secondary"));
            failure.hidden = false;
            failure.scrollIntoView({ block: "nearest" });
          });
        }, "search", "secondary"), { "aria-describedby": privacy.id });
        controls.before(privacy);
        controls.insertBefore(search, submit);
        form.append(text("For public data, try “Next low tide in Boston”, “Chicago beach wind speed” or “Winnipeg river levels”.", "public-examples prompt-note"));
      }
      field.oninput = () => {
        promptText = field.value;
        field.setCustomValidity("");
        failure.hidden = true;
        error("");
      };
      form.onsubmit = e => {
        e.preventDefault();
        if (busy || !ready) return;
        if (!field.value.trim()) { field.setCustomValidity("Describe your idea first."); field.reportValidity(); return; }
        const params = { prompt: field.value.trim(), via: chatgpt ? "chatgpt" : "ai" };
        replacingDraft(() => {
          failure.hidden = true;
          openDraft("draft", params, err => {
            const reason = err instanceof TypeError || err.name === "TimeoutError"
              ? "Hub didn’t answer. Check that the home PC is running and connected, then try again."
              : err.message || "The AI service is unavailable.";
            const retry = button("Try again", () => form.requestSubmit(submit), "refresh", "secondary");
            retry.setAttribute("aria-description", sendLabel + " using this idea again");
            const recovery = err.code === "unsupported-idea"
              ? button("Edit idea", () => field.focus(), null, "secondary")
              : el("div", "actions", retry, canCheck && button("Check sign-in", () => check({ open:true }), "locked", "plain"));
            failure.replaceChildren(el("strong", "", "No new draft was created"), text(reason), recovery);
            if (findPublic && err.code === "unsupported-idea")
              failure.append(text("For a live reading, choose Find public data above."));
            failure.hidden = false;
            failure.scrollIntoView({ block: "nearest" });
          });
        });
      };
    }
    if (ready && publicPC() && discovery)
      content.append(link("Resume public preview", "public", "next", "quiet"));
    if (ready && canCheck)
      content.append(button("Turn off ChatGPT", () => check({ enabled:false }), "locked", "plain pause-ai"));
  }
  if (canCheck) void check({ open:true }, false);
  else show();
  return box;
}

// Public data is a separate, short-lived proposal. Keep its tokens in this
// tab and leave the ordinary draft (including edits and undo) alone.
function searchPublic(prompt, failed) {
  void run("Finding public data and checking live readings… This can take a minute.", async current => {
    let result;
    try { result = await request("publicSearch", { prompt: prompt.trim() }); }
    catch (e) {
      if (current()) failed(e.name === "TimeoutError" || e instanceof TypeError
        ? "The search didn’t finish. Check your connection and try again."
        : e.message || "The search service is unavailable. Try again later.");
      return;
    }
    if (!current()) return;
    const present = s => typeof s === "string" && s.trim();
    const matches = Array.isArray(result?.choices) ? result.choices.slice(0, 5).filter(c =>
      c && [c.token, c.title, c.publisher, c.source].every(present) && Number.isFinite(c.checkedAt) &&
      Number.isFinite(c.expiresAt) && c.expiresAt > Date.now() &&
      Number.isFinite(c.refreshMinutes) && c.refreshMinutes > 0 && Array.isArray(c.lines) && c.lines.length &&
      c.lines.every(line => present(line?.name) && present(line.value))) : [];
    if (!matches.length) {
      failed("No matching source returned a reading. Try another measurement or city.");
      return;
    }
    discovery = { prompt, matches, selected: 0, names: matches.map(c => c.title.slice(0, 60)) };
    location.hash = "public";
  });
}

// A time-sensitive reading can expire while someone is still comparing
// stations or editing a name. Retire the value in place without a new search.
const expiryTimers = [];
function onExpiry(source, expire) {
  if (!Number.isFinite(source.expiresAt)) return;
  const remaining = source.expiresAt - Date.now();
  if (remaining <= 0) expire();
  else expiryTimers.push(setTimeout(() => onExpiry(source, expire), Math.min(remaining, 2147483647)));
}

function publicReading(source, { enabled = true, preview = false } = {}) {
  const stamp = ms => new Date(ms).toLocaleString(undefined, { month:"short", day:"numeric", hour:"numeric",
    minute:"2-digit", timeZoneName:"short" });
  const { status, refreshMinutes: minutes, checkedAt, observedAt } = source;
  const expired = Number.isFinite(source.expiresAt) && source.expiresAt <= Date.now();
  const current = enabled && !expired && (preview || status === "fresh");
  const state = !enabled ? "Disabled" : expired && preview ? "Expired" : preview ? "Live preview"
    : current ? "Up to date" : status === "stale" || expired ? "Out of date" : "Unavailable";
  const rows = el("dl", "public-values");
  if (current) {
    for (const { name, value } of source.lines) rows.append(el("div", "", el("dt", "", name), el("dd", "", value)));
  }
  const empty = !enabled ? "Enable this widget to resume updates."
    : preview ? "This preview expired. Edit your idea and search again."
    : expired || status === "stale" ? "Choose Check status to look for a newer reading." : "No reading available right now.";
  const cadence = "Refreshes every " + minutes + (minutes === 1 ? " minute" : " minutes") + " without AI.";
  // Treat publisher data and the information URL as plain text, never as a
  // frame, link, request target, or part of the install command.
  const panel = el("section", "panel public-reading",
    el("div", "spread", eyebrow("Public data"), badge(state, current ? "green" : "gold")),
    el("h2", "", source.source ?? source.title), text(source.publisher),
    rows.childElementCount ? rows : text(empty, "callout"),
    el("div", "public-times", text([
      Number.isFinite(observedAt) && !source.lines.some(l=>l.name==="Measured") && "Observed " + stamp(observedAt),
      Number.isFinite(checkedAt) ? "Checked " + stamp(checkedAt) : "No check time available"
    ].filter(Boolean).join(" · "), "meta"), enabled && text((preview ? "After install · " : "") + cadence, "prompt-note")),
    !window.MEADOW_PHONE && source.url && text(source.url, "public-url meta"));
  if (!preview) {
    panel.classList.add("public-installed");
    if (current) onExpiry(source, () => panel.replaceWith(publicReading(source)));
  }
  return panel;
}

function publicPreview() {
  const proposal = discovery;
  const { matches, names } = proposal;
  const details = el("div", "public-details");
  const options = el("section", "public-options", el("h2", "", "Choose a source"));
  let reading, install;
  const buttons = matches.map((match, i) => {
    const b = button("", () => selectSource(i), null, "public-option");
    const summary = el("span", "prompt-note", match.lines[0].name + " · " + match.lines[0].value);
    b.append(el("span", "grow", i === 0 && el("span", "eyebrow", "Best match"),
      el("strong", "", match.title), el("span", "meta", match.publisher), summary), icon("check"));
    onExpiry(match, () => {
      summary.textContent = "Preview expired";
      b.disabled = true;
      if (reading && proposal.selected === i) {
        install.disabled = true;
        reading.replaceWith(publicReading(match, { preview: true }));
      }
    });
    return b;
  });
  options.append(...buttons);
  function selectSource(index) {
    error("");
    proposal.selected = index;
    const match = matches[index];
    buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(i === index)));
    const name = attr(el("input"), { type: "text", maxlength: 60, required: "", autocomplete: "off" });
    name.value = names[index];
    name.oninput = () => {
      names[index] = name.value;
      name.setCustomValidity("");
      error("");
    };
    install = action("Install widget", () => {
      if (Date.now() >= match.expiresAt) return;
      const title = name.value.trim();
      if (!title || title.length > 60) name.setCustomValidity("Enter a widget name up to 60 characters.");
      if (!name.reportValidity()) return;
      void change("publicInstall", { token: match.token, title }, "Installed in Today → Widgets.", "installed");
    }, "add");
    install.disabled = Date.now() >= match.expiresAt;
    reading = publicReading(match, { preview: true });
    details.replaceChildren(reading,
      el("div", "public-install", label("Widget name", name), install),
      text("Find it in Today → Widgets. To show it on a linked screen, use More → Access.", "prompt-note"));
    if (details.getBoundingClientRect().top < 0) details.scrollIntoView({ block: "start" });
  }
  selectSource(proposal.selected);
  main.append(el("div", matches.length > 1 ? "creator public-review" : "narrow public-review", link("Edit idea", "create", "back", "plain backlink"),
    el("div", "intro", el("h1", "", "Review public data"), text(discovery.prompt)),
    matches.length > 1 ? el("div", "compose-grid", details, options) : details));
}

function openDraft(method, params, failed) {
  const progress = method === "import" ? "Checking this recipe…" : method === "starter" ? "Opening the template…"
    : params.via === "chatgpt" ? "Creating with ChatGPT… This can take a minute." : "Creating with AI…";
  void run(progress, async current => {
    let result;
    try { result = await request(method, params); }
    catch (error) {
      if (!current()) return;
      if (!failed) throw error;
      failed(error);
      return;
    }
    if (!current()) return;
    if (result.library) data = received(result.library);
    draft = result;
    draftSource = route;
    draftInput = method === "draft" ? promptText : method === "import" ? jsonText : null;
    location.hash = "draft";
  });
}

function importForm() {
  const form = el("form", "panel compose");
  const field = attr(el("textarea"), { required: "", rows: 7, maxlength: 32768, placeholder:"Paste the JSON from your file or chat" });
  const file = attr(el("input"), { type: "file", accept: ".json,application/json" });
  field.value = jsonText;
  field.oninput = () => {
    jsonText = field.value;
    file.value = "";
    field.setCustomValidity("");
    error("");
  };
  file.onchange = async () => {
    const chosen = file.files[0];
    if (!chosen) return;
    if (chosen.size > 32768) { error("Choose a recipe under 32 KB."); file.value = ""; return; }
    try {
      const contents = await chosen.text();
      if (chosen !== file.files[0] || !field.isConnected || busy) return;
      field.value = jsonText = contents;
      field.setCustomValidity("");
      error("");
    } catch {
      if (chosen === file.files[0] && field.isConnected) error("Couldn’t open this file. Try pasting the recipe instead.");
    }
  };
  field.spellcheck = false;
  const submit = action("Review import", () => {}, "import");
  submit.type = "submit";
  form.append(label("Choose a recipe file", file), label("Recipe JSON", field),
    text("You’ll review the recipe and its permissions before installation.", "prompt-note"), el("div", "actions", submit));
  form.onsubmit = e => {
    e.preventDefault();
    let bundle;
    try {
      bundle = JSON.parse(field.value.trim().replace(/^`{3}(?:json)?\s*([\s\S]*?)\s*`{3}$/i, "$1"));
      if (!bundle || Array.isArray(bundle) || typeof bundle !== "object") throw new Error();
    } catch {
      field.setCustomValidity("Choose a Hub recipe file or paste the complete JSON from your chat.");
      field.reportValidity();
      return;
    }
    replacingDraft(() => openDraft("import", { bundle }));
  };
  return form;
}

function templates() {
  const title = attr(el("h2", "", "Start from a template"), { id: "templates-heading" });
  const examples = attr(el("section", "examples", title,
    text("Pick an example to edit by hand. No AI or sign-in needed.", "prompt-note"),
    starters.map(([id, name, example, art]) => {
      const b = button("", () => replacingDraft(() => openDraft("starter", { id })), null, "example");
      b.append(tile({ title: art }), el("span", "grow", el("strong", "", name), el("span", "muted", example)), icon("next"));
      return b;
    })), { "aria-labelledby": title.id });
  const sample = link("Preview a garden routine", "garden", "next", "plain");
  sample.onclick = (event) => {
    event.preventDefault();
    if (!busy) replacingDraft(() => { location.hash = sample.hash; });
  };
  examples.append(sample);
  return examples;
}

function compose(importing) {
  if (!importing) promptText = takeIdea() || promptText;
  const resume = draft && link("Resume draft · " + (draft.edits?.title || draft.item.title), "draft", "next", "quiet resume");
  main.append(el("div", importing ? "narrow" : "creator",
    importing && (promptText || draft) ? link("Back to your idea", "create", "back", "plain backlink") : back("browse"),
    el("div", "intro", el("h1", "", importing ? "Import a recipe" : "Create an applet"),
      text(importing ? "Choose a Hub recipe file or paste the JSON from your AI chat."
        : "Review and edit your draft before installing it."), resume),
    importing ? importForm() : el("div", "compose-grid", ideaPanel(), templates()),
    !importing && el("div", "row other-tools", button("Use an AI chat", chatInstructions, "spark", "plain"),
      link("Import", "import", "import", "plain"))));
}

// Keep an actual portrait or landscape viewport even on a narrow phone.
// Always use the brain's own preview page, never an imported document.
let observer;
function preview(item, config) {
  const frame = attr(el("iframe"), { src: "/catalog-preview", title: "Meadow sample preview" });
  const stage = el("div", "device", frame);
  const area = el("div", "preview-area", stage);
  let portrait = true, sample = true;
  const send = () => frame.contentWindow?.postMessage({ type: "meadow:preview", item, config, mode: sample ? "sample" : "missing" }, location.origin);
  frame.onload = send;
  const resize = () => {
    const w = portrait ? 430 : 688, h = portrait ? 688 : 430;
    const scale = Math.min(area.clientWidth / w, area.clientHeight / h);
    stage.style.width = w * scale + "px";
    stage.style.height = h * scale + "px";
    frame.width = w;
    frame.height = h;
    frame.style.transform = "scale(" + scale + ")";
  };
  observer = new ResizeObserver(resize);
  observer.observe(area);
  const tall = button("Portrait", () => orient(true), "portrait");
  const wide = button("Landscape", () => orient(false), "landscape");
  const orientation = attr(el("div", "segmented orientation", tall, wide), { role: "group", "aria-label": "Preview orientation" });
  function orient(value) {
    portrait = value;
    attr(tall, { "aria-pressed": portrait });
    attr(wide, { "aria-pressed": !portrait });
    resize();
    send();
  }
  orient(true);
  const example = button("Sample", () => mode(true));
  const absent = button("Missing data", () => mode(false));
  function mode(value) {
    sample = value;
    attr(example, { "aria-pressed": sample });
    attr(absent, { "aria-pressed": !sample });
    send();
  }
  mode(true);
  const expand = attr(button("Preview", () => {
    const dialog = panel.closest("dialog");
    if (dialog) { dialog.close(); return; }
    // Keep the edited draft and the selected mode across both sizes.
    const modal = attr(el("dialog", "big-preview"), { "aria-label": "Larger preview" });
    const space = el("div", "preview-space");
    space.style.height = panel.offsetHeight + "px";
    panel.replaceWith(space);
    document.body.append(modal);
    modal.append(panel);
    expand.replaceChildren(icon("close"), "Done");
    expand.setAttribute("aria-label", "Close larger preview");
    modal.onclose = () => {
      space.replaceWith(panel);
      modal.remove();
      expand.replaceChildren(icon("enlarge"), "Preview");
      expand.setAttribute("aria-label", "Enlarge preview");
      expand.focus({ preventScroll: true });
    };
    modal.showModal();
    expand.focus();
  }, "enlarge", "plain expand"), { "aria-label": "Enlarge preview" });
  const panel = el("section", "preview panel", el("div", "spread", expand, orientation),
    area, attr(el("div", "segmented", example, absent), { role: "group", "aria-label": "Preview data" }));
  return { panel, send };
}

function configFields(item, config, send) {
  const fields = el("div", "fields");
  const field = (key, title, type) => {
    const input = key === "items" ? attr(el("textarea"), { rows: 4 }) : attr(el("input"), { type });
    input.value = key === "items" ? config[key].join("\n") : config[key] ?? "";
    input.required = key !== "items";
    input.oninput = () => {
      const s = input.value.trim();
      input.setCustomValidity(input.required && !s ? "Enter a value." : "");
      config[key] = key === "items" ? s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean) : s;
      send();
    };
    fields.append(label(title, input));
  };
  if (item.editable) {
    field("title", "Title", "text");
    if (config.time != null) {
      field("time", "Time", "time");
      const options = el("div", "weekdays");
      const days = new Set(config.days ?? [0,1,2,3,4,5,6]);
      const names = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
      const update = () => [...options.children].forEach((b, i) => {
        b.setAttribute("aria-pressed", String(days.has(i)));
        b.disabled = days.size === 1 && days.has(i);
      });
      names.forEach((name, i) => options.append(attr(button(name.slice(0, 3), () => {
        if (days.has(i)) days.delete(i);
        else days.add(i);
        if (days.size === 7) delete config.days;
        else config.days = [...days].sort();
        update();
        options.dispatchEvent(new Event("input", {bubbles:true}));
        send();
      }), {"aria-label":name})));
      update();
      fields.append(el("div", "field", el("span", "", "Show on"), attr(options, {role:"group","aria-label":"Days of the week"})));
    }
    if (Array.isArray(config.items)) field("items", "List items, one per line");
  }
  return fields;
}

// A chat can suggest a change without seeing the old prompt or the form.
// Copy only the public edit instructions. Validate the reply on this brain.
function manualRevision(apply) {
  const more = el("details", "manual-revision", el("summary", "", "Revise in an AI chat"));
  const brief = attr(el("textarea"), { rows: 3, readonly: "", "aria-label": "AI edit instructions" });
  const reply = attr(el("textarea"), { rows: 3, maxlength: 8192, spellcheck: false });
  reply.value = draft.pasted || "";
  reply.oninput = () => { draft.pasted = reply.value; reply.setCustomValidity(""); };
  more.open = !!reply.value;
  const copy = button("Copy edit instructions", async () => {
    try {
      await navigator.clipboard.writeText(brief.value);
      notice("Copied. Add your change in the chat.");
    } catch { brief.focus(); brief.select(); notice("Use Copy on this device."); }
  });
  copy.disabled = true;
  more.ontoggle = () => {
    if (!more.open || brief.value) return;
    void run("Getting instructions…", async current => {
      const result = await request("brief", { revise: true });
      if (!current()) return;
      brief.value = result;
      copy.disabled = false;
    });
  };
  more.append(text("Paste these instructions into a chat you trust. Add only your change, such as “Remove the bottle and move it to Friday at 5 pm.” Your draft stays here.", "prompt-note"),
    brief, copy, label("Paste the JSON change", reply), button("Preview imported change", () => {
      let bundle;
      try {
        bundle = JSON.parse(reply.value.trim().replace(/^`{3}(?:json)?\s*([\s\S]*?)\s*`{3}$/i, "$1"));
        if (!bundle || Array.isArray(bundle) || typeof bundle !== "object") throw new Error();
      } catch {
        reply.setCustomValidity("Paste a JSON change from your chat.");
        reply.reportValidity();
        return;
      }
      apply({ bundle });
    }, "import"));
  return more;
}

function revision(item, config) {
  const provider = providerName();
  const chatgpt = provider.includes("ChatGPT via Codex");
  const box = el("div", "revision");
  const failure = attr(el("div", "callout"), { role: "alert", hidden: "" });
  const apply = (params, field) => {
    const importing = !!params.bundle;
    failure.hidden = true;
    void run(importing ? "Checking this change…" : "Revising the preview…", async current => {
      let result;
      try {
        result = await request(importing ? "import" : "draft", { ...params, revise: { recipe: item.recipe, config } });
      } catch (err) {
        if (!current()) return;
        if (importing) throw err;
        const clarify = err.code === "edit-needed";
        failure.replaceChildren(el("strong", "", "Your draft is unchanged"),
          text(err.message || "The AI service is unavailable."),
          el("div", "actions", button("Edit change", () => field.focus(), null, "secondary"),
            !clarify && button("Try again", () => apply(params, field), "refresh", "secondary"),
            !clarify && chatgpt && data.chatGptSetup && link("Check sign-in", "create", "locked", "plain")));
        failure.hidden = false;
        failure.scrollIntoView({ block: "nearest" });
        return;
      }
      if (!current()) return;
      const next = result.item.config;
      const before = config.items || [], after = next.items || [];
      const changes = before.filter(s => !after.includes(s)).map(s => "Removed “" + s + "”");
      for (const s of after) if (!before.includes(s)) changes.push("Added “" + s + "”");
      if (!changes.length && JSON.stringify(before) !== JSON.stringify(after)) changes.push("Reordered items");
      if (next.time !== config.time) changes.push((config.time ? displayTime(config.time) + " → " : "Time ") + displayTime(next.time));
      if (String(next.days) !== String(config.days)) changes.push(repeatDays(next.days));
      for (const f of sourcesFor(result.item)) if (!item.requires.includes(f.id)) changes.push("Added " + f.name);
      const { why, checks, similar } = draft;
      draft = { ...result, changes, previous: { item, why, checks, similar, edits: config } };
      data = received(result.library);
      render();
    });
  };
  if (draft.previous) {
    box.append(el("div", "spread", el("strong", "", draft.changes.join(" · ")),
      button("Undo revision", () => {
        const undo = () => { draft = draft.previous; render(); };
        if (draft.followUp?.trim() || draft.pasted?.trim() || JSON.stringify(config) !== JSON.stringify(item.config)) {
          dialog("Undo revision?", text("This will also discard your edits since that revision."), { label: "Undo revision", confirm: undo });
        } else undo();
      }, "undo", "plain")));
  }
  const offline = provider.startsWith("Offline");
  if (!offline || draft.followUp?.trim()) {
    const field = attr(el("textarea"), { rows: 2, maxlength: 1200, "aria-describedby": "change-note",
      placeholder: config.items ? "Rename goggles to blue goggles, remove the bottle and move it to Friday at 5 pm" : "Show sunset too" });
    field.value = draft.followUp || "";
    const send = button(chatgpt ? "Revise with ChatGPT" : "Revise with AI", () => {
      apply({ prompt: field.value.trim(), via: chatgpt ? "chatgpt" : "ai" }, field);
    }, "spark", "secondary");
    const clear = button("Clear change", () => {
      field.value = "";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.focus();
    }, "close", "plain");
    clear.hidden = !field.value;
    field.oninput = () => {
      draft.followUp = field.value;
      clear.hidden = !field.value;
      send.disabled = !field.value.trim();
      failure.hidden = true;
      error("");
    };
    send.disabled = !field.value.trim();
    const note = offline ? "AI is unavailable. Open Create with AI to check setup or clear this change before installing."
      : "Hub sends only the change and edit instructions to " + provider + ". Leave out private details.";
    box.append(label("What would you change?", field), attr(text(note, "prompt-note"), { id: "change-note" }),
      el("div", "actions", !offline && send, clear), failure);
  }
  box.append(manualRevision(apply));
  return box;
}

function detail(item, isDraft) {
  if (!item) {
    main.append(el("div", "empty", el("h1", "", "This item isn’t available"), back("browse")));
    return;
  }
  if (item.kind === "feed") { sources(); return; }
  const { id, installed, shareable, builtin } = item;
  const config = isDraft ? (draft.edits ??= structuredClone(item.config)) : structuredClone(item.config);
  const { panel, send } = item.publicSource
    ? { panel: publicReading(item.publicSource, { enabled: item.enabled }) } : preview(item, config);
  const heading = el("div", "intro detail-heading", tile(item),
    el("div", "grow", eyebrow(isDraft ? "Review draft" : [types[item.kind], item.category].filter(Boolean).join(" · ")),
      el("h1", "", item.title), text(item.description),
      el("div", "meta", [isDraft ? types[item.kind] : "", item.author, "Version " + item.version,
        builtin ? "Built in" : "", installed ? item.enabled ? "Enabled" : "Disabled" : ""].filter(Boolean).join(" · "))));
  const form = el("form", "editor");
  const body = el("div", "body");
  const footer = el("div", "save");
  const earlier = isDraft ? draftSource : origin;
  if (!installed && !builtin) {
    const description = el("span");
    const update = () => { description.textContent = afterInstall(item, config); };
    update();
    form.addEventListener("input", update);
    heading.querySelector(".grow").append(el("div", "placement",
      el("strong", "", window.MEADOW_PHONE ? "After install · Home PC → Today → Widgets" : "After install · Today → Widgets"), description));
  }
  if (isDraft) {
    // Enter while editing the title should never implicitly press Install.
    form.onkeydown = e => {
      if (e.key === "Enter" && e.target instanceof HTMLInputElement && !e.isComposing) e.preventDefault();
    };
    const summary = heading.querySelector(".meta");
    const update = () => {
      summary.textContent = [types[item.kind], config.time && !placement(item.recipe ?? {}, config) && repeatDays(config.days) + " at " + displayTime(config.time),
        ...sourcesFor(item).map(f => f.name)].filter(Boolean).join(" · ");
    };
    update();
    form.addEventListener("input", update);
    body.append(el("section", "draft", draft.why && text(draft.why, "reason"), revision(item, config)));
  }
  if (item.editable && !item.publicSource) body.append(configFields(item, config, send));
  if (isDraft) {
    const matches = draft.similar.map(find).filter((i) => i && i.kind !== "feed");
    body.append(el("section", "draft",
      draft.checks.map((s) => el("div", "check", icon("check"), s)),
      matches.length > 0 && el("div", "similar", el("strong", "", "Similar items"),
        matches.map((i) => link(i.title, itemLink(i), "next", "plain")))));
  }
  if (item.kind === "automation") body.append(text("This displays a timed card on the wall. It cannot operate devices."));
  if (item.kind === "scene") body.append(text("This preset uses artwork already in Meadow."));
  const feeds = sourcesFor(item);
  const permissions = el("section", "access", el("h2", "", "Access"));
  if (item.publicSource) {
    permissions.append(text("The home PC reads this source directly. Public data widgets stay out of the community catalog."),
      text(afterInstall(item, config)), button("Check status", () => change("list", {}, "Source status updated."), "refresh", "plain"));
  } else permissions.append(
    item.permissions.length ? el("ul", "", item.permissions.map((p) => el("li", "", p))) : text("No permissions requested."),
    feeds.length > 0 && el("div", "feeds", feeds.map(sourceRow)));
  body.append(permissions);
  if (item.genericSteps?.length) {
    body.append(el("section", "access", el("h2", "", "Reusable steps"),
      text("Only these standard steps go into a shared checklist. Your own edits stay in this home."),
      el("ol", "", item.genericSteps.map((s) => el("li", "", s)))));
  }
  if (!item.publicSource && (!installed || item.editable)) {
    const save = action(installed ? "Save changes" : "Install", () => {}, installed ? "check" : "add");
    save.type = "submit";
    const dirty = () => JSON.stringify(config) !== JSON.stringify(item.config);
    form.oninput = () => {
      save.disabled = installed && !dirty();
      // A second management request would reload the item's saved config.
      const hint = form.querySelector(".unsaved");
      if (hint) {
        hint.hidden = !dirty();
        for (const b of form.querySelectorAll(".manage button")) b.disabled = !hint.hidden;
        for (const link of form.querySelectorAll(".manage a")) link.hidden = !hint.hidden;
      }
    };
    form.oninput();
    form.onsubmit = (event) => {
      event.preventDefault();
      if (isDraft && (draft.followUp?.trim() || draft.pasted?.trim())) {
        const manual = form.querySelector(".manual-revision");
        if (draft.pasted?.trim()) manual.open = true;
        (draft.pasted?.trim() ? manual : form.querySelector(".revision")).querySelector("textarea:not([readonly])")?.focus();
        error("Preview your change or clear it before installing.");
        return;
      }
      if (installed && !dirty()) return;
      if (installed) void change("configure", { id, config }, "Changes saved.");
      else void change("install", { id, recipe: item.recipe, config }, "Installed. Open Today → Widgets. Share with a screen in More → Access.", "installed");
    };
    if (!installed && shareable && !builtin && data.autoShare) {
      body.append(el("div", "callout", sharingNote(), link("Sharing settings", "sharing", "next", "plain")));
    }
    const goBack = earlier === "import" ? "Edit import" : draftInput == null ? "Back to creator" : "Edit request";
    footer.append(link(isDraft ? goBack : "Cancel", earlier, null, "plain"), save);
  }
  if (installed) {
    const tools = el("div", "manage", el("h2", "", "Manage"),
      attr(text("Save your changes before managing this item.", "unsaved"), { hidden: "" }));
    if (!builtin && item.enabled) {
      if (!window.MEADOW_PHONE) tools.append(inWidgets(id));
      if (!item.publicSource) tools.append(openHere(id, window.MEADOW_PHONE ? "primary" : "secondary"));
    }
    tools.append(button(item.enabled ? "Disable" : "Enable", () => change("enable", { id, enabled: !item.enabled }, item.enabled ? "Disabled." : "Enabled.")));
    const confirm = (method, name, summary, glyph, danger = false) => button(name, () =>
      dialog(name + " “" + item.title + "”?", text(summary), {
        label: name, confirm: () => change(method, { id }, "Catalog updated.", method === "remove" ? "installed" : null),
      }, "Cancel", danger), glyph, danger ? "remove" : "");
    if (item.update) {
      const changes = item.nextSteps?.length
        ? "New standard steps include “" + item.nextSteps.join("”, “") + "”. Your own list edits, title and schedule stay in place."
        : "Install the available version for everyone in your home.";
      tools.append(confirm("update", "Update", changes, "refresh"));
    }
    if (item.rollback) tools.append(confirm("rollback", "Roll back", "Restore the previous version for your home.", "undo"));
    if (shareable && !item.publicSource) {
      tools.append(button("Export recipe", () => exportRecipe(item), "export"));
      tools.append(button("Submit for review", () => submit(item), "share"));
    }
    if (!builtin) tools.append(confirm("remove", "Remove", "Remove this item for everyone in your home. Any changes to it may be lost.", "trash", true));
    body.append(tools);
  }
  form.append(heading, panel, body, footer);
  main.append(back(earlier), form);
}

const privacy = "A shared recipe can include its topic, sources, rule and standard steps. Your title, list entries, time, conversation and credentials stay out of it.";
function sharingNote() {
  return text(data.remote ? "Automatic sharing is on. New eligible recipes go to the community catalog for review."
    : "Automatic sharing is on. New eligible recipes go to your private review queue on this Meadow.");
}
const bundleView = (bundle) => attr(el("pre", "bundle", JSON.stringify(bundle, null, 2)), { tabindex: 0, "aria-label": "Recipe JSON" });

function exportRecipe(item) {
  return run("Preparing recipe…", async (current) => {
    const bundle = await request("export", { id: item.id });
    if (!current()) return;
    const controls = dialog("Export recipe", [text(privacy), bundleView(bundle)], null, "Done");
    const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" }));
    const file = (bundle.id || item.id).replace(/[^a-z0-9_-]/gi, "-") + ".json";
    controls.append(attr(el("a", "button primary", icon("export"), "Download JSON"), { href: url, download: file }));
    sheet.addEventListener("close", () => URL.revokeObjectURL(url), { once: true });
  });
}

function submit(item) {
  return run("Checking recipe…", async (current) => {
    const bundle = await request("export", { id: item.id });
    if (!current()) return;
    dialog("Submit for review?", [
      text(data.remote ? "Add this recipe to your review queue. Open Sharing to review what can be sent to the community." :
        "This goes to your local review queue. No community catalog is connected.", "reason"),
      text(privacy), bundleView(bundle),
    ], { label: "Submit for review", confirm: () => change("submit", { id: item.id }, "Submitted for review.", "sharing") });
  });
}

function review(entry) {
  return run("Opening submission…", async (current) => {
    const bundle = await request("review", { id: entry.id });
    if (!current()) return;
    const local = entry.status === "pending";
    const send = data.remote && local;
    const controls = dialog(entry.title, [text(reviewState[entry.status], "reason"),
      text(entry.status === "approved" ? "A reviewer approved this recipe for the community catalog."
        : entry.status === "rejected" ? "A reviewer declined this recipe. It stays installed in your home."
        : !local ? "This recipe was sent to the community catalog for review." : send
        ? "Check the exact recipe below. Sending it will share it with the community catalog for review."
        : "This copy is in your local queue."), bundleView(bundle)],
      send && { label: "Send for review", confirm: () => change("send", { id: entry.id }, "Sent to the community for review.") }, "Close");
    if (local) controls.insertBefore(button("Withdraw", () => {
      sheet.close();
      void change("withdraw", { id: entry.id }, "Submission withdrawn.");
    }, null, "remove"), controls.children[1] ?? null);
  });
}

function sharing() {
  const on = data.autoShare;
  const policy = data.remote ?
    "New eligible recipes will be sent automatically to the community catalog for review. You can turn this off at any time." :
    "New eligible recipes will go into your local review queue. If you connect a community catalog later, turn sharing on again to send new submissions.";
  const toggle = button(on ? "Turn off" : "Turn on", () => {
    if (on) return change("autoShare", { enabled: false }, "Automatic sharing is off.");
    dialog(data.remote ? "Send recipes automatically?" : "Queue recipes automatically?", [text(policy, "reason"), text(privacy)],
      { label: data.remote ? "Turn on automatic sending" : "Turn on local review",
        confirm: () => change("autoShare", { enabled: true }, "Automatic review is on.") });
  }, null, on ? "" : "primary");
  const list = el("div", "panel queue");
  for (const entry of data.queue) {
    const b = button("", () => review(entry), null, "submission");
    b.append(el("div", "grow", el("div", "spread", el("strong", "", entry.title), badge(reviewState[entry.status])),
      text(entry.summary), text(types[entry.kind] + " · Version " + entry.version, "meta")), icon("next"));
    list.append(b);
  }
  if (!data.queue.length) list.append(text("No submissions yet. Open an installed item to submit a reusable recipe."));
  main.append(el("div", "narrow", el("div", "intro", el("h1", "", "Sharing"),
    text(data.remote ? "Community catalog connected" + (data.community ? " · " + data.community : "") : "Local review only", "provider")),
    el("section", "panel contributions", el("div", "spread", el("h2", "", "Automatic contributions"), badge(on ? "On" : "Off", on ? "green" : "")),
      on ? sharingNote() : text("Your creations stay private unless you choose to share them."),
      text(privacy), el("div", "actions", toggle)),
    el("div", "group-head", el("h2", "", "Review queue", el("span", "count", data.queue.length)),
      data.remote && data.queue.some(q => q.status === "sent") &&
        button("Check decisions", () => change("refresh", {}, "Review decisions updated."), "refresh", "plain")),
    list));
}

function render(move = true) {
  view++;
  for (const timer of expiryTimers.splice(0)) clearTimeout(timer);
  document.querySelector("dialog.big-preview[open]")?.close();
  if (sheet.open) sheet.close();
  observer?.disconnect();
  const previous = route;
  route = location.hash.slice(1) || "browse";
  if (!data) return;
  if (route === "public" && (!discovery || !publicPC())) {
    route = "create";
    history.replaceState(null, "", "#create");
  }
  const current = route.split("/")[0];
  const section = current === "item" ? origin : ["installed", "sources", "sharing"].includes(current) ? current : "browse";
  for (const a of document.querySelectorAll("nav a")) {
    if (a.hash === "#" + section) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  main.replaceChildren();
  if (current === "create" || current === "import") compose(current === "import");
  else if (route === "public") publicPreview();
  else if (current === "draft" && draft) detail(draft.item, true);
  else if (current === "item") detail(data.items.find((i) => itemLink(i) === route), false);
  else if (current === "sources") sources();
  else if (current === "sharing") sharing();
  else library(current === "installed");
  document.title = (main.querySelector("h1")?.textContent || "Catalog") + (current === "browse" ? "" : " · Applet catalog");
  if (move) {
    const returning = previous.startsWith("item/") && lastCard && current === origin;
    const target = returning && [...main.querySelectorAll(".item")].find((a) => a.hash === "#" + itemLink({ id: lastCard }));
    window.scrollTo(0, target ? scroll : 0);
    (target || main.querySelector(".open-added h2") || main).focus({ preventScroll: true });
  }
}
async function openGarden() {
  const fragment = location.hash;
  const sample = await request(fragment === "#balcony" ? "balcony" : "garden");
  if (location.hash !== fragment) return;
  draft = sample;
  draftSource = "create";
  draftInput = null;
  data = received(sample.library);
  history.replaceState(null, "", "#draft");
}
function load() {
  return run("Opening the catalog…", async () => {
    try {
      data = received(await request("list"));
      if (["#garden", "#balcony"].includes(location.hash)) await openGarden();
      render(false);
    } catch (e) {
      main.replaceChildren(el("section", "empty", el("h1", "", "Can’t open the catalog"), action("Try again", load, "refresh")));
      throw e;
    }
  });
}

// The creator keeps its work in this document. Visiting home controls must
// not throw away a prompt, an import, a preview or unsaved configuration.
document.addEventListener("click", event => {
  const link = event.target.closest('a[href="/hub"],a[href="/hub#more"],a[href^="/hub#widget="],a[href="/settings"]');
  if (!link) return;
  const keep = draft || discovery || promptText || jsonText || main.querySelector(".unsaved:not([hidden])");
  link.target = keep ? "_blank" : "_self";
  link.rel = "noopener";
  if (keep) notice("Your work stays here. Link opens in a new tab.");
});
document.querySelector(".skip").onclick = (e) => { e.preventDefault(); main.focus(); };
window.addEventListener("hashchange", () => {
  error(""); notice();
  if (["#garden", "#balcony"].includes(location.hash) && !busy) {
    void run("Opening the example…", async () => { await openGarden(); render(); });
  } else render();
});
void load();
