import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  applyConsolidatedMemory,
  auditMemoryBank,
  formatMemoryFileWithHeader,
  MEMORY_INDEX_FILENAME
} from "../context/lib/memory-bank.js";
import { ContextModeStore } from "../context/lib/store.js";
import {
  auditRetro,
  formatRetroMarkdown,
  renderRetroHtml
} from "../scripts/retro-audit.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const BIN = path.join(ROOT, "bin", "agy-dart.mjs");

function makeTmpDir(prefix = "agy-v111-mem-retro-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmSafe(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
  } catch {}
}

function writeTranscript(brainRoot, convId, steps, mtimeMs = null) {
  const dir = path.join(brainRoot, convId, ".system_generated", "logs");
  fs.mkdirSync(dir, { recursive: true });
  const fp = path.join(dir, "transcript.jsonl");
  fs.writeFileSync(fp, steps.map((s) => JSON.stringify(s)).join("\n") + "\n", "utf8");
  if (mtimeMs !== null) {
    const dt = new Date(mtimeMs);
    fs.utimesSync(fp, dt, dt);
  }
  return fp;
}

test("v1.11-MR-1: auditMemoryBank detects quota pressure, stale paths, relative time, near-duplicates, and dated milestones without modifying disk", () => {
  const tmp = makeTmpDir("agy-mem-audit-");
  const ws = path.join(tmp, "repo");
  const memDir = path.join(tmp, "mem");
  const topicsDir = path.join(memDir, "topics");
  fs.mkdirSync(path.join(ws, "src"), { recursive: true });
  fs.mkdirSync(topicsDir, { recursive: true });
  fs.writeFileSync(path.join(ws, "src", "keep.js"), "export const ok = true;\n", "utf8");

  try {
    const filler = "Durable architecture lesson about Windows SQLite lock retry backoff.\n".repeat(42);
    const pitfallsBody = [
      "# Topic: pitfalls",
      "",
      "## Auto-Distilled Entries",
      "",
      "### 2026-11-28 · cache timeout in deleted legacy module",
      "<!-- entry:111111111111 -->",
      "- Touched `src/keep.js` and `src/deleted-legacy.js`; ignore `https://example.com/a/b.js` and `npm run test`.",
      "- 下周再修缓存预热超时重试逻辑，临时跳过大文件扫描。",
      "- Already anchored 2026-12-05 (下周) note should not be flagged.",
      "",
      "### 2026-11-29 · sqlite wal busy timeout during parallel hooks",
      "<!-- entry:222222222222 -->",
      "- Windows parallel hooks hit SQLite WAL busy timeout when busy_timeout is low; increase retry backoff in `src/keep.js`.",
      "",
      "### 2026-11-29 · sqlite wal busy timeout on parallel hooks retry",
      "<!-- entry:333333333333 -->",
      "- Windows parallel hooks hit SQLite WAL busy timeout when busy_timeout is low; increase retry backoff in `src/keep.js`.",
      "",
      "### 2026-11-29 · quota filler notes",
      "<!-- entry:444444444444 -->",
      filler
    ].join("\n");

    const sessionsBody = [
      "# Topic: sessions",
      "",
      "## Auto-Distilled Entries",
      "",
      "### 2026-10-01 · 3 file(s) updated",
      "<!-- entry:555555555555 -->",
      "- **Context**: trigger=handoff | conv=abcd1234 | branch=feat/old-sprint",
      "- **Tasks**: 4/4 done"
    ].join("\n");

    const pitfallsPath = path.join(topicsDir, "pitfalls.md");
    const sessionsPath = path.join(topicsDir, "sessions.md");
    const indexPath = path.join(memDir, MEMORY_INDEX_FILENAME);
    fs.writeFileSync(pitfallsPath, formatMemoryFileWithHeader(pitfallsBody, { rev: 3, workspaceSlug: "repo" }), "utf8");
    fs.writeFileSync(sessionsPath, formatMemoryFileWithHeader(sessionsBody, { rev: 1, workspaceSlug: "repo" }), "utf8");
    fs.writeFileSync(indexPath, formatMemoryFileWithHeader("# Workspace Memory Index (`repo`)\n", { rev: 2, workspaceSlug: "repo" }), "utf8");

    const beforePitfalls = fs.readFileSync(pitfallsPath, "utf8");
    const beforeIndex = fs.readFileSync(indexPath, "utf8");

    const report = auditMemoryBank({
      workspaceDir: ws,
      cfg: { memoryBank: true, memoryDir: memDir, memoryMaxTopicBytes: 4096 },
      nowFn: () => Date.parse("2026-11-30T12:00:00Z")
    });

    assert.equal(report.ok, true);
    assert.equal(report.needsConsolidation, true);

    // 1. Quota pressure (>= 75% of 4096 B)
    const pitTopic = report.topics.find((t) => t.topic === "pitfalls");
    assert.ok(pitTopic);
    assert.equal(pitTopic.rev, 3);
    assert.equal(pitTopic.needsConsolidation, true);
    assert.ok(pitTopic.usagePct >= 75, `Expected usagePct >= 75, got ${pitTopic.usagePct}`);

    // 2. Stale paths: flags deleted-legacy.js, NOT keep.js / URL / command
    assert.equal(report.stalePaths.length, 1, JSON.stringify(report.stalePaths));
    assert.equal(report.stalePaths[0].path, "src/deleted-legacy.js");
    assert.equal(report.stalePaths[0].entryFp, "111111111111");

    // 3. Unanchored relative time terms
    assert.equal(report.relativeTimeHits.length, 1, JSON.stringify(report.relativeTimeHits));
    assert.equal(report.relativeTimeHits[0].entryFp, "111111111111");
    assert.ok(report.relativeTimeHits[0].matchedTerms.includes("下周"));
    assert.ok(report.relativeTimeHits[0].matchedTerms.includes("临时"));

    // 4. Near-duplicate cluster
    assert.ok(report.duplicateCandidates.length >= 1, JSON.stringify(report.duplicateCandidates));
    const dup = report.duplicateCandidates[0];
    assert.equal(dup.topic, "pitfalls");
    assert.ok(dup.similarity >= 0.55);
    assert.deepEqual(
      [dup.entryA.fp, dup.entryB.fp].sort(),
      ["222222222222", "333333333333"]
    );

    // 5. Dated milestone > 30 days old
    assert.equal(report.datedCandidates.length, 1, JSON.stringify(report.datedCandidates));
    assert.equal(report.datedCandidates[0].topic, "sessions");
    assert.equal(report.datedCandidates[0].entryFp, "555555555555");
    assert.ok(report.datedCandidates[0].ageDays >= 59);

    // Zero file modifications
    assert.equal(fs.readFileSync(pitfallsPath, "utf8"), beforePitfalls);
    assert.equal(fs.readFileSync(indexPath, "utf8"), beforeIndex);
  } finally {
    rmSafe(tmp);
  }
});

