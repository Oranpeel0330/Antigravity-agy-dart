import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  checkVersionConsistency,
  collectImportGraph,
  extractLocalSpecifiers,
  isCoveredByPackageFiles,
  scanLocalSpecifiers,
  verifyPackageManifest
} from "../scripts/verify-package-graph.mjs";
import { auditPrefixBudget } from "../scripts/prefix-budget.mjs";
import { inspectHookSource } from "../scripts/cache-audit.mjs";
import {
  computeBriefMetrics,
  discoverWorkspaceSourceFiles,
  renderGeneratedSections,
  syncBriefFile
} from "../scripts/gen-review-brief.mjs";
import { DEVTOOLS_FILES, RUNTIME_FILES } from "../scripts/install.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function safeRmDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {}
}

function writeFileDeep(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

function buildMinimalValidPackageFixture(tmpDir, version = "1.20.2") {
  const runtimeFiles = [
    "plugin.json",
    "mcp_config.json",
    "hooks.json",
    "package.json",
    "context/server.js",
    "context/ui/diagnostics.html",
    "fast/mcp-server.mjs",
    "hooks/stop.mjs",
    "dsh/plugin.mjs",
    "sidecars/dashboard/sidecar.json",
    "sidecars/dashboard/server.mjs",
    "sidecars/dashboard/ui/styles.css",
    "sidecars/dashboard/popout-island-win.ps1",
    "scripts/package-manifest.json",
    "scripts/install.mjs",
    "scripts/targets/index.mjs"
  ];
  const devtoolsFiles = ["bin/agy-dart.mjs"];

  writeFileDeep(
    path.join(tmpDir, "package.json"),
    JSON.stringify(
      {
        name: "agy-dart-fixture",
        version,
        type: "module",
        bin: { "agy-dart": "./bin/agy-dart.mjs" },
        files: [
          "bin/",
          "context/",
          "dsh/",
          "fast/",
          "hooks/",
          "scripts/",
          "sidecars/",
          "*.json",
          "!**/__pycache__/**",
          "!**/*.py[cod]"
        ]
      },
      null,
      2
    )
  );
  writeFileDeep(path.join(tmpDir, "plugin.json"), JSON.stringify({ name: "agy-dart", version }, null, 2));
  writeFileDeep(
    path.join(tmpDir, "mcp_config.json"),
    JSON.stringify({
      mcpServers: {
        fast: { command: "node", args: ["${PLUGIN_ROOT}/fast/mcp-server.mjs"] },
        context: { command: "node", args: ["${PLUGIN_ROOT}/context/server.js"] }
      }
    })
  );
  writeFileDeep(
    path.join(tmpDir, "hooks.json"),
    JSON.stringify({
      "agy-dart": {
        Stop: [{ type: "command", command: "node ${PLUGIN_ROOT}/hooks/stop.mjs" }]
      }
    })
  );
  writeFileDeep(
    path.join(tmpDir, "sidecars/dashboard/sidecar.json"),
    JSON.stringify({ command: "node", args: ["server.mjs"] })
  );
  writeFileDeep(
    path.join(tmpDir, "context/ui/diagnostics.html"),
    `<script>sendRequest("ui/initialize", { appInfo: { name: "agy-dart-diagnostics", version: "${version}" } });</script>\n`
  );
  writeFileDeep(
    path.join(tmpDir, "context/server.js"),
    'import path from "node:path";\nconst UI = path.join(import.meta.dirname, "ui");\nexport const H = path.join(UI, "diagnostics.html");\n'
  );
  writeFileDeep(path.join(tmpDir, "fast/mcp-server.mjs"), "export const ok = true;\n");
  writeFileDeep(path.join(tmpDir, "hooks/stop.mjs"), "export const ok = true;\n");
  writeFileDeep(path.join(tmpDir, "dsh/plugin.mjs"), "export const ok = true;\n");
  writeFileDeep(
    path.join(tmpDir, "sidecars/dashboard/server.mjs"),
    [
      'import path from "node:path";',
      'import { fileURLToPath } from "node:url";',
      "const __selfDir = path.dirname(fileURLToPath(import.meta.url));",
      'const UI_DIR = path.join(__selfDir, "ui");',
      'export const CSS = path.join(UI_DIR, "styles.css");',
      'export const PS1 = path.resolve(__selfDir, "popout-island-win.ps1");'
    ].join("\n") + "\n"
  );
  writeFileDeep(path.join(tmpDir, "sidecars/dashboard/ui/styles.css"), ":root { font-family: 'Source Han Sans CN', sans-serif; }\n");
  writeFileDeep(path.join(tmpDir, "sidecars/dashboard/popout-island-win.ps1"), "# island\n");
  writeFileDeep(path.join(tmpDir, "scripts/install.mjs"), "export const ok = true;\n");
  writeFileDeep(path.join(tmpDir, "scripts/targets/index.mjs"), "export const ok = true;\n");
  writeFileDeep(path.join(tmpDir, "bin/agy-dart.mjs"), "export const cli = true;\n");
  writeFileDeep(
    path.join(tmpDir, "scripts/package-manifest.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        runtimeFiles,
        devtoolsFiles,
        runtimeAssets: ["dsh/plugin.mjs"],
        targetModules: ["scripts/targets/index.mjs"],
        fastMcpTools: ["batch_search"],
        contextMcpTools: ["ctx_stats"]
      },
      null,
      2
    )
  );
}

