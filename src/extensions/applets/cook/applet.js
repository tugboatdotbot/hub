// Cook: one recipe at a time, step by step. The core keeps the place, so leaving and coming back
// (or a restart) resumes at the same step. A step's timer is started with a fixed request id, so
// tapping twice starts it once.
const $ = (id) => document.getElementById(id);
let s = null; // latest state

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function countdown(ms) {
  if (ms <= 0) return "Ready";
  const t = Math.ceil(ms / 1000), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`;
}
async function act(method, params) {
  $("error").textContent = "";
  try { return await Meadow.call(method, params); } catch (e) { $("error").textContent = e.message; }
}

function render() {
  const { session, recipe, recipes } = s.slices.cooking;
  const active = session && session.status === "active" && recipe;
  $("choose").hidden = Boolean(active);
  $("cook").hidden = !active;
  if (!active) {
    $("recipes").replaceChildren(...recipes.map((r) => {
      const b = el("button", "", r.title);
      b.type = "button";
      b.addEventListener("click", () => act("cooking.open", { recipeId: r.id }));
      return b;
    }));
    return;
  }
  const i = Math.max(0, recipe.steps.findIndex((x) => x.id === session.stepId));
  const step = recipe.steps[i];
  $("where").textContent = `${recipe.title} · Step ${i + 1} of ${recipe.steps.length}`;
  $("progress").replaceChildren(...recipe.steps.map((_, k) => el("span", k <= i ? "done" : "")));
  $("title").textContent = step.title;
  $("instruction").textContent = step.instruction;
  $("ingredient-list").replaceChildren(...recipe.ingredients.map((x) => el("li", "", x)));
  $("back").disabled = i === 0;
  $("back").onclick = () => act("cooking.step", { sessionId: session.id, stepId: recipe.steps[i - 1].id });
  const last = i === recipe.steps.length - 1;
  $("next").textContent = last ? "Finish" : "Next step";
  $("next").onclick = () => last
    ? act("cooking.finish", { sessionId: session.id }).then(() => Meadow.close())
    : act("cooking.step", { sessionId: session.id, stepId: recipe.steps[i + 1].id });

  const timers = s.slices.timers ?? [];
  const mine = step.timer ? timers.find((t) => t.sessionId === session.id && t.stepId === step.id) : null;
  const box = $("timer");
  box.replaceChildren();
  if (step.timer && mine) {
    const due = mine.dueAt <= Meadow.now();
    const row = el("div", `timerbox${due ? " due" : ""}`);
    row.append(el("div", "what", `${mine.label} timer`), el("div", "time", countdown(mine.dueAt - Meadow.now())));
    row.querySelector(".time").dataset.due = String(mine.dueAt);
    const b = el("button", "", due ? "Got it" : "Cancel");
    b.type = "button";
    b.addEventListener("click", () => act(due ? "timers.ack" : "timers.cancel", { id: mine.id }));
    row.append(b);
    box.append(row);
  } else if (step.timer) {
    const b = el("button", "primary", `Start ${step.timer.minutes}-minute ${step.timer.label.toLowerCase()} timer`);
    b.type = "button";
    b.addEventListener("click", () => act("timers.start", {
      requestId: `cook:${session.id}:${step.id}`, label: step.timer.label, seconds: step.timer.minutes * 60,
      sessionId: session.id, stepId: step.id,
    }));
    box.append(b);
  }
  const others = timers.filter((t) => t !== mine);
  $("others").replaceChildren(...others.map((t) => {
    const row = el("div", "spread");
    const time = el("span", "time", countdown(t.dueAt - Meadow.now()));
    time.dataset.due = String(t.dueAt);
    row.append(el("span", "", `${t.label} timer`), time);
    return row;
  }));
}

setInterval(() => {
  for (const t of document.querySelectorAll("[data-due]")) t.textContent = countdown(Number(t.dataset.due) - Meadow.now());
}, 1000);
Meadow.onState((next) => { s = next; render(); });
