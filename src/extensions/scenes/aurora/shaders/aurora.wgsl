// Ambient OS · Aurora (NOAA SWPC): curtains over a still northern lake, as strong as the planet's geomagnetic activity
// right now. The planetary K-index sets how high and bright they reach and how far toward red and violet they go (a
// quiet Kp is a low green arc on the horizon; a storm fills the sky), the solar wind's speed sets how fast they ripple,
// and a southward magnetic field (negative Bz) brightens them. A finger pulls the curtains toward it.
//   u.a = Kp 0-9, solar wind km/s, Bz nT, seconds
//   u.b = how the scene breathes in (0-1 over its first seconds), 0, 0, 0


const HOR: f32 = 1180.0;

// the far shore: low snowy hills, then a line of spruce
fn hills(x: f32) -> f32 { return HOR - 34.0 - 46.0 * fbm1(x * 0.0026 + 2.0, 301u) - 10.0 * fbm1(x * 0.012, 302u); }
fn spruce(x: f32) -> f32 {
  // the tallest spruce over this column: a few staggered rows of narrow trees with tiered branches
  var top = HOR;
  for (var row = 0; row < 3; row++) {
    let w = 11.0 + f32(row) * 4.0;
    let cell = floor(x / w);
    for (var k = -1; k <= 1; k++) {
      let c = cell + f32(k);
      let h0 = hash2(vec2<i32>(i32(c), row), 311u);
      if (h0 < 0.18) { continue; }
      let cx = (c + 0.2 + 0.6 * hash2(vec2<i32>(i32(c), row), 313u)) * w;
      let H = (18.0 + 46.0 * hash2(vec2<i32>(i32(c), row), 317u)) * (1.0 - f32(row) * 0.22) * (0.6 + 0.6 * fbm1(c * 0.05 + f32(row), 319u));
      let dx = abs(x - cx);
      // tiers: the outline steps in and out going up
      let y = H * (1.0 - dx / (H * 0.24)) + 3.0 * sin((H - dx) * 0.8);
      if (y > 0.0) { top = min(top, HOR - 6.0 * f32(row) - y); }
    }
  }
  return top;
}

/** the aurora's light along the view through a pixel at (x, y) above the horizon */
fn aurora(x: f32, y: f32, t: f32, kp: f32, speed: f32, fingerX: f32, pull: f32) -> vec3<f32> {
  let strength = (0.13 + kp / 9.0 * 1.3);
  let reach = 0.07 + kp * 0.08;                    // how far up the sky the curtains climb (fraction of the sky)
  let skyH = HOR;
  let hgt = (HOR - y) / skyH;                       // 0 at the horizon, 1 at the top
  var col = vec3<f32>(0.0);
  for (var i = 0; i < 4; i++) {
    let fi = f32(i);
    // each curtain's lower edge wanders across the sky and folds slowly
    let ph = t * speed * (0.05 + fi * 0.013);
    var xx = x / 1080.0;
    xx += pull * 0.18 * exp(-pow((x - fingerX) / 260.0, 2.0)) * sign(fingerX - x);
    let base = 0.06 + fi * 0.045 * (0.5 + kp * 0.12) + 0.08 * (fbm1(xx * (1.6 + fi * 0.5) + ph + fi * 7.0, 331u + u32(i)) - 0.5) + 0.04 * sin(xx * 5.0 + ph * 2.0 + fi);
    let above = hgt - base;
    if (above < -0.02) { continue; }
    // vertical rays: fine streaks that drift sideways along the curtain
    let rays = 0.35 + 0.65 * pow(fbm1(xx * 70.0 - ph * 6.0 + fi * 13.0, 341u + u32(i)), 2.0) * 1.6;
    let fold = 0.5 + 0.5 * sin(xx * 9.0 + ph * 3.0 + fi * 2.0);
    let lower = sstep(-0.02, 0.01, above) * exp(-max(above, 0.0) / (reach * (0.4 + 0.25 * fi)));
    let lum = lower * rays * (0.5 + 0.7 * fold) * (1.0 - fi * 0.18);
    // color through height: green oxygen low, red oxygen high (only when strong), a violet hem in storms
    let green = vec3<f32>(0.18, 1.0, 0.48);
    let red = vec3<f32>(1.0, 0.18, 0.32);
    let hi = sstep(reach * 0.5, reach * 1.6, above) * sstep(2.5, 6.0, kp);
    var c = mix(green, red, hi);
    c = mix(c, vec3<f32>(0.6, 0.3, 1.0), exp(-max(above, 0.0) * 160.0) * sstep(4.0, 7.0, kp) * 0.7);
    col += c * lum * strength;
  }
  // the diffuse glow under the arcs
  col += vec3<f32>(0.05, 0.22, 0.12) * exp(-hgt / (0.08 + kp * 0.03)) * strength * 0.5;
  return col;
}

