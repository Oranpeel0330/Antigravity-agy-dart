import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { isSafeRegex } from "../context/lib/regex-safety.js";
import { inferWorkspaceFromStore, isSafeWorkspaceDir } from "../context/lib/workspace-infer.js";
import {
  compactFailureWithErrorAnchors,
  isFailureAnchorLine,
  truncateTailUtf8Safe
} from "../context/lib/failure-anchors.js";
import * as filterRules from "../hooks/filter-rules.mjs";
import * as handoff from "../context/lib/handoff.js";
import { buildCliFilterRewrite } from "../hooks/pre-tool-use.mjs";
import { renderOutlineWithinBudget } from "../context/lib/code-outline.js";
import { smartCrushJson } from "../context/lib/json-crusher.js";
import { ContextModeStore } from "../context/lib/store.js";
import { extractMatchCenteredSnippet, extractMatchCenteredSnippetWithMeta } from "../context/lib/store/fts.js";
import { createTools } from "../context/lib/tools.js";
import { buildWorkspaceSnapshot } from "../fast/session-start.mjs";
import { buildRepoHotspots } from "../context/lib/repo-skeleton.js";
import { auditPrefixBudget } from "../scripts/prefix-budget.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function safeRm(dirPath) {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {}
}

function traceLoadedModules(targetUrl, extraEnv = {}, stdinText = null) {
  const probeCode = `
import { registerHooks } from "node:module";
const loaded = [];
registerHooks({
  load(url, context, nextLoad) {
    if (url.startsWith("file://")) loaded.push(url);
    return nextLoad(url, context);
  }
});
await import(process.env.TARGET_MODULE_URL);
process.stdout.write("__LOADED_URLS__" + JSON.stringify(loaded) + "\\n");
`;
  const res = spawnSync(process.execPath, ["--input-type=module", "-e", probeCode], {
    input: stdinText ?? "",
    encoding: "utf8",
    windowsHide: true,
    timeout: 15000,
    env: {
      ...process.env,
      AGY_DART_DISABLE_COMPILE_CACHE: "1",
      TARGET_MODULE_URL: targetUrl,
      ...extraEnv
    }
  });
  assert.equal(res.status, 0, `Module trace failed (${targetUrl}): ${res.stderr}`);
  const markerLine = res.stdout
    .split(/\r?\n/)
    .find((l) => l.startsWith("__LOADED_URLS__"));
  assert.ok(markerLine, `Missing __LOADED_URLS__ marker in stdout: ${res.stdout}`);
  return JSON.parse(markerLine.slice("__LOADED_URLS__".length)).map((u) =>
    fileURLToPath(u).replace(/\\/g, "/")
  );
}

