import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { ContextModeStore } from "../context/lib/store.js";

const line = "a".repeat(99) + "\n";

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "dart-accounting-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const sid = "accounting-test";
  const db = path.join(cwd, "state.db");
  const env = {
    ...process.env, HOME: cwd, USERPROFILE: cwd, APPDATA: cwd, LOCALAPPDATA: cwd,
    GEMINI_HOME: path.join(cwd, ".gemini"), AGY_DART_HOME: cwd, AGY_DART_DB_PATH: db,
    AGY_DART_CONFIG_PATH: path.join(cwd, "config.json"), ANTIGRAVITY_CONVERSATION_ID: sid,
    ANTIGRAVITY_WORKSPACE_ROOT: cwd, AGY_DART_STALL_WATCHDOG: "0", AGY_DART_QUOTA_WATCH: "0"
  };
  for (const leaked of [
    "ANTIGRAVITY_ROOT_CONVERSATION_ID", "ANTIGRAVITY_PARENT_CONVERSATION_ID", "CONVERSATION_ID",
    "ANTIGRAVITY_SUBAGENT", "ANTIGRAVITY_SWARM_WORKER", "ANTIGRAVITY_SOURCE_METADATA", "ANTIGRAVITY_TRAJECTORY_ID"
  ]) delete env[leaked];
  const file = (name, text) => {
    const p = path.join(cwd, name);
    fs.writeFileSync(p, text);
    return p;
  };
  function run(entry, ...requests) {
    const r = spawnSync(process.execPath, [path.resolve(import.meta.dirname, "..", entry)], {
      cwd, env, input: requests.map(x => JSON.stringify(x)).join("\n") + "\n", encoding: "utf8", timeout: 20000
    });
    assert.equal(r.status, 0, r.error?.message || r.stderr);
    return r.stdout.trim().split(/\r?\n/).map(x => JSON.parse(x));
  }
  const hook = (name, args) => run("hooks/pre-tool-use.mjs", { cwd, conversationId: sid, toolCall: { name, args } })[0];
  function call(name, args = {}) {
    const r = run(name.startsWith("ctx_") ? "context/server.js" : "fast/mcp-server.mjs",
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: { cwd, ...args } } }
    ).find(x => x.id === 2);
    assert.ok(!r.error && !r.result.isError, JSON.stringify(r));
    const text = r.result.content[0].text;
    return { bytes: Buffer.byteLength(text), body: name.startsWith("ctx_") ? JSON.parse(text) : text };
  }
  return { call, file, hook, db, sid, cwd, env, stats: () => call("ctx_stats").body.stats };
}

test("1. Unknown commands have no byte baseline and known APPDATA paths retain small-file access", t => {
  const { file, hook, call } = fixture(t);
  file("tiny.json", '{"a":1}');
  const read = CommandLine => hook("run_command", { CommandLine }).decision;
  assert.equal(read("Get-Content absent.json"), "deny");
  assert.equal(read("Get-Content $cfg"), "deny");
  assert.equal(read("Get-Content $cfg | Select-Object -First 5"), "allow");
  const { stats, featureRoi } = call("ctx_stats").body;
  assert.equal(stats.keptOutBytes, 0);
  assert.equal(stats.breakdown.unknownRequests, 2);
  assert.equal(featureRoi.features.large_file_guard.calls, 0);
  assert.equal(read("Get-Content $env:APPDATA\\tiny.json"), "allow");
});

test("2. Guard volume follows the requested tail, and hints are counted separately", t => {
  const { hook, file, stats } = fixture(t);
  const r = hook("read_file", { Path: file("large.log", line.repeat(7000)), StartLine: 6801 });
  assert.equal(r.decision, "deny");
  const s = stats();
  assert.equal(s.breakdown.requestedBytes, 20000);
  assert.equal(s.breakdown.hintBytes, Buffer.byteLength(r.reason));
  assert.equal(s.keptOutBytes, 0);
});

test("3. Split and grouped slices do not credit the containing file", t => {
  const { call, file, stats } = fixture(t);
  file("big.txt", line.repeat(7000));
  let bytes = 0;
  for (const ids of [[1], [2], [3], [1, 2, 3]]) {
    const r = call("read_slices", { slices: [{ path: "big.txt", ranges: ids.map(i => [i, i]) }] });
    assert.ok(r.body.includes(line.trim()));
    bytes += r.bytes;
  }
  const s = stats();
  assert.deepEqual([s.calls, s.totalRawBytes, s.totalReturnedBytes, s.keptOutBytes], [4, 0, bytes, 0]);
});

