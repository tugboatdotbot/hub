// <meadow-qr text="http://192.168.1.20:8481/?code=123456"> — a code a phone's camera reads, so nobody types an
// address. Drawn in the page; nothing is fetched and nothing outside Meadow is used: the encoder below is our
// own, written from the QR standard (ISO/IEC 18004): bytes, error correction level M, versions 1 to 10, which
// holds up to 213 bytes, plenty for an address with a pairing code.
//   text    what the code says (an address)
//   label   words for a screen reader (default "A code to scan with a phone's camera")
// A text too long for the code draws nothing and sets the attribute `too-long`.

import { Widget } from "./base.js";

// ---- the tables for level M, versions 1–10: error-correction bytes per block, then [blocks, data bytes] ----
const BLOCKS = [null,
  [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]],
  [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]],
];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const capacity = (v) => BLOCKS[v].slice(1).reduce((n, [count, data]) => n + count * data, 0);

// ---- arithmetic in GF(256), for the Reed–Solomon error-correction bytes ----
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

export function errorBytes(data, count) {
  let gen = [1];
  for (let i = 0; i < count; i++) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) { next[j] ^= gen[j]; next[j + 1] ^= mul(gen[j], EXP[i]); }
    gen = next;
  }
  const rem = new Array(count).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem.shift();
    rem.push(0);
    for (let j = 0; j < count; j++) rem[j] ^= mul(gen[j + 1], factor);
  }
  return rem;
}

/** The 15 format bits for level M and a mask (BCH code, then the standard's fixed pattern). */
export function formatBits(mask) {
  const data = (0b00 << 3) | mask; // level M is 00
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}
export function versionBits(version) {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | rem;
}

/** The data and error-correction bytes for a text, in the order they go into the code. */
export function codewords(bytes, version) {
  const total = capacity(version);
  const bits = [];
  const put = (value, length) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  put(0b0100, 4);                              // byte mode
  put(bytes.length, version < 10 ? 8 : 16);    // how many bytes
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, total * 8 - bits.length)); // the end mark
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((n, b) => (n << 1) | b, 0));
  for (let pad = 0xec; data.length < total; pad ^= 0xec ^ 0x11) data.push(pad);

  const [ecCount, ...groups] = BLOCKS[version];
  const blocks = [];
  let at = 0;
  for (const [count, size] of groups) for (let i = 0; i < count; i++) { const d = data.slice(at, at + size); at += size; blocks.push({ d, e: errorBytes(d, ecCount) }); }
  const out = [];
  const longest = Math.max(...blocks.map((b) => b.d.length));
  for (let i = 0; i < longest; i++) for (const b of blocks) if (i < b.d.length) out.push(b.d[i]);
  for (let i = 0; i < ecCount; i++) for (const b of blocks) out.push(b.e[i]);
  return out;
}

/**
 * Encode a text. Returns { size, version, mask, rows } where rows[y][x] is true for a dark square, or null
 * when the text is too long.
 */
export function encode(text) {
  const bytes = [...new TextEncoder().encode(String(text))];
  let version = 0;
  for (let v = 1; v <= 10; v++) if (bytes.length + (v < 10 ? 2 : 3) <= capacity(v)) { version = v; break; }
  if (!version) return null;
  const size = version * 4 + 17;
  const dark = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, on) => { if (x >= 0 && y >= 0 && x < size && y < size) { dark[y][x] = Boolean(on); fixed[y][x] = true; } };

  // The three corner squares with their light border, the two dotted lines, the small squares.
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      set(cx + dx, cy + dy, d !== 2 && d !== 4);
    }
  }
  for (let i = 8; i < size - 8; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  const centers = ALIGN[version];
  for (const cy of centers) for (const cx of centers) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  const drawFormat = (mask) => {
    const bits = formatBits(mask), bit = (i) => (bits >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true); // always dark
  };
  drawFormat(0); // holds the places; the real bits go in once the mask is chosen
  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) { const a = size - 11 + (i % 3), b = Math.floor(i / 3), on = (bits >>> i) & 1; set(a, b, on); set(b, a, on); }
  }

  // The message, in a zigzag up and down from the bottom right, two columns at a time.
  const words = codewords(bytes, version);
  let n = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
      if (!fixed[y][x] && n < words.length * 8) { dark[y][x] = ((words[n >>> 3] >>> (7 - (n & 7))) & 1) === 1; n++; }
    }
  }

  // Eight masks; keep the one a camera finds easiest (the standard's four penalties).
  const MASKS = [
    (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];
  const flip = (mask) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[mask](x, y)) dark[y][x] = !dark[y][x]; };
  let best = 0, least = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    flip(mask); drawFormat(mask);
    const p = penalty(dark, size);
    if (p < least) { least = p; best = mask; }
    flip(mask);
  }
  flip(best); drawFormat(best);
  return { size, version, mask: best, rows: dark };
}

function penalty(m, size) {
  let p = 0, darkCount = 0;
  const lines = [];
  for (let i = 0; i < size; i++) { lines.push(m[i]); lines.push(m.map((row) => row[i])); }
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && line[i] === line[i - 1]) run++;
      else { if (run >= 5) p += run - 2; run = 1; }
    }
    const s = line.map((d) => (d ? "1" : "0")).join("");
    for (const pattern of ["10111010000", "00001011101"]) for (let at = s.indexOf(pattern); at >= 0; at = s.indexOf(pattern, at + 1)) p += 40;
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (m[y][x]) darkCount++;
    if (x < size - 1 && y < size - 1 && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3;
  }
  p += Math.floor(Math.abs((darkCount * 20) / (size * size) - 10)) * 10;
  return p;
}

const NS = "http://www.w3.org/2000/svg";
const QUIET = 4; // light squares around the code, as the standard asks

class MeadowQr extends Widget {
  static takes = { text: "text", label: "text" };
  /** The squares as drawn, for a check to read back. */
  code = null;
  render() {
    const code = this.text ? encode(this.text) : null;
    this.code = code;
    this.toggleAttribute("too-long", Boolean(this.text) && !code);
    if (!code) return this.replaceChildren();
    const whole = code.size + QUIET * 2;
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${whole} ${whole}`);
    svg.setAttribute("shape-rendering", "crispEdges");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", this.label || "A code to scan with a phone's camera");
    const back = document.createElementNS(NS, "rect");
    back.setAttribute("width", String(whole)); back.setAttribute("height", String(whole)); back.setAttribute("class", "light");
    let d = "";
    for (let y = 0; y < code.size; y++) for (let x = 0; x < code.size; x++) {
      if (!code.rows[y][x]) continue;
      let run = 1;
      while (x + run < code.size && code.rows[y][x + run]) run++;
      d += `M${x + QUIET} ${y + QUIET}h${run}v1h-${run}z`;
      x += run - 1;
    }
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", d); path.setAttribute("class", "dark");
    svg.append(back, path);
    this.replaceChildren(svg);
  }
}
MeadowQr.define("meadow-qr");