test("1. Extracted lightweight modules re-export identically and keep MCP startup lazy (zero filter-rules/handoff/cache-analyzer/watchdog-lease/json-crusher transitive imports)", () => {
  // Exact identity re-exports preserve full backwards compatibility
  assert.equal(filterRules.isSafeRegex, isSafeRegex);
  assert.equal(filterRules.compactFailureWithErrorAnchors, compactFailureWithErrorAnchors);
  assert.equal(filterRules.isFailureAnchorLine, isFailureAnchorLine);
  assert.equal(filterRules.truncateTailUtf8Safe, truncateTailUtf8Safe);
  assert.equal(handoff.inferWorkspaceFromStore, inferWorkspaceFromStore);
  assert.equal(handoff.isSafeWorkspaceDir, isSafeWorkspaceDir);

  // Sanity-check extracted helpers directly
  assert.equal(isSafeRegex("^npm\\s+test$"), true);
  assert.equal(isSafeRegex("(a+)+$"), false);
  assert.equal(isFailureAnchorLine("AssertionError: expected 1 === 2"), true);
  assert.equal(isFailureAnchorLine("0 failed, 12 passed"), false);
  assert.equal(truncateTailUtf8Safe("hello世界", 6), "世界");
  assert.equal(isSafeWorkspaceDir(os.homedir()), false);

  const forbidden = [
    "/hooks/filter-rules.mjs",
    "/context/lib/json-crusher.js",
    "/context/lib/handoff.js",
    "/context/lib/cache-analyzer.js",
    "/context/lib/watchdog-lease.js"
  ];

  // Each lightweight module itself has zero heavy transitive imports
  for (const rel of [
    "context/lib/regex-safety.js",
    "context/lib/workspace-infer.js",
    "context/lib/failure-anchors.js"
  ]) {
    const loaded = traceLoadedModules(pathToFileURL(path.join(ROOT, rel)).href);
    for (const bad of forbidden) {
      assert.equal(
        loaded.some((p) => p.endsWith(bad)),
        false,
        `${rel} must not transitively import ${bad}; loaded=${loaded.join(", ")}`
      );
    }
  }

  // Neither fast/mcp-server.mjs nor context/server.js eagerly imports heavy modules on module load
  const tmpDir = makeTempDir("agy-v1209-lazy-");
  try {
    const dbPath = path.join(tmpDir, "ctx.db");
    const fastLoaded = traceLoadedModules(pathToFileURL(path.join(ROOT, "fast", "mcp-server.mjs")).href, {
      AGY_DART_DB_PATH: dbPath
    });
    const ctxLoaded = traceLoadedModules(pathToFileURL(path.join(ROOT, "context", "server.js")).href, {
      AGY_DART_DB_PATH: dbPath
    });
    const ctxForbidden = [
      "/hooks/filter-rules.mjs",
      "/context/lib/json-crusher.js",
      "/context/lib/handoff.js",
      "/context/lib/cache-analyzer.js"
    ];
    for (const [label, loaded, badList] of [
      ["fast/mcp-server.mjs", fastLoaded, forbidden],
      ["context/server.js", ctxLoaded, ctxForbidden]
    ]) {
      for (const bad of badList) {
        assert.equal(
          loaded.some((p) => p.endsWith(bad)),
          false,
          `${label} must not eagerly import ${bad} at startup`
        );
      }
    }

    // Verify fast/mcp-server.mjs invokes enableVersionedCompileCache() BEFORE dynamic business imports
    const fastSrc = fs.readFileSync(path.join(ROOT, "fast", "mcp-server.mjs"), "utf8");
    const cacheCallIdx = fastSrc.indexOf("enableVersionedCompileCache();");
    const firstBizImportIdx = fastSrc.indexOf('import("../context/lib/');
    assert.ok(cacheCallIdx > 0 && firstBizImportIdx > cacheCallIdx, "enableVersionedCompileCache() must run before business imports");
  } finally {
    safeRm(tmpDir);
  }
});

test("2. buildCliFilterRewrite conditionally omits --orig-b64 when effectiveCommand === commandLine.trim()", () => {
  const unchanged = buildCliFilterRewrite("npm test", "sess-1", ROOT);
  assert.ok(unchanged, "Expected npm test to match test-runner rule");
  assert.equal(unchanged.rewrittenCommand.includes("--orig-b64"), false, "Must omit redundant --orig-b64 when command is unchanged");
  assert.ok(unchanged.rewrittenCommand.includes("--b64 b:"));

  const rewritten = buildCliFilterRewrite("git log", "sess-1", ROOT);
  assert.ok(rewritten, "Expected git log to match git-log rule");
  assert.equal(rewritten.rewrittenCommand.includes("--orig-b64 b:"), true, "Must keep --orig-b64 when effectiveCommand differs");

  // Verify cli-filter.mjs executes cleanly without --orig-b64 (falls back to --b64 command)
  const tmpDir = makeTempDir("agy-v1209-clifilter-");
  try {
    const cmd = `${process.execPath} -e "console.log('tests 1\\npass 1\\nfail 0')"`;
    const b64 = `b:${Buffer.from(cmd, "utf8").toString("base64url")}`;
    const res = spawnSync(
      process.execPath,
      [path.join(ROOT, "hooks", "cli-filter.mjs"), "--rule", "test-runner", "--b64", b64],
      {
        cwd: tmpDir,
        encoding: "utf8",
        windowsHide: true,
        env: { ...process.env, AGY_DART_DISABLE_COMPILE_CACHE: "1", AGY_DART_DB_PATH: path.join(tmpDir, "ctx.db") }
      }
    );
    assert.equal(res.status, 0, res.stderr);
    assert.ok(res.stdout.includes("pass 1"));
  } finally {
    safeRm(tmpDir);
  }
});