test("v1.11-MR-2: applyConsolidatedMemory enforces CAS, mandatory secret redaction, budget, topic retirement, MEMORY.md rebuild, and FTS5 sync", () => {
  const tmp = makeTmpDir("agy-mem-apply-");
  const ws = path.join(tmp, "repo");
  const memDir = path.join(tmp, "mem");
  const topicsDir = path.join(memDir, "topics");
  const dbPath = path.join(tmp, "context.db");
  fs.mkdirSync(ws, { recursive: true });
  fs.mkdirSync(topicsDir, { recursive: true });

  const store = new ContextModeStore({ dbPath });
  try {
    const pitfallsPath = path.join(topicsDir, "pitfalls.md");
    const obsoletePath = path.join(topicsDir, "old-sprint.md");
    fs.writeFileSync(
      pitfallsPath,
      formatMemoryFileWithHeader("# Topic: pitfalls\n\n- Old noisy note\n", { rev: 2, workspaceSlug: "repo" }),
      "utf8"
    );
    fs.writeFileSync(
      obsoletePath,
      formatMemoryFileWithHeader("# Topic: old-sprint\n\n- Completed one-off sprint token RETIRE_ME_SENTINEL\n", {
        rev: 1,
        workspaceSlug: "repo"
      }),
      "utf8"
    );

    const cfg = { memoryBank: true, memoryDir: memDir, memoryMaxTopicBytes: 8192 };

    // 1. Stale expectedRev must trigger CAS conflict and leave disk untouched
    const conflictRes = applyConsolidatedMemory({
      workspaceDir: ws,
      topic: "pitfalls",
      content: "# Topic: pitfalls\n\n- Should not overwrite\n",
      expectedRev: 1,
      retireTopics: ["old-sprint"],
      store,
      cfg
    });
    assert.equal(conflictRes.ok, false);
    assert.equal(conflictRes.conflict, true);
    assert.equal(conflictRes.reason, "cas_revision_mismatch");
    assert.equal(conflictRes.actualRev, 2);
    assert.equal(fs.existsSync(obsoletePath), true, "Retired topic must not be deleted on CAS conflict");
    assert.match(fs.readFileSync(pitfallsPath, "utf8"), /Old noisy note/);

    // 2. Invalid slug & over-budget rejection
    const badSlug = applyConsolidatedMemory({
      workspaceDir: ws,
      topic: "../escape",
      content: "# Bad\n",
      expectedRev: 0,
      cfg
    });
    assert.equal(badSlug.ok, false);
    assert.equal(badSlug.reason, "invalid_topic_slug");

    const overBudget = applyConsolidatedMemory({
      workspaceDir: ws,
      topic: "pitfalls",
      content: "x".repeat(9000),
      expectedRev: 2,
      cfg
    });
    assert.equal(overBudget.ok, false);
    assert.equal(overBudget.reason, "topic_exceeds_budget");

    // 3. Valid CAS write with embedded secrets + topic retirement + FTS5 sync
    const fakeKey = "sk-ant-api03-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
    const fakeGh = "ghp_9876543210zyxwvutsrqponmlkjihgfedcba9876";
    const okRes = applyConsolidatedMemory({
      workspaceDir: ws,
      topic: "pitfalls",
      content: [
        "# Topic: pitfalls",
        "",
        "### 2026-11-30 · Consolidated WAL Lock Rule",
        "<!-- entry:abcdef123456 -->",
        `- Keep UNIQUE_CONSOLIDATED_ANCHOR_9921 and redact ${fakeKey} and ${fakeGh} before disk write.`
      ].join("\n"),
      expectedRev: 2,
      retireTopics: ["old-sprint"],
      store,
      cfg
    });

    assert.equal(okRes.ok, true, JSON.stringify(okRes));
    assert.equal(okRes.rev, 3);
    assert.ok(okRes.redactedCount >= 2);
    assert.deepEqual(okRes.retiredTopics, ["old-sprint"]);
    assert.equal(fs.existsSync(obsoletePath), false);
    assert.equal(okRes.ftsSync?.ok, true);

    const diskPitfalls = fs.readFileSync(pitfallsPath, "utf8");
    assert.match(diskPitfalls, /<!-- agy-dart-memory rev:3 /);
    assert.equal(diskPitfalls.includes(fakeKey), false);
    assert.equal(diskPitfalls.includes(fakeGh), false);
    assert.match(diskPitfalls, /\[REDACTED:ANTHROPIC_KEY\]/);
    assert.match(diskPitfalls, /\[REDACTED:GITHUB_TOKEN\]/);

    const indexMd = fs.readFileSync(path.join(memDir, MEMORY_INDEX_FILENAME), "utf8");
    assert.match(indexMd, /\[pitfalls\]\(topics\/pitfalls\.md\)/);
    assert.equal(indexMd.includes("old-sprint"), false);
    for (const line of indexMd.split(/\r?\n/)) {
      if (line.startsWith("- [")) {
        assert.ok(line.length <= 150, `Index hook line exceeds 150 chars (${line.length}): ${line}`);
      }
    }

    // FTS5 indexed new consolidated text and purged retired topic + raw secret
    const hits = store.search({
      queries: ["UNIQUE_CONSOLIDATED_ANCHOR_9921"],
      worktree: ws,
      scope: "worktree",
      limit: 5,
      includeMemory: true
    });
    assert.ok(hits.returned >= 1, "Consolidated memory must be searchable in FTS5");
    assert.equal(
      store.search({ queries: ["RETIRE_ME_SENTINEL"], worktree: ws, scope: "worktree", limit: 5, includeMemory: true }).returned,
      0
    );
    assert.equal(
      store.search({ queries: [fakeKey], worktree: ws, scope: "worktree", limit: 5, includeMemory: true }).returned,
      0
    );
  } finally {
    try {
      store.close();
    } catch {}
    rmSafe(tmp);
  }
});

