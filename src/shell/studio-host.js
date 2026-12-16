// Renders a scene from Ambient OS. The scene shader defines draw() and _live.wgsl provides shade().
// The host passes touch points, time, scene values, the mapping from the 1080 x 1920 design frame
// to the screen and two empty textures. It applies AgX tone mapping to the result.
//
// It keeps the Meadow scene contract (docs/wall.md): follow `meadow:budget` (fps, paused), take the scene's data from
// `meadow:data`, say "meadow:ready" after the first frame and `meadow:tap` on a tap, and say `meadow:unavailable` when
// this browser can't draw it (no WebGPU), so the screen can show the meadow instead.

const NAMES = ["f0", "f1", "f2", "f3", "f4", "st", "t", "a", "b", "c", "d", "view", "tile", "clip"];
// The shader preamble defines the vertex output, uniform accessors and textures.
const HEAD = `
struct VertexOutput { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> };
struct HostU { ${NAMES.map((n) => `${n}: vec4<f32>`).join(", ")} };
@group(0) @binding(0) var<uniform> hu: HostU;
@group(0) @binding(1) var tex_x: texture_2d<f32>;
@group(0) @binding(2) var tex_land: texture_2d<f32>;
${NAMES.map((n) => `fn u_${n}() -> vec4<f32> { return hu.${n}; }`).join("\n")}
`;
// AgX (Benjamin Wrensch's fit), as in the original wall. Its output is display-ready, so the canvas format is plain.
const TAIL = `
fn agxCurve(x: vec3<f32>) -> vec3<f32> { let x2 = x * x; let x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232; }
fn agx(v0: vec3<f32>) -> vec3<f32> {
  let m = mat3x3<f32>(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  let mi = mat3x3<f32>(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  let lo = -12.47393; let hi = 4.026069;
  var v = clamp(log2(max(m * v0, vec3<f32>(1e-10))), vec3<f32>(lo), vec3<f32>(hi));
  v = agxCurve((v - lo) / (hi - lo));
  return clamp(mi * v, vec3<f32>(0.0), vec3<f32>(1.0));
}
@vertex fn vs(@builtin(vertex_index) i: u32) -> VertexOutput {
  let xy = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
  var o: VertexOutput; o.pos = vec4<f32>(xy, 0.0, 1.0); o.uv = vec2<f32>(xy.x * 0.5 + 0.5, 0.5 - xy.y * 0.5); return o;
}
@fragment fn fs(v: VertexOutput) -> @location(0) vec4<f32> { let c = shade(v); return vec4<f32>(agx(c.rgb), 1.0); }
`;
// The picture levels of src/shell/levels.js: the share of the screen's width drawn, then stretched. A still holds one
// moment and draws a frame when the wall asks (a frame a minute).
const QUALITY = { full: 1, balanced: 0.75, light: 0.5, lighter: 0.4, still: 0.75 };

/** Viewport mapping: design = viewport * z + b; the identity on a 9:16 portrait wall. */
function fitOf(f, w, h) {
  const k = Math.max(0, Math.min(1, (w / h - 0.5625) / (1.7778 - 0.5625)));
  const fx = f.at[0] / 1080 + (f.land[0] - f.at[0] / 1080) * k;
  const fy = f.at[1] / 1920 + (f.land[1] - f.at[1] / 1920) * k;
  const z = 1 / (1 + (f.zoom - 1) * k);
  return { bx: f.at[0] - w * fx * z, by: f.at[1] - h * fy * z, z };
}

/**
 * cfg: { canvas, shaders: [paths, preamble first], fit, exposure, own(c) -> up to four [x, y, z, w] (u.a to u.d),
 *        sample: data to use when the page is opened on its own (any of its keys can be set in the address too) }
 */
