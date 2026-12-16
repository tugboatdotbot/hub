// Optional, run on a development PC after prepare.mjs. Keep the regular build,
// original art and prototype intact. Only the output in build/meadow/tablet is served.
import { strict as assert } from "node:assert";
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync, cpSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { browserLaunch, findShared, OS, playwright } from "../tests/harness.mjs";
import { tabletTree } from "./tablet-tree.mjs";

const source = findShared("assets", "source", "polyhaven");
const scene = join(OS, "..", "build", "meadow");
const modules = findShared("graphics", "node_modules", "three");
if (!modules || !source) throw Error("Run node tools/prepare.mjs first.");
const { MeshoptSimplifier } = await import(pathToFileURL(join(modules, "examples/jsm/libs/meshopt_simplifier.module.js")));

// Use the project's own browser for JPEG decoding and high quality downsampling.
// Keep the aspect ratio and all the maps (including normals and roughness).
async function textures(paths, out) {
  const browser = await playwright().chromium.launch(browserLaunch());
  try {
    const page = await browser.newPage();
    let bytes = 0;
    for (const path of paths) {
      assert(/^(jacaranda_tree|leafy_grass)\/textures\/[a-z0-9_]+\.jpg$/.test(path));
      const url = "data:image/jpeg;base64," + readFileSync(join(source, path)).toString("base64");
      const image = await page.evaluate(async url => {
        const img = new Image();
        img.src = url;
        await img.decode();
        const canvas = document.createElement("canvas");
        const ratio = 512 / Math.max(img.width, img.height);
        canvas.width = Math.round(img.width * ratio);
        canvas.height = Math.round(img.height * ratio);
        const ctx = canvas.getContext("2d");
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/jpeg", 0.9).split(",")[1];
      }, url);
      const file = join(out, path), data = Buffer.from(image, "base64");
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, data);
      bytes += data.length;
    }
    return bytes;
  } finally { await browser.close(); }
}

// Build from the same Three.js entry as the wall. The prototype is kept for
// reference. Apply only these settings in memory, checking each source marker
// so a changed prototype cannot silently ship the desktop mesh to a tablet.
async function buildScene(out) {
  const root = join(OS, "../graphics");
  const require = createRequire(join(modules, "package.json"));
  const { build } = await import(pathToFileURL(require.resolve("vite")));
  const settings = new Map([
    ["src/meadow2/main.ts", [
      ['"/jacaranda_tree/', '"./jacaranda_tree/', 1],
      ['"/leafy_grass/', '"./leafy_grass/', 3],
      ["pmrem.fromScene(envScene, 0, 0.001, 100)", "pmrem.fromScene(envScene, 0, 0.001, 100, { size: 64 })", 1],
    ]],
    ["src/meadow2/grass2.ts", [["const SEG = 5;", "const SEG = 2;", 1]]],
    ["src/terrain.ts", [["RINGS = 260, SEGS = 360", "RINGS = 110, SEGS = 150", 1]]],
  ]);
  await build({
    root, base: "./", publicDir: false, configFile: false, logLevel: "error",
    resolve: { alias: { "three/addons": join(modules, "examples/jsm"), three: join(modules, "build/three.module.js") } },
    build: {
      outDir: out, emptyOutDir: false,
      rolldownOptions: { input: join(root, "meadow2.html") },
    },
    plugins: [{
      name: "meadow-tablet", enforce: "pre",
      transform(code, id) {
        for (const [file, edits] of settings) {
          if (!id.replaceAll("\\", "/").endsWith("/" + file)) continue;
          for (const [before, after, n] of edits) {
            assert.equal(code.split(before).length - 1, n, "Check the tablet setting for " + before);
            code = code.replaceAll(before, after);
          }
          settings.delete(file);
          return code;
        }
      },
      buildEnd(error) {
        if (!error) assert.equal(settings.size, 0, "Some tablet settings were not applied");
      },
    }],
  });
}

// Stage outside the served folder. A compiler or browser failure must not leave
// a half-built trial on a working wall. Copy the entry last.
mkdirSync(scene, { recursive: true });
const temp = mkdtempSync(join(OS, "..", "build", "tablet-"));
try {
  const tree = join(temp, "jacaranda_tree");
  mkdirSync(tree);
  const { triangles, bytes, images } = await tabletTree(join(source, "jacaranda_tree"), tree, MeshoptSimplifier);
  const grass = ["diff", "nor_gl", "arm"].map(name => "leafy_grass/textures/leafy_grass_" + name + "_2k.jpg");
  const textureBytes = await textures([...images.map(img => "jacaranda_tree/" + img), ...grass], temp);
  assert(textureBytes < 2_000_000, "Textures exceed the tablet budget");
  await buildScene(temp);
  const dest = join(scene, "tablet");
  for (const dir of ["jacaranda_tree", "leafy_grass", "assets"]) {
    cpSync(join(temp, dir), join(dest, dir), { recursive: true });
  }
  copyFileSync(join(temp, "meadow2.html"), join(dest, "meadow2.html"));
  console.log("[tablet] Ready for ?picture=tablet", { triangles, meshBytes: bytes, textureBytes });
} finally {
  if (dirname(temp) === join(OS, "..", "build")) rmSync(temp, { recursive: true, force: true });
}
