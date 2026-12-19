// One library per household. SQLite is the source of truth and the wall
// only sees enabled views, never credentials, drafts or the review queue.
import { FEED_SPECS } from "./feed-spec.ts";
import balcony from "./balcony.json" with { type: "json" };
import garden from "./garden.json" with { type: "json" };
import { randomBytes, randomInt } from "node:crypto";
import { fileOf, getKV, setKV, tx, type DB } from "./db.ts";
import { chatGptStatus, type ChatGptStatus } from "./codex-draft.ts";
import { Refusal } from "./refusal.ts";
import { now } from "./clock.ts";
import { type Registry, abilitiesOf, ABILITIES } from "./registry.ts";
import {
  defaults,
  describe,
  ensure,
  fields,
  identity,
  pack,
  picks,
  unpack,
  type Bundle,
  type Entry,
  type Readings,
  type Recipe,
} from "./blueprint.ts";
import { checkEntry, example, operate, view, type Progress } from "./library-runtime.ts";
import {
  chatBrief,
  configuredModel,
  draft,
  exchange,
  modelEntry,
  modelLabel,
  remote,
  reviseEntry,
  starterEntry,
  type Model,
  type Remote,
} from "./studio.ts";
import { ticket } from "./community.ts";
import { PublicWidgets, type PublicOptions } from "./public-widgets.ts";

