import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ContextModeStore } from "../context/lib/store.js";
import { createTools, enforceToolCallWireBudget } from "../context/lib/tools.js";
import { executeCode } from "../context/lib/executor.js";
import { smartCrushJson } from "../context/lib/json-crusher.js";
import { buildHandoffBrief } from "../context/lib/handoff.js";
import { analyzeTranscriptCache } from "../context/lib/cache-analyzer.js";
import { buildPostCompactAnchorText } from "../hooks/pre-invocation.mjs";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function wireBytesForToolResult(id, payload) {
  const response = {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    isError: false
  };
  return Buffer.byteLength(JSON.stringify({ jsonrpc: "2.0", id, result: response }) + "\n", "utf8");
}

test("post-compact previews disclose outstanding checks even when the latest retry passed and details exceed the budget", async t => {
  const tmp = makeTempDir("agy-failure-preview-");
  const store = new ContextModeStore({ dbPath: path.join(tmp, "ctx.db") });
  t.after(() => { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
  const sid = "preview-coverage";
  const failures = Array.from({ length: 40 }, (_, i) => ({
    kind: "test", command: "node --test suite-" + i, summary: "未通过🍀".repeat(50)
  }));
  failures.push({ kind: "test", missingDetails: true, missingFailureCount: 3, summary: "Missing details" });
  const checkpoint = {
    lastTest: { ok: true, unresolvedCount: 43, unresolvedFailures: failures },
    modifiedFiles: Array.from({ length: 8 }, (_, i) => i + "文件".repeat(42))
  };
  const api = createTools({ store, getSessionId: () => sid, getCwd: () => tmp, includeDefaultBrainRoots: false });
  t.mock.method(store, "getResumeState", () => ({ sessionCheckpoint: checkpoint }));
  const preview = await api.ctx_resume();
  assert.ok(wireBytesForToolResult(1, preview) <= 8800);
  assert.equal(preview.sessionCheckpoint.lastTest.ok, true);
  assert.equal(preview.sessionCheckpoint.lastTest.unresolvedCount, 43);
  assert.equal(preview.wireTruncated, true);
  assert.ok(preview.sessionCheckpoint.lastTest.unresolvedFailures.some(f => f.missingDetails && f.missingFailureCount === 3));
  assert.equal(checkpoint.lastTest.unresolvedFailures.length, 41);
  for (const mode of ["agent", "full"]) {
    const brief = buildHandoffBrief({ store: { getSessionCheckpoint: () => checkpoint }, mode, sessionId: sid,
      conversationId: sid, conversationConfirmed: true, cwd: tmp, includeDefaultRoots: false });
    assert.match(brief.markdown, /Last Test\*\*: PASS[^\n]*43 unresolved/);
    assert.match(brief.summary, /test-unresolved=43\b/);
  }
  for (const maxBytes of [400, 1500]) {
    const text = buildPostCompactAnchorText({ sessionId: sid, checkpoint, maxBytes,
      userConstraints: ["禁止修改 " + "界".repeat(70) + ".txt"] });
    assert.ok(Buffer.byteLength(text) <= maxBytes);
    assert.match(text, /Failing checks: 43 unresolved/);
    assert.match(text, /ctx_resume/);
  }
});

test("v1.13.2 New P1 #4: ctx_resume & enforceToolCallWireBudget stay <= 8800 B with 5 test + 5 build failures without collapsing to bare wireTruncated", async () => {
  const tmpDir = makeTempDir("agy-v1132-resume-wire-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "ctx.db") });
  try {
    const sid = "conv-v1132-many-failures";
    const files = ["README.md", "src/auth.js", "src/billing.js", "src/cache.js", "src/router.js"];
    store.recordModifiedFiles(sid, files, { worktree: tmpDir, tool: "apply_edits" });

    // Seed 5 distinct unresolved test failures + 5 distinct unresolved build failures with large excerpts & batch metadata
    for (let i = 1; i <= 5; i++) {
      store.recordVerificationResult(sid, {
        kind: "test",
        ruleId: "run_checks",
        command: `node --test tests/suite-${i}.test.mjs --reporter=spec`,
        exitCode: 1,
        passed: false,
        summary: `Test suite ${i} failed with assertion mismatch in module_${i}: expected "ok" got "err_${"x".repeat(120)}"`,
        failureExcerpt: [
          `AssertionError [ERR_ASSERTION]: suite-${i} failed at "src/module_${i}.js:42"`,
          `  expected: "status=ok\\path\\v${i}"`,
          `  actual:   "status=fail\\${"detail_".repeat(18)}"`,
          `  stack:    at Context.<anonymous> (tests/suite-${i}.test.mjs:88:12)`,
          `  hint:     check fixture_${i} "${"quote_".repeat(14)}"`
        ].join("\n"),
        batchCommands: Array.from({ length: 8 }, (_, j) => ({
          name: `test-batch-${i}-${j}`,
          command: `node --test tests/batch-${i}-${j}.test.mjs`
        })),
        failedCommands: [
          {
            name: `suite-${i}`,
            command: `node --test tests/suite-${i}.test.mjs`
          }
        ]
      });

      store.recordVerificationResult(sid, {
        kind: "build",
        ruleId: "run_checks",
        command: `tsc --project tsconfig.pkg-${i}.json --noEmit`,
        exitCode: 2,
        passed: false,
        summary: `Build package ${i} failed TS2322 type mismatch in dist/pkg-${i}: "${"type_".repeat(25)}"`,
        failureExcerpt: [
          `src/pkg-${i}/index.ts(19,7): error TS2322: Type '"string"' is not assignable to type '"number"'`,
          `  in "packages/pkg-${i}/src/handler.ts" -> "${"diag_".repeat(18)}"`,
          `  property "payload_${i}" is incompatible with interface "Contract_${i}"`,
          `  see tsconfig.pkg-${i}.json "${"cfg_".repeat(16)}"`,
          `  found 12 errors in pkg-${i}`
        ].join("\n"),
        batchCommands: Array.from({ length: 8 }, (_, j) => ({
          name: `build-batch-${i}-${j}`,
          command: `tsc -p tsconfig.pkg-${i}-${j}.json`
        })),
        failedCommands: [
          {
            name: `build-pkg-${i}`,
            command: `tsc --project tsconfig.pkg-${i}.json --noEmit`
          }
        ]
      });
    }

    // Seed recent sources & events so Stage 1 trimming is also exercised
    for (let i = 1; i <= 5; i++) {
      store.indexContent({
        sessionId: sid,
        worktree: tmpDir,
        kind: "execution",
        label: `verbose-run-${i}-${"log".repeat(30)}`,
        content: `failure log ${i}\n`.repeat(50)
      });
      store.recordEvent({
        sessionId: sid,
        worktree: tmpDir,
        kind: "execution",
        tool: "ctx_execute",
        key: `run-${i}`,
        ok: 0,
        sandboxBytes: 5000,
        returnedBytes: 500
      });
    }

    // Confirm the raw uncompacted checkpoint + events exceeds 10 KB on the wire
    const rawCp = store.getSessionCheckpoint(sid);
    assert.equal(rawCp.lastTest.unresolvedFailures.length, 5);
    assert.equal(rawCp.lastBuild.unresolvedFailures.length, 5);
    const rawResumePayload = {
      sessionId: sid,
      stats: { calls: 10, savedBytes: "25 KB", savingsPercent: "90%", tokensSaved: 6250 },
      sessionCheckpoint: rawCp,
      recentSources: store.getResumeState(sid, 5).recentSources,
      recentEvents: store.getResumeState(sid, 5).recentEvents
    };
    assert.ok(
      wireBytesForToolResult(1, rawResumePayload) > 10000,
      `Expected raw uncompacted resume wire size > 10 KB, got ${wireBytesForToolResult(1, rawResumePayload)}`
    );

    // 1. ctx_resume must stay <= 8800 B wire & pretty JSON while preserving recovery essentials
    const tools = createTools({ store, getCwd: () => tmpDir, getSessionId: () => sid });
    const resumed = await tools.ctx_resume({ sessionId: sid });
    const resumedPrettyBytes = Buffer.byteLength(JSON.stringify(resumed, null, 2), "utf8");
    const resumedWireBytes = wireBytesForToolResult(1, resumed);
    assert.ok(resumedPrettyBytes <= 8800, `ctx_resume pretty JSON exceeded 8800 B: ${resumedPrettyBytes}`);
    assert.ok(resumedWireBytes <= 8800, `ctx_resume wire line exceeded 8800 B: ${resumedWireBytes}`);
    assert.equal(resumed.sessionId, sid);
    assert.ok(resumed.stats && typeof resumed.stats === "object");
    assert.equal(resumed.sessionCheckpoint.modifiedFileCount, 5);
    assert.deepEqual(resumed.sessionCheckpoint.modifiedFiles.slice().sort(), files.slice().sort());
    assert.equal(resumed.sessionCheckpoint.lastTest.ok, false);
    assert.equal(resumed.sessionCheckpoint.lastTest.exitCode, 1);
    assert.equal(resumed.sessionCheckpoint.lastTest.unresolvedCount, 5);
    assert.equal(resumed.sessionCheckpoint.lastBuild.ok, false);
    assert.equal(resumed.sessionCheckpoint.lastBuild.exitCode, 2);
    assert.equal(resumed.sessionCheckpoint.lastBuild.unresolvedCount, 5);
    assert.ok(
      (resumed.sessionCheckpoint.lastTest.unresolvedFailures?.length || 0) > 0 ||
        Boolean(resumed.sessionCheckpoint.lastTest.summary || resumed.sessionCheckpoint.lastTest.failureExcerpt),
      "Remaining wire budget should still carry error details"
    );

    // 2. Passing ctx_resume output through enforceToolCallWireBudget preserves everything unchanged
    const wrappedResume = enforceToolCallWireBudget(
      "req-resume-1",
      { content: [{ type: "text", text: JSON.stringify(resumed) }], isError: false },
      8800
    );
    const wrappedLine = JSON.stringify({ jsonrpc: "2.0", id: "req-resume-1", result: wrappedResume }) + "\n";
    assert.ok(Buffer.byteLength(wrappedLine, "utf8") <= 8800);
    const wrappedParsed = JSON.parse(wrappedResume.content[0].text);
    assert.equal(wrappedParsed.sessionId, sid);
    assert.equal(wrappedParsed.sessionCheckpoint.modifiedFileCount, 5);
    assert.equal(wrappedParsed.sessionCheckpoint.lastTest.unresolvedCount, 5);
    assert.equal(wrappedParsed.sessionCheckpoint.lastBuild.unresolvedCount, 5);

    // 3. Passing RAW uncompacted >10 KB resume directly to enforceToolCallWireBudget compacts cleanly (never bare {wireTruncated:true})
    const directCapped = enforceToolCallWireBudget(
      "req-raw-huge",
      { content: [{ type: "text", text: JSON.stringify(rawResumePayload) }], isError: false },
      8800
    );
    const directLine = JSON.stringify({ jsonrpc: "2.0", id: "req-raw-huge", result: directCapped }) + "\n";
    assert.ok(Buffer.byteLength(directLine, "utf8") <= 8800, `Direct wire cap exceeded 8800 B: ${Buffer.byteLength(directLine, "utf8")}`);
    const directParsed = JSON.parse(directCapped.content[0].text);
    assert.notDeepEqual(directParsed, { wireTruncated: true });
    assert.equal(directParsed.sessionId, sid);
    assert.equal(directParsed.sessionCheckpoint.modifiedFileCount, 5);
    assert.ok(directParsed.sessionCheckpoint.modifiedFiles.length >= 5);
    assert.equal(directParsed.sessionCheckpoint.lastTest.ok, false);
    assert.equal(directParsed.sessionCheckpoint.lastTest.unresolvedCount, 5);
    assert.equal(directParsed.sessionCheckpoint.lastBuild.ok, false);
    assert.equal(directParsed.sessionCheckpoint.lastBuild.unresolvedCount, 5);

    // 4. Even when unknown giant nested objects force minimal fallback, minimal still keeps sessionId + compact recovery summary
    const adversarial = {
      ...rawResumePayload,
      opaqueNestedBlob: { huge: "z".repeat(20000) }
    };
    const minimalCapped = enforceToolCallWireBudget(
      "req-adversarial",
      { content: [{ type: "text", text: JSON.stringify(adversarial) }], isError: false },
      8800
    );
    const minimalLine = JSON.stringify({ jsonrpc: "2.0", id: "req-adversarial", result: minimalCapped }) + "\n";
    assert.ok(Buffer.byteLength(minimalLine, "utf8") <= 8800);
    const minimalParsed = JSON.parse(minimalCapped.content[0].text);
    assert.equal(minimalParsed.wireTruncated, true);
    assert.equal(minimalParsed.sessionId, sid);
    assert.equal(minimalParsed.sessionCheckpoint.modifiedFileCount, 5);
    assert.ok(minimalParsed.sessionCheckpoint.modifiedFiles.length > 0);
    assert.equal(minimalParsed.sessionCheckpoint.lastTest.ok, false);
    assert.equal(minimalParsed.sessionCheckpoint.lastTest.exitCode, 1);
    assert.equal(minimalParsed.sessionCheckpoint.lastTest.unresolvedCount, 5);
    assert.equal(minimalParsed.sessionCheckpoint.lastBuild.ok, false);
    assert.equal(minimalParsed.sessionCheckpoint.lastBuild.exitCode, 2);
    assert.equal(minimalParsed.sessionCheckpoint.lastBuild.unresolvedCount, 5);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v1.13.2 New P2 #9 & sinceTs contract: ctx_search paginates all 48 matching sources cleanly and pushes sinceTs into SQL", async () => {
  const tmpDir = makeTempDir("agy-v1132-fts-page-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "ctx.db") });
  try {
    const sid = "conv-v1132-pagination";
    const indexedIds = new Set();
    for (let i = 1; i <= 48; i++) {
      const idx = store.indexContent({
        sessionId: sid,
        worktree: tmpDir,
        kind: "doc",
        label: `doc-${String(i).padStart(2, "0")}`,
        content: `paginateseedtoken item_${String(i).padStart(2, "0")}`
      });
      indexedIds.add(idx.sourceId);
    }
    assert.equal(indexedIds.size, 48);

    // Direct store.search pagination: 20, 20, 8 -> 48 distinct sources, totalMatches: 48 on all pages
    const page1 = store.search({ queries: ["paginateseedtoken"], sessionId: sid, limit: 20, offset: 0 });
    const page2 = store.search({ queries: ["paginateseedtoken"], sessionId: sid, limit: 20, offset: 20 });
    const page3 = store.search({ queries: ["paginateseedtoken"], sessionId: sid, limit: 20, offset: 40 });
    assert.equal(page1.totalMatches, 48);
    assert.equal(page2.totalMatches, 48);
    assert.equal(page3.totalMatches, 48);
    assert.equal(page1.hits.length, 20);
    assert.equal(page2.hits.length, 20);
    assert.equal(page3.hits.length, 8);

    const seenStoreIds = new Set([...page1.hits, ...page2.hits, ...page3.hits].map((h) => h.sourceId));
    assert.equal(seenStoreIds.size, 48, "All 48 distinct sources must be returned with zero gaps or duplicates");

    // End-to-end ctx_search tool pagination
    const tools = createTools({ store, getCwd: () => tmpDir, getSessionId: () => sid });
    const tPage1 = await tools.ctx_search({ queries: ["paginateseedtoken"], scope: "session", limit: 20, offset: 0 });
    const tPage2 = await tools.ctx_search({ queries: ["paginateseedtoken"], scope: "session", limit: 20, offset: 20 });
    const tPage3 = await tools.ctx_search({ queries: ["paginateseedtoken"], scope: "session", limit: 20, offset: 40 });
    assert.equal(tPage1.totalMatches, 48);
    assert.equal(tPage2.totalMatches, 48);
    assert.equal(tPage3.totalMatches, 48);
    assert.equal(tPage1.hits.length, 20);
    assert.equal(tPage2.hits.length, 20);
    assert.equal(tPage3.hits.length, 8);
    const seenToolIds = new Set([...tPage1.hits, ...tPage2.hits, ...tPage3.hits].map((h) => h.sourceId));
    assert.equal(seenToolIds.size, 48);

    // Cross-lane sinceTs SQL filter contract: 24 higher-ranked older sources + 1 recent source
    const oldTs = Date.now() - 2 * 60 * 60 * 1000;
    for (let i = 1; i <= 24; i++) {
      const older = store.indexContent({
        sessionId: "older-session",
        worktree: tmpDir,
        kind: "doc",
        label: `old-high-rank-${i}`,
        content: `${"sincetspushdownneedle ".repeat(25)} old-doc-${i}`
      });
      store.db.prepare("UPDATE sources SET created_ts = ? WHERE id = ?").run(oldTs, older.sourceId);
    }
    const appStartTs = Date.now() - 500;
    const recent = store.indexContent({
      sessionId: "fresh-session",
      worktree: tmpDir,
      kind: "doc",
      label: "fresh-single-hit",
      content: "sincetspushdownneedle single recent occurrence"
    });
    store.db.prepare("UPDATE sources SET created_ts = ? WHERE id = ?").run(appStartTs + 1000, recent.sourceId);

    const recentPorter = store.search({
      queries: ["sincetspushdownneedle"],
      scope: "all",
      limit: 5,
      sinceTs: appStartTs
    });
    assert.equal(recentPorter.totalMatches, 1);
    assert.equal(recentPorter.hits.length, 1);
    assert.equal(recentPorter.hits[0].sourceId, recent.sourceId);

    // Trigram-only substring query also obeys sinceTs before ORDER BY / LIMIT
    const recentTrigram = store.search({
      queries: ["pushdownnee"],
      scope: "all",
      limit: 5,
      sinceTs: appStartTs
    });
    assert.equal(recentTrigram.totalMatches, 1);
    assert.equal(recentTrigram.hits.length, 1);
    assert.equal(recentTrigram.hits[0].sourceId, recent.sourceId);

    // Non-positive/null sinceTs does not filter out historical sources
    const allHistorical = store.search({
      queries: ["sincetspushdownneedle"],
      scope: "all",
      limit: 5,
      sinceTs: 0
    });
    assert.equal(allHistorical.totalMatches, 25);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("ctx_search returns exact distinct totals and the last page above 2000 matching chunks", async (t) => {
  const store = new ContextModeStore({ dbPath: ":memory:" });
  t.after(() => store.close());
  const sid = "large-markdown-search";
  const content = Array.from({ length: 2001 }, (_, i) => `# marker ${i}\nshared phrase`).join("\n");
  const source = store.indexContent({ sessionId: sid, label: "manual.md", worktree: process.cwd(), content });
  assert.equal(source.chunkCount, 2001);
  const tools = createTools({ store, getCwd: () => process.cwd(), getSessionId: () => sid });
  const search = (offset) => tools.ctx_search({ sourceId: source.sourceId, queries: ["marker", "shared"], limit: 5, offset });
  const first = await search(0);
  const penultimate = await search(1995);
  const last = await search(2000);
  const beyond = await search(2001);
  for (const page of [first, penultimate, last, beyond]) assert.equal(page.totalMatches, 2001);
  assert.equal(first.returned, 5);
  assert.equal(penultimate.returned, 5);
  assert.equal(last.returned, 1);
  assert.equal(beyond.returned, 0);
  assert.ok(!penultimate.hits.some((hit) => hit.ord === last.hits[0].ord));
  assert.equal(last.hits[0].matches, 4);
});

test("ctx_resume keeps unrelated parent and child failures until the matching check passes", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => ++now);
  const store = new ContextModeStore({ dbPath: ":memory:" });
  t.after(() => store.close());
  const root = "review-root", child = "review-child";
  store.setMeta(`watchdog_lease:${child}`, JSON.stringify({ rootSessionId: root, isSubagent: true }));
  const tools = createTools({ store, getCwd: () => process.cwd(), getSessionId: () => root });
  const resume = async () => (await tools.ctx_resume({ sessionId: child })).sessionCheckpoint.lastTest;
  const run = (id, suite, passed) => store.recordVerificationResult(id, {
    kind: "test", command: `node --test tests/${suite}.test.mjs`, passed, exitCode: passed ? 0 : 1
  });
  const billing = "node --test tests/billing.test.mjs";
  run(child, "billing", false);
  run(root, "ui", true);
  const unrelatedPass = await resume();
  assert.equal(unrelatedPass.ok, true);
  assert.deepEqual(unrelatedPass.unresolvedFailures.map((failure) => failure.command), [billing]);
  run(root, "shipping", false);
  assert.deepEqual((await resume()).unresolvedFailures.map((failure) => failure.command).sort(),
    [billing, "node --test tests/shipping.test.mjs"]);
  run(root, "billing", true);
  run(root, "ui", true);
  assert.deepEqual((await resume()).unresolvedFailures.map((failure) => failure.command),
    ["node --test tests/shipping.test.mjs"]);
  run(child, "shipping", true);
  assert.equal((await resume()).unresolvedFailures, undefined);
});

test("v1.13.2 New P2 #10: ctx_resume by sub-session ID resolves root session checkpoint and merges when both rows exist", async () => {
  const tmpDir = makeTempDir("agy-v1132-subsession-cp-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "ctx.db") });
  try {
    const rootId = "root-conv-v1132";
    const childId = "child-conv-v1132";
    store.setMeta(
      `watchdog_lease:${rootId}`,
      JSON.stringify({ v: 1, conversationId: rootId, rootSessionId: rootId, isSubagent: false, updatedTs: Date.now() })
    );
    store.setMeta(
      `watchdog_lease:${childId}`,
      JSON.stringify({
        v: 1,
        conversationId: childId,
        rootSessionId: rootId,
        parentConversationId: rootId,
        isSubagent: true,
        updatedTs: Date.now()
      })
    );

    store.recordModifiedFiles(rootId, [path.join(tmpDir, "README.md")], { worktree: tmpDir, tool: "edit_file" });
    store.recordVerificationResult(rootId, {
      kind: "test",
      command: "npm test",
      exitCode: 1,
      passed: false,
      summary: "root test failed"
    });

    const tools = createTools({ store, getCwd: () => tmpDir, getSessionId: () => rootId });
    const rootResume = await tools.ctx_resume({ sessionId: rootId });
    const childResume = await tools.ctx_resume({ sessionId: childId });
    assert.deepEqual(rootResume.sessionCheckpoint.modifiedFiles, ["README.md"]);
    assert.deepEqual(childResume.sessionCheckpoint.modifiedFiles, ["README.md"]);
    assert.equal(childResume.sessionCheckpoint.modifiedFileCount, 1);
    assert.equal(childResume.sessionCheckpoint.lastTest?.summary, "root test failed");

    // When child also records its own file & newer passing test, both rows merge deduplicated modifiedFiles & newest slot
    await new Promise((r) => setTimeout(r, 15));
    store.recordModifiedFiles(childId, [path.join(tmpDir, "README.md"), path.join(tmpDir, "src", "child.js")], {
      worktree: tmpDir,
      tool: "apply_edits"
    });
    store.recordVerificationResult(childId, {
      kind: "test",
      command: "npm test",
      exitCode: 0,
      passed: true,
      summary: "child test passed"
    });

    const mergedCp = store.getSessionCheckpoint(childId);
    assert.equal(mergedCp.modifiedFileCount, 2);
    assert.deepEqual(mergedCp.modifiedFiles.slice().sort(), ["README.md", "src/child.js"]);
    assert.equal(mergedCp.lastTest?.ok, true);
    assert.equal(mergedCp.lastTest?.summary, "child test passed");
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v1.13.2 New P2 #11: ctx_execute reports accurate rawBytes/capturedBytes/captureTruncated on >10 MiB output and never falsely claims full output indexed", async () => {
  const tmpDir = makeTempDir("agy-v1132-exec-trunc-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "ctx.db") });
  try {
    const TEN_MIB = 10 * 1024 * 1024;
    const TAIL_MARKER = "TAIL_MARKER"; // 11 bytes
    const tools = createTools({ store, getCwd: () => tmpDir, getSessionId: () => "conv-v1132-exec" });

    // 1. Actual 10 MiB + 11 B stdout test through ctx_execute
    const res = await tools.ctx_execute({
      language: "nodejs",
      intent: "emit 10 MiB plus tail marker",
      code: `const chunk = Buffer.alloc(1024 * 1024, "A"); for (let i = 0; i < 10; i++) process.stdout.write(chunk); process.stdout.write("${TAIL_MARKER}");`
    });
    assert.equal(res.ok, true);
    assert.equal(res.rawBytes, TEN_MIB + TAIL_MARKER.length);
    assert.equal(res.capturedBytes, TEN_MIB);
    assert.equal(res.captureTruncated, true);
    assert.equal(res.output.toLowerCase().includes("full output indexed"), false);
    assert.match(res.output, /exceeded capture limit|tail truncated/i);
    assert.ok(res.sourceId, "Captured prefix should still be indexed into a sourceId");

    // Verify recorded event stores true emitted rawBytes
    const evRow = store.db.prepare("SELECT bytes, sandbox_bytes FROM events WHERE source_id = ? LIMIT 1").get(res.sourceId);
    assert.equal(evRow?.sandbox_bytes, TEN_MIB + TAIL_MARKER.length);

    // 2. smartCrushJson honors captureTruncated and never claims "Full raw ... indexed"
    const bigJson = JSON.stringify({ items: Array.from({ length: 300 }, (_, i) => ({ id: i, msg: "row-" + "x".repeat(40) })) });
    const crushedTrunc = smartCrushJson(bigJson, {
      maxBytes: 2400,
      sourceId: "src-json-trunc",
      captureTruncated: true,
      emittedRawBytes: TEN_MIB + 11
    });
    assert.equal(crushedTrunc.crushed, true);
    assert.equal(crushedTrunc.text.includes("Full raw"), false);
    assert.match(crushedTrunc.text, /capture limit|tail truncated/i);

    // 3. Normal untruncated output with a redacted secret must NOT falsely set captureTruncated: true
    const fakeSecret = "ghp_1234567890abcdefghijklmnopqrstuvwxyz1234";
    const resSecret = await tools.ctx_execute({
      language: "nodejs",
      intent: "untruncated with secret",
      code: `console.log("token=${fakeSecret}");`
    });
    assert.equal(resSecret.ok, true);
    assert.equal(resSecret.captureTruncated, false);
    assert.equal(resSecret.rawBytes, resSecret.capturedBytes);

    // 4. executeCode maxBytes passthrough exposes stdoutBytes/stderrBytes/rawBytes/capturedBytes/truncated/maxBytes
    const fastTrunc = await executeCode({
      language: "nodejs",
      cwd: tmpDir,
      maxBytes: 1024,
      code: 'process.stdout.write("B".repeat(1500)); process.stderr.write("E".repeat(200));'
    });
    assert.equal(fastTrunc.ok, true);
    assert.equal(fastTrunc.stdoutBytes, 1500);
    assert.equal(fastTrunc.stderrBytes, 200);
    assert.equal(fastTrunc.rawBytes, 1700);
    assert.equal(fastTrunc.capturedBytes, 1224);
    assert.equal(fastTrunc.stdoutTruncated, true);
    assert.equal(fastTrunc.stderrTruncated, false);
    assert.equal(fastTrunc.truncated, true);
    assert.equal(fastTrunc.maxBytes, 1024);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v1.13.2 New P2 #12: handoff brief preserves explicit constraints at tail of long first & latest requests without duplicating short ones", () => {
  const brainRoot = makeTempDir("agy-v1132-handoff-tail-");
  try {
    const convId = "conv-v1132-tail-constraints";
    const logDir = path.join(brainRoot, convId, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });

    const longFirstBody =
      "Please refactor the payment processing pipeline, clean up the retry queue telemetry, reorganize the webhook validation handlers, update the integration fixtures, and audit error reporting across all worker modules in detail so the deployment stays completely stable across regions. " +
      "Additionally review latency metrics and batch throughput numbers carefully before finalizing the diff. " +
      "Do not modify package.json.";
    assert.ok(Buffer.byteLength(longFirstBody, "utf8") > 400);

    const longLatestBody =
      "Now run the regression test suite across billing, invoicing, and ledger reconciliation modules, compare the output against the baseline snapshot, verify all mock servers shut down cleanly after completion, and summarize any remaining flaky assertions with file and line numbers for review. " +
      "Never delete migrations/001_init.sql.";
    assert.ok(Buffer.byteLength(longLatestBody, "utf8") > 300);

    const steps = [
      {
        type: "USER_INPUT",
        step_index: 1,
        created_at: "2026-12-01T10:00:00.000Z",
        user_input: `<USER_REQUEST>${longFirstBody}</USER_REQUEST>`
      },
      {
        type: "USER_INPUT",
        step_index: 2,
        created_at: "2026-12-01T10:05:00.000Z",
        user_input: "<USER_REQUEST>Proceed to check the worker queue logs.</USER_REQUEST>"
      },
      {
        type: "USER_INPUT",
        step_index: 3,
        created_at: "2026-12-01T10:10:00.000Z",
        user_input: `<USER_REQUEST>${longLatestBody}</USER_REQUEST>`
      }
    ];
    fs.writeFileSync(
      path.join(logDir, "transcript.jsonl"),
      steps.map((s) => JSON.stringify(s)).join("\n") + "\n",
      "utf8"
    );

    const brief = buildHandoffBrief({
      mode: "agent",
      scope: "conversation",
      conversationId: convId,
      conversationConfirmed: true,
      brainRoots: [brainRoot],
      maxBytes: 9000
    });

    assert.ok(brief.markdown.includes("- **User Constraints (Verbatim)**:"));
    assert.ok(
      brief.markdown.includes("> [transcript:constraint] Do not modify package.json."),
      `Expected first-request tail constraint verbatim in brief:\n${brief.markdown}`
    );
    assert.ok(
      brief.markdown.includes("> [transcript:constraint] Never delete migrations/001_init.sql."),
      `Expected latest-request tail constraint verbatim in brief:\n${brief.markdown}`
    );

    // Head constraint visibly displayed in truncated first request must NOT be duplicated, while tail constraint IS extracted
    const convMixed = "conv-v1132-head-and-tail";
    const mixedDir = path.join(brainRoot, convMixed, ".system_generated", "logs");
    fs.mkdirSync(mixedDir, { recursive: true });
    const headAndTailBody =
      "Never touch .env.prod. " +
      "Please inspect the telemetry workers, trace memory allocations, review queue backoff settings, check database connection pooling behavior, verify structured logging schemas, and inspect retry counters carefully across every service component before making changes. " +
      "Do not modify package.json.";
    fs.writeFileSync(
      path.join(mixedDir, "transcript.jsonl"),
      JSON.stringify({
        type: "USER_INPUT",
        step_index: 1,
        created_at: "2026-12-01T10:00:00.000Z",
        user_input: `<USER_REQUEST>${headAndTailBody}</USER_REQUEST>`
      }) + "\n",
      "utf8"
    );
    const mixedBrief = buildHandoffBrief({
      mode: "agent",
      scope: "conversation",
      conversationId: convMixed,
      conversationConfirmed: true,
      brainRoots: [brainRoot],
      maxBytes: 9000
    });
    assert.equal(mixedBrief.markdown.split("Never touch .env.prod").length - 1, 1, "Visible head constraint must not be duplicated");
    assert.ok(mixedBrief.markdown.includes("> [transcript:constraint] Do not modify package.json."));

    // Short untruncated requests still do not duplicate constraints
    const convShort = "conv-v1132-short-no-dup";
    const shortDir = path.join(brainRoot, convShort, ".system_generated", "logs");
    fs.mkdirSync(shortDir, { recursive: true });
    fs.writeFileSync(
      path.join(shortDir, "transcript.jsonl"),
      [
        {
          type: "USER_INPUT",
          step_index: 1,
          created_at: "2026-12-01T10:00:00.000Z",
          user_input: "<USER_REQUEST>Do not modify package.json.</USER_REQUEST>"
        },
        {
          type: "USER_INPUT",
          step_index: 2,
          created_at: "2026-12-01T10:02:00.000Z",
          user_input: "<USER_REQUEST>Never delete migrations/001_init.sql.</USER_REQUEST>"
        }
      ]
        .map((s) => JSON.stringify(s))
        .join("\n") + "\n",
      "utf8"
    );
    const shortBrief = buildHandoffBrief({
      mode: "agent",
      scope: "conversation",
      conversationId: convShort,
      conversationConfirmed: true,
      brainRoots: [brainRoot],
      maxBytes: 9000
    });
    assert.equal(shortBrief.markdown.includes("[transcript:constraint]"), false);
    assert.equal(shortBrief.markdown.split("Do not modify package.json.").length - 1, 1);
    assert.equal(shortBrief.markdown.split("Never delete migrations/001_init.sql.").length - 1, 1);
  } finally {
    fs.rmSync(brainRoot, { recursive: true, force: true });
  }
});

test("v1.13.2 Old P2 #6: switching models does not carry over previous model max_output_tokens or max_token_limit", () => {
  const nowMs = Date.parse("2026-12-01T12:00:00Z");
  const iso = (secAgo) => new Date(nowMs - secAgo * 1000).toISOString();

  // Standalone GPT-4o baseline at 60,000 input tokens -> 60000 / 128000 = 0.4688 (46.88%)
  const standaloneGpt4o = analyzeTranscriptCache(
    [
      {
        type: "PLANNER_RESPONSE",
        step_index: 1,
        created_at: iso(10),
        model: "gpt-4o",
        input_tokens: 60000,
        cache_read_tokens: 0,
        output_tokens: 500
      }
    ],
    { nowMs }
  );
  assert.equal(standaloneGpt4o.modelProfile.windowTokens, 128000);
  assert.equal(standaloneGpt4o.modelProfile.reservedOutputTokens, 0);
  assert.equal(standaloneGpt4o.contextUtilization, 0.4688);
  assert.equal(standaloneGpt4o.watermark, "ok");

  // DeepSeek turn with max_output_tokens: 256000 & max_token_limit: 1000000 followed by GPT-4o turn with 60,000 input tokens
  const switched = analyzeTranscriptCache(
    [
      {
        type: "PLANNER_RESPONSE",
        step_index: 1,
        created_at: iso(60),
        model: "deepseek-v4-1m",
        max_token_limit: 1000000,
        max_output_tokens: 256000,
        input_tokens: 80000,
        cache_read_tokens: 0,
        output_tokens: 600
      },
      {
        type: "PLANNER_RESPONSE",
        step_index: 2,
        created_at: iso(10),
        model: "gpt-4o",
        input_tokens: 60000,
        cache_read_tokens: 0,
        output_tokens: 500
      }
    ],
    { nowMs }
  );
  assert.equal(switched.currentModel, "gpt-4o");
  assert.equal(switched.windowSource, "profile");
  assert.equal(switched.modelProfile.windowTokens, 128000);
  assert.equal(switched.modelProfile.reservedOutputTokens, 0);
  assert.equal(switched.modelProfile.effectiveInputWindowTokens, 128000);
  assert.equal(switched.contextUtilization, 0.4688, "GPT-4o utilization must be 46.88%, NOT 93.75%");
  assert.equal(switched.contextUtilization, standaloneGpt4o.contextUtilization);
  assert.equal(switched.watermark, "ok");

  // Same-model consecutive turns STILL retain transcript max_output_tokens
  const sameModel = analyzeTranscriptCache(
    [
      {
        type: "PLANNER_RESPONSE",
        step_index: 1,
        created_at: iso(40),
        model: "claude-sonnet-4-6",
        max_output_tokens: 32000,
        input_tokens: 50000,
        cache_read_tokens: 0,
        output_tokens: 400
      },
      {
        type: "PLANNER_RESPONSE",
        step_index: 2,
        created_at: iso(10),
        model: "claude-sonnet-4-6",
        input_tokens: 10000,
        cache_read_tokens: 50000,
        output_tokens: 400
      }
    ],
    { nowMs }
  );
  assert.equal(sameModel.modelProfile.reservedOutputTokens, 32000);
  assert.equal(sameModel.modelProfile.effectiveInputWindowTokens, 200000 - 32000);

  for (const bag of ["model_config", "modelConfig", "config", "metadata"]) {
    const nested = analyzeTranscriptCache([{
      type: "PLANNER_RESPONSE",
      input_tokens: 70000,
      [bag]: { model: "Claude-Sonnet-4-6", maxTokenLimit: 100000, maxOutputTokens: 10000 }
    }]);
    assert.equal(nested.currentModel, "Claude-Sonnet-4-6");
    assert.equal(nested.windowSource, "transcript");
    assert.equal(nested.modelProfile.effectiveInputWindowTokens, 90000);
    assert.equal(nested.contextUtilization, 0.7778);
  }

  // Explicit options.maxOutputTokens still overrides regardless of model switch
  const explicitOverride = analyzeTranscriptCache(
    [
      {
        type: "PLANNER_RESPONSE",
        step_index: 1,
        created_at: iso(60),
        model: "deepseek-v4-1m",
        max_output_tokens: 256000,
        input_tokens: 80000,
        output_tokens: 400
      },
      {
        type: "PLANNER_RESPONSE",
        step_index: 2,
        created_at: iso(10),
        model: "gpt-4o",
        input_tokens: 60000,
        output_tokens: 400
      }
    ],
    { nowMs, maxOutputTokens: 16000 }
  );
  assert.equal(explicitOverride.modelProfile.reservedOutputTokens, 16000);
  assert.equal(explicitOverride.modelProfile.effectiveInputWindowTokens, 128000 - 16000);
});
