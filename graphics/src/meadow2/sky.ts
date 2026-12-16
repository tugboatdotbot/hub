import * as THREE from "three";

// Compute Rayleigh and Mie scattering over a curved Earth for the current sun angle.
// Clouds 1,800 m above the ground combine wind-driven shapes with a 256 × 256
// texture that the CPU updates when a finger paints on the sky.
//
// Units: the scene works in tens of thousands of lux and nits (so the sun's disc fits a half-float target): the sun
// at noon is 11, a white surface it lights is 11 / pi, the zenith a quarter of that.

export type V3 = [number, number, number];
const RE = 6360e3, RA = 6420e3, HR = 8000, HM = 1200, SUN_I = 20;
const BR: V3 = [5.8e-6, 13.5e-6, 33.1e-6], BM = 12e-6;
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function hitSphere(o: V3, d: V3, r: number, far: boolean): number {
  const b = dot(o, d), c = dot(o, o) - r * r, h = b * b - c;
  if (h < 0) return -1;
  return far ? -b + Math.sqrt(h) : -b - Math.sqrt(h);
}
/** What's left of the sun's light reaching a point `h` metres up (rgb, 0-1). */
export function sunTransmit(sun: V3, h: number): V3 {
  const o: V3 = [0, RE + h, 0];
  if (hitSphere(o, sun, RE, false) > 0) return [0, 0, 0];
  const t = hitSphere(o, sun, RA, true), n = 16, dl = t / n;
  let r = 0, m = 0;
  for (let i = 0; i < n; i++) {
    const q: V3 = [o[0] + sun[0] * dl * (i + 0.5), o[1] + sun[1] * dl * (i + 0.5), o[2] + sun[2] * dl * (i + 0.5)];
    const hq = Math.hypot(q[0], q[1], q[2]) - RE;
    r += Math.exp(-hq / HR) * dl; m += Math.exp(-hq / HM) * dl;
  }
  return BR.map((b) => Math.exp(-(b * r + BM * 1.1 * m))) as V3;
}
/** The sky's light along a direction (the model's units). */
export function skyAlong(d: V3, sun: V3): V3 {
  const o: V3 = [0, RE + 20, 0];
  let tmax = hitSphere(o, d, RA, true);
  const tg = hitSphere(o, d, RE, false);
  if (tg > 0) tmax = tg;
  const n = 12, ds = tmax / n;
  let odR = 0, odM = 0;
  const sR: V3 = [0, 0, 0], sM: V3 = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const p: V3 = [o[0] + d[0] * ds * (i + 0.5), o[1] + d[1] * ds * (i + 0.5), o[2] + d[2] * ds * (i + 0.5)];
    const h = Math.hypot(p[0], p[1], p[2]) - RE;
    const hr = Math.exp(-h / HR) * ds, hm = Math.exp(-h / HM) * ds;
    odR += hr; odM += hm;
    const lt = sunTransmit(sun, h);
    const vt = BR.map((b) => Math.exp(-(b * odR + BM * 1.1 * odM)));
    for (let k = 0; k < 3; k++) { sR[k] += lt[k] * vt[k] * hr; sM[k] += lt[k] * vt[k] * hm; }
  }
  const mu = dot(d, sun), g = 0.76;
  const pR = (3 / (16 * Math.PI)) * (1 + mu * mu);
  const pM = ((3 / (8 * Math.PI)) * ((1 - g * g) * (1 + mu * mu))) / ((2 + g * g) * Math.pow(1 + g * g - 2 * g * mu, 1.5));
  return [0, 1, 2].map((k) => SUN_I * (sR[k] * BR[k] * pR + sM[k] * BM * pM)) as V3;
}
export const lum = (c: V3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
export const sunDir = (azDeg: number, elDeg: number): V3 => {
  const a = (azDeg * Math.PI) / 180, e = (elDeg * Math.PI) / 180;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
};
const NOON_T = lum(sunTransmit(sunDir(0, 90), 0));
const NOON_Z = lum(skyAlong([0, 1, 0], sunDir(0, 60)));
/** the model's sky units to the scene's (the zenith at a 60-degree sun is 0.9, i.e. 9000 nits) */
export const SKY_TO_SCENE = 0.9 / NOON_Z;

/** Everything the sun's place decides, in the scene's units. */
export function lighting(az: number, el: number) {
  const sun = sunDir(az, el);
  const T = sunTransmit(sun, 0);
  const zen = skyAlong([0, 1, 0], sun);
  const hor = skyAlong([Math.sin(0.2), 0.03, -Math.cos(0.2)], sun);
  const sunI = 11 * (lum(T) / NOON_T) * Math.max(0, Math.min(1, (el + 1) / 3));
  const zenI = lum(zen) * SKY_TO_SCENE;
  // exposure: brighten as the light falls, but only part way, so dusk still looks like dusk
  const exposure = 0.2 * Math.pow(Math.max(1e-4, (sunI + zenI * Math.PI) / (11 + 0.9 * Math.PI)), -0.62);
  return { sun, T, zen, hor, sunI, zenI, exposure };
}

// ---- the painted clouds ----------------------------------------------------------------------------------------
export const DECK = 1800, MAPW = 24000, MAPC: [number, number] = [0, -10000], MAPN = 256;
export const WIND: [number, number] = [0.0000016 * 60, 0.0000006 * 60]; // map units a second

export class CloudMap {
  readonly data = new Float32Array(MAPN * MAPN);
  readonly texture = new THREE.DataTexture(this.data, MAPN, MAPN, THREE.RedFormat, THREE.FloatType);
  private dirty = false;
  constructor() {
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.wrapS = this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.needsUpdate = true;
  }
  /** Paint along a stroke from a to b (map units), radius r (map units). */
  paint(a: [number, number], b: [number, number], r: number, amount = 0.35) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(len / (r * 0.4)));
    for (let s = 0; s <= steps; s++) {
      const cx = a[0] + ((b[0] - a[0]) * s) / steps, cy = a[1] + ((b[1] - a[1]) * s) / steps;
      const x0 = Math.floor((cx - r * 2) * MAPN), x1 = Math.ceil((cx + r * 2) * MAPN);
      const y0 = Math.floor((cy - r * 2) * MAPN), y1 = Math.ceil((cy + r * 2) * MAPN);
      for (let y = Math.max(0, y0); y <= Math.min(MAPN - 1, y1); y++) {
        for (let x = Math.max(0, x0); x <= Math.min(MAPN - 1, x1); x++) {
          const dx = (x + 0.5) / MAPN - cx, dy = (y + 0.5) / MAPN - cy;
          const k = Math.exp(-(dx * dx + dy * dy) / (2 * r * r)) * amount / steps * 2;
          const i = y * MAPN + x;
          this.data[i] = Math.min(1, this.data[i] + k * (1 - this.data[i] * 0.6));
        }
      }
    }
    this.dirty = true;
  }
  /** Thin a little (called every frame); send the map if it changed. */
  tick(dt: number) {
    const f = Math.pow(0.9928, dt); // half gone in about 1.5 minutes
    if (this.dirty || (this.frame++ % 30) === 0) {
      for (let i = 0; i < this.data.length; i++) this.data[i] *= this.dirty ? 1 : Math.pow(f, 30);
      this.texture.needsUpdate = true;
      this.dirty = false;
    }
  }
  private frame = 0;
}

