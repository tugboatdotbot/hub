// Every check there is: the brain's checks (tests/*.test.ts, with node --test) and every screen check
// (tests/*.e2e.mjs, and the checks an applet or a template keeps in its own folder:
// src/extensions/applets/<id>/*.e2e.mjs or *.test.ts, src/extensions/templates/<id>/...), four at a time. One line per file, a total, and a non-zero exit if anything failed.
// Run it at a join and before each push; while building, run your own check file.
//
//   node tests/all.mjs                    everything
//   node tests/all.mjs --only phone       only the files whose name contains "phone" (--only can repeat)
//   node tests/all.mjs --jobs 2           at most two files at the same time (default 4)
//
// Two settings from the surroundings, both used by GitHub's run (.github/workflows/checks.yml):
//   MEADOW_NO_PAINTING=1     this machine has no graphics chip: the check that draws the real painting says SKIP
//   MEADOW_CHECK_LOGS=<dir>  everything each failed file printed is saved there, as <file>.log

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..");
const argv = process.argv.slice(2);
const only = argv.flatMap((a, i) => (a === "--only" && argv[i + 1] ? [argv[i + 1]] : []));
const jobs = Math.max(1, Number(argv[argv.indexOf("--jobs") + 1]) || 4);
const LIMIT_MS = 15 * 60_000; // a file still running after this is stopped and counted as failed
const LOGS = process.env.MEADOW_CHECK_LOGS ? resolve(process.env.MEADOW_CHECK_LOGS) : "";

const isCheck = (f) => f.endsWith(".test.ts") || f.endsWith(".e2e.mjs");
// A check in an applet's or a template's folder is named by its folder: "meals/check.e2e.mjs" (--only meals finds
// it), "packing/check.e2e.mjs" for the applet template.
const PATHS = new Map();
for (const kind of ["applets", "templates"]) {
  const dir = join(REPO, "src", "extensions", kind);
  if (!existsSync(dir)) continue;
  for (const d of readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const f of readdirSync(join(dir, d.name)).filter(isCheck)) PATHS.set(`${d.name}/${f}`, join(dir, d.name, f));
  }
}
const pathOf = (file) => PATHS.get(file) ?? join(HERE, file);
const files = [...readdirSync(HERE).filter(isCheck), ...PATHS.keys()]
  .filter((f) => !only.length || only.some((o) => f.includes(o)))
  .sort((a, b) => Number(b.endsWith(".test.ts")) - Number(a.endsWith(".test.ts")) || a.localeCompare(b)); // brain checks first
if (!files.length) {
  console.log(only.length ? `No check file matches ${only.join(", ")}.` : "No check files found.");
  process.exit(1);
}

/** Run one check file and work out its counts from what it printed. */
function run(file) {
  const brain = file.endsWith(".test.ts");
  const args = brain ? ["--test", "--test-reporter=tap", pathOf(file)] : [pathOf(file)];
  const t0 = Date.now();
  return new Promise((done) => {
    const p = spawn(process.execPath, args, { cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { out += d; });
    const timer = setTimeout(() => { out += `\n(stopped: still running after ${LIMIT_MS / 60_000} minutes)`; p.kill(); }, LIMIT_MS);
    p.on("close", (code) => {
      clearTimeout(timer);
      let passed = 0, total = 0;
      if (brain) {
        passed = Number(/^# pass (\d+)/m.exec(out)?.[1] ?? 0);
        total = passed + Number(/^# fail (\d+)/m.exec(out)?.[1] ?? 0) + Number(/^# cancelled (\d+)/m.exec(out)?.[1] ?? 0);
      } else {
        const m = [...out.matchAll(/^(\d+) of (\d+) [\w ]*passed/gm)].pop();
        if (m) { passed = Number(m[1]); total = Number(m[2]); }
      }
      // A check that can't run on this machine prints one SKIPPED line with the reason, and nothing else.
      const skipped = code === 0 && total === 0 ? /^SKIPPED  (.+)$/m.exec(out)?.[1] ?? "" : "";
      const ok = Boolean(skipped) || (code === 0 && total > 0 && passed === total);
      done({ file, ok, skipped, passed, total, seconds: (Date.now() - t0) / 1000, out, code });
    });
  });
}

const t0 = Date.now();
const results = [];
// The 3,000-event calendar benchmark measures elapsed time. Don't run it
// alongside browser launches or other test processes on a shared CI runner.
async function batch(queue) {
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const r = await run(f);
      results.push(r);
      if (r.skipped) { console.log(`SKIP  ${r.file.padEnd(24)} ${r.skipped}`); continue; }
      console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.file.padEnd(24)} ${`${r.passed} of ${r.total}`.padStart(9)}  (${r.seconds.toFixed(1)} s)`);
      if (!r.ok) {
        if (LOGS) { mkdirSync(LOGS, { recursive: true }); writeFileSync(join(LOGS, `${r.file.replace(/[\\/]/g, "-")}.log`), r.out); }
        // What went wrong: the FAIL lines (screen checks) or "not ok" lines (brain checks), else the end of the output.
        const lines = r.out.split(/\r?\n/);
        const bad = lines.filter((l) => /^FAIL  |^not ok |^\s+not ok /.test(l));
        for (const l of (bad.length ? bad : lines.filter(Boolean).slice(-25)).slice(0, 25)) console.log(`        ${l}`);
        const where = /^Pictures and results of this run: (.+)$/m.exec(r.out)?.[1];
        if (where) console.log(`        pictures: ${where}`);
        if (!bad.length && r.code !== 0) console.log(`        (exit ${r.code})`);
      }
    }
  }));
}
await batch(files.filter((f) => f === "calendar.test.ts"));
// Measure the live painting without another browser sharing its GPU.
await batch(files.filter((f) => f !== "calendar.test.ts" && f !== "wall.e2e.mjs"));
await batch(files.filter((f) => f === "wall.e2e.mjs"));

const failed = results.filter((r) => !r.ok);
const skipped = results.filter((r) => r.skipped);
const ran = results.length - skipped.length;
const left = skipped.length ? ` ${skipped.length} skipped, not checked here: ${skipped.map((r) => r.file).join(", ")}.` : "";
const passed = results.reduce((a, r) => a + r.passed, 0), total = results.reduce((a, r) => a + r.total, 0);
const seconds = ((Date.now() - t0) / 1000).toFixed(1);
console.log(failed.length
  ? `\n${failed.length} of ${ran} files failed (${failed.map((r) => r.file).join(", ")}). ${passed} of ${total} checks passed, in ${seconds} s.${left}`
  : `\nAll ${ran} file${ran === 1 ? "" : "s"} passed: ${passed} of ${total} checks, in ${seconds} s.${left}`);
process.exit(failed.length ? 1 : 0);
