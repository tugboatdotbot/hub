import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { groundHeight, makeGround, TREE_POS } from "../terrain";
import { loadTree, type TreeUniforms } from "../tree";
import { Wind } from "../wind";
import { makeGrass } from "./grass2";
import { CloudMap, DECK, lighting, MAPC, MAPW, makeSky, SKY_TO_SCENE, WIND, type V3 } from "./sky";

// The sky model in sky.ts drives the sunlight, ambient lighting and haze.
// Recapture the environment map when the sky changes.

//   Drag the sun (or its marker at the top edge, when it's above the frame): up and down is the time of day,
//   sideways turns it round the sky. Drag on the sky to paint cloud. Drag across the meadow to send a gust.
//
// URL flags: ?az=&el= the sun (degrees); ?still=1 a fixed moment (?t= which, seconds); ?debug=1 the fps; ?grass=N blades;
// ?scale=0.3-1 draw a smaller picture and stretch it to the screen (Meadow OS's lighter picture levels).

const q = new URLSearchParams(location.search);
const STILL = q.has("still");
const DEBUG = q.has("debug");
const GRASS = Number(q.get("grass") ?? 1_200_000);
const SCALE = Math.max(0.3, Math.min(1, Number(q.get("scale") ?? 1) || 1));
// ?os=1: run inside Meadow OS. The OS screen sets the sun and the frame budget, and a short tap is passed up to it.
const OS = q.has("os") && window.parent !== window;
const budget = { fps: 60, paused: false };
const W = 1080, H = 1920;

const stats = { ready: false, fps: 0, frames: 0, grass: 0, error: "" as string, el: 0, az: 0 };
(window as any).__meadow = stats;

const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
renderer.setPixelRatio(SCALE);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(54, window.innerWidth / window.innerHeight, 0.1, 4000);
camera.position.set(0, groundHeight(0, 0) + 1.6, 0);
camera.rotation.set(THREE.MathUtils.degToRad(7.5), 0, 0, "YXZ");
camera.updateMatrixWorld();

// ---- the sky, its clouds, and the light it gives -----------------------------------------------------------
const clouds = new CloudMap();
const sky = makeSky(clouds);
scene.add(sky.mesh);
const envScene = new THREE.Scene();
const envSky = new THREE.Mesh(sky.mesh.geometry, sky.mesh.material);
envSky.scale.setScalar(0.01); // inside the capture camera's far plane
envScene.add(envSky);
const pmrem = new THREE.PMREMGenerator(renderer);
let envRT: THREE.WebGLRenderTarget | null = null;
function captureEnvironment() {
  sky.uniforms.uDisc.value = 0; // the sun's own light comes from the DirectionalLight
  const rt = pmrem.fromScene(envScene, 0, 0.001, 100);
  sky.uniforms.uDisc.value = 1;
  envRT?.dispose();
  envRT = rt;
  scene.environment = q.has("noenv") ? null : rt.texture; // ?noenv: no sky fill (a check on the shadows)
}

const sun = new THREE.DirectionalLight(0xffffff, 1);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -48, right: 48, top: 48, bottom: -48, near: 60, far: 260 });
sun.shadow.camera.updateProjectionMatrix(); // (its box is only read from the projection: without this it stays 10 m wide)
sun.shadow.bias = -0.0003;
sun.shadow.normalBias = 0.05;
sun.shadow.radius = 3;
scene.add(sun, sun.target);
scene.fog = new THREE.FogExp2(0x888888, 0.0009);

const sunView = { value: new THREE.Vector3() };
const sunLight = { value: new THREE.Vector3() };
const sunState = { az: Number(q.get("az") ?? -12), el: Number(q.get("el") ?? 12), dirty: true };
let envAge = 999;

