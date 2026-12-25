import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";

import {
  QUOTA_META_KEY,
  buildQuotaExecEnv,
  createDefaultAuthPreflight,
  createQuotaCoordinator,
  isAuthRequiredQuotaError,
  parseAgyUsageOutput,
  parseAgyVersion,
  runQuotaSubprocess,
  supportsAgyLoginStatus
} from "../sidecars/dashboard/quota-fetcher.mjs";
import { readDashboardHtml } from "./helpers/dashboard-html.mjs";

const SAMPLE_USAGE_JSON = JSON.stringify({
  conversation_id: "",
  status: "SUCCESS",
  response: "Gemini Models\tFive Hour Limit Remaining\t88%\t2026-12-15T19:00:00Z\n",
  duration_seconds: 0,
  num_turns: 0,
  usage: { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 },
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            { id: "gemini-5h", window: "5h", remaining_fraction: 0.88, reset_time: "2026-12-15T19:00:00Z" },
            { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.64, reset_time: "2026-12-20T03:00:00Z" }
          ]
        }
      ]
    }
  }
});

test("1. Issue #43: buildQuotaExecEnv forces CI=true & AGY_CLI_DISABLE_AUTO_UPDATE=true with case normalization", () => {
  const env = buildQuotaExecEnv({
    PATH: "C:\\Tools",
    ci: "false",
    CI: "0",
    agy_cli_disable_auto_update: "false",
    AGY_CLI_DISABLE_AUTO_UPDATE: "0",
    UNSET_KEY: undefined
  });
  assert.equal(env.PATH, "C:\\Tools");
  assert.equal(env.CI, "true");
  assert.equal(env.AGY_CLI_DISABLE_AUTO_UPDATE, "true");
  assert.equal(Object.prototype.hasOwnProperty.call(env, "ci"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(env, "agy_cli_disable_auto_update"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(env, "UNSET_KEY"), false);
});

test("2. Issue #43: version parsing & createDefaultAuthPreflight gate login --status on CLI >= 1.5.28 without false-positiving '(Google OAuth)'", async () => {
  assert.deepEqual(parseAgyVersion("1.5.30\n"), [1, 5, 30]);
  assert.deepEqual(parseAgyVersion("agy version v1.5.28-beta"), [1, 5, 28]);
  assert.equal(parseAgyVersion("unknown"), null);
  assert.equal(supportsAgyLoginStatus([1, 5, 27]), false);
  assert.equal(supportsAgyLoginStatus([1, 5, 28]), true);
  assert.equal(supportsAgyLoginStatus([1, 5, 30]), true);
  assert.equal(supportsAgyLoginStatus([2, 0, 0]), true);

  // Older CLI (< 1.5.28): probes --version once (cached), skips `login --status`
  const oldCalls = [];
  const oldPreflight = createDefaultAuthPreflight({
    execFileFn: async (_bin, args) => {
      oldCalls.push(args);
      return { err: null, stdout: "1.5.27\n", stderr: "" };
    }
  });
  const oldRes1 = await oldPreflight({ binPath: "/bin/agy", env: { CI: "true" } });
  const oldRes2 = await oldPreflight({ binPath: "/bin/agy", env: { CI: "true" } });
  assert.deepEqual(oldRes1, { ok: true, checked: false, supportsLoginStatus: false, legacyPrint: false });
  assert.deepEqual(oldRes2, oldRes1);
  assert.equal(oldCalls.length, 1, "--version must be cached per binPath");
  assert.deepEqual(oldCalls[0], ["--version"]);

  // Modern CLI (>= 1.5.28): signed-in output containing "(Google OAuth)" must PASS
  const modernCalls = [];
  let signedIn = true;
  let simulateTimeout = false;
  const modernPreflight = createDefaultAuthPreflight({
    execFileFn: async (_bin, args) => {
      modernCalls.push(args);
      if (args[0] === "--version") {
        return { err: null, stdout: "1.5.30\n", stderr: "" };
      }
      if (args[0] === "login" && args[1] === "--status") {
        if (simulateTimeout) {
          return { err: Object.assign(new Error("timed out"), { code: "ETIMEDOUT", killed: true }), stdout: "", stderr: "" };
        }
        if (signedIn) {
          return { err: null, stdout: "Signed in as user@gmail.com (Google OAuth).\n", stderr: "" };
        }
        return {
          err: Object.assign(new Error("exit 1"), { code: 1 }),
          stdout: "",
          stderr: "Not logged in. Run `agy login` to sign in.\n"
        };
      }
      throw new Error(`Unexpected args: ${JSON.stringify(args)}`);
    }
  });

  const okCheck = await modernPreflight({ binPath: "C:\\agy.exe", env: { CI: "true" } });
  assert.deepEqual(okCheck, { ok: true, checked: true, supportsLoginStatus: true });

  signedIn = false;
  const loggedOutCheck = await modernPreflight({ binPath: "C:\\agy.exe", env: { CI: "true" } });
  assert.equal(loggedOutCheck.ok, false);
  assert.equal(loggedOutCheck.status, "auth_required");
  assert.equal(loggedOutCheck.supportsLoginStatus, true);

  // Timeout during login --status must fail closed (never proceed to `/usage`)
  simulateTimeout = true;
  const timeoutCheck = await modernPreflight({ binPath: "C:\\agy.exe", env: { CI: "true" } });
  assert.equal(timeoutCheck.ok, false);
  assert.equal(timeoutCheck.status, "error");
  assert.equal(timeoutCheck.isTimeout, true);

  // --version was called once, login --status three times
  assert.equal(modernCalls.filter((a) => a[0] === "--version").length, 1);
  assert.equal(modernCalls.filter((a) => a[0] === "login").length, 3);

  // reset() invalidates cached version
  modernPreflight.reset();
  simulateTimeout = false;
  signedIn = true;
  await modernPreflight({ binPath: "C:\\agy.exe", env: { CI: "true" } });
  assert.equal(modernCalls.filter((a) => a[0] === "--version").length, 2);

  // ENOENT maps cleanly to not_installed
  const missingPreflight = createDefaultAuthPreflight({
    execFileFn: async () => ({ err: Object.assign(new Error("ENOENT"), { code: "ENOENT" }), stdout: "", stderr: "" })
  });
  const missingRes = await missingPreflight({ binPath: "C:\\missing\\agy.exe", env: { CI: "true" } });
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.status, "not_installed");
});

function probeCoordinator(run) {
  return createQuotaCoordinator({
    resolveBinaryFn: () => "/bin/agy",
    authCheckFn: createDefaultAuthPreflight({ execFileFn: run }),
    execFileFn: run,
    allowInTest: true
  });
}

test("Issue #43: an unknown or failed version probe never starts a prompt, and can recover", async () => {
  for (const failure of [
    { stdout: "unknown" },
    { err: { code: "ETIMEDOUT", killed: true }, stdout: "1.6.1" },
    { err: { code: 1 }, stderr: "failed to detect 1.5.21" }
  ]) {
    const calls = [];
    let version = failure;
    const quota = probeCoordinator(async (_, args) => {
      calls.push(args.join(" "));
      if (args[0] === "--version") return version;
      if (args[0] === "login") return { stdout: "Signed in" };
      return { stdout: SAMPLE_USAGE_JSON };
    });
    await quota.triggerStartup();
    await quota.refresh({ reason: "manual" });
    assert.deepEqual(calls, ["--version", "--version"]);
    version = { stdout: "1.6.1" };
    assert.equal((await quota.refresh({ reason: "manual", force: true })).available, true);
    assert.deepEqual(calls.slice(2), ["--version", "login --status", "usage --json"]);
  }
});

test("Issue #43: legacy quota works by explicit click only, even across restarts and reset boundaries", async () => {
  for (const [v, expected] of [
    ["1.1.10", null], ["1.1.11", "-p /usage --output-format json"], ["1.5.21", "-p /usage --output-format json"],
    ["1.5.22", "usage --json"], ["1.5.27", "usage --json"]
  ]) {
    const calls = [];
    const run = async (_, args) => {
      if (args[0] === "--version") return { stdout: v };
      calls.push(args.join(" "));
      return { stdout: SAMPLE_USAGE_JSON };
    };
    for (let i = 0; i < 2; i++) await probeCoordinator(run).triggerStartup();
    const q = probeCoordinator(run);
    const start = await q.triggerStartup();
    await q.refresh({ reason: "activity", force: true });
    assert.deepEqual(calls, [], v);
    assert.equal(Boolean(start.manualOnly), Boolean(expected), v);
    const manual = await q.refresh({ reason: "manual" });
    if (expected) {
      assert.equal(manual.gemini.fiveHour.remainingPct, 88);
      assert.equal(manual.gemini.weekly.remainingPct, 64);
      assert.equal(manual.manualOnly, true);
      assert.equal(q.getIslandQuotaSnapshot().gemini.weekly.remainingPct, 64);
    }
    await q.refresh({ reason: "reset_crossed", force: true });
    assert.deepEqual(calls, expected ? [expected] : [], v);
  }
});

test("Issue #43: expired login or failed usage never falls back to print mode", async () => {
  for (const result of [
    { err: { code: 1 }, stderr: "authentication required" },
    { err: { code: "ETIMEDOUT" } },
    { stdout: "invalid response" }
  ]) {
    const calls = [];
    const q = probeCoordinator(async (_, args) => {
      calls.push(args.join(" "));
      if (args[0] === "--version") return { stdout: "1.5.28" };
      if (args[0] === "login") return { stdout: "Signed in" };
      return result;
    });
    assert.equal((await q.triggerStartup()).available, false);
    assert.deepEqual(calls, ["--version", "login --status", "usage --json"]);
  }
});

test("Issue #43: expired login leaves a manual retry until quota recovers", async () => {
  let signedIn = false;
  const calls = [];
  const q = probeCoordinator(async (_, args) => {
    calls.push(args.join(" "));
    if (args[0] === "--version") return { stdout: "1.6.1" };
    if (args[0] === "login") return { stdout: "Signed in" };
    return signedIn ? { stdout: SAMPLE_USAGE_JSON } : { err: { code: 1 }, stderr: "authentication required" };
  });
  const expired = await q.triggerStartup();
  assert.equal(expired.available, false);
  assert.equal(expired.manualOnly, true);
  signedIn = true;
  await q.refresh({ reason: "activity", force: true });
  assert.deepEqual(calls, ["--version", "login --status", "usage --json"]);
  const recovered = await q.refresh({ reason: "manual" });
  assert.equal(recovered.available, true);
  assert.equal(recovered.manualOnly, false);
  assert.deepEqual(calls.slice(3), ["login --status", "usage --json"]);
});

test("B4: transient manual refresh errors (ETIMEDOUT / preflight timeout) preserve manualOnly latch until recovery", async () => {
  let clockMs = Date.parse("2026-12-25T10:00:00Z");
  let mode = "auth_fail";
  const calls = [];
  const runner = async (_bin, args) => {
    calls.push(args.join(" "));
    if (args[0] === "--version") return { err: null, stdout: "1.6.1\n", stderr: "" };
    if (args[0] === "login" && args[1] === "--status") {
      if (mode === "preflight_timeout") {
        return {
          err: Object.assign(new Error("timed out"), { code: "ETIMEDOUT", killed: true }),
          stdout: "",
          stderr: ""
        };
      }
      return { err: null, stdout: "Signed in as user@gmail.com (Google OAuth).\n", stderr: "" };
    }
    if (mode === "auth_fail") {
      return { err: { code: 1 }, stdout: "", stderr: "authentication required" };
    }
    if (mode === "usage_timeout") {
      return {
        err: Object.assign(new Error("timed out"), { code: "ETIMEDOUT", killed: true }),
        stdout: "",
        stderr: ""
      };
    }
    return { err: null, stdout: SAMPLE_USAGE_JSON, stderr: "" };
  };

  const q = createQuotaCoordinator({
    resolveBinaryFn: () => "/bin/agy",
    authCheckFn: createDefaultAuthPreflight({ execFileFn: runner }),
    execFileFn: runner,
    nowFn: () => clockMs,
    errorBackoffMs: 60_000,
    manualCooldownMs: 8_000,
    allowInTest: true
  });

  // 1. Auth failure during usage latches manualOnly: true
  const s1 = await q.triggerStartup();
  assert.equal(s1.available, false);
  assert.equal(s1.manualOnly, true);

  // 2. Manual refresh hits usage ETIMEDOUT -> manualOnly MUST remain true
  mode = "usage_timeout";
  const s2 = await q.refresh({ reason: "manual", force: true });
  assert.equal(s2.status, "error");
  assert.equal(s2.error, "timeout");
  assert.equal(s2.manualOnly, true, "usage ETIMEDOUT must not clear manualOnly latch");

  const callsAfterUsageTimeout = calls.length;
  await q.refresh({ reason: "activity", force: true });
  assert.equal(q.maybeTriggerOnActivity("conv-b4:1:100:1", "stats"), false);
  clockMs += 120_000;
  assert.equal(q.maybeTriggerOnActivity("conv-b4:2:200:2", "stats"), false);
  assert.equal(calls.length, callsAfterUsageTimeout, "background activity must stay suppressed while manualOnly is latched");

  // 3. Manual refresh hits preflight login --status timeout -> manualOnly MUST still remain true
  mode = "preflight_timeout";
  const s3 = await q.refresh({ reason: "manual", force: true });
  assert.equal(s3.status, "error");
  assert.equal(s3.error, "timeout");
  assert.equal(s3.manualOnly, true, "preflight timeout must not clear manualOnly latch");

  const callsAfterPreflightTimeout = calls.length;
  await q.refresh({ reason: "activity", force: true });
  assert.equal(calls.length, callsAfterPreflightTimeout);

  // 4. Subsequent manual refresh succeeds -> restores manualOnly: false
  mode = "ok";
  const s4 = await q.refresh({ reason: "manual", force: true });
  assert.equal(s4.available, true);
  assert.equal(s4.status, "ok");
  assert.equal(s4.manualOnly, false);
});

test("3. Issue #43: logged-out CLI >= 1.5.28 never executes `/usage`, rechecks safely via `login --status`, and auto-recovers after `agy login`", async () => {
  let clockMs = Date.parse("2026-12-15T16:00:00Z");
  let isSignedIn = false;
  const calls = [];
  const metaMap = new Map([
    [QUOTA_META_KEY, JSON.stringify({ fetchedAt: clockMs - 5000, gemini: { fiveHour: { remainingFraction: 0.7 } } })]
  ]);

  const sharedExec = async (_bin, args, opts) => {
    calls.push({ args, env: opts?.env });
    if (args[0] === "--version") {
      return { err: null, stdout: "1.5.30\n", stderr: "" };
    }
    if (args[0] === "login" && args[1] === "--status") {
      return isSignedIn
        ? { err: null, stdout: "Signed in as newaccount@gmail.com (Google OAuth).\n", stderr: "" }
        : { err: Object.assign(new Error("exit 1"), { code: 1 }), stdout: "Not signed in.\n", stderr: "" };
    }
    if (args.join(" ") === "usage --json") {
      return { err: null, stdout: SAMPLE_USAGE_JSON, stderr: "" };
    }
    throw new Error(`Unexpected command: ${JSON.stringify(args)}`);
  };

  const coord = createQuotaCoordinator({
    getExistingRuntimeStore: () => ({
      getMeta: (k, def = "") => (metaMap.has(k) ? metaMap.get(k) : def),
      setMeta: (k, v) => metaMap.set(k, v)
    }),
    resolveBinaryFn: () => "C:\\fake\\agy.exe",
    authCheckFn: createDefaultAuthPreflight({ execFileFn: sharedExec }),
    execFileFn: sharedExec,
    nowFn: () => clockMs,
    unavailableBackoffMs: 300_000,
    allowInTest: true
  });

  // Startup after switching accounts while CLI is signed out: NEVER runs `/usage`
  const startupSnap = await coord.triggerStartup();
  assert.equal(startupSnap.available, false);
  assert.equal(startupSnap.status, "unavailable");
  assert.equal(metaMap.get(QUOTA_META_KEY), "", "auth_required must clear stale persisted quota cache");
  assert.equal(calls.filter((c) => ["-p", "usage"].includes(c.args[0])).length, 0, "must NEVER run `-p /usage` when login --status fails");
  assert.equal(calls[0].env.CI, "true");
  assert.equal(calls[0].env.AGY_CLI_DISABLE_AUTO_UPDATE, "true");

  // Seed baseline activity & send messages within 5m backoff -> 0 subprocess calls
  assert.equal(coord.maybeTriggerOnActivity("conv-1:1:1000:1", "stats"), false);
  clockMs += 60_000;
  assert.equal(coord.maybeTriggerOnActivity("conv-1:2:2000:2", "stats"), false);
  assert.equal(calls.length, 2, "must remain silent during unavailable backoff");

  // Past 5m backoff while still logged out: re-checks ONLY `login --status`, STILL never `/usage`
  clockMs += 250_000;
  assert.equal(coord.maybeTriggerOnActivity("conv-1:3:3000:3", "stats"), true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls.filter((c) => ["-p", "usage"].includes(c.args[0])).length, 0);
  assert.equal(calls.filter((c) => c.args[0] === "login").length, 2);

  // User signs in via `agy login` -> next activity check after backoff auto-recovers quota
  isSignedIn = true;
  clockMs += 305_000;
  assert.equal(coord.maybeTriggerOnActivity("conv-1:4:4000:4", "stats"), true);
  await new Promise((r) => setTimeout(r, 20));
  const recovered = coord.getSnapshot();
  assert.equal(recovered.available, true);
  assert.equal(recovered.status, "ok");
  assert.equal(recovered.gemini.fiveHour.remainingPct, 88);
  assert.deepEqual(calls.slice(-2).map(c => c.args), [["login", "--status"], ["usage", "--json"]]);
});

test("4. Issue #43: OAuth / auth errors from `/usage` (plain-text stdout, JSON error, stderr, or partial timeout) latch auto-retries OFF", async () => {
  // Plain-text OAuth URL & auth-code prompt on stdout (non-JSON) must classify as authRequired + unavailable
  const oauthPromptOut =
    "Open this URL in your browser: https://accounts.google.com/o/oauth2/v2/auth?client_id=abc\nPaste the authorization code here:";
  const parsedPrompt = parseAgyUsageOutput(oauthPromptOut);
  assert.equal(parsedPrompt.ok, false);
  assert.equal(parsedPrompt.status, "unavailable");
  assert.equal(parsedPrompt.authRequired, true);
  assert.equal(isAuthRequiredQuotaError("invalid_grant: refresh token expired"), true);
  assert.equal(isAuthRequiredQuotaError("Signed in as test@gmail.com (Google OAuth)."), false);

  let clockMs = Date.parse("2026-12-15T16:10:00Z");
  let mode = "oauth_timeout";
  let usageCalls = 0;

  const coord = createQuotaCoordinator({
    resolveBinaryFn: () => "C:\\fake\\agy.exe",
    nowFn: () => clockMs,
    errorBackoffMs: 60_000,
    unavailableBackoffMs: 300_000,
    manualCooldownMs: 8_000,
    allowInTest: true,
    execFileFn: async (_bin, _args, opts) => {
      usageCalls += 1;
      assert.equal(opts?.env?.CI, "true");
      if (mode === "oauth_timeout") {
        return {
          err: Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT", killed: true }),
          stdout: "",
          stderr: oauthPromptOut
        };
      }
      return { err: null, stdout: SAMPLE_USAGE_JSON, stderr: "" };
    }
  });

  // Startup hits timeout with OAuth prompt on stderr -> classified unavailable & LATCHED off
  const s1 = await coord.triggerStartup();
  assert.equal(s1.available, false);
  assert.equal(s1.status, "unavailable");
  assert.equal(usageCalls, 1);

  // Even 10 minutes and 24 hours later, sending messages MUST NOT retry `/usage`
  assert.equal(coord.maybeTriggerOnActivity("conv-2:1:500:1", "stats"), false);
  clockMs += 10 * 60_000;
  assert.equal(coord.maybeTriggerOnActivity("conv-2:2:1000:2", "stats"), false);
  clockMs += 24 * 60 * 60_000;
  assert.equal(coord.maybeTriggerOnActivity("conv-2:3:1500:3", "stats"), false);
  assert.equal(usageCalls, 1, "auth-latched coordinator must never auto-retry `/usage` on messages");

  // Explicit manual click after user completes `agy login` recovers and unlatches
  mode = "ok";
  const manualRes = await coord.refresh({ reason: "manual" });
  assert.equal(manualRes.available, true);
  assert.equal(manualRes.status, "ok");
  assert.equal(usageCalls, 2);

  // Once recovered, normal activity auto-refresh works again after autoCooldownMs
  clockMs += 4 * 60_000;
  assert.equal(coord.maybeTriggerOnActivity("conv-2:4:2000:4", "stats"), true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(usageCalls, 3);
});

test("5. Issue #43: consecutive silent timeouts back off exponentially and error state respects manualCooldownMs", async () => {
  let clockMs = Date.parse("2026-12-15T16:20:00Z");
  let calls = 0;

  const coord = createQuotaCoordinator({
    resolveBinaryFn: () => "C:\\fake\\agy.exe",
    nowFn: () => clockMs,
    errorBackoffMs: 60_000,
    unavailableBackoffMs: 300_000,
    manualCooldownMs: 8_000,
    allowInTest: true,
    execFileFn: async () => {
      calls += 1;
      return {
        err: Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT", killed: true }),
        stdout: "",
        stderr: ""
      };
    }
  });

  // First manual attempt times out -> status: error
  const r1 = await coord.refresh({ reason: "manual" });
  assert.equal(r1.status, "error");
  assert.equal(r1.error, "timeout");
  assert.equal(calls, 1);

  // Repeat manual call within 8s MUST NOT bypass manualCooldownMs on error state
  clockMs += 2_000;
  await coord.refresh({ reason: "manual" });
  assert.equal(calls, 1, "error state must still honor manualCooldownMs");

  // Seed baseline activity; 1st error backoff is 60s -> triggers 2nd timeout at +65s
  assert.equal(coord.maybeTriggerOnActivity("conv-3:1:100:1", "stats"), false);
  clockMs += 65_000;
  assert.equal(coord.maybeTriggerOnActivity("conv-3:2:200:2", "stats"), true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 2);

  // After 2 consecutive timeouts, backoff jumps to >= max(8*60s=480s, 300s) -> silent at +180s and +400s
  clockMs += 180_000;
  assert.equal(coord.maybeTriggerOnActivity("conv-3:3:300:3", "stats"), false);
  clockMs += 220_000;
  assert.equal(coord.maybeTriggerOnActivity("conv-3:4:400:4", "stats"), false);
  assert.equal(calls, 2, "repeated timeouts must not spam probes every 60s");
});

test("6. Issue #43: runQuotaSubprocess closes stdin immediately (stdio ignore), passes CI=true, and enforces timeout", async () => {
  // Child reads stdin to EOF and prints env flags; if stdin stayed open this would hang and time out
  const eofRes = await runQuotaSubprocess(
    process.execPath,
    [
      "-e",
      "let data=''; process.stdin.on('data', d => data += d); process.stdin.on('end', () => { process.stdout.write(JSON.stringify({ ci: process.env.CI, upd: process.env.AGY_CLI_DISABLE_AUTO_UPDATE, stdinLen: data.length })); });"
    ],
    {
      timeout: 5000,
      maxBuffer: 8192,
      windowsHide: true,
      env: buildQuotaExecEnv(process.env)
    }
  );
  assert.equal(eofRes.err, null);
  const payload = JSON.parse(eofRes.stdout);
  assert.equal(payload.ci, "true");
  assert.equal(payload.upd, "true");
  assert.equal(payload.stdinLen, 0);

  // Hanging child is terminated promptly with ETIMEDOUT and preserves partial stderr
  const t0 = Date.now();
  const timeoutRes = await runQuotaSubprocess(
    process.execPath,
    ["-e", "process.stderr.write('Paste authorization code:'); setInterval(() => {}, 1000);"],
    {
      timeout: process.env.CI ? 1500 : 250,
      maxBuffer: 8192,
      windowsHide: true,
      env: buildQuotaExecEnv(process.env)
    }
  );
  const elapsed = Date.now() - t0;
  assert.equal(timeoutRes.err?.code, "ETIMEDOUT");
  assert.equal(timeoutRes.err?.killed, true);
  assert.ok(timeoutRes.stderr.includes("Paste authorization code:"), `expected partial stderr, got: ${timeoutRes.stderr}`);
  assert.ok(elapsed < (process.env.CI ? 5000 : 3000), `timeout settlement took too long (${elapsed}ms)`);
});

test("7. Issue #43: dashboard refreshData(true) does not auto-retry /api/quota on error/idle/unavailable states", async () => {
  const html = readDashboardHtml();
  const scriptMatches = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
  const mainScript = scriptMatches.map((m) => m[1]).find((s) => s.includes("function refreshData("));
  assert.ok(mainScript, "dashboard main script must define refreshData");

  const quotaPosts = [];
  const noopEl = {
    textContent: "",
    innerText: "",
    title: "",
    style: {},
    dataset: {},
    classList: { add() {}, remove() {}, contains: () => false },
    setAttribute() {},
    getAttribute: () => "",
    removeAttribute() {},
    addEventListener() {},
    removeEventListener() {}
  };
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    Promise,
    Error,
    Headers,
    URLSearchParams,
    AbortController,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: {
      hidden: false,
      documentElement: noopEl,
      body: noopEl,
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    window: {
      location: { search: "", href: "http://127.0.0.1:8765/" },
      addEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {} })
    },
    fetch: (url, opts) => {
      if (url === "/api/quota") {
        quotaPosts.push({ url, opts });
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ ok: true, quota: { available: false, status: "unavailable", gemini: null } })
        });
      }
      return new Promise(() => {});
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(mainScript, sandbox);

  // Error, idle, and unavailable states must NOT trigger /api/quota on unrelated refreshData(true)
  for (const status of ["error", "idle", "unavailable", "not_installed"]) {
    vm.runInContext(`cachedQuotaState = { available: false, status: ${JSON.stringify(status)} }; refreshData(true);`, sandbox);
  }
  assert.equal(quotaPosts.length, 0, "unrelated refreshData(true) must not poke /api/quota while quota is unavailable/errored");

  vm.runInContext("cachedQuotaState = { available: true, manualOnly: true }; refreshData(true);", sandbox);
  assert.equal(quotaPosts.length, 0, "unrelated panel actions must not launch the legacy command");

  // When quota IS available, manual refreshData(true) still refreshes it
  vm.runInContext("cachedQuotaState = { available: true, status: 'ok' }; refreshData(true);", sandbox);
  assert.equal(quotaPosts.length, 1, "manual refreshData(true) should still refresh an actively available quota card");
});