test("3. Large-file inline-outline dedupes hint into compactHeader and single-file outline truncation avoids 'outline this file alone'", () => {
  const dir = makeTempDir("agy-v1209-outline-");
  try {
    const tsFile = path.join(dir, "big-module.ts");
    const lines = Array.from(
      { length: 1600 },
      (_, i) => `export function handlerItem${i}(input: string): string { return input + "${i}"; }`
    );
    fs.writeFileSync(tsFile, lines.join("\n"), "utf8");

    // Single-file renderOutlineWithinBudget (totalOutlinesCount === 1) vs multi-file (totalOutlinesCount === 3)
    const fakeSymbols = Array.from({ length: 120 }, (_, i) => ({
      name: `fn_${i}`,
      kind: "function",
      depth: 0,
      startLine: i * 10 + 1,
      endLine: i * 10 + 8,
      signature: `fn_${i}(arg: string): number`
    }));
    const singleOut = renderOutlineWithinBudget("big-module.ts", 1600, fakeSymbols, 900, 1, { bracketLines: true });
    assert.equal(
      singleOut.includes("outline this file alone"),
      false,
      `Single-file outline must not tell agent to outline this file alone:\n${singleOut}`
    );
    assert.ok(singleOut.includes("truncated; inspect target lines directly"), singleOut);

    const multiOut = renderOutlineWithinBudget("big-module.ts", 1600, fakeSymbols, 900, 3, { bracketLines: true });
    assert.ok(multiOut.includes("outline this file alone for full list"), multiOut);

    // Native PreToolUse read_file deny with inline outline
    const hook = path.join(ROOT, "hooks", "pre-tool-use.mjs");
    const env = {
      ...process.env,
      AGY_DART_DISABLE_COMPILE_CACHE: "1",
      AGY_DART_CONFIG_PATH: path.join(dir, "cfg.json"),
      AGY_DART_DB_PATH: path.join(dir, "ctx.db")
    };
    const nativeRes = spawnSync(process.execPath, [hook], {
      env,
      input: JSON.stringify({
        cwd: dir,
        common: { conversationId: "conv-outline-dedupe" },
        toolCall: { name: "read_file", args: { Path: tsFile } }
      }),
      encoding: "utf8",
      windowsHide: true
    });
    assert.equal(nativeRes.status, 0, nativeRes.stderr);
    const nativeVerdict = JSON.parse(nativeRes.stdout);
    assert.equal(nativeVerdict.decision, "deny");
    assert.ok(Buffer.byteLength(nativeVerdict.reason, "utf8") <= 4500);
    assert.match(nativeVerdict.reason, /for up to \d+ lines \(allowed_tool, 0 cloud safety review\)/);
    assert.equal(
      (nativeVerdict.reason.match(/read_file\(Path, StartLine, EndLine\)/g) || []).length,
      1,
      `Expected read_file(Path, StartLine, EndLine) once without duplicate hint line:\n${nativeVerdict.reason}`
    );
    assert.equal(nativeVerdict.reason.includes("outline this file alone"), false);

    // Bridge input (Claude Read) still receives standalone hint
    const bridgeRes = spawnSync(process.execPath, [hook], {
      env,
      input: JSON.stringify({
        cwd: dir,
        hook_event_name: "PreToolUse",
        session_id: "claude-outline-dedupe",
        tool_name: "Read",
        tool_input: { file_path: tsFile }
      }),
      encoding: "utf8",
      windowsHide: true
    });
    assert.equal(bridgeRes.status, 0, bridgeRes.stderr);
    const bridgeVerdict = JSON.parse(bridgeRes.stdout);
    assert.equal(bridgeVerdict.hookSpecificOutput.permissionDecision, "deny");
    assert.match(bridgeVerdict.hookSpecificOutput.permissionDecisionReason, /^Use Read\(file_path, offset, limit\) for up to \d+ lines/);
  } finally {
    safeRm(dir);
  }
});

