import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { extractSymbolsFromLines } from "../context/lib/code-outline.js";
import { getConfigStatCount, getFastSecurityFlags, withConfigSnapshot } from "../context/lib/config.js";
import { compactFailureWithErrorAnchors, isFailureAnchorLine } from "../context/lib/failure-anchors.js";
import { smartCrushJson } from "../context/lib/json-crusher.js";
import {
  buildRepoHotspots,
  disposeRepoSkeletonWatchers,
  getCachedRepoHotspots
} from "../context/lib/repo-skeleton.js";
import { ContextModeStore } from "../context/lib/store.js";
import { computeUnifiedDiff } from "../context/lib/text-diff.js";
import { applyFilterRule, stripAnsiAndProgress } from "../hooks/filter-rules.mjs";
import { disposePreToolStorePool, evaluatePreToolPayload } from "../hooks/pre-tool-use.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

async function waitForWatchEvent(predicate, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = predicate();
    if (res) return res;
    await new Promise((r) => setTimeout(r, 25));
  }
  return predicate();
}

test("Track D (repo-skeleton): incremental watch updates on edit, add, delete, .antigravityignore, and LRU disposal", async (t) => {
  const createdDirs = [];
  const prevWatchEnv = process.env.AGY_DART_REPO_WATCH;
  process.env.AGY_DART_REPO_WATCH = "1";
  t.after(async () => {
    disposeRepoSkeletonWatchers();
    if (prevWatchEnv === undefined) delete process.env.AGY_DART_REPO_WATCH;
    else process.env.AGY_DART_REPO_WATCH = prevWatchEnv;
    await new Promise((r) => setTimeout(r, 30));
    for (const d of createdDirs) {
      fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "agy-td-hotspots-"));
  createdDirs.push(ws);
  const srcDir = path.join(ws, "src");
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(path.join(srcDir, "core.js"), "export const core = 1;\n", "utf8");
  fs.writeFileSync(path.join(srcDir, "alt.js"), "export const alt = 2;\n", "utf8");
  fs.writeFileSync(path.join(srcDir, "a.js"), 'import { core } from "./core.js";\nexport const a = core;\n', "utf8");
  fs.writeFileSync(path.join(srcDir, "b.js"), 'import { core } from "./core.js";\nexport const b = core;\n', "utf8");

  const r1 = buildRepoHotspots(ws, { maxFiles: 50, maxHubs: 5 });
  assert.equal(r1.fileCount, 4);
  assert.equal(r1.hubs[0]?.path, "src/core.js");
  assert.equal(r1.hubs[0]?.refs, 2);

  // Warm cached call must match identically
  const r1Warm = buildRepoHotspots(ws, { maxFiles: 50, maxHubs: 5 });
  assert.deepEqual(r1Warm, r1);

  // 1. Edit existing file to switch import target -> incremental graph update via fs.watch
  fs.writeFileSync(path.join(srcDir, "a.js"), 'import { alt } from "./alt.js";\nexport const a = alt;\n', "utf8");
  fs.writeFileSync(path.join(srcDir, "b.js"), 'import { alt } from "./alt.js";\nexport const b = alt;\n', "utf8");
  const rEdit = await waitForWatchEvent(() => {
    const res = buildRepoHotspots(ws, { maxFiles: 50, maxHubs: 5 });
    return res.hubs[0]?.path === "src/alt.js" ? res : null;
  });
  assert.ok(rEdit, "Watcher should detect edited imports");
  assert.equal(rEdit.hubs[0]?.path, "src/alt.js");
  assert.equal(rEdit.hubs[0]?.refs, 2);

  // 2. Add new source file -> treeDirty rebuild updates fileCount and refs
  fs.writeFileSync(path.join(srcDir, "c.js"), 'import { alt } from "./alt.js";\nexport const c = alt;\n', "utf8");
  const rAdd = await waitForWatchEvent(() => {
    const res = buildRepoHotspots(ws, { maxFiles: 50, maxHubs: 5 });
    return res.fileCount === 5 && res.hubs[0]?.refs === 3 ? res : null;
  });
  assert.ok(rAdd, "Watcher should detect newly added source file");
  assert.equal(rAdd.fileCount, 5);
  assert.equal(rAdd.hubs[0]?.refs, 3);

  // 3. Delete source file -> treeDirty rebuild shrinks fileCount and refs
  fs.unlinkSync(path.join(srcDir, "c.js"));
  const rDel = await waitForWatchEvent(() => {
    const res = buildRepoHotspots(ws, { maxFiles: 50, maxHubs: 5 });
    return res.fileCount === 4 && res.hubs[0]?.refs === 2 ? res : null;
  });
  assert.ok(rDel, "Watcher should detect deleted source file");
  assert.equal(rDel.fileCount, 4);
  assert.equal(rDel.hubs[0]?.refs, 2);

  // 4. .antigravityignore change invalidates hotspots immediately via getCachedRepoHotspots & watcher
  fs.writeFileSync(path.join(ws, ".antigravityignore"), "src/\n", "utf8");
  const store = new ContextModeStore({ dbPath: path.join(ws, "ctx.db") });
  try {
    const cachedAfterIgnore = getCachedRepoHotspots(ws, store, { maxFiles: 50, maxHubs: 5 });
    assert.equal(cachedAfterIgnore, "");
  } finally {
    store.close();
  }

  // 5. LRU eviction beyond MAX_WATCHED_REPOS (4) stays safe and clean
  for (let i = 0; i < 6; i++) {
    const extra = fs.mkdtempSync(path.join(os.tmpdir(), `agy-td-lru-${i}-`));
    createdDirs.push(extra);
    fs.writeFileSync(path.join(extra, "hub.js"), "export const h = 1;\n", "utf8");
    fs.writeFileSync(path.join(extra, "u1.js"), 'import "./hub.js";\n', "utf8");
    fs.writeFileSync(path.join(extra, "u2.js"), 'import "./hub.js";\n', "utf8");
    const rExtra = buildRepoHotspots(extra);
    assert.equal(rExtra.hubs[0]?.path, "hub.js");
    assert.equal(rExtra.hubs[0]?.refs, 2);
  }
});

test("Track D (text-diff): bit-identical edge cases (CRLF, empty/newline, startLine, contextLines=0, fallback, UTF-8 truncation)", () => {
  // CRLF vs LF equivalence
  const sameCrlf = computeUnifiedDiff("a\r\nb\r\nc\r\n", "a\nb\nc\n");
  assert.equal(sameCrlf.changed, false);
  assert.equal(sameCrlf.diff, "");

  // Mixed CRLF and LF edit
  const crlfEdit = computeUnifiedDiff("h1\r\nh2\r\nold\r\nt1\r\n", "h1\nh2\nnew\nt1\n", { fileLabel: "x.txt" });
  assert.equal(crlfEdit.changed, true);
  assert.equal(crlfEdit.addedLines, 1);
  assert.equal(crlfEdit.removedLines, 1);
  assert.match(crlfEdit.diff, /@@ -1,4 \+1,4 @@/);

  // Empty vs single newline vs pure insertion at start
  const emptyToNl = computeUnifiedDiff("", "\n");
  assert.equal(emptyToNl.changed, true);
  assert.equal(emptyToNl.addedLines, 1);
  assert.equal(emptyToNl.removedLines, 0);
  assert.match(emptyToNl.diff, /@@ -0,0 \+1,1 @@/);

  const prepended = computeUnifiedDiff("a\nb\nc\nd\n", "INSERT\na\nb\nc\nd\n", { contextLines: 1 });
  assert.equal(prepended.changed, true);
  assert.match(prepended.diff, /@@ -1,1 \+1,2 @@\n\+INSERT\n a/);

  // startLine offset + contextLines=0
  const offsetDiff = computeUnifiedDiff("k0\nk1\nk2\nk3\nk4\n", "k0\nk1\nEDIT\nk3\nk4\n", {
    startLine: 100,
    contextLines: 0
  });
  assert.equal(offsetDiff.changed, true);
  assert.match(offsetDiff.diff, /^@@ -102,1 \+102,1 @@\n-k2\n\+EDIT$/);

  // Fallback path when edit distance exceeds maxD
  const bigA = Array.from({ length: 800 }, (_, i) => `a_${i}`).join("\n") + "\n";
  const bigB = Array.from({ length: 800 }, (_, i) => `b_${i}`).join("\n") + "\n";
  const fb = computeUnifiedDiff(bigA, bigB, { maxDiffBytes: 400 });
  assert.equal(fb.changed, true);
  assert.equal(fb.fallback, true);
  assert.equal(fb.truncated, true);
  assert.ok(Buffer.byteLength(fb.diff, "utf8") <= 400);

  // UTF-8 CJK truncation safety
  const cjkA = "前".repeat(10) + "\n";
  const cjkB = "后".repeat(200) + "\n";
  const cjkDiff = computeUnifiedDiff(cjkA, cjkB, { maxDiffBytes: 120 });
  assert.equal(cjkDiff.truncated, true);
  assert.ok(Buffer.byteLength(cjkDiff.diff, "utf8") <= 120);
  assert.equal(cjkDiff.diff.includes("\uFFFD"), false);
});

test("Track D (code-outline): cold extraction parity without input-identity memoization", () => {
  const lines = [
    "export class Widget {",
    "  constructor(name) { this.name = name; }",
    "  async render(opts) {",
    "    return opts;",
    "  }",
    "}",
    "export const handler = async (req, res) => {",
    "  return res;",
    "};",
    "function secretBearing(token = 'sk-testsecretvalue1234567890abcdef') {}"
  ];
  const s1 = extractSymbolsFromLines("widget.ts", lines);
  assert.equal(s1.some((s) => s.kind === "class" && s.name === "Widget"), true);
  assert.equal(s1.some((s) => s.kind === "method" && s.name === "render"), true);
  assert.equal(s1.some((s) => s.kind === "function" && s.name === "handler"), true);
  const secSym = s1.find((s) => s.name === "secretBearing");
  assert.ok(secSym?.signature && !secSym.signature.includes("sk-testsecretvalue"));

  // Mutating the same array reference must reflect new symbols (proves genuinely cold, not memoized)
  lines.push("export function addedLater(x) { return x + 1; }");
  const s2 = extractSymbolsFromLines("widget.ts", lines);
  assert.equal(s2.some((s) => s.kind === "function" && s.name === "addedLater"), true);
});

test("Track D (W5): stripAnsiAndProgress, smartCrushJson, failure-anchors, and applyFilterRule UTF-8 caps", () => {
  const plain = "ok 1 - plain ascii line\nok 2 - done\n";
  assert.equal(stripAnsiAndProgress(plain), plain);
  assert.equal(
    stripAnsiAndProgress("\x1b[32mok\x1b[0m\r\nstep 1\rstep 2\n"),
    "ok\nstep 2\n"
  );

  // Zero-error clause vs true error anchor
  assert.equal(isFailureAnchorLine("0 failed, 12 passed"), false);
  assert.equal(isFailureAnchorLine("AssertionError: expected 1 === 2"), true);

  const bigLog =
    "ok 1 - steady unit assertion passed cleanly without warnings\n".repeat(400) +
    "TypeError: cannot read properties of undefined (reading '中文鍵')\n" +
    "    at runTask (file.js:42:7)\n" +
    "ok 2 - trailing line\n".repeat(50) +
    "1 failed\n";
  const anchored = compactFailureWithErrorAnchors(bigLog, 1200);
  assert.ok(anchored && Buffer.byteLength(anchored, "utf8") <= 1200);
  assert.match(anchored, /TypeError: cannot read properties/);
  assert.equal(anchored.includes("\uFFFD"), false);

  const filtered = applyFilterRule("test-runner", bigLog, "", 1, { maxBytes: 7900 });
  assert.ok(Buffer.byteLength(filtered.filteredText, "utf8") <= 7900);
  assert.match(filtered.filteredText, /TypeError/);

  // smartCrushJson with rare unexpected_null + status >= 400 + UTF-8 cap
  const rows = Array.from({ length: 600 }, (_, i) => ({
    id: i,
    service: "api",
    note: i === 250 ? null : "正常負載資料",
    status: i === 420 ? 503 : 200
  }));
  const crushed = smartCrushJson(JSON.stringify(rows), { maxBytes: 7400 });
  assert.equal(crushed.crushed, true);
  assert.ok(Buffer.byteLength(crushed.text, "utf8") <= 7400);
  const parsed = JSON.parse(crushed.text);
  assert.equal(parsed.totalItems, 600);
  assert.ok(parsed.anomalies.some((a) => a.index === 420));
  assert.ok(parsed.anomalies.some((a) => a.index === 250 && a.reason.includes("unexpected_null(note)")));
});

test("Track D (pre-tool-use PooledStoreLease): preserves 0-SQLite fast path, pools stores, invalidates deleted DB, and exits cleanly", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-td-pool-"));
  const prevEnv = {
    AGY_DART_DB_PATH: process.env.AGY_DART_DB_PATH,
    AGY_DART_CONFIG_PATH: process.env.AGY_DART_CONFIG_PATH,
    AGY_DART_STORE_POOL: process.env.AGY_DART_STORE_POOL,
    AGY_DART_SENSITIVE_FILE_GUARD: process.env.AGY_DART_SENSITIVE_FILE_GUARD
  };
  const origOpen = ContextModeStore.prototype.open;
  t.after(() => {
    ContextModeStore.prototype.open = origOpen;
    disposePreToolStorePool();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const dbPath = path.join(tmpDir, "pool.db");
  const cfgPath = path.join(tmpDir, "cfg.json");
  const srcFile = path.join(tmpDir, "big.js");
  const mdFile = path.join(tmpDir, "AGENTS.md");
  fs.writeFileSync(cfgPath, JSON.stringify({ dbPath, stallWatchdog: false, readGuardMode: "soft" }), "utf8");
  fs.writeFileSync(srcFile, "export const v = 1;\n".repeat(400), "utf8");
  fs.writeFileSync(mdFile, "# Agent rules\n", "utf8");

  process.env.AGY_DART_DB_PATH = dbPath;
  process.env.AGY_DART_CONFIG_PATH = cfgPath;
  process.env.AGY_DART_STORE_POOL = "1";
  process.env.AGY_DART_SENSITIVE_FILE_GUARD = "off";

  // 1. 0-SQLite fast path: unmanaged tool and AGENTS.md never open or create SQLite
  const unmanaged = await evaluatePreToolPayload({
    conversationId: "td-fast-1",
    cwd: tmpDir,
    toolCall: { name: "grep_search", args: { Query: "foo" } }
  });
  assert.equal(unmanaged.verdict.decision, "allow");
  assert.equal(fs.existsSync(dbPath), false);

  const agentsRead = await evaluatePreToolPayload({
    conversationId: "td-fast-2",
    cwd: tmpDir,
    toolCall: { name: "read_file", args: { Path: mdFile } }
  });
  assert.equal(agentsRead.verdict.decision, "allow");
  assert.equal(fs.existsSync(dbPath), false);

  // 2. Pooled reuse across sequential calls (ContextModeStore.open called only once!)
  const seed = new ContextModeStore({ dbPath });
  seed.open();
  seed.close();

  let openCalls = 0;
  ContextModeStore.prototype.open = function (...args) {
    if (!this.isOpen()) openCalls += 1;
    return origOpen.apply(this, args);
  };

  await evaluatePreToolPayload({
    conversationId: "td-pool-a",
    cwd: tmpDir,
    toolCall: { name: "read_file", args: { Path: srcFile, StartLine: 1, EndLine: 120 } }
  });
  await evaluatePreToolPayload({
    conversationId: "td-pool-b",
    cwd: tmpDir,
    toolCall: { name: "read_file", args: { Path: srcFile, StartLine: 1, EndLine: 120 } }
  });
  assert.equal(openCalls, 1, "Sequential calls on the same dbPath should reuse the pooled store");

  // 3. Deleted/recreated DB invalidation: closing/replacing DB forces fresh open instead of stale handle
  disposePreToolStorePool();
  fs.unlinkSync(dbPath);
  const recreated = new ContextModeStore({ dbPath });
  recreated.open();
  recreated.close();

  const opensBeforeRecreated = openCalls;
  await evaluatePreToolPayload({
    conversationId: "td-pool-c",
    cwd: tmpDir,
    toolCall: { name: "read_file", args: { Path: srcFile, StartLine: 1, EndLine: 120 } }
  });
  assert.equal(openCalls, opensBeforeRecreated + 1, "Recreated DB must open a fresh handle rather than reusing stale lease");

  // 4. Single-shot CLI invocation exits instantly with 0B stderr
  disposePreToolStorePool();
  const cliRes = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, "hooks", "pre-tool-use.mjs")],
    {
      cwd: tmpDir,
      input: JSON.stringify({ toolCall: { name: "read_file", args: { Path: mdFile } }, cwd: tmpDir }),
      env: { ...process.env, AGY_DART_DISABLE_COMPILE_CACHE: "1" },
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true
    }
  );
  assert.equal(cliRes.status, 0, cliRes.stderr);
  assert.equal(cliRes.stderr, "");
  assert.equal(JSON.parse(cliRes.stdout.trim()).decision, "allow");
});