// ---- the sky dome ---------------------------------------------------------------------------------------------
const SKY_GLSL = /* glsl */ `
uniform vec3 uSun;        // toward the sun
uniform vec3 uSunCol;     // the sun's colour at the ground, the model's units (SUN_I x transmittance)
uniform vec3 uZen;        // the zenith's colour, the model's units
uniform float uToScene;   // the model's units to the scene's
uniform float uDisc;      // 1 draws the sun's disc and glow (0 for the environment's capture)
uniform sampler2D uClouds;
uniform vec2 uDrift;
uniform float uCover;     // how cloudy the wind's own clouds are
uniform float uTime;
uniform float uCamY;
uniform vec3 uGround;     // the meadow's light seen from above (the scene's units): what the environment's capture
                          // shows below the horizon, where the visible sky would otherwise be bright haze
varying vec3 vDir;

const float RE = 6360000.0;
const float RA = 6420000.0;
const vec3 BR = vec3(5.8e-6, 13.5e-6, 33.1e-6);
const float BM = 12e-6;
const float HR = 8000.0;
const float HM = 1200.0;
const float SUN_I = 20.0;
const float DECK = ${DECK.toFixed(1)};
const float MAPW = ${MAPW.toFixed(1)};
const vec2 MAPC = vec2(${MAPC[0].toFixed(1)}, ${MAPC[1].toFixed(1)});

float farHit(vec3 ro, vec3 rd, float r) { float b = dot(ro, rd); float c = dot(ro, ro) - r * r; float h = b * b - c; if (h < 0.0) return -1.0; return -b + sqrt(h); }
float nearHit(vec3 ro, vec3 rd, float r) { float b = dot(ro, rd); float c = dot(ro, ro) - r * r; float h = b * b - c; if (h < 0.0) return -1.0; return -b - sqrt(h); }

vec3 atmosphere(vec3 rd, vec3 sun) {
  vec3 ro = vec3(0.0, RE + uCamY + 20.0, 0.0);
  float tmax = farHit(ro, rd, RA);
  float tg = nearHit(ro, rd, RE);
  if (tg > 0.0) tmax = tg;
  float ds = tmax / 14.0;
  float odR = 0.0, odM = 0.0;
  vec3 sumR = vec3(0.0), sumM = vec3(0.0);
  for (int i = 0; i < 14; i++) {
    vec3 p = ro + rd * (ds * (float(i) + 0.5));
    float h = length(p) - RE;
    float hr = exp(-h / HR) * ds, hm = exp(-h / HM) * ds;
    odR += hr; odM += hm;
    if (nearHit(p, sun, RE) > 0.0) continue;
    float tl = farHit(p, sun, RA);
    float dl = tl / 5.0;
    float lR = 0.0, lM = 0.0;
    for (int j = 0; j < 5; j++) {
      vec3 q = p + sun * (dl * (float(j) + 0.5));
      float hq = length(q) - RE;
      lR += exp(-hq / HR) * dl; lM += exp(-hq / HM) * dl;
    }
    vec3 att = exp(-(BR * (odR + lR) + BM * 1.1 * (odM + lM)));
    sumR += att * hr; sumM += att * hm;
  }
  float mu = dot(rd, sun);
  float pR = 3.0 / (16.0 * 3.14159265) * (1.0 + mu * mu);
  float g = 0.76;
  float pM = 3.0 / (8.0 * 3.14159265) * ((1.0 - g * g) * (1.0 + mu * mu)) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  return SUN_I * (sumR * BR * pR + sumM * BM * pM);
}

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); vec2 w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), w.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), w.x), w.y); }
float fbm(vec2 p) { float a = 0.5, r = 0.0; for (int k = 0; k < 5; k++) { r += a * vnoise(p); p = p * 2.03 + vec2(13.1, 7.7); a *= 0.5; } return r; }

float cloudAt(vec2 xz) {
  vec2 m = (xz - MAPC) / MAPW + 0.5 + uDrift;
  vec2 drift = uDrift * MAPW;
  float own = smoothstep(0.5, 0.72, fbm((xz + drift) / 4200.0)) * uCover;
  float painted = (all(greaterThan(m, vec2(0.0))) && all(lessThan(m, vec2(1.0)))) ? texture2D(uClouds, m).r : 0.0;
  float detail = fbm((xz + drift * 1.15) / 650.0 + vec2(uTime * 0.004, 0.0));
  return smoothstep(0.18, 0.75, (own + painted) * (0.55 + 0.9 * detail));
}

void main() {
  vec3 dir = normalize(vDir);
  vec3 sun = normalize(uSun);
  vec3 look = vec3(dir.x, max(dir.y, 0.004), dir.z);
  vec3 col = atmosphere(normalize(look), sun);
  float mu = dot(dir, sun);
  float lumc = dot(col, vec3(0.2126, 0.7152, 0.0722));
  // stars, once the sky has darkened enough to show them
  float night = smoothstep(0.03, 0.004, lumc);
  if (night > 0.0 && dir.y > 0.0) {
    vec2 sc = floor(vec2(atan(dir.x, -dir.z), dir.y) * 900.0);
    float st = hash(sc);
    col += vec3(0.9, 0.92, 1.0) * step(0.9985, st) * (st - 0.9985) * 400.0 * night * 0.02;
  }
  float cov = 0.0;
  if (dir.y > 0.012) {
    float tc = DECK / dir.y;
    vec3 hit = dir * tc;
    cov = cloudAt(hit.xz);
    if (cov > 0.001) {
      vec2 toward = sun.xz / max(sun.y, 0.08) * 220.0;
      float dsun = cloudAt(hit.xz + toward);
      float light = exp(-2.2 * dsun) * (0.55 + 0.45 * exp(-1.5 * cov));
      float g = 0.6;
      float hg = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5) / (4.0 * 3.14159265);
      vec3 cc = uSunCol * light * (0.09 + hg * 0.5) + uZen * (0.85 - 0.35 * cov);
      cc += uSunCol * pow(max(mu, 0.0), 8.0) * (1.0 - cov) * cov * 1.2;
      float fade = exp(-tc / 70000.0);
      col = mix(col, cc, cov * fade);
    }
  }
  col *= uToScene;
  if (uDisc < 0.5) {
    // the environment's capture: the glow round the sun clamped (its light is the DirectionalLight's, which casts
    // shadows: an unshadowed copy of it in the fill washed every shadow out), and the ground below the horizon
    float zl = dot(uZen * uToScene, vec3(0.2126, 0.7152, 0.0722));
    float cl = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col *= min(1.0, zl * 2.5 / max(cl, 1e-6));
    col = mix(col, uGround, smoothstep(0.01, -0.03, dir.y));
  }
  // the sun: a disc darkened at its limb, a tight glow and a wide one, behind the clouds
  if (uDisc > 0.5) {
    float ang = acos(clamp(mu, -1.0, 1.0));
    float r = 0.0095;
    float disc = 1.0 - smoothstep(r * 0.92, r * 1.04, ang);
    float limb = sqrt(max(0.0, 1.0 - (ang / r) * (ang / r)));
    vec3 sc = uSunCol / 20.0;
    col += sc * (disc * (0.55 + 0.45 * limb) * 150.0 * (1.0 - cov) + 1.5 * exp(-ang / 0.02) * (1.0 - 0.6 * cov) + 0.15 * exp(-ang / 0.1));
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

export function makeSky(clouds: CloudMap) {
  const uniforms = {
    uSun: { value: new THREE.Vector3(0, 0.2, -1) },
    uSunCol: { value: new THREE.Vector3(1, 1, 1) },
    uZen: { value: new THREE.Vector3(0.1, 0.2, 0.4) },
    uToScene: { value: SKY_TO_SCENE },
    uDisc: { value: 1 },
    uClouds: { value: clouds.texture },
    uDrift: { value: new THREE.Vector2() },
    uCover: { value: 0.55 },
    uTime: { value: 0 },
    uCamY: { value: 1.3 },
    uGround: { value: new THREE.Vector3(0.05, 0.07, 0.03) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `varying vec3 vDir; void main() { vDir = position; vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w; }`,
    fragmentShader: SKY_GLSL,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(3000, 48, 24), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return { mesh, uniforms };
}
