// Calendar days as strings ("2026-12-11"), for the brain and for every page. No imports.
// A day is the wall's local day. Day arithmetic never touches the clock, so a clock change can't shift anything.

const pad = (n) => String(n).padStart(2, "0");

/** Is this a real day written as "YYYY-MM-DD"? */
export function isDay(x) {
  if (typeof x !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
  const [y, m, d] = x.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** Days since 1970-01-01, for counting. */
export function dayNumber(day) {
  const [y, m, d] = day.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function fromDayNumber(n) {
  const t = new Date(n * 86_400_000);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export function addDays(day, n) {
  return fromDayNumber(dayNumber(day) + n);
}

/** 0 is Sunday … 6 is Saturday. */
export function weekdayOf(day) {
  return (((dayNumber(day) + 4) % 7) + 7) % 7; // 1970-01-01 was a Thursday
}

/** This computer's time zone, such as "America/New_York". */
export function zone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function wallParts(t, tz) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
  return { y: p.year, mo: p.month, d: p.day, h: p.hour % 24, mi: p.minute, s: p.second };
}

/** The local day a moment falls on. `tz` is the wall's zone; left out, this computer's. */
export function dayOf(t, tz) {
  if (!tz || tz === zone()) {
    const x = new Date(t);
    return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
  }
  const p = wallParts(t, tz);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}`;
}

/** Is this a time of day written as "16:30"? ("24:00", the coming midnight, is allowed where a moment is asked for.) */
export function isTime(x) {
  return typeof x === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(x);
}

/** That time on that day, as a moment (milliseconds). "24:00" is the midnight that ends the day. */
export function momentAt(day, hhmm, tz) {
  let [h, mi] = String(hhmm).split(":").map(Number);
  if (!isDay(day) || !Number.isInteger(h) || !Number.isInteger(mi) || h < 0 || h > 24 || mi < 0 || mi > 59 || (h === 24 && mi !== 0)) {
    throw new Error(`"${hhmm}" on "${day}" isn't a time and a day. Use "16:00" and "2026-12-11".`);
  }
  if (h === 24) { day = addDays(day, 1); h = 0; }
  const [y, m, d] = day.split("-").map(Number);
  if (!tz || tz === zone()) return new Date(y, m - 1, d, h, mi, 0, 0).getTime();
  // Another zone (a phone away from the wall's zone): find the moment whose wall time there is what was asked.
  const want = Date.UTC(y, m - 1, d, h, mi);
  let t = want;
  for (let i = 0; i < 3; i++) {
    const p = wallParts(t, tz);
    const shown = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
    if (shown === want) break;
    t += want - shown;
  }
  return t;
}

/** "Thursday, December 11" */
export function dayText(day) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
}
