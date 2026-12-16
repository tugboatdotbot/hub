// Repeat rules: "every other Tuesday", "the 15th of each month". One file, used by the brain and by every
// page, so the rule isn't written twice. No imports. Days are local calendar days as strings ("2026-12-11"),
// so a clock change can't shift a chore.
//
//   { every: "day" }                                  { every: "day", interval: 2, from: "2026-12-01" }
//   { every: "week", on: ["mon", "wed", "fri"] }      { every: "week", interval: 2, on: ["tue"], from: "2026-12-02" }
//   { every: "month", day: 15 }                       (a day past the month's end means its last day)
//   { every: "month", nth: 2, weekday: "tue" }        (nth: 1–4, or -1 for the last)
//   { every: "year", month: 6, day: 3 }
//   any rule may carry  from: "YYYY-MM-DD"  and  until: "YYYY-MM-DD"
//
// Weeks start on Monday when counting "every other week".

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const NTH = { 1: "first", 2: "second", 3: "third", 4: "fourth", "-1": "last" };
const KEYS = { day: ["interval"], week: ["interval", "on"], month: ["interval", "day", "nth", "weekday"], year: ["month", "day"] };

const isDay = (x) => {
  if (typeof x !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
  const [y, m, d] = x.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};
const num = (day) => { const [y, m, d] = day.split("-").map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86_400_000); };
const str = (n) => new Date(n * 86_400_000).toISOString().slice(0, 10);
const ymd = (day) => day.split("-").map(Number);
const weekday = (n) => (((n + 4) % 7) + 7) % 7; // 1970-01-01 was a Thursday
const monthLength = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const weekOf = (n) => Math.floor((n + 3) / 7); // weeks that start on Monday
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const listText = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** `null` if the rule is good, or what's wrong with it in plain words. */
export function check(rule) {
  if (!rule || typeof rule !== "object" || Array.isArray(rule)) return "A repeat is a rule like { every: \"week\", on: [\"mon\"] }.";
  if (!KEYS[rule.every]) return "A repeat needs every: \"day\", \"week\", \"month\" or \"year\".";
  for (const k of Object.keys(rule)) {
    if (k !== "every" && k !== "from" && k !== "until" && !KEYS[rule.every].includes(k)) return `A repeat every ${rule.every} can't have "${k}".`;
  }
  if (rule.from !== undefined && !isDay(rule.from)) return "The repeat's first day must look like 2026-12-11.";
  if (rule.until !== undefined && !isDay(rule.until)) return "The repeat's last day must look like 2026-12-11.";
  if (rule.from && rule.until && rule.until < rule.from) return "The repeat ends before it starts.";
  const n = rule.interval;
  if (n !== undefined && (!Number.isInteger(n) || n < 1 || n > 52)) return "Repeat every 1 to 52 days, weeks or months.";
  if (n > 1 && !rule.from) return "Say which day the repeat starts from, so \"every other\" has a first one.";
  if (rule.every === "week") {
    if (rule.on === undefined && !rule.from) return "Pick at least one day of the week.";
    if (rule.on !== undefined) {
      if (!Array.isArray(rule.on) || !rule.on.length) return "Pick at least one day of the week.";
      if (rule.on.some((d) => !WEEKDAYS.includes(d)) || new Set(rule.on).size !== rule.on.length) return "Days of the week are \"mon\", \"tue\", \"wed\", \"thu\", \"fri\", \"sat\", \"sun\", each once.";
    }
  }
  if (rule.every === "month") {
    const byDay = rule.day !== undefined, byNth = rule.nth !== undefined || rule.weekday !== undefined;
    if (byDay === byNth) return "A monthly repeat needs a day (1 to 31), or an nth and a weekday, not both.";
    if (byDay && (!Number.isInteger(rule.day) || rule.day < 1 || rule.day > 31)) return "The day of the month is 1 to 31.";
    if (byNth && (![1, 2, 3, 4, -1].includes(rule.nth) || !WEEKDAYS.includes(rule.weekday))) return "Use nth 1 to 4 (or -1 for the last) and a weekday like \"tue\".";
  }
  if (rule.every === "year") {
    if (!Number.isInteger(rule.month) || rule.month < 1 || rule.month > 12) return "The month is 1 to 12.";
    if (!Number.isInteger(rule.day) || rule.day < 1 || rule.day > 31) return "The day of the month is 1 to 31.";
  }
  return null;
}

