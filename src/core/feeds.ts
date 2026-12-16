import { now } from "./clock.ts";
import type { DB } from "./db.ts";
import { calendar, daylight, space, weather } from "./feed-local.ts";
import { FEED_SPECS, result, type Entry, type FeedId, type FeedInput, type FeedResult } from "./feed-spec.ts";
import { sourceJobs, type Job, type OptionalId, type Update } from "./feed-sources.ts";

export { FEED_SPECS, FEED_VERSION, type FeedId, type FeedInput, type FeedResult, type FeedSpec, type FeedStatus } from "./feed-spec.ts";

// One cache per brain. Optional readings never go into SQLite or backups.
// A refresh can only replace its own feed. Losing a service leaves other readers running.
class FeedCache {
  #entries = new Map<OptionalId, Entry>();
  #timers: ReturnType<typeof setInterval>[] = [];
  #run: AbortController | null = null;

  get(id: OptionalId): Entry | undefined {
    return this.#entries.get(id);
  }

  start(jobs: Job[], changed: () => void): void {
    if (this.#run) return;
    const run = this.#run = new AbortController();
    for (const { id, read } of jobs) {
      if (!read) {
        this.#entries.set(id, { failed: true });
        continue;
      }
      let busy = false;
      const poll = async () => {
        if (busy || run.signal.aborted) return;
        busy = true;
        const signal = AbortSignal.any([run.signal, AbortSignal.timeout(5000)]);
        let update: Update;
        try { update = await read(signal, now()); }
        catch { update = "retry"; }
        busy = false;
        if (run.signal.aborted) return; // Includes replies arriving after a stop and restart.
        const previous = this.#entries.get(id)?.reading;
        if (update === "retry") this.#entries.set(id, { failed: true, reading: previous });
        else if (update === "missing" || update === "error") this.#entries.set(id, { failed: update === "error" });
        else this.#entries.set(id, { reading: update });
        changed();
      };
      this.#timers.push(setInterval(poll, FEED_SPECS[id].refreshMs).unref());
      void poll();
    }
    if (jobs.some(j => !j.read)) changed();
  }

  stop(): void {
    this.#run?.abort();
    this.#run = null;
    for (const timer of this.#timers) clearInterval(timer);
    this.#timers.length = 0;
    this.#entries.clear();
  }
}

export class Feeds {
  #db: DB;
  #changed: () => void;
  #cache = new FeedCache();

  constructor(db: DB, changed: () => void) {
    this.#db = db;
    this.#changed = changed;
  }

  start(): void {
    // The standalone trial translates --offline to --no-weather. Never mix a test family with live data.
    const disabled = ["--offline", "--no-weather", "--test", "--weather-sample", "--space-sample", "--calendar-sample"];
    if (process.env.NODE_TEST_CONTEXT || disabled.some(flag => process.argv.includes(flag))) return;
    this.#cache.start(sourceJobs(process.env, fetch), this.#changed);
  }

  stop(): void {
    this.#cache.stop();
  }

  snapshot(input: FeedInput): Record<string, FeedResult> {
    const readers: Record<FeedId, () => Entry | undefined> = {
      weather: () => weather(this.#db, input),
      space: () => space(this.#db, input),
      daylight: () => daylight(input),
      calendar: () => calendar(input),
      lights: () => this.#cache.get("lights"),
      indoor: () => this.#cache.get("indoor"),
      air: () => this.#cache.get("air"),
    };
    const output: Record<string, FeedResult> = {};
    for (const id of Object.keys(FEED_SPECS) as FeedId[]) {
      try { output[id] = result(id, readers[id](), input.now); }
      catch { output[id] = result(id, { failed: true }, input.now); }
    }
    return output;
  }
}
