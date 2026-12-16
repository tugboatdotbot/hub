// ---- the live preamble (ambient/studio/shaders/_live.wgsl) -------------------------------------------------------------
// Put in front of every experience's shader by the studio bundler (broker/studio.mjs). Each experience is one ShaderMesh
// plane over the whole wall whose source is this file plus its own, so the wall recompiles it the moment the file
// changes, while it plays. An experience defines `fn draw(ip: vec2<i32>, p: vec2<f32>) -> vec3<f32>`: the linear
// light at a point `p` of its own 1080 x 1920 design frame (px from the top left; `ip` is p rounded down); the wall tone
// maps it (AgX). An experience draws into a tile of the wall's grid, any size and shape: the preamble maps each pixel
// of the tile into the design frame through the experience's `fit` (its behavior says which design point to keep
// where, and how far to zoom out, on a landscape tile), so p can run past 0-1080 or 0-1920 on the sides and a shader
// just keeps drawing its world there. In a 9:16 portrait tile the mapping is the identity. The preamble also rounds
// the tile's corners, fades it in and out, and applies the experience's exposure.
//
// What it reads, the same as the compute kernels it came from:
//   u.f0, u.f1   fingers: x, y, last x, last y (design px, like p); x < 0: none (u.f2-f4 are always none)
//   u.st         landed bits, lifted bits, fingers down, seconds since a touch
//   u.t          frame, seconds, the room's warmth 0-1 (wellbeing: the wall warms after sunset; the preamble tints the
//                picture with it, so a draw() needn't), 1 on odd frames
//   u.a-u.d      the experience's own four numbers each (its behavior's own())
//   xrow(k)      its data rows (its behavior's x()), exact float32s; -1 where empty; xcount() of them (16, 64 or 256)
//   landBit(c, r) the one-degree land mask, column c from 180°W, row r from 90°N: 1 land, 0 sea
//   VIEW         the tile in its own units (short side 1080): w, h, and the mapping's offset
//   TILE         the mapping's scale, the exposure's gain, the corner radius (tile units), the tile's opacity
//   u_clip()     the tile's mask: the part of it that's uncovered (x0, y0, x1, y1 in 0-1 from its top left); tiles come
//                and go behind it, never through transparency

struct U {
  f0: vec4<f32>, f1: vec4<f32>, f2: vec4<f32>, f3: vec4<f32>, f4: vec4<f32>,
  st: vec4<f32>, t: vec4<f32>, a: vec4<f32>, b: vec4<f32>, c: vec4<f32>, d: vec4<f32>,
};
var<private> u: U;
const NOF4: vec4<f32> = vec4<f32>(-1.0, -1.0, -1.0, -1.0);
var<private> VIEW: vec4<f32>;
var<private> TILE: vec4<f32>;

/** the sRGB curve, which the engine decodes from a picture made in code (so the bytes come back exactly) */
fn srgbEnc(v: f32) -> f32 { return select(1.055 * pow(v, 1.0 / 2.4) - 0.055, v * 12.92, v <= 0.0031308); }
fn xf(k: i32) -> f32 {
  let c = textureLoad(tex_x, vec2<i32>(k, 0), 0);
  let b = vec4<u32>(round(vec4<f32>(srgbEnc(c.r), srgbEnc(c.g), srgbEnc(c.b), c.a) * 255.0));
  return bitcast<f32>(b.x | (b.y << 8u) | (b.z << 16u) | (b.w << 24u));
}
/** how many data rows there are room for (16, 64 or 256; empty ones read -1) */
fn xcount() -> i32 { return i32(textureDimensions(tex_x).x) / 4; }
fn xrow(k: i32) -> vec4<f32> { let i = clamp(k, 0, xcount() - 1) * 4; return vec4<f32>(xf(i), xf(i + 1), xf(i + 2), xf(i + 3)); }
fn landBit(c: i32, r: i32) -> f32 { return step(0.5, textureLoad(tex_land, vec2<i32>(c, r), 0).r); }

