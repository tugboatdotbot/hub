// The wall: ties the household's saved state, the extensions and the chooser together, answers
// requests (each checked against the caller's declared abilities) and tells screens what changed.

import { randomUUID } from "node:crypto";
import { Feeds } from "./feeds.ts";
import { Library } from "./library.ts";
import type { DB } from "./db.ts";
import { backup, copyBytes, deleteKV, getKV, lastBackup, nightlyDue, setKV, VERSION } from "./db.ts";
import { now, setOffset, getOffset } from "./clock.ts";
import { ABILITIES, FAMILY, abilitiesOf, crossReads, slicesOf, type Applet, type Registry } from "./registry.ts";
import { getSettings, updateSettings, LEVELS, type Level, type Settings } from "./settings.ts";

/** The picture level Automatic picked on this wall's screen, and why (see src/shell/levels.js). */
export type ScreenLevel = { level: Level; fps: number | null; why: string; at: number; downAt: number };
import { finishNote, getNote, openNotes, postNote, reopenNote } from "./notes.ts";
import { acknowledgeTimer, cancelTimer, runningTimers, startTimer } from "./timers.ts";
import { finishCooking, getSession, goToStep, openRecipe } from "./cooking.ts";
import { computeContext, describeChanges, type Context } from "./signals.ts";
import { choose, pickFor, stillValid, type Pick } from "./chooser.ts";
import { httpFetcher, refreshWeather, type Fetcher } from "./weather.ts";
import { refreshSpace, spaceHttpFetcher } from "./space.ts";
import { MAX_DEVICES, type Pairing } from "./phone.ts";
import { Refusal } from "./refusal.ts";
import { HomeTasks } from "./home-tasks.ts";
import { closeFeedback } from "./feedback.ts";
import { Lock, WALL, type Asker } from "./lock.ts";
import { addRecord, changeRecord, foldRecords, kindRev, listRecords, purgeRemoved, recordRevs, removeRecords, restoreRecords } from "./records.ts";
import { markPeopleChanged, markReaders, markStale, setMatters, staleApplets } from "./matters.ts";
import { computeToday, type Today, type TodayEvent } from "./today.ts";
import { morningOverview } from "./morning.ts";
import { addDays, dayOf, isDay, momentAt, zone } from "../shared/days.js";
import { CALENDAR_RULES, CalendarRefusal, openCalendars, sampleCalendars, type CalendarFetch, type Calendars, type WallEvent } from "./calendar.ts";

export { Refusal } from "./refusal.ts";
export { WALL, type Asker } from "./lock.ts";

export type Caller = string; // "shell", "card:<id>" or "applet:<id>"
/** `grownUp`: is this request a grown-up thing (needs the PIN once the household has set one)? */
type Method = { ability: string; run: (p: Record<string, unknown>, caller: Caller, from: Asker) => unknown; grownUp?: (p: Record<string, unknown>, caller: Caller, from: Asker) => boolean };

/** What a paired phone's own pages may ask (as "shell"). Everything else a phone does, it does as an applet marked for phones. */
const PHONE_PAGES_MAY = new Set(["settings.set", "lock.unlock", "lock.close", "lock.setPin", "lock.clearPin", "phone.whose", "phone.code", "phone.devices", "phone.remove", "calendar.list", "calendar.result", "calendar.refresh", "library.tap"]);

/** A sample family for checks and previews (`test.family`): two children, two adults. Their ids are p1 to p4 on a fresh database. */
export const SAMPLE_FAMILY = [
  { name: "Mia", color: 1, kind: "child" }, { name: "Sam", color: 2, kind: "child" },
  { name: "Dana", color: 3, kind: "adult" }, { name: "Lee", color: 4, kind: "adult" },
];

/** `space`: fetch NOAA's space weather (on unless offline); `spaceFetcher`: a stand-in for checks and previews. */
/** `backupDir`: a second folder that also gets each night's copy of the database. */
/** `calendarFetch`: how calendar links are asked (left out: the real network); `calendarSample`: a made-up family's calendars from saved files, no network. */
export type WallOptions = { tickMs: number; test: boolean; weather: boolean; weatherSample?: boolean; fetcher?: Fetcher; space?: boolean; spaceFetcher?: Fetcher; backupDir?: string; calendarFetch?: CalendarFetch; calendarSample?: boolean; pcDemo?: boolean };

export class Wall {
  db: DB;
  reg: Registry;
  opts: WallOptions;
  boot = randomUUID();
  seq = 0;
  settings: Settings;
  ctx!: Context;
  pick!: Pick & { pickedAt: number };
  recent: string[] = [];
  /** Family cards that have been on the painting: card id -> the start of what it showed (src/core/chooser.ts). */
  shown: Record<string, number> = {};
  notNow: Record<string, number> = {};
  focus: string | null = null;
  /** A slide a person asked for stays up until the next turn, even in quiet hours. */
  held: { slide: string; until: number } | null = null;
  weatherError: string | null = null;
  spaceError: string | null = null;
  /** Settings from a phone on the home Wi-Fi, when the core was started with --lan. */
  phone: Pairing | null = null;
  /** Disposable samples. A linked kitchen screen cannot use the loopback demo links. */
  demo?: {phonePort:number,hostPort:number,sender?:string,kitchen?:boolean};
  /** The settings page on this device, for the setup card when there's no phone setup. */
  localSettings = "127.0.0.1:8480/settings";
  listeners = new Set<(state: ReturnType<Wall["state"]>) => void>();
  timers: NodeJS.Timeout[] = [];
  /** The grown-ups' PIN, and which screens are open (src/core/lock.ts). */
  lock: Lock;
  /** What the Today board shows, worked out with the signals. */
  today!: Today;
  morningOn = false;
  private morning: ReturnType<typeof morningOverview> = null;
  /** Calendar events from one day to another (inclusive), for Today. The calendar sets this; without it, no events. */
  events: (fromDay: string, toDay: string) => TodayEvent[] = () => [];
  /** The household's calendars: fetched, kept and answered from what was kept (src/core/calendar.ts). */
  calendars: Calendars;
  private calendarJobs = new Map<string, { done: boolean; ok?: boolean; result?: unknown; error?: string }>();
  private calendarDown = new Set<string>();
  private calendarSeen: { key: string; events: WallEvent[] } | null = null;
  private dailyDay = "";
  private alertKey = "";
  private wasNight: boolean | null = null; // the wall's night, as last sent: a change goes out at once
  private nextTick = 0;
  private methods: Record<string, Method>;
  feeds: Feeds;
  household: HomeTasks;
  private memberKey = "";
  library: Library;
  private libraryLive!: ReturnType<Library["live"]>;
  private libraryIds=new Set<string>();