// ============================================================================
// F-15: verify-package-graph.mjs directory alias reachability, files[] & version consistency
// ============================================================================

test("F-15a: scanLocalSpecifiers resolves directory alias constants (UI_DIR, __popoutModuleDir, chained) and .css/.ps1/.svg/.html assets", (t) => {
  const tmpDir = makeTempDir("agy-f15-aliases-");
  t.after(() => safeRmDir(tmpDir));

  for (const rel of [
    "sidecars/dashboard/ui/styles.css",
    "sidecars/dashboard/ui/app.js",
    "sidecars/dashboard/ui/icon.svg",
    "sidecars/dashboard/ui/panel.html",
    "sidecars/dashboard/popout-island-win.ps1",
    "sidecars/dashboard/popout-island-mac.js",
    "sidecars/dashboard/sub/deep/helper.ps1"
  ]) {
    writeFileDeep(path.join(tmpDir, rel), "// asset\n");
  }

  const entryAbs = path.join(tmpDir, "sidecars/dashboard/server.mjs");
  const src = [
    'import path, { join, resolve, dirname } from "node:path";',
    'import { fileURLToPath } from "node:url";',
    "const __selfPath = path.resolve(fileURLToPath(import.meta.url));",
    "const __dirname = path.dirname(__selfPath);",
    'const UI_DIR = path.join(__dirname, "ui");',
    "const __popoutModuleDir = dirname(fileURLToPath(import.meta.url));",
    'const SUB_DIR = join(import.meta.dirname, "sub");',
    'const DEEP_DIR = resolve(SUB_DIR, "deep");',
    "const ASSETS = {",
    '  css: path.join(UI_DIR, "styles.css"),',
    '  js: path.join(UI_DIR, "app.js"),',
    '  svg: path.join(UI_DIR, "icon.svg"),',
    '  html: path.join(UI_DIR, "panel.html"),',
    '  missing: path.join(UI_DIR, "nonexistent.css")',
    "};",
    'export const WIN = path.resolve(__popoutModuleDir, "popout-island-win.ps1");',
    'export const MAC = resolve(__popoutModuleDir, "popout-island-mac.js");',
    'export const DEEP = join(DEEP_DIR, "helper.ps1");'
  ].join("\n");

  const scanned = scanLocalSpecifiers(src, entryAbs, tmpDir);
  assert.deepEqual(scanned.unresolved, []);
  assert.deepEqual(scanned.resolved, [
    "sidecars/dashboard/popout-island-mac.js",
    "sidecars/dashboard/popout-island-win.ps1",
    "sidecars/dashboard/sub/deep/helper.ps1",
    "sidecars/dashboard/ui/app.js",
    "sidecars/dashboard/ui/icon.svg",
    "sidecars/dashboard/ui/panel.html",
    "sidecars/dashboard/ui/styles.css"
  ]);
  assert.deepEqual(extractLocalSpecifiers(src, entryAbs, tmpDir), scanned.resolved);

  // Real repo graph: sidecars/dashboard/server.mjs reaches all /ui/* + popout-island-win.ps1 + popout-island-mac.js
  const sidecarGraph = collectImportGraph(["sidecars/dashboard/server.mjs"], ROOT);
  const reachable = new Set(sidecarGraph.reachable);
  for (const expectedAsset of [
    "assets/logo.svg",
    "sidecars/dashboard/index.html",
    "sidecars/dashboard/ui/styles.css",
    "sidecars/dashboard/ui/theme-init.js",
    "sidecars/dashboard/ui/i18n.js",
    "sidecars/dashboard/ui/search-state.js",
    "sidecars/dashboard/ui/theme-nav.js",
    "sidecars/dashboard/ui/handoff-prompt.js",
    "sidecars/dashboard/ui/popout-worker.js",
    "sidecars/dashboard/ui/app.js",
    "sidecars/dashboard/popout-island-win.ps1",
    "sidecars/dashboard/popout-island-mac.js"
  ]) {
    assert.equal(reachable.has(expectedAsset), true, `Expected ${expectedAsset} to be reachable from sidecars/dashboard/server.mjs`);
  }
});

