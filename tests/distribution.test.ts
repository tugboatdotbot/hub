import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packTrial } from "../tools/pack-trial.mjs";

const repo = join(import.meta.dirname, "..");
const read = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
const credits = read(repo, "NOTICE.md");

test("every tracked preview image has attribution and an explicit scope", () => {
  const images = execFileSync("git", ["ls-files", "-z", "--", "assets/previews"], { cwd: repo, encoding: "utf8" })
    .split("\0").filter(Boolean).sort();
  const recorded = [...credits.matchAll(/^- `(assets\/previews\/[^`]+)`$/gm)].map(m => m[1]).sort();
  assert(images.length > 0);
  assert.deepEqual(recorded, images);
  assert(credits.includes("https://creativecommons.org/licenses/by/4.0/"));
  assert.match(read(repo, "LICENSE"), /Apache License\s+Version 2\.0/);
  assert.equal(read(repo, "platforms/android/Apache-2.0.txt").trim().replaceAll("\r\n", "\n"),
    read(repo, "LICENSE").trim().replaceAll("\r\n", "\n"));
});

test("the local packages carry the project, artwork, font and dependency notices", t => {
  const root = mkdtempSync(join(tmpdir(), "hub-notices-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, options] of Object.entries({ wall: {}, home: { catalog: true }, tablet: { standalone: true } })) {
    const dest = join(root, name);
    packTrial(dest, options);
    const files = readdirSync(dest, { recursive: true, encoding: "utf8" }).map(s => s.replaceAll("\\", "/"));
    const required = ["LICENSE", "NOTICE.md", "src/core/vendor/ical.js.LICENSE",
      "src/core/vendor/chrono-en.LICENSE", "src/core/vendor/discovery.LICENSE",
      "src/core/vendor/tugboat-shared/whisper-model-LICENSE.txt",
      "src/core/vendor/tugboat-shared/whisper.cpp-LICENSE.txt"];
    for (const font of files.filter(f => /\.(?:ttf|woff2)$/.test(f))) {
      const file = font.split("/").pop()!;
      const family = file.startsWith("selawk") ? "SELAWIK" : file.startsWith("gelasio") ? "GELASIO"
        : file.replace(/-\d+-latin(?:-ext)?\.woff2$/, "");
      required.push("src/shell/fonts/" + family + "-OFL.txt");
    }
    for (const file of new Set(required)) {
      assert(read(repo, file).trim().length > 0, file);
      assert.equal(read(dest, file), read(repo, file), name + " must retain " + file);
    }
    assert.deepEqual(files.filter(f => f.endsWith(".md")).sort(), ["CHANGELOG.md", "NOTICE.md"]);
    assert.doesNotMatch(read(dest, "Read me.txt"), /private testing only/i);
  }
});
