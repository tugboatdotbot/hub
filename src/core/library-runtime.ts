// The same interpreter drives a preview, a household screen and scheduled cards.
// Untrusted creations are data. Only the brain can choose fields or change progress.
import { dayOf } from "../shared/days.js";
import {
  configure,
  defaults,
  describe,
  ensure,
  sources,
  validate,
  type Entry,
  type Readings,
  type Source,
} from "./blueprint.ts";

export type Progress = { day: string; revision: number; done: number[]; count: number; changedAt: number | null };
export function progress(t: number, old?: Progress): Progress {
  const day = dayOf(t);
  return old?.day === day ? old : { day, revision: old?.revision ?? 0, done: [], count: 0, changedAt: null };
}
export function operate(entry: Entry, old: Progress | undefined, p: any, t: number) {
  const cur = progress(t, old);
  ensure(p.day === cur.day && p.revision === cur.revision, "This has changed. Please check the latest version.");
  const next = { ...cur, revision: cur.revision + 1, changedAt: t };
  if (entry.recipe.tool === "check") {
    ensure(
      p.op === "toggle" && Number.isInteger(p.index) && p.index >= 0 && p.index < (entry.config.items?.length ?? 0),
      "Choose a task on this list."
    );
    next.done = cur.done.includes(p.index)
      ? cur.done.filter((i) => i !== p.index)
      : [...cur.done, p.index].sort((a, b) => a - b);
  } else if (entry.recipe.tool === "count") {
    ensure(p.op === "plus" || p.op === "minus", "Choose plus or minus.");
    next.count += p.op === "plus" ? 1 : -1;
    ensure(next.count >= 0 && next.count <= 9999, "That’s the end of this counter.");
  } else throw new Error("This view is read-only.");
  return next;
}
const samples: Record<Source, [string, string, Record<string, number | string>]> = {
  weather: ["Forecast", "68°F · Light breeze", { tempC: 20, rainPct: 10 }],
  indoor: ["Indoors", "75°F · 48% humidity", { tempC: 24, humidityPct: 48 }],
  air: ["Air quality", "US AQI 32", { aqi: 32 }],
  daylight: ["Daylight", "Sunset at 7:45 pm", {}],
  lights: ["Lighting", "2 of 4 lights on", { on: 2, total: 4 }],
  space: ["Space weather", "Quiet sky · Kp 2", { kp: 2 }],
  calendar: ["Calendar", "3 events today", { count: 3 }],
};
export function example(t: number, missing = false): Readings {
  return Object.fromEntries(
    sources.map((id) => {
      const [name, summary, values] = samples[id];
      return [
        id,
        {
          id,
          name,
          summary: missing ? "No reading" : summary,
          status: missing ? "missing" : "fresh",
          asOf: missing ? null : t,
          values: missing ? {} : id === "daylight" ? { sunset: t + 30 * 60000 } : values,
        },
      ];
    })
  );
}
function reading(feeds: Readings, k: Source, v: string) {
  const f = feeds[k];
  const n = f?.values[v];
  return f?.status === "fresh" && typeof n === "number" && Number.isFinite(n) ? n : null;
}
function compareAir(f: Readings) {
  const inside = reading(f, "indoor", "tempC"),
    outside = reading(f, "weather", "tempC");
  const air = reading(f, "air", "aqi"),
    rain = reading(f, "weather", "rainPct"),
    humidity = reading(f, "indoor", "humidityPct");
  if (inside === null || outside === null || air === null || rain === null || humidity === null) return null;
  if (air > 50) return "Air quality is above the good range";
  if (rain >= 40) return "Rain is possible soon";
  if (outside < 12) return "Chilly outside";
  if (outside >= inside - 1) return "Little cooling from outside";
  return "Cooler outside · " + Math.round(humidity) + "% humidity indoors";
}
// Resolve the start on this local date once, then use elapsed time. A
// repeated hour chooses the earlier instant. A skipped time moves forward
// by the size of the gap. Recomputing on the next date ends late reminders.
function dailyWindow(date: Date, time: string) {
  const start = new Date(date.getTime());
  start.setHours(Number(time.slice(0, 2)), Number(time.slice(3)), 0, 0);
  const elapsed = date.getTime() - start.getTime();
  return elapsed >= 0 && elapsed < 60 * 60_000;
}