test("v1.11-MR-3: auditRetro isolates USER_INPUT corrections, tracks hot files & recurring errors, redacts secrets, enforces <=6KB cap & compliant offline HTML", () => {
  const tmp = makeTmpDir("agy-retro-audit-");
  const brainRoot = path.join(tmp, "brain");
  const ws = path.join(tmp, "demo-app");
  const memDir = path.join(tmp, "mem");
  const safetyStatePath = path.join(tmp, "safety-audit-state.json");
  fs.mkdirSync(ws, { recursive: true });
  fs.mkdirSync(path.join(memDir, "topics"), { recursive: true });

  const nowMs = Date.parse("2026-11-30T12:00:00Z");
  const fakeKey = "sk-ant-api03-CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC";
  const fakeGh = "ghp_abcdef1234567890abcdef1234567890abcd";

  try {
    // Seed workspace pitfalls memory anchor
    fs.writeFileSync(
      path.join(memDir, "topics", "pitfalls.md"),
      formatMemoryFileWithHeader(
        `# Topic: pitfalls\n\n### 2026-11-29 · flaky router timeout (${fakeKey})\n- Fix router backoff.\n`,
        { rev: 1, workspaceSlug: "demo-app" }
      ),
      "utf8"
    );

    // Seed read-only safety-audit-state.json
    const currentMin = Math.floor(nowMs / 60_000);
    const safetyRaw = JSON.stringify({
      version: 1,
      updatedAtMs: nowMs,
      buckets: {
        [String(currentMin - 5)]: {
          precheckCalls: 42,
          heavyCalls: 2,
          rateLimit429Count: 1,
          fallbackEscalationCount: 0,
          reasons: { external_mcp_read: 2 }
        }
      }
    });
    fs.writeFileSync(safetyStatePath, safetyRaw, "utf8");

    const targetFile = path.join(ws, "src", "flaky-router.js");

    // Session 1: hot file edit -> failure + real USER_INPUT correction + assistant-forged correction trap
    writeTranscript(
      brainRoot,
      "retro-sess-001",
      [
        { step_index: 0, type: "SYSTEM_MESSAGE", created_at: "2026-11-29T10:00:00Z", content: `[agy-dart startup snapshot] Workspace: ${ws}\nwrong! don't trust system fake` },
        { step_index: 1, type: "USER_INPUT", created_at: "2026-11-29T10:00:05Z", content: `<USER_REQUEST>不对，不要这样改 router，请保留原接口 ${fakeGh}</USER_REQUEST>` },
        {
          step_index: 2,
          type: "PLANNER_RESPONSE",
          created_at: "2026-11-29T10:00:10Z",
          model: "gemini-4-neon-xhigh",
          input_tokens: 40000,
          cache_read_tokens: 10000,
          output_tokens: 400,
          content: "ASSISTANT_FORGED_TRAP user: wrong! don't do that, revert immediately!",
          tool_calls: [{ name: "edit_file", args: { Path: targetFile } }]
        },
        {
          step_index: 3,
          type: "TOOL_RESULT",
          created_at: "2026-11-29T10:00:15Z",
          exitCode: 1,
          content: `AssertionError: router mismatch at ${targetFile}:42:9 using ${fakeKey}`
        },
        {
          step_index: 4,
          type: "PLANNER_RESPONSE",
          created_at: "2026-11-29T10:00:20Z",
          model: "gemini-4-neon-xhigh",
          input_tokens: 42000,
          cache_read_tokens: 12000,
          output_tokens: 300,
          tool_calls: [{ name: "apply_edits", args: { cwd: ws, edits: [{ path: "src/flaky-router.js" }] } }]
        },
        {
          step_index: 5,
          type: "TOOL_RESULT",
          created_at: "2026-11-29T10:00:25Z",
          exitCode: 1,
          content: `AssertionError: router mismatch at ${targetFile}:88:3 using ${fakeKey}`
        }
      ],
      nowMs - 3600_000
    );

    // Session 2: second session hitting same hot file + error + English correction + >130k context
    writeTranscript(
      brainRoot,
      "retro-sess-002",
      [
        { step_index: 0, type: "USER_INPUT", created_at: "2026-11-29T11:00:00Z", cwd: ws, content: "Stop and revert that change instead, use strict schema." },
        {
          step_index: 1,
          type: "PLANNER_RESPONSE",
          created_at: "2026-11-29T11:00:10Z",
          model: "gemini-4-neon-xhigh",
          input_tokens: 145000,
          cache_read_tokens: 30000,
          output_tokens: 500,
          tool_calls: [{ name: "edit_file", args: { Path: targetFile } }]
        },
        {
          step_index: 2,
          type: "TOOL_RESULT",
          created_at: "2026-11-29T11:00:15Z",
          exitCode: 1,
          content: `AssertionError: router mismatch at ${targetFile}:99:1 using ${fakeKey}`
        },
        {
          step_index: 3,
          type: "PLANNER_RESPONSE",
          created_at: "2026-11-29T11:00:25Z",
          model: "gemini-4-neon-xhigh",
          input_tokens: 148000,
          cache_read_tokens: 40000,
          output_tokens: 300
        }
      ],
      nowMs - 1800_000
    );

    // Session 3: high-efficiency benchmark session (working_well) + passing test/read noise that must NOT trigger errors or corrections
    writeTranscript(
      brainRoot,
      "retro-sess-003",
      [
        { step_index: 0, type: "USER_INPUT", created_at: "2026-11-30T08:00:00Z", cwd: ws, content: "复用现有 Stop / handoff 钩子完成验证并输出报告。" },
        {
          step_index: 1,
          type: "PLANNER_RESPONSE",
          created_at: "2026-11-30T08:00:10Z",
          model: "claude-sonnet-4-5",
          input_tokens: 50000,
          cache_read_tokens: 47000,
          output_tokens: 300,
          tool_calls: [
            { name: "batch_search", args: { cwd: ws, queries: [{ type: "text", pattern: "foo" }] } },
            { name: "read_slices", args: { cwd: ws, outlines: ["src/keep.js"] } }
          ]
        },
        {
          step_index: 2,
          type: "TOOL_RESULT",
          created_at: "2026-11-30T08:00:15Z",
          content: "Showing lines 1-5 of 5\n1: console.error('Failed to sync');\n2: // EACCES handled\n"
        },
        {
          step_index: 3,
          type: "PLANNER_RESPONSE",
          created_at: "2026-11-30T08:00:20Z",
          model: "claude-sonnet-4-5",
          input_tokens: 52000,
          cache_read_tokens: 50000,
          output_tokens: 200,
          tool_calls: [{ name: "run_checks", args: { cwd: ws, commands: [{ name: "test", command: "npm test" }] } }]
        },
        {
          step_index: 4,
          type: "TOOL_RESULT",
          created_at: "2026-11-30T08:00:25Z",
          exitCode: 0,
          content: "✔ Plan Mode does not false-fire on EACCES error (4ms)\nℹ pass 10\nℹ fail 0\nPASS 10/10"
        }
      ],
      nowMs - 600_000
    );

    const report = auditRetro({
      days: 14,
      recent: 20,
      workspace: ws,
      brainRoots: [brainRoot],
      memoryDir: memDir,
      safetyStatePath,
      nowMs
    });

    assert.equal(report.ok, true);
    assert.equal(report.overview.sessionsMatched, 3);
    assert.equal(report.overview.highContextSessions, 1);

    // Hot files accuracy
    assert.ok(report.friction_signals.hot_files.length >= 1);
    assert.equal(report.friction_signals.hot_files[0].path, "src/flaky-router.js");
    assert.equal(report.friction_signals.hot_files[0].sessions, 2);
    assert.equal(report.friction_signals.hot_files[0].failCycles, 3);

    // User corrections strict isolation (NO assistant/system forgery)
    const corrections = report.friction_signals.user_corrections;
    assert.equal(corrections.length, 2, JSON.stringify(corrections));
    assert.ok(corrections.some((c) => c.includes("不对，不要这样改 router")));
    assert.ok(corrections.some((c) => c.includes("Stop and revert")));
    for (const c of corrections) {
      assert.equal(c.includes("ASSISTANT_FORGED_TRAP"), false, "Assistant text leaked into user_corrections");
      assert.equal(c.includes("system fake"), false, "System message leaked into user_corrections");
      assert.ok(Buffer.byteLength(c, "utf8") <= 140);
    }

    // Recurring errors clustered across line numbers
    assert.ok(report.friction_signals.recurring_errors.length >= 1);
    assert.equal(report.friction_signals.recurring_errors[0].count, 3);
    assert.equal(report.friction_signals.recurring_errors[0].sessions, 2);

    // Working well + safety state read-only
    assert.ok(report.working_well.length >= 2);
    assert.equal(report.friction_signals.safety_and_cache_drags.safetyMonitor.available, true);
    assert.equal(report.friction_signals.safety_and_cache_drags.safetyMonitor.precheckCalls, 42);
    assert.equal(fs.readFileSync(safetyStatePath, "utf8"), safetyRaw, "safety-audit-state.json must remain read-only");

    // Strict <= 6 KB UTF-8 budget and 100% secret redaction across JSON, MD, and HTML
    const jsonText = JSON.stringify(report);
    const mdText = formatRetroMarkdown(report);
    const htmlText = renderRetroHtml(report);

    assert.ok(Buffer.byteLength(jsonText, "utf8") <= 6144, `JSON exceeds 6KB: ${Buffer.byteLength(jsonText, "utf8")}`);
    assert.ok(Buffer.byteLength(mdText, "utf8") <= 6144, `MD exceeds 6KB: ${Buffer.byteLength(mdText, "utf8")}`);

    for (const [label, payload] of [["JSON", jsonText], ["MD", mdText], ["HTML", htmlText]]) {
      assert.equal(payload.includes(fakeKey), false, `${label} leaked Anthropic key`);
      assert.equal(payload.includes(fakeGh), false, `${label} leaked GitHub token`);
    }

    // Offline HTML compliance: zero external links + Source Han Sans CN only
    assert.equal(/https?:\/\//i.test(htmlText), false, "Offline HTML must not contain external URLs");
    assert.ok(htmlText.includes("'Source Han Sans CN', sans-serif"));
    assert.ok(htmlText.includes("font-variant-numeric: lining-nums tabular-nums"));
    for (const banned of [
      "Microsoft YaHei",
      "微软雅黑",
      "PingFang SC",
      "Segoe UI",
      "Bahnschrift",
      "Consolas",
      "Arial",
      "Helvetica",
      "SimSun",
      "SimHei"
    ]) {
      assert.equal(htmlText.includes(banned), false, `Offline HTML must not declare banned font: ${banned}`);
    }
  } finally {
    rmSafe(tmp);
  }
});

test("v1.11-MR-4: bin/agy-dart.mjs dispatches memory status|audit|apply and audit retro --html end-to-end", () => {
  const tmp = makeTmpDir("agy-cli-mr-");
  const ws = path.join(tmp, "proj");
  const memDir = path.join(tmp, "mem");
  const brainRoot = path.join(tmp, "brain");
  const draftPath = path.join(tmp, "draft.md");
  const htmlOut = path.join(tmp, "retro.html");
  fs.mkdirSync(ws, { recursive: true });
  fs.mkdirSync(brainRoot, { recursive: true });

  try {
    // 1. --help mentions memory
    const helpRes = spawnSync(process.execPath, [BIN, "--help"], { encoding: "utf8", timeout: 8000, windowsHide: true });
    assert.equal(helpRes.status, 0, helpRes.stderr);
    assert.ok(helpRes.stdout.includes("memory"), helpRes.stdout);

    // 2. memory audit --json on empty memory dir
    const audit1 = spawnSync(
      process.execPath,
      [BIN, "memory", "audit", "--workspace", ws, "--memory-dir", memDir, "--json"],
      { encoding: "utf8", timeout: 8000, windowsHide: true }
    );
    assert.equal(audit1.status, 0, audit1.stderr);
    const parsedAudit1 = JSON.parse(audit1.stdout);
    assert.equal(parsedAudit1.ok, true);
    assert.equal(parsedAudit1.needsConsolidation, false);

    // 3. memory apply rev:0 -> creates rev:1, then stale rev:0 -> exit code 2 (CAS conflict)
    fs.writeFileSync(draftPath, "# Topic: decisions\n\n### 2026-11-30 · CLI Test\n- Durable rule.\n", "utf8");
    const applyOk = spawnSync(
      process.execPath,
      [BIN, "memory", "apply", "--workspace", ws, "--memory-dir", memDir, "--topic", "decisions", "--rev", "0", "--file", draftPath, "--no-fts", "--json"],
      { encoding: "utf8", timeout: 8000, windowsHide: true }
    );
    assert.equal(applyOk.status, 0, applyOk.stderr);
    const parsedApply = JSON.parse(applyOk.stdout);
    assert.equal(parsedApply.ok, true);
    assert.equal(parsedApply.rev, 1);

    const applyConflict = spawnSync(
      process.execPath,
      [BIN, "memory", "apply", "--workspace", ws, "--memory-dir", memDir, "--topic", "decisions", "--rev", "0", "--file", draftPath, "--no-fts", "--json"],
      { encoding: "utf8", timeout: 8000, windowsHide: true }
    );
    assert.equal(applyConflict.status, 2, applyConflict.stderr);
    assert.equal(JSON.parse(applyConflict.stdout).conflict, true);

    // 4. audit retro --brain-root ... --html <out> --json
    writeTranscript(brainRoot, "cli-retro-1", [
      { step_index: 0, type: "USER_INPUT", created_at: new Date().toISOString(), cwd: ws, content: "Don't change the public API." },
      { step_index: 1, type: "PLANNER_RESPONSE", created_at: new Date().toISOString(), model: "gemini-4-neon-xhigh", input_tokens: 20000, cache_read_tokens: 18000, output_tokens: 200 }
    ]);
    const retroRes = spawnSync(
      process.execPath,
      [BIN, "audit", "retro", "--brain-root", brainRoot, "--days", "14", "--recent", "10", "--html", htmlOut, "--json"],
      { encoding: "utf8", timeout: 10000, windowsHide: true }
    );
    assert.equal(retroRes.status, 0, retroRes.stderr);
    const parsedRetro = JSON.parse(retroRes.stdout);
    assert.equal(parsedRetro.ok, true);
    assert.equal(parsedRetro.overview.sessionsMatched, 1);
    assert.equal(fs.existsSync(htmlOut), true);
    const html = fs.readFileSync(htmlOut, "utf8");
    assert.ok(html.includes("'Source Han Sans CN', sans-serif"));
    assert.equal(/https?:\/\//i.test(html), false);
  } finally {
    rmSafe(tmp);
  }
});

test("v1.11-MR-5: audit regressions — workspace parent isolation, empty --flag= rejection, zero-side-effect CAS failure, long topic hook integrity, read-guard non-blame, sensitive --html guard & heavy CJK 6KB cap", () => {
  const tmp = makeTmpDir("agy-mr-regressions-");
  const parentWs = path.join(tmp, "work");
  const childRepoA = path.join(parentWs, "repo-a");
  const childRepoB = path.join(parentWs, "repo-b");
  const brainRoot = path.join(tmp, "brain");
  const uninitMemDir = path.join(tmp, "never-created-mem");
  const longTopicMemDir = path.join(tmp, "long-topic-mem");
  const draftPath = path.join(tmp, "draft.md");
  fs.mkdirSync(childRepoA, { recursive: true });
  fs.mkdirSync(childRepoB, { recursive: true });
  fs.mkdirSync(brainRoot, { recursive: true });
  fs.writeFileSync(draftPath, "# Topic\n\n- Durable rule.\n", "utf8");

  const nowMs = Date.parse("2026-11-30T18:00:00Z");

  try {
    // 1. Failed CAS on uninitialized memoryDir must NOT create directories on disk
    const casMiss = applyConsolidatedMemory({
      workspaceDir: childRepoA,
      topic: "pitfalls",
      content: "# Topic: pitfalls\n\n- Content\n",
      expectedRev: 2,
      memoryDir: uninitMemDir
    });
    assert.equal(casMiss.ok, false);
    assert.equal(casMiss.conflict, true);
    assert.equal(fs.existsSync(uninitMemDir), false, "Failed CAS must leave zero directories on disk");

    // 2. 48-char long topic slug keeps MEMORY.md hook <= 150 chars with intact link & closing paren
    const slug48 = "a".repeat(48);
    const longRes = applyConsolidatedMemory({
      workspaceDir: childRepoA,
      topic: slug48,
      content: `# Topic: ${slug48}\n\n### 2026-11-30 · Long Slug Note\n- Works cleanly.\n`,
      expectedRev: 0,
      memoryDir: longTopicMemDir
    });
    assert.equal(longRes.ok, true, JSON.stringify(longRes));
    const longIndex = fs.readFileSync(path.join(longTopicMemDir, MEMORY_INDEX_FILENAME), "utf8");
    const hookLine = longIndex.split(/\r?\n/).find((l) => l.startsWith(`- [${slug48}]`));
    assert.ok(hookLine, `Missing hook line for ${slug48}`);
    assert.ok(hookLine.length <= 150, `Hook line exceeded 150 chars: ${hookLine.length}`);
    assert.ok(hookLine.endsWith(")"), `Hook line truncated before closing paren: ${hookLine}`);

    // 3. Empty inline --flag= values must be rejected (never silently parsed as 0 or cwd)
    const badRev = spawnSync(
      process.execPath,
      [BIN, "memory", "apply", "--workspace", childRepoA, "--memory-dir", longTopicMemDir, "--topic", "decisions", "--rev=", "--file", draftPath, "--no-fts"],
      { encoding: "utf8", timeout: 8000, windowsHide: true }
    );
    assert.notEqual(badRev.status, 0, "Empty --rev= must fail");

    const badDays = spawnSync(
      process.execPath,
      [BIN, "audit", "retro", "--brain-root", brainRoot, "--days="],
      { encoding: "utf8", timeout: 8000, windowsHide: true }
    );
    assert.notEqual(badDays.status, 0, "Empty --days= must fail");

    // 4. --html refusing sensitive path (.env)
    const sensitiveHtml = path.join(tmp, ".env");
    const badHtml = spawnSync(
      process.execPath,
      [BIN, "audit", "retro", "--brain-root", brainRoot, "--html", sensitiveHtml],
      { encoding: "utf8", timeout: 8000, windowsHide: true }
    );
    assert.notEqual(badHtml.status, 0, "Sensitive --html target must be rejected");
    assert.equal(fs.existsSync(sensitiveHtml), false);

    // 5. --workspace <childRepoA> must NOT include sibling repo-b session whose parent workspace is parentWs
    writeTranscript(
      brainRoot,
      "sibling-repo-b",
      [
        { step_index: 0, type: "SYSTEM_MESSAGE", created_at: "2026-11-30T10:00:00Z", content: `[agy-dart startup snapshot] Workspace: ${parentWs}` },
        { step_index: 1, type: "USER_INPUT", created_at: "2026-11-30T10:00:05Z", content: "不对，不要这样改 repo-b 的代码！" },
        {
          step_index: 2,
          type: "PLANNER_RESPONSE",
          created_at: "2026-11-30T10:00:10Z",
          model: "gemini-4-neon-xhigh",
          input_tokens: 20000,
          cache_read_tokens: 18000,
          output_tokens: 200,
          tool_calls: [{ name: "edit_file", args: { Path: path.join(childRepoB, "index.js") } }]
        }
      ],
      nowMs - 1000
    );

    // Session touching childRepoA with a read-guard soft block (must NOT blame edited file as hot_file) + duplicate error text in same step
    writeTranscript(
      brainRoot,
      "child-repo-a-session",
      [
        { step_index: 0, type: "SYSTEM_MESSAGE", created_at: "2026-11-30T11:00:00Z", content: `[agy-dart startup snapshot] Workspace: ${parentWs}` },
        { step_index: 1, type: "USER_INPUT", created_at: "2026-11-30T11:00:05Z", content: "请修复 repo-a 逻辑。" },
        {
          step_index: 2,
          type: "PLANNER_RESPONSE",
          created_at: "2026-11-30T11:00:10Z",
          model: "gemini-4-neon-xhigh",
          input_tokens: 25000,
          cache_read_tokens: 22000,
          output_tokens: 200,
          tool_calls: [{ name: "edit_file", args: { Path: path.join(childRepoA, "clean.js") } }]
        },
        {
          step_index: 3,
          type: "TOOL_RESULT",
          created_at: "2026-11-30T11:00:12Z",
          error: "Encountered error in tool execution: tool call denied by pre-tool hook: [agy-dart protection] File is 60 KB",
          content: "tool call denied by pre-tool hook: [agy-dart protection] File is 60 KB"
        }
      ],
      nowMs - 500
    );

    const filtered = auditRetro({
      days: 14,
      recent: 10,
      workspace: childRepoA,
      brainRoots: [brainRoot],
      nowMs
    });
    assert.equal(filtered.overview.sessionsMatched, 1, "Only child-repo-a session should match --workspace childRepoA");
    assert.equal(filtered.friction_signals.user_corrections.length, 0, "Sibling repo-b correction must not leak into repo-a filter");
    assert.equal(filtered.friction_signals.hot_files.length, 0, "Read-guard soft denial must not blame clean.js in hot_files");
    assert.equal(filtered.friction_signals.recurring_errors.length, 1, "Duplicate error lines in one step must collapse to 1 signature");
    assert.equal(filtered.friction_signals.recurring_errors[0].count, 1);

    // 6. Heavy CJK payload stays strictly <= 6144 bytes in both JSON & MD while preserving Stage B prompt & clean lines
    const heavyBrain = path.join(tmp, "heavy-brain");
    fs.mkdirSync(heavyBrain, { recursive: true });
    for (let s = 0; s < 14; s++) {
      writeTranscript(
        heavyBrain,
        `heavy-cjk-${s}`,
        [
          {
            step_index: 0,
            type: "USER_INPUT",
            created_at: "2026-11-30T12:00:00Z",
            cwd: path.join(parentWs, `中文模块项目名称很长很长-${s}`),
            content: `不对，不要这样修改第${s}号模块的持久化锁和缓存边界逻辑，请回滚并保留原有接口定义和注释说明`
          },
          {
            step_index: 1,
            type: "PLANNER_RESPONSE",
            created_at: "2026-11-30T12:00:10Z",
            model: `gemini-4-neon-xhigh-profile-${s}`,
            input_tokens: 50000,
            cache_read_tokens: 45000,
            output_tokens: 200,
            tool_calls: [{ name: "edit_file", args: { Path: path.join(childRepoA, `src/中文路径模块_${s}_很长文件名.js`) } }]
          },
          {
            step_index: 2,
            type: "TOOL_RESULT",
            created_at: "2026-11-30T12:00:15Z",
            exitCode: 1,
            content: `AssertionError: 第${s}号中文校验失败导致上下文截断异常测试信息很长很长`
          }
        ],
        nowMs - s * 1000
      );
    }
    const heavyReport = auditRetro({ days: 14, recent: 20, brainRoots: [heavyBrain], nowMs });
    const heavyJsonBytes = Buffer.byteLength(JSON.stringify(heavyReport), "utf8");
    const heavyMd = formatRetroMarkdown(heavyReport);
    const heavyMdBytes = Buffer.byteLength(heavyMd, "utf8");
    assert.ok(heavyJsonBytes <= 6144, `Heavy CJK JSON exceeded 6KB: ${heavyJsonBytes}`);
    assert.ok(heavyMdBytes <= 6144, `Heavy CJK MD exceeded 6KB: ${heavyMdBytes}`);
    assert.ok(heavyMd.includes("## Stage B Synthesis Prompt"), "Stage B prompt skeleton must survive trimming intact");
    for (const line of heavyMd.split("\n")) {
      const backticks = (line.match(/`/g) || []).length;
      assert.equal(backticks % 2, 0, `Unclosed inline backtick found after trimming: ${line}`);
    }
  } finally {
    rmSafe(tmp);
  }
});
