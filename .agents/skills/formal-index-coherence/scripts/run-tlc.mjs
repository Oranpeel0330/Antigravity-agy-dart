#!/usr/bin/env node
// Runs TLC on spec/IndexCoherence.tla from a scratch copy, so TLC's state
// directories never land in the repo.
//
//   node run-tlc.mjs                 check the design: IndexCoherence.cfg, then IndexCoherenceDeep.cfg
//   node run-tlc.mjs --break <Guard> check one broken variant (that guard set to FALSE) and print its trace
//   node run-tlc.mjs --mutants       check every broken variant; each must violate its property
//
// The TLC jar comes from --jar <path> or the TLA2TOOLS_JAR environment variable.
// Exit codes: 0 expected outcome, 1 unexpected outcome, 2 could not run.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SPEC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "spec");

// Guard -> the property its removal must violate.
const GUARDS = {
  StatSweep: "NoStaleReadAfterBarrier",
  SyncInvalidate: "NoStaleReadAfterBarrier",
  GenGuard: "NoStaleReadAfterBarrier",
  OverflowRebuild: "OverflowForcesRebuild",
  CheckDataVersion: "CrossProcessDataVersionCoherence",
  DvBeforeContent: "CrossProcessDataVersionCoherence",
  OwnWriteInvalidate: "CrossProcessDataVersionCoherence"
};

function die(message) {
  console.log(`run-tlc could not run: ${message}`);
  process.exit(2);
}

const argv = process.argv.slice(2);
let jar = process.env.TLA2TOOLS_JAR || "";
let mode = "clean";
let guard = "";
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--jar") jar = argv[++i] || "";
  else if (argv[i] === "--mutants") mode = "mutants";
  else if (argv[i] === "--break") {
    mode = "break";
    guard = argv[++i] || "";
  } else die(`unknown argument: ${argv[i]}`);
}
if (!jar) die("give the TLC jar with --jar <path to tla2tools.jar> or TLA2TOOLS_JAR");
if (!fs.existsSync(jar)) die(`TLC jar not found: ${jar}`);
if (mode === "break" && !GUARDS[guard]) die(`--break takes one of: ${Object.keys(GUARDS).join(", ")}`);

const work = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-tlc-"));
for (const name of fs.readdirSync(SPEC_DIR)) fs.copyFileSync(path.join(SPEC_DIR, name), path.join(work, name));

function tlc(cfgName, workers) {
  const res = spawnSync(
    "java",
    ["-XX:+UseParallelGC", "-cp", path.resolve(jar), "tlc2.TLC", "-workers", workers, "-metadir", path.join(work, `states-${cfgName}`), "-config", cfgName, "IndexCoherence.tla"],
    { cwd: work, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 }
  );
  if (res.error) die(`java did not start (${res.error.message}); TLC needs Java 11 or newer on PATH`);
  const out = `${res.stdout || ""}${res.stderr || ""}`;
  const violated = /Error: Invariant (\w+) is violated/.exec(out);
  return {
    out,
    passed: /Model checking completed\. No error has been found\./.test(out),
    violated: violated ? violated[1] : null,
    states: /(\d+) states generated, (\d+) distinct states found/.exec(out)
  };
}

function brokenCfg(name) {
  const cfg = fs.readFileSync(path.join(work, "IndexCoherence.cfg"), "utf8");
  const pattern = new RegExp(`^(\\s*${name}\\s*=\\s*)TRUE\\s*$`, "m");
  if (!pattern.test(cfg)) die(`IndexCoherence.cfg has no line "${name} = TRUE"`);
  const file = `Broken-${name}.cfg`;
  fs.writeFileSync(path.join(work, file), cfg.replace(pattern, "$1FALSE"));
  return file;
}

let code = 0;
if (mode === "clean") {
  for (const cfgName of ["IndexCoherence.cfg", "IndexCoherenceDeep.cfg"]) {
    console.log(`=== ${cfgName}`);
    const res = tlc(cfgName, "auto");
    console.log(res.out.trimEnd());
    if (!res.passed) code = 1;
  }
  console.log(code === 0 ? "\nPASS: TLC found no violation in either configuration" : "\nFAIL: read the trace above");
} else if (mode === "break") {
  console.log(`=== broken variant: ${guard} = FALSE (must violate ${GUARDS[guard]})`);
  const res = tlc(brokenCfg(guard), "1");
  console.log(res.out.trimEnd());
  if (res.violated !== GUARDS[guard]) code = 1;
  console.log(code === 0 ? `\nCAUGHT: ${res.violated} is violated, as it must be` : `\nNOT CAUGHT: expected ${GUARDS[guard]} to be violated`);
} else {
  for (const [name, property] of Object.entries(GUARDS)) {
    const res = tlc(brokenCfg(name), "1");
    const ok = res.violated === property;
    if (!ok) code = 1;
    console.log(`${ok ? "CAUGHT    " : "NOT CAUGHT"}  ${name} = FALSE  ->  ${res.violated ? `${res.violated} violated` : "no violation"} (expected ${property})`);
  }
  console.log(code === 0 ? "\nPASS: every broken variant violates the property that guards it" : "\nFAIL: a broken variant slipped through; the spec no longer tests that guard");
}
fs.rmSync(work, { recursive: true, force: true });
process.exit(code);