test("4. smartCrushJson outputs compact single-line JSON by default and honors optional { pretty: true }", () => {
  const bigArr = Array.from({ length: 180 }, (_, i) => ({
    id: i,
    service: "billing",
    status: i === 55 ? 500 : 200,
    ok: i !== 55,
    msg: i === 55 ? "Fatal timeout on ledger write" : `Processed record #${i} with standard metadata payload`
  }));
  const raw = JSON.stringify(bigArr);

  const compactRes = smartCrushJson(raw, { maxBytes: 7000, sourceId: "src_compact_1" });
  assert.equal(compactRes.crushed, true);
  assert.equal(compactRes.text.includes("\n  "), false, "Default smartCrushJson output must be compact single-line JSON");
  const parsedCompact = JSON.parse(compactRes.text);
  assert.equal(parsedCompact._crushed, true);
  assert.equal(parsedCompact.totalItems, 180);

  const prettyRes = smartCrushJson(raw, { maxBytes: 7000, sourceId: "src_compact_1", pretty: true });
  assert.equal(prettyRes.crushed, true);
  assert.equal(prettyRes.text.includes("\n  "), true, "Explicit pretty: true must pretty-print on Profiles 0/1");
  assert.ok(compactRes.crushedBytes < prettyRes.crushedBytes, `Compact (${compactRes.crushedBytes} B) must be smaller than pretty (${prettyRes.crushedBytes} B)`);
});

test("5. ctx_search shortens SNIPPET_TAIL_ELLIPSIS to '\\n...' with hoisted top-level expandHint, and ctx_resume slims recentEvents", async () => {
  const dir = makeTempDir("agy-v1209-search-resume-");
  const store = new ContextModeStore({ dbPath: path.join(dir, "ctx.db") });
  try {
    const sid = "conv-v1209-search";
    const tools = createTools({ store, getCwd: () => dir, getSessionId: () => sid });

    // Long chunk triggers snippet tail truncation
    const longLines = [
      "Header alpha_needle_token appears right at the start of this long indexed chunk.",
      ...Array.from({ length: 45 }, (_, i) => `Filler line ${i}: standard telemetry record with predictable repeating tokens for length.`)
    ].join("\n");
    const meta = extractMatchCenteredSnippetWithMeta(longLines, ["alpha_needle_token"], 900);
    assert.equal(meta.truncated, true);
    assert.equal(meta.tailTruncated, true);
    assert.ok(meta.snippet.endsWith("\n..."), `Expected short '\\n...' tail ellipsis, got: ${meta.snippet.slice(-40)}`);
    assert.equal(meta.snippet.includes("use ctx_search(sourceId"), false);
    assert.equal(extractMatchCenteredSnippet(longLines, ["alpha_needle_token"], 900), meta.snippet);

    const longIdx = await tools.ctx_index({ content: longLines, label: "long-doc.txt" });
    const searchTrunc = await tools.ctx_search({ queries: ["alpha_needle_token"], sourceId: longIdx.sourceId });
    assert.equal(searchTrunc.returned, 1);
    assert.ok(searchTrunc.hits[0].snippet.endsWith("\n..."));
    assert.equal(searchTrunc.hits[0].snippet.includes("use ctx_search(sourceId"), false);
    assert.equal(typeof searchTrunc.expandHint, "string");
    assert.ok(searchTrunc.expandHint.includes("ctx_search(sourceId, ord, contextChunks)"));

    // Short chunk does NOT truncate -> omit expandHint
    const shortIdx = await tools.ctx_index({ content: "Short beta_unique_token note.", label: "short-doc.txt" });
    const searchShort = await tools.ctx_search({ queries: ["beta_unique_token"], sourceId: shortIdx.sourceId });
    assert.equal(searchShort.returned, 1);
    assert.equal(searchShort.expandHint, undefined, "Non-truncated search must omit expandHint");

    // ctx_resume slims recentEvents (omits agent, sandbox_bytes, returned_bytes) while store.getResumeState retains full columns
    store.recordEvent({
      sessionId: sid,
      worktree: dir,
      agent: "antigravity",
      kind: "cli_filter",
      tool: "run_command",
      key: "test-runner",
      path: "npm test",
      ok: true,
      sandboxBytes: 24000,
      returnedBytes: 1200
    });
    const rawState = store.getResumeState(sid, 5);
    assert.ok(rawState.recentEvents.length >= 1);
    assert.equal(rawState.recentEvents[0].sandbox_bytes, 24000);
    assert.equal(rawState.recentEvents[0].returned_bytes, 1200);
    assert.equal(rawState.recentEvents[0].agent, "antigravity");

    const resumed = await tools.ctx_resume({ sessionId: sid });
    assert.ok(resumed.recentEvents.length >= 1);
    const ev = resumed.recentEvents[0];
    assert.equal("agent" in ev, false, "ctx_resume.recentEvents must omit redundant agent field");
    assert.equal("sandbox_bytes" in ev, false, "ctx_resume.recentEvents must omit redundant sandbox_bytes field");
    assert.equal("returned_bytes" in ev, false, "ctx_resume.recentEvents must omit redundant returned_bytes field");
    assert.equal(typeof ev.seq, "number");
    assert.equal(ev.tool, "run_command");
    assert.equal(ev.kind, "cli_filter");
  } finally {
    store.close();
    safeRm(dir);
  }
});