test("4. Guard, index and reuse keep the single source without tripling credit", t => {
  const { hook, call, file, stats } = fixture(t);
  const p = file("large.log", line.repeat(512));
  assert.equal(hook("read_file", { Path: p }).decision, "deny");
  const a = call("ctx_index", { path: p });
  const b = call("ctx_index", { path: p });
  assert.equal(a.body.sourceId, b.body.sourceId);
  const s = stats();
  assert.deepEqual([s.sourcesCount, s.keptOutBytes, s.totalReturnedBytes], [1, 0, a.bytes + b.bytes]);
  assert.equal(s.breakdown.indexedBytes, 51200);
});

test("5. Full recall debits each reply without displacing failure evidence", t => {
  const { call, stats } = fixture(t);
  const content = "请保留禁令🙂\n" + "0123456789".repeat(400);
  const failed = call("ctx_execute", { language: "javascript", code: "console.error('KEEP_FAILURE');process.exit(3)" });
  const idx = call("ctx_index", { content, label: "roundtrip" });
  let bytes = 0;
  for (let i = 0; i < 5; i++) {
    const r = call("ctx_search", { sourceId: idx.body.sourceId, ord: 0, contextChunks: 0 });
    assert.equal(r.body.chunks[0].body, content);
    bytes += r.bytes;
  }
  const s = stats();
  assert.equal(s.totalReturnedBytes, failed.bytes + idx.bytes + bytes);
  assert.equal(s.breakdown.retrievedBytes, bytes);
  assert.equal(s.keptOutBytes, 0);
  assert.ok(call("ctx_resume").body.recentEvents.some(e => e.tool === "ctx_execute" && !e.ok));
});

test("6. Soft retry and read dedup bypass never imply a prevented delivery", t => {
  const { hook, file, stats } = fixture(t);
  const attempts = (Path, n) => Array.from({ length: n }, () => hook("read_file", { Path }).decision);
  assert.deepEqual(attempts(file("code.js", line.repeat(7000)), 2), ["deny", "allow"]);
  assert.deepEqual(attempts(file("medium.txt", line.repeat(100)), 3), ["allow", "deny", "allow"]);
  const s = stats();
  assert.equal(s.keptOutBytes, 0);
  assert.equal(s.breakdown.dedups, 1);
  assert.equal(s.breakdown.bypasses, 1);
  assert.equal(s.breakdown.guardRetries, 1);
});

test("7. Empty batch, UTF-8 and stderr use stream bytes and full response, leaving body length intact", t => {
  const { call, stats } = fixture(t);
  const a = call("ctx_batch", { commands: ['node -e "void 0"'], queries: ["nomatchxy"] });
  assert.equal(a.body.returnedBytes, Buffer.byteLength(a.body.content));
  assert.equal(stats().totalRawBytes, 0);
  const b = call("ctx_execute", { language: "javascript", code: "process.stdout.write('中');process.stderr.write('🙂')" });
  assert.equal(b.body.returnedBytes, Buffer.byteLength(b.body.output));
  const s = stats();
  assert.deepEqual([s.totalRawBytes, s.totalReturnedBytes, s.netBytes], [7, a.bytes + b.bytes, 7 - a.bytes - b.bytes]);
});

test("CLI startup failures replace an earlier pass on resume without crediting generated errors", t => {
  const { cwd, env, file, call, stats } = fixture(t);
  const cli = path.resolve(import.meta.dirname, "../hooks/cli-filter.mjs");
  const run = command => spawnSync(process.execPath, [
    cli, "--rule", "test-runner", "--b64", Buffer.from(command).toString("base64")
  ], { cwd, env, encoding: "utf8", timeout: 20000, windowsHide: true });

  const pass = run("node -e \"console.log('1 passed')\"");
  assert.equal(pass.status, 0, pass.stderr);
  assert.equal(call("ctx_resume").body.sessionCheckpoint.lastTest.outcome, "pass");
  const initial = stats();
  let returned = initial.totalReturnedBytes;
  file("regular.txt", "not a directory");
  for (const target of ["missing_subdir", "regular.txt"]) {
    const command = "cd " + target + " && npm test";
    const failed = run(command);
    assert.equal(failed.status, 1, failed.stderr);
    assert.ok(failed.stdout.includes(target));
    const { sessionCheckpoint: { lastTest }, recentEvents } = call("ctx_resume").body;
    assert.equal(lastTest.outcome, "fail");
    assert.equal(lastTest.command, command);
    assert.equal(lastTest.exitCode, 1);
    assert.ok(lastTest.summary.includes(target));
    assert.equal(recentEvents[0].ok, 0);
    returned += Buffer.byteLength(failed.stdout);
    const s = stats();
    assert.deepEqual([s.totalRawBytes, s.totalReturnedBytes], [initial.totalRawBytes, returned]);
  }
});