test("F-15b: verifyPackageManifest validates package.json files[] alignment and multi-file version consistency", (t) => {
  // Unit checks for npm files[] matcher
  const patterns = ["skills/", "sidecars/", "*.json", "LICENSE", "!**/__pycache__/**", "!**/*.py[cod]"];
  assert.equal(isCoveredByPackageFiles("plugin.json", patterns), true);
  assert.equal(isCoveredByPackageFiles("nested/plugin.json", patterns), false);
  assert.equal(isCoveredByPackageFiles("LICENSE", patterns), true);
  assert.equal(isCoveredByPackageFiles("skills/agy-dart/examples/ctx_trace_summary.py", patterns), true);
  assert.equal(isCoveredByPackageFiles("skills/agy-dart/examples/ctx_trace_summary.pyc", patterns), false);
  assert.equal(isCoveredByPackageFiles("skills/__pycache__/x.py", patterns), false);
  assert.equal(isCoveredByPackageFiles("sidecars/dashboard/ui/styles.css", patterns), true);

  // Real repo checks (version consistency + package.json files[] alignment)
  const rootVer = checkVersionConsistency(ROOT);
  assert.equal(rootVer.ok, true, JSON.stringify(rootVer));
  assert.deepEqual(rootVer.mismatches, []);
  assert.equal(rootVer.versions["package.json"], rootVer.versions["plugin.json"]);
  assert.equal(rootVer.versions["package.json"], rootVer.versions["context/ui/diagnostics.html"]);

  const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const uncovered = [...RUNTIME_FILES, ...DEVTOOLS_FILES].filter(
    (rel) => !isCoveredByPackageFiles(rel, rootPkg.files)
  );
  assert.deepEqual(uncovered, [], `All manifest files must be covered by package.json files[], uncovered: ${uncovered.join(", ")}`);

  // Isolated fixture tests for PASS + negative regressions
  const tmpDir = makeTempDir("agy-f15-pkg-");
  t.after(() => safeRmDir(tmpDir));
  buildMinimalValidPackageFixture(tmpDir, "1.20.2");

  const clean = verifyPackageManifest(tmpDir);
  assert.equal(clean.ok, true, JSON.stringify(clean, null, 2));
  assert.deepEqual(clean.missingFromPackageFiles, []);
  assert.deepEqual(clean.versionMismatches, []);
  assert.equal(clean.versions["context/ui/diagnostics.html"], "1.20.2");
  assert.equal(Object.prototype.hasOwnProperty.call(clean.runtimeGraph, "sidecars/dashboard/ui/styles.css"), true);
  assert.equal(Object.prototype.hasOwnProperty.call(clean.runtimeGraph, "sidecars/dashboard/popout-island-win.ps1"), true);

  // Negative 1: drop "sidecars/" from package.json files[] -> fails missingFromPackageFiles
  const pkgPath = path.join(tmpDir, "package.json");
  const origPkgText = fs.readFileSync(pkgPath, "utf8");
  const mutatedPkg = JSON.parse(origPkgText);
  mutatedPkg.files = mutatedPkg.files.filter((f) => f !== "sidecars/");
  fs.writeFileSync(pkgPath, JSON.stringify(mutatedPkg, null, 2), "utf8");
  const missingFilesRes = verifyPackageManifest(tmpDir);
  assert.equal(missingFilesRes.ok, false);
  assert.ok(missingFilesRes.missingFromPackageFiles.includes("sidecars/dashboard/ui/styles.css"));
  assert.ok(missingFilesRes.missingFromPackageFiles.includes("sidecars/dashboard/popout-island-win.ps1"));
  fs.writeFileSync(pkgPath, origPkgText, "utf8");

  // Negative 2: plugin.json version drift -> fails versionMismatches
  const pluginPath = path.join(tmpDir, "plugin.json");
  const origPluginText = fs.readFileSync(pluginPath, "utf8");
  fs.writeFileSync(pluginPath, JSON.stringify({ name: "agy-dart", version: "1.19.0" }, null, 2), "utf8");
  const pluginDrift = verifyPackageManifest(tmpDir);
  assert.equal(pluginDrift.ok, false);
  assert.ok(pluginDrift.versionMismatches.some((m) => m.includes("plugin.json") && m.includes("1.19.0")));
  fs.writeFileSync(pluginPath, origPluginText, "utf8");

  // Negative 3: diagnostics.html hardcoded appInfo.version drift -> fails versionMismatches
  const diagPath = path.join(tmpDir, "context/ui/diagnostics.html");
  const origDiagText = fs.readFileSync(diagPath, "utf8");
  fs.writeFileSync(
    diagPath,
    origDiagText.replace('version: "1.20.2"', 'version: "1.20.1"'),
    "utf8"
  );
  const uiDrift = verifyPackageManifest(tmpDir);
  assert.equal(uiDrift.ok, false);
  assert.ok(uiDrift.versionMismatches.some((m) => m.includes("diagnostics.html") && m.includes("1.20.1")));

  // Negative 4: unparseable diagnostics.html version -> fails versionMismatches
  fs.writeFileSync(diagPath, "<html><body>no appInfo here</body></html>\n", "utf8");
  const uiUnparseable = verifyPackageManifest(tmpDir);
  assert.equal(uiUnparseable.ok, false);
  assert.ok(uiUnparseable.versionMismatches.some((m) => m.includes("diagnostics.html")));
  fs.writeFileSync(diagPath, origDiagText, "utf8");
});