test("6. session-start curates single-package scripts, omits dangling 'Recent commits:', and repo-skeleton caps Core hubs <= 160 B", async () => {
  const dir = makeTempDir("agy-v1209-ss-hubs-");
  try {
    // 6A. Single-package script curation (allHints.length === 1 < 3)
    const pkgDir = path.join(dir, "single-pkg");
    fs.mkdirSync(path.join(pkgDir, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(pkgDir, "package.json"),
      JSON.stringify({
        name: "solo-app",
        scripts: {
          "install:local": "node install.mjs",
          "uninstall:plugin": "node uninstall.mjs",
          "dev:a": "echo a",
          "dev:b": "echo b",
          "dev:c": "echo c",
          "dev:d": "echo d",
          "dev:e": "echo e",
          "dev:f": "echo f",
          "dev:g": "echo g",
          test: "node --test",
          "verify:pkg": "node verify.mjs",
          lint: "eslint ."
        }
      }),
      "utf8"
    );
    fs.writeFileSync(path.join(pkgDir, "src", "index.js"), "export const x = 1;\n", "utf8");

    const snapSolo = await buildWorkspaceSnapshot(pkgDir, { omitGit: true });
    assert.ok(snapSolo.includes("test"), snapSolo);
    assert.ok(snapSolo.includes("verify:pkg"), snapSolo);
    assert.ok(snapSolo.includes("lint"), snapSolo);
    assert.equal(snapSolo.includes("install:local"), false, `Single-package curation must filter install:*:\n${snapSolo}`);
    assert.equal(snapSolo.includes("uninstall:plugin"), false, `Single-package curation must filter uninstall:*:\n${snapSolo}`);

    // 6B. Dangling 'Recent commits:' omitted when 0 commits fit in tight gitBudget
    const gitDir = path.join(dir, "git-tight");
    fs.mkdirSync(gitDir, { recursive: true });
    const runGit = (args) => {
      const r = spawnSync("git", args, {
        cwd: gitDir,
        encoding: "utf8",
        windowsHide: true,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "Test",
          GIT_AUTHOR_EMAIL: "test@example.com",
          GIT_COMMITTER_NAME: "Test",
          GIT_COMMITTER_EMAIL: "test@example.com"
        }
      });
      assert.equal(r.status, 0, r.stderr);
    };
    runGit(["init"]);
    fs.writeFileSync(path.join(gitDir, "package.json"), JSON.stringify({ name: "git-tight", scripts: { test: "node --test" } }), "utf8");
    fs.writeFileSync(path.join(gitDir, "a.js"), "export const a = 1;\n", "utf8");
    runGit(["add", "."]);
    runGit(["commit", "-m", "very long commit message one two three four five six seven eight nine ten"]);

    // Compute exact stable length so gitBudget lands right on "Git: ...\nWorking tree: clean\nRecent commits:\n  ... [git capped]"
    const stableOnlySnap = await buildWorkspaceSnapshot(gitDir, { omitGit: true, maxChars: 1500 });
    const tightMaxChars = stableOnlySnap.length + 74;
    const tightSnap = await buildWorkspaceSnapshot(gitDir, { maxChars: tightMaxChars, gitTimeoutMs: 2000 });
    assert.ok(tightSnap.includes("Git: branch"), tightSnap);
    assert.equal(
      /Recent commits:\s*(?:\n\s*\.\.\. \[git capped\]|$)/.test(tightSnap),
      false,
      `Must not emit dangling 'Recent commits:' header with 0 commits:\n${tightSnap}`
    );

    // 6C. Core hubs capped <= 160 B UTF-8 with long paths
    const hubsDir = path.join(dir, "long-hubs");
    for (let i = 0; i < 6; i++) {
      const sub = path.join(hubsDir, `packages/very-long-workspace-subsystem-module-${i}/src/internal`);
      fs.mkdirSync(sub, { recursive: true });
      fs.writeFileSync(path.join(sub, `core-service-handler-${i}.js`), `export const h${i} = ${i};\n`, "utf8");
    }
    for (let c = 0; c < 4; c++) {
      const imports = Array.from(
        { length: 6 },
        (_, i) => `import { h${i} } from "./packages/very-long-workspace-subsystem-module-${i}/src/internal/core-service-handler-${i}.js";`
      ).join("\n");
      fs.writeFileSync(path.join(hubsDir, `consumer-${c}.js`), `${imports}\nconsole.log(${c});\n`, "utf8");
    }
    const hubsRes = buildRepoHotspots(hubsDir, { maxFiles: 50, maxHubs: 5 });
    assert.ok(hubsRes.summary.startsWith("Core hubs ("), hubsRes.summary);
    assert.ok(
      Buffer.byteLength(hubsRes.summary, "utf8") <= 160,
      `Core hubs summary must stay <= 160 B UTF-8, got ${Buffer.byteLength(hubsRes.summary, "utf8")} B: ${hubsRes.summary}`
    );
    assert.equal(hubsRes.summary.includes("\uFFFD"), false);
  } finally {
    safeRm(dir);
  }
});