test("Track D (W5 flat JSON array scanner): bit-identical parity vs JSON.parse across homogeneous, heterogeneous, rare-null, CJK, and fallback edge cases", () => {
  const compare = (label, raw, opts = { maxBytes: 7400 }) => {
    delete process.env.AGY_DART_DISABLE_FLAT_JSON_SCAN;
    const fast = smartCrushJson(raw, opts);
    process.env.AGY_DART_DISABLE_FLAT_JSON_SCAN = "1";
    let ref;
    try {
      ref = smartCrushJson(raw, opts);
    } finally {
      delete process.env.AGY_DART_DISABLE_FLAT_JSON_SCAN;
    }
    assert.deepStrictEqual(fast, ref, `flat scan mismatch on ${label}`);
  };

  // 1. Homogeneous 500-item payload (>16 KB) with status/level/ok/error-word/rare-null anomalies
  const homo = Array.from({ length: 500 }, (_, i) => ({
    id: i,
    service: i % 2 === 0 ? "api" : "worker",
    latencyMs: 10 + (i % 40),
    status: i === 200 ? 503 : 200,
    ok: i === 250 ? false : true,
    level: i === 300 ? "critical" : "info",
    note: i === 350 ? null : `steady record payload padding ${i}`,
    message: i === 400 ? "FATAL connection refused" : "completed cleanly without issues"
  }));
  compare("homogeneous-anomalies", JSON.stringify(homo));
  compare("homogeneous-tight-budget", JSON.stringify(homo), { maxBytes: 420 });
  compare("homogeneous-tiny-fallback", JSON.stringify(homo), { maxBytes: 48 });

  // 2. Heterogeneous keys, missing fields, mixed types, CJK UTF-8
  const hetero = Array.from({ length: 400 }, (_, i) =>
    i % 3 === 0
      ? { id: i, title: `中文測試記錄-${i}`, code: i === 99 ? "ERR_TIMEOUT" : "OK", extraA: true }
      : { title: `record-${i}`, id: i, status: i === 150 ? "500" : "200", extraB: i * 1.25 }
  );
  compare("heterogeneous-cjk", JSON.stringify(hetero));

  // 3. Fallback edge cases: escaped quotes, nested objects, duplicate keys, invalid JSON
  const escaped = JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ id: i, msg: `line "quoted" ${i}\nnext` })));
  compare("escaped-fallback", escaped);

  const nested = JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ id: i, meta: { ok: i !== 100 }, pad: "x".repeat(40) })));
  compare("nested-fallback", nested);

  const dupKey = "[" + Array.from({ length: 300 }, (_, i) => `{"id":${i},"id":${i + 1},"pad":"${"a".repeat(50)}"}`).join(",") + "]";
  compare("duplicate-key-fallback", dupKey);

  const invalidTrailingComma = "[" + Array.from({ length: 300 }, (_, i) => `{"id":${i},"pad":"${"b".repeat(50)}"}`).join(",") + ",]";
  compare("invalid-trailing-comma", invalidTrailingComma);

  // 4. Interrogate regressions: numeric error_code outside [400,600) & Unicode whitespace prefix
  const numericErrCode = JSON.stringify(
    Array.from({ length: 400 }, (_, i) => ({
      id: i,
      pad: "x".repeat(40),
      status: 200,
      ok: true,
      msg: "normal",
      error_code: i === 200 ? 1 : 0
    }))
  );
  compare("numeric-error_code-1", numericErrCode);

  for (const [tag, patch] of [
    ["unicode-ws-status", { status: "\u00A0500" }],
    ["unicode-ws-code", { code: "\u00A0ECONNRESET" }],
    ["unicode-ws-level", { level: "\u00A0critical" }]
  ]) {
    const uni = JSON.stringify(
      Array.from({ length: 400 }, (_, i) => ({
        id: i,
        pad: "x".repeat(40),
        status: "200",
        code: "OK",
        level: "info",
        ...(i === 200 ? patch : {})
      }))
    );
    compare(tag, uni);
  }
});