export function view(entry: Entry, t: number, feeds: Readings, old?: Progress) {
  const { recipe: r, config: c } = entry;
  const state = progress(t, old);
  const rows = r.feeds.map((id) => {
    const f = feeds[id];
    return {
      id,
      name: f?.name ?? samples[id][0],
      status: f?.status ?? "missing",
      summary: f?.summary || "No reading",
      asOf: f?.asOf ?? null,
    };
  });
  const tasks = (c.items ?? []).map((text, index) => ({ text, index, done: state.done.includes(index) }));
  const left = tasks.filter((i) => !i.done);
  const finished = r.tool === "check" && !left.length;
  const fresh = rows.every((x) => x.status === "fresh");
  const airCheck = r.tool === "windows" ? compareAir(feeds) : null;
  const text =
    r.tool === "count"
      ? state.count + " today"
      : r.tool === "check"
        ? finished
          ? "All done for today"
          : left[0].text
        : r.tool === "windows"
          ? (airCheck ?? "Waiting for current temperature, humidity, rain and air readings")
          : rows.map((row) => (row.status === "fresh" ? row.summary : row.name + " · " + row.status)).join("  /  ");
  const date = new Date(t);
  const sunset = reading(feeds, "daylight", "sunset");
  // A late-night reminder ends when daily progress rolls over at midnight.
  const scheduled =
    r.when === "daily"
      ? (!c.days || c.days.includes(date.getDay())) && dailyWindow(date, c.time ?? "00:00")
      : r.when === "rain"
        ? (reading(feeds, "weather", "rainPct") ?? -1) >= 50
        : r.when === "storm"
          ? (reading(feeds, "space", "kp") ?? -1) >= 5 && (date.getHours() >= 18 || date.getHours() < 6)
          : r.when === "sunset"
            ? sunset !== null && t >= sunset - 45 * 60000 && t <= sunset + 15 * 60000
            : r.when === "lights-on"
              ? (reading(feeds, "lights", "on") ?? 0) > 0
              : ["card", "slide", "scene"].includes(r.kind);
  const ready = r.tool === "windows" ? fresh && airCheck !== null : r.tool !== "brief" || fresh;
  const active = scheduled && !finished && ready;
  const detail =
    r.tool === "check" ? state.done.length + " of " + tasks.length + " done" : r.tool === "count" ? "Shared daily count" : text;
  return {
    title: c.title,
    kind: r.kind,
    tool: r.tool,
    scene: r.scene,
    when: r.when,
    time: c.time,
    days: c.days,
    day: state.day,
    revision: state.revision,
    count: state.count,
    changedAt: state.changedAt,
    tasks,
    rows,
    text,
    detail,
    active,
    finished,
    reason:
      r.when === "daily" ? "Scheduled for " + c.time : (describe(r).description.split(". ").at(-1) ?? "Added to the wall"),
  };
}
export function checkEntry(input: Entry) {
  const recipe = validate(input.recipe);
  const config = configure(recipe, input.config ?? defaults(recipe));
  const t = new Date(2026, 5, 14, 8, 0).getTime();
  for (const missing of [false, true]) {
    const render = view({ recipe, config }, t, example(t, missing));
    ensure(
      render.text.length > 0 && render.title === config.title && render.rows.length === recipe.feeds.length,
      "The preview could not be built."
    );
    if (missing && recipe.tool === "windows") ensure(!render.active, "Cannot compare missing conditions.");
  }
  if (recipe.tool === "check" || recipe.tool === "count") {
    const p = operate(
      { recipe, config },
      undefined,
      { day: dayOf(t), revision: 0, op: recipe.tool === "check" ? "toggle" : "plus", index: 0 },
      t
    );
    ensure(
      p.revision === 1 && progress(t + 86400000, p).count === 0 && !progress(t + 86400000, p).done.length,
      "Could not reset at midnight."
    );
  }
  return { recipe, config };
}