function applySun() {
  const L = lighting(sunState.az, sunState.el);
  const s = new THREE.Vector3(...L.sun);
  sky.uniforms.uSun.value.copy(s);
  sky.uniforms.uSunCol.value.set(L.T[0] * 20, L.T[1] * 20, L.T[2] * 20);
  sky.uniforms.uZen.value.set(...L.zen);
  const m = Math.max(L.T[0], L.T[1], L.T[2], 1e-6);
  sun.color.setRGB(L.T[0] / m, L.T[1] / m, L.T[2] / m);
  sun.intensity = L.sunI;
  sun.castShadow = L.sunI > 0.005 && !q.has("noshadow"); // ?noshadow: a check on the shadow map
  const target = new THREE.Vector3(TREE_POS.x, groundHeight(TREE_POS.x, TREE_POS.y), TREE_POS.y + 6);
  sun.position.copy(target).addScaledVector(s, 150);
  sun.target.position.copy(target);
  sunView.value.copy(s).transformDirection(camera.matrixWorldInverse);
  sunLight.value.set(sun.color.r * L.sunI, sun.color.g * L.sunI, sun.color.b * L.sunI);
  treeU.uBackLight!.value.copy(sunLight.value).multiplyScalar(0.1);
  // the meadow seen from above, for the environment's lower half: its green times the light falling on it (the sun
  // on level ground plus the sky), over pi
  const fall = L.sunI * Math.max(0, L.sun[1]) + L.zenI * Math.PI;
  sky.uniforms.uGround.value.set(0.06, 0.09, 0.035).multiplyScalar(fall / Math.PI);
  // the haze: the horizon's colour, half desaturated (at dusk the raw horizon toward the sun is a red that would
  // paint the far meadow), in the scene's units
  const hl = (L.hor[0] * 0.2126 + L.hor[1] * 0.7152 + L.hor[2] * 0.0722) * SKY_TO_SCENE;
  const hm = Math.max(L.hor[0], L.hor[1], L.hor[2], 1e-6);
  (scene.fog as THREE.FogExp2).color.setRGB(...(L.hor.map((x) => (0.5 + 0.5 * (x / hm)) * hl * 0.9) as V3));
  renderer.toneMappingExposure = L.exposure;
  stats.el = sunState.el; stats.az = sunState.az;
}

// ---- the post: bloom on the sun and bright sky, then tone mapping -----------------------------------------
const target = new THREE.WebGLRenderTarget(Math.round(window.innerWidth * SCALE), Math.round(window.innerHeight * SCALE), { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, target);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth / 2, window.innerHeight / 2), 0.18, 0.35, 12.0);
composer.addPass(bloom);
composer.addPass(new OutputPass());
composer.setSize(window.innerWidth, window.innerHeight); // every pass at the drawn size (smaller when ?scale is set)

// ---- the land, the grass, the tree ---------------------------------------------------------------------------
const wind = new Wind();
const treeU: TreeUniforms = {
  uTime: wind.uniforms.uTime, uWaveTime: wind.uniforms.uWaveTime, uSway: { value: new THREE.Vector2() },
  uTreeBase: { value: 0 }, uTreeHeight: { value: 15 }, uSunView: sunView,
  // Light through backlit leaves follows the sun.
  uBackLight: { value: new THREE.Vector3() },
};

async function init() {
  applySun();
  captureEnvironment();
  const load = (u: string) => new THREE.TextureLoader().loadAsync(u);
  const [map, normalMap, armMap] = await Promise.all([
    load("/leafy_grass/textures/leafy_grass_diff_2k.jpg"),
    load("/leafy_grass/textures/leafy_grass_nor_gl_2k.jpg"),
    load("/leafy_grass/textures/leafy_grass_arm_2k.jpg"),
  ]);
  scene.add(makeGround({ map, normalMap, armMap }));
  // The original artwork is portrait. Cover the desktop frame as well when embedded.
  const aspect = Math.max(camera.aspect, screen.width / screen.height, screen.height / screen.width);
  const viewHalfAngle = THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * aspect));
  const grassHalfAngle = window.parent === window ? 24 : Math.max(24, viewHalfAngle + 8);
  const grass = makeGrass(wind, sunView, sunLight, GRASS, 7, grassHalfAngle);
  stats.grass = grass.count;
  scene.add(grass.mesh);
  const tree = await loadTree("/jacaranda_tree/jacaranda_tree_2k.gltf", treeU);
  scene.add(tree.group);
  renderer.compile(scene, camera);
  start();
}

