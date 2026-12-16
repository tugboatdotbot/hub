// The terrain, grass and tree share one height function of (x, z).
// Meters, Y up, camera at the origin looking down -Z. No dependencies.

/** Where the tree stands on the plan: x, z in meters (the camera is at the origin looking down -Z). */
export const TREE_XZ = { x: 3.2, y: -30 };

function hash(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function vnoise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbm(x: number, y: number, oct = 4): number {
  let f = 0, amp = 0.5, fr = 1;
  for (let i = 0; i < oct; i++) {
    f += amp * vnoise(x * fr, y * fr);
    fr *= 2.03;
    amp *= 0.5;
  }
  return f;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function groundHeight(x: number, z: number): number {
  const d = Math.hypot(x, z);
  // a gentle hollow where the camera stands
  let h = -0.35 * Math.exp(-(d * d) / (2 * 6 * 6));
  // the low rise the tree stands on
  const dt = Math.hypot(x - TREE_XZ.x, z - TREE_XZ.y);
  h += 0.9 * Math.exp(-(dt * dt) / (2 * 14 * 14));
  // rolling meadow
  h += (fbm(x * 0.025 + 3.1, z * 0.025 - 7.7) - 0.5) * 1.6 * smooth(5, 40, d);
  // far hills rising out of the haze
  const far = smooth(90, 420, d);
  h += far * (fbm(x * 0.0035 + 11.0, z * 0.0035 + 2.0, 5) * 70 - 14);
  return h;
}
