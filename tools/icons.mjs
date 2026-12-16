// Makes the home-screen icons from one drawing, src/shell/icons/meadow.svg, with the browser the checks already use.
// Run it after changing the drawing:
//
//   node tools/icons.mjs            the PNGs beside the drawing
//   node tools/icons.mjs --preview  also a sheet of them, as phones cut them, in previews/v0.1/phone/
//
// icon-192.png and icon-512.png: Android's icon. icon-maskable-512.png: the same with the sun and grass drawn a
// little smaller, for phones that cut the icon into a circle or a rounded square. apple-touch-icon.png: the iPhone's
// (180 x 180; iOS rounds the corners itself).

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OS, REPO, browserAuthArgs, playwright } from "../tests/harness.mjs";

const DIR = join(OS, "shell", "icons");
const svg = readFileSync(join(DIR, "meadow.svg"), "utf8");
// The maskable icon: the mark shrunk toward the middle, so a circle cut leaves room around it.
const maskable = svg.replace('<g id="mark">', '<g id="mark" transform="translate(256 256) scale(.84) translate(-256 -256)">');
const OUT = [
  ["icon-192.png", svg, 192],
  ["icon-512.png", svg, 512],
  ["icon-maskable-512.png", maskable, 512],
  ["apple-touch-icon.png", svg, 180],
];

const { chromium } = playwright();
const browser = await chromium.launch({ headless: true, channel: "msedge", args: browserAuthArgs });
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const draw = async (art, size) => {
    await page.setViewportSize({ width: size, height: size });
    const sized = art.replace(/width="512" height="512"/, `width="${size}" height="${size}"`);
    await page.setContent(`<!doctype html><style>html,body{margin:0}svg{display:block}</style>${sized}`);
    return page.screenshot({ type: "png", clip: { x: 0, y: 0, width: size, height: size } });
  };
  for (const [name, art, size] of OUT) {
    writeFileSync(join(DIR, name), await draw(art, size));
    console.log(`wrote src/shell/icons/${name} (${size} x ${size})`);
  }

  if (process.argv.includes("--preview")) {
    const src = (name) => `data:image/png;base64,${readFileSync(join(DIR, name)).toString("base64")}`;
    const tile = (name, size, shape, label) => `<figure><img src="${src(name)}" width="${size}" height="${size}" style="border-radius:${shape}"><figcaption>${label}</figcaption></figure>`;
    const html = `<!doctype html><meta charset="utf-8"><style>
      body{margin:0;padding:40px;background:#e8eadd;font:16px/1.4 "Segoe UI",system-ui,sans-serif;color:#263b30;width:1040px}
      h1{font:400 34px Georgia,serif;margin:0 0 6px} p{margin:0 0 24px;color:#56665b}
      .row{display:flex;gap:36px;align-items:flex-end;margin-bottom:36px} figure{margin:0;text-align:center}
      figcaption{margin-top:8px;font-size:14px;color:#56665b}
      .home{background:linear-gradient(#36515f,#7c8f7a);padding:36px;border-radius:28px;display:flex;gap:40px}
      .home figcaption{color:#fff}
    </style>
    <h1>Meadow's home-screen icon</h1><p>One drawing, src/shell/icons/meadow.svg. Replace that file and run node tools/icons.mjs.</p>
    <div class="row">${tile("icon-512.png", 256, "0", "512, as drawn")}${tile("icon-maskable-512.png", 256, "0", "maskable 512, as drawn")}${tile("icon-192.png", 192, "0", "192")}${tile("apple-touch-icon.png", 180, "0", "180, iPhone")}</div>
    <div class="row">${tile("icon-maskable-512.png", 160, "50%", "Android, circle")}${tile("icon-maskable-512.png", 160, "30%", "Android, squircle")}${tile("apple-touch-icon.png", 160, "22.5%", "iPhone")}${tile("icon-192.png", 96, "22.5%", "small")}</div>
    <div class="home">${tile("apple-touch-icon.png", 120, "22.5%", "Meadow")}${tile("icon-maskable-512.png", 120, "50%", "Meadow")}</div>`;
    await page.setViewportSize({ width: 1120, height: 900 });
    await page.setContent(html);
    const out = join(REPO, "previews", "v0.1", "phone");
    mkdirSync(out, { recursive: true });
    await page.screenshot({ path: join(out, "home-screen-icon.png"), fullPage: true });
    console.log("wrote previews/v0.1/phone/home-screen-icon.png");
  }
} finally {
  await browser.close();
}
