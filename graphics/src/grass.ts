import * as THREE from "three";
import { fbm, groundHeight, TREE_POS } from "./terrain";
import { WIND_GLSL, type Wind } from "./wind";

// Grass as one instanced draw of a tapered, curved blade. Placement is log-uniform in distance inside the
// camera's view wedge, so the blade count per screen area stays roughly even; far blades are drawn taller
// and wider so they still cover the ground. Clumps come from a noise mask, not from uniform random.

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bladeGeometry(): THREE.InstancedBufferGeometry {
  // x in [-0.5, 0.5] across (tapering to 0 at the tip), y in [0, 1] along the blade.
  const SEG = 5;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i < SEG; i++) {
    const t = i / SEG;
    const w = 0.5 * (1 - t * 0.85);
    pos.push(-w, t, 0, w, t, 0);
    uv.push(0, t, 1, t);
  }
  pos.push(0, 1, 0);
  uv.push(0.5, 1);
  for (let i = 0; i < SEG - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const last = (SEG - 1) * 2;
  idx.push(last, last + 1, SEG * 2);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(new Array((pos.length / 3) * 3).fill(0).map((_, k) => (k % 3 === 2 ? 1 : 0)), 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Place the blades deterministically from a seed.
 *  Returns typed arrays per blade: offset (x,y,z), params (angle, height, width,
 *  stiffness) and vars (color variation, phase, lean angle, dryness). */
export function scatterBlades(count: number, seed = 7, halfAngleDegrees = 24) {
  const rnd = mulberry32(seed);
  const offset = new Float32Array(count * 3);
  const params = new Float32Array(count * 4); // angle, height, width, stiffness
  const vars = new Float32Array(count * 4); // color variation, phase, lean angle, dryness

  const HALF = THREE.MathUtils.degToRad(halfAngleDegrees);
  const RMIN = 0.7, RMAX = 220;
  let n = 0, tries = 0;
  while (n < count && tries < count * 6) {
    tries++;
    const a = (rnd() * 2 - 1) * HALF;
    const r = RMIN * Math.pow(RMAX / RMIN, rnd());
    const x = Math.sin(a) * r, z = -Math.cos(a) * r;
    // clumping: dense tufts and thinner gaps
    const m = fbm(x * 0.35 + 5.0, z * 0.35 - 3.0, 3);
    const patch = fbm(x * 0.06 - 9.0, z * 0.06 + 4.0, 2);
    if (rnd() > 0.25 + 1.4 * (m - 0.35) + 0.5 * (patch - 0.5)) continue;
    // no grass right on the trunk
    if (Math.hypot(x - TREE_POS.x, z - TREE_POS.y) < 1.2) continue;
    const grow = 1 + r / 80;
    const spread = 1 + r / 16;
    offset[n * 3] = x;
    offset[n * 3 + 1] = groundHeight(x, z) - 0.02;
    offset[n * 3 + 2] = z;
    const tall = rnd() < 0.08 ? 1.6 : 1.0; // occasional taller stems
    params[n * 4] = rnd() * Math.PI;
    params[n * 4 + 1] = (0.12 + rnd() * 0.24) * tall * (0.6 + 0.8 * m) * grow;
    params[n * 4 + 2] = (0.012 + rnd() * 0.01) * spread;
    params[n * 4 + 3] = 0.6 + rnd() * 0.8;
    vars[n * 4] = rnd();
    vars[n * 4 + 1] = rnd();
    vars[n * 4 + 2] = rnd() * Math.PI * 2;
    vars[n * 4 + 3] = Math.max(0, fbm(x * 0.05 + 1.7, z * 0.05 + 8.1, 3) - 0.44) * 2.2 + rnd() * rnd() * 0.5;
    n++;
  }
  return { offset, params, vars, n };
}

export function makeGrass(wind: Wind, sunDirView: { value: THREE.Vector3 }, count: number, seed = 7) {
  const geo = bladeGeometry();
  const { offset, params, vars, n } = scatterBlades(count, seed);
  geo.setAttribute("iOffset", new THREE.InstancedBufferAttribute(offset, 3));
  geo.setAttribute("iParams", new THREE.InstancedBufferAttribute(params, 4));
  geo.setAttribute("iVar", new THREE.InstancedBufferAttribute(vars, 4));
  geo.instanceCount = n;

  const mat = new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, wind.uniforms, { uSunView: sunDirView });
    shader.vertexShader =
      `attribute vec3 iOffset;\nattribute vec4 iParams;\nattribute vec4 iVar;\nvarying float vT;\nvarying vec4 vVar;\n${WIND_GLSL}\n` +
      shader.vertexShader
        .replace(
          "#include <beginnormal_vertex>",
          /* glsl */ `
  float ang = iParams.x;
  vec2 acrossDir = vec2(cos(ang), sin(ang));
  vec3 objectNormal = normalize(mix(vec3(-acrossDir.y, 0.0, acrossDir.x), vec3(0.0, 1.0, 0.0), 0.55));`,
        )
        .replace(
          "#include <begin_vertex>",
          /* glsl */ `
  float t = position.y;
  float h = iParams.y;
  vec2 wp = iOffset.xz;
  vec2 bend = vec2(cos(iVar.z), sin(iVar.z)) * 0.22;
  float wl = length(uWind);
  vec2 wd = wl > 0.0 ? uWind / wl : vec2(1.0, 0.0);
  float wave = sin(dot(wp, wd) * 0.16 - uWaveTime * 1.5) * 0.5 + 0.5;
  float wave2 = sin(dot(wp, vec2(0.37, -0.93)) * 0.43 - uWaveTime * 2.2 + iVar.y * 6.2831) * 0.5 + 0.5;
  float flutter = sin(uWaveTime * 6.5 + iVar.y * 40.0) * 0.05;
  bend += uWind * (0.3 + 0.7 * wave * wave * (0.6 + 0.4 * wave2)) / iParams.w + vec2(flutter, flutter * 0.6);
  bend += gustAt(wp) / iParams.w;
  float bl = length(bend);
  if (bl > 1.3) { bend *= 1.3 / bl; bl = 1.3; }
  float k = t * t;
  float across = position.x * iParams.z;
  vec3 transformed = vec3(
    iOffset.x + acrossDir.x * across + bend.x * k * h,
    iOffset.y + t * h * (1.0 - 0.38 * bl * bl * k),
    iOffset.z + acrossDir.y * across + bend.y * k * h);
  vT = t;
  vVar = iVar;`,
        );
    shader.fragmentShader =
      `varying float vT;\nvarying vec4 vVar;\nuniform vec3 uSunView;\n` +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          /* glsl */ `
  vec3 root = vec3(0.02, 0.04, 0.01);
  vec3 tip = mix(vec3(0.10, 0.20, 0.035), vec3(0.22, 0.27, 0.06), vVar.x);
  vec3 dry = vec3(0.42, 0.34, 0.15);
  vec3 col = mix(root, tip, smoothstep(0.0, 0.85, vT));
  col = mix(col, dry * mix(0.55, 1.0, vT), clamp(vVar.w, 0.0, 0.85));
  diffuseColor.rgb = col * (0.85 + 0.3 * vVar.x);`,
        )
        .replace(
          "#include <emissivemap_fragment>",
          /* glsl */ `#include <emissivemap_fragment>
  // light through the blade when the sun is behind it
  float back = pow(max(dot(-normalize(vViewPosition), uSunView), 0.0), 3.0);
  totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.86, 0.6) * back * 1.6 * vT;`,
        );
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.name = "grass";
  return { mesh, count: n };
}
