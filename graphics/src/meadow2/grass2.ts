import * as THREE from "three";
import { scatterBlades } from "../grass";
import { WIND_GLSL, type Wind } from "../wind";

// Shade the roots and vary the blade colour in clumps. Backlighting passes through
// the upper blade and fades with distance.
//
// Grass as one instanced draw of a tapered, curved blade. Placement is log-uniform in distance inside the
// camera's view wedge, so the blade count per screen area stays roughly even; far blades are drawn taller
// and wider so they still cover the ground. Clumps come from a noise mask, not from uniform random.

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

const GNOISE = /* glsl */ `
float ghash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gnoise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); vec2 w = f * f * (3.0 - 2.0 * f);
  return mix(mix(ghash(i), ghash(i + vec2(1, 0)), w.x), mix(ghash(i + vec2(0, 1)), ghash(i + vec2(1, 1)), w.x), w.y); }
`;

/** `sunLight`: the sun's colour times its intensity (the scene's units), for the light through the blades. */
export function makeGrass(wind: Wind, sunDirView: { value: THREE.Vector3 }, sunLight: { value: THREE.Vector3 }, count: number, seed = 7, halfAngleDegrees = 24) {
  const geo = bladeGeometry();
  const { offset, params, vars, n } = scatterBlades(count, seed, halfAngleDegrees);
  geo.setAttribute("iOffset", new THREE.InstancedBufferAttribute(offset, 3));
  geo.setAttribute("iParams", new THREE.InstancedBufferAttribute(params, 4));
  geo.setAttribute("iVar", new THREE.InstancedBufferAttribute(vars, 4));
  geo.instanceCount = n;

  const mat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, wind.uniforms, { uSunView: sunDirView, uSunLight: sunLight });
    shader.vertexShader =
      `attribute vec3 iOffset;\nattribute vec4 iParams;\nattribute vec4 iVar;\nvarying float vT;\nvarying vec4 vVar;\nvarying vec2 vWp;\n${WIND_GLSL}\n` +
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
  vVar = iVar;
  vWp = iOffset.xz;`,
        );
    shader.fragmentShader =
      `varying float vT;\nvarying vec4 vVar;\nvarying vec2 vWp;\nuniform vec3 uSunView;\nuniform vec3 uSunLight;\n${GNOISE}\n` +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          /* glsl */ `
  // drifts of lush, yellow and cool green a few metres across, clumps inside them; each blade a little its own
  float n1 = gnoise(vWp * 0.09 + vec2(3.1, 7.7));
  float n2 = gnoise(vWp * 0.31 - vec2(5.3, 1.9));
  vec3 tip = mix(vec3(0.055, 0.17, 0.025), vec3(0.19, 0.25, 0.045), smoothstep(0.35, 0.75, n1));
  tip = mix(tip, vec3(0.05, 0.15, 0.075), smoothstep(0.6, 0.85, n2) * 0.6);
  tip *= 0.8 + 0.4 * vVar.x;
  vec3 root = vec3(0.012, 0.022, 0.006);
  vec3 dry = vec3(0.42, 0.34, 0.16) * (0.85 + 0.3 * n2);
  vec3 col = mix(root, tip, smoothstep(0.0, 0.8, vT));
  col = mix(col, dry * mix(0.5, 1.0, vT), clamp(vVar.w * 0.75, 0.0, 0.75));
  // down among the blades the light is choked: dark roots, darker where the clumps are thick
  float gAo = mix(0.4 + 0.2 * (1.0 - n2), 1.0, smoothstep(0.0, 0.85, vT));
  diffuseColor.rgb = col * gAo;`,
        )
        .replace(
          "#include <emissivemap_fragment>",
          /* glsl */ `#include <emissivemap_fragment>
  // light through the thin upper blade when the sun is behind it, faded with distance (a far blade is under a
  // pixel and only sparkles); and a waxy sheen where a blade turns the sun toward the eye
  float gDist = length(vViewPosition);
  float back = pow(max(dot(-normalize(vViewPosition), uSunView), 0.0), 5.0) * vT * vT * (1.0 - smoothstep(25.0, 90.0, gDist));
  totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.92, 0.5) * back * 1.4 * uSunLight / 3.14159265;`,
        );
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.name = "grass";
  return { mesh, count: n };
}