// ============================================================================
// F-16: prefix-budget.mjs metadataTokens & agentCount > 0 gates; cache-audit structural post-compact contract
// ============================================================================

function stageMinimalPrefixBudgetFixture(tmpDir) {
  const linkType = process.platform === "win32" ? "junction" : "dir";
  for (const dirName of ["fast", "hooks", "rules", "skills", "scripts"]) {
    fs.symlinkSync(path.join(ROOT, dirName), path.join(tmpDir, dirName), linkType);
  }
  fs.copyFileSync(path.join(ROOT, "mcp_config.json"), path.join(tmpDir, "mcp_config.json"));
  fs.copyFileSync(path.join(ROOT, "package.json"), path.join(tmpDir, "package.json"));
  fs.mkdirSync(path.join(tmpDir, "context"), { recursive: true });
  fs.symlinkSync(path.join(ROOT, "context", "lib"), path.join(tmpDir, "context", "lib"), linkType);
  fs.copyFileSync(path.join(ROOT, "context", "server.js"), path.join(tmpDir, "context", "server.js"));
}

test("F-16a: prefix-budget.mjs includes metadataTokens in budget gate and fails whenever agentCount > 0 (Issue #1890)", async (t) => {
  const rootReport = await auditPrefixBudget(ROOT, { stableOnly: true });
  assert.equal(
    rootReport.upperBoundWithMetadata,
    Math.ceil(rootReport.totalTokensWithMetadata * (1 + rootReport.errorBandPct / 100))
  );
  assert.equal(rootReport.hasCustomAgents, false);
  assert.equal(rootReport.exceedsBudget, false);
  assert.equal(rootReport.exceedsUpperBound, false);

  const tmpDir = makeTempDir("agy-f16-pb-");
  t.after(() => safeRmDir(tmpDir));
  const cleanCfg = path.join(tmpDir, "config.json");
  fs.writeFileSync(cleanCfg, JSON.stringify({ stablePrefixOnly: true }), "utf8");
  const childEnv = { ...process.env, AGY_DART_CONFIG_PATH: cleanCfg, AGY_DART_DISABLE_COMPILE_CACHE: "1" };

  // Case 1: Core tokens stay well below 4000, but bloated MCP initialize.result.instructions pushes metadata over budget
  const metaOverRoot = path.join(tmpDir, "meta-over");
  fs.mkdirSync(metaOverRoot, { recursive: true });
  stageMinimalPrefixBudgetFixture(metaOverRoot);
  const bloatedInstructions = "instruction-token ".repeat(1100); // ~4950 est. tokens
  const stubCtxServer = `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        instructions: ${JSON.stringify(bloatedInstructions)},
        serverInfo: { name: "stub-context", version: "1.0" }
      }
    }) + "\\n");
  } else if (msg.method === "tools/list") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: msg.id,
      result: { tools: [{ inputSchema: { type: "object" }, name: "ctx_stats" }] }
    }) + "\\n");
  }
});
`;
  fs.writeFileSync(path.join(metaOverRoot, "context", "server.js"), stubCtxServer, "utf8");

  const metaCli = spawnSync(
    process.execPath,
    [path.join(ROOT, "scripts", "prefix-budget.mjs"), "--target", metaOverRoot, "--stable-only", "--json"],
    { encoding: "utf8", windowsHide: true, env: childEnv }
  );
  assert.equal(metaCli.status, 1, `Expected exit 1 when metadataTokens pushes total over budget: ${metaCli.stdout}\n${metaCli.stderr}`);
  const metaReport = JSON.parse(metaCli.stdout);
  assert.ok(metaReport.totalTokens < 4000, `Core totalTokens should stay < 4000, got ${metaReport.totalTokens}`);
  assert.ok(metaReport.upperBoundTokens < 4000, `Core upperBoundTokens should stay < 4000, got ${metaReport.upperBoundTokens}`);
  assert.ok(metaReport.totalTokensWithMetadata > 4000);
  assert.equal(metaReport.exceedsBudget, true);
  assert.equal(metaReport.exceedsUpperBound, true);
  assert.ok(metaReport.warning && metaReport.warning.includes("metadata"));

  // Case 2: Total + metadata stays well under 4000, but agents/*.md exists -> Issue #1890 hard fail (exit 1)
  const agentRoot = path.join(tmpDir, "with-agent");
  fs.mkdirSync(agentRoot, { recursive: true });
  stageMinimalPrefixBudgetFixture(agentRoot);
  writeFileDeep(
    path.join(agentRoot, "agents", "custom-helper.md"),
    "---\nname: custom-helper\ndescription: Triggers Issue #1890 4x quota risk.\n---\nBody\n"
  );
  const agentCli = spawnSync(
    process.execPath,
    [path.join(ROOT, "scripts", "prefix-budget.mjs"), "--target", agentRoot, "--stable-only", "--json"],
    { encoding: "utf8", windowsHide: true, env: childEnv }
  );
  assert.equal(agentCli.status, 1, `Expected exit 1 when agentCount > 0: ${agentCli.stdout}\n${agentCli.stderr}`);
  const agentReport = JSON.parse(agentCli.stdout);
  assert.equal(agentReport.blocks.agentMetadata.agentCount, 1);
  assert.equal(agentReport.hasCustomAgents, true);
  assert.equal(agentReport.exceedsBudget, false);
  assert.equal(agentReport.exceedsUpperBound, false);
  assert.ok(agentReport.warning && agentReport.warning.includes("#1890"));
});

