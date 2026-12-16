// Timer: pick what it's for and how long, then start it. Running timers can be cancelled here.
const LABELS = ["Timer", "Pasta", "Eggs", "Rice", "Oven", "Tea"];
const MINUTES = [1, 3, 5, 8, 10, 12, 15, 20, 30, 45];
const $ = (id) => document.getElementById(id);
let label = "Timer", minutes = 10, requestId = Meadow.requestId(), timers = [];

function countdown(ms) {
  if (ms <= 0) return "Ready";
  const t = Math.ceil(ms / 1000), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`;
}

function render() {
  $("labels").replaceChildren(...LABELS.map((l) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = l;
    b.classList.toggle("on", l === label);
    b.addEventListener("click", () => { label = l; requestId = Meadow.requestId(); render(); });
    return b;
  }));
  $("lengths").replaceChildren(...MINUTES.map((m) => {
    const b = document.createElement("button");
    b.type = "button";
    b.append(String(m));
    const small = document.createElement("small");
    small.textContent = "MIN";
    b.append(small);
    b.classList.toggle("on", m === minutes);
    b.addEventListener("click", () => { minutes = m; requestId = Meadow.requestId(); render(); });
    return b;
  }));
  $("start").textContent = `Start ${minutes}-minute ${label === "Timer" ? "timer" : `${label.toLowerCase()} timer`}`;
  $("running-box").hidden = !timers.length;
  $("running").replaceChildren(...timers.map((t) => {
    const row = document.createElement("div");
    row.className = "spread";
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = t.label;
    const time = document.createElement("span");
    time.className = "time";
    time.dataset.due = String(t.dueAt);
    time.textContent = countdown(t.dueAt - Meadow.now());
    const due = t.dueAt <= Meadow.now();
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = due ? "Got it" : "Cancel";
    b.addEventListener("click", () => act(due ? "timers.ack" : "timers.cancel", { id: t.id }));
    row.append(name, time, b);
    return row;
  }));
}

async function act(method, params) {
  $("error").textContent = "";
  try { return await Meadow.call(method, params); } catch (e) { $("error").textContent = e.message; }
}

$("start").addEventListener("click", async () => {
  const t = await act("timers.start", { requestId, label, seconds: minutes * 60 });
  if (t) { requestId = Meadow.requestId(); Meadow.close(); }
});

setInterval(() => {
  for (const t of document.querySelectorAll("[data-due]")) t.textContent = countdown(Number(t.dataset.due) - Meadow.now());
}, 1000);
Meadow.onState((s) => { timers = s.slices.timers ?? []; render(); });
render();