type Installed = Entry & { edit?: string; enabled: boolean; previous?: Entry; progress?: Progress };
type Submission = {
  bundle: Bundle;
  status: "pending" | "sent" | "approved" | "rejected";
  destination: string;
  automatic?: boolean;
};
type LibraryData = {
  installs: Record<string, Installed>;
  hidden: string[];
  queue: Record<string, Submission>;
  catalog: Recipe[];
  optIn: string | null;
};
type Settings = { model?: Model; modelIssue?: boolean; catalog?: Remote; chatGptStatus?: () => Promise<ChatGptStatus>; publicData?:PublicOptions };
function settings(): Settings {
  if (process.argv.includes("--test")) return {};
  const cfg: Settings = {};
  // An explicit ChatGPT launch still needs the local sign-in check. Never
  // substitute a different provider when a custom model is misconfigured.
  const personal = process.argv.includes("--chatgpt");
  const excluded = ["--demo", "--offline", "--no-weather", "--weather-sample", "--space-sample", "--calendar-sample"];
  const saved = process.argv.includes("--allow-chatgpt-setup") && !excluded.some(flag => process.argv.includes(flag));
  if(saved)cfg.publicData={};
  if (!process.argv.includes("--offline")) {
    try {
      if (!personal) cfg.model = configuredModel();
      if (!cfg.model && (personal || saved)) cfg.chatGptStatus = chatGptStatus;
    } catch {
      cfg.modelIssue = true;
      console.warn("Check the Hub AI service address, model name and key. Applet creation with AI is unavailable.");
    }
  }
  try {
    if (process.env.MEADOW_CATALOG_URL) cfg.catalog = remote(process.env.MEADOW_CATALOG_URL, process.env.MEADOW_SUBMISSION_KEY);
  } catch {
    console.warn("Check the community address. Sharing remains local.");
  }
  return cfg;
}
const empty = (): LibraryData => ({ installs: {}, hidden: [], queue: {}, catalog: [], optIn: null });
const key = "catalog.v1";
const has = (obj: object, id: any) => typeof id === "string" && Object.hasOwn(obj, id);
const checks = [
  "Only supported building blocks",
  "Tried with sample and missing data",
  "No code or links in the shared recipe",
];
function plain(r: Recipe) {
  return {
    id: identity(r),
    ...describe(r),
    kind: r.kind,
    version: r.version,
    author: "Meadow",
    builtin: false,
    installed: false,
    enabled: false,
    update: false,
    rollback: false,
    shareable: true,
    requires: r.feeds,
    editable: true,
    config: defaults(r),
    genericSteps: r.steps || r.revisedSteps ? defaults(r).items : undefined,
    recipe: r,
  };
}
export class Library {
  db: DB;
  registry: Registry;
  changed: () => void;
  config: Settings;
  data: LibraryData;
  publicWidgets:PublicWidgets;
  readings: Readings = {};
  private inFlight = new Set<string>();
  private lastModel = 0;
  private chatGptEnabled = false;
  private chatGptPaused = false;
  // Turning off creation also cancels any in-flight tablet drafts. Resuming
  // creates a new signal so a late result cannot restore an old preview.
  private tabletApplets = new AbortController();
  get tabletAppletSignal() { return this.tabletApplets.signal; }
  private setupVersion = 0;
  private timer?: ReturnType<typeof setInterval>;
  constructor(db: DB, reg: Registry, changed: () => void, cfg: Settings = settings()) {
    this.db = db;
    this.registry = reg;
    this.changed = changed;
    this.config = cfg;
    this.data = getKV(db, key, empty());
    this.publicWidgets=new PublicWidgets(db,changed,fileOf(db)!==":memory:"?cfg.publicData:undefined);
  }
  start() {
    this.publicWidgets.start();
    if (!this.config.catalog) return;
    this.timer = setInterval(() => this.retry(), 5 * 60000);
    this.timer.unref();
    this.retry();
  }
  stop() {
    this.publicWidgets.stop();
    if (this.timer) clearInterval(this.timer);
    this.setupVersion++;
    this.chatGptEnabled = false;
  }
  private retry() {
    if (!this.automatic() || !this.config.catalog?.key) return;
    const next = Object.entries(this.data.queue).find(
      ([, q]) => q.status === "pending" && q.automatic && q.destination === this.destination()
    );
    if (next)
      void this.send(next[0])
        .then(() => this.retry())
        .catch(() => {
          /* a durable queue, not a failed install */
        });
  }
  private destination() {
    return this.config.catalog?.key ? this.config.catalog.base : "local";
  }
  private automatic() {
    return this.data.optIn === this.destination();
  }
  private save(next: LibraryData, live = true) {
    setKV(this.db, key, next);
    this.data = next;
    if (live) this.changed();
  }
  hidden(id: string) {
    return this.data.hidden.includes(id);
  }
  private available() {
    const map = new Map<string, Recipe>();
    for (const r of [...picks, ...this.data.catalog]) {
      const id = identity(r);
      if (!map.has(id) || map.get(id)!.version < r.version) map.set(id, r);
    }
    return map;
  }
  private canSetUp(localHost: boolean) {
    return localHost && !!this.config.chatGptStatus && !this.config.model && fileOf(this.db) !== ":memory:";
  }
  private model(localHost: boolean): Model | undefined {
    return this.chatGptEnabled && localHost ? { chatgpt: true } : this.config.model;
  }
  private async setup(p: any, localHost: boolean) {
    if (!this.canSetUp(localHost)) throw new Refusal(403, "Open a saved, online home on this PC to set up ChatGPT.");
    fields(p, ["enabled", "open"]);
    ensure(p.enabled === undefined || typeof p.enabled === "boolean", "Choose whether to use ChatGPT.");
    ensure(p.open === undefined || (p.open === true && p.enabled === undefined), "Choose one setup action.");
    // Opening the editor may check the local sign-in but must respect a
    // deliberate Turn off in this home, even in a different browser tab.
    if (p.open && this.chatGptPaused)
      return { status: "off", enabled: false, provider: modelLabel(undefined) };
    // A delayed check must never undo a later Turn off. No account details or
    // consent are stored in the home, its backups or the catalog queue.
    const version = ++this.setupVersion;
    let status: ChatGptStatus | "off" = "off";
    if (p.enabled !== false) {
      try {
        status = await this.config.chatGptStatus!();
      } catch {
        status = "unavailable";
      }
      if (version !== this.setupVersion) throw new Refusal(409, "ChatGPT setup changed. Reopen the catalog.");
    }
    if (p.enabled !== undefined) this.chatGptPaused = !p.enabled;
    if (this.chatGptPaused) this.tabletApplets.abort();
    else if (this.tabletApplets.signal.aborted) this.tabletApplets = new AbortController();
    this.chatGptEnabled = status === "ready" && (p.enabled ?? (p.open || this.chatGptEnabled));
    return { status, enabled: this.chatGptEnabled, provider: modelLabel(this.model(localHost)) };
  }
  private list(localHost: boolean) {
    const data = this.data;
    const native = [...this.registry.applets.values()].map((a) => ({
      id: a.id,
      title: a.name,
      description: a.launcher?.hint || a.launcher?.label || a.name,
      kind: "applet",
      category: "Included",
      version: a.version,
      author: "Meadow",
      builtin: true,
      installed: true,
      enabled: !this.hidden(a.id),
      update: false,
      rollback: false,
      shareable: false,
      permissions: [...abilitiesOf(a).map((k) => ABILITIES[k]?.what || k), ...a.reads.map((s) => "Read " + s)],
      requires: [],
      editable: false,
      config: { title: a.name },
    }));
    const listings = new Map(
      [...this.available()].map(([id, r]) => [
        id,
        { ...plain(r), author: picks.some((p) => identity(p) === id && p.version === r.version) ? "Meadow" : "Community" },
      ])
    );
    const items = new Map<string, ReturnType<typeof plain> & { edit?: string; nextSteps?: string[]; nextVersion?: number }>(
      listings
    );
    for (const [id, x] of Object.entries(data.installs)) {
      const available = listings.get(identity(x.recipe));
      items.set(id, {
        ...plain(x.recipe),
        id,
        edit: x.edit ?? "initial",
        author: available?.author ?? "This home",
        installed: true,
        enabled: x.enabled,
        nextSteps: available?.config.items,
        nextVersion: available?.version,
        update: (available?.version ?? 0) > x.recipe.version,
        rollback: !!x.previous,
        config: x.config,
        title: x.config.title,
      });
    }
    const t = now();
    const feeds = Object.values(this.readings).map(({ id, name, status, asOf, summary }) => {
      const spec = FEED_SPECS[id as keyof typeof FEED_SPECS];
      const lifetime = status === "fresh" ? spec.staleMs : spec.expireMs;
      return { id, name, status, asOf, summary, validFor: asOf == null ? null : Math.max(0, asOf + lifetime - t) };
    });
    const queue = Object.entries(data.queue).map(([id, x]) => {
      const info = describe(x.bundle.recipe);
      return {
        id,
        status: x.status,
        kind: x.bundle.recipe.kind,
        title: info.title,
        summary: info.description,
        version: x.bundle.recipe.version,
      };
    });
    return {
      items: [...native, ...items.values(), ...this.publicWidgets.list(localHost)],
      ...(localHost&&this.publicWidgets.available?{publicData:true}:{}),
      feeds,
      queue,
      autoShare: this.automatic(),
      provider: modelLabel(this.model(localHost)),
      ...(this.canSetUp(localHost) ? { chatGptSetup: true } : {}),
      ...(localHost && this.config.modelIssue ? { modelIssue: true } : {}),
      remote: !!this.config.catalog?.key,
      canBrowse: !!this.config.catalog,
      community: this.config.catalog ? new URL(this.config.catalog.base).host : undefined,
    };
  }
  // No privileged information is sent in the normal wall stream.
  live(t: number) {
    const cards = Object.entries(this.data.installs)
      .filter(([, v]) => v.enabled)
      .map(([id, x]) => ({ id, ...view(x, t, this.readings, x.progress) }));
    return { cards, hidden: this.data.hidden };
  }
  interact(p: any) {
    const data = structuredClone(this.data);
    ensure(has(data.installs, p.id) && data.installs[p.id].enabled, "This applet is not enabled.");
    const x = data.installs[p.id];
    x.progress = operate(x, x.progress, p, now());
    this.save(data, false); // Wall.call refreshes all linked screens after this tap.
    return view(x, now(), this.readings, x.progress);
  }
  private offer(e: Entry, why: string, localHost: boolean) {
    const item = { ...plain(e.recipe), config: e.config, title: e.config.title, author: "This home" };
    const library = this.list(localHost);
    const similar = library
      .items.filter(
        (x) =>
          "recipe" in x &&
          (x.id === item.id ||
            x.recipe.topic === e.recipe.topic ||
            (x.recipe.tool === e.recipe.tool &&
              e.recipe.feeds.length > 0 &&
              e.recipe.feeds.every((f) => x.recipe.feeds.includes(f))))
      )
      .map((x) => x.id)
      .slice(0, 4);
    return { item, similar, why, checks, library };
  }
  private queue(data: LibraryData, recipe: Recipe, automatic = false) {
    const bundle = pack(recipe),
      id = ticket(bundle);
    if (!has(data.queue, id)) {
      ensure(Object.keys(data.queue).length < 256, "Review queue is full.");
      data.queue[id] = { bundle, status: "pending", destination: this.destination(), automatic };
    }
    return id;
  }
  private async send(id: string) {
    const peer = this.config.catalog;
    ensure(peer?.key, "No submission service configured.");
    ensure(has(this.data.queue, id), "No such review.");
    const x = this.data.queue[id];
    ensure(x.status === "pending" && !this.inFlight.has(id), "That recipe was already submitted.");
    this.inFlight.add(id);
    try {
      const response = await exchange(peer, "/v1/submissions", x.bundle);
      ensure(
        response?.id === id && ["pending", "approved", "rejected"].includes(response.status),
        "Unexpected response from the review service."
      );
      const d = structuredClone(this.data);
      if (has(d.queue, id)) {
        d.queue[id] = {
          bundle: x.bundle,
          destination: peer.base,
          status: response.status === "pending" ? "sent" : response.status,
        };
        this.save(d, false);
      }
    } finally {
      this.inFlight.delete(id);
    }
  }
  private async refresh() {
    const r = this.config.catalog;
    ensure(r, "No community catalog configured.");
    const entries = new Map<string, Recipe>();
    let offset = 0;
    for (let turn = 0; turn < 10; turn++) {
      const page = await exchange({ ...r, key: undefined }, "/v1/catalog?after=" + offset);
      ensure(Array.isArray(page?.items) && page.items.length <= 100, "Invalid catalog page.");
      for (const raw of page.items) {
        const b = unpack(raw);
        checkEntry({ recipe: b.recipe, config: defaults(b.recipe) });
        if ((entries.get(b.id)?.version ?? 0) < b.recipe.version) entries.set(b.id, b.recipe);
      }
      if (page.next === null) break;
      ensure(turn < 9 && page.next === offset + 100, "Invalid catalog pagination.");
      offset = page.next;
    }
    const states = new Map<string, "approved" | "rejected">();
    for (const [id, q] of Object.entries(this.data.queue)
      .filter(([, q]) => q.status === "sent" && q.destination === r.base)
      .slice(0, 25)) {
      if (entries.get(q.bundle.id)?.version === q.bundle.recipe.version) states.set(id, "approved");
      else if (r.key) {
        const reply = await exchange(r, "/v1/submissions/" + id);
        if (reply.id === id && (reply.status === "approved" || reply.status === "rejected")) states.set(id, reply.status);
      }
    }
    const next = structuredClone(this.data);
    next.catalog = [...entries.values()];
    for (const [id, s] of states) if (has(next.queue, id)) next.queue[id].status = s;
    this.save(next, false);
  }
  private add(data: LibraryData, e: Entry) {
    const id = identity(e.recipe);
    // Two children, two routines. Only a repeated identical install is a duplicate.
    const duplicate = Object.values(data.installs).some(
      (x) => identity(x.recipe) === id && JSON.stringify(x.config) === JSON.stringify(e.config)
    );
    ensure(!duplicate, "Already added. Give the new copy a different title or setup.");
    ensure(Object.keys(data.installs).length+this.publicWidgets.count < 48, "Remove an unused applet before adding another.");
    const localId = has(data.installs, id) ? id + "-" + randomBytes(8).toString("hex") : id;
    // A stale screen cannot tick the first task of a replacement with the same public id.
    data.installs[localId] = {
      ...e,
      enabled: true,
      edit: randomBytes(10).toString("hex"),
      progress: { day: "", revision: randomInt(2 ** 44), count: 0, done: [], changedAt: null },
    };
    return localId;
  }

