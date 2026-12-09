#!/usr/bin/env node
// Differential coherence check for fast/mcp-server.mjs.
//
// Drives runBatchSearch, runReadSlices and runApplyEdits through a random
// sequence of creates, in-place edits (growing and same-length), deletes and
// apply_edits calls, and after every single step compares what the server
// returns with a fresh scan of the files on disk. No waiting between a write
// and the next query: a cached or indexed answer has to be right at once.
//
// Usage:
//   node check-coherence.mjs [--seed N] [--steps N] [--rg-every N]
//                            [--server <mcp-server.mjs>] [--stealth] [--keep]
//
// The built-in Node scanner and runReadSlices are compared on every step.
// The default scanner (ripgrep when installed) costs one process per query,
// so it is compared on every --rg-every'th step (default 5; 1 = every step).
//
// Exit codes: 0 every comparison matched, 1 a stale or wrong answer was
// found, 2 the check itself could not run (setup, truncated output).

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SERVER = path.resolve(HERE, "..", "..", "..", "..", "fast", "mcp-server.mjs");

const PATH_POOL = ["a.txt", "b.js", "src/c.txt", "src/d.js", "src/deep/e.txt", "src/deep/f.md", "lib/g.txt", "lib/h.js"];
// Equal-length tokens: swapping one for another keeps the file size.
const TOKENS = ["zqalpha", "zqbravo", "zqcobra", "zqdelta", "zqecho1", "zqfoxtr"];
const MAX_LINES_PER_FILE = 5;
const QUERIES = [
  ...TOKENS.map((pattern) => ({ type: "text", pattern })),
  { type: "regex", pattern: "zq(alpha|delta)" },
  { type: "glob", pattern: "**/*.txt" },
  { type: "glob", pattern: "**/*.js" }
];

class CheckerError extends Error {}
class Mismatch extends Error {}

function parseArgs(argv) {
  const args = { seed: null, steps: 60, rgEvery: 5, server: DEFAULT_SERVER, stealth: false, keep: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--seed") args.seed = Number(argv[++i]);
    else if (a === "--steps") args.steps = Number(argv[++i]);
    else if (a === "--rg-every") args.rgEvery = Number(argv[++i]);
    else if (a === "--server") args.server = path.resolve(argv[++i]);
    else if (a === "--stealth") args.stealth = true;
    else if (a === "--keep") args.keep = true;
    else throw new CheckerError(`unknown argument: ${a}`);
  }
  if (args.seed === null) args.seed = (Date.now() ^ (process.pid << 8)) >>> 0;
  if (![args.seed, args.steps, args.rgEvery].every(Number.isInteger) || args.steps < 1 || args.rgEvery < 1) {
    throw new CheckerError("--seed, --steps and --rg-every take integers");
  }
  return args;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- ground truth

function scanDisk(ws) {
  const files = new Map();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".git") continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.isFile()) {
        const rel = path.relative(ws, abs).split(path.sep).join("/");
        files.set(rel, fs.readFileSync(abs, "utf8").replace(/\r\n/g, "\n").split("\n"));
      }
    }
  };
  walk(ws);
  return files;
}

function expectedSearch(files, query) {
  const out = new Set();
  if (query.type === "glob") {
    const ext = query.pattern.slice(query.pattern.lastIndexOf("."));
    for (const rel of files.keys()) if (rel.endsWith(ext)) out.add(rel);
    return out;
  }
  const test =
    query.type === "regex"
      ? (line) => new RegExp(query.pattern).test(line)
      : (line) => line.includes(query.pattern);
  for (const [rel, lines] of files) {
    lines.forEach((line, i) => {
      if (test(line)) out.add(`${rel}:${i + 1}:${line}`);
    });
  }
  return out;
}

// ------------------------------------------------------------- output parsing