test("F-16b: cache-audit inspectHookSource uses structural cold-boundary post-compact contract decoupled from private identifiers", () => {
  // 1. Source decoupling check: none of the 4 fragile private identifiers remain in scripts/cache-audit.mjs
  const auditSrc = fs.readFileSync(path.join(ROOT, "scripts", "cache-audit.mjs"), "utf8");
  for (const privateId of [
    "postCompactAutoInject",
    "compactionEpisodeKey",
    "compact_anchor_injected",
    "buildPostCompactAnchorText"
  ]) {
    assert.equal(
      auditSrc.includes(privateId),
      false,
      `scripts/cache-audit.mjs must NOT hardcode private identifier '${privateId}'`
    );
  }

  // 2. Real hooks/pre-invocation.mjs passes cleanly
  const realPreInv = fs.readFileSync(path.join(ROOT, "hooks", "pre-invocation.mjs"), "utf8");
  const realRes = inspectHookSource(realPreInv, ".mjs");
  assert.equal(realRes.writesNonEmptySystemMessage, false);
  assert.equal(realRes.uiOnlySafe, true);
  assert.equal(realRes.postCompactColdBoundarySafe, true);
  assert.equal(realRes.injectsDynamicSystemMessage, false);

  // 3. Renaming ALL 4 private identifiers in hooks/pre-invocation.mjs still satisfies the structural contract
  const renamedPreInv = realPreInv
    .replaceAll("postCompactAutoInject", "reinjectOnColdBoundary")
    .replaceAll("compactionEpisodeKey", "compactBoundaryId")
    .replaceAll("compact_anchor_injected", "once_per_boundary_key")
    .replaceAll("buildPostCompactAnchorText", "renderRecoveryAnchor");
  const renamedRes = inspectHookSource(renamedPreInv, ".mjs");
  assert.equal(renamedRes.writesNonEmptySystemMessage, false);
  assert.equal(renamedRes.uiOnlySafe, true);
  assert.equal(renamedRes.postCompactColdBoundarySafe, true);
  assert.equal(renamedRes.injectsDynamicSystemMessage, false);

  // 4. Independent clean cold-boundary hook using Set.has + Set.add passes
  const cleanThirdParty = `
    if (afterCompactEpoch && !seenEpochs.has(afterCompactEpoch)) {
      seenEpochs.add(afterCompactEpoch);
      const summary = buildStaticRecovery();
      emit({ systemMessage: { systemMessage: summary } });
    }
  `;
  const thirdRes = inspectHookSource(cleanThirdParty, ".mjs");
  assert.equal(thirdRes.writesNonEmptySystemMessage, false);
  assert.equal(thirdRes.postCompactColdBoundarySafe, true);

  // 5. Strict negative checks against ordinary or incomplete mid-session systemMessage writes
  const ordinaryMidSession = `
    if (shouldWarn) {
      emit({ systemMessage: "Remember to run tests" });
    }
  `;
  assert.equal(inspectHookSource(ordinaryMidSession, ".mjs").writesNonEmptySystemMessage, true);

  const deadCompactionMention = `
    function unrelated() {
      if (compactionEpisode && prev !== compactionEpisode) {
        store.setMeta("k", compactionEpisode);
      }
    }
    emit({ systemMessage: "mid-session leak" });
  `;
  assert.equal(inspectHookSource(deadCompactionMention, ".mjs").writesNonEmptySystemMessage, true);

  const missingDedup = `
    if (compactionEpisode) {
      emit({ systemMessage: anchorText });
    }
  `;
  assert.equal(inspectHookSource(missingDedup, ".mjs").writesNonEmptySystemMessage, true);

  const missingPersist = `
    if (compactionEpisode && prevEpisode !== compactionEpisode) {
      emit({ systemMessage: anchorText });
    }
  `;
  assert.equal(inspectHookSource(missingPersist, ".mjs").writesNonEmptySystemMessage, true);

  const siblingOnlyPersist = `
    if (compactionEpisode && prevEpisode !== compactionEpisode) {
      if (alreadyResumed) {
        store.setMeta("k", compactionEpisode);
      } else {
        emit({ systemMessage: anchorText });
      }
    }
  `;
  assert.equal(inspectHookSource(siblingOnlyPersist, ".mjs").writesNonEmptySystemMessage, true);

  const negatedCompactionGate = `
    if (!isCompacting && prevTurn !== currTurn) {
      store.setMeta("k", currTurn);
      emit({ systemMessage: "mid-session spam" });
    }
  `;
  assert.equal(inspectHookSource(negatedCompactionGate, ".mjs").writesNonEmptySystemMessage, true);

  const mixedUserMarkdown = `
    if (compactionEpisode && prevEpisode !== compactionEpisode) {
      store.setMeta("k", compactionEpisode);
      emit({ systemMessage: anchorText, metadata: { user_markdown: "hi" } });
    }
  `;
  assert.equal(inspectHookSource(mixedUserMarkdown, ".mjs").writesNonEmptySystemMessage, true);

  // 6. Volatile dataflow into a post-compact anchor is STILL caught as dynamic injection
  const dynamicPostCompact = `
    if (compactionEpisode && prevEpisode !== compactionEpisode) {
      store.setMeta("k", compactionEpisode);
      const anchor = "Recovered at " + Date.now();
      emit({ systemMessage: { systemMessage: anchor } });
    }
  `;
  const dynRes = inspectHookSource(dynamicPostCompact, ".mjs");
  assert.equal(dynRes.injectsDynamicSystemMessage, true);
  assert.ok(dynRes.dynamicPatterns.includes("Date.now"));
});