/** Is the rule due on that day? A rule that isn't good is never due. */
export function dueOn(rule, day) {
  if (check(rule) !== null || !isDay(day)) return false;
  if (rule.from && day < rule.from) return false;
  if (rule.until && day > rule.until) return false;
  const n = num(day), every = rule.interval ?? 1;
  const [y, m, d] = ymd(day);
  if (rule.every === "day") return every === 1 || (n - num(rule.from)) % every === 0;
  if (rule.every === "week") {
    const on = rule.on ?? [WEEKDAYS[weekday(num(rule.from))]];
    if (!on.includes(WEEKDAYS[weekday(n)])) return false;
    return every === 1 || (weekOf(n) - weekOf(num(rule.from))) % every === 0;
  }
  if (rule.every === "month") {
    if (every > 1) {
      const [fy, fm] = ymd(rule.from);
      if (((y - fy) * 12 + (m - fm)) % every !== 0) return false;
    }
    const len = monthLength(y, m);
    if (rule.day !== undefined) return d === Math.min(rule.day, len);
    if (WEEKDAYS[weekday(n)] !== rule.weekday) return false;
    return rule.nth === -1 ? d + 7 > len : Math.ceil(d / 7) === rule.nth;
  }
  return m === rule.month && d === Math.min(rule.day, monthLength(y, m));
}

/** The next day it's due after that day, or `null` (a bad rule, or one that has ended). */
export function next(rule, afterDay) {
  if (check(rule) !== null || !isDay(afterDay)) return null;
  let n = num(afterDay) + 1;
  if (rule.from && num(rule.from) > n) n = num(rule.from);
  const last = Math.min(rule.until ? num(rule.until) : Infinity, n + 366 * 9); // leap days come at most 8 years apart
  for (; n <= last; n++) if (dueOn(rule, str(n))) return str(n);
  return null;
}

/** The rule in words: "Every day", "Weekdays", "Mon, Wed and Fri", "Every other Tuesday", "The 15th of each month". */
export function text(rule) {
  if (check(rule) !== null) return "";
  const every = rule.interval ?? 1;
  const until = rule.until ? ` until ${MONTHS[ymd(rule.until)[1] - 1]} ${ymd(rule.until)[2]}` : "";
  const each = (unit) => (every === 1 ? `each ${unit}` : every === 2 ? `every other ${unit}` : `every ${every} ${unit}s`);
  let out;
  if (rule.every === "day") out = every === 1 ? "Every day" : every === 2 ? "Every other day" : `Every ${every} days`;
  else if (rule.every === "week") {
    const on = (rule.on ?? [WEEKDAYS[weekday(num(rule.from))]]).map((d) => WEEKDAYS.indexOf(d)).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    const key = on.join("");
    if (every === 1) {
      out = on.length === 7 ? "Every day" : key === "12345" ? "Weekdays" : key === "60" ? "Weekends"
        : on.length === 1 ? `Every ${DAY_NAMES[on[0]]}` : listText(on.map((d) => SHORT[d]));
    } else if (on.length === 1) out = every === 2 ? `Every other ${DAY_NAMES[on[0]]}` : `Every ${every} weeks on ${DAY_NAMES[on[0]]}`;
    else out = `${every === 2 ? "Every other week" : `Every ${every} weeks`} on ${listText(on.map((d) => SHORT[d]))}`;
  } else if (rule.every === "month") {
    out = rule.day !== undefined ? `The ${ordinal(rule.day)} of ${each("month")}` : `The ${NTH[rule.nth]} ${DAY_NAMES[WEEKDAYS.indexOf(rule.weekday)]} of ${each("month")}`;
  } else out = `Every ${MONTHS[rule.month - 1]} ${rule.day}`;
  return out + until;
}