  // A screen can install only the local preview held by the brain. Commit its
  // display grant in the same transaction. Never enqueue it for submission.
  installPrivateWidget(entry: Entry, grant: (id:string, edit:string) => void) {
    const data = structuredClone(this.data);
    const id = this.add(data, checkEntry(structuredClone(entry)));
    const edit = data.installs[id].edit!;
    tx(this.db, () => {
      setKV(this.db, key, data);
      grant(id, edit);
    });
    this.data = data;
    this.changed();
    return {id, edit};
  }
  async request(action: string, p: any = {}, localHost = false): Promise<any> {
    const id = p.id;
    if (action === "list") return this.list(localHost);
    if(action==="publicSearch"||action==="publicInstall"||this.publicWidgets.has(id)){
      if(!localHost)throw new Refusal(403,"Manage public sources on the home PC.");
      if(action==="publicSearch"){
        fields(p,["prompt"]);
        const model=this.model(true);
        if(!this.publicWidgets.available||!model)
          throw new Refusal(409,"Open Create with AI on the saved online PC and check your AI sign-in first.","ai-unavailable");
        ensure(!this.inFlight.has("model")&&Date.now()-this.lastModel>=3000,"Wait a moment before asking again.");
        this.lastModel=Date.now();
        this.inFlight.add("model");
        try{return await this.publicWidgets.search(p.prompt,model,this.tabletAppletSignal);}
        finally{this.inFlight.delete("model");}
      }
      if(action==="publicInstall"){
        ensure(Object.keys(this.data.installs).length+this.publicWidgets.count<48,"Remove an unused applet first.");
        const added=this.publicWidgets.install(p);
        return {...this.list(true),added};
      }
      this.publicWidgets.manage(action,p);
      return this.list(true);
    }
    if (action === "chatGptSetup") return this.setup(p, localHost);
    if (action === "preview") {
      const entry = checkEntry({ recipe: p.recipe, config: p.config });
      return view(entry, now(), example(now(), p.mode === "missing"));
    }
    if (action === "brief") return chatBrief(p.revise === true);
    const offer = (entry: Entry, why: string) => this.offer(entry, why, localHost);
    if (action === "starter") {
      fields(p, ["id"]);
      return offer(starterEntry(p.id), "Local template. Edit the example before installing. No AI request was sent.");
    }
    if (action === "balcony")
      return offer(modelEntry(balcony), "Created with ChatGPT through Codex. This saved example costs no additional requests to preview.");
    if (action === "garden")
      return offer(modelEntry(garden), "An example created in an AI chat. Check the steps and pick a time for your home.");
    if (action === "draft") {
      // Older screens requested local interpretation. Never forward those words to a model.
      if (p.offline === true || p.via === "offline") throw new Refusal(409, "Choose a template to work offline. To describe an applet, use Create with AI.", "ai-unavailable");
      const model = this.model(localHost);
      if (!model && localHost && this.config.modelIssue)
        throw new Refusal(409, "Check the AI service address, model name and key on the home PC, then restart Hub.", "ai-unavailable");
      if (model && "chatgpt" in model) {
        ensure(localHost && p.via === "chatgpt", "Use the ChatGPT button on the host PC, or choose a template.");
      } else if (p.via === "chatgpt") {
        throw new Refusal(409, "ChatGPT is off. Open Create with AI on the host PC to check sign-in.", "ai-unavailable");
      }
      if (model) {
        ensure(!this.inFlight.has("model") && Date.now() - this.lastModel >= 3000, "Wait a moment before asking again.");
        this.lastModel = Date.now();
        this.inFlight.add("model");
      }
      try {
        const result = await draft(p.prompt, model, p.revise);
        return offer(result, result.why);
      } finally {
        if (model) this.inFlight.delete("model");
      }
    }
    if (action === "import") {
      if (p.revise !== undefined) {
        return offer(reviseEntry(checkEntry(p.revise), p.bundle), "Applied an imported change locally. Review it before installing.");
      }
      if (p.bundle && Object.hasOwn(p.bundle, "supported")) {
        return offer(
          modelEntry(p.bundle),
          "Checked the AI draft. Its title, tasks and time belong to this home. Review the generic template and source permissions."
        );
      }
      const recipe = unpack(p.bundle).recipe;
      return offer(
        checkEntry({ recipe, config: defaults(recipe) }),
        "Checked the package. Review its permissions and personalize it here."
      );
    }
    if (action === "refresh") {
      await this.refresh();
      return this.list(localHost);
    }
    if (action === "send") {
      await this.send(id);
      return this.list(localHost);
    }
    const data = structuredClone(this.data);
    const existing = has(data.installs, id) ? data.installs[id] : undefined;
    let send: string | undefined, added: string | undefined;
    if (existing && p.expected !== undefined)
      ensure(
        p.expected === (existing.edit ?? "initial"),
        "Another screen changed this applet. Reload the catalog before editing it again."
      );
    if (action === "autoShare") {
      ensure(typeof p.enabled === "boolean", "Choose whether to submit reusable recipes.");
      if (!p.enabled || !this.automatic()) for (const q of Object.values(data.queue)) q.automatic = false;
      data.optIn = p.enabled ? this.destination() : null;
    } else if (action === "withdraw" || action === "review") {
      ensure(has(data.queue, id), "No such submission.");
      if (action === "review") return data.queue[id].bundle;
      ensure(
        data.queue[id].status === "pending" && !this.inFlight.has(id),
        "Already sent. Removing a local copy cannot retract a sent recipe."
      );
      delete data.queue[id];
    } else if (action === "enable" && this.registry.applets.has(id)) {
      ensure(typeof p.enabled === "boolean", "Choose enabled or disabled.");
      data.hidden = data.hidden.filter((k) => k !== id);
      if (!p.enabled) data.hidden.push(id);
    } else if (action === "install") {
      const offered = this.available().get(id);
      const e = checkEntry({ recipe: p.recipe ?? offered, config: p.config });
      ensure(identity(e.recipe) === id, "The draft changed. Please review it again.");
      added = this.add(data, e);
      // Only creations, never someone's choice to install an existing listing.
      if (this.automatic() && !offered && !has(data.queue, ticket(pack(e.recipe)))) send = this.queue(data, e.recipe, true);
    } else {
      ensure(existing, "Choose an installed applet.");
      if (action === "export") return pack(existing.recipe);
      if (action === "submit") this.queue(data, existing.recipe);
      else if (action === "remove") delete data.installs[id];
      else if (action === "enable") {
        ensure(typeof p.enabled === "boolean", "Choose enabled or disabled.");
        existing.enabled = p.enabled;
      } else if (action === "configure" || action === "update" || action === "rollback") {
        const canonical = identity(existing.recipe);
        const next =
          action === "rollback"
            ? existing.previous?.recipe
            : action === "update"
              ? this.available().get(canonical)
              : existing.recipe;
        ensure(next && identity(next) === canonical, "No compatible version available.");
        if (action === "update") ensure(next.version > existing.recipe.version, "Already up to date.");
        if (action === "update" && p.version !== undefined)
          ensure(p.version === next.version, "The available update changed. Refresh to review it.");
        const customized = JSON.stringify(existing.config.items) !== JSON.stringify(defaults(existing.recipe).items);
        let config = existing.config;
        if (action === "configure") config = p.config;
        else if (action === "rollback") config = existing.previous!.config;
        else if (!customized && next.tool === "check") config = { ...config, items: defaults(next).items };
        const replacement = checkEntry({ recipe: next, config });
        const sameTasks = JSON.stringify(replacement.config.items) === JSON.stringify(existing.config.items);
        const old = existing.progress;
        // Match completed labels across reordered tasks and rollback. Never
        // apply a saved tick to a new task just because it occupies the same row.
        const checked = new Set(old?.done.map((i) => existing.config.items?.[i]));
        const done = (replacement.config.items || []).flatMap((label, i) => (checked.has(label) ? [i] : []));
        data.installs[id] = {
          ...replacement,
          enabled: existing.enabled,
          previous: { recipe: existing.recipe, config: existing.config },
          progress: sameTasks
            ? old
            : {
                day: old?.day ?? "",
                revision: (old?.revision ?? 0) + 1,
                count: 0,
                done,
                changedAt: done.length ? (old?.changedAt ?? null) : null,
              },
        };
      } else throw Error("Unknown catalog action.");
    }
    if (existing && ["enable", "configure", "update", "rollback"].includes(action))
      data.installs[id].edit = randomBytes(10).toString("hex");
    this.save(data, !["autoShare", "submit", "withdraw"].includes(action));
    if (send && this.config.catalog?.key) {
      try {
        await this.send(send);
      } catch {
        /* committed locally, status remains pending for retry */
      }
    }
    return added ? { ...this.list(localHost), added } : this.list(localHost);
  }
}