// ---- touch: the sun, the clouds, the gusts ----------------------------------------------------------------
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function rayAt(x: number, y: number): THREE.Vector3 {
  ndc.set((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  return ray.ray.direction.clone();
}
function groundPoint(x: number, y: number): THREE.Vector2 | null {
  const d = rayAt(x, y), o = camera.position;
  if (d.y > -0.005) return null;
  let prev = 0;
  for (let t = 0.5; t < 400; t *= 1.08) {
    if (o.y + d.y * t < groundHeight(o.x + d.x * t, o.z + d.z * t)) {
      let a = prev, b = t;
      for (let i = 0; i < 16; i++) { const m = (a + b) / 2; if (o.y + d.y * m < groundHeight(o.x + d.x * m, o.z + d.z * m)) b = m; else a = m; }
      return new THREE.Vector2(o.x + d.x * b, o.z + d.z * b);
    }
    prev = t;
  }
  return null;
}
/** A screen point's place on the cloud map, and a brush radius there (70 px on screen), or null below the sky. */
function onDeck(x: number, y: number, time: number): [number, number, number] | null {
  const d = rayAt(x, y);
  if (d.y < 0.02) return null;
  const t = DECK / d.y;
  const focal = window.innerHeight / 2 / Math.tan(THREE.MathUtils.degToRad(27));
  return [(d.x * t - MAPC[0]) / MAPW + 0.5 - WIND[0] * time, (d.z * t - MAPC[1]) / MAPW + 0.5 - WIND[1] * time, Math.min(0.06, (70 * t) / focal / MAPW)];
}
/** The sun's place on screen (px), and whether it's in front. */
function sunOnScreen(): { x: number; y: number; front: boolean } {
  const p = sky.uniforms.uSun.value.clone().multiplyScalar(1000).add(camera.position).project(camera);
  return { x: ((p.x + 1) / 2) * window.innerWidth, y: ((1 - p.y) / 2) * window.innerHeight, front: p.z < 1 };
}

type Touch = { kind: "sun" | "paint" | "gust"; x: number; y: number; az: number; el: number; deck: [number, number, number] | null; g: THREE.Vector2 | null; t: number };
const touches = new Map<number, Touch>();
let now = 0;
const el = renderer.domElement;
el.addEventListener("pointerdown", (e) => {
  el.setPointerCapture(e.pointerId);
  const s = sunOnScreen();
  const mark = s.front && s.y > 40 ? s : { x: s.front ? Math.max(60, Math.min(window.innerWidth - 60, s.x)) : window.innerWidth / 2, y: 54 };
  const grabbed = [...touches.values()].some((t) => t.kind === "sun");
  let kind: Touch["kind"] = "gust";
  if (!OS && !grabbed && Math.hypot(e.clientX - mark.x, e.clientY - mark.y) < 180 * (window.innerHeight / H)) kind = "sun";
  else if (rayAt(e.clientX, e.clientY).y > 0.02) kind = "paint";
  touches.set(e.pointerId, { kind, x: e.clientX, y: e.clientY, az: sunState.az, el: sunState.el, deck: onDeck(e.clientX, e.clientY, now), g: groundPoint(e.clientX, e.clientY), t: performance.now() });
});
el.addEventListener("pointermove", (e) => {
  const t = touches.get(e.pointerId);
  if (!t) return;
  if (t.kind === "sun") {
    const degPerPx = 54 / window.innerHeight;
    sunState.el = Math.max(-9, Math.min(78, t.el - (e.clientY - t.y) * degPerPx));
    sunState.az = t.az + (e.clientX - t.x) * degPerPx * 1.2;
    sunState.dirty = true;
  } else if (t.kind === "paint") {
    const d = onDeck(e.clientX, e.clientY, now);
    if (d && t.deck) clouds.paint([t.deck[0], t.deck[1]], [d[0], d[1]], d[2]);
    t.deck = d;
  } else {
    const dt = performance.now() - t.t;
    const dx = e.clientX - t.x, dy = e.clientY - t.y;
    if (Math.hypot(dx, dy) < 14 || dt < 60) return;
    const g = groundPoint(e.clientX, e.clientY);
    if (g && t.g && g.distanceToSquared(t.g) > 1e-4) wind.addGust(t.g, g.clone().sub(t.g), THREE.MathUtils.clamp(0.35 + (Math.hypot(dx, dy) / dt) * 0.45, 0.4, 1.7), now);
    t.x = e.clientX; t.y = e.clientY; t.t = performance.now(); t.g = g;
  }
});
const taps = new Map<number, { x: number; y: number; t: number }>();
el.addEventListener("pointerdown", (e) => taps.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() }));
const end = (e: PointerEvent) => {
  touches.delete(e.pointerId);
  const tap = taps.get(e.pointerId);
  taps.delete(e.pointerId);
  if (OS && e.type === "pointerup" && tap && performance.now() - tap.t < 450 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 16) {
    window.parent.postMessage({ type: "meadow:tap", x: e.clientX / window.innerWidth, y: e.clientY / window.innerHeight }, location.origin);
  }
};
el.addEventListener("pointerup", end);
el.addEventListener("pointercancel", end);
(window as any).__sun = (az: number, elv: number) => { sunState.az = az; sunState.el = elv; sunState.dirty = true; };