test("Interrogate regressions: text-diff trailing empty line, filter-rules leading indent & formfeed JSON, config lazy snapshot, repo-skeleton dir move-in", async (t) => {
  // 1. text-diff trailing empty line in common suffix
  const dLf = computeUnifiedDiff("X\nb\n\n", "Y\nb\n\n", { fileLabel: "f.txt" });
  assert.ok(dLf.diff.includes("@@ -1,3 +1,3 @@"), dLf.diff);
  assert.ok(dLf.diff.endsWith(" b\n "), JSON.stringify(dLf.diff));
  const dCrLf = computeUnifiedDiff("X\r\nb\r\n\r\n", "Y\r\nb\r\n\r\n", { fileLabel: "f.txt" });
  assert.equal(dCrLf.diff, dLf.diff);

  // 2. filter-rules leading indent trim on failing test-runner + \f JSON detection
  const fr = applyFilterRule("test-runner", "ok 1 - pass\n  AssertionError: bad\n    at foo.js:1\n", "", 1);
  assert.ok(fr.filteredText.startsWith("AssertionError: bad\n    at foo.js:1"), fr.filteredText);
  const ffJson = "\f" + JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ id: i, msg: `steady ${i}` })));
  const frFf = applyFilterRule("generic", ffJson, "", 0);
  assert.equal(frFf.crushedJson, true);

  // 3. config.js getFastSecurityFlags preserves lazy withConfigSnapshot coherence and single stat
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cfg-snap-"));
  t.after(() => fs.rmSync(cfgDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const cfgPath = path.join(cfgDir, "config.json");
  fs.writeFileSync(cfgPath, JSON.stringify({ secretRedaction: true }), "utf8");
  const env = { AGY_DART_CONFIG_PATH: cfgPath };
  withConfigSnapshot({ env }, () => {
    const before = getConfigStatCount();
    const f1 = getFastSecurityFlags(env);
    fs.writeFileSync(cfgPath, JSON.stringify({ secretRedaction: false }), "utf8");
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(cfgPath, future, future);
    const f2 = getFastSecurityFlags(env);
    const delta = getConfigStatCount() - before;
    assert.equal(f1.secretRedaction, true);
    assert.equal(f2.secretRedaction, true, "lazy snapshot must stay coherent across getFastSecurityFlags calls");
    assert.equal(delta, 1, "lazy snapshot must only stat config once");
  });

  // 4. repo-skeleton dir move-in invalidation via fs.renameSync
  const prevWatchEnv = process.env.AGY_DART_REPO_WATCH;
  process.env.AGY_DART_REPO_WATCH = "1";
  const outer = fs.mkdtempSync(path.join(os.tmpdir(), "agy-skel-mv-"));
  const repo = path.join(outer, "repo");
  const outsideSub = path.join(outer, "outsideSub");
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(outsideSub, { recursive: true });
  t.after(async () => {
    disposeRepoSkeletonWatchers();
    if (prevWatchEnv === undefined) delete process.env.AGY_DART_REPO_WATCH;
    else process.env.AGY_DART_REPO_WATCH = prevWatchEnv;
    await new Promise((r) => setTimeout(r, 30));
    fs.rmSync(outer, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  fs.writeFileSync(path.join(repo, "hub.js"), "export const x = 1;\n", "utf8");
  fs.writeFileSync(path.join(repo, "a.js"), 'import { x } from "./hub.js";\nexport const a = x;\n', "utf8");
  fs.writeFileSync(path.join(repo, "b.js"), 'import { x } from "./hub.js";\nexport const b = x;\n', "utf8");
  const hBefore = buildRepoHotspots(repo);
  assert.equal(hBefore.hubs[0]?.refs, 2);

  fs.writeFileSync(path.join(outsideSub, "d.js"), 'import { x } from "../hub.js";\nexport const d = x;\n', "utf8");
  fs.writeFileSync(path.join(outsideSub, "e.js"), 'import { x } from "../hub.js";\nexport const e = x;\n', "utf8");
  fs.renameSync(outsideSub, path.join(repo, "newSub"));
  const hAfter = await waitForWatchEvent(() => {
    const h = buildRepoHotspots(repo);
    return h.hubs[0]?.refs === 4 ? h : null;
  }, 1500);
  assert.equal(hAfter?.hubs[0]?.refs, 4, "directory move-in must invalidate repo hotspots");
});
