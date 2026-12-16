// Where the sun is, and when it rises and sets, for a place on Earth. A compact version of the
// standard low-precision solar formulas (good to well under a degree, plenty for a painting).

const RAD = Math.PI / 180;

export type SunPosition = { az: number; el: number };

/** Azimuth (degrees clockwise from north) and elevation (degrees above the horizon) at time t (ms). */
export function sunPosition(t: number, lat: number, lon: number): SunPosition {
  const n = t / 86_400_000 + 2440587.5 - 2451545.0;
  const L = mod(280.46 + 0.9856474 * n, 360);
  const g = mod(357.528 + 0.9856003 * n, 360) * RAD;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const eps = (23.439 - 0.0000004 * n) * RAD;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const gmst = mod(18.697374558 + 24.06570982441908 * n, 24) * 15;
  const ha = (gmst + lon) * RAD - ra;
  const la = lat * RAD;
  const el = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(ha));
  return { az: mod(az / RAD, 360), el: el / RAD };
}

/** Sunrise and sunset (ms) during the local day that starts at dayStart, or null if the sun doesn't cross. */
export function sunTimes(dayStart: number, lat: number, lon: number): { sunrise: number | null; sunset: number | null } {
  const HORIZON = -0.833; // the sun's upper edge, with the air's bending
  let sunrise: number | null = null, sunset: number | null = null;
  let prev = sunPosition(dayStart, lat, lon).el - HORIZON;
  const step = 5 * 60_000;
  for (let t = dayStart + step; t <= dayStart + 86_400_000; t += step) {
    const cur = sunPosition(t, lat, lon).el - HORIZON;
    if (prev < 0 && cur >= 0 && sunrise === null) sunrise = refine(t - step, t, lat, lon, HORIZON);
    if (prev >= 0 && cur < 0 && sunset === null) sunset = refine(t - step, t, lat, lon, HORIZON);
    prev = cur;
  }
  return { sunrise, sunset };
}

function refine(a: number, b: number, lat: number, lon: number, horizon: number): number {
  const rising = sunPosition(a, lat, lon).el < horizon;
  for (let i = 0; i < 20; i++) {
    const m = (a + b) / 2;
    const above = sunPosition(m, lat, lon).el >= horizon;
    if (above === rising) b = m; else a = m;
  }
  return Math.round((a + b) / 2);
}

function mod(x: number, m: number): number {
  return ((x % m) + m) % m;
}