// ---- the loop --------------------------------------------------------------------------------------------------
const hud = document.getElementById("hud")!;
if (DEBUG) hud.style.display = "block";
const marker = document.getElementById("sunmark")!;
const treeGust = new THREE.Vector2();
const swayVel = new THREE.Vector2();
function start() {
  const t0 = performance.now();
  let last = t0, fpsT = t0, fpsN = 0;
  const renderFrame = () => {
    const tNow = performance.now();
    if (budget.fps < 55 && tNow - last < 1000 / budget.fps - 4) return; // the OS's frame budget
    const dt = Math.min(budget.fps < 55 ? 0.12 : 0.05, (tNow - last) / 1000);
    last = tNow;
    now = STILL ? Number(q.get("t") ?? 7.3) : (tNow - t0) / 1000; // ?t= the frozen moment (s)
    wind.uniforms.uTime.value = now;
    wind.uniforms.uWaveTime.value = now;
    if (sunState.dirty) { applySun(); sunState.dirty = false; envAge = Math.max(envAge, 8); }
    // the sky's light on everything else, captured again when the sky has changed (a few times a second at most)
    envAge++;
    // (a still, a frame a minute in Meadow OS, takes the new light at once)
    if ((STILL && envAge >= 9) || (envAge >= 10 && (envAge >= 90 || touches.size))) { captureEnvironment(); envAge = 0; }
    clouds.tick(dt);
    sky.uniforms.uTime.value = now;
    sky.uniforms.uDrift.value.set(WIND[0] * now, WIND[1] * now);
    sky.mesh.position.copy(camera.position);
    // the tree as one heavy body: a damped spring toward breeze and gusts
    wind.gustAt(TREE_POS, now, treeGust);
    const tx = wind.breeze.x * 0.22 + treeGust.x * 0.3, ty = wind.breeze.y * 0.22 + treeGust.y * 0.3;
    const sway = treeU.uSway.value;
    if (STILL) sway.set(tx, ty);
    else {
      swayVel.x += ((tx - sway.x) * 6 - swayVel.x * 3.5) * dt; swayVel.y += ((ty - sway.y) * 6 - swayVel.y * 3.5) * dt;
      sway.x += swayVel.x * dt; sway.y += swayVel.y * dt;
    }
    // the sun's marker at the top edge, when the sun is above the frame
    const s = sunOnScreen();
    const showMark = !OS && (!s.front || s.y < 40); // (a handle for dragging the sun; the OS sets the sun itself)
    marker.style.display = showMark ? "block" : "none";
    if (showMark) marker.style.left = `${(s.front ? Math.max(60, Math.min(window.innerWidth - 60, s.x)) : window.innerWidth / 2) - 30}px`;

    composer.render();
    stats.frames++;
    fpsN++;
    if (tNow - fpsT > 1000) {
      stats.fps = (fpsN * 1000) / (tNow - fpsT);
      fpsN = 0; fpsT = tNow;
      if (DEBUG) hud.textContent = `${stats.fps.toFixed(1)} fps  sun ${sunState.el.toFixed(1)}°\ngrass ${stats.grass.toLocaleString()}  calls ${renderer.info.render.calls}`;
    }
    if (stats.frames === 6) {
      stats.ready = true;
      if (window.parent !== window) window.parent.postMessage("meadow:ready", location.origin);
    }
  };
  // The kitchen keeps the scene loaded so a round trip preserves the landscape.
  // Stop rendering while its frame or the browser tab is hidden.
  function syncVisibility() {
    const visible = !document.hidden && !budget.paused && (!window.frameElement || window.frameElement.getClientRects().length > 0);
    last = performance.now();
    renderer.setAnimationLoop(visible ? renderFrame : null);
  }
  if (window.parent !== window) {
    window.addEventListener("message", event => {
      if (event.origin !== location.origin || event.source !== window.parent) return;
      const m = event.data;
      if (m === "meadow:visibility") syncVisibility();
      else if (OS && m?.type === "meadow:budget") {
        budget.fps = Math.max(1 / 300, Math.min(60, Number(m.fps) || 60)); // down to a frame every five minutes
        if (Boolean(m.paused) !== budget.paused) { budget.paused = Boolean(m.paused); syncVisibility(); }
      } else if (OS && m?.type === "meadow:sun" && Number.isFinite(m.az) && Number.isFinite(m.el)) {
        const el = Math.max(-9, Math.min(78, m.el));
        // a big jump (a restart, a moved clock): relight everything at once, not over the next few seconds
        if (Math.abs(el - sunState.el) > 1 || Math.abs(m.az - sunState.az) > 3) envAge = 90;
        sunState.az = m.az; sunState.el = el; sunState.dirty = true;
      }
    });
  }
  document.addEventListener("visibilitychange", syncVisibility);
  syncVisibility();
}

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

init().catch((e) => { stats.error = String(e?.stack ?? e); console.error(e); });