export async function startWorld(cfg) {
  const q = new URLSearchParams(location.search);
  const inWall = parent !== window;
  const say = (m) => { if (inWall) parent.postMessage(m, location.origin); };
  const scale = QUALITY[q.get("quality")] ?? 1;
  const still = q.get("quality") === "still" || q.has("still");
  let data = null;
  if (!inWall) {
    data = { ...cfg.sample };
    for (const k of Object.keys(data)) if (q.has(k)) data[k] = Number(q.get(k));
  }
  let budget = { fps: inWall ? 30 : 60, paused: false };
  addEventListener("message", (e) => {
    if (e.source !== parent || e.origin !== location.origin || !e.data) return;
    if (e.data.type === "meadow:budget") budget = { fps: Number(e.data.fps) || 30, paused: Boolean(e.data.paused) };
    else if (e.data.type === "meadow:data") data = e.data.data ?? null;
  });
  const fail = (why) => { console.warn(`This painting can't be drawn here: ${why}`); say({ type: "meadow:unavailable", why }); };

  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  if (!adapter) return fail("this browser has no WebGPU");
  const dev = await adapter.requestDevice();
  dev.lost.then((i) => fail(`the graphics device was lost (${i.message})`));
  const src = await Promise.all(cfg.shaders.map((p) => fetch(new URL(p, location.href)).then((r) => r.text())));
  const [live, ...rest] = src.map((s) => s.replace(/^﻿/, ""));
  // Rename the shader parameter because WGSL reserves `in`.
  const code = HEAD + live.replace(/\bfn shade\(in: VertexOutput\)/, "fn shade(vin: VertexOutput)").replace(/\bin\.uv\b/g, "vin.uv") + "\n" + rest.join("\n") + TAIL;
  const mod = dev.createShaderModule({ code });
  const errors = (await mod.getCompilationInfo()).messages.filter((m) => m.type === "error");
  if (errors.length) return fail(`its shader didn't compile: ${errors[0].lineNum}: ${errors[0].message}`);

  const ctx = cfg.canvas.getContext("webgpu");
  ctx.configure({ device: dev, format: "rgba8unorm", alphaMode: "opaque" });
  const layout = dev.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
    { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
    { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
  ] });
  const pipe = dev.createRenderPipeline({
    layout: dev.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module: mod, entryPoint: "vs" },
    fragment: { module: mod, entryPoint: "fs", targets: [{ format: "rgba8unorm" }] },
    primitive: { topology: "triangle-list" },
  });
  const ub = dev.createBuffer({ size: NAMES.length * 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const empty = (w, h) => {
    const t = dev.createTexture({ size: [w, h], format: "rgba8unorm-srgb", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    dev.queue.writeTexture({ texture: t }, new Uint8Array(w * h * 4), { bytesPerRow: w * 4 }, [w, h]);
    return t;
  };
  const bind = dev.createBindGroup({ layout, entries: [
    { binding: 0, resource: { buffer: ub } },
    { binding: 1, resource: empty(64, 1).createView() },
    { binding: 2, resource: empty(360, 180).createView() },
  ] });

  // The screen in design units (short side 1080), and how the 1080 x 1920 frame sits on it.
  let view = { w: 1080, h: 1920, bx: 0, by: 0, z: 1 };
  const size = () => {
    const w = innerWidth, h = innerHeight;
    const px = Math.min(devicePixelRatio || 1, 1920 / Math.max(w, h)) * scale;
    cfg.canvas.width = Math.max(1, Math.round(w * px));
    cfg.canvas.height = Math.max(1, Math.round(h * px));
    const unit = 1080 / Math.min(w, h);
    view = { w: w * unit, h: h * unit, ...fitOf(cfg.fit, w * unit, h * unit) };
  };
  size();
  addEventListener("resize", size);

  // A finger, in design px. A short touch that doesn't move is a tap: the screen opens its choices.
  const NONE = [-1, -1, -1, -1];
  let finger = NONE, down = null, lastTouch = -1e9;
  const design = (e) => {
    const x = (e.clientX / innerWidth) * view.w, y = (e.clientY / innerHeight) * view.h;
    return [x * view.z + view.bx, y * view.z + view.by];
  };
  cfg.canvas.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; const p = design(e); finger = [p[0], p[1], p[0], p[1]]; lastTouch = performance.now(); });
  cfg.canvas.addEventListener("pointermove", (e) => { if (!down) return; const p = design(e); finger = [p[0], p[1], finger[0], finger[1]]; lastTouch = performance.now(); });
  const up = (e) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 14 && performance.now() - down.t < 500) say({ type: "meadow:tap" });
    down = null; finger = NONE;
  };
  cfg.canvas.addEventListener("pointerup", up);
  cfg.canvas.addEventListener("pointercancel", up);

  const u = new Float32Array(NAMES.length * 4);
  const t0 = performance.now();
  let frames = 0, last = 0, ready = false, counted = 0, countFrom = t0;
  const stats = { fps: 0, frames: 0, scale, size: [0, 0], gpu: adapter.info?.description || adapter.info?.vendor || "" };
  window.__meadow = stats;
  const frame = (now) => {
    requestAnimationFrame(frame);
    if (budget.paused && ready) return;
    if (now - last < 1000 / budget.fps - 2) return;
    last = now;
    const sec = still ? 20 : (now - t0) / 1000;
    const own = cfg.own({ data, sec, on: sec, frame: frames });
    u.set(finger, 0); for (let k = 1; k < 5; k++) u.set(NONE, k * 4);
    u.set([0, 0, down ? 1 : 0, (now - lastTouch) / 1000], 20);
    u.set([frames, sec, 0, frames & 1], 24);
    for (let k = 0; k < 4; k++) u.set(own[k] ?? [0, 0, 0, 0], 28 + k * 4);
    u.set([view.w, view.h, view.bx, view.by], 44);
    u.set([view.z, cfg.exposure ?? 1, 0, 1], 48);
    u.set([0, 0, 1, 1], 52);
    dev.queue.writeBuffer(ub, 0, u);
    const enc = dev.createCommandEncoder();
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
    pass.setPipeline(pipe); pass.setBindGroup(0, bind); pass.draw(3); pass.end();
    dev.queue.submit([enc.finish()]);
    frames++; counted++;
    if (now - countFrom >= 1000) {
      Object.assign(stats, { fps: Math.round((counted * 1000) / (now - countFrom)), frames, size: [cfg.canvas.width, cfg.canvas.height] });
      counted = 0; countFrom = now;
    }
    if (!ready) { ready = true; dev.queue.onSubmittedWorkDone().then(() => say("meadow:ready")); }
  };
  requestAnimationFrame(frame);
}