test("deferred cold anchor audit follows the staged value, mandatory episode and transaction marker", () => {
  const source = [
    'let outbound = null;',
    'if (turnZero && Boolean(compactBoundaryId) && (first || retry)) {',
    '  const message = makeSummary();',
    '  outbound = { slot: sessionSlot, body: message };',
    '}',
    'if (outbound) {',
    '  db._withWriteTx(() => {',
    '    const saved = db.getTimedMeta(outbound.slot, "");',
    '    if (saved === compactBoundaryId) return;',
    '    if (busy) { return; }',
    '    db.setTimedMeta(outbound.slot, compactBoundaryId);',
    '    if (outbound.body && !wrote) { emit({ systemMessage: outbound.body }); }',
    '  });',
    '}'
  ].join("\n");
  assert.equal(inspectHookSource(source, ".mjs").postCompactColdBoundarySafe, true);
  for (const [from, to] of [
    ["turnZero && Boolean(compactBoundaryId)", "turnZero || Boolean(compactBoundaryId)"],
    ["Boolean(compactBoundaryId)", "!Boolean(compactBoundaryId)"],
    ["if (outbound) {", "outbound = { slot: sessionSlot, body: warmMessage };\nif (outbound) {"],
    ["const saved = ", "outbound.body = warmMessage;\nconst saved = "],
    ["const saved = ", "mutate(outbound);\nconst saved = "],
    ["db._withWriteTx(", "withoutTransaction("],
    ["if (saved === compactBoundaryId) return;", "if (saved === differentEpoch) return;"],
    ["db.setTimedMeta(outbound.slot, compactBoundaryId);", "if (busy) { db.setTimedMeta(outbound.slot, compactBoundaryId); }"],
    ["db.setTimedMeta(outbound.slot", "otherDb.setTimedMeta(outbound.slot"],
    ["db.setTimedMeta(outbound.slot", "db.setTimedMeta(other.slot"],
    ["emit({ systemMessage: outbound.body })", "emit({ systemMessage: hotMessage })"]
  ]) {
    const audit = inspectHookSource(source.replace(from, to), ".mjs");
    assert.equal(audit.writesNonEmptySystemMessage, true, to);
    assert.equal(audit.postCompactColdBoundarySafe, false, to);
  }
  for (const dynamic of ["Date.now()", "Math.random().toString(36)"]) {
    const alias = "const fragment = " + dynamic + "; const message = 'Resume ' + fragment;";
    const volatile = inspectHookSource(source.replace("const message = makeSummary();", alias), ".mjs");
    assert.equal(volatile.injectsDynamicSystemMessage, true, dynamic);
  }
});