fn finger(k: i32) -> vec4<f32> { switch (k) { case 0: { return u.f0; } case 1: { return u.f1; } case 2: { return u.f2; } case 3: { return u.f3; } default: { return u.f4; } } }
fn hash2(c: vec2<i32>, s: u32) -> f32 {
  var v = u32(c.x + 65536) * 747796405u + u32(c.y + 65536) * 2891336453u + s * 277803737u;
  v = ((v >> ((v >> 28u) + 4u)) ^ v) * 277803737u;
  v = (v >> 22u) ^ v;
  return f32(v) / 4294967295.0;
}
fn vnoise(q: vec2<f32>, s: u32) -> f32 {
  let i = vec2<i32>(floor(q)); let f = fract(q); let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i, s), hash2(i + vec2<i32>(1, 0), s), w.x), mix(hash2(i + vec2<i32>(0, 1), s), hash2(i + vec2<i32>(1, 1), s), w.x), w.y);
}
fn fbm(q: vec2<f32>, s: u32) -> f32 { var a = 0.5; var x = q; var r = 0.0; for (var k = 0; k < 5; k++) { r += a * vnoise(x, s + u32(k)); x = x * 2.03 + vec2<f32>(13.1, 7.7); a *= 0.5; } return r; }
fn segd(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>) -> f32 { let ab = b - a; let t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0); return distance(p, a + ab * t); }
fn hue(h: f32) -> vec3<f32> { return clamp(abs(fract(h + vec3<f32>(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, vec3<f32>(0.0), vec3<f32>(1.0)); }

const PI: f32 = 3.14159265;
const TAU: f32 = 6.2831853;

fn sat(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
fn rot2(a: f32) -> mat2x2<f32> { let c = cos(a); let s = sin(a); return mat2x2<f32>(c, s, -s, c); }
fn luma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }
fn hash1(x: f32) -> f32 { return fract(sin(x * 127.1 + 311.7) * 43758.5453); }
fn vnoise1(x: f32, s: u32) -> f32 { let i = floor(x); let f = fract(x); let w = f * f * (3.0 - 2.0 * f); return mix(hash2(vec2<i32>(i32(i), 7), s), hash2(vec2<i32>(i32(i) + 1, 7), s), w); }
fn fbm1(x: f32, s: u32) -> f32 { var a = 0.5; var p = x; var r = 0.0; for (var k = 0; k < 6; k++) { r += a * vnoise1(p, s + u32(k)); p = p * 2.07 + 3.1; a *= 0.5; } return r; }
/** fbm with its gradient-free warp: domain warped once, for cloud and terrain shapes that don't look like noise */
fn wfbm(q: vec2<f32>, s: u32) -> f32 { let w = vec2<f32>(fbm(q + vec2<f32>(1.7, 9.2), s + 11u), fbm(q + vec2<f32>(8.3, 2.8), s + 17u)); return fbm(q + w * 1.6, s); }

/** a blackbody's color at temperature K, normalized to its brightest channel (Tanner Helland's fit, good 1000-40000 K) */
fn blackbody(k: f32) -> vec3<f32> {
  let t = clamp(k, 1000.0, 40000.0) / 100.0;
  var r = 1.0; var g = 0.0; var b = 1.0;
  if (t <= 66.0) { g = 0.390081579 * log(t) - 0.631841444; } else { r = 1.29293619 * pow(t - 60.0, -0.1332047592); g = 1.12989086 * pow(t - 60.0, -0.0755148492); }
  if (t <= 19.0) { b = 0.0; } else if (t < 66.0) { b = 0.543206789 * log(t - 10.0) - 1.19625408; }
  let c = clamp(vec3<f32>(r, g, b), vec3<f32>(0.0), vec3<f32>(1.0));
  return c / max(max(c.r, c.g), max(c.b, 1e-3));
}

/** stars on the unit sphere of directions: a hashed grid per cube-ish cell, twinkling */
fn starsDir(d: vec3<f32>, t: f32, density: f32) -> vec3<f32> {
  let uv = vec2<f32>(atan2(d.z, d.x) / TAU + 0.5, acos(clamp(d.y, -1.0, 1.0)) / PI);
  var col = vec3<f32>(0.0);
  for (var layer = 0; layer < 3; layer++) {
    let sc = vec2<f32>(900.0, 450.0) * (0.6 + f32(layer) * 0.55);
    let q = uv * sc;
    let cell = vec2<i32>(floor(q));
    let h = hash2(cell, 91u + u32(layer));
    if (h < density * (0.16 - f32(layer) * 0.05)) {
      let c = vec2<f32>(hash2(cell, 3u + u32(layer)), hash2(cell, 5u + u32(layer)));
      let dd = length(fract(q) - c);
      let mag = pow(hash2(cell, 13u + u32(layer)), 6.0);
      let tw = 0.75 + 0.25 * sin(t * (1.5 + h * 4.0) + h * 40.0);
      let temp = mix(3500.0, 11000.0, hash2(cell, 17u + u32(layer)));
      col += blackbody(temp) * exp(-dd * dd * 140.0) * (0.12 + mag * 2.2) * tw;
    }
  }
  return col;
}

/** a ray against a sphere at the origin: the near hit distance, or -1 */
fn iSphere(ro: vec3<f32>, rd: vec3<f32>, r: f32) -> f32 {
  let b = dot(ro, rd); let c = dot(ro, ro) - r * r; let h = b * b - c;
  if (h < 0.0) { return -1.0; }
  return -b - sqrt(h);
}

/** A clear sky's light in direction `d` with the sun at `s` (both unit, y up): a Rayleigh-ish blue that reddens and
 *  dims as the sun sinks, a horizon band, the sun's Mie glow, the twilight wedge and the night's deep blue. */
fn skyLight(d: vec3<f32>, s: vec3<f32>) -> vec3<f32> {
  let alt = s.y;
  let h = max(d.y, 0.0);
  let mu = dot(d, s);
  let day = smoothstep(-0.30, 0.15, alt);
  let golden = smoothstep(0.35, 0.02, alt) * smoothstep(-0.20, 0.0, alt);
  // the air's color at the zenith and at the horizon, by sun height
  let zen = mix(vec3<f32>(0.004, 0.007, 0.018), mix(vec3<f32>(0.08, 0.16, 0.42), vec3<f32>(0.10, 0.27, 0.80), smoothstep(0.0, 0.5, alt)), day);
  var hor = mix(vec3<f32>(0.012, 0.016, 0.03), mix(vec3<f32>(0.50, 0.56, 0.70), vec3<f32>(0.52, 0.66, 0.88), smoothstep(0.1, 0.6, alt)), day);
  hor = mix(hor, vec3<f32>(1.05, 0.52, 0.24), golden * (0.55 + 0.45 * pow(max(mu, 0.0), 2.0)));
  var c = mix(hor, zen, pow(1.0 - pow(1.0 - h, 3.0), 0.9));
  // the twilight wedge: pink above, earth shadow blue-grey low, opposite the sun
  let twi = smoothstep(0.12, -0.02, alt) * smoothstep(-0.22, -0.05, alt);
  c += vec3<f32>(0.35, 0.16, 0.22) * twi * exp(-h * 6.0) * smoothstep(-0.2, 0.6, -mu);
  c += vec3<f32>(0.9, 0.35, 0.12) * twi * exp(-h * 9.0) * pow(max(mu, 0.0), 3.0);
  // the sun's glow (Mie), strongest near the horizon
  let mie = pow(max(mu, 0.0), 12.0) * 0.6 + pow(max(mu, 0.0), 220.0) * 6.0;
  c += mix(vec3<f32>(1.0, 0.92, 0.8), vec3<f32>(1.0, 0.55, 0.25), golden) * mie * smoothstep(-0.12, 0.02, alt) * (1.0 + golden);
  return c;
}

/** the sun's own light reaching the ground (color and strength), by its height */
fn sunLight(alt: f32) -> vec3<f32> {
  let a = max(alt, 0.0);
  return mix(vec3<f32>(1.0, 0.42, 0.16), vec3<f32>(1.0, 0.95, 0.88), smoothstep(0.02, 0.5, a)) * smoothstep(-0.03, 0.08, alt) * 2.2;
}

fn sstep(e0: f32, e1: f32, x: f32) -> f32 { return smoothstep(e0, e1, x); }

fn shade(in: VertexOutput) -> vec4<f32> {
  u = U(u_f0(), u_f1(), NOF4, NOF4, NOF4, u_st(), u_t(), u_a(), u_b(), u_c(), u_d());
  VIEW = u_view(); TILE = u_tile();
  // the tile (its own units, short side 1080) -> the experience's own design frame
  let q = in.uv * VIEW.xy;
  let p = q * TILE.x + VIEW.zw;
  let raw = draw(vec2<i32>(floor(p)), p) * TILE.y;
  // the room's warmth: blue and green pulled down the way a warm lamp would, evening into night
  let col = raw * mix(vec3<f32>(1.0), vec3<f32>(1.0, 0.8, 0.55), clamp(u.t.z, 0.0, 1.0));
  // rounded corners, antialiased, and the tile's fade
  let hs = VIEW.xy * 0.5;
  let d = length(max(abs(q - hs) - (hs - vec2<f32>(TILE.z)), vec2<f32>(0.0))) - TILE.z;
  let clip = u_clip();
  let fy = max(fwidth(in.uv.y), 1e-5); let fx = max(fwidth(in.uv.x), 1e-5);
  let mask = clamp((in.uv.y - clip.y) / fy + 0.5, 0.0, 1.0) * clamp((clip.w - in.uv.y) / fy + 0.5, 0.0, 1.0) * clamp((in.uv.x - clip.x) / fx + 0.5, 0.0, 1.0) * clamp((clip.z - in.uv.x) / fx + 0.5, 0.0, 1.0);
  let alpha = clamp(0.5 - d / max(fwidth(d), 1e-3), 0.0, 1.0) * TILE.w * mask;
  // what the compute version could store (its rgba8 image held 0-4); also keeps a NaN off the screen
  return vec4<f32>(clamp(select(col, vec3<f32>(0.0), col != col), vec3<f32>(0.0), vec3<f32>(4.0)), alpha);
}