function assertNotTruncated(text, what) {
  if (/truncat|omitted|\[\.\.\.|…/i.test(text)) {
    throw new CheckerError(`${what} output was shortened by the byte budget; the comparison would be unsound:\n${text}`);
  }
}

function parseSearch(text) {
  assertNotTruncated(text, "batch_search");
  const sections = text.split(/\n\n(?=## Query \d+ )/);
  if (sections.length !== QUERIES.length) {
    throw new CheckerError(`expected ${QUERIES.length} query sections, got ${sections.length}:\n${text}`);
  }
  return sections.map((section, idx) => {
    const lines = section.split("\n");
    const header = /^## Query (\d+) \[(\w+)\] /.exec(lines[0]);
    if (!header || Number(header[1]) !== idx + 1 || header[2] !== QUERIES[idx].type) {
      throw new CheckerError(`unexpected section header: ${lines[0]}`);
    }
    const out = new Set();
    let current = null;
    for (const line of lines.slice(1)) {
      if (line === "(no matches)" || line === "(no files matched)" || line === "") continue;
      const hit = /^ {2}(\d+): (.*)$/.exec(line);
      if (QUERIES[idx].type === "glob") out.add(line);
      else if (hit) {
        if (current === null) throw new CheckerError(`match line before any file line: ${line}`);
        out.add(`${current}:${hit[1]}:${hit[2]}`);
      } else current = line;
    }
    return out;
  });
}

function parseSlices(text, wanted) {
  assertNotTruncated(text, "read_slices");
  const sections = text.split(/\n\n(?=## Slice: )/);
  if (sections.length !== wanted.length) {
    throw new CheckerError(`expected ${wanted.length} slice sections, got ${sections.length}:\n${text}`);
  }
  const out = new Map();
  sections.forEach((section, idx) => {
    const lines = section.split("\n");
    const rel = wanted[idx];
    if (!lines[0].startsWith(`## Slice: ${rel}`)) throw new CheckerError(`unexpected slice header: ${lines[0]}`);
    if (lines[1]?.startsWith("ERROR:")) {
      out.set(rel, null);
      return;
    }
    const body = [];
    for (const line of lines.slice(2)) {
      const hit = /^(\d+): ?(.*)$/.exec(line);
      if (!hit || Number(hit[1]) !== body.length + 1) throw new CheckerError(`unexpected slice line: ${line}`);
      body.push(hit[2]);
    }
    out.set(rel, body);
  });
  return out;
}

function diffSets(expected, actual) {
  const missing = [...expected].filter((x) => !actual.has(x)).sort();
  const extra = [...actual].filter((x) => !expected.has(x)).sort();
  return missing.length || extra.length ? { missing, extra } : null;
}

// ------------------------------------------------------------------ one run

async function runWorkspace(server, root, { label, useGit, seed, steps, rgEvery, stealth, serverArg }) {
  const ws = path.join(root, label);
  fs.mkdirSync(ws, { recursive: true });
  if (useGit) {
    try {
      execFileSync("git", ["init", "-q"], { cwd: ws, stdio: "pipe", windowsHide: true });
    } catch (err) {
      throw new CheckerError(`git init failed (is git on PATH?): ${err.message}`);
    }
  }
  const rand = mulberry32(seed);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  let rowId = 0;
  const newLine = () => `row${++rowId} ${pick(TOKENS)} ${pick(TOKENS)}`;
  const counts = { steps: 0, comparisons: 0, ops: {} };
  const history = [];

  const existing = () => PATH_POOL.filter((rel) => fs.existsSync(path.join(ws, rel)));
  const readLines = (rel) => fs.readFileSync(path.join(ws, rel), "utf8").split("\n");
  const swapToken = (line) => {
    const hit = /zq\w{5}/.exec(line);
    if (!hit) return null;
    const next = pick(TOKENS.filter((t) => t !== hit[0]));
    return line.slice(0, hit.index) + next + line.slice(hit.index + hit[0].length);
  };
  const tokenLineIndexes = (lines) => lines.map((l, i) => (/zq\w{5}/.test(l) ? i : -1)).filter((i) => i >= 0);
  const applyEdits = async (edits) => {
    const res = await server.runApplyEdits({ cwd: ws, edits });
    if (res.isError) throw new CheckerError(`runApplyEdits refused a valid edit: ${res.text}`);
  };

  const ops = {
    create() {
      const free = PATH_POOL.filter((rel) => !fs.existsSync(path.join(ws, rel)));
      if (free.length === 0) return null;
      const rel = pick(free);
      fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
      fs.writeFileSync(path.join(ws, rel), `${newLine()}\n${newLine()}\n`);
      return `create ${rel} (direct write)`;
    },
    append() {
      const have = existing().filter((rel) => readLines(rel).length <= MAX_LINES_PER_FILE);
      if (have.length === 0) return null;
      const rel = pick(have);
      fs.appendFileSync(path.join(ws, rel), `${newLine()}\n`);
      return `append a line to ${rel} (direct write)`;
    },
    sameLength() {
      const have = existing().filter((rel) => tokenLineIndexes(readLines(rel)).length > 0);
      if (have.length === 0) return null;
      const rel = pick(have);
      const abs = path.join(ws, rel);
      const before = fs.statSync(abs);
      const lines = readLines(rel);
      const i = pick(tokenLineIndexes(lines));
      lines[i] = swapToken(lines[i]);
      fs.writeFileSync(abs, lines.join("\n"));
      if (fs.statSync(abs).size !== before.size) throw new CheckerError("same-length edit changed the size");
      if (stealth) fs.utimesSync(abs, before.atime, before.mtime);
      return `same-length edit of ${rel} line ${i + 1} (direct write${stealth ? ", mtime restored" : ""})`;
    },
    remove() {
      const have = existing();
      if (have.length <= 1) return null;
      const rel = pick(have);
      fs.rmSync(path.join(ws, rel));
      return `delete ${rel}`;
    },
    async applyHunk() {
      const have = existing().filter((rel) => tokenLineIndexes(readLines(rel)).length > 0);
      if (have.length === 0) return null;
      const rel = pick(have);
      const lines = readLines(rel);
      const i = pick(tokenLineIndexes(lines));
      const sameLength = rand() < 0.6;
      const replacement = sameLength ? swapToken(lines[i]) : newLine();
      await applyEdits([{ path: rel, hunks: [{ target: lines[i], replacement }] }]);
      return `runApplyEdits hunk on ${rel} line ${i + 1} (${sameLength ? "same length" : "new line text"})`;
    },
    async applyCreate() {
      const rel = pick(PATH_POOL);
      await applyEdits([{ path: rel, create: `${newLine()}\n${newLine()}\n`, overwrite: true }]);
      return `runApplyEdits create/overwrite ${rel}`;
    }
  };
  const opNames = ["create", "create", "append", "sameLength", "sameLength", "remove", "applyHunk", "applyHunk", "applyCreate"];

  const fail = (what, detail) => {
    const tail = history.slice(-6).map((h) => `    ${h}`).join("\n");
    throw new Mismatch(
      `STALE OR WRONG ANSWER in workspace "${label}" (seed ${seed})\n` +
        `  ${what}\n${detail}\n  last steps:\n${tail}\n` +
        `  reproduce: node ${path.relative(process.cwd(), fileURLToPath(import.meta.url))} --seed ${seed} --steps ${steps} --rg-every ${rgEvery}${stealth ? " --stealth" : ""}` +
        (serverArg ? ` --server ${serverArg}` : "")
    );
  };

  const compareAll = async (stepLabel, withDefaultScanner) => {
    const truth = scanDisk(ws);
    for (const forceNodeFallback of withDefaultScanner ? [false, true] : [true]) {
      const mode = forceNodeFallback ? "node scanner" : "default scanner";
      const res = await server.runBatchSearch({ cwd: ws, queries: QUERIES }, { forceNodeFallback });
      if (res.isError) throw new CheckerError(`runBatchSearch failed: ${res.text}`);
      const got = parseSearch(res.text);
      QUERIES.forEach((query, idx) => {
        const diff = diffSets(expectedSearch(truth, query), got[idx]);
        counts.comparisons++;
        if (diff) {
          fail(
            `${stepLabel}: runBatchSearch [${query.type}] ${query.pattern} (${mode}) differs from the files on disk`,
            `  on disk but not returned: ${JSON.stringify(diff.missing)}\n  returned but not on disk: ${JSON.stringify(diff.extra)}`
          );
        }
      });
    }
    const res = await server.runReadSlices({
      cwd: ws,
      slices: PATH_POOL.map((rel) => ({ path: rel, ranges: [[1, 50]] }))
    });
    if (res.isError) throw new CheckerError(`runReadSlices failed: ${res.text}`);
    const got = parseSlices(res.text, PATH_POOL);
    for (const rel of PATH_POOL) {
      const want = truth.get(rel) ?? null;
      counts.comparisons++;
      if (JSON.stringify(want) !== JSON.stringify(got.get(rel))) {
        fail(
          `${stepLabel}: runReadSlices ${rel} differs from the file on disk`,
          `  on disk:  ${JSON.stringify(want)}\n  returned: ${JSON.stringify(got.get(rel))}`
        );
      }
    }
  };

  ops.create();
  ops.create();
  await compareAll("initial state", true);
  for (let step = 1; step <= steps; step++) {
    let done = null;
    let name = null;
    while (done === null) {
      name = pick(opNames);
      done = await ops[name]();
    }
    counts.ops[name] = (counts.ops[name] || 0) + 1;
    counts.steps++;
    history.push(`step ${step}: ${done}`);
    await compareAll(`after step ${step} (${done})`, step % rgEvery === 0 || step === steps);
  }
  return counts;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(args.server)) throw new CheckerError(`server module not found: ${args.server}`);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-coherence-"));
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  // runApplyEdits keeps lock files under os.homedir()/.agy-dart; point every
  // per-user location at the sandbox before the server module loads.
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.AGY_DART_CONFIG_PATH = path.join(root, "settings.json");
  process.env.AGY_DART_DB_PATH = path.join(root, "state.db");
  fs.writeFileSync(process.env.AGY_DART_CONFIG_PATH, "{}");
  if (path.resolve(os.homedir()) !== path.resolve(home)) {
    throw new CheckerError("could not redirect os.homedir() into the sandbox; refusing to run");
  }
  const server = await import(pathToFileURL(args.server).href);
  for (const fn of ["runBatchSearch", "runReadSlices", "runApplyEdits"]) {
    if (typeof server[fn] !== "function") throw new CheckerError(`${args.server} does not export ${fn}`);
  }
  console.log(`check-coherence: server ${args.server}`);
  console.log(`check-coherence: seed ${args.seed}, ${args.steps} steps per workspace, default scanner every ${args.rgEvery} step(s)${args.stealth ? ", --stealth" : ""}`);
  let code = 0;
  try {
    // A .git directory makes the ripgrep path skip the search cache, so the
    // same sequence also runs in a plain directory where that cache is live.
    for (const [label, useGit] of [["git-workspace", true], ["plain-workspace", false]]) {
      const serverArg = args.server === DEFAULT_SERVER ? "" : args.server;
      const counts = await runWorkspace(server, root, { label, useGit, ...args, serverArg });
      const opsText = Object.entries(counts.ops).sort().map(([k, v]) => `${k}=${v}`).join(" ");
      console.log(`  ${label}: ${counts.steps} steps, ${counts.comparisons} comparisons, 0 mismatches (${opsText})`);
    }
    console.log("PASS: every runBatchSearch and runReadSlices answer matched a fresh scan of the disk");
  } catch (err) {
    if (!(err instanceof Mismatch)) throw err;
    console.log(err.message);
    console.log("FAIL");
    code = 1;
  } finally {
    if (args.keep) console.log(`sandbox kept at ${root}`);
    else {
      try {
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
      } catch {
        // Open SQLite lock files can outlive this point on Windows; the OS temp dir is cleaned later.
      }
    }
  }
  process.exit(code);
}

main().catch((err) => {
  console.log(`check-coherence could not run: ${err instanceof CheckerError ? err.message : err?.stack || err}`);
  process.exit(2);
});
