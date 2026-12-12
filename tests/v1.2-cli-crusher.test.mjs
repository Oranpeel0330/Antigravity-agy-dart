import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { isJsonLike, smartCrushJson } from "../context/lib/json-crusher.js";
import { ContextModeStore } from "../context/lib/store.js";
import { createTools } from "../context/lib/tools.js";
import {
  applyFilterRule,
  hasUnsafeShellSyntax,
  isSafeRegex,
  loadProjectFilterRules,
  matchFilterRule,
  parseGitSubcommand,
  unwrapSafeCompoundCommand
} from "../hooks/filter-rules.mjs";
import { evaluatePreToolPayload, inspectCommand } from "../hooks/pre-tool-use.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("SmartCrusher: large JSON arrays extract schema + head + tail + prioritized anomalies with original indices", () => {
  const rows = [];
  for (let i = 0; i < 220; i++) {
    rows.push({
      id: i,
      userId: `usr_${String(i).padStart(4, "0")}`,
      endpoint: "/api/v2/orders",
      status: 200,
      ok: true,
      error: null,
      latencyMs: 12 + (i % 30),
      note: `normal_record_${i}_${"payload".repeat(12)}`
    });
  }
  // Inject distinct anomaly types in the middle of the array
  rows[42].status = 503;
  rows[42].note = "upstream gateway timeout";
  rows[88].ok = false;
  rows[88].error = "PAYMENT_DECLINED";
  rows[137].note = "Unhandled fatal exception in worker pool";
  rows[175].userId = null; // unexpected null in non-nullable field (219/220 non-null)
  delete rows[190].latencyMs; // test missing count in schema

  const rawJson = JSON.stringify(rows);
  const rawBytes = Buffer.byteLength(rawJson, "utf8");
  assert.ok(rawBytes > 30000, `Expected >30 KB input, got ${rawBytes}B`);
  assert.equal(isJsonLike(rawJson), true);

  const res = smartCrushJson(rawJson, {
    maxBytes: 7000,
    sourceId: "s_api_orders_1",
    headItems: 3,
    tailItems: 2,
    maxAnomalyItems: 5
  });

  assert.equal(res.crushed, true);
  assert.equal(res.format, "json");
  assert.equal(res.rawBytes, rawBytes);
  assert.equal(res.crushedBytes, Buffer.byteLength(res.text, "utf8"));
  assert.ok(res.crushedBytes <= 7000, `Expected <= 7000B, got ${res.crushedBytes}B`);

  const parsed = JSON.parse(res.text);
  assert.equal(parsed._crushed, true);
  assert.equal(parsed.totalItems, 220);
  assert.equal(parsed.head.length, 3);
  assert.equal(parsed.head[0].id, 0);
  assert.equal(parsed.tail.length, 2);
  assert.equal(parsed.tail[1].id, 219);
  assert.ok(parsed.hint.includes("s_api_orders_1"));

  // Schema summary checks (keys, inferred types, null/missing counts)
  assert.ok(parsed.schema.id.includes("number"));
  assert.ok(parsed.schema.userId.includes("null:1"));
  assert.ok(parsed.schema.latencyMs.includes("missing:1"));

  // Prioritized anomalies preserve original array indices and do NOT falsely flag normal `error: null` rows
  const anomIndices = parsed.anomalies.map((a) => a.index);
  assert.deepEqual(anomIndices, [42, 88, 137, 175]);
  assert.equal(res.stats.totalAnomalies, 4);
  assert.ok(parsed.anomalies.find((a) => a.index === 42).reason.includes("status=503"));
  assert.ok(parsed.anomalies.find((a) => a.index === 88).reason.includes("ok=false"));
  assert.ok(parsed.anomalies.find((a) => a.index === 175).reason.includes("unexpected_null(userId)"));
});

test("SmartCrusher: large nested objects, JSONL/NDJSON, CJK UTF-8 safety, and never inflating small JSON", () => {
  // 1. Small JSON MUST NOT be inflated
  const smallJson = JSON.stringify({ ok: true, count: 3, items: [1, 2, 3] });
  const smallRes = smartCrushJson(smallJson, { maxBytes: 7400 });
  assert.equal(smallRes.crushed, false);
  assert.equal(smallRes.format, "json");
  assert.equal(smallRes.text, smallJson);
  assert.equal(smallRes.crushedBytes, smallRes.rawBytes);

  // Non-JSON plain text returns false
  assert.equal(isJsonLike("plain text log line\nanother line"), false);
  assert.equal(isJsonLike('{"a":1}\n{"a":2}\n{"a":3}\n{"a":4}'), false, "< 5 JSONL lines must not trigger JSONL");

  // 2. Large nested object preserves top-level keys while crushing nested array & huge string
  const nestedObj = {
    requestId: "req-998877",
    region: "ap-northeast-1",
    meta: { page: 1, total: 150 },
    hugeTrace: "堆栈跟踪中文日志行_".repeat(2500),
    events: Array.from({ length: 150 }, (_, i) => ({
      seq: i,
      service: "checkout",
      status: i === 77 ? 500 : 200,
      msg: i === 77 ? "DB connection failed" : `事件处理完成_${i}_` + "中文内容".repeat(10)
    }))
  };
  const nestedRaw = JSON.stringify(nestedObj);
  const nestedRes = smartCrushJson(nestedRaw, { maxBytes: 5500, sourceId: "s_nested_1" });
  assert.equal(nestedRes.crushed, true);
  assert.ok(nestedRes.crushedBytes <= 5500);
  assert.ok(!nestedRes.text.includes("\uFFFD"), "Zero UTF-8 corruption on CJK text");

  const parsedNested = JSON.parse(nestedRes.text);
  assert.equal(parsedNested.requestId, "req-998877");
  assert.equal(parsedNested.region, "ap-northeast-1");
  assert.deepEqual(parsedNested.meta, { page: 1, total: 150 });
  assert.ok(parsedNested.hugeTrace.includes("[truncated,"));
  assert.equal(parsedNested.events._crushedArray, true);
  assert.equal(parsedNested.events.totalItems, 150);
  assert.ok(parsedNested.events.anomalies.some((a) => a.index === 77));
  assert.ok(parsedNested._crushed.hint.includes("s_nested_1"));

  // 3. JSONL / NDJSON (>= 5 valid JSON object lines)
  const jsonlLines = Array.from({ length: 180 }, (_, i) =>
    JSON.stringify({
      ts: `2026-11-20T10:00:${String(i % 60).padStart(2, "0")}Z`,
      level: i === 111 ? "fatal" : "info",
      pod: `api-${i % 4}`,
      msg: i === 111 ? "OOM fatal crash in worker" : `处理请求中文日志_${i}_${"数据".repeat(20)}`
    })
  ).join("\n");
  assert.equal(isJsonLike(jsonlLines), true);
  const jsonlRes = smartCrushJson(jsonlLines, { maxBytes: 4000, sourceId: "s_jsonl_1" });
  assert.equal(jsonlRes.crushed, true);
  assert.equal(jsonlRes.format, "jsonl");
  assert.ok(jsonlRes.crushedBytes <= 4000);
  assert.ok(!jsonlRes.text.includes("\uFFFD"));
  const parsedJsonl = JSON.parse(jsonlRes.text);
  assert.equal(parsedJsonl.format, "jsonl");
  assert.equal(parsedJsonl.totalItems, 180);
  assert.ok(parsedJsonl.anomalies.some((a) => a.index === 111));

  // 4. Extreme tight budget with pure CJK keys/values still obeys <= maxBytes without broken chars
  const cjkHeavy = JSON.stringify(
    Array.from({ length: 60 }, (_, i) => ({
      中文长字段名甲乙丙丁: `中文内容_${i}_` + "超长多字节字符测试".repeat(30)
    }))
  );
  const tightRes = smartCrushJson(cjkHeavy, { maxBytes: 420 });
  assert.equal(tightRes.crushed, true);
  assert.ok(Buffer.byteLength(tightRes.text, "utf8") <= 420);
  assert.ok(!tightRes.text.includes("\uFFFD"));
});