test("8. Small Fast replies remain visible and offset later positive reductions", t => {
  const { file, call, stats } = fixture(t);
  file("tiny.txt", "hello\n");
  const a = call("read_slices", { slices: [{ path: "tiny.txt", ranges: [[1, 1]] }] });
  const first = call("ctx_stats").body;
  assert.equal(first.featureRoi.features.fast_tools.status, "active");
  assert.equal(first.stats.netBytes, -a.bytes);
  file("ok.cjs", "process.stdout.write(('a'.repeat(99)+'\\n').repeat(500))");
  const b = call("run_checks", { commands: [{ name: "short", command: "node ok.cjs" }], maxChars: 2000 });
  const s = stats();
  assert.deepEqual([s.calls, s.keptOutBytes, s.netBytes], [2, 50000 - a.bytes - b.bytes, 50000 - a.bytes - b.bytes]);
});

test("8b. Dry runs, mixed streams and lost capture tails never count unseen content as savings", t => {
  const { file, call, stats } = fixture(t);
  const edits = [{ path: "example.txt", create: "example" }];
  const edit = call("apply_edits", { dryRun: true, edits });
  assert.match(edit.body, /Dry run/);
  file("mixed.cjs", "process.stdout.write('a');process.stderr.write('中')");
  file("large.cjs", "process.stdout.write('b'.repeat(2 * 1024 * 1024))");
  const check = command => call("run_checks", { commands: [{ name: "log", command }] });
  const a = check("node mixed.cjs");
  const b = check("node large.cjs");
  const s = stats();
  assert.equal(s.breakdown.fastTools, 3);
  assert.equal(s.breakdown.incompleteCalls, 1);
  assert.equal(s.totalRawBytes, 4);
  assert.equal(s.netBytes, 4 - edit.bytes - a.bytes - b.bytes);
});

test("9. Unmeasured legacy rows are readable without silently crediting them or rounding up to 100%", t => {
  const { db, sid } = fixture(t);
  const st = new ContextModeStore(db);
  try {
    st.open();
    st.db.exec("ALTER TABLE events DROP COLUMN output_bytes");
    st.db.prepare("INSERT INTO events(session_id,worktree,agent,kind,tool,bytes,created_at,accessed_at) VALUES(?,'test','antigravity',?,?,?,?,?)")
      .run(sid, "interception", "run_command", 32768, "2020-01-01", "2020-01-01");
    st.close();
    st.open();
    st.recordEvent({ sessionId: sid, kind: "execution", tool: "ctx_execute", sandboxBytes: 1000000, returnedBytes: 4 });
    for (const scope of [sid, "all", "lifetime"]) {
      const s = st.getStats(scope);
      assert.equal(s.keptOutBytes, 999996);
      assert.equal(s.breakdown.legacyCalls, 1);
      assert.equal(s.tokensKeptOut, 249999);
      assert.match(s.tokenEstimate, /4 B/);
      assert.equal(s.savingsPercent, 99.9);
    }
    assert.equal(st.getStats("app", { sinceTs: Date.now() - 60000 }).breakdown.legacyCalls, 0);
  } finally { st.close(); }
});

test("#47: a standalone PowerShell read of a resolved missing file has no guard event", t => {
  const { hook, cwd, stats } = fixture(t);
  const missing = path.join(cwd, "pending", "update-info.json");
  const read = CommandLine => hook("run_command", { CommandLine }).decision;
  const probe = 'Get-Content "$env:LOCALAPPDATA\\pending\\update-info.json" -ErrorAction SilentlyContinue';
  assert.equal(read(probe), "allow");
  fs.mkdirSync(path.dirname(missing));
  assert.equal(read('gc -LiteralPath "' + missing + '" -ea SilentlyContinue'), "allow");
  assert.equal(read('Get-Content "' + missing + '"'), "allow");
  assert.equal(stats().breakdown.unknownRequests, 0);
  fs.writeFileSync(missing, "{}");
  assert.equal(read(probe), "allow");
  fs.writeFileSync(missing, "x".repeat(70000));
  assert.equal(read(probe), "deny");
});