// ============================================================================
// F-17: gen-review-brief.mjs .css/.ps1/.sh coverage & cold-boundary alignment
// ============================================================================

test("F-17: gen-review-brief.mjs scans .css/.ps1/.sh files, tracks all workspace sources, and flags untracked script/style drift", (t) => {
  const discovered = discoverWorkspaceSourceFiles(ROOT);
  for (const expected of [
    "sidecars/dashboard/ui/styles.css",
    "sidecars/dashboard/popout-island-win.ps1",
    "install.ps1",
    "install.sh"
  ]) {
    assert.equal(discovered.includes(expected), true, `discoverWorkspaceSourceFiles must include ${expected}`);
  }

  const metrics = computeBriefMetrics(ROOT);
  assert.deepEqual(metrics.untrackedSourceFiles, []);
  assert.ok(metrics.fileLineCounts["sidecars/dashboard/ui/styles.css"] > 1000);
  assert.ok(metrics.fileLineCounts["sidecars/dashboard/popout-island-win.ps1"] > 1000);
  assert.ok(metrics.fileLineCounts["install.ps1"] > 20);
  assert.ok(metrics.fileLineCounts["install.sh"] > 20);
  assert.equal(Object.prototype.hasOwnProperty.call(metrics.fileLineCounts, "context/lib/check-identity.js"), true);

  // Rendered code map reflects v1.20 cold-boundary post-compact exception
  const rendered = renderGeneratedSections(ROOT);
  assert.ok(rendered.codeMap.includes("sidecars/dashboard/ui/styles.css"));
  assert.ok(rendered.codeMap.includes("sidecars/dashboard/popout-island-win.ps1"));
  assert.ok(rendered.codeMap.includes("install.ps1"));
  assert.ok(rendered.codeMap.includes("install.sh"));
  assert.ok(rendered.codeMap.includes("context/lib/check-identity.js"));
  assert.match(rendered.codeMap, /冷边界/);

  // Negative drift check in isolated temp repo: untracked .css, .ps1, .sh files fail syncBriefFile --check
  const tmpRepo = makeTempDir("agy-f17-brief-");
  t.after(() => safeRmDir(tmpRepo));
  fs.copyFileSync(path.join(ROOT, "package.json"), path.join(tmpRepo, "package.json"));
  fs.copyFileSync(path.join(ROOT, "AI_REVIEW_BRIEF.md"), path.join(tmpRepo, "AI_REVIEW_BRIEF.md"));
  syncBriefFile(tmpRepo, { write: true });
  assert.equal(syncBriefFile(tmpRepo, { write: false }).inSync, true);

  writeFileDeep(path.join(tmpRepo, "orphan.css"), "body { color: #000; }\n");
  writeFileDeep(path.join(tmpRepo, "orphan.ps1"), "Write-Output 'hi'\n");
  writeFileDeep(path.join(tmpRepo, "orphan.sh"), "echo hi\n");
  const drifted = syncBriefFile(tmpRepo, { write: false });
  assert.equal(drifted.inSync, false);
  assert.deepEqual(drifted.metrics.untrackedSourceFiles, ["orphan.css", "orphan.ps1", "orphan.sh"]);
});