test("filter-rules: safe compound cd/2>&1 wrappers match while ALL forbidden/unsafe compounds still return null", () => {
  // Safe single leading cd + optional trailing 2>&1
  const m1 = matchFilterRule("cd subdir && npm test");
  assert.equal(m1?.rule.id, "test-runner");
  assert.equal(m1.effectiveCommand, "cd subdir && npm test");

  const m2 = matchFilterRule("pytest -v 2>&1");
  assert.equal(m2?.rule.id, "test-runner");
  assert.equal(m2.effectiveCommand, "pytest -v 2>&1");

  const m3 = matchFilterRule('cd /d "C:\\my repo\\packages\\api" && node --test a.test.mjs 2>&1');
  assert.equal(m3?.rule.id, "test-runner");
  assert.equal(m3.effectiveCommand, 'cd /d "C:\\my repo\\packages\\api" && node --test a.test.mjs 2>&1');

  // Unbounded git log wrapped in safe cd + 2>&1 preserves wrapper AND bounds inner git log
  const m4 = matchFilterRule("cd packages/web && git log 2>&1");
  assert.equal(m4?.rule.id, "git-log");
  assert.equal(m4.effectiveCommand, "cd packages/web && git log -n 30 2>&1");
  assert.ok(m4.note);

  // unwrapSafeCompoundCommand parses cleanly
  const uw = unwrapSafeCompoundCommand('cd /d "sub dir" && pytest -v 2>&1');
  assert.equal(uw?.cdPath, "sub dir");
  assert.equal(uw?.innerCommand, "pytest -v");
  assert.equal(uw?.hasStderrRedirect, true);

  // ALL v1.1 forbidden compounds and structured flags MUST STILL return null
  const mustReject = [
    "git status && git diff",
    "npm test | head -n 20",
    "pytest > out.txt",
    "git log; echo hi",
    "git status --porcelain",
    "git diff --stat",
    "vitest --watch",
    "npm test -- --json",
    "git log --format=%h",
    'node "hooks/cli-filter.mjs" --rule git-status --b64 abc',
    // Additional unsafe compound / injection attempts
    "cd subdir && npm test && echo done",
    "cd a && cd b && npm test",
    "cd subdir && npm test | head -n 10",
    "cd subdir && pytest > out.txt",
    "cd subdir; npm test",
    "cd subdir || npm test",
    "cd $(whoami) && npm test",
    "cd %TEMP% && npm test",
    "cd `pwd` && npm test",
    "cd - && npm test",
    "cd && npm test",
    "(cd subdir && npm test)",
    "pytest -v 2>&1 > out.txt",
    "pytest -v 2>&1 2>&1",
    "cd subdir && git status --porcelain",
    "cd subdir && npm test -- --json"
  ];
  for (const cmd of mustReject) {
    assert.equal(matchFilterRule(cmd), null, `Expected unsafe/skip command to return null: ${cmd}`);
  }
});

test("filter-rules: new built-in rules (gh, kubectl, terraform, playwright) + automatic SmartCrusher on large JSON/JSONL", () => {
  // 1. gh-cli
  assert.equal(matchFilterRule("gh pr view 123")?.rule.id, "gh-cli");
  assert.equal(matchFilterRule("gh pr diff 123")?.rule.id, "gh-cli");
  assert.equal(matchFilterRule("gh pr checks 123")?.rule.id, "gh-cli");
  assert.equal(matchFilterRule("gh run view 999")?.rule.id, "gh-cli");
  assert.equal(matchFilterRule("gh issue view 42")?.rule.id, "gh-cli");
  assert.equal(matchFilterRule("gh pr view 123 --json title"), null);
  assert.equal(matchFilterRule("gh pr checks 123 --watch"), null);
  assert.equal(matchFilterRule("gh pr view 123 --web"), null);

  // 2. kubectl (respecting SKIP_FLAGS_RE for -o json / -o yaml and -f/--follow)
  assert.equal(matchFilterRule("kubectl logs pod/api-1 --tail=500")?.rule.id, "kubectl");
  assert.equal(matchFilterRule("kubectl describe pod api-1")?.rule.id, "kubectl");
  assert.equal(matchFilterRule("kubectl get pods -n prod")?.rule.id, "kubectl");
  assert.equal(matchFilterRule("kubectl get pods -o json"), null);
  assert.equal(matchFilterRule("kubectl get pods -o yaml"), null);
  assert.equal(matchFilterRule("kubectl get pods -o=json"), null);
  assert.equal(matchFilterRule("kubectl get pods --output=yaml"), null);
  assert.equal(matchFilterRule("kubectl get pods -ojson"), null);
  assert.equal(matchFilterRule("kubectl get pods -oyaml"), null);
  assert.equal(matchFilterRule("kubectl logs -f pod/api-1"), null);
  assert.equal(matchFilterRule("kubectl logs --follow pod/api-1"), null);
  assert.equal(matchFilterRule("kubectl get pods -w"), null);

  // 3. terraform
  assert.equal(matchFilterRule("terraform plan")?.rule.id, "terraform");
  assert.equal(matchFilterRule("terraform apply -auto-approve")?.rule.id, "terraform");
  assert.equal(matchFilterRule("terraform validate")?.rule.id, "terraform");
  assert.equal(matchFilterRule("terraform validate -json"), null);

  const tfRaw = [
    ...Array.from({ length: 120 }, (_, i) => `aws_iam_role.role_${i}: Refreshing state... [id=role-${i}]`),
    "# aws_s3_bucket.logs will be updated in-place",
    "  ~ resource \"aws_s3_bucket\" \"logs\" {",
    "Plan: 0 to add, 1 to change, 0 to destroy."
  ].join("\n");
  const tfRes = applyFilterRule("terraform", tfRaw, "", 0);
  assert.equal(tfRes.wasFiltered, true);
  assert.ok(!tfRes.filteredText.includes("Refreshing state"));
  assert.ok(tfRes.filteredText.includes("Plan: 0 to add, 1 to change, 0 to destroy."));

  // 4. playwright
  assert.equal(matchFilterRule("playwright test")?.rule.id, "playwright");
  assert.equal(matchFilterRule("npx playwright test tests/login.spec.ts")?.rule.id, "playwright");
  assert.equal(matchFilterRule("cd e2e && npx playwright test 2>&1")?.rule.id, "playwright");
  assert.equal(matchFilterRule("npx playwright test --ui"), null);
  assert.equal(matchFilterRule("npx playwright test --reporter=json"), null);

  const pwPassRaw = [
    "Running 80 tests using 4 workers",
    ...Array.from({ length: 80 }, (_, i) => `  ✓  ${i + 1} [chromium] › auth.spec.ts:10:5 › case #${i} (120ms)`),
    "INFO freightlane=ZEPHYR",
    "  80 passed (9.2s)"
  ].join("\n");
  const pwPassRes = applyFilterRule("playwright", pwPassRaw, "", 0);
  assert.equal(pwPassRes.wasFiltered, true);
  assert.ok(pwPassRes.filteredText.includes("80 passed"));
  assert.ok(pwPassRes.filteredText.includes("INFO freightlane=ZEPHYR"));
  assert.ok(!pwPassRes.filteredText.includes("case #40"));

  // 5. applyFilterRule automatically runs SmartCrusher on large JSON/JSONL output instead of mid-JSON truncation
  const bigKubeJsonl = Array.from({ length: 150 }, (_, i) =>
    JSON.stringify({
      ts: `2026-11-20T12:00:${String(i % 60).padStart(2, "0")}Z`,
      pod: "billing-0",
      status: i === 66 ? 502 : 200,
      msg: i === 66 ? "upstream error 502 bad gateway" : `heartbeat ok #${i} ${"x".repeat(60)}`
    })
  ).join("\n");
  const kubeCrushed = applyFilterRule("kubectl", bigKubeJsonl, "", 0, { sourceId: "s_kube_1" });
  assert.equal(kubeCrushed.crushedJson, true);
  assert.equal(kubeCrushed.wasFiltered, true);
  assert.ok(kubeCrushed.filteredBytes <= 7900);
  assert.ok(kubeCrushed.filteredText.includes("json-crushed"));
  assert.ok(kubeCrushed.filteredText.includes("s_kube_1"));
  assert.ok(kubeCrushed.filteredText.includes("502"));
});