test("#47: ambiguous, compound and multi-target reads retain dump protection", t => {
  const { file, cwd, hook } = fixture(t);
  const missing = '"' + path.join(cwd, "absent.json") + '"';
  const large = '"' + file("big.json", "x".repeat(70000)) + '"';
  for (const CommandLine of [
    'Set-Content ' + missing + ' -Value ("x" * 70000); Get-Content ' + missing,
    'Get-Content ' + missing + ',' + large, 'Get-Content ' + missing + ' ' + large,
    'Get-Content "' + path.join(cwd, "$name.json") + '"',
    'Get-Content "' + path.join(cwd, "[ab]ig.json") + '"',
    'Get-Content "' + path.join(cwd, "*.json") + '"',
    'Get-Content $cfg', 'Get-Content absent.json', 'cat ' + missing
  ]) {
    assert.equal(hook("run_command", { CommandLine }).decision, "deny", CommandLine);
  }
});

test("#47: a different shell temp directory cannot prove a file is missing", t => {
  const { cwd, env, file, hook } = fixture(t);
  env.TMP = cwd;
  env.TEMP = env.TMPDIR = path.join(cwd, "other-temp");
  fs.mkdirSync(env.TEMP);
  file("big.log", "x".repeat(70000));
  assert.equal(hook("run_command", { CommandLine: 'Get-Content "$env:TMP\\big.log"' }).decision, "deny");
});

test("#47: unset APPDATA stays fail-closed even when AppData\\Roaming has a matching small file", t => {
  const { cwd, env, hook, stats } = fixture(t);
  delete env.APPDATA;
  const roamingDir = path.join(cwd, "AppData", "Roaming");
  fs.mkdirSync(roamingDir, { recursive: true });
  fs.writeFileSync(path.join(roamingDir, "tiny.json"), '{"ok":true}');
  for (const CommandLine of [
    'Get-Content "$env:APPDATA\\tiny.json"',
    'Get-Content "${env:APPDATA}\\tiny.json"',
    "Get-Content '$env:APPDATA\\tiny.json'",
    'Get-Content "%APPDATA%\\tiny.json"'
  ]) {
    assert.equal(hook("run_command", { CommandLine }).decision, "deny", CommandLine);
  }
  const s = stats();
  assert.equal(s.keptOutBytes, 0);
  assert.equal(s.breakdown.unknownRequests, 4);
});

test("#47: outer summary limiters stay scoped to downstream stages of the same statement", t => {
  const { hook } = fixture(t);
  for (const CommandLine of [
    "Get-Content $cfg; echo ok | Out-Null",
    'Get-ChildItem "." | ForEach-Object { echo hi | Out-Null; Get-Content $_.FullName -Raw }'
  ]) {
    assert.equal(hook("run_command", { CommandLine }).decision, "deny", CommandLine);
  }
  for (const CommandLine of [
    'Get-ChildItem "." | ForEach-Object { Get-Content $_.FullName -Raw } | Out-Null',
    'Get-ChildItem "." | ForEach-Object { Get-Content $_.FullName -Raw } | Select-Object -First 20'
  ]) {
    assert.equal(hook("run_command", { CommandLine }).decision, "allow", CommandLine);
  }
});

test("B2: upstream summary limiters never exempt downstream un-paged reads or scriptblocks", t => {
  const { file, hook } = fixture(t);
  const bigFile = file("big-b2.log", "x".repeat(70000));
  for (const CommandLine of [
    "Get-ChildItem ./hooks | Select-Object -First 5 | ForEach-Object { Get-Content $_.FullName -Raw }",
    "echo ok | Out-Null | Get-Content $cfg",
    'Get-ChildItem "." | Measure-Object | ForEach-Object { Get-Content $_.FullName }',
    `echo ok | Select-Object -First 5 | (Get-Content "${bigFile}")`
  ]) {
    assert.equal(hook("run_command", { CommandLine }).decision, "deny", CommandLine);
  }
  for (const CommandLine of [
    `Get-Content "${bigFile}" | Select-Object -First 20`,
    `(Get-Content "${bigFile}") | Select-Object -First 20`,
    'Get-ChildItem "." | ForEach-Object { Get-Content $_.FullName -Raw } | Select-Object -First 20',
    'Get-ChildItem "." | ForEach-Object { Get-Content $_.FullName -Raw } | Out-Null'
  ]) {
    assert.equal(hook("run_command", { CommandLine }).decision, "allow", CommandLine);
  }
});