fn draw(ip: vec2<i32>, p: vec2<f32>) -> vec3<f32> {
  let kp = clamp(u.a.x, 0.0, 9.0);
  let speed = clamp(u.a.y / 420.0, 0.5, 2.5);
  let bz = u.a.z;
  let t = u.a.w;
  let gain = (1.0 + max(-bz, 0.0) * 0.06) * (0.3 + 0.7 * u.b.x);
  // a finger pulls the curtains
  var fx = -9999.0; var pull = 0.0;
  for (var k = 0; k < 5; k++) { let f = finger(k); if (f.x >= 0.0 && f.y < HOR) { fx = f.x; pull = 1.0; } }

  // reflections in the lake: the same sky, mirrored, rippled and darker
  var q = p;
  var refl = 0.0;
  if (p.y > HOR) {
    let dy = p.y - HOR;
    let rip = sin(dy * 0.35 - t * 1.2 + fbm1(p.x * 0.01, 351u) * 6.0) * (1.0 + dy * 0.012) + (fbm(vec2<f32>(p.x * 0.02, dy * 0.06 - t * 0.2), 353u) - 0.5) * 6.0;
    q = vec2<f32>(p.x + rip * 1.6, HOR - dy + rip * 0.6);
    refl = 1.0;
  }

  // the night sky
  let dir = normalize(vec3<f32>((q.x - 540.0) / 1100.0, (HOR - q.y) / 1100.0 + 0.05, 1.0));
  var col = vec3<f32>(0.004, 0.007, 0.016) + vec3<f32>(0.006, 0.012, 0.02) * exp(-(HOR - q.y) / 500.0);
  col += starsDir(dir, t, 1.2) * 0.7;
  col += aurora(q.x, q.y, t, kp, speed, fx, pull) * gain;

  // the far shore and the spruce, black against it (and in the reflection)
  let hl = hills(q.x);
  if (q.y > hl) { col = mix(vec3<f32>(0.012, 0.016, 0.03), vec3<f32>(0.03, 0.05, 0.06), sstep(hl + 30.0, hl, q.y)) + aurora(q.x, hl - 4.0, t, kp, speed, fx, pull) * gain * 0.08; }
  let tr = spruce(q.x);
  if (q.y > tr && q.y <= HOR + 0.5) { col = vec3<f32>(0.004, 0.006, 0.009); }

  if (refl > 0.5) {
    let dy = p.y - HOR;
    col *= 0.55 * exp(-dy / 1400.0);
    // the lake's own darkness close by, and a faint sheen
    col += vec3<f32>(0.002, 0.004, 0.006);
    col *= 1.0 - 0.35 * sstep(200.0, 740.0, dy);
  }
  let v = length((p - vec2<f32>(540.0, 900.0)) / vec2<f32>(900.0, 1250.0));
  col *= 1.0 - 0.25 * sstep(0.55, 1.15, v);
  return col;
}