  constructor(db: DB, reg: Registry, opts: WallOptions) {
    this.db = db;
    this.reg = {...reg,cards:new Map(reg.cards),slides:new Map(reg.slides)};
    this.household=new HomeTasks(db);
    this.feeds=new Feeds(db,()=>this.libraryChanged());
    this.library=new Library(db,this.reg,()=>this.libraryChanged(),opts.pcDemo?{}:undefined);
    this.opts = opts;
    this.settings = getSettings(db);
    this.lock = new Lock(db);
    this.morningOn = getKV(db,"hub.morning",false);
    this.notNow = getKV(db, "wall.notNow", {});
    const saved = getKV<number | null>(db, "test.clockOffset", null);
    if (opts.test && saved !== null) setOffset(saved); // a restart during a check keeps the moved clock
    this.calendars = openCalendars({ db, zone: zone(), people: () => this.settings.people, fetch: this.calendarFetch(), onChange: () => { if (this.ctx) this.refresh(); } });
    this.events = (from, to) => this.calendarEvents(from, to);
    this.methods = {
      "library.tap": { ability: "wall.control", run: p => this.library.interact(p) },
      "notes.post": { ability: "notes.write", run: (p) => { const n = postNote(this.db, { ...p }); if (!this.focus) this.repick("note"); return n; } },
      "notes.done": { ability: "notes.write", run: (p) => this.markDone(p) },
      "notes.reopen": { ability: "notes.write", run: (p) => { const n = reopenNote(this.db, p); if (!this.focus) this.tryShow("note"); return n; } },
      "timers.start": { ability: "timers.write", run: (p, c) => startTimer(this.db, p, c) },
      "timers.cancel": { ability: "timers.write", run: (p) => cancelTimer(this.db, p.id) },
      "timers.ack": { ability: "timers.write", run: (p) => acknowledgeTimer(this.db, p.id) },
      "cooking.open": { ability: "cooking.write", run: (p) => openRecipe(this.db, this.reg.recipes, p) },
      "cooking.step": { ability: "cooking.write", run: (p) => goToStep(this.db, this.reg.recipes, p) },
      "cooking.finish": { ability: "cooking.write", run: (p) => finishCooking(this.db, p) },
      "wall.focus": { ability: "wall.control", run: (p) => this.setFocus(p.applet) },
      "wall.notNow": { ability: "wall.control", run: (p) => this.hide(p.slide) },
      "wall.show": { ability: "wall.control", run: (p) => this.show(p.slide) },
      "settings.set": { ability: "settings.write", grownUp: () => true, run: (p) => this.changeSettings(p) },
      "screen.level": { ability: "wall.control", run: (p, _c, from) => this.setLevel(p, from) },
      "test.clock": { ability: "test", run: (p) => this.moveClock(p) },
      "test.forgetPin": { ability: "test", run: () => { this.lock.forget(); return { pin: false }; } },
      // Checks only: add a record whose `recentday` is any day (last month's ticks, to see them folded).
      "test.record": { ability: "test", run: (p, c, from) => this.changed(c, p, from, (a) => addRecord(this.db, a.records, a.id, p.kind, p.id, p.data, now(), true)) },
      "test.family": { ability: "test", run: (p) => this.changeSettings({ people: Array.isArray(p.people) ? p.people : SAMPLE_FAMILY }).people },
      // The household's records. Every one is scoped to the applet that asks; there is no way to name another.
      "records.list": { ability: "records.write", run: (p, c) => { const a = this.asking(c, p); return listRecords(this.db, a.records, a.id, p.kind); } },
      "records.add": { ability: "records.write", grownUp: (p, c) => this.forGrownUps(c, p), run: (p, c, from) => this.changed(c, p, from, (a) => addRecord(this.db, a.records, a.id, p.kind, p.id, p.data, now())) },
      "records.change": { ability: "records.write", grownUp: (p, c) => this.forGrownUps(c, p), run: (p, c, from) => this.changed(c, p, from, (a) => changeRecord(this.db, a.records, a.id, p.kind, p.id, p.data, p.ifRev, now())) },
      "records.remove": { ability: "records.write", grownUp: (p, c) => this.forGrownUps(c, p), run: (p, c, from) => this.changed(c, p, from, (a) => {
        const out = removeRecords(this.db, a.records, a.id, p.kind, p.ids, now());
        return { removed: out.removed, undo: out.removed ? { label: out.removed === 1 ? "Removed" : `${out.removed} removed`, call: "records.restore", params: { kind: p.kind, ids: out.ids } } : null };
      }) },
      "records.restore": { ability: "records.write", grownUp: (p, c) => this.forGrownUps(c, p), run: (p, c, from) => this.changed(c, p, from, (a) => restoreRecords(this.db, a.records, a.id, p.kind, p.ids, now())) },
      // Another applet's records, read only, and only where the asking applet's file says so ("reads": ["chores.done"]).
      "records.read": { ability: "records.write", run: (p, c) => this.readOther(c, p) },
      "matters.set": { ability: "matters.write", run: (p, c) => setMatters(this.db, this.asking(c, p), p, now()) },
      // The calendar. An applet whose file reads `calendar` may ask for events and for a fresh read; the list of
      // calendars (never their links) and how a read went are for Meadow's own settings pages.
      "calendar.events": { ability: "calendar.write", run: (p) => this.plainly(() => ({ events: this.calendars.eventsBetween(String(p.from), String(p.to)), revision: this.calendars.revision })) },
      "calendar.refresh": { ability: "calendar.write", run: () => this.refreshCalendars() },
      "calendar.list": { ability: "settings.write", run: () => ({ calendars: this.calendars.list(), most: CALENDAR_RULES.most, line: this.calendars.statusLine() }) },
      "calendar.result": { ability: "settings.write", run: (p) => this.calendarJobs.get(String(p.job)) ?? { done: true, ok: false, error: "Meadow was restarted in the middle of that. Try again." } },
      "test.calendars": { ability: "test", run: (p) => this.sampleCalendarsFor(p) },
      // The grown-ups' PIN.
      // A child's phone can never use the opening, so it doesn't get to try the pad (or to guess the PIN by script).
      "lock.unlock": { ability: "lock", run: (p, _c, from) => { if (this.lock.isChild(from, this.settings.people)) throw new Refusal(403, "Ask a grown-up.", "grownup"); return this.lock.unlock(from, p.pin, now()); } },
      "lock.close": { ability: "lock", run: (_p, _c, from) => this.lock.close(from) },
      // A pairing code seen on the wall before the PIN was set, changed or removed is no key afterwards: a new code each time.
      "lock.setPin": { ability: "lock", run: (p, _c, from) => { const out = this.lock.setPin(from, this.settings.people, p.pin); this.phone?.renew(); return out; } },
      "lock.clearPin": { ability: "lock", run: (_p, _c, from) => { const out = this.lock.clearPin(from, this.settings.people); this.phone?.renew(); return out; } },
      // The original phone server keeps its adult-phone policy. On a local
      // or encrypted Hub the owner uses the host and the current PIN.
      "lock.managePin": { ability: "lock", run: (p, _c, from) => {
        if (this.phone && !this.phone.identity) throw new Refusal(403, "Use a grown-up's phone.");
        const out = this.lock.managePin(from, p, now());
        this.phone?.renew();
        return out;
      } },
      // The pairing code. With a PIN set it is left out of the state, and showing it is a grown-up thing.
      "phone.code": { ability: "wall.control", grownUp: () => true, run: () => { if(this.phone?.identity)throw new Error("Open Access → Link a screen on the home computer."); if (!this.phone) throw new Error("Meadow wasn't started for phones (--lan)."); return { urls: this.phone.urls(), code: this.phone.code, generation: this.phone.generation }; } },
      // The paired phones, for Settings: whose each is and when it was last seen (never a key). Removing one is a
      // grown-up thing: the PIN on the wall and on a shared phone, never asked on an adult's phone, not from a child's.
      "phone.devices": { ability: "settings.write", run: (_p, _c, from) => this.phones(from) },
      "phone.remove": { ability: "settings.write", grownUp: () => true, run: (p) => this.removePhone(p.device) },
      // A phone says whose it is, once, when it is paired. Changing the answer later is a grown-up thing; so is a
      // first answer that comes long after the pairing (or a child could make an old, unasked phone "Dad's").
      "phone.whose": { ability: "lock", grownUp: (_p, _c, from) => from.person !== undefined || !this.justPaired(from), run: (p, _c, from) => this.whose(from, p.person) },
    };
    this.refresh();
    this.repick();
  }

