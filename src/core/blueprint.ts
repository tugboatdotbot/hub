// Public recipes are a small vocabulary, never code or household text.
// Changing this format also changes what can cross the sharing boundary.
import { createHash } from "node:crypto";

import { FEED_SPECS, type FeedId, type FeedResult } from "./feed-spec.ts";

export const sources = Object.keys(FEED_SPECS) as FeedId[];
export type Source = FeedId;
export type Reading = FeedResult;
export type Readings = Partial<Record<Source, Reading>>;
export const kinds = ["applet", "card", "slide", "automation", "scene", "collection"] as const;
export const tools = ["check", "count", "brief", "windows"] as const;
export const triggers = ["manual", "daily", "rain", "sunset", "storm", "lights-on"] as const;
export const topics = {
  pets: ["Pet care", "Feed the pet", "Refresh water"],
  plants: ["Plant care", "Check the soil", "Water if needed"],
  garden: ["Garden round", "Check pots", "Look for new growth", "Check the watering can"],
  laundry: ["Laundry day", "Start the wash", "Hang out the laundry", "Bring it in"],
  leaving: ["Out the door", "Keys", "Wallet", "Bag"],
  pickup: ["Bin day", "Put the bins out", "Bring them back"],
  meals: ["Dinner prep", "Check ingredients", "Start cooking", "Clear the table"],
  morning: ["Morning at home", "Check today’s plans", "Pack a snack"],
  bedtime: ["Evening round", "Clear the counters", "Check the lights"],
  water: ["Water tracker", "Glasses of water"],
  windows: ["Open the windows?"],
  sky: ["Night sky"],
  lights: ["Lights at home"],
  forecast: ["The day ahead"],
  chores: ["Household jobs", "Tidy up", "Take out recycling"],
  supplies: ["Shopping check", "Pantry", "Fresh produce"],
  routine: ["Daily routine", "First task", "Next task"],
  counter: ["Daily count", "Count"],
  home: ["Home at a glance"],
};
// A proposed step must be selected from this public vocabulary. Private task
// labels never feed this mapping, even when they match a phrase exactly.
export const steps = {
  soil: "Check the soil",
  water: "Water if needed",
  pots: "Check the pots",
  growth: "Look for new growth",
  weeds: "Pull weeds",
  pick: "Pick ripe produce",
  tools: "Put the tools away",
  mulch: "Check mulch",
  bowls: "Refresh water bowls",
  feed: "Feed the pet",
  walk: "Take a walk",
  play: "Play time",
  weather: "Check the forecast",
  plans: "Check today’s plans",
  keys: "Keys",
  wallet: "Wallet",
  bag: "Bag",
  lunch: "Pack lunch",
  snack: "Pack a snack",
  bottle: "Fill a water bottle",
  umbrella: "Pack an umbrella",
  wash: "Start the wash",
  dry: "Dry the laundry",
  fold: "Fold and put away",
  bins: "Put out the bins",
  recycling: "Take out recycling",
  pantry: "Check the pantry",
  produce: "Check fresh produce",
  ingredients: "Check ingredients",
  cook: "Start cooking",
  table: "Set the table",
  dishes: "Clear the dishes",
  tidy: "Tidy up",
  lights: "Check the lights",
  charge: "Charge devices",
  read: "Read together",
};
export type Step = keyof typeof steps;
export type Recipe = {
  version: number;
  kind: (typeof kinds)[number];
  topic: keyof typeof topics;
  tool: (typeof tools)[number];
  steps?: Step[];
  revisedSteps?: Step[];
  feeds: Source[];
  when: (typeof triggers)[number];
  scene: "meadow" | "aurora";
};
export type Config = { title: string; time?: string; days?: number[]; items?: string[] };
export type Entry = { recipe: Recipe; config: Config };
export type Bundle = { format: "meadow.recipe/1"; id: string; recipe: Recipe; checksum: string };
export const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export function ensure(test: unknown, message: string): asserts test {
  if (!test) throw new Error(message);
}
export function fields(x: any, keys: string[]) {
  ensure(
    x && typeof x === "object" && !Array.isArray(x) && Object.keys(x).every((k) => keys.includes(k)),
    "Unexpected fields. Meadow accepts a plain recipe only."
  );
}
export function clean(x: unknown, length: number) {
  ensure(
    typeof x === "string" &&
      x.trim().length > 0 &&
      x.trim().length <= length &&
      !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(x),
    "Use a short, plain label (up to " + length + " characters)."
  );
  return x.trim().replace(/\s+/gu, " ");
}
export function validate(raw: any): Recipe {
  fields(raw, ["version", "kind", "tool", "topic", "feeds", "when", "scene", "steps", "revisedSteps"]);
  const { version, kind, tool, topic, feeds, when, scene } = raw;
  ensure(Number.isInteger(version) && version >= 1 && version <= 99, "Unknown recipe version.");
  ensure(
    kinds.includes(kind) &&
      tools.includes(tool) &&
      typeof topic === "string" &&
      Object.hasOwn(topics, topic) &&
      triggers.includes(when) &&
      ["meadow", "aurora"].includes(scene),
    "Unknown building block."
  );
  ensure(
    Array.isArray(feeds) &&
      feeds.length <= 4 &&
      new Set(feeds).size === feeds.length &&
      feeds.every((x) => sources.includes(x)),
    "Choose up to four supported data sources."
  );
  ensure(tool !== "brief" || feeds.length, "A briefing needs a source.");
  ensure(
    tool !== "windows" || ["weather", "indoor", "air"].every((k) => feeds.includes(k)),
    "Windows needs weather, indoor readings and air quality."
  );
  ensure(kind !== "automation" || when !== "manual", "Choose when the reminder should appear.");
  const needs = { rain: "weather", sunset: "daylight", storm: "space", "lights-on": "lights" }[
    when as "rain" | "sunset" | "storm" | "lights-on"
  ];
  ensure(!needs || feeds.includes(needs), "Missing the source for this rule.");
  ensure(scene !== "aurora" || feeds.includes("space"), "The aurora needs space weather.");
  const plan = raw.steps === undefined ? [] : raw.steps;
  const revision = raw.revisedSteps;
  const safeSteps = (keys: any): keys is Step[] =>
    Array.isArray(keys) &&
    keys.length <= 10 &&
    new Set(keys).size === keys.length &&
    (!keys.length || tool === "check") &&
    keys.every((k) => typeof k === "string" && Object.hasOwn(steps, k));
  ensure(safeSteps(plan), "Choose up to ten different generic steps for a checklist.");
  if (revision !== undefined)
    ensure(version > 1 && safeSteps(revision) && revision.length, "An update needs a new version and valid steps.");
  return {
    version,
    kind,
    topic: topic as Recipe["topic"],
    tool,
    feeds: [...feeds].sort(),
    when,
    scene,
    ...(plan.length ? { steps: [...plan] } : {}),
    ...(revision ? { revisedSteps: [...revision] } : {}),
  };
}
export function defaults(r: Recipe): Config {
  const [title, ...rest] = topics[r.topic];
  const time = r.when === "daily" ? (["bedtime", "pickup"].includes(r.topic) ? "19:00" : "07:00") : undefined;
  return {
    title,
    ...(time ? { time } : {}),
    ...(r.tool === "check"
      ? { items: (r.revisedSteps ?? r.steps)?.map((k) => steps[k]) ?? (rest.length ? rest : ["Mark complete"]) }
      : {}),
  };
}
export function configure(r: Recipe, input: any = {}): Config {
  fields(input, ["title", "time", "days", "items"]);
  const d = defaults(r);
  const c: Config = { title: clean(input.title ?? d.title, 60) };
  if (r.when === "daily") {
    const t = input.time ?? d.time;
    ensure(typeof t === "string" && CLOCK.test(t), "Choose a time between 00:00 and 23:59.");
    c.time = t;
    if (input.days !== undefined) {
      const days = input.days;
      ensure(
        Array.isArray(days) &&
          days.length > 0 &&
          days.length <= 7 &&
          new Set(days).size === days.length &&
          days.every((x) => Number.isInteger(x) && x >= 0 && x <= 6),
        "Choose at least one day of the week."
      );
      if (days.length < 7) c.days = [...days].sort();
    }
  }
  if (r.tool === "check") {
    const items = input.items ?? d.items;
    ensure(Array.isArray(items) && items.length >= 1 && items.length <= 10, "Add one to ten checklist entries.");
    const labels = items.map((x) => clean(x, 64));
    ensure(new Set(labels.map((x) => x.toLowerCase())).size === labels.length, "Give each task a different label.");
    c.items = labels;
  }
  return c;
}
export function recipe(
  topic: Recipe["topic"],
  tool: Recipe["tool"],
  feeds: Source[] = [],
  kind: Recipe["kind"] = "applet",
  when: Recipe["when"] = "manual",
  scene: Recipe["scene"] = "meadow",
  version = 1
): Recipe {
  return validate({ version, kind, topic, tool, feeds, when, scene });
}
export const picks: Recipe[] = [
  recipe("pets", "check", [], "applet", "daily"),
  recipe("plants", "check", ["weather", "daylight"], "automation", "daily"),
  recipe("windows", "windows", ["weather", "indoor", "air"], "card"),
  recipe("morning", "brief", ["calendar", "daylight", "weather"], "slide", "daily"),
  recipe("leaving", "check", ["calendar", "weather"], "collection", "daily"),
  recipe("water", "count"),
  recipe("lights", "brief", ["lights"], "card", "lights-on"),
  recipe("sky", "brief", ["space"], "scene", "storm", "aurora"),
  recipe("laundry", "check", ["weather"], "automation", "rain"),
  recipe("garden", "check", ["weather", "daylight"], "collection", "sunset"),
  recipe("bedtime", "check", ["lights"], "applet", "daily"),
  recipe("forecast", "brief", ["daylight", "weather"], "card"),
  recipe("pickup", "check", [], "automation", "daily"),
  recipe("meals", "check", ["calendar"], "collection", "daily"),
  recipe("supplies", "check"),
];
export function describe(r: Recipe) {
  const uses = r.feeds.map(
    (f) =>
      ({
        weather: "forecast",
        daylight: "sunrise and sunset",
        space: "space weather",
        calendar: "event count",
        lights: "light status",
        indoor: "indoor readings",
        air: "air quality",
      })[f]
  );
  const timing = {
    manual: "Open it any time.",
    daily: "Appears at a time you choose.",
    rain: "Appears when rain is likely.",
    storm: "Appears during a geomagnetic storm after dark.",
    sunset: "Appears around sunset.",
    "lights-on": "Appears while lights are on.",
  }[r.when];
  const detail = {
    check: "Tick tasks off together. Starts fresh each day.",
    count: "Keep a shared count that resets each morning.",
    brief: "See " + uses.join(", ") + " together.",
    windows: "Compare indoor and outdoor conditions before airing out the house.",
  }[r.tool];
  const title = topics[r.topic][0];
  return {
    title,
    description: detail + " " + timing,
    category: ["pets", "plants", "garden", "laundry", "chores", "bedtime", "pickup", "supplies", "meals"].includes(r.topic)
      ? "Household"
      : r.tool === "brief" || r.tool === "windows"
        ? "Conditions"
        : "Daily life",
    permissions: [
      ...uses.map((n) => "Read " + n),
      ...(["count", "check"].includes(r.tool) ? ["Save this applet’s progress"] : []),
      ...(r.when !== "manual" || ["card", "slide", "scene"].includes(r.kind) ? ["Show on the wall"] : []),
    ],
  };
}

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function identity(r: Recipe) {
  // Scope includes access and behavior. A version cannot silently gain a new permission.
  // The original step choices identify a series. Updates can revise only these defaults.
  const { version, revisedSteps, ...shape } = validate(r);
  return shape.topic + "-" + hash(shape).slice(0, 16);
}
export function pack(input: Recipe): Bundle {
  const recipe = validate(input);
  const base = { format: "meadow.recipe/1" as const, id: identity(recipe), recipe };
  return { ...base, checksum: hash(base) };
}
export function unpack(value: any): Bundle {
  fields(value, ["format", "id", "recipe", "checksum"]);
  const expected = pack(value.recipe);
  ensure(
    value.format === expected.format && value.id === expected.id && value.checksum === expected.checksum,
    "This package has changed or uses an unsupported format."
  );
  return expected;
}
