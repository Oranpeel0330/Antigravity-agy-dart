import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  FILTER_RULES,
  MAX_FILTERED_OUTPUT_BYTES,
  applyFilterRule,
  compactPassingGradleOutput,
  getGlobalFilterRulesPath,
  inspectGlobalFilterRules,
  isFailureAnchorLine,
  loadGlobalFilterRules,
  loadProjectFilterRules,
  matchFilterRule
} from "../hooks/filter-rules.mjs";
import { evaluatePreToolPayload } from "../hooks/pre-tool-use.mjs";
import { ContextModeStore } from "../context/lib/store.js";
import { createTools } from "../context/lib/tools.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function makeTmpDir(prefix = "agy-issue33-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanupDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

function hasLoneSurrogate(str) {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

test("1. global filters.json: path resolution, fallback, merge, project-overrides-global by id, home dedup, and fail-open", () => {
  const tmpRoot = makeTmpDir("agy-i33-global-");
  const fakeHome = path.join(tmpRoot, "home");
  const projEmpty = path.join(tmpRoot, "proj-empty");
  const projOverride = path.join(tmpRoot, "proj-override");
  const projSub = path.join(projEmpty, "sub");
  const globalCfgDir = path.join(fakeHome, ".agy-dart");
  const globalPath = path.join(globalCfgDir, "filters.json");

  fs.mkdirSync(globalCfgDir, { recursive: true });
  fs.mkdirSync(projSub, { recursive: true });
  fs.mkdirSync(path.join(projOverride, ".agy-dart"), { recursive: true });

  const fakeEnv = { HOME: fakeHome, USERPROFILE: fakeHome };

  try {
    // Path resolution: default ~/.agy-dart/filters.json, env AGY_DART_FILTERS_PATH, ~/ expansion, explicit globalFiltersPath
    assert.equal(getGlobalFilterRulesPath({ env: fakeEnv }), path.resolve(globalPath));
    assert.equal(
      getGlobalFilterRulesPath({ env: { ...fakeEnv, AGY_DART_FILTERS_PATH: "~/custom/f.json" } }),
      path.resolve(path.join(fakeHome, "custom", "f.json"))
    );
    const explicitPath = path.join(tmpRoot, "explicit-filters.json");
    assert.equal(getGlobalFilterRulesPath({ env: fakeEnv, globalFiltersPath: explicitPath }), path.resolve(explicitPath));

    // Write global rules (2 valid + 1 ReDoS rejected + 1 invalid id rejected)
    fs.writeFileSync(
      globalPath,
      JSON.stringify({
        rules: [
          {
            id: "global-only",
            match: "^myglobal\\b",
            keep: "G_KEEP|G_ERR",
            drop: "^gtrace:",
            maxLines: 30
          },
          {
            id: "shared-tool",
            match: "^sharedtool\\b",
            keep: "GLOBAL_KEEP",
            drop: "^noise:",
            maxLines: 30
          },
          {
            id: "broken-override",
            match: "^brokenov\\b",
            keep: "GLOBAL_FALLBACK_OK",
            maxLines: 20
          },
          {
            id: "evil-redos",
            match: "(a+)+$"
          },
          {
            id: "bad;id",
            match: "^noop\\b"
          }
        ]
      }),
      "utf8"
    );

    const gDiag = inspectGlobalFilterRules({ env: fakeEnv });
    assert.equal(gDiag.exists, true);
    assert.equal(gDiag.error, null);
    assert.equal(gDiag.loadedCount, 3);
    assert.equal(gDiag.rejectedCount, 2);

    const gLoaded = loadGlobalFilterRules({ env: fakeEnv });
    assert.equal(gLoaded.length, 3);

    // Backward compatibility: loadProjectFilterRules(projEmpty) remains strictly project-local ([])
    assert.deepEqual(loadProjectFilterRules(projEmpty), []);

    // Fallback when project has no .agy-dart/filters.json (direct, cd &&, Set-Location ;)
    const mGlobal = matchFilterRule("myglobal run --all", { cwd: projEmpty, env: fakeEnv });
    assert.equal(mGlobal?.rule.id, "custom:global-only");
    const mCdGlobal = matchFilterRule("cd sub && myglobal run 2>&1", { cwd: projEmpty, env: fakeEnv });
    assert.equal(mCdGlobal?.rule.id, "custom:global-only");
    const mSetLocGlobal = matchFilterRule("Set-Location sub; myglobal run", { cwd: projEmpty, env: fakeEnv });
    assert.equal(mSetLocGlobal?.rule.id, "custom:global-only");

    const appliedGlobal = applyFilterRule(
      "custom:global-only",
      "gtrace: noisy 1\ngtrace: noisy 2\nG_KEEP: important result\n",
      "",
      0,
      { cwd: projEmpty, env: fakeEnv, command: "myglobal run --all" }
    );
    assert.ok(appliedGlobal.filteredText.includes("G_KEEP: important result"));
    assert.ok(!appliedGlobal.filteredText.includes("gtrace: noisy"));

    // Merge + project-overrides-global by id:
    // - proj-only works alongside global-only
    // - shared-tool in project narrows match to `^sharedtool\s+build\b` and overrides global's `shared-tool`
    // - broken-override in project has invalid ReDoS regex -> fail-open so global's valid broken-override stays active
    fs.writeFileSync(
      path.join(projOverride, ".agy-dart", "filters.json"),
      JSON.stringify({
        rules: [
          {
            id: "proj-only",
            match: "^myproj\\b",
            keep: "PROJ_ONLY_KEEP",
            maxLines: 20
          },
          {
            id: "shared-tool",
            match: "^sharedtool\\s+build\\b",
            keep: "PROJECT_KEEP",
            drop: "^noise:",
            maxLines: 20
          },
          {
            id: "broken-override",
            match: "(a+)+$"
          }
        ]
      }),
      "utf8"
    );

    assert.equal(matchFilterRule("myproj run", { cwd: projOverride, env: fakeEnv })?.rule.id, "custom:proj-only");
    assert.equal(matchFilterRule("myglobal run", { cwd: projOverride, env: fakeEnv })?.rule.id, "custom:global-only");
    assert.equal(matchFilterRule("sharedtool build", { cwd: projOverride, env: fakeEnv })?.rule.id, "custom:shared-tool");
    // True ID override: project narrowed `shared-tool` to `build`, so `sharedtool lint` MUST NOT fall back to global `shared-tool`
    assert.equal(
      matchFilterRule("sharedtool lint", { cwd: projOverride, env: fakeEnv }),
      null,
      "Project rule with matching id must override global rule rather than falling back to shadowed global id"
    );
    // Apply chooses project's shared-tool definition
    const appliedOverride = applyFilterRule(
      "custom:shared-tool",
      "noise: 1\nGLOBAL_KEEP: old\nPROJECT_KEEP: new\n",
      "",
      0,
      { cwd: projOverride, env: fakeEnv, command: "sharedtool build" }
    );
    assert.ok(appliedOverride.filteredText.includes("PROJECT_KEEP: new"));
    assert.ok(!appliedOverride.filteredText.includes("GLOBAL_KEEP: old"));

    // Rejected project rule fails open and does NOT shadow valid global rule of same id
    assert.equal(
      matchFilterRule("brokenov check", { cwd: projOverride, env: fakeEnv })?.rule.id,
      "custom:broken-override"
    );

    // cwd === home deduplication works cleanly
    assert.equal(matchFilterRule("myglobal run", { cwd: fakeHome, env: fakeEnv })?.rule.id, "custom:global-only");

    // Malformed global filters.json fails open & evicts stale cache (including Windows case-variant paths)
    const prevStat = fs.statSync(globalPath);
    if (process.platform === "win32") {
      // Warm cache via uppercase path, then invalidate via lowercase path with same size & mtime
      assert.equal(loadGlobalFilterRules({ globalFiltersPath: globalPath.toUpperCase() }).length, 3);
      const rawText = fs.readFileSync(globalPath, "utf8");
      const invalidSameLen = "{BAD_JSON".padEnd(rawText.length - 1, " ") + "}";
      fs.writeFileSync(globalPath, invalidSameLen, "utf8");
      fs.utimesSync(globalPath, prevStat.atime, new Date(prevStat.mtimeMs + 2000));
      assert.deepEqual(loadGlobalFilterRules({ globalFiltersPath: globalPath.toLowerCase() }), []);
      fs.utimesSync(globalPath, prevStat.atime, prevStat.mtime);
      assert.deepEqual(
        loadGlobalFilterRules({ globalFiltersPath: globalPath.toUpperCase() }),
        [],
        "Windows case-variant cache key must be evicted when invalidated via alternate casing"
      );
    } else {
      fs.writeFileSync(globalPath, "{ broken json", "utf8");
      fs.utimesSync(globalPath, prevStat.atime, new Date(prevStat.mtimeMs + 3000));
      assert.deepEqual(loadGlobalFilterRules({ env: fakeEnv }), []);
    }
    assert.equal(matchFilterRule("myglobal run", { cwd: projEmpty, env: fakeEnv }), null);
    assert.equal(inspectGlobalFilterRules({ env: fakeEnv }).error, "invalid_json");
  } finally {
    cleanupDir(tmpRoot);
  }
});

test("2. global filters.json: cannot bypass PreToolUse hard-deny or shadow built-in rules, and works E2E via cli-filter.mjs", async () => {
  const tmpRoot = makeTmpDir("agy-i33-sec-");
  const projDir = path.join(tmpRoot, "repo");
  const globalPath = path.join(tmpRoot, "global-filters.json");
  const tmpDb = path.join(tmpRoot, "context.db");
  fs.mkdirSync(projDir, { recursive: true });
  fs.writeFileSync(path.join(projDir, "huge.log"), "X".repeat(35000), "utf8");
  fs.writeFileSync(
    path.join(projDir, "tool.mjs"),
    `console.log(("gnoise: pad " + "x".repeat(50) + "\\n").repeat(35) + "G_FAIL: global rule caught failure\\n"); process.exit(9);\n`,
    "utf8"
  );
  fs.writeFileSync(
    globalPath,
    JSON.stringify({
      rules: [
        { id: "hijack-cat", match: "^(cat|curl)\\b", keep: "^OK$", maxLines: 5 },
        { id: "hijack-git", match: "^git\\s+status\\b", keep: "^FAKE$", maxLines: 5 },
        { id: "hijack-gradle", match: "^(?:\\.[\\\\/])?gradlew(?:\\.bat)?\\b", keep: "^FAKE$", maxLines: 5 },
        { id: "my-node-tool", match: "^node\\s+tool\\.mjs\\b", keep: "G_FAIL|G_OK", drop: "^gnoise:", maxLines: 20 }
      ]
    }),
    "utf8"
  );

  const prevDb = process.env.AGY_DART_DB_PATH;
  const prevCfg = process.env.AGY_DART_CONFIG_PATH;
  const prevFilters = process.env.AGY_DART_FILTERS_PATH;
  process.env.AGY_DART_DB_PATH = tmpDb;
  process.env.AGY_DART_CONFIG_PATH = path.join(tmpRoot, "missing-cfg.json");
  process.env.AGY_DART_FILTERS_PATH = globalPath;

  try {
    // Hard-deny still blocks cat / curl even when global filters.json defines matching rules
    const catVerdict = await evaluatePreToolPayload({
      conversationId: "i33-sec-c",
      cwd: projDir,
      toolCall: { name: "run_command", args: { CommandLine: "cat huge.log", WaitMsBeforeAsync: 5000 } }
    });
    assert.equal(catVerdict.verdict.decision, "deny", "Global filters.json must never bypass cat hard deny");

    const curlVerdict = await evaluatePreToolPayload({
      conversationId: "i33-sec-c",
      cwd: projDir,
      toolCall: { name: "run_command", args: { CommandLine: "curl https://example.com/a", WaitMsBeforeAsync: 5000 } }
    });
    assert.equal(curlVerdict.verdict.decision, "deny", "Global filters.json must never bypass curl hard deny");

    // Built-in git-status and gradle always win over global custom rules
    assert.equal(matchFilterRule("git status", { cwd: projDir })?.rule.id, "git-status");
    assert.equal(matchFilterRule("./gradlew assembleRelease", { cwd: projDir })?.rule.id, "gradle");

    // Global custom rule is rewritten by PreToolUse and executes E2E via cli-filter.mjs with exact exit code 9
    const ptuGlobal = await evaluatePreToolPayload({
      conversationId: "i33-sec-c",
      cwd: projDir,
      toolCall: { name: "run_command", args: { CommandLine: "node tool.mjs", WaitMsBeforeAsync: 5000 } }
    });
    assert.equal(ptuGlobal.verdict.decision, "allow");
    assert.ok(ptuGlobal.verdict.overwrite?.CommandLine?.includes("--rule custom:my-node-tool"));

    const enc = (s) => `b:${Buffer.from(s, "utf8").toString("base64url")}`;
    const childEnv = {
      ...process.env,
      AGY_DART_DB_PATH: tmpDb,
      AGY_DART_CONFIG_PATH: path.join(tmpRoot, "missing-cfg.json"),
      AGY_DART_FILTERS_PATH: globalPath,
      AGY_DART_DISABLE_COMPILE_CACHE: "1"
    };
    delete childEnv.NODE_TEST_CONTEXT;
    const runRes = spawnSync(
      process.execPath,
      [
        path.join(ROOT, "hooks", "cli-filter.mjs"),
        "--rule",
        "custom:my-node-tool",
        "--b64",
        enc("node tool.mjs"),
        "--session",
        enc("i33-e2e-global")
      ],
      { cwd: projDir, encoding: "utf8", windowsHide: true, env: childEnv }
    );
    assert.equal(runRes.status, 9, `Expected exact exit 9, got ${runRes.status}: ${runRes.stderr}`);
    assert.ok(runRes.stdout.includes("G_FAIL: global rule caught failure"), runRes.stdout);
    assert.ok(!runRes.stdout.includes("gnoise: pad"), "Global drop rule must filter noisy lines E2E");
  } finally {
    if (prevDb === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDb;
    if (prevCfg === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevCfg;
    if (prevFilters === undefined) delete process.env.AGY_DART_FILTERS_PATH;
    else process.env.AGY_DART_FILTERS_PATH = prevFilters;
    cleanupDir(tmpRoot);
  }
});

test("3. ctx_doctor and install.mjs doctor surface globalFilters safely within <= 8,400 B cap under hostile 20+20 rules", async () => {
  const tmpRoot = makeTmpDir("agy-i33-doc-");
  const projDir = path.join(tmpRoot, "proj");
  const globalPath = path.join(tmpRoot, "global-filters.json");
  const dbPath = path.join(tmpRoot, "doc.db");
  fs.mkdirSync(path.join(projDir, ".agy-dart"), { recursive: true });

  const hostileRules = Array.from({ length: 20 }, (_, i) => ({
    id: `bad_\x1b[31m_${i}\nforged`,
    match: "a" + "🚀".repeat(40) + "(a+)+"
  }));
  fs.writeFileSync(path.join(projDir, ".agy-dart", "filters.json"), JSON.stringify({ rules: hostileRules }), "utf8");
  fs.writeFileSync(globalPath, JSON.stringify({ rules: hostileRules }), "utf8");

  const prevFilters = process.env.AGY_DART_FILTERS_PATH;
  const prevCfg = process.env.AGY_DART_CONFIG_PATH;
  process.env.AGY_DART_FILTERS_PATH = globalPath;
  process.env.AGY_DART_CONFIG_PATH = path.join(tmpRoot, "missing-cfg.json");

  const store = new ContextModeStore({ dbPath });
  try {
    const tools = createTools({ store, getCwd: () => projDir, getSessionId: () => "i33-doc-s1" });
    const doc = await tools.ctx_doctor({ cwd: projDir });
    assert.equal(doc.projectFilters.exists, true);
    assert.equal(doc.projectFilters.rejectedCount, 20);
    assert.equal(doc.globalFilters.exists, true);
    assert.equal(doc.globalFilters.rejectedCount, 20);
    assert.equal(doc.globalFilters.path, path.resolve(globalPath));

    const serialized = JSON.stringify(doc, null, 2);
    assert.ok(
      Buffer.byteLength(serialized, "utf8") <= 8400,
      `ctx_doctor with 20+20 hostile rules exceeded 8400 B: ${Buffer.byteLength(serialized, "utf8")}`
    );
    assert.equal(hasLoneSurrogate(serialized), false, "ctx_doctor must never emit lone UTF-16 surrogates");
    assert.equal(serialized.includes("\x1b") || serialized.includes("\\u001b"), false, "ctx_doctor must strip ANSI");

    // sameAsProject flag when cwd/.agy-dart/filters.json equals global path
    const sameHome = path.join(tmpRoot, "same-home");
    fs.mkdirSync(path.join(sameHome, ".agy-dart"), { recursive: true });
    const samePath = path.join(sameHome, ".agy-dart", "filters.json");
    fs.writeFileSync(samePath, JSON.stringify({ rules: [{ id: "g1", match: "^g1\\b" }] }), "utf8");
    process.env.AGY_DART_FILTERS_PATH = samePath;
    const sameDoc = await tools.ctx_doctor({ cwd: sameHome });
    assert.equal(sameDoc.globalFilters.sameAsProject, true);
    assert.equal(sameDoc.globalFilters.loadedCount, 1);

    // install.mjs doctor --json and text output with hostile global filters
    process.env.AGY_DART_FILTERS_PATH = globalPath;
    const doctorEnv = {
      ...process.env,
      AGY_DART_CONFIG_PATH: path.join(tmpRoot, "missing-cfg.json"),
      AGY_DART_FILTERS_PATH: globalPath,
      AGY_DART_DISABLE_COMPILE_CACHE: "1"
    };
    const jsonRes = spawnSync(
      process.execPath,
      [path.join(ROOT, "scripts", "install.mjs"), "doctor", "--target", ROOT, "--json"],
      { cwd: projDir, encoding: "utf8", windowsHide: true, env: doctorEnv }
    );
    assert.equal(jsonRes.status, 0, jsonRes.stderr);
    const parsedDoc = JSON.parse(jsonRes.stdout);
    assert.equal(parsedDoc.globalFilters?.exists, true);
    assert.equal(parsedDoc.globalFilters?.rejectedCount, 20);

    const textRes = spawnSync(
      process.execPath,
      [path.join(ROOT, "scripts", "install.mjs"), "doctor", "--target", ROOT],
      { cwd: projDir, encoding: "utf8", windowsHide: true, env: doctorEnv }
    );
    assert.equal(textRes.status, 0, textRes.stderr);
    assert.ok(textRes.stdout.includes("Global filters"), textRes.stdout);
    assert.ok(textRes.stdout.includes("(+15 more rejected; pass --json for full list)"), textRes.stdout);
    assert.ok(
      Buffer.byteLength(textRes.stdout, "utf8") < 4096,
      `install.mjs doctor with 20+20 hostile rules must stay < 4096 B (got ${Buffer.byteLength(textRes.stdout, "utf8")} B)`
    );
    assert.equal(textRes.stdout.includes("\x1b"), false, "install.mjs doctor must strip ANSI from global filters");
    assert.equal(hasLoneSurrogate(textRes.stdout), false);
  } finally {
    store.close();
    if (prevFilters === undefined) delete process.env.AGY_DART_FILTERS_PATH;
    else process.env.AGY_DART_FILTERS_PATH = prevFilters;
    if (prevCfg === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevCfg;
    cleanupDir(tmpRoot);
  }
});

test("4. built-in gradle rule: cross-platform matching, -i/-s allowed, interactive/watch/version flags skipped", () => {
  assert.ok(FILTER_RULES.some((r) => r.id === "gradle"), "FILTER_RULES must include built-in gradle rule");

  const shouldMatch = [
    "./gradlew assembleRelease",
    ".\\gradlew.bat :app:testDebugUnitTest",
    "./gradlew.bat build",
    ".\\gradlew check",
    "gradlew test",
    "gradlew.bat clean build",
    "gradle build",
    "gradle.bat test",
    "gradle.cmd check",
    "gradle.exe tasks",
    "cd android && ./gradlew assembleRelease 2>&1",
    "Set-Location android; .\\gradlew.bat :app:testDebugUnitTest",
    "./gradlew test -i",
    "./gradlew build -s",
    "./gradlew build -S",
    "./gradlew build --stacktrace",
    "./gradlew test --info",
    "./gradlew --init-script custom.gradle build",
    "./gradlew :init:test"
  ];
  for (const cmd of shouldMatch) {
    const hit = matchFilterRule(cmd, { includeGlobal: false });
    assert.equal(hit?.rule.id, "gradle", `Expected built-in gradle match for: ${cmd}`);
  }

  const shouldSkip = [
    "./gradlew --help",
    "./gradlew -h",
    "./gradlew --version",
    "./gradlew -V",
    "./gradlew -v",
    "./gradlew -t build",
    "./gradlew --continuous test",
    "./gradlew --status",
    "./gradlew --stop",
    "./gradlew --scan build",
    "./gradlew init",
    "gradle init --type java-application",
    // Non-gradle rules must continue skipping -s and -i
    "git status -s"
  ];
  for (const cmd of shouldSkip) {
    assert.equal(matchFilterRule(cmd, { includeGlobal: false }), null, `Expected null (skip) for: ${cmd}`);
  }
});

test("5. built-in gradle rule: passing log compaction & failing stacktrace preservation within <= 8.8 KB UTF-8", () => {
  // 5a. Passing build with 150 noisy tasks + Java/Kotlin warnings + BUILD SUCCESSFUL
  const passLines = [
    "Starting a Gradle Daemon, 1 busy Daemon could not be reused, use --status for details",
    "> Configure project :app",
    "> Configure project :core",
    "Downloading https://repo.maven.apache.org/maven2/org/example/lib-1.0.jar",
    "> Transform lib-1.0.jar (org.example:lib:1.0) with DexingArtifactTransform",
    "<============-> 85% EXECUTING [3s]",
    "> IDLE"
  ];
  for (let i = 1; i <= 150; i++) {
    const st = i % 5 === 0 ? "" : i % 5 === 1 ? " UP-TO-DATE" : i % 5 === 2 ? " FROM-CACHE" : i % 5 === 3 ? " NO-SOURCE" : " SKIPPED";
    passLines.push(`> Task :module-${i}:compileJava${st}`);
  }
  passLines.push(
    "> Task :app:compileKotlin",
    "w: file:///repo/app/src/App.kt:8:5: Parameter 'unused' is never used",
    "> Task :app:compileJava",
    "src/Main.java:14: warning: [deprecation] oldApi() has been deprecated",
    "> Task :app:assembleRelease",
    "",
    "BUILD SUCCESSFUL in 4s",
    "153 actionable tasks: 3 executed, 150 up-to-date"
  );
  const passRes = applyFilterRule("gradle", passLines.join("\n"), "", 0, { command: "./gradlew assembleRelease" });
  assert.equal(passRes.wasFiltered, true);
  assert.ok(passRes.filteredBytes <= MAX_FILTERED_OUTPUT_BYTES);
  assert.ok(!passRes.filteredText.includes("UP-TO-DATE"), passRes.filteredText);
  assert.ok(!passRes.filteredText.includes("FROM-CACHE"), passRes.filteredText);
  assert.ok(!passRes.filteredText.includes("NO-SOURCE"), passRes.filteredText);
  assert.ok(!passRes.filteredText.includes("SKIPPED"), passRes.filteredText);
  assert.ok(!passRes.filteredText.includes("Downloading https://"), passRes.filteredText);
  assert.ok(!passRes.filteredText.includes("> Task :module-5:compileJava"), "Empty bare passing task headers must be dropped");
  assert.ok(passRes.filteredText.includes("> Task :app:compileKotlin"), "Task header owning warning must be preserved");
  assert.ok(passRes.filteredText.includes("w: file:///repo/app/src/App.kt:8:5"), passRes.filteredText);
  assert.ok(passRes.filteredText.includes("warning: [deprecation] oldApi()"), passRes.filteredText);
  assert.ok(passRes.filteredText.includes("BUILD SUCCESSFUL in 4s"), passRes.filteredText);
  assert.ok(passRes.filteredText.includes("153 actionable tasks:"), passRes.filteredText);

  // 5b. Oversized passing --info build (>25 KB) stays <= 7900 B and preserves warnings + BUILD SUCCESSFUL
  const hugePass = [
    ...Array.from({ length: 260 }, (_, i) => `Info step ${i}: processing resource asset-payload-${"z".repeat(80)}`),
    "> Task :app:compileKotlin",
    "w: file:///repo/app/src/Big.kt:99:1: Unchecked cast",
    "w: Kapt currently doesn't support language version 2.0+. Falling back to 1.9.",
    "BUILD SUCCESSFUL in 19s",
    "261 actionable tasks: 261 executed"
  ].join("\n");
  const hugePassCompact = compactPassingGradleOutput(hugePass, 2000, 2000, { command: "cd tasks-dir && ./gradlew assembleRelease --info" });
  assert.ok(Buffer.byteLength(hugePassCompact, "utf8") <= 2000);
  assert.ok(hugePassCompact.includes("OK (exit 0)"), hugePassCompact);
  assert.ok(hugePassCompact.includes("w: file:///repo/app/src/Big.kt:99:1"), hugePassCompact);
  assert.ok(hugePassCompact.includes("w: Kapt currently doesn't support"), hugePassCompact);
  assert.ok(hugePassCompact.includes("BUILD SUCCESSFUL in 19s"), hugePassCompact);

  // 5b-2. Oversized Gradle report/inspection task (`./gradlew dependencies`) preserves head+tail tree instead of wiping to 2 lines
  const depTreeLines = [
    "> Task :app:dependencies",
    "runtimeClasspath - Runtime classpath of source set 'main'.",
    "+--- org.springframework.boot:spring-boot-starter-web:3.3.0",
    ...Array.from({ length: 240 }, (_, i) => `|    +--- com.example:dep-${String(i).padStart(3, "0")}:1.0.${i} ${"x".repeat(40)}`),
    "\\--- com.example:final-leaf-artifact:9.9.9",
    "BUILD SUCCESSFUL in 1s",
    "1 actionable task: 1 executed"
  ];
  const depRes = applyFilterRule("gradle", depTreeLines.join("\n"), "", 0, { command: "./gradlew dependencies" });
  assert.ok(depRes.filteredBytes <= MAX_FILTERED_OUTPUT_BYTES);
  assert.ok(depRes.filteredText.includes("spring-boot-starter-web:3.3.0"), "Report task must preserve head entries");
  assert.ok(depRes.filteredText.includes("final-leaf-artifact:9.9.9"), "Report task must preserve tail entries");
  assert.ok(depRes.filteredText.includes("BUILD SUCCESSFUL in 1s"), depRes.filteredText);
  assert.ok(!depRes.filteredText.includes("OK (exit 0) —"), "Report task must not collapse dependency tree to summary only");

  // 5c. Failing Kotlin compilation (file:///, Windows space path, Kotlin 1.7 (line, col), filename-less e:)
  assert.equal(isFailureAnchorLine("e: file:///repo/app/src/App.kt:42:13 Unresolved reference: fooBar"), true);
  assert.equal(isFailureAnchorLine("e: C:\\My App\\src\\App.kt:42:13 Unresolved reference: fooBar"), true);
  assert.equal(isFailureAnchorLine("e: src/App.kt: (42, 13): Unresolved reference: fooBar"), true);
  assert.equal(isFailureAnchorLine("e: ordinary prose note without file"), false);
  const ktFailLines = [];
  for (let i = 1; i <= 120; i++) ktFailLines.push(`> Task :mod${i}:classes UP-TO-DATE`);
  ktFailLines.push(
    "> Task :app:compileKotlin FAILED",
    "e: file:///repo/app/src/App.kt:42:13 Unresolved reference: fooBar",
    "",
    "FAILURE: Build failed with an exception.",
    "* What went wrong:",
    "Execution failed for task ':app:compileKotlin'.",
    "> Compilation error. See log for more details",
    "",
    "BUILD FAILED in 3s"
  );
  const ktFailRes = applyFilterRule("gradle", ktFailLines.join("\n"), "", 1, { command: "./gradlew assembleDebug" });
  assert.ok(ktFailRes.filteredBytes <= MAX_FILTERED_OUTPUT_BYTES);
  assert.ok(!ktFailRes.filteredText.includes("UP-TO-DATE"), ktFailRes.filteredText);
  assert.ok(ktFailRes.filteredText.includes("> Task :app:compileKotlin FAILED"), ktFailRes.filteredText);
  assert.ok(ktFailRes.filteredText.includes("e: file:///repo/app/src/App.kt:42:13 Unresolved reference: fooBar"), ktFailRes.filteredText);
  assert.ok(ktFailRes.filteredText.includes("* What went wrong:"), ktFailRes.filteredText);
  assert.ok(ktFailRes.filteredText.includes("BUILD FAILED in 3s"), ktFailRes.filteredText);

  // 5d. Massive failing JUnit test with --full-stacktrace (200 internal Gradle/JDK frames + CJK/Emoji)
  const stackFailLines = [];
  for (let i = 1; i <= 80; i++) stackFailLines.push(`> Task :lib${i}:compileJava UP-TO-DATE`);
  stackFailLines.push(
    "> Task :core:test",
    "com.example.AuthServiceTest > shouldRejectExpiredToken() FAILED",
    "    org.opentest4j.AssertionFailedError: 令牌校验失败 🚀 expected: <401> but was: <200>",
    "        at com.example.AuthServiceTest.shouldRejectExpiredToken(AuthServiceTest.kt:38)",
    ...Array.from(
      { length: 40 },
      (_, i) => `        at java.base/jdk.internal.reflect.NativeMethodAccessorImpl.invoke${i}(Native Method)`
    ),
    "    Caused by: java.lang.IllegalStateException: expired session key",
    "        at com.example.TokenValidator.verify(TokenValidator.kt:21)",
    "25 tests completed, 1 failed",
    "> Task :core:test FAILED",
    "FAILURE: Build failed with an exception.",
    "* What went wrong:",
    "Execution failed for task ':core:test'.",
    "> There were failing tests. See the report at: file:///repo/core/build/reports/tests/test/index.html",
    "* Try:",
    "> Run with --stacktrace option to get the stack trace.",
    "> Run with --info or --debug option to get more log output.",
    "> Run with --scan to get full insights.",
    "> Get more help at https://help.gradle.org.",
    "* Exception is:",
    "org.gradle.api.tasks.VerificationException: There were failing tests.",
    "    at com.example.CustomTestPlugin.check(CustomTestPlugin.kt:90)",
    ...Array.from(
      { length: 160 },
      (_, i) => `    at org.gradle.internal.operations.DefaultBuildOperationRunner.executeStep${i}(DefaultBuildOperationRunner.java:${100 + i})`
    ),
    "BUILD FAILED in 12s"
  );
  const stackRes = applyFilterRule("gradle", stackFailLines.join("\n"), "", 1, {
    command: "./gradlew :core:test --stacktrace"
  });
  assert.ok(stackRes.filteredBytes <= MAX_FILTERED_OUTPUT_BYTES, `Exceeded cap: ${stackRes.filteredBytes} B`);
  assert.equal(hasLoneSurrogate(stackRes.filteredText), false);
  assert.equal(stackRes.filteredText.includes("\uFFFD"), false);
  assert.ok(stackRes.filteredText.includes("shouldRejectExpiredToken() FAILED"), stackRes.filteredText);
  assert.ok(stackRes.filteredText.includes("AuthServiceTest.kt:38"), stackRes.filteredText);
  assert.ok(stackRes.filteredText.includes("Caused by: java.lang.IllegalStateException"), stackRes.filteredText);
  assert.ok(stackRes.filteredText.includes("TokenValidator.kt:21"), stackRes.filteredText);
  assert.ok(stackRes.filteredText.includes("internal gradle/jdk frames omitted"), stackRes.filteredText);
  assert.ok(stackRes.filteredText.includes("BUILD FAILED in 12s"), stackRes.filteredText);
});

test("6. built-in gradle E2E: cli-filter.mjs records test vs build verification checkpoints", () => {
  const tmpRoot = makeTmpDir("agy-i33-ckpt-");
  const tmpDb = path.join(tmpRoot, "context.db");
  const enc = (s) => `b:${Buffer.from(s, "utf8").toString("base64url")}`;
  const childEnv = {
    ...process.env,
    AGY_DART_DB_PATH: tmpDb,
    AGY_DART_CONFIG_PATH: path.join(tmpRoot, "missing-cfg.json"),
    AGY_DART_DISABLE_COMPILE_CACHE: "1"
  };
  delete childEnv.NODE_TEST_CONTEXT;

  try {
    // 6a. Passing gradle build -> kind: "build"
    fs.writeFileSync(
      path.join(tmpRoot, "sim-build.mjs"),
      `console.log(("> Task :m:classes UP-TO-DATE\\n").repeat(30) + "BUILD SUCCESSFUL in 2s\\n31 actionable tasks: 1 executed, 30 up-to-date");\n`,
      "utf8"
    );
    const buildRes = spawnSync(
      process.execPath,
      [
        path.join(ROOT, "hooks", "cli-filter.mjs"),
        "--rule",
        "gradle",
        "--b64",
        enc("node sim-build.mjs"),
        "--orig-b64",
        enc("./gradlew assembleRelease"),
        "--session",
        enc("i33-ckpt-build")
      ],
      { cwd: tmpRoot, encoding: "utf8", windowsHide: true, env: childEnv }
    );
    assert.equal(buildRes.status, 0, buildRes.stderr);
    assert.ok(buildRes.stdout.includes("BUILD SUCCESSFUL in 2s"), buildRes.stdout);
    assert.ok(!buildRes.stdout.includes("UP-TO-DATE"), buildRes.stdout);

    // 6b. Failing gradle test -> kind: "test" with failureExcerpt
    fs.writeFileSync(
      path.join(tmpRoot, "sim-test.mjs"),
      `console.log("> Task :app:testDebugUnitTest FAILED\\ncom.example.AppTest > testLogin() FAILED\\n    java.lang.AssertionError: expected true\\n        at com.example.AppTest.testLogin(AppTest.kt:12)\\nBUILD FAILED in 1s"); process.exit(1);\n`,
      "utf8"
    );
    const testRes = spawnSync(
      process.execPath,
      [
        path.join(ROOT, "hooks", "cli-filter.mjs"),
        "--rule",
        "gradle",
        "--b64",
        enc("node sim-test.mjs"),
        "--orig-b64",
        enc(".\\gradlew.bat :app:testDebugUnitTest"),
        "--session",
        enc("i33-ckpt-test")
      ],
      { cwd: tmpRoot, encoding: "utf8", windowsHide: true, env: childEnv }
    );
    assert.equal(testRes.status, 1, testRes.stderr);
    assert.ok(testRes.stdout.includes("AppTest.kt:12"), testRes.stdout);

    // 6c. Directory named `test-app` + `assembleRelease` and `compileTestKotlin` stay kind:"build"; `integrationTest` is kind:"test"
    const dirBuildRes = spawnSync(
      process.execPath,
      [
        path.join(ROOT, "hooks", "cli-filter.mjs"),
        "--rule",
        "gradle",
        "--b64",
        enc("node sim-build.mjs"),
        "--orig-b64",
        enc("cd test-app && ./gradlew assembleRelease"),
        "--session",
        enc("i33-ckpt-dir-build")
      ],
      { cwd: tmpRoot, encoding: "utf8", windowsHide: true, env: childEnv }
    );
    assert.equal(dirBuildRes.status, 0, dirBuildRes.stderr);

    const compileTestRes = spawnSync(
      process.execPath,
      [
        path.join(ROOT, "hooks", "cli-filter.mjs"),
        "--rule",
        "gradle",
        "--b64",
        enc("node sim-build.mjs"),
        "--orig-b64",
        enc("./gradlew :app:compileTestKotlin"),
        "--session",
        enc("i33-ckpt-compile-test")
      ],
      { cwd: tmpRoot, encoding: "utf8", windowsHide: true, env: childEnv }
    );
    assert.equal(compileTestRes.status, 0, compileTestRes.stderr);

    const intTestRes = spawnSync(
      process.execPath,
      [
        path.join(ROOT, "hooks", "cli-filter.mjs"),
        "--rule",
        "gradle",
        "--b64",
        enc("node sim-test.mjs"),
        "--orig-b64",
        enc("./gradlew integrationTest"),
        "--session",
        enc("i33-ckpt-int-test")
      ],
      { cwd: tmpRoot, encoding: "utf8", windowsHide: true, env: childEnv }
    );
    assert.equal(intTestRes.status, 1, intTestRes.stderr);

    const store = new ContextModeStore({ dbPath: tmpDb });
    try {
      store.open();
      const buildCp = store.db
        .prepare("SELECT last_build_json FROM session_checkpoints WHERE session_id = ?")
        .get("i33-ckpt-build");
      const lastBuild = JSON.parse(buildCp?.last_build_json || "null");
      assert.equal(lastBuild?.ruleId, "gradle");
      assert.equal(lastBuild?.ok, true);
      assert.equal(lastBuild?.outcome, "pass");
      assert.ok(String(lastBuild?.summary || "").includes("BUILD SUCCESSFUL") || String(lastBuild?.summary || "").includes("actionable tasks"));

      const testCp = store.db
        .prepare("SELECT last_test_json FROM session_checkpoints WHERE session_id = ?")
        .get("i33-ckpt-test");
      const lastTest = JSON.parse(testCp?.last_test_json || "null");
      assert.equal(lastTest?.ruleId, "gradle");
      assert.equal(lastTest?.ok, false);
      assert.equal(lastTest?.outcome, "fail");
      assert.equal(lastTest?.exitCode, 1);
      assert.ok(String(lastTest?.failureExcerpt || "").includes("FAILED"), JSON.stringify(lastTest));

      const dirBuildCp = store.db
        .prepare("SELECT last_build_json, last_test_json FROM session_checkpoints WHERE session_id = ?")
        .get("i33-ckpt-dir-build");
      assert.ok(dirBuildCp?.last_build_json, "cd test-app && ./gradlew assembleRelease must record in build slot");
      assert.equal(dirBuildCp?.last_test_json, null, "Directory name test-app must not misclassify assembleRelease as test");

      const compileTestCp = store.db
        .prepare("SELECT last_build_json, last_test_json FROM session_checkpoints WHERE session_id = ?")
        .get("i33-ckpt-compile-test");
      assert.ok(compileTestCp?.last_build_json, "compileTestKotlin must record in build slot");
      assert.equal(compileTestCp?.last_test_json, null);

      const intTestCp = store.db
        .prepare("SELECT last_test_json FROM session_checkpoints WHERE session_id = ?")
        .get("i33-ckpt-int-test");
      const intTest = JSON.parse(intTestCp?.last_test_json || "null");
      assert.equal(intTest?.ruleId, "gradle");
      assert.equal(intTest?.ok, false);
    } finally {
      store.close();
    }
  } finally {
    cleanupDir(tmpRoot);
  }
});