test("filter-rules: project .agy-dart/filters.json declarative rules (match/keep/drop/cache + malformed & ReDoS fail-open)", () => {
  // ReDoS safety checks
  assert.equal(isSafeRegex("^mycli\\s+run\\b"), true);
  assert.equal(isSafeRegex("ERROR|WARN|PASS|FAIL"), true);
  assert.equal(isSafeRegex("^(?:npx\\s+)?playwright\\s+test(?:\\s|$)"), true);
  assert.equal(isSafeRegex("(a+)+$"), false);
  assert.equal(isSafeRegex("(a?)+"), false);
  assert.equal(isSafeRegex("([a-zA-Z]+)*"), false);
  assert.equal(isSafeRegex("(a|aa)+"), false);
  assert.equal(isSafeRegex("(.*a){15}"), false);
  assert.equal(isSafeRegex("(\\w+\\s*)+"), false);
  assert.equal(isSafeRegex("(a)\\1+"), false);
  assert.equal(isSafeRegex("[unclosed"), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-projrules-"));
  const cfgDir = path.join(tmpDir, ".agy-dart");
  const cfgPath = path.join(cfgDir, "filters.json");
  fs.mkdirSync(cfgDir, { recursive: true });

  try {
    // 1. Valid rule + unsafe ReDoS rule + shell-unsafe id in same file: valid loads, unsafe skipped
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        rules: [
          {
            id: "my-rule",
            match: "^mycli\\s+run\\b",
            keep: "ERROR|WARN|PASS|FAIL",
            drop: "^debug:",
            maxLines: 20,
            preserveTailOnFail: true
          },
          {
            id: "evil-redos",
            match: "(a+)+$"
          },
          {
            id: "bad;whoami",
            match: "^safecli\\b"
          },
          {
            id: "bad-syntax",
            match: "[unclosed"
          }
        ]
      }),
      "utf8"
    );

    const loaded = loadProjectFilterRules(tmpDir);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].id, "custom:my-rule");

    // Matches direct AND safe compound wrapper
    const mDirect = matchFilterRule("mycli run --all", { cwd: tmpDir });
    assert.equal(mDirect?.rule.id, "custom:my-rule");
    const mCompound = matchFilterRule("cd sub && mycli run --all 2>&1", { cwd: tmpDir });
    assert.equal(mCompound?.rule.id, "custom:my-rule");
    assert.equal(mCompound.effectiveCommand, "cd sub && mycli run --all 2>&1");

    // Apply custom rule keep/drop filtering
    const sampleLogs = [
      ...Array.from({ length: 60 }, (_, i) => `debug: verbose trace step ${i} ${"z".repeat(40)}`),
      "WARN: slow query detected (420ms)",
      "ERROR: database write failed on shard 3",
      "FAIL: 1 suite failed"
    ].join("\n");
    const applied = applyFilterRule("custom:my-rule", sampleLogs, "", 1, { cwd: tmpDir });
    assert.equal(applied.wasFiltered, true);
    assert.ok(!applied.filteredText.includes("verbose trace step"));
    assert.ok(applied.filteredText.includes("WARN: slow query detected"));
    assert.ok(applied.filteredText.includes("ERROR: database write failed"));
    assert.ok(applied.filteredText.includes("FAIL: 1 suite failed"));

    // 2. Malformed JSON fails open (returns [])
    fs.writeFileSync(cfgPath, "{ not valid json", "utf8");
    const bump = Math.floor(Date.now() / 1000) + 5;
    fs.utimesSync(cfgPath, bump, bump);
    assert.deepEqual(loadProjectFilterRules(tmpDir), []);

    // 3. > 20 rules rejected fail-open
    const tooMany = Array.from({ length: 21 }, (_, i) => ({
      id: `r${i}`,
      match: `^tool${i}\\b`
    }));
    fs.writeFileSync(cfgPath, JSON.stringify({ rules: tooMany }), "utf8");
    fs.utimesSync(cfgPath, bump + 5, bump + 5);
    assert.deepEqual(loadProjectFilterRules(tmpDir), []);

    // 4. > 64 KB file rejected fail-open
    fs.writeFileSync(cfgPath, JSON.stringify({ rules: [{ id: "big", match: "^big\\b" }], pad: "x".repeat(70000) }), "utf8");
    fs.utimesSync(cfgPath, bump + 10, bump + 10);
    assert.deepEqual(loadProjectFilterRules(tmpDir), []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("filter-rules: successful builds keep the complete log when it fits the byte budget", () => {
  const log = [
    "warning: optional codec unavailable; using software decoding",
    "preparing assets",
    ...Array.from({ length: 31 }, (_, i) => `warning: unused asset icon-${i}`),
    "Build succeeded"
  ].join("\n");
  for (const raw of [log, log.padEnd(7900, " ")]) {
    const result = applyFilterRule("build-lint", raw, "", 0);
    assert.equal(result.filteredText, raw);
    assert.equal(result.wasFiltered, false);
  }
});

test("built-in command summaries retain short diagnostics and bounded evidence on success and failure", () => {
  const cases = [
    ["npm install", "added package", "installation complete"],
    ["docker build .", "#1 [4/8] build", "Successfully built image"],
    ["gh run view 123", "SUCCESS: job", "conclusion: done"],
    ["kubectl logs api", "Status: ready", "logs complete"],
    ["terraform plan", "# aws_s3_bucket.logs will be created", "Plan: 1 to add."],
    ["git log -n 150 --oneline", "abc123 change", "900000 oldest relevant commit"]
  ];
  for (const [command, progress, verdict] of cases) {
    const { id } = matchFilterRule(command).rule;
    const first = "WARNING: codec unavailable";
    const detail = "using the software decoder";
    const lines = Array.from({ length: 125 }, (_, i) => progress + " " + i);
    lines.splice(23, 0, first, detail);
    lines.push(verdict);
    const raw = lines.join("\n");
    for (const code of [0, 1]) {
      const res = applyFilterRule(id, raw, "", code, { command });
      for (const needle of [first, detail, verdict]) assert.ok(res.filteredText.includes(needle), command + ": " + needle);
    }
    if (id === "git-log") continue;
    const oversized = [lines[0], ...lines.map((line, i) => i === 23 || i === 24 ? line : line.padEnd(200, "x")), verdict].join("\n");
    const result = applyFilterRule(id, oversized, "", 0, { command, maxBytes: 1000, sourceId: "full-log" });
    for (const needle of [first, detail, verdict, "full-log"]) assert.ok(result.filteredText.includes(needle), command + ": " + needle);
    assert.ok(result.filteredBytes <= 1000);
  }
});

test("git diff and gh pr diff retain early and late changes and unprefixed git warnings", () => {
  for (const command of ["git diff -U10", "git diff", "gh pr diff 42"]) {
    const { id } = matchFilterRule(command).rule;
    const raw = [
      "diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -0,0 +1,201 @@",
      "+first change", ...Array.from({ length: 199 }, (_, i) => "+" + String(i).padEnd(75, "a")), "+last change"
    ].join("\n");
    const result = applyFilterRule(id, raw, "warning: skipped rename detection", 0, { command, maxBytes: 2000 });
    for (const needle of ["+first change", "+last change", "skipped rename detection", "omitted"]) {
      assert.ok(result.filteredText.includes(needle), command + ": " + needle);
    }
    assert.ok(result.filteredBytes <= 2000);
  }
});

test("success and failure diagnostics retain a timeout, fallback reason, and source location", () => {
  const timeout = "Downloading crates for Windows: DNS lookup timed out";
  const small = timeout + "\nBuild stopped";
  const budget = { maxBytes: 1100 };
  assert.equal(applyFilterRule("build-lint", small, "", 1, budget).filteredText, small);
  const progress = Array.from({ length: 220 }, (_, i) => "compiled asset " + String.fromCharCode(0x4e00 + i).repeat(20));
  const failed = applyFilterRule("build-lint", [...progress, timeout, ...progress, "Build stopped"].join("\n"), "", 1, budget);
  assert.ok(failed.filteredText.includes(timeout), failed.filteredText);
  assert.match(failed.filteredText, /Build stopped/);
  const evidence = ["Optional module failed to load; using fallback", "warning: old manifest detected", "    at src/manifest.ts:31"];
  const success = applyFilterRule("build-lint", [...progress, ...evidence, ...progress, "Build succeeded"].join("\n"), "", 0, budget);
  for (const line of [...evidence, "Build succeeded"]) assert.ok(success.filteredText.includes(line), line);
  assert.ok(success.filteredBytes <= budget.maxBytes);
  assert.ok(failed.filteredBytes <= budget.maxBytes);
});

test("git log keeps interleaved warnings without moving dates or subjects to another commit", () => {
  const raw = [
    "commit " + "a".repeat(40), "warning: cannot display notes", "Author: Alice <a@example.com>",
    "Date:  Thu Dec 3 12:00", "    First change", "", "    " + "x".repeat(9000),
    "commit " + "b".repeat(40), "Author: Bob <b@example.com>", "    Next change"
  ].join("\n");
  const result = applyFilterRule("git-log", raw, "", 0, { command: "git log -n 2" });
  assert.match(result.filteredText, /aaaaaaaa \[Thu Dec 3 12:00\] <Alice> First change\nwarning: cannot display notes\nbbbbbbbb <Bob> Next change/);
});

test("live CLI capture rejoins the overlapping UTF-8 windows once and indexes merged stderr once", t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "agy-capture-overlap-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.mkdirSync(path.join(cwd, ".agy-dart"));
  fs.writeFileSync(path.join(cwd, ".agy-dart", "filters.json"), JSON.stringify({
    rules: [{ id: "evidence", match: "^node emit", keep: "^EVIDENCE", maxLines: 10 }]
  }));
  fs.writeFileSync(path.join(cwd, "emit.cjs"), [
    'const cap = 2 * 1024 * 1024;',
    'const cross = "EVIDENCE boundary 雪🌱";',
    'const seen = "EVIDENCE before the boundary\\n";',
    'const before = cap - Buffer.byteLength(seen) - Buffer.byteLength("EVIDENCE boundary ") - 1;',
    'process.stderr.write("p".repeat(before - 1) + "\\n" + seen + cross + "\\n");',
    'if (process.argv[2] === "gap") process.stderr.write("padding\\n".repeat(16000));',
    'if (process.argv[2] === "no-tail") process.stderr.write("j".repeat(150000));',
    'process.stderr.write("EVIDENCE end\\n");'
  ].join("\n"));
  for (const mode of ["overlap", "gap", "no-tail"]) {
    const cmd = "node emit.cjs " + mode + " 2>&1";
    const res = spawnSync(process.execPath, [path.join(ROOT, "hooks", "cli-filter.mjs"),
      "--rule", "custom:evidence", "--b64", Buffer.from(cmd).toString("base64")], {
      cwd, encoding: "utf8", windowsHide: true,
      env: { ...process.env, HOME: cwd, USERPROFILE: cwd, AGY_DART_DB_PATH: path.join(cwd, mode + ".db") }
    });
    assert.equal(res.status, 0, res.stderr);
    const endCount = mode === "no-tail" ? 0 : 1;
    assert.equal((res.stdout.match(/EVIDENCE end/g) || []).length, endCount, res.stdout);
    assert.equal(res.stdout.match(/EVIDENCE before the boundary/g)?.length, 1, res.stdout);
    if (mode === "overlap") {
      assert.ok(res.stdout.includes("EVIDENCE boundary 雪🌱"), res.stdout);
      assert.doesNotMatch(res.stdout, /middle omitted|head\+tail output indexed/);
    } else if (mode === "gap") {
      assert.match(res.stdout, /head\+tail output indexed/);
    } else {
      assert.match(res.stdout, /capture incomplete.*partial output indexed/);
    }
    const store = new ContextModeStore({ dbPath: path.join(cwd, mode + ".db") });
    try {
      store.open();
      const records = store.db.prepare("SELECT body FROM chunks WHERE body LIKE '%EVIDENCE%' ORDER BY ord").all();
      const indexed = records.map(row => row.body).join("\n");
      assert.equal(indexed.match(/EVIDENCE before the boundary/g)?.length, 1, mode);
      assert.equal((indexed.match(/EVIDENCE end/g) || []).length, endCount, mode);
      if (mode === "overlap") assert.ok(indexed.includes("EVIDENCE boundary 雪🌱"));
    } finally {
      store.close();
    }
  }
});

