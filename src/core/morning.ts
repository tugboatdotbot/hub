// Opt-in morning overview for a household wall or test preview.
import { CALENDAR_RULES, CARD_RULES, plainTitle, type CalendarInfo } from "./calendar.ts";
import type { Settings } from "./settings.ts";
import type { Context } from "./signals.ts";
import type { Today } from "./today.ts";
import { momentAt } from "../shared/days.js";

type Card = { card: string; data: Record<string, unknown> };
type Feed = Pick<CalendarInfo, "on" | "error" | "readAt">;
type Input = {
  today: Today; ctx: Pick<Context, "signals" | "quiet" | "alerts">; t: number;
  feeds: Feed[] | null; people: Settings["people"]; weatherFailed: boolean;
};

// Use the same privacy-filtered events as Today. An unread calendar is never an empty day.
function calendar({ today, feeds, people, t }: Input): Card {
  const active = feeds?.filter((f) => f.on);
  const events = today.events.filter((e) => !e.over);
  // The next appointment and a day-long reminder, or two of whichever is available.
  const timed = events.find((e) => !e.allDay);
  const first = timed && events[0]?.allDay ? [timed, events[0]] : events.slice(0, 2);
  const rows = first.map((e) => {
    const names = e.who.map((id) => people.find((p) => p.id === id)?.name).filter(Boolean);
    const time = e.allDay || e.start === null ? "All day" : e.on ? "Now" :
      new Date(e.start).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    return { time, label: [plainTitle(e.title, e.who, people), ...names].join(" · "), color: e.colors?.[0] };
  });
  let more = "";
  if (!active) more = "Calendar unavailable";
  else if (!active.length) more = feeds?.length ? "Calendars are off" : "No calendar connected";
  else if (active.some((f) => f.error || f.readAt == null || t - f.readAt >= CALENDAR_RULES.oldAfterMs))
    more = rows.length ? "Saved events · Calendar may be out of date" : "Calendar may be out of date";
  else if (!rows.length) more = "No more events today";
  else if (events.length > rows.length) {
    const n = events.length - rows.length;
    more = "+" + n + (n === 1 ? " more event" : " more events");
  }
  return { card: "calendar.today", data: { rows, more } };
}

function household({ today, ctx: { signals } }: Input): Card | undefined {
  const pickup = signals["collection.next"];
  if (pickup) return { card: "collection", data: pickup.data };
  for (const card of ["chores.left", "lists.pinned"]) {
    const data = signals[card]?.data;
    if (data && (card !== "lists.pinned" || data.first)) return { card, data };
  }
  const dinner = today.sections.flatMap((s) => s.cards).find((c) => c.card === "meals.tonight");
  if (dinner?.data.meal) return { card: dinner.card, data: { meal: dinner.data.meal } };
}

export function morningOverview(input: Input) {
  const { today, ctx, t, weatherFailed } = input;
  const until = momentAt(today.day, CARD_RULES.todayUntil);
  if (ctx.quiet || t < momentAt(today.day, "06:00") || t >= until ||
      ctx.alerts.length || ctx.signals["timers.running"] || ctx.signals["cooking.session"]) return null;

  // The existing weather card also works without its hourly bars.
  const w = today.weather;
  const cards: Card[] = [
    calendar(input),
    { card: "weather", data: w ? { title: w.title, detail: w.detail, asOf: w.asOf, stale: weatherFailed || w.stale }
      : { title: "Forecast unavailable" } },
  ];
  const extra = household(input);
  if (extra) cards.push(extra);
  return { cards, until };
}