// ============================================================================
// P3.12: Docs & install.ps1 parity
// ============================================================================

test("P3.12: SECURITY.md, READMEs, THIRD_PARTY_NOTICES.md, and install.ps1 status routing stay aligned", (t) => {
  // 1. SECURITY.md covers 1.20.x while preserving Wave2-L01 1.9.x/1.8.x/<1.8.0 rows
  const securityMd = fs.readFileSync(path.join(ROOT, "SECURITY.md"), "utf8");
  assert.match(securityMd, /\|\s*`1\.20\.x`\s*\|\s*Yes\s*\|/);
  assert.match(securityMd, /\|\s*`1\.9\.x`\s*\|\s*Yes\s*\|/);
  assert.match(securityMd, /\|\s*`1\.8\.x`\s*\|\s*Yes\s*\|/);
  assert.match(securityMd, /\|\s*`< 1\.8\.0`\s*\|\s*Upgrade recommended\s*\|/);

  // 2. README.md & README.zh-CN.md Settings section stays synced at 16 synced themes (8 palettes x Light/Dark)
  const readmeEn = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  const readmeZh = fs.readFileSync(path.join(ROOT, "README.zh-CN.md"), "utf8");
  assert.doesNotMatch(readmeEn, /\b6 synced themes/, "README.md must not claim 6 synced themes");
  assert.match(readmeEn, /16 synced themes/);
  assert.match(readmeEn, /8 palettes/);
  assert.equal(readmeZh.includes("6 套配色同步"), false, "README.zh-CN.md must not claim 6 套配色同步");
  assert.match(readmeZh, /16 套同步配色/);
  assert.match(readmeZh, /8 套色板/);

  // 3. THIRD_PARTY_NOTICES.md removes stale #L2402 anchor & updates 7-policy -> 9-policy
  const notices = fs.readFileSync(path.join(ROOT, "THIRD_PARTY_NOTICES.md"), "utf8");
  assert.equal(notices.includes("#L2402"), false, "THIRD_PARTY_NOTICES.md must not contain stale #L2402 anchor");
  assert.ok(notices.includes("(context/lib/store/settings-maintenance.js)"));
  assert.equal(notices.includes("7-policy"), false, "THIRD_PARTY_NOTICES.md must not say 7-policy");
  assert.ok(notices.includes("9-policy"));

  // 4. install.ps1 ValidateSet includes "status", forwards --json on status, and stays non-interactive
  const ps1Src = fs.readFileSync(path.join(ROOT, "install.ps1"), "utf8");
  assert.match(ps1Src, /\[ValidateSet\([^)]*"status"[^)]*\)\]/);
  assert.match(ps1Src, /\$Command\s*-eq\s*"status"/);
  assert.equal(/Read-Host/i.test(ps1Src), false);

  // Live non-interactive execution on Windows with isolated temp project dir
  if (process.platform === "win32") {
    const tmpDir = makeTempDir("agy-p312-ps1-");
    t.after(() => safeRmDir(tmpDir));
    const emptyProj = path.join(tmpDir, "empty-proj");
    fs.mkdirSync(emptyProj, { recursive: true });
    const powershellExe = path.join(
      process.env.SystemRoot || "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe"
    );
    const strippedEnv = {
      ...process.env,
      HOME: tmpDir,
      USERPROFILE: tmpDir,
      AGY_DART_DISABLE_COMPILE_CACHE: "1"
    };
    const statusRes = spawnSync(
      powershellExe,
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        path.join(ROOT, "install.ps1"),
        "-Command",
        "status",
        "-Json",
        "-Project",
        emptyProj
      ],
      { encoding: "utf8", windowsHide: true, env: strippedEnv }
    );
    // Uninstalled project returns exit 1 with structured JSON `{ ok: false, installed: false, ... }`
    assert.equal(statusRes.status, 1, `Expected status exit 1 on uninstalled project, stderr: ${statusRes.stderr}`);
    const parsed = JSON.parse(statusRes.stdout);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.installed, false);
  }
});
