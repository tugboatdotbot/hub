import * as THREE from "three";

// One wind field shared by the grass and the tree (spec §28): a steady breeze plus up to MAX_GUSTS
// touch gusts. A gust starts where the finger went down, travels in the swipe direction as a front,
// widens as it goes and fades over about three seconds.

export const MAX_GUSTS = 12;
export const GUST_LIFE = 4.0; // seconds after which a gust no longer contributes
const FRONT_SPEED = 9.0; // m/s

export class Wind {
  readonly breeze = new THREE.Vector2(-0.55, -0.35); // direction * strength, toward the camera-left
  readonly gustA = Array.from({ length: MAX_GUSTS }, () => new THREE.Vector4()); // origin.xz, dir.xz
  readonly gustB = Array.from({ length: MAX_GUSTS }, () => new THREE.Vector4(-100, 0, 0, 0)); // t0, strength
  private next = 0;
  added = 0;

  /** Shader uniforms shared by every material the wind moves. */
  readonly uniforms = {
    uTime: { value: 0 },
    uWaveTime: { value: 0 }, // drives the breeze; frozen in ?freeze mode so a gust test sees only the gust
    uWind: { value: this.breeze },
    uGustA: { value: this.gustA },
    uGustB: { value: this.gustB },
  };

  addGust(origin: THREE.Vector2, dir: THREE.Vector2, strength: number, t: number) {
    const i = this.next++ % MAX_GUSTS;
    const d = dir.clone().normalize();
    this.gustA[i].set(origin.x, origin.y, d.x, d.y);
    this.gustB[i].set(t, strength, 0, 0);
    this.added++;
  }

  /** The same gust function as the shader, evaluated on the CPU (for the tree, which moves as one body). */
  gustAt(p: THREE.Vector2, t: number, out = new THREE.Vector2()): THREE.Vector2 {
    out.set(0, 0);
    for (let i = 0; i < MAX_GUSTS; i++) {
      const A = this.gustA[i], B = this.gustB[i];
      const age = t - B.x;
      if (B.y <= 0 || age < 0 || age > GUST_LIFE) continue;
      const dx = p.x - A.x, dz = p.y - A.y;
      const along = dx * A.z + dz * A.w;
      const ax = dx - along * A.z, az = dz - along * A.w;
      const across = Math.hypot(ax, az);
      const front = age * FRONT_SPEED;
      const width = 2.5 + age * 3.0;
      const g = B.y * Math.exp(-((along - front) ** 2) / 18) * Math.exp(-(across * across) / (2 * width * width)) *
        Math.exp(-age * 0.9) * (along > -3 ? 1 : 0);
      out.x += A.z * g;
      out.y += A.w * g;
    }
    return out;
  }
}

/** GLSL for the same field, injected into the grass shader. */
export const WIND_GLSL = /* glsl */ `
uniform float uTime;
uniform float uWaveTime;
uniform vec2 uWind;
uniform vec4 uGustA[${MAX_GUSTS}];
uniform vec4 uGustB[${MAX_GUSTS}];
vec2 gustAt(vec2 p) {
  vec2 sum = vec2(0.0);
  for (int i = 0; i < ${MAX_GUSTS}; i++) {
    vec4 A = uGustA[i]; vec4 B = uGustB[i];
    float age = uTime - B.x;
    if (B.y <= 0.0 || age < 0.0 || age > ${GUST_LIFE.toFixed(1)}) continue;
    vec2 d = p - A.xy;
    float along = dot(d, A.zw);
    float across = length(d - along * A.zw);
    float front = age * ${FRONT_SPEED.toFixed(1)};
    float width = 2.5 + age * 3.0;
    float g = B.y * exp(-(along - front) * (along - front) / 18.0)
                  * exp(-across * across / (2.0 * width * width))
                  * exp(-age * 0.9) * step(-3.0, along);
    sum += A.zw * g;
  }
  return sum;
}
`;