test("filter-rules: oversized successful builds prioritize diagnostics and retain the outcome", () => {
  const warning = "warning: optional codec unavailable; using software decoding";
  const progress = Array.from({ length: 400 }, (_, i) => `compiled asset icon-${i}`);
  const raw = [warning, ...progress, "Build succeeded"].join("\n");
  const stderr = "warning: 未使用的图标";
  const options = { maxBytes: 1200, sourceId: "build-output" };
  const result = applyFilterRule("build-lint", raw, stderr, 0, options);
  for (const line of [warning, "Build succeeded", stderr, "build-output"]) {
    assert.ok(result.filteredText.includes(line), line);
  }

  const warnings = Array.from({ length: 100 }, (_, i) => `warning: ${String.fromCharCode(0x4e00 + i).repeat(9)}`);
  const overflow = applyFilterRule("build-lint", [warning, ...warnings, "Build succeeded"].join("\n"), "", 0, options);
  assert.ok(overflow.filteredText.includes(warning));
  assert.ok(overflow.filteredText.includes("Build succeeded"));
  assert.match(overflow.filteredText, /omitted/);
  assert.ok(overflow.filteredBytes <= options.maxBytes);
  assert.ok(!overflow.filteredText.includes("\uFFFD"));
});

test("filter-rules: a passing test keeps all business diagnostics that fit", () => {
  const diagnostics = [
    "INFO freightlane=ZEPHYR",
    "The regional warehouse handles this shipment.",
    ...Array.from({ length: 32 }, (_, i) => `The manifest includes parcel ${i}.`)
  ];
  const raw = ["TAP version 13", ...diagnostics, "ok 1 - routing", "# pass 1"].join("\n");
  const result = applyFilterRule("test-runner", raw, "", 0);
  for (const line of diagnostics) {
    assert.ok(result.filteredText.includes(line), `Missing diagnostic: ${line}`);
  }
  const nearLimit = raw.padEnd(7800, "x");
  assert.equal(applyFilterRule("test-runner", nearLimit, "", 0).filteredText, nearLimit);
});

test("filter-rules: a passing test keeps uncommon middle diagnostics among repetitive progress", () => {
  const progress = Array.from({ length: 600 }, (_, i) => `# Processing parcel ${i + 1} of 600`);
  const diagnostics = ["# INFO freightlane=ZEPHYR", "# The regional warehouse handles this shipment."];
  progress.splice(317, 0, ...diagnostics);
  const raw = ["TAP version 13", ...progress, "ok 1 - routing", "# pass 1"].join("\n");
  const maxBytes = 2000;
  const result = applyFilterRule("test-runner", raw, "", 0, { maxBytes });
  assert.ok(Buffer.byteLength(raw) > maxBytes);
  assert.ok(Buffer.byteLength(result.filteredText) <= maxBytes);
  for (const line of diagnostics) {
    assert.ok(result.filteredText.includes(line), `Missing middle diagnostic: ${line}`);
  }
  assert.ok(result.filteredText.includes("# pass 1"));
  assert.match(result.filteredText, /omitted|compacted|truncated|collapsed|hidden|filtered/i);
});