test("B5: cleanFilePath resolves exact env var names fail-closed while keeping automatic $HOME", async t => {
  const { cwd, env, hook } = fixture(t);

  // 1. TEMP !== TMP: small file in TEMP cannot allow large file in TMP; unset TMP stays fail-closed
  const tmpDir = path.join(cwd, "dir-tmp");
  const tempDir = path.join(cwd, "dir-temp");
  fs.mkdirSync(tmpDir, { recursive: true });
  fs.mkdirSync(tempDir, { recursive: true });
  fs.writeFileSync(path.join(tmpDir, "same.log"), "x".repeat(70000));
  fs.writeFileSync(path.join(tempDir, "same.log"), "ok\n");
  env.TMP = tmpDir;
  env.TEMP = tempDir;
  env.TMPDIR = tempDir;
  assert.equal(hook("run_command", { CommandLine: 'Get-Content "$env:TMP\\same.log"' }).decision, "deny");
  assert.equal(hook("run_command", { CommandLine: 'Get-Content "%TMP%\\same.log"' }).decision, "deny");
  assert.equal(hook("run_command", { CommandLine: 'Get-Content "$env:TEMP\\same.log"' }).decision, "allow");
  delete env.TMP;
  assert.equal(hook("run_command", { CommandLine: 'Get-Content "$env:TMP\\same.log"' }).decision, "deny");

  // 2. Unset LOCALAPPDATA stays fail-closed even when AppData\Local has a matching small file
  delete env.LOCALAPPDATA;
  const localAppDir = path.join(cwd, "AppData", "Local");
  fs.mkdirSync(localAppDir, { recursive: true });
  fs.writeFileSync(path.join(localAppDir, "tiny.json"), '{"ok":true}');
  for (const CommandLine of [
    'Get-Content "$env:LOCALAPPDATA\\tiny.json"',
    'Get-Content "${env:LOCALAPPDATA}\\tiny.json"',
    'Get-Content "%LOCALAPPDATA%\\tiny.json"'
  ]) {
    assert.equal(hook("run_command", { CommandLine }).decision, "deny", CommandLine);
  }

  // 3. Unset $env:HOME stays fail-closed while PowerShell automatic $HOME resolves os.homedir()
  fs.writeFileSync(path.join(cwd, "home-small.txt"), "tiny\n");
  fs.writeFileSync(path.join(cwd, "home-big.txt"), "x".repeat(70000));
  delete env.HOME;
  env.USERPROFILE = cwd;
  for (const CommandLine of [
    'Get-Content "$env:HOME\\home-small.txt"',
    'Get-Content "${env:HOME}\\home-small.txt"',
    'Get-Content "%HOME%\\home-small.txt"'
  ]) {
    assert.equal(hook("run_command", { CommandLine }).decision, "deny", CommandLine);
  }
  if (process.platform === "win32") {
    assert.equal(hook("run_command", { CommandLine: 'Get-Content "$HOME\\home-small.txt"' }).decision, "allow");
    assert.equal(hook("run_command", { CommandLine: 'Get-Content "$HOME\\home-big.txt"' }).decision, "deny");
  }
  const { cleanFilePath } = await import("../hooks/pre-tool-use.mjs");
  const prevHome = process.env.HOME;
  try {
    delete process.env.HOME;
    assert.equal(cleanFilePath("$env:HOME/home-small.txt"), path.normalize("$env:HOME/home-small.txt"));
    assert.equal(cleanFilePath("${env:HOME}/home-small.txt"), path.normalize("${env:HOME}/home-small.txt"));
    assert.equal(cleanFilePath("$HOME/home-small.txt"), path.join(os.homedir(), "home-small.txt"));
    assert.equal(cleanFilePath("${HOME}/home-small.txt"), path.join(os.homedir(), "home-small.txt"));
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
  }
});
