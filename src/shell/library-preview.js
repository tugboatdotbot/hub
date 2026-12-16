import { request } from "./library-api.js";
import { present } from "./library-view.js";

// Native applets use short, fictional examples instead of reading the household.
const examples = {
  timer: "Tea · 3 minutes left",
  cook: "Roast the carrots · Step 2 of 5",
  calendar: "9:30 · Library visit",
  note: "Remember the library books",
  meals: "Tonight · Sweet potato tacos",
  stars: "Two more stars for movie night",
  chores: ["Water the plants", "Set the table"],
  lists: ["Lemons", "Tomatoes", "Fresh basil"],
};
function native(item, mode) {
  const sample = examples[item.id] || item.description;
  const tasks = Array.isArray(sample) ? sample.map((text, index) => ({ text, index, done: false })) : [];
  return {
    title: item.title,
    kind: item.kind,
    tool: tasks.length ? "check" : "summary",
    tasks,
    detail: "Try checking an item",
    text: mode === "missing" && item.id === "calendar" ? "No calendar connected" : sample,
    rows: [],
  };
}
let revision = 0,
  timer;
const box = document.querySelector("#content");
const mode = document.querySelector("#mode");
addEventListener("message", (e) => {
  if (e.origin !== location.origin || e.source !== parent || e.data?.type !== "meadow:preview") return;
  const { item, config, mode: scenario } = e.data;
  const current = ++revision;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try {
      const x = item.builtin
        ? native(item, scenario)
        : await request("preview", { recipe: item.recipe, config, mode: scenario });
      if (current !== revision) return;
      mode.textContent = scenario === "missing" ? "Missing data" : "Sample morning";
      function paint() {
        box.replaceChildren(
          present(x, (op, index) => {
            if (op === "toggle") {
              x.tasks[index].done = !x.tasks[index].done;
              x.detail = x.tasks.filter((r) => r.done).length + " of " + x.tasks.length + " done";
            } else x.count = Math.max(0, Math.min(9999, x.count + (op === "plus" ? 1 : -1)));
            paint();
          })
        );
      }
      paint();
    } catch (err) {
      if (current !== revision) return;
      const line = document.createElement("div");
      line.className = "lv-card";
      line.textContent = err.message;
      box.replaceChildren(line);
    }
  }, 110);
});