test("cli-filter.mjs live execution: cd <tmpSubdir> && node --test ... 2>&1 preserves exact pass/fail exit codes and project custom rules", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-v12-clilive-"));
  const subDir = path.join(tmpDir, "pkg sub");
  const tmpDb = path.join(tmpDir, "context.db");
  fs.mkdirSync(subDir, { recursive: true });

  fs.writeFileSync(
    path.join(subDir, "pass.test.mjs"),
    `import test from "node:test";
import assert from "node:assert/strict";
for (let i = 0; i < 50; i++) {
  test("sub pass #" + i + " " + "y".repeat(160), () => {
    if (i === 25) {
      console.error("STDERR_MARKER_SUB_25");
      console.log("INFO freightlane=ZEPHYR");
      console.log("The regional warehouse handles this shipment.");
    }
    assert.equal(2 + 2, 4);
  });
}\n`
  );

  fs.writeFileSync(
    path.join(subDir, "fail.test.mjs"),
    `import test from "node:test";
import assert from "node:assert/strict";
test("ok", () => assert.equal(1, 1));
test("sub broken", () => {
  console.error("STDERR_FAIL_DIAG_TOKEN");
  assert.equal("expected_sub_ok", "actual_sub_err");
});\n`
  );

  fs.writeFileSync(
    path.join(subDir, "exit42.mjs"),
    `console.log("debug: noisy line\\n".repeat(40) + "ERROR: custom exit 42 failure"); process.exit(42);\n`
  );

  // Add project-level custom rule in workspace root tmpDir
  fs.mkdirSync(path.join(tmpDir, ".agy-dart"), { recursive: true });
  fs.writeFileSync(
    path.join(tmpDir, ".agy-dart", "filters.json"),
    JSON.stringify({
      rules: [
        {
          id: "exit42-rule",
          match: "^node\\s+exit42\\.mjs\\b",
          keep: "ERROR|WARN|FAIL",
          drop: "^debug:",
          maxLines: 20,
          preserveTailOnFail: true
        }
      ]
    }),
    "utf8"
  );

  const enc = (s) => `b:${Buffer.from(s, "utf8").toString("base64url")}`;
  const cleanEnv = {
    ...process.env,
    AGY_DART_DB_PATH: tmpDb,
    AGY_DART_DISABLE_COMPILE_CACHE: "1"
  };
  delete cleanEnv.NODE_TEST_CONTEXT;

  const runCliFilter = (ruleId, command, sessionId = "v12-cli-sess") =>
    spawnSync(
      process.execPath,
      [
        path.join(ROOT, "hooks", "cli-filter.mjs"),
        "--rule",
        ruleId,
        "--b64",
        enc(command),
        "--orig-b64",
        enc(command),
        "--session",
        enc(sessionId)
      ],
      {
        cwd: tmpDir,
        encoding: "utf8",
        windowsHide: true,
        env: cleanEnv
      }
    );

  try {
    // 1. Passing `cd "pkg sub" && node --test pass.test.mjs 2>&1`
    const cmdPass = 'cd "pkg sub" && node --test pass.test.mjs 2>&1';
    const matchPass = matchFilterRule(cmdPass, { cwd: tmpDir });
    assert.equal(matchPass?.rule.id, "test-runner");
    const rPass = runCliFilter(matchPass.rule.id, matchPass.effectiveCommand);
    assert.equal(rPass.status, 0, `Expected exit 0, got ${rPass.status}: ${rPass.stderr}`);
    assert.ok(Buffer.byteLength(rPass.stdout, "utf8") <= 8000);
    assert.ok(rPass.stdout.includes("PASS (exit 0)"));
    assert.ok(rPass.stdout.includes("INFO freightlane=ZEPHYR"), "Missing business diagnostic in CLI stdout");
    assert.ok(rPass.stdout.includes("The regional warehouse handles this shipment."), "Missing prose in CLI stdout");

    // Raw merged stderr marker is searchable in FTS5
    const store = new ContextModeStore({ dbPath: tmpDb });
    const hits = store.search({ queries: ["STDERR_MARKER_SUB_25"], sessionId: "v12-cli-sess" });
    assert.ok(hits.hits.length >= 1, "Expected merged 2>&1 stderr marker to be indexed in FTS5");
    store.close();

    // 2. Failing `cd /d "pkg sub" && node --test fail.test.mjs 2>&1` preserves non-zero exit code & failure output
    const cmdFail = 'cd /d "pkg sub" && node --test fail.test.mjs 2>&1';
    const matchFail = matchFilterRule(cmdFail, { cwd: tmpDir });
    assert.equal(matchFail?.rule.id, "test-runner");
    const rFail = runCliFilter(matchFail.rule.id, matchFail.effectiveCommand);
    assert.notEqual(rFail.status, 0, "Failing test inside cd subdir must keep non-zero exit code");
    assert.ok(
      rFail.stdout.includes("expected_sub_ok") || rFail.stdout.includes("STDERR_FAIL_DIAG_TOKEN"),
      `Expected failure diagnostics, got: ${rFail.stdout}`
    );

    // 3. Exact custom exit code 42 + project .agy-dart/filters.json applied via cli-filter.mjs (cwd forwarded!)
    const cmdCustom = 'cd "pkg sub" && node exit42.mjs 2>&1';
    const matchCustom = matchFilterRule(cmdCustom, { cwd: tmpDir });
    assert.equal(matchCustom?.rule.id, "custom:exit42-rule");
    const rCustom = runCliFilter(matchCustom.rule.id, matchCustom.effectiveCommand);
    assert.equal(rCustom.status, 42, `Expected exact exit code 42, got ${rCustom.status}`);
    assert.ok(rCustom.stdout.includes("ERROR: custom exit 42 failure"));
    assert.ok(!rCustom.stdout.includes("debug: noisy line"));

    // 4. PowerShell-routed command (single-quoted arg inside safe cd && ... 2>&1) preserves exact exit code 42 on Windows
    const rPsExact = runCliFilter("custom:exit42-rule", `cd "pkg sub" && node 'exit42.mjs' 2>&1`);
    assert.equal(rPsExact.status, 42, `Expected exact exit code 42 via PowerShell route, got ${rPsExact.status}`);
    assert.ok(rPsExact.stdout.includes("ERROR: custom exit 42 failure"));

    // 5. Nonexistent cd target fails fast with exit 1 and never runs inner command
    const rBadCd = runCliFilter("test-runner", 'cd "does_not_exist_dir" && node --test pass.test.mjs 2>&1');
    assert.equal(rBadCd.status, 1);
    assert.ok(rBadCd.stdout.includes("does_not_exist_dir") || rBadCd.stderr.includes("does_not_exist_dir"));

    // 6. P1-4: Subdirectory-only `.agy-dart/filters.json` matched via `cd <subDir> && <cmd>` AND `execCwd` propagated to applyFilterRule & SQLite worktree
    const isolatedRoot = path.join(tmpDir, "mono-root");
    const subPkgDir = path.join(isolatedRoot, "sub pkg");
    fs.mkdirSync(path.join(subPkgDir, ".agy-dart"), { recursive: true });
    fs.writeFileSync(
      path.join(subPkgDir, ".agy-dart", "filters.json"),
      JSON.stringify({
        rules: [
          {
            id: "subpkg-rule",
            match: "^node\\s+subtool\\.mjs\\b",
            keep: "SUB_ERROR|SUB_SUMMARY",
            drop: "^trace:",
            maxLines: 20,
            preserveTailOnFail: true
          }
        ]
      }),
      "utf8"
    );
    fs.writeFileSync(
      path.join(subPkgDir, "subtool.mjs"),
      `console.log(("trace: sub noisy payload " + "z".repeat(50) + "\\n").repeat(35) + "SUB_ERROR: subpkg failure\\nSUB_SUMMARY: 1 failed"); process.exit(7);\n`
    );
    fs.writeFileSync(
      path.join(subPkgDir, "sub.test.mjs"),
      `import test from "node:test"; import assert from "node:assert/strict"; test("sub ok", () => assert.equal(1, 1));\n`
    );

    const subCmd = 'cd "sub pkg" && node subtool.mjs 2>&1';
    const subMatch = matchFilterRule(subCmd, { cwd: isolatedRoot });
    assert.equal(subMatch?.rule.id, "custom:subpkg-rule", "matchFilterRule must load .agy-dart/filters.json from unwrapped cdPath");

    const runCliFilterIn = (workDir, ruleId, command, sessionId) =>
      spawnSync(
        process.execPath,
        [
          path.join(ROOT, "hooks", "cli-filter.mjs"),
          "--rule",
          ruleId,
          "--b64",
          enc(command),
          "--orig-b64",
          enc(command),
          "--session",
          enc(sessionId)
        ],
        { cwd: workDir, encoding: "utf8", windowsHide: true, env: cleanEnv }
      );

    const subRun = runCliFilterIn(isolatedRoot, subMatch.rule.id, subMatch.effectiveCommand, "v12-subpkg-sess");
    assert.equal(subRun.status, 7);
    assert.ok(subRun.stdout.includes("SUB_ERROR: subpkg failure"), `Expected subpkg custom rule keep line, got: ${subRun.stdout}`);
    assert.ok(!subRun.stdout.includes("trace: sub noisy payload"), "Expected subpkg custom rule to drop trace lines");

    const subTestCmd = 'cd "sub pkg" && node --test sub.test.mjs 2>&1';
    const subTestRun = runCliFilterIn(isolatedRoot, "test-runner", subTestCmd, "v12-subpkg-sess");
    assert.equal(subTestRun.status, 0, subTestRun.stderr);

    const subStore = new ContextModeStore({ dbPath: tmpDb });
    try {
      subStore.open();
      const expectedExecCwd = path.resolve(subPkgDir);
      const evRow = subStore.db
        .prepare("SELECT worktree FROM events WHERE session_id = ? AND kind = 'cli_filter' ORDER BY seq DESC LIMIT 1")
        .get("v12-subpkg-sess");
      assert.equal(evRow?.worktree, expectedExecCwd, "cli-filter recordEvent must propagate unwrapped execCwd as worktree");
      const srcRow = subStore.db
        .prepare("SELECT worktree FROM sources WHERE session_id = ? ORDER BY created_ts DESC LIMIT 1")
        .get("v12-subpkg-sess");
      assert.equal(srcRow?.worktree, expectedExecCwd, "cli-filter indexContent must propagate unwrapped execCwd as worktree");
      const cpRow = subStore.db
        .prepare("SELECT worktree FROM session_checkpoints WHERE session_id = ?")
        .get("v12-subpkg-sess");
      assert.equal(cpRow?.worktree, expectedExecCwd, "cli-filter recordVerificationResult must propagate unwrapped execCwd as worktree");
    } finally {
      subStore.close();
    }

    // 7. P1-4: Rule-ID collision between parent root and cd subdir must apply the rule whose pattern matched the command
    fs.mkdirSync(path.join(isolatedRoot, ".agy-dart"), { recursive: true });
    fs.writeFileSync(
      path.join(isolatedRoot, ".agy-dart", "filters.json"),
      JSON.stringify({
        rules: [{ id: "shared-id", match: "^node\\s+parenttool\\.mjs\\b", keep: "PARENT_KEEP_LINE", maxLines: 20 }]
      }),
      "utf8"
    );
    fs.writeFileSync(
      path.join(subPkgDir, ".agy-dart", "filters.json"),
      JSON.stringify({
        rules: [{ id: "shared-id", match: "^node\\s+othertool\\.mjs\\b", keep: "WRONG_SUB_KEEP", maxLines: 20 }]
      }),
      "utf8"
    );
    fs.writeFileSync(
      path.join(subPkgDir, "parenttool.mjs"),
      `console.log("PARENT_KEEP_LINE: ok\\nWRONG_SUB_KEEP: should be dropped\\nnoise line");\n`
    );
    const parentFallbackCmd = 'cd "sub pkg" && node parenttool.mjs 2>&1';
    const parentFallbackMatch = matchFilterRule(parentFallbackCmd, { cwd: isolatedRoot });
    assert.equal(parentFallbackMatch?.rule.id, "custom:shared-id");
    const parentFallbackRun = runCliFilterIn(
      isolatedRoot,
      parentFallbackMatch.rule.id,
      parentFallbackMatch.effectiveCommand,
      "v12-collision-sess"
    );
    assert.equal(parentFallbackRun.status, 0, parentFallbackRun.stderr);
    assert.ok(parentFallbackRun.stdout.includes("PARENT_KEEP_LINE"), `Expected parent fallback rule output, got: ${parentFallbackRun.stdout}`);
    assert.ok(!parentFallbackRun.stdout.includes("WRONG_SUB_KEEP"), "Must not apply subdir rule with colliding ID whose pattern did not match");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("ctx_execute structurally crushes >30 KB JSON API dump to <= 8.8 KB while indexing full raw payload into FTS5", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-v12-ctxjson-"));
  const tmpDb = path.join(tmpDir, "context.db");
  const store = new ContextModeStore({ dbPath: tmpDb });
  const tools = createTools({ store, getCwd: () => tmpDir, getSessionId: () => "v12-json-exec" });

  try {
    // 1. >30 KB JSON API dump with CJK text, buried normal marker, and buried 503 anomaly
    const dumpScript = `
      const records = Array.from({ length: 240 }, (_, i) => ({
        id: i,
        orderNo: "ORD-" + String(i).padStart(5, "0"),
        region: "华东节点",
        status: i === 133 ? 503 : 200,
        ok: i !== 133,
        error: i === 133 ? "UPSTREAM_CIRCUIT_OPEN" : null,
        detail: i === 99 ? "BURIED_SEARCHABLE_TOKEN_99" : ("订单详情日志数据_" + i + "_" + "填充字段".repeat(8))
      }));
      console.log(JSON.stringify({ service: "orders-api", total: records.length, data: records }));
    `;
    const res = await tools.ctx_execute({
      language: "nodejs",
      code: dumpScript,
      intent: "Fetch orders API dump"
    });

    assert.equal(res.ok, true);
    assert.equal(res.crushedJson, true);
    assert.ok(res.sourceId);
    assert.ok(res.rawBytes > 30000, `Expected >30 KB raw JSON, got ${res.rawBytes}B`);

    const serializedBytes = Buffer.byteLength(JSON.stringify(res, null, 2), "utf8");
    assert.ok(serializedBytes <= 8800, `Expected total MCP JSON <= 8800B, got ${serializedBytes}B`);
    assert.ok(!res.output.includes("\uFFFD"), "Crushed JSON must have zero broken UTF-8 chars");

    // Output is valid structural JSON preserving top-level keys + nested array schema/anomalies + sourceId hint
    const crushed = JSON.parse(res.output);
    assert.equal(crushed.service, "orders-api");
    assert.equal(crushed.total, 240);
    assert.equal(crushed.data._crushedArray, true);
    assert.equal(crushed.data.totalItems, 240);
    assert.ok(crushed.data.anomalies.some((a) => a.index === 133 && a.item.error === "UPSTREAM_CIRCUIT_OPEN"));
    assert.ok(crushed._crushed.hint.includes(res.sourceId));

    // Full raw payload (including non-anomaly middle item #99) is searchable in FTS5!
    const search = await tools.ctx_search({
      queries: ["BURIED_SEARCHABLE_TOKEN_99"],
      sourceId: res.sourceId
    });
    assert.ok(search.hits.length >= 1, "Buried non-anomaly record from full raw JSON must be indexed in FTS5");

    // 2. Small JSON output MUST NOT be crushed or inflated
    const smallRes = await tools.ctx_execute({
      language: "nodejs",
      code: 'console.log(JSON.stringify({ ok: true, items: [1, 2, 3] }));',
      intent: "Small JSON check"
    });
    assert.equal(smallRes.ok, true);
    assert.equal(smallRes.crushedJson, undefined);
    assert.equal(smallRes.output.trim(), '{"ok":true,"items":[1,2,3]}');

    // 3. Adversarial heavily-escaped JSON (quotes + backslashes + newlines + CJK) stays <= 8800B
    const advRes = await tools.ctx_execute({
      language: "nodejs",
      code: 'console.log(JSON.stringify(Array.from({ length: 120 }, (_, i) => ({ k: i, v: "引\\"号\\\\换\\n行".repeat(40), status: i === 55 ? 500 : 200 }))));',
      intent: "Adversarial JSON escape cap"
    });
    assert.equal(advRes.ok, true);
    assert.equal(advRes.crushedJson, true);
    const advBytes = Buffer.byteLength(JSON.stringify(advRes, null, 2), "utf8");
    assert.ok(advBytes <= 8800, `Expected adversarial JSON MCP response <= 8800B, got ${advBytes}B`);
    assert.ok(!advRes.output.includes("\uFFFD"));
    assert.doesNotThrow(() => JSON.parse(advRes.output), "Adversarial crushed JSON output must stay valid parseable JSON");
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("Git global option parsing (-C, --no-pager, -P, --git-dir, --work-tree) covers CLI filters, caret guard & hard-deny", () => {
  // 1. Positive parsing & transparent CLI filter matching
  const mLogC = matchFilterRule("git -C e:\\work\\agy-dart log");
  assert.equal(mLogC?.rule.id, "git-log");
  assert.equal(mLogC?.effectiveCommand, "git -C e:\\work\\agy-dart log -n 30");
  assert.equal(mLogC?.note, "bounded unbounded git log to -n 30");

  const mLogQuoted = matchFilterRule('git -C "C:\\my repo" --no-pager log --oneline');
  assert.equal(mLogQuoted?.rule.id, "git-log");
  assert.equal(mLogQuoted?.effectiveCommand, 'git -C "C:\\my repo" --no-pager log -n 30 --oneline');

  // Path containing `..` or `-10` before `log` must NOT falsely mark git log as bounded!
  const mDotPath = matchFilterRule("git -C e:\\foo..bar log");
  assert.equal(mDotPath?.rule.id, "git-log");
  assert.equal(mDotPath?.effectiveCommand, "git -C e:\\foo..bar log -n 30");

  // Explicit bound AFTER `log` stays untouched (no duplicate -n 30)
  const mBounded = matchFilterRule("git -C e:\\work\\agy-dart log -n 5");
  assert.equal(mBounded?.rule.id, "git-log");
  assert.equal(mBounded?.effectiveCommand, "git -C e:\\work\\agy-dart log -n 5");
  assert.equal(mBounded?.note, null);

  // `-C` value named `log` must NOT misidentify subcommand as `log`
  const mDirNamedLog = matchFilterRule("git -C log status");
  assert.equal(mDirNamedLog?.rule.id, "git-status");
  assert.equal(mDirNamedLog?.effectiveCommand, "git -C log status");

  // Multiple safe leading options + parent revspec caret after `diff`
  const mDiffCaret = matchFilterRule('git -P --git-dir="C:\\my repo\\.git" --work-tree=. diff HEAD^1..HEAD');
  assert.equal(mDiffCaret?.rule.id, "git-diff");
  assert.equal(hasUnsafeShellSyntax('git -P --git-dir="C:\\my repo\\.git" --work-tree=. diff HEAD^1..HEAD'), false);

  // Skip flags after subcommand still disable rewriting
  assert.equal(matchFilterRule("git -C e:\\work\\agy-dart log -p"), null);
  assert.equal(matchFilterRule("git -C e:\\work\\agy-dart status --porcelain"), null);

  // 2. Negative / security boundary checks
  // Caret `^` inside `-C` directory path MUST remain rejected (cmd.exe escape risk)
  assert.equal(hasUnsafeShellSyntax("git -C bad^dir diff HEAD"), true);
  assert.equal(matchFilterRule("git -C bad^dir diff HEAD"), null);
  // Unknown/risky leading global flags (`-c`, `--exec-path`, `--paginate`, `--version`) fail open (not rewritten)
  assert.equal(parseGitSubcommand("git -c core.pager=cat log"), null);
  assert.equal(matchFilterRule("git -c core.pager=cat log"), null);
  assert.equal(parseGitSubcommand("git --exec-path=/tmp log"), null);
  assert.equal(parseGitSubcommand("git --version"), null);
  assert.equal(parseGitSubcommand('git -C "unclosed log'), null);
  assert.equal(parseGitSubcommand("git -C repo | log"), null);

  // 3. Hard-deny inspectCommand (when CLI filter is off or bypassed) catches unbounded `git -C ... log`
  const denyUnbounded = inspectCommand({ commandLine: "git -C e:\\work\\agy-dart log", cwd: ROOT, sessionId: "s-git" });
  assert.equal(denyUnbounded.shouldDeny, true);
  assert.ok(denyUnbounded.reason.includes("[agy-dart protection]"));

  const denyDotPath = inspectCommand({ commandLine: "git -C e:\\foo..bar --no-pager log", cwd: ROOT, sessionId: "s-git" });
  assert.equal(denyDotPath.shouldDeny, true);

  // Bounded variants (count limiter or pipe to head/Select-Object) are allowed
  assert.equal(
    inspectCommand({ commandLine: "git -C e:\\work\\agy-dart log -n 10", cwd: ROOT, sessionId: "s-git" }).shouldDeny,
    false
  );
  assert.equal(
    inspectCommand({ commandLine: "git -C e:\\work\\agy-dart log -n5", cwd: ROOT, sessionId: "s-git" }).shouldDeny,
    false
  );
  assert.equal(
    inspectCommand({ commandLine: "git -C e:\\work\\agy-dart log | head -n 5", cwd: ROOT, sessionId: "s-git" }).shouldDeny,
    false
  );
  assert.equal(
    inspectCommand({ commandLine: "git -C log status", cwd: ROOT, sessionId: "s-git" }).shouldDeny,
    false
  );
});

test("filter-rules + cli-filter.mjs: PowerShell single leading Set-Location <safe_path>; unwraps safely, enforces PS semantic guards, and executes E2E", async () => {
  // 1. Positive unwrap & built-in rule matching (exact prefix preserved)
  const m1 = matchFilterRule('Set-Location "packages\\my app"; npm test');
  assert.equal(m1?.rule.id, "test-runner");
  assert.equal(m1?.effectiveCommand, 'Set-Location "packages\\my app"; npm test');

  const m2 = matchFilterRule("Set-Location 'packages\\my app' ; npm test 2>&1");
  assert.equal(m2?.rule.id, "test-runner");
  assert.equal(m2?.effectiveCommand, "Set-Location 'packages\\my app' ; npm test 2>&1");

  const m3 = matchFilterRule("set-location android;npm test");
  assert.equal(m3?.rule.id, "test-runner");
  assert.equal(m3?.effectiveCommand, "set-location android;npm test");

  const m4 = matchFilterRule("Set-Location packages/web; git log 2>&1");
  assert.equal(m4?.rule.id, "git-log");
  assert.equal(m4?.effectiveCommand, "Set-Location packages/web; git log -n 30 2>&1");
  assert.ok(m4?.note);

  const m5 = matchFilterRule('Set-Location -Path "C:\\my repo\\packages\\api"; node --test a.test.mjs 2>&1');
  assert.equal(m5?.rule.id, "test-runner");
  assert.equal(m5?.effectiveCommand, 'Set-Location -Path "C:\\my repo\\packages\\api"; node --test a.test.mjs 2>&1');

  const m6 = matchFilterRule('Set-Location -LiteralPath "app[1]"; npm test');
  assert.equal(m6?.rule.id, "test-runner");
  assert.equal(m6?.effectiveCommand, 'Set-Location -LiteralPath "app[1]"; npm test');

  const uw1 = unwrapSafeCompoundCommand('Set-Location android; .\\gradlew.bat :app:testDebugUnitTest');
  assert.deepEqual(uw1, {
    cdPrefix: "Set-Location android; ",
    cdPath: "android",
    innerCommand: ".\\gradlew.bat :app:testDebugUnitTest",
    hasStderrRedirect: false,
    trailingRedirect: ""
  });
  assert.equal(unwrapSafeCompoundCommand('Set-Location "a,b"; npm test')?.cdPath, "a,b");
  assert.equal(unwrapSafeCompoundCommand('Set-Location "dir#1"; git status')?.cdPath, "dir#1");
  assert.equal(unwrapSafeCompoundCommand('Set-Location "packages\\my app\\"; npm test')?.cdPath, "packages\\my app\\");
  assert.equal(unwrapSafeCompoundCommand("Set-Location C:\\; git status")?.cdPath, "C:\\");
  assert.equal(unwrapSafeCompoundCommand("Set-Location e:\\work\\agy-dart; git status")?.cdPath, "e:\\work\\agy-dart");
  assert.equal(unwrapSafeCompoundCommand("Set-Location D:/proj; git status")?.cdPath, "D:/proj");
  assert.equal(unwrapSafeCompoundCommand("Set-Location ~; git status")?.cdPath, "~");
  assert.equal(unwrapSafeCompoundCommand("Set-Location ~\\repo; git status")?.cdPath, "~\\repo");
  assert.equal(unwrapSafeCompoundCommand("Set-Location ~/repo; git status")?.cdPath, "~/repo");

  // 2. Negative / security / PowerShell cross-shell semantic drift rejections
  const mustReject = [
    // Preserve existing cd/; prohibition and avoid POSIX `sl` or PS 5.1 invalid `&&`
    "cd android; npm test",
    "cd /d android; npm test",
    "sl android; npm test",
    "Set-Location android && npm test",
    "Set-Location android || npm test",
    "Set-Location /d android; npm test",
    // Empty, flag-like, or PS location-history targets
    "Set-Location; npm test",
    'Set-Location ""; npm test',
    'Set-Location "   "; npm test',
    "Set-Location ''; npm test",
    "Set-Location -; npm test",
    'Set-Location "-"; npm test',
    "Set-Location +; npm test",
    "Set-Location '+'; npm test",
    'Set-Location "+"; npm test',
    "Set-Location -Path; npm test",
    "Set-Location -LiteralPath; npm test",
    "Set-Location -Path -; npm test",
    "Set-Location -Path +; npm test",
    "Set-Location -PassThru android; npm test",
    "Set-Location android -PassThru; npm test",
    // PowerShell unquoted comma (array), unquoted `#` (comment), and wildcards
    "Set-Location a,b; npm test",
    "Set-Location #foo; git status",
    "Set-Location pack*; npm test",
    'Set-Location "pack*"; npm test',
    "Set-Location 'dir?'; npm test",
    "Set-Location app[1]; npm test",
    'Set-Location "app[1]"; npm test',
    'Set-Location -Path "app[1]"; npm test',
    'Set-Location -LiteralPath "app*"; npm test',
    // PowerShell providers / PSDrives / drive-relative / extra colon
    "Set-Location Env:; npm test",
    "Set-Location HKLM:\\Software; npm test",
    'Set-Location "HKLM:\\Software"; npm test',
    "Set-Location Cert:\\CurrentUser; npm test",
    "Set-Location FileSystem::C:\\work; npm test",
    "Set-Location C:; npm test",
    "Set-Location C:subdir; npm test",
    "Set-Location C:\\work:ads; npm test",
    // Expansion, escape, comment, or quote-doubling hazards
    "Set-Location $env:TEMP; npm test",
    'Set-Location "$env:TEMP"; npm test',
    "Set-Location $(whoami); npm test",
    "Set-Location %TEMP%; npm test",
    "Set-Location `pwd`; npm test",
    "Set-Location ~otheruser; npm test",
    'Set-Location "foo""bar"; npm test',
    "Set-Location 'foo''bar'; npm test",
    'Set-Location "foo\\" # bar"; npm test',
    // Extra chaining, pipes, redirects, subshells, or skip flags
    "Set-Location a; Set-Location b; npm test",
    "Set-Location android;; npm test",
    "Set-Location android; npm test; echo done",
    "Set-Location android; npm test && echo done",
    "Set-Location android; npm test | Select-Object -First 20",
    "Set-Location android; npm test > out.txt",
    "Set-Location android; npm test 2>&1 > out.txt",
    "Set-Location android; npm test 2>&1 2>&1",
    "(Set-Location android; npm test)",
    "Set-Location android; git status --porcelain",
    "Set-Location android; npm test -- --json",
    "Set-Location android; "
  ];
  for (const cmd of mustReject) {
    assert.equal(matchFilterRule(cmd), null, `Expected Set-Location command to return null: ${cmd}`);
  }

  // 3. Subdirectory `.agy-dart/filters.json` resolution + live `cli-filter.mjs` E2E execution
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-setloc-e2e-"));
  const androidDir = path.join(tmpDir, "android");
  const pkgAppDir = path.join(tmpDir, "packages", "my app");
  const tmpDb = path.join(tmpDir, "context.db");
  fs.mkdirSync(path.join(androidDir, ".agy-dart"), { recursive: true });
  fs.mkdirSync(pkgAppDir, { recursive: true });

  fs.writeFileSync(
    path.join(androidDir, ".agy-dart", "filters.json"),
    JSON.stringify({
      rules: [
        {
          id: "android-node",
          match: "^node\\s+check\\.mjs\\b",
          keep: "ANDROID_ERR|ANDROID_OK",
          drop: "^verbose:",
          maxLines: 20,
          preserveTailOnFail: true
        }
      ]
    }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(androidDir, "check.mjs"),
    `console.log(("verbose: noise " + "k".repeat(40) + "\\n").repeat(30) + "ANDROID_ERR: unit test failed\\n"); process.exit(7);\n`,
    "utf8"
  );
  fs.writeFileSync(
    path.join(pkgAppDir, "pass.test.mjs"),
    `import test from "node:test"; import assert from "node:assert/strict";\nfor (let i = 0; i < 60; i++) test("case #" + i + " " + "z".repeat(160), () => assert.equal(1, 1));\n`,
    "utf8"
  );

  const enc = (s) => `b:${Buffer.from(s, "utf8").toString("base64url")}`;
  const cleanEnv = {
    ...process.env,
    AGY_DART_DB_PATH: tmpDb,
    AGY_DART_DISABLE_COMPILE_CACHE: "1"
  };
  delete cleanEnv.NODE_TEST_CONTEXT;

  const runCliFilter = (ruleId, command, sessionId = "setloc-e2e-sess") =>
    spawnSync(
      process.execPath,
      [
        path.join(ROOT, "hooks", "cli-filter.mjs"),
        "--rule",
        ruleId,
        "--b64",
        enc(command),
        "--orig-b64",
        enc(command),
        "--session",
        enc(sessionId)
      ],
      { cwd: tmpDir, encoding: "utf8", windowsHide: true, env: cleanEnv }
    );

  try {
    // 3a. Exact Issue #32 command unwraps Set-Location, hits built-in `gradle` rule, and preserves prefix
    const gradleCmd = "Set-Location android; .\\gradlew.bat :app:testDebugUnitTest";
    const gradleMatch = matchFilterRule(gradleCmd, { cwd: tmpDir });
    assert.equal(gradleMatch?.rule.id, "gradle");
    assert.equal(gradleMatch?.effectiveCommand, gradleCmd);

    // 3b. Cross-platform live E2E with subdirectory `.agy-dart/filters.json` & exact exit code 7
    const subCmd = "Set-Location android; node check.mjs 2>&1";
    const subMatch = matchFilterRule(subCmd, { cwd: tmpDir });
    assert.equal(subMatch?.rule.id, "custom:android-node");
    const subRes = runCliFilter(subMatch.rule.id, subMatch.effectiveCommand, "setloc-sub-sess");
    assert.equal(subRes.status, 7, `Expected exit 7, got ${subRes.status}: ${subRes.stderr}`);
    assert.ok(subRes.stdout.includes("ANDROID_ERR: unit test failed"), subRes.stdout);
    assert.ok(!subRes.stdout.includes("verbose: noise"), "Subdir custom rule must drop verbose lines");

    // Verify worktree propagation into SQLite events
    const store = new ContextModeStore({ dbPath: tmpDb });
    try {
      store.open();
      const ev = store.db
        .prepare("SELECT worktree FROM events WHERE session_id = ? AND kind = 'cli_filter' ORDER BY seq DESC LIMIT 1")
        .get("setloc-sub-sess");
      assert.equal(ev?.worktree, path.resolve(androidDir));
    } finally {
      store.close();
    }

    // 3c. Cross-platform quoted subdir with space + built-in test-runner
    const pkgCmd = 'Set-Location "packages/my app"; node --test pass.test.mjs 2>&1';
    const pkgMatch = matchFilterRule(pkgCmd, { cwd: tmpDir });
    assert.equal(pkgMatch?.rule.id, "test-runner");
    const pkgRes = runCliFilter(pkgMatch.rule.id, pkgMatch.effectiveCommand, "setloc-pkg-sess");
    assert.equal(pkgRes.status, 0, pkgRes.stderr);
    assert.ok(pkgRes.stdout.includes("PASS (exit 0)"), pkgRes.stdout);

    // 3d. Nonexistent Set-Location target fails fast with exit 1 without executing inner command
    const badRes = runCliFilter("test-runner", 'Set-Location "missing_subdir"; node --test pass.test.mjs', "setloc-bad-sess");
    assert.equal(badRes.status, 1);
    assert.ok(badRes.stdout.includes("missing_subdir") || badRes.stderr.includes("missing_subdir"));

    // 3e. Windows live E2E for `Set-Location android; .\gradlew.bat :app:testDebugUnitTest` (pass + non-zero exit)
    if (process.platform === "win32") {
      fs.writeFileSync(
        path.join(androidDir, "gradlew.bat"),
        [
          "@echo off",
          "for /L %%i in (1,1,30) do echo ^> Task :noise%%i:compileJava UP-TO-DATE",
          "echo TASK_ARG=%1",
          "if \"%1\"==\":app:failTask\" (",
          "  echo BUILD FAILED: synthetic gradle error",
          "  exit /b 17",
          ")",
          "echo BUILD SUCCESSFUL in 1s",
          "exit /b 0"
        ].join("\r\n") + "\r\n",
        "utf8"
      );
      const winPass = runCliFilter(gradleMatch.rule.id, gradleMatch.effectiveCommand, "setloc-win-gradle-pass");
      assert.equal(winPass.status, 0, `Expected gradlew.bat pass exit 0, got ${winPass.status}: ${winPass.stderr}`);
      assert.ok(winPass.stdout.includes("TASK_ARG=:app:testDebugUnitTest"), winPass.stdout);
      assert.ok(winPass.stdout.includes("BUILD SUCCESSFUL"), winPass.stdout);
      assert.ok(!winPass.stdout.includes("> Task :noise1:compileJava UP-TO-DATE"), "Built-in gradle rule must filter noisy UP-TO-DATE task lines");

      const gradleFailCmd = "Set-Location android; .\\gradlew.bat :app:failTask";
      const gradleFailMatch = matchFilterRule(gradleFailCmd, { cwd: tmpDir });
      assert.equal(gradleFailMatch?.rule.id, "gradle");
      const winFail = runCliFilter(gradleFailMatch.rule.id, gradleFailMatch.effectiveCommand, "setloc-win-gradle-fail");
      assert.equal(winFail.status, 17, `Expected exact gradlew.bat exit 17, got ${winFail.status}: ${winFail.stderr}`);
      assert.ok(winFail.stdout.includes("BUILD FAILED: synthetic gradle error"), winFail.stdout);
    }

    // 3f. Real PreToolUse hook rewrites built-in (incl. gradle) & subdir custom Set-Location commands and still hard-denies raw dumps
    const hugeAndroidLog = path.join(androidDir, "huge.log");
    fs.writeFileSync(hugeAndroidLog, "log line 0123456789abcdef\n".repeat(1200), "utf8");
    const prevDbPath = process.env.AGY_DART_DB_PATH;
    const prevCfgPath = process.env.AGY_DART_CONFIG_PATH;
    process.env.AGY_DART_DB_PATH = tmpDb;
    process.env.AGY_DART_CONFIG_PATH = path.join(tmpDir, "missing-cfg.json");
    try {
      const ptuBuiltin = await evaluatePreToolPayload({
        conversationId: "setloc-ptu-sess",
        cwd: tmpDir,
        toolCall: { name: "run_command", args: { CommandLine: 'Set-Location "packages\\my app"; npm test', WaitMsBeforeAsync: 5000 } }
      });
      assert.equal(ptuBuiltin.verdict.decision, "allow");
      assert.ok(ptuBuiltin.verdict.overwrite?.CommandLine?.includes("cli-filter.mjs"));
      assert.ok(ptuBuiltin.verdict.overwrite?.CommandLine?.includes("--rule test-runner"));

      const ptuGradle = await evaluatePreToolPayload({
        conversationId: "setloc-ptu-sess",
        cwd: tmpDir,
        toolCall: { name: "run_command", args: { CommandLine: gradleCmd, WaitMsBeforeAsync: 5000 } }
      });
      assert.equal(ptuGradle.verdict.decision, "allow");
      assert.ok(ptuGradle.verdict.overwrite?.CommandLine?.includes("cli-filter.mjs"));
      assert.ok(ptuGradle.verdict.overwrite?.CommandLine?.includes("--rule gradle"));

      const ptuCustom = await evaluatePreToolPayload({
        conversationId: "setloc-ptu-sess",
        cwd: tmpDir,
        toolCall: { name: "run_command", args: { CommandLine: subCmd, WaitMsBeforeAsync: 5000 } }
      });
      assert.equal(ptuCustom.verdict.decision, "allow");
      assert.ok(ptuCustom.verdict.overwrite?.CommandLine?.includes("cli-filter.mjs"));
      assert.ok(ptuCustom.verdict.overwrite?.CommandLine?.includes("--rule custom:android-node"));

      const ptuDeny = await evaluatePreToolPayload({
        conversationId: "setloc-ptu-sess",
        cwd: tmpDir,
        toolCall: { name: "run_command", args: { CommandLine: "Set-Location -Path android; cat huge.log", WaitMsBeforeAsync: 5000 } }
      });
      assert.equal(ptuDeny.verdict.decision, "deny", "Hard-deny shell dump guard must still fire after Set-Location -Path unwrap");
    } finally {
      if (prevDbPath === undefined) delete process.env.AGY_DART_DB_PATH;
      else process.env.AGY_DART_DB_PATH = prevDbPath;
      if (prevCfgPath === undefined) delete process.env.AGY_DART_CONFIG_PATH;
      else process.env.AGY_DART_CONFIG_PATH = prevCfgPath;
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
