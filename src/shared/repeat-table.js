// A table of repeat rules, days and the right answers. The brain's check runs it (tests/core.test.ts), and
// a page can run the same table to show that pages and the brain agree. No imports.
//
// Each row: a rule, days it is due on, days it is not, its words, and [afterDay, next] pairs.

export const TABLE = [
  { rule: { every: "day" }, due: ["2026-12-11", "2028-02-29"], not: [], text: "Every day", next: [["2026-12-31", "2027-01-01"]] },
  { rule: { every: "day", interval: 2, from: "2026-12-01" }, due: ["2026-12-01", "2026-12-03", "2027-01-02"], not: ["2026-11-29", "2026-12-02", "2027-01-01"], text: "Every other day", next: [["2026-12-30", "2026-12-31"], ["2026-12-31", "2027-01-02"]] },
  { rule: { every: "week", on: ["mon", "wed", "fri"] }, due: ["2026-12-07", "2026-12-09", "2026-12-11"], not: ["2026-12-08", "2026-12-12", "2026-12-13"], text: "Mon, Wed and Fri", next: [["2026-12-11", "2026-12-14"]] },
  { rule: { every: "week", on: ["mon", "tue", "wed", "thu", "fri"] }, due: ["2026-12-11"], not: ["2026-12-12", "2026-12-13"], text: "Weekdays", next: [["2026-12-11", "2026-12-14"]] },
  { rule: { every: "week", on: ["sat", "sun"] }, due: ["2026-12-12", "2026-12-13"], not: ["2026-12-11"], text: "Weekends", next: [] },
  { rule: { every: "week", on: ["tue"] }, due: ["2026-12-08"], not: ["2026-12-09"], text: "Every Tuesday", next: [["2026-12-08", "2026-12-15"]] },
  // Every other Tuesday, counted from a Wednesday: the first one is the Tuesday of the week after next.
  { rule: { every: "week", interval: 2, on: ["tue"], from: "2026-12-02" }, due: ["2026-12-15", "2026-12-29", "2027-01-12"], not: ["2026-12-01", "2026-12-08", "2026-12-22", "2026-12-16"], text: "Every other Tuesday", next: [["2026-12-02", "2026-12-15"], ["2026-12-15", "2026-12-29"]] },
  // Across the clock changes (US: March 14 and November 7 in 2027). Days are strings, so nothing shifts.
  { rule: { every: "week", interval: 2, on: ["sun"], from: "2027-02-28" }, due: ["2027-02-28", "2027-03-14", "2027-03-28"], not: ["2027-03-07", "2027-03-13", "2027-03-15", "2027-03-21"], text: "Every other Sunday", next: [["2027-02-28", "2027-03-14"], ["2027-03-14", "2027-03-28"]] },
  { rule: { every: "day", interval: 3, from: "2027-11-05" }, due: ["2027-11-05", "2027-11-08", "2027-11-11"], not: ["2027-11-06", "2027-11-07", "2027-11-09"], text: "Every 3 days", next: [["2027-11-05", "2027-11-08"]] },
  // A month end: a day past the month's end means its last day.
  { rule: { every: "month", day: 15 }, due: ["2026-12-15", "2027-01-15"], not: ["2026-12-14", "2026-12-16"], text: "The 15th of each month", next: [["2026-12-15", "2027-01-15"]] },
  { rule: { every: "month", day: 31 }, due: ["2026-12-31", "2027-02-28", "2028-02-29", "2027-04-30"], not: ["2027-02-27", "2028-02-28", "2027-04-29", "2027-03-30"], text: "The 31st of each month", next: [["2027-01-31", "2027-02-28"], ["2028-01-31", "2028-02-29"]] },
  { rule: { every: "month", nth: 2, weekday: "tue" }, due: ["2026-12-08", "2027-01-12"], not: ["2026-12-01", "2026-12-15", "2026-12-09"], text: "The second Tuesday of each month", next: [["2026-12-08", "2027-01-12"]] },
  { rule: { every: "month", nth: -1, weekday: "fri" }, due: ["2026-12-25", "2027-01-29", "2027-02-26"], not: ["2026-12-18", "2027-01-22"], text: "The last Friday of each month", next: [["2026-12-25", "2027-01-29"]] },
  { rule: { every: "year", month: 6, day: 3 }, due: ["2027-06-03", "2028-06-03"], not: ["2027-06-04", "2027-07-03"], text: "Every June 3", next: [["2026-12-11", "2027-06-03"], ["2027-06-03", "2028-06-03"]] },
  // A leap day: in other years it falls on February's last day.
  { rule: { every: "year", month: 2, day: 29 }, due: ["2028-02-29", "2027-02-28", "2029-02-28"], not: ["2028-02-28", "2027-03-01"], text: "Every February 29", next: [["2027-02-28", "2028-02-29"], ["2028-02-29", "2029-02-28"]] },
  // from and until.
  { rule: { every: "day", from: "2026-12-10", until: "2026-12-12" }, due: ["2026-12-10", "2026-12-12"], not: ["2026-12-09", "2026-12-13"], text: "Every day until December 12", next: [["2026-12-01", "2026-12-10"], ["2026-12-12", null]] },
];

/** Rules that aren't good, each with a word its refusal must carry. */
export const BAD = [
  [null, "rule"], [{}, "every"], [{ every: "fortnight" }, "every"], [{ every: "week" }, "day of the week"], [{ every: "week", on: ["monday"] }, "mon"],
  [{ every: "day", interval: 2 }, "starts from"], [{ every: "month" }, "day"], [{ every: "month", day: 32 }, "1 to 31"],
  [{ every: "month", day: 3, nth: 1, weekday: "mon" }, "not both"], [{ every: "year", month: 13, day: 1 }, "1 to 12"],
  [{ every: "day", from: "2026-13-01" }, "2026-12-11"], [{ every: "day", on: ["mon"] }, "can't have"], [{ every: "day", from: "2026-12-10", until: "2026-12-01" }, "ends before"],
];

/** Run the table with a set of repeat functions. Returns the list of wrong answers (empty when all is right). */
export function runTable(r) {
  const wrong = [];
  for (const row of TABLE) {
    const name = JSON.stringify(row.rule);
    if (r.check(row.rule) !== null) wrong.push(`${name}: refused: ${r.check(row.rule)}`);
    for (const d of row.due) if (!r.dueOn(row.rule, d)) wrong.push(`${name}: should be due on ${d}`);
    for (const d of row.not) if (r.dueOn(row.rule, d)) wrong.push(`${name}: should not be due on ${d}`);
    if (r.text(row.rule) !== row.text) wrong.push(`${name}: reads "${r.text(row.rule)}", expected "${row.text}"`);
    for (const [after, want] of row.next) if (r.next(row.rule, after) !== want) wrong.push(`${name}: after ${after} comes ${r.next(row.rule, after)}, expected ${want}`);
  }
  for (const [rule, word] of BAD) {
    const said = r.check(rule);
    if (typeof said !== "string" || !said.includes(word)) wrong.push(`${JSON.stringify(rule)}: expected a refusal with "${word}", got ${JSON.stringify(said)}`);
  }
  return wrong;
}