test("7. prefix-budget UI probe, swarm env stripping, --defaults mode, and Turn-0 gate headroom", async () => {
  const tmpDir = makeTempDir("agy-v1209-pb-");
  try {
    const customCfg = path.join(tmpDir, "custom-config.json");
    fs.writeFileSync(customCfg, JSON.stringify({ stablePrefixOnly: true }), "utf8");

    // 7A. --defaults ignores AGY_DART_CONFIG_PATH(stablePrefixOnly:true) AND strips swarm/conversation env vars
    const defaultsCli = spawnSync(
      process.execPath,
      [path.join(ROOT, "scripts", "prefix-budget.mjs"), "--defaults", "--json"],
      {
        encoding: "utf8",
        windowsHide: true,
        env: {
          ...process.env,
          AGY_DART_DISABLE_COMPILE_CACHE: "1",
          AGY_DART_CONFIG_PATH: customCfg,
          AGY_DART_STABLE_PREFIX_ONLY: "1",
          ANTIGRAVITY_SWARM_WORKER: "lane4-tokens",
          ANTIGRAVITY_ROOT_CONVERSATION_ID: "root-conv-123",
          ANTIGRAVITY_CONVERSATION_ID: "worker-conv-456"
        }
      }
    );
    assert.equal(defaultsCli.status, 0, defaultsCli.stderr);
    const defaultsReport = JSON.parse(defaultsCli.stdout);
    assert.equal(defaultsReport.defaultsMode, true);
    assert.equal(defaultsReport.stablePrefixOnly, false, "--defaults must report shipped stablePrefixOnly=false default");
    assert.ok(
      defaultsReport.blocks.startup.volatileBytes > 0,
      "--defaults must strip swarm/conversation env vars and measure real volatile Git tail"
    );

    // 7B. Non-defaults mode still honors AGY_DART_CONFIG_PATH AND strips swarm env vars when stablePrefixOnly=false
    const falseCfg = path.join(tmpDir, "false-config.json");
    fs.writeFileSync(falseCfg, JSON.stringify({ stablePrefixOnly: false }), "utf8");
    const swarmEnv = {
      ...process.env,
      AGY_DART_DISABLE_COMPILE_CACHE: "1",
      AGY_DART_CONFIG_PATH: falseCfg,
      ANTIGRAVITY_SWARM_WORKER: "lane4-tokens",
      ANTIGRAVITY_ROOT_CONVERSATION_ID: "root-conv-123",
      ANTIGRAVITY_CONVERSATION_ID: "worker-conv-456"
    };
    delete swarmEnv.AGY_DART_STABLE_PREFIX_ONLY;
    const swarmStrippedCli = spawnSync(
      process.execPath,
      [path.join(ROOT, "scripts", "prefix-budget.mjs"), "--json"],
      { encoding: "utf8", windowsHide: true, env: swarmEnv }
    );
    assert.equal(swarmStrippedCli.status, 0, swarmStrippedCli.stderr);
    const swarmReport = JSON.parse(swarmStrippedCli.stdout);
    assert.equal(swarmReport.defaultsMode, false);
    assert.equal(swarmReport.stablePrefixOnly, false);
    assert.ok(
      swarmReport.blocks.startup.volatileBytes > 0,
      "runSessionStartHook must strip ANTIGRAVITY_SWARM_WORKER / ROOT / CONVERSATION_ID so volatile tail is audited"
    );

    // 7C. UI-host capability probe + resources/list accounting
    const ui = defaultsReport.blocks.mcpUi;
    assert.ok(ui && ui.probed === true, "prefix-budget must probe UI-capable context server");
    assert.equal(ui.extensionId, "io.modelcontextprotocol/ui");
    assert.equal(ui.canonical, true);
    assert.ok(ui.toolsDeltaBytes > 0 && ui.toolsDeltaTokens > 0, "Expected positive _meta.ui tool delta");
    assert.equal(ui.resourceCount, 1);
    assert.deepEqual(ui.resourceUris, ["ui://agy-dart/diagnostics.html"]);
    assert.ok(ui.resourcesBytes > 0 && ui.resourcesTokens > 0);
    assert.equal(ui.deltaBytes, ui.toolsDeltaBytes + ui.resourcesBytes);
    assert.equal(ui.deltaTokens, ui.toolsDeltaTokens + ui.resourcesTokens);
    assert.equal(defaultsReport.totalTokensWithUi, defaultsReport.totalTokensWithMetadata + ui.deltaTokens);

    // 7D. Turn-0 gate headroom & tightened SERVER_INSTRUCTIONS / AGENTS.md
    assert.ok(
      defaultsReport.blocks.brake.tokens < 370,
      `rules/AGENTS.md must stay < 370 tok for headroom, got ${defaultsReport.blocks.brake.tokens}`
    );
    assert.ok(
      defaultsReport.blocks.tools.fast.bytes < 3030,
      `fast/mcp-server.mjs tools/list must stay < 3030 B for headroom, got ${defaultsReport.blocks.tools.fast.bytes}`
    );
    assert.ok(
      defaultsReport.blocks.mcpInstructions.context.bytes <= 110,
      `context SERVER_INSTRUCTIONS must stay <= 110 B, got ${defaultsReport.blocks.mcpInstructions.context.bytes}`
    );

    const agentsMd = fs.readFileSync(path.join(ROOT, "rules", "AGENTS.md"), "utf8");
    assert.ok(
      agentsMd.includes("[agy-dart post-compact anchor]") && agentsMd.includes("ctx_resume"),
      "rules/AGENTS.md must soften post-compact ctx_resume guidance relative to [agy-dart post-compact anchor]"
    );

    // Programmatic auditPrefixBudget({ defaults: true }) matches CLI contract
    const apiDefaults = await auditPrefixBudget(ROOT, { defaults: true });
    assert.equal(apiDefaults.defaultsMode, true);
    assert.equal(apiDefaults.blocks.mcpUi.probed, true);
    assert.equal(apiDefaults.toolsFingerprint, defaultsReport.toolsFingerprint);
  } finally {
    safeRm(tmpDir);
  }
});
