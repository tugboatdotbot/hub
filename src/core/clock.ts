// Meadow's sense of time. Everything in the core asks this clock, never Date.now() directly,
// so tests can move time forward without waiting.

let offsetMs = 0;

export function now(): number {
  return Date.now() + offsetMs;
}

/** Test hook only: move Meadow's clock forward or back by this many milliseconds in total. */
export function setOffset(ms: number): void {
  offsetMs = ms;
}

export function getOffset(): number {
  return offsetMs;
}

/** Local wall-clock parts of a time, in this PC's time zone (assumed to be the household's). */
export function localParts(t: number): { y: number; mo: number; d: number; h: number; mi: number; weekday: number } {
  const x = new Date(t);
  return { y: x.getFullYear(), mo: x.getMonth(), d: x.getDate(), h: x.getHours(), mi: x.getMinutes(), weekday: x.getDay() };
}

/** Midnight at the start of the local day containing t. */
export function startOfDay(t: number): number {
  const x = new Date(t);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
}

export function hourLabel(t: number): string {
  return new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: new Date(t).getMinutes() ? "2-digit" : undefined });
}

export function minutesBetween(a: number, b: number): number {
  return Math.round((b - a) / 60_000);
}

export function agoText(from: number, to: number): string {
  const m = minutesBetween(from, to);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h === 1 ? "an hour ago" : `${h} hours ago`;
}