  start(): void {
    this.nextTick = now() + this.opts.tickMs;
    // One heartbeat a second: alerts appear on time, and the chooser runs every tick.
    this.timers.push(setInterval(() => this.heartbeat(), 1000));
    // A demo on a running PC uses only the fixtures loaded at entry. Never
    // inherit the host's feeds, accounts, subscriptions or background work.
    if(this.opts.pcDemo)return;
    if (this.opts.weather) {
      void this.updateWeather();
      this.timers.push(setInterval(() => void this.updateWeather(), 30 * 60_000));
    }
    if (this.opts.space ?? this.opts.weather) {
      void this.updateSpace();
      this.timers.push(setInterval(() => void this.updateSpace(), 10 * 60_000));
    }
    this.feeds.start();
    this.library.start();
    this.calendars.start(); // now, then each calendar every 15 minutes
  }

  stop(): void {
    closeFeedback(this);
    this.feeds.stop();
    this.library.stop();
    this.calendars.stop();
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  heartbeat(): void {
    const t = now();
    const folded = this.daily(t);
    this.refresh(false);
    const key = this.ctx.alerts.map((a) => a.id).join(",");
    let changed = key !== this.alertKey || folded;
    this.alertKey = key;
    // Dusk and first light reach the screens within a second, so the panels turn with the painting.
    if (this.ctx.sun.night !== this.wasNight) { changed = this.wasNight !== null || changed; this.wasNight = this.ctx.sun.night; }
    if (t >= this.nextTick) {
      this.nextTick = t + this.opts.tickMs;
      // A painting someone asked for keeps its time (a slide's holdMinutes); anything else gives way each turn.
      const holding = this.held !== null && this.held.slide === this.pick.slide && t < this.held.until && this.valid();
      if (!this.focus && !holding) changed = this.repick(undefined, false, true) || changed;
      changed = true; // relevance and countdowns move with time; refresh screens each tick
    } else if (!this.valid()) {
      changed = this.repick(undefined, false) || changed;
    }
    if (changed) this.broadcast();
  }

  /**
   * Once a day (and when the brain starts): fold old records into sums where an applet's file says so (Chores'
   * ticks of a month that is over), erase records removed over 30 days ago; from 3 AM, tonight's copy of the
   * database. The brain folds, not a page, so it happens whatever screens the household has. True if it folded any.
   */
  private daily(t: number): boolean {
    const stamp = `${dayOf(t)} ${new Date(t).getHours() >= 3 ? "copy" : "early"}`;
    if (stamp === this.dailyDay) return false;
    this.dailyDay = stamp;
    let folded = false;
    for (const a of this.reg.applets.values()) {
      if (!a.fold) continue;
      try {
        if (!foldRecords(this.db, a.id, a.fold, t)) continue;
        folded = true;
        for (const kind of [a.fold.from, a.fold.into]) markReaders(this.db, this.reg, a.id, kind, t);
        if (a.cards.length) markStale(this.db, a.id, t);
      } catch (e) {
        console.error(`Folding ${a.name}'s old ${a.fold.from} records failed: ${(e as Error).message}`);
      }
    }
    try {
      purgeRemoved(this.db, t);
      if (nightlyDue(this.db, t)) backup(this.db, "night", t, "", this.opts.backupDir);
    } catch (e) {
      console.error(`Tonight's copy of the database failed: ${(e as Error).message}`);
    }
    return folded;
  }

  /** Recompute signals from saved state. */
  refresh(push = true): void {
    this.settings = getSettings(this.db);
    const devices = this.phone?.devices();
    const identity = JSON.stringify([this.settings.people, devices?.map(d=>[d.id,d.person])]);
    if (identity !== this.memberKey) {
      this.household.reconcile(this.settings.people, devices);
      this.memberKey = identity;
    }
    const t = now();
    this.ctx = computeContext(this.db, this.settings, this.reg.recipes, t, this.reg, { events: (from, to) => this.calendarEvents(from, to), zone: this.calendars.zone });
    // Until the household sets its town, the wall says how to set it up. (Not during checks, which use the sample town.)
    if (this.settings.town.sample && !this.opts.test) {
      this.ctx.signals["setup.wall"] = { data: this.setupData(), relevance: 0.9, reason: "Meadow isn't set up yet", quiet: true };
    }
    let events: TodayEvent[] = [];
    let calendarFailed = false;
    try { const day = dayOf(t); events = this.events(day, addDays(day, 7)); } catch { calendarFailed = true; }
    this.refreshLibrary(t,events,calendarFailed);
    this.today = computeToday({ registry: this.reg, lists: this.ctx.matters, signals: this.ctx.signals, events, t });
    if (this.opts.test || this.morningOn) this.morning = morningOverview({
      today: this.today, ctx: this.ctx, t, people: this.settings.people,
      feeds: calendarFailed ? null : this.calendars.list(), weatherFailed: !!this.weatherError,
    });
    if (push) this.broadcast();
  }

  private refreshLibrary(t:number,events:TodayEvent[],calendarFailed:boolean) {
    const calendars=this.calendars.list().filter(c=>c.on);
    const today=dayOf(t);
    this.library.readings=this.feeds.snapshot({now:t,signals:this.ctx.signals,
      weatherError:this.weatherError,spaceError:this.spaceError,
      calendarCount:calendars.length,eventCount:events.filter(x=>x.day===today).length,
      calendarFailed:calendarFailed||calendars.some(c=>!!c.error||!c.readAt||t-c.readAt>=CALENDAR_RULES.oldAfterMs||t<c.readAt),
      sampleTown:this.settings.town.sample});
    const live=this.library.live(t);
    this.libraryLive=live;
    for(const id of this.libraryIds){
      this.reg.slides.delete(id);
      this.reg.cards.delete(id);
    }
    this.libraryIds.clear();
    for(const card of this.reg.cards.values())if(card.applet&&this.library.hidden(card.applet))delete this.ctx.signals[card.data];
    this.ctx.matters=this.ctx.matters.filter(m=>!this.library.hidden(m.applet));
    // Catalog cards have one host-owned layout and the same quiet hours, priority
    // and "Not now" rules as the bundled slides. They cannot create alerts.
    for(const item of live.cards){
      const id="library-"+item.id;
      this.libraryIds.add(id);
      const scene=this.reg.scenes.has(item.scene)?item.scene:"meadow";
      this.reg.cards.set(id,{id,version:1,name:"From your library",data:id,calls:[],opens:[],
        layout:[{part:"eyebrow",text:"{{heading}}"},{part:"title",text:"{{title}}"},{part:"detail",text:"{{detail}}"}]});
      this.reg.slides.set(id,{id,version:1,name:"From your library",scene,cards:[{card:id,required:true}]});
      if(item.active||(this.held?.slide===id&&t<this.held.until)){
        this.ctx.signals[id]={data:{heading:item.title,title:item.text.slice(0,128),detail:item.detail===item.text?"Tap to open":item.detail},
          reason:item.reason,relevance:item.when==="manual"?0.39:0.73};
      }
    }
  }

  // Triggered by validated changes made outside the existing synchronous call path.
  private libraryChanged(){
    if(!this.ctx)return;
    if(this.focus&&this.library.hidden(this.focus))this.focus=null;
    this.refresh(false);
    if(this.pick&&!this.valid())this.repick(undefined,false);
    this.broadcast();
  }

  chooserInput() {
    return { registry: this.reg, signals: this.ctx.signals, quiet: this.ctx.quiet, recent: this.recent, notNow: this.notNow, shown: this.shown, t: now() };
  }

  /**
   * Choose the slide for this moment. Returns true if what's on screen changed.
   * Each turn a slide stays up counts as a showing, so a long-shown slide gives way.
   */
  repick(prefer?: string, push = true, turn = false): boolean {
    this.held = null;
    this.refresh(false);
    const before = this.pick?.slide;
    const p = choose(this.chooserInput());
    // A note just posted goes up at once (if it may show at all), rather than waiting for the next turn.
    const preferred = prefer ? this.preferredSlide(prefer) : null;
    const chosen = preferred ?? p;
    this.pick = { ...chosen, pickedAt: now() };
    if (chosen.slide === FAMILY) for (const c of chosen.cards) this.shown[c.card] = this.ctx.signals[c.data]?.since ?? 0;
    if (chosen.slide !== before || turn || !this.recent.length) {
      this.recent.unshift(chosen.slide);
      this.recent = this.recent.slice(0, 8);
    }
    if (chosen.slide !== before) {
      this.db.prepare("INSERT INTO picks (at, slide, score, reason) VALUES (?, ?, ?, ?)").run(now(), chosen.slide, chosen.score, chosen.reason || "the painting alone");
    }
    if (push) this.broadcast();
    return chosen.slide !== before;
  }

  private preferredSlide(kind: string): Pick | null {
    if (this.ctx.quiet || this.focus) return null;
    const slide = this.reg.slides.get(kind);
    if (!slide) return null;
    const p = choose({ ...this.chooserInput(), recent: [] });
    return p.slide === kind ? p : null;
  }

  /** Is what's on screen still showable? A slide someone asked for keeps its turn, even in quiet hours. */
  private valid(): boolean {
    const inp = this.chooserInput();
    const held = this.held && this.held.slide === this.pick.slide && now() < this.held.until;
    return stillValid(this.pick, held ? { ...inp, quiet: false } : inp);
  }

  /**
   * Show a slide a person asked for, now (tapping the pinned note, say), and keep it up for one turn.
   * Refused if its cards have nothing to show or an applet is open.
   */
  show(slide: unknown): { slide: string } {
    if (typeof slide !== "string" || !this.reg.slides.has(slide)) throw new Error("Unknown slide.");
    if (this.focus) throw new Error("Close the applet first.");
    this.refresh(false);
    const wasHolding=this.held;
    if(this.libraryIds.has(slide)){
      this.held={slide,until:now()+30_000};
      this.refresh(false);
    }
    const p = pickFor(this.chooserInput(), slide);
    this.held=wasHolding;
    if (!p) throw new Error("There's nothing to show there right now.");
    const before = this.pick?.slide;
    this.nextTick = now() + this.opts.tickMs;
    const hold = this.reg.slides.get(slide)!.holdMinutes;
    this.held = { slide, until: hold ? now() + hold * 60_000 : this.nextTick };
    this.pick = { ...p, pickedAt: now() };
    this.recent.unshift(slide);
    this.recent = this.recent.slice(0, 8);
    if (slide !== before) this.db.prepare("INSERT INTO picks (at, slide, score, reason) VALUES (?, ?, ?, ?)").run(now(), slide, p.score, p.reason);
    return { slide };
  }

  private tryShow(slide: string): void {
    try { this.show(slide); } catch { /* nothing to show: the chooser carries on */ }
  }

  /** Mark a note done. If this tap is what cleared it, the screen is told how to undo it. */
  private markDone(p: Record<string, unknown>) {
    const before = typeof p.id === "string" ? getNote(this.db, p.id) : null;
    const n = finishNote(this.db, p);
    if (before?.status !== "open") return n;
    return { ...n, undo: { label: "Note cleared", call: "notes.reopen", params: { id: n.id, revision: n.revision } } };
  }

  setFocus(applet: unknown): { focus: string | null } {
    if (applet !== null && (typeof applet !== "string" || !this.reg.applets.has(applet))) throw new Error("Unknown applet.");
    if(typeof applet==="string"&&this.library.hidden(applet))throw new Error("This applet is disabled.");
    const was = this.focus;
    this.focus = applet as string | null;
    if (was && !this.focus) {
      this.nextTick = now() + this.opts.tickMs;
      this.repick(undefined, false);
    }
    return { focus: this.focus };
  }

  hide(slide: unknown): { hiddenUntil: number } {
    if (typeof slide !== "string" || !this.reg.slides.has(slide)) throw new Error("Unknown slide.");
    const until = now() + 30 * 60_000;
    if (slide === FAMILY) {
      // "Not now" rests the cards that were showing. A card that wasn't there still comes up.
      for (const c of this.pick?.slide === FAMILY ? this.pick.cards : []) this.notNow[`card:${c.card}`] = until;
    } else {
      if (this.reg.slides.get(slide)!.cards.length === 0) throw new Error("The painting can't be hidden.");
      this.notNow[slide] = until;
    }
    setKV(this.db, "wall.notNow", this.notNow);
    this.nextTick = now() + this.opts.tickMs;
    this.repick(undefined, false);
    return { hiddenUntil: until };
  }

  /** The new settings, plus what the change means on the wall in plain words (`changes`). */
  changeSettings(input: Record<string, unknown>): Settings & { changes: string[]; calendarJob?: string } {
    // `calendars` (the whole list) is the calendar's own: its links are read behind, and `calendar.result` says how it went.
    const { calendars, ...p } = input;
    const before = getSettings(this.db);
    const s = updateSettings(this.db, p);
    if (JSON.stringify(before.people) !== JSON.stringify(s.people)) markPeopleChanged(this.db, this.reg, now());
    if ("town" in p && this.opts.weather) void this.updateWeather();
    const out = { ...s, changes: describeChanges(before, s, now()) };
    if (calendars === undefined) return out;
    this.settings = s; // a person added in the same save can be given a calendar
    return { ...out, calendarJob: this.calendarJob(() => this.calendars.setAll(calendars as never)) };
  }

  // ---- the calendar ---------------------------------------------------------------------------------------------

  /** Events between two days from what was kept, remembered until the events, the calendars or the people change. */
  private calendarEvents(from: string, to: string): WallEvent[] {
    const key = `${this.calendars.revision}|${from}|${to}|${JSON.stringify(this.settings.people)}`;
    if (this.calendarSeen?.key !== key) this.calendarSeen = { key, events: this.calendars.eventsBetween(from, to) };
    return this.calendarSeen.events;
  }

  /** The calendar's refusals are plain sentences, safe to show (and never carry a link): pass them on as the wall's own. */
  private plainly<T>(run: () => T): T {
    try { return run(); } catch (e) { throw e instanceof CalendarRefusal ? new Refusal(400, e.message) : e; }
  }

  /**
   * Reading a calendar's link takes a moment, and a request is answered at once. So the reading goes on behind, the
   * reply carries a ticket (`job`), and the settings page asks `calendar.result { job }` until it says `done`.
   * Screens that only show events need no ticket: the state they get moves when the read is in.
   */
  private calendarJob(work: () => Promise<unknown>): string {
    const id = randomUUID().slice(0, 8);
    const job: { done: boolean; ok?: boolean; result?: unknown; error?: string } = { done: false };
    this.calendarJobs.set(id, job);
    if (this.calendarJobs.size > 30) this.calendarJobs.delete(this.calendarJobs.keys().next().value!);
    work().then(
      (result) => Object.assign(job, { done: true, ok: true, result }),
      (e) => {
        if (!(e instanceof CalendarRefusal)) console.error(`Calendar: ${(e as Error).message}`);
        Object.assign(job, { done: true, ok: false, error: e instanceof CalendarRefusal ? e.message : "Meadow couldn't do that with the calendars. Try again." });
      },
    ).finally(() => this.refresh());
    return id;
  }

  /** "Refresh now": at most once a minute. Answers at once with when each calendar was last read; the reads go on behind. */
  private refreshCalendars() {
    const { due, againAt } = this.calendars.refreshNowDue();
    const job = due ? this.calendarJob(() => this.calendars.refreshNow()) : null;
    return { refreshed: due, againAt, job, calendars: this.calendars.state().calendars };
  }

  /** With `calendarSample`, links are answered from saved files; a check can make some of them fail (`test.calendars { down }`). */
  private calendarFetch(): CalendarFetch | undefined {
    if (!this.opts.calendarSample) return this.opts.calendarFetch;
    const sample = sampleCalendars(now, zone(), () => this.settings.people).fetch;
    return async (url, init) => {
      if ([...this.calendarDown].some((name) => url.endsWith(`/${name}.ics`))) return new Response("Down for a while", { status: 503 });
      if (url.endsWith("/page.html")) return new Response("<!doctype html><title>Sign in</title><p>Sign in to see this calendar.</p>", { headers: { "content-type": "text/html" } });
      return sample(url, init);
    };
  }

  /** For checks and previews: add the sample family's three calendars (`add`), and say which of them are down (`down: ["work"]`). */
  private sampleCalendarsFor(p: Record<string, unknown>) {
    if (!this.opts.calendarSample) throw new Error("Start Meadow with --calendar-sample first.");
    if (Array.isArray(p.down)) this.calendarDown = new Set(p.down.map(String));
    if (!p.add) return { job: null };
    const have = new Set(this.calendars.list().map((c) => c.name));
    const wanted = sampleCalendars(now, zone(), () => this.settings.people).calendars.filter((c) => !have.has(c.name));
    return { job: this.calendarJob(async () => { for (const c of wanted) await this.calendars.add(c); return { calendars: this.calendars.list() }; }) };
  }

  /** The screen's Automatic picture level changed: keep it (so a restart begins there) and show it in settings. */
  setLevel(p: Record<string, unknown>, from: Asker = WALL): ScreenLevel {
    const key = from.phone ? `screen.level.${from.device}` : "screen.level";
    const level = p.level as Level;
    if (!LEVELS.includes(level)) throw new Error(`Unknown picture level: ${String(p.level)}`);
    const before = getKV<ScreenLevel | null>(this.db, key, null);
    const down = LEVELS.indexOf(level) > LEVELS.indexOf(before?.level ?? "balanced");
    const fps = Number(p.fps);
    const rec: ScreenLevel = {
      level,
      fps: Number.isFinite(fps) && fps > 0 ? Math.round(fps * 10) / 10 : null,
      why: typeof p.why === "string" ? p.why.slice(0, 160) : "",
      at: now(),
      downAt: down ? now() : before?.downAt ?? 0,
    };
    setKV(this.db, key, rec);
    if (!this.opts.test) console.log(`Picture: ${level}${rec.why ? ` (${rec.why})` : ""}`);
    return rec;
  }

  moveClock(p: Record<string, unknown>): { offsetMs: number } {
    if (typeof p.at === "string") {
      // "It is 4:00 PM" (today, or on `day`): { at: "16:00", day?: "2026-12-12" }
      const day = p.day === undefined ? dayOf(now()) : p.day;
      if (!isDay(day)) throw new Error("day must look like 2026-12-11.");
      setOffset(momentAt(day, p.at) - Date.now());
    } else {
      const by = Number(p.byMs ?? 0);
      if (!Number.isFinite(by)) throw new Error("byMs must be a number.");
      setOffset(getOffset() + by);
    }
    setKV(this.db, "test.clockOffset", getOffset());
    if (p.tick) this.nextTick = 0;
    this.heartbeat();
    if (this.opts.weather && p.weather) void this.updateWeather();
    return { offsetMs: getOffset() };
  }

  async updateWeather(): Promise<void> {
    const { lat, lon } = this.settings.town;
    try {
      await refreshWeather(this.db, lat, lon, this.opts.fetcher ?? httpFetcher, now());
      this.weatherError = null;
    } catch (e) {
      this.weatherError = (e as Error).message;
    }
    this.refresh();
  }

  async updateSpace(): Promise<void> {
    try {
      await refreshSpace(this.db, this.opts.spaceFetcher ?? spaceHttpFetcher, now());
      this.spaceError = null;
    } catch (e) {
      this.spaceError = (e as Error).message;
    }
    this.refresh();
  }

  /**
   * Who may do what. Meadow's own screen may do anything but test (and has no records: it is no applet); cards
   * only their listed calls; applets the abilities they list, plus their own records and cards if they declare any.
   */
  allowed(caller: Caller, method: string): boolean {
    const m = this.methods[method];
    if (!m) return false;
    if (m.ability === "test") return this.opts.test && caller === "shell";
    if (m.ability === "lock") return caller === "shell"; // Meadow's own pages: the number pad, "whose phone"
    if (caller === "shell") return (m.ability !== "records.write" && m.ability !== "matters.write") || this.opts.test;
    if (caller.startsWith("card:")) return this.reg.cards.get(caller.slice(5))?.calls.includes(method) ?? false;
    if (caller.startsWith("applet:")) { const a = this.reg.applets.get(caller.slice(7)); return a ? abilitiesOf(a).includes(m.ability) : false; }
    return false;
  }

  /** `from`: which screen is asking (the wall's own, unless a phone). It decides the grown-up things. */
  call(caller: Caller, method: string, params: Record<string, unknown>, from: Asker = WALL): unknown {
    const m = this.methods[method];
    if (!m) throw new Refusal(404, `Unknown request: ${method}`);
    if (caller.startsWith("applet:") && this.library.hidden(caller.slice(7))) throw new Refusal(403, "This applet is disabled.");
    if (!this.allowed(caller, method)) throw new Refusal(403, `${caller} may not ${method}.`);
    const tier = ABILITIES[m.ability]?.tier ?? 1;
    if (tier >= 3) throw new Refusal(403, "That can't be done from the wall.");
    if (m.grownUp?.(params, caller, from)) this.lock.need(from, this.settings.people, now());
    const out = m.run(params, caller, from);
    this.refresh(false);
    if (!this.valid()) this.repick(undefined, false);
    this.broadcast();
    return out;
  }

  /**
   * A request from a paired phone. Its own pages may change settings, use the number pad, say whose phone it is
   * and show the code that connects another phone (a grown-up thing: with a PIN set an adult's phone is never
   * asked, a shared phone is asked for the PIN, a child's phone is refused); everything else it asks as an applet
   * whose file says `"phone": true`, checked exactly as on the wall.
   */
  callFromPhone(from: Asker, caller: Caller, method: string, params: Record<string, unknown>): unknown {
    if (caller === "shell") {
      if (!PHONE_PAGES_MAY.has(method)) throw new Refusal(403, "A phone's own pages can only change settings.");
    } else if (caller.startsWith("applet:")) {
      const a = this.reg.applets.get(caller.slice(7));
      if (!a) throw new Refusal(403, "Unknown applet.");
      if (!a.phone) throw new Refusal(403, `${a.name} doesn't open on a phone.`);
    } else {
      throw new Refusal(403, "A phone can't ask as a card.");
    }
    return this.call(caller, method, params, { ...from, phone: true });
  }

  /** The applet a records or matters request is for: the one asking. (In checks, Meadow's own screen names one: `applet`.) */
  private asking(caller: Caller, p: Record<string, unknown>): Applet {
    const id = caller.startsWith("applet:") ? caller.slice(7) : this.opts.test && caller === "shell" && typeof p.applet === "string" ? p.applet : "";
    const a = this.reg.applets.get(id);
    if (!a) throw new Refusal(403, "Only an applet has records.");
    return a;
  }

  /** Is this a change to a record kind its applet keeps for grown-ups (`grownUps` in applet.json)? */
  private forGrownUps(caller: Caller, p: Record<string, unknown>): boolean {
    return this.asking(caller, p).grownUps.includes(String(p.kind));
  }

  /**
   * Run a change to an applet's records, then mark the applets that read that kind as needing a fresh look, and the
   * applet itself: the page that made the change hands in a new list, but that hand-in can be lost (a phone out of
   * Wi-Fi range right after a tick), and the painting must not keep saying "2 chores left" for days.
   */
  private changed<T>(caller: Caller, p: Record<string, unknown>, from: Asker, run: (a: Applet) => T): T {
    const a = this.asking(caller, p);
    // The kind the brain folds old records into (`fold.into`, like Chores' stars per month) is the brain's alone:
    // no page, phone or laptop can hand in a made-up one. Everyone can still read it.
    if (a.fold?.into === p.kind) throw new Refusal(403, `Only Meadow itself writes the ${String(p.kind)} records of ${a.name}. Nothing else can change them.`);
    const before = typeof p.kind === "string" ? kindRev(this.db, a.id, p.kind) : 0;
    const out = run(a);
    if (typeof p.kind === "string" && kindRev(this.db, a.id, p.kind) !== before) {
      markReaders(this.db, this.reg, a.id, p.kind, now());
      if (a.cards.length) markStale(this.db, a.id, now());
    }
    return out;
  }

  /** `records.read { from: "chores.done" }`: list another applet's records. Nothing here can change them. */
  private readOther(caller: Caller, p: Record<string, unknown>) {
    const a = this.asking(caller, p);
    const from = String(p.from ?? "");
    if (!crossReads(a).includes(from)) throw new Refusal(403, `${a.name} doesn't read "${from}". Its file would have to say so: "reads": ["${from}"].`);
    const [other, kind] = from.split(".");
    return listRecords(this.db, this.reg.applets.get(other)!.records, other, kind);
  }

  /** Was this phone paired in the last quarter hour? Then whoever paired it is still holding it. */
  private justPaired(from: Asker): boolean {
    const d = this.phone?.devices().find((x) => x.id === from.device);
    // By the wall's clock or the PC's: a check may have moved the first.
    return Boolean(d) && Math.min(Math.abs(now() - d!.pairedAt), Math.abs(Date.now() - d!.pairedAt)) < 15 * 60_000;
  }

  /** A phone says whose it is: a person's id, or null for "It's shared". */
  private whose(from: Asker, person: unknown) {
    if (!from.phone || !this.phone) throw new Refusal(403, "Only a paired phone says whose it is.");
    if (person !== null && !this.settings.people.some((x) => x.id === person)) throw new Error("Pick one of the household's people, or \"It's shared\".");
    // A child's phone can't rename itself, PIN or no PIN (or it could become "Dad's" and set the PIN first). Only in
    // the quarter hour after pairing, when whoever paired it is still holding it, can a wrong tap be put right.
    if (this.lock.isChild(from, this.settings.people) && !this.justPaired(from)) throw new Refusal(403, "Ask a grown-up.", "grownup");
    const d = this.phone.setPerson(from.device, person as string | null);
    return { device: d.id, person: d.person ?? null };
  }

  /** `here`: the phone that is asking. A person who has left the household makes theirs a shared phone. */
  private phones(from: Asker) {
    if (!this.phone) throw new Error("Meadow wasn't started for phones (--lan).");
    const known = (id: unknown) => this.settings.people.some((x) => x.id === id);
    return {
      most: MAX_DEVICES,
      phones: this.phone.devices().map((d) => ({
        id: d.id, person: known(d.person) ? (d.person as string) : null, said: d.person !== undefined,
        pairedAt: d.pairedAt, seenAt: d.seenAt ?? d.pairedAt, here: from.phone && from.device === d.id,
      })),
    };
  }

  private removePhone(device: unknown): { removed: true } {
    if (!this.phone) throw new Error("Meadow wasn't started for phones (--lan).");
    if (typeof device !== "string" || !this.phone.remove(device)) throw new Refusal(404, "That phone isn't connected any more.");
    deleteKV(this.db, `screen.level.${device}`);
    this.lock.close({ device, phone: true });
    return { removed: true };
  }

  setupData(): Record<string, unknown> {
    if (!this.phone || this.phone.identity) return { local: this.localSettings };
    const [first, second] = this.phone.urls();
    const bare = (u?: string) => u?.replace(/^http:\/\//, "") ?? "";
    // A second address only when the first is the box's network name (meadow.local), which some phones can't use.
    // With a PIN set, the code isn't shown to whoever walks past: it is asked for (`phone.code`).
    return { url: bare(first), also: first?.includes(".local:") ? bare(second) : "", code: this.lock.hasPin() || this.phone.identity ? "" : this.phone.code.replace(/^(\d{3})(\d{3})$/, "$1 $2") };
  }

  /** The parts of the state applets may be handed, by name (see slicesOf in registry.ts). `me`: whose phone is asking; null on the wall. */
  private slices(me: string | null, forPhone: boolean) {
    const t = now();
    const revs = recordRevs(this.db);
    const out: Record<string, unknown> = {
      members: this.settings.members,
      people: this.settings.people,
      // For every applet: the wall's day and time zone, whether a PIN exists, whose phone this is.
      meadow: { day: dayOf(t), tz: zone(), version: VERSION, pin: this.lock.hasPin(), me, phone: forPhone },
      // For an applet that reads `calendar`: each calendar's name, colors, on/off and last read (never its link), a
      // counter that moves when events change, the quiet "Updated 4 minutes ago" line, and where a phone finds Meadow.
      calendar: { ...this.calendars.state(), address: this.phone?.urls()[0]?.replace(/^http:\/\//, "") ?? "" },
    };
    if (!forPhone) {
      const session = getSession(this.db);
      out.timers = runningTimers(this.db);
      out.cooking = { session, recipe: session ? this.reg.recipes.get(session.recipeId) ?? null : null, recipes: [...this.reg.recipes.values()].map((r) => ({ id: r.id, title: r.title })) };
      out.notes = openNotes(this.db);
    }
    for (const a of this.reg.applets.values()) {
      // An applet's own counters, and the counter of each kind it reads from another applet.
      if (Object.keys(a.records).length) out[`@${a.id}`] = { revs: Object.fromEntries(Object.keys(a.records).map((k) => [k, revs[a.id]?.[k] ?? 0])) };
      for (const r of crossReads(a)) { const [other, kind] = r.split("."); out[r] = { rev: revs[other]?.[kind] ?? 0 }; }
    }
    return out;
  }

  /** Reuse the household snapshot, but the local PIN window and graphics belong to one screen. */
  forScreen(state: ReturnType<Wall["state"]>, from: Asker) {
    if (!from.phone) return state;
    return {
      ...state,
      lock: this.lock.state(from, this.settings.people, state.now),
      screen: getKV<ScreenLevel | null>(this.db, `screen.level.${from.device}`, null),
    };
  }

  state() {
    const t = now();
    const pin = this.lock.hasPin();
    return {
      seq: ++this.seq,
      boot: this.boot,
      now: t,
      day: dayOf(t),
      tz: zone(),
      version: VERSION,
      test: this.opts.test,
      tickMs: this.opts.tickMs,
      settings: {
        town: this.settings.town, members: this.settings.members, people: this.settings.people, quality: this.settings.quality, nightLook: this.settings.nightLook,
        quietHours: this.settings.quietHours, collection: this.settings.collection, theme: this.settings.theme,
      },
      sun: this.ctx.sun,
      quiet: this.ctx.quiet,
      pick: this.pick,
      library: this.libraryLive,
      signals: this.ctx.signals,
      alerts: this.ctx.alerts,
      focus: this.focus,
      // What the Today board shows (src/core/today.ts).
      today: this.today,
      ...((this.opts.test || this.morningOn) && { morningOn:this.morningOn, morning: this.held && t < this.held.until ? null : this.morning }),
      // Each record kind's counter: a page lists again when one of its own moves.
      recordRevs: recordRevs(this.db),
      // Applets whose list of what matters needs working out again; the wall loads each unseen.
      stale: staleApplets(this.db, this.reg, t).filter(id=>!this.library.hidden(id)),
      // Whether a PIN exists and whether this screen is open. Never the digits.
      lock: this.lock.state(WALL, this.settings.people, t),
      // When the last nightly copy of the database was made.
      backup: lastBackup(this.db),
      weatherError: this.weatherError,
      spaceError: this.spaceError,
      screen: getKV<ScreenLevel | null>(this.db, "screen.level", null),
      // With a PIN set, the pairing code is left out (`locked`); ask for it with `phone.code`.
      phone: this.phone ? { encrypted: !!this.phone.identity, urls: this.phone.urls(), code: pin || this.phone.identity ? "" : this.phone.code, locked: pin, generation: this.phone.generation } : null,
      localSettings: this.localSettings,
      // What applets may be shown, by the reads they declare. The screen passes on only those.
      slices: this.slices(null, false),
    };
  }

  /**
   * What a paired phone's stream carries: the time, the people, the record counters, Today, the applets marked
   * for phones and the reads they declare. Not the pairing code, the picture settings or what the wall is showing.
   */
  phoneState(from: Asker) {
    const t = now();
    const me = this.settings.people.some((p) => p.id === from.person) ? (from.person as string) : null;
    const s = this.settings;
    return {
      seq: ++this.seq,
      boot: this.boot,
      now: t,
      day: dayOf(t),
      tz: zone(),
      version: VERSION,
      test: this.opts.test,
      // Whose phone this is. `asked`: false until it has said (then the page asks "Whose phone is this?" once).
      me: { device: from.device, person: me, asked: from.person !== undefined },
      settings: { town: s.town, members: s.members, people: s.people, quietHours: s.quietHours, collection: s.collection, theme: s.theme },
      today: this.today,
      recordRevs: recordRevs(this.db),
      lock: this.lock.state({ ...from, phone: true }, s.people, t),
      backup: lastBackup(this.db),
      weatherError: this.weatherError,
      library: this.libraryLive,
      applets: this.appletsFor(true),
      slices: this.slices(me, true),
    };
  }

  /** A copy of the household's whole database, for an adult's phone to keep (Settings, "Save a copy to this phone"). */
  copyForPhone(from: Asker): { name: string; bytes: Buffer } {
    if (!this.lock.isAdult({ ...from, phone: true }, this.settings.people)) throw new Refusal(403, "Only a grown-up's phone can save a copy.", "grownup");
    const out = copyBytes(this.db, now());
    if (!out) throw new Error("There's nothing saved to copy.");
    return out;
  }

  /** The applets as pages need them. `phone`: only those a paired phone may open. */
  appletsFor(phone: boolean) {
    return Object.fromEntries([...this.reg.applets].filter(([, a]) => !phone || (a.phone&&!this.library.hidden(a.id))).map(([id, a]) => [id, {
      id, name: a.name, entry: a.entry, phone: a.phone, launcher: a.launcher,
      // `reads` and `abilities` as the host uses them: what the file declares plus what it earns (see registry.ts).
      reads: slicesOf(a), abilities: abilitiesOf(a),
      records: Object.keys(a.records), cards: a.cards.map((c) => `${id}.${c}`), grownUps: a.grownUps,
    }]));
  }

  broadcast(): void {
    if (!this.listeners.size) return;
    const s = this.state();
    for (const l of this.listeners) l(s);
  }
}
