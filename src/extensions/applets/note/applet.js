// Leave a note. The Hub editor also lets the household type a message.
const READY = ["Back soon", "Take the library books", "Dinner's in the fridge", "Gone for a walk", "Call me when you're home"];
const WIDTH = 0.009; // stroke width, as a share of the sheet's width

const $ = (id) => document.getElementById(id);
const pad = $("pad");
const ctx = pad.getContext("2d");
let strokes = [];
let current = null, pointer = null;
let text = "";
let by = "Someone";
let members = [];
let requestId = Meadow.requestId();
let posting = false;
let draft = "", preset = "";
const editor = Meadow.layout === "phone";
const field = $("message");
if (editor) {
  document.documentElement.dataset.layout = "phone";
  $("custom").hidden = false;
  $("ready-title").textContent = "Quick notes";
  $("undo").textContent = "Undo stroke";
  $("clear").textContent = "Clear drawing";
  field.addEventListener("input", () => {
    preset = "";
    draft = field.value;
    setText(draft);
  });
  new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ["data-night"] });
}

function size() {
  const r = pad.getBoundingClientRect();
  pad.width = Math.round(r.width * devicePixelRatio);
  pad.height = Math.round(r.height * devicePixelRatio);
  draw();
}

function draw() {
  ctx.clearRect(0, 0, pad.width, pad.height);
  ctx.strokeStyle = editor ? getComputedStyle($("sheet")).color : "#22372b";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of strokes) {
    ctx.lineWidth = s.w * pad.width;
    ctx.beginPath();
    s.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * pad.width, y * pad.height) : ctx.moveTo(x * pad.width, y * pad.height)));
    if (s.pts.length === 1) ctx.lineTo(s.pts[0][0] * pad.width + 0.1, s.pts[0][1] * pad.height);
    ctx.stroke();
  }
  $("hint").hidden = strokes.length > 0;
  $("undo").disabled = !strokes.length;
  $("clear").disabled = !strokes.length;
  $("post").disabled = posting || (!strokes.length && !text.trim());
}

function point(e) {
  const r = pad.getBoundingClientRect();
  const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
  return [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000];
}

pad.addEventListener("pointerdown", (e) => {
  if (posting || current || e.button !== 0 || strokes.length >= 300) return;
  pointer = e.pointerId;
  pad.setPointerCapture(pointer);
  current = { w: WIDTH, pts: [point(e)] };
  strokes.push(current);
  draw();
});
pad.addEventListener("pointermove", (e) => {
  if (!current || posting || pointer !== e.pointerId) return;
  const p = point(e), q = current.pts.at(-1);
  if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.003) return;
  current.pts.push(p);
  draw();
});
const end = (e) => { if (e.pointerId === pointer) current = pointer = null; };
pad.addEventListener("lostpointercapture", end);
pad.addEventListener("pointerup", end);
pad.addEventListener("pointercancel", end);

$("undo").addEventListener("click", () => { strokes.pop(); draw(); });
$("clear").addEventListener("click", () => { strokes = []; draw(); });
$("untype").addEventListener("click", () => setText(""));

function setText(t) {
  text = t;
  if (editor) {
    if (field.value !== t) field.value = t;
    $("remaining").textContent = t.length >= 200 ? (field.maxLength - t.length) + " left" : "";
  }
  $("typed").hidden = editor || !t;
  $("typed-text").textContent = t;
  selectChip($("ready"), editor ? preset : t);
  draw();
}

function selectChip(box, selected) {
  for (const b of box.children) {
    const on = b.textContent === selected;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  }
}

function chips(box, items, selected, onPick) {
  box.replaceChildren(...items.map((label) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.addEventListener("click", () => onPick(label));
    return b;
  }));
  selectChip(box, selected);
}

function renderFrom() {
  $("from-box").hidden = !members.length;
  if (!members.includes(by)) by = "Someone";
  chips($("from"), [...members, "Someone"], by, (name) => {
    by = name;
    selectChip($("from"), by);
  });
}

async function post() {
  const note = { strokes: strokes.length ? strokes : null, text: text.trim(), by: by.trim().slice(0, 24), requestId };
  const saved = await Meadow.call("notes.post", note);
  requestId = Meadow.requestId();
  // A reply might have gone missing after an earlier version was saved.
  // Never report that a newer edit was accepted when Hub returned the old one.
  if ((saved.text || "") !== note.text || saved.by !== note.by ||
      JSON.stringify(saved.strokes) !== JSON.stringify(note.strokes)) {
    throw new Error("The earlier note was already posted. Review this version before posting a second note.");
  }
}

$("post").addEventListener("click", async () => {
  if (posting) return;
  posting = true;
  current = pointer = null;
  $("composer").inert = true;
  $("post").disabled = true;
  $("post").textContent = "Posting…";
  $("error").textContent = "";
  try {
    await Meadow.saving(post());
    Meadow.close();
  } catch (e) {
    $("error").textContent = e.message;
    posting = false;
    $("composer").inert = false;
    $("post").textContent = "Post note";
    draw();
  }
});

Meadow.onState((s) => {
  const m = Array.isArray(s.slices.members) ? s.slices.members : [];
  if (m.join() !== members.join()) { members = m; renderFrom(); }
});

chips($("ready"), READY, "", (t) => {
  if (!editor) return setText(text === t ? "" : t);
  // Tap a preset again to return to the unfinished message.
  preset = preset === t ? "" : t;
  setText(preset || draft);
});
renderFrom();
addEventListener("resize", size);
new ResizeObserver(size).observe(pad); // the sheet gives way when the choices need room
size();
