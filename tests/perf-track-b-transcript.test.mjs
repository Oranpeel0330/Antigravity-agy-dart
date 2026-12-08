// Track B: `analyzeTranscriptCache` answers from a prefix ledger when the same step array grows.
// Every case here compares that answer with a full replay of a fresh copy of the array, and runs
// with AGY_DART_AUDIT_INCREMENTAL=1 so the analyzer also checks itself on every incremental call.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { analyzeTranscriptCache } from "../context/lib/cache-analyzer.js";
import {
  FoldJournal,
  JournaledMap,
  JournaledSet,
  NowProbe,
  foldKeyOf
} from "../context/lib/cache/prefix-ledger.js";
import { deduplicateTranscriptSteps, stepDedupKeyOf as dedupKeyOf } from "../context/lib/cache/usage-normalizer.js";

process.env.AGY_DART_AUDIT_INCREMENTAL = "1";
delete process.env.AGY_DART_DISABLE_INCREMENTAL_ANALYZER;

function withEnv(name, value, run) {
  const before = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try {
    return run();
  } finally {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  }
}

/** The reference answer: a copy of the array (no ledger can match it) replayed from step 0. */
function fullReplay(steps, options) {
  return withEnv("AGY_DART_DISABLE_INCREMENTAL_ANALYZER", "1", () => analyzeTranscriptCache(steps.slice(), options));
}

function assertSameAsReplay(live, options, label) {
  const incremental = analyzeTranscriptCache(live, options);
  assert.deepStrictEqual(incremental, fullReplay(live, options), label);
  return incremental;
}

// Seeded generator of transcripts that mix every step shape the analyzer distinguishes.
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const T_BASE = Date.parse("2026-12-08T00:00:00Z");
const MODELS = ["claude-opus-4-6", "claude-opus-4-6", "gemini-3.1-pro", "gemini-4-512k", "claude-sonnet-4-5", ""];
const COMMANDS = [
  "npm test",
  "npm test -- --grep auth",
  "npm run lint",
  "npx tsc --noEmit",
  "pytest -k parser",
  "node --test tests/a.test.mjs",
  "cargo test",
  "npm run build && npm test",
  "git status",
  "ls -la",
  "rg TODO src | head -5"
];
const FILES = ["src/a.js", "src/b.ts", "src/c.py", "lib/d.rs", "README.md"];
const ERROR_BODIES = [
  "AssertionError: expected 1 to equal 2\n    at Object.<anonymous> (src/a.js:3:9)",
  "  TypeError: x is not a function",
  "3 failed, 7 passed",
  "1 failed",
  "0 failed, 9 passed",
  "error TS2345: Argument of type 'string' is not assignable.",
  "src/b.ts(3,4): error TS1005: ';' expected.",
  "src/b.ts:12:7 - error TS2322: Type 'number' is not assignable to type 'string'.",
  "FAIL src/a.test.js",
  "FAILED tests/test_c.py::test_parse - assert 1 == 2",
  "not ok 3 - parses input",
  "✖ 2 problems (2 errors, 0 warnings)",
  "✖ 0 problems",
  "Traceback (most recent call last):\n  File \"c.py\", line 3\nValueError: bad",
  "Error: timed out waiting for server",
  "Error: Cannot find module './x'",
  "error[E0308]: mismatched types",
  "Syntax error near unexpected token",
  "Compilation failed",
  "E   assert 1 == 2",
  "Assertion failed: (x > 0)",
  "FATAL ERROR: heap out of memory",
  "ℹ fail 2",
  "ℹ fail 0",
  "✘ [ERROR] Could not resolve \"./x\"",
  "Encountered error in step execution: boom",
  "Tool error (edit): no match",
  "Verify [FAIL exit 1] npm test",
  "## [FAIL] test (exit 1)\nAssertionError: nope",
  "## [ERROR] lint crashed",
  "## [TIMEOUT] test",
  "Verify [TIMEOUT after 60s] npm test",
  "without errors and 0 warnings",
  "warning: unused variable",
  "errors: none"
];
const NOISE_LINES = [
  "INFO 2026-12-08 steady telemetry record payload without errors 0123456789abcdef",
  "debug: resolved 12 modules in 3ms",
  "ok 14 - handles empty input (1.2ms)",
  "   compiled src/a.js -> dist/a.js",
  "\x1b[32mPASS\x1b[0m tests/unit/b.test.js",
  "the tool handled it; nothing else to report",
  "status code 200 for GET /health",
  "[12:00:01] child exited normally",
  "Log: /tmp/run-12.log"
];

function generateTranscript(seed, { turns = 24 } = {}) {
  const rnd = makeRng(seed);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const chance = (p) => rnd() < p;
  const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
  const steps = [];
  let clock = 0;
  let stepIndex = 0;
  let ctx = int(8000, 60000);
  let model = pick(MODELS);
  let callSeq = 0;
  let bgSeq = 0;
  const openBg = [];
  const iso = (sec) => new Date(T_BASE + sec * 1000).toISOString();
  const nextIndex = () => {
    stepIndex += 1;
    return chance(0.08) ? undefined : stepIndex;
  };
  const stamp = () => (chance(0.1) ? undefined : iso(clock));
  const noise = (lines) => {
    const out = [];
    for (let k = 0; k < lines; k++) out.push(chance(0.7) ? NOISE_LINES[0] : pick(NOISE_LINES));
    return out.join(chance(0.1) ? "\r\n" : "\n");
  };
  const header = (code) =>
    `Created At: ${iso(clock)}\nCompleted At: ${iso(clock + 2)}\n` +
    (code === null ? "" : `Command exited with code ${code}.\n`) +
    (chance(0.85) ? "Command output:\n" : "");

  const resultFor = (call) => {
    const res = { type: chance(0.85) ? "GENERIC" : "TOOL_RESULT", step_index: nextIndex(), tool_call_id: call.id, created_at: stamp() };
    const name = call.name;
    const big = chance(0.2);
    const pad = () => noise(big ? int(120, 700) : int(0, 6));
    if (name === "run_command" || name === "run_checks") {
      const roll = rnd();
      if (roll < 0.45) {
        res.content = `${header(chance(0.8) ? 0 : null)}${pad()}\npass ${int(1, 30)}\nfail 0\n`;
        if (chance(0.15)) res.exit_code = 0;
        if (chance(0.1)) res.status = "SUCCESS";
      } else if (roll < 0.75) {
        const where = rnd();
        const body = pick(ERROR_BODIES);
        const text = where < 0.34 ? `${body}\n${pad()}` : where < 0.67 ? `${pad()}\n${body}\n${pad()}` : `${pad()}\n${body}\n`;
        res.content = `${header(chance(0.7) ? int(1, 2) : null)}${text}`;
        if (chance(0.15)) res.exit_code = 1;
        if (chance(0.1)) res.status = "ERROR";
        if (chance(0.05)) res.is_error = true;
      } else if (roll < 0.82) {
        res.content = `${header(null)}Command timed out after 60s\n${chance(0.5) ? pad() : ""}`;
        if (chance(0.3)) res.timed_out = true;
      } else if (roll < 0.89) {
        res.content = chance(0.5) ? "The command was canceled by the user." : `Created At: ${iso(clock)}\nTool execution was cancelled\n`;
        if (chance(0.4)) res.canceled = true;
      } else if (roll < 0.95 && name === "run_command") {
        bgSeq += 1;
        const taskId = `bg-${seed}-${bgSeq}`;
        openBg.push(taskId);
        res.content = `Created At: ${iso(clock)}\nTool is running as a background task with task id: "${taskId}"\n`;
      } else if (name === "run_checks") {
        res.content = `Checks: 2/3 passed, 1 failed\n## [PASS] lint\n## [PASS] build\n${chance(0.6) ? "## [FAIL] test (exit 1)\nAssertionError: nope\n" : ""}`;
      } else {
        res.content = chance(0.5) ? "" : `${header(0)}`;
      }
    } else if (name === "view_file" || name === "grep_search") {
      res.content = chance(0.5)
        ? `export function f() {\n  throw new TypeError("x");\n}\n// 3 failed attempts\n${pad()}`
        : [{ type: "text", text: `line ${int(1, 9)}\nError: sample in source` }, ...(chance(0.3) ? [{ type: "image", data: "aGk=" }] : [])];
    } else if (name === "browser_subagent") {
      res.content = `subagent finished\n${pad()}`;
      if (chance(0.5)) res.is_subagent = true;
    } else {
      res.content = chance(0.85) ? "File edited successfully." : chance(0.5) ? "Atomic edit aborted: hunk 2 did not match" : "Partial edit applied: 1 of 2 hunks";
    }
    return res;
  };

  for (let t = 0; t < turns; t++) {
    if (chance(0.03)) steps.push(pick([null, 42, "stray", {}, { type: 7 }, { type: "GENERIC" }, [], { type: "PLANNER_RESPONSE" }]));
    if (chance(0.2)) {
      clock += pick([1, 5, 30, 400, 2000]);
      steps.push({
        type: "USER_INPUT",
        step_index: nextIndex(),
        created_at: stamp(),
        ...(chance(0.12) ? { media: [{ type: "image", data: "aGk=", tokens: 258 }, { type: "image", bytes: 2048 }] } : {}),
        content: chance(0.1) ? "/compact" : chance(0.15) ? [{ type: "text", text: "see image" }, { type: "image", data: "aGk=" }] : pick(["fix the test", "continue", "run lint please"])
      });
    }
    if (chance(0.12)) {
      const done = openBg.length > 0 && chance(0.7) ? openBg.splice(Math.floor(rnd() * openBg.length), 1)[0] : null;
      steps.push({
        type: "SYSTEM_MESSAGE",
        step_index: nextIndex(),
        created_at: stamp(),
        content: done
          ? chance(0.6)
            ? `Task id "${done}" finished with result: Command exited with code 0.\nCommand output:\npass 4\nfail 0\n`
            : `Task id "${done}" failed with error: Command exited with code 1.\nCommand output:\n${pick(ERROR_BODIES)}\n`
          : pick(["[Notice] The conversation has been idle for 12m with background tasks or subagents still running.", "[agy-dart TTL Keepalive] ping", "<SYSTEM_MESSAGE>reminder: stay on task</SYSTEM_MESSAGE>", "Conversation was compacted. Summary of the previous conversation: ..."])
      });
    }
    if (chance(0.04)) {
      steps.push({ type: pick(["COMPACTION", "CONTEXT_SUMMARY"]), step_index: nextIndex(), created_at: stamp(), content: "summary" });
      ctx = Math.max(4000, Math.floor(ctx * 0.3));
    }

    if (chance(0.06)) {
      // reference turn, one or two cold turns, then a turn that reads exactly the reference context again
      const base = ctx + int(100, 900);
      const coldCount = chance(0.7) ? 1 : 2;
      const episode = [[base, ctx]];
      for (let k = 1; k <= coldCount; k++) episode.push([base + 3000 * k, 0]);
      episode.push([base + 3000 * coldCount + 2600, chance(0.8) ? base : base + 1]);
      for (const [turnCtx, read] of episode) {
        clock += pick([4, 12, 30]);
        steps.push({
          type: "PLANNER_RESPONSE",
          step_index: nextIndex(),
          created_at: iso(clock),
          model: "gemini-4-512k",
          input_tokens: turnCtx - read,
          cache_read_tokens: read,
          output_tokens: 40
        });
      }
      ctx = episode[episode.length - 1][0];
      model = "gemini-4-512k";
    }
    clock += pick([3, 15, 15, 40, 200, 320, 1000, 4000]);
    if (chance(0.08)) model = pick(MODELS);
    const isSub = chance(0.1);
    const shrink = chance(0.05);
    const prevCtx = ctx;
    ctx = shrink ? Math.max(3000, Math.floor(ctx * 0.35)) : ctx + int(50, 9000);
    const planner = { type: "PLANNER_RESPONSE", step_index: nextIndex(), created_at: stamp() };
    if (model && chance(0.92)) planner.model = model;
    if (isSub) {
      planner.is_subagent = true;
      if (chance(0.7)) planner.subagent_id = `sub-${int(1, 2)}`;
    }
    if (chance(0.93)) {
      const roll = rnd();
      const read = roll < 0.7 ? Math.min(prevCtx, ctx - int(10, 400)) : roll < 0.85 ? 0 : Math.floor(prevCtx * rnd());
      planner.input_tokens = Math.max(1, ctx - Math.max(0, read));
      if (chance(0.92)) planner.cache_read_tokens = Math.max(0, read);
      if (chance(0.25)) planner.cache_creation_input_tokens = int(100, 6000);
      planner.output_tokens = int(20, 900);
      if (chance(0.3)) planner.thinking_tokens = int(50, 4000);
    }
    if (chance(0.15)) planner.thinking = "considering the failure and next edit";
    if (chance(0.5)) planner.content = "Working on it.";
    const calls = [];
    const callCount = pick([0, 1, 1, 1, 2, 3]);
    for (let c = 0; c < callCount; c++) {
      callSeq += 1;
      const kind = rnd();
      const id = `call-${seed}-${callSeq}`;
      if (kind < 0.45) calls.push({ id, name: "run_command", args: { CommandLine: pick(COMMANDS) } });
      else if (kind < 0.7) calls.push({ id, name: pick(["edit_file", "write_file", "replace_file_content"]), args: { Path: pick(FILES) } });
      else if (kind < 0.85) calls.push({ id, name: pick(["view_file", "grep_search"]), args: { AbsolutePath: pick(FILES), Query: "TODO" } });
      else if (kind < 0.93) calls.push({ id, name: "run_checks", args: { names: ["lint", "test"] } });
      else calls.push({ id, name: "browser_subagent", args: { Task: "inspect page" } });
    }
    if (calls.length > 0) planner.tool_calls = calls;
    steps.push(planner);

    for (const call of calls) {
      if (chance(0.06)) continue;
      clock += pick([0, 1, 2, 30]);
      const res = resultFor(call);
      if (isSub && chance(0.5)) res.is_subagent = true;
      steps.push(res);
      if (chance(0.04)) steps.push({ ...res, content: `${typeof res.content === "string" ? res.content : ""}\nlate tail line` });
    }
    if (chance(0.04)) steps.push({ type: "GENERIC", step_index: nextIndex(), tool_call_id: `orphan-${t}`, content: `${header(1)}${pick(ERROR_BODIES)}` });
    if (chance(0.05) && steps.length > 4) {
      const earlier = steps[int(0, steps.length - 1)];
      if (earlier && typeof earlier === "object" && !Array.isArray(earlier) && earlier.type === "PLANNER_RESPONSE") {
        steps.push({ ...earlier, output_tokens: (earlier.output_tokens || 0) + int(1, 50) });
      }
    }
  }
  return steps;
}

function endOfTranscriptMs(steps) {
  let last = T_BASE;
  for (const step of steps) {
    const at = step && typeof step === "object" ? Date.parse(step.created_at) : NaN;
    if (Number.isFinite(at) && at > last) last = at;
  }
  return last;
}

const OPTION_SETS = [
  {},
  { ttlSec: 600 },
  { windowTokens: 120000, warnTokens: 50000, criticalTokens: 90000 },
  { isTailSlice: true },
  { conversationId: "conv-1", cacheDiscountRate: 0.8, cacheWriteMultiplier: 1.3, inputPricePer1M: 2.5 },
  {
    historicalTtlByProfile: {
      "claude-opus-4-6": {
        warm: [{ gapSec: 900, atMs: Date.parse("2026-12-07T00:00:00Z") }],
        cold: [{ gapSec: 4000, atMs: Date.parse("2026-12-07T01:00:00Z") }],
        updatedTs: Date.parse("2026-12-07T02:00:00Z")
      }
    }
  },
  { maxTokenLimit: 300000, maxOutputTokens: 16000, coldCompactTokens: 30000, delayHotMinTokens: 20000, highReasoningSoftCompactRatio: 0.5 },
  { workspaceCwd: "/work/repo" }
];

const at = (sec) => new Date(T_BASE + sec * 1000).toISOString();
function planner(sec, { ctx = 30000, read = ctx - 400, calls = [], ...rest } = {}) {
  return {
    type: "PLANNER_RESPONSE",
    created_at: at(sec),
    model: "claude-opus-4-6",
    input_tokens: ctx - read,
    cache_read_tokens: read,
    output_tokens: 120,
    ...(calls.length > 0 ? { tool_calls: calls } : {}),
    ...rest
  };
}
const command = (id, line) => ({ id, name: "run_command", args: { CommandLine: line } });
const edit = (id, file) => ({ id, name: "edit_file", args: { Path: file } });
const result = (id, sec, content, extra = {}) => ({ type: "GENERIC", tool_call_id: id, created_at: at(sec), content, ...extra });
const passed = (id, sec) => result(id, sec, "Command exited with code 0.\nCommand output:\npass 9\nfail 0\n");
const failed = (id, sec, body = "AssertionError: expected 1 to equal 2") =>
  result(id, sec, `Command exited with code 1.\nCommand output:\n${body}\n1 failed, 8 passed\n`);

/** Append `steps` to a live array one at a time, comparing with a full replay after each. */
function growAndCompare(steps, options = {}, label = "") {
  const live = [];
  let last = null;
  for (let k = 0; k < steps.length; k++) {
    live.push(steps[k]);
    last = assertSameAsReplay(live, { ...options, nowMs: endOfTranscriptMs(live) + 5000 }, `${label} after step ${k}`);
  }
  return { live, last };
}

test("monotonic append: every prefix of a growing array equals a full replay", () => {
  for (let seed = 1; seed <= 10; seed++) {
    const steps = generateTranscript(seed, { turns: 14 });
    growAndCompare(steps, OPTION_SETS[seed % OPTION_SETS.length], `seed ${seed}`);
  }
});

test("multi-append: random chunk sizes, advancing nowMs, repeated calls without new steps", () => {
  let compared = 0;
  for (let seed = 20; seed <= 55; seed++) {
    const rnd = makeRng(seed * 7919 + 13);
    const full = generateTranscript(seed, { turns: 8 + Math.floor(rnd() * 30) });
    const options = OPTION_SETS[seed % OPTION_SETS.length];
    const endMs = endOfTranscriptMs(full);
    const live = [];
    let pos = 0;
    while (pos < full.length) {
      const take = 1 + Math.floor(rnd() * (rnd() < 0.3 ? 9 : 3));
      for (let k = 0; k < take && pos < full.length; k++) live.push(full[pos++]);
      const nowMs = endMs + Math.floor(rnd() * 3) * 240000 + pos * 1000;
      assertSameAsReplay(live, { ...options, nowMs }, `seed ${seed} at ${pos}/${full.length}`);
      compared += 1;
      if (rnd() < 0.15) {
        assertSameAsReplay(live, { ...options, nowMs: nowMs + 700000 }, `seed ${seed} later clock at ${pos}`);
        compared += 1;
      }
    }
  }
  assert.ok(compared > 400, `expected a few hundred comparisons, ran ${compared}`);
});

test("nowMs advancing: with timestamps, and with timestamps missing so the fold falls back to nowMs", () => {
  const stamped = [];
  const bare = [];
  for (let t = 0; t < 12; t++) {
    const id = `now-${t}`;
    const p = planner(t * 20, { ctx: 30000 + t * 900, calls: [command(id, "npm test")] });
    const r = passed(id, t * 20 + 2);
    stamped.push(p, r);
    bare.push({ ...p, created_at: undefined }, { ...r, created_at: undefined });
  }
  for (const [name, steps] of [["stamped", stamped], ["bare", bare]]) {
    const live = steps.slice(0, 10);
    const answers = [];
    for (const nowMs of [T_BASE + 400000, T_BASE + 400000, T_BASE + 1000000, T_BASE + 9000000]) {
      answers.push(assertSameAsReplay(live, { nowMs }, `${name} nowMs ${nowMs}`));
    }
    if (name === "stamped") {
      assert.notEqual(answers[0].idleSeconds, answers[2].idleSeconds, "a later clock must change idleSeconds");
      assert.equal(answers[3].ttlStatus, "expired");
    }
    // Steps appended after the clock moved, then the clock moves back.
    live.push(...steps.slice(10, 16));
    assertSameAsReplay(live, { nowMs: T_BASE + 9500000 }, `${name} appended`);
    assertSameAsReplay(live, { nowMs: T_BASE + 500000 }, `${name} earlier clock`);
    live.push(...steps.slice(16));
    assertSameAsReplay(live, { nowMs: T_BASE + 600000 }, `${name} appended again`);
  }
});

test("truncation, element replacement, insertion and clearing rebuild instead of reusing the ledger", () => {
  for (let seed = 60; seed <= 66; seed++) {
    const live = generateTranscript(seed, { turns: 16 });
    const nowMs = endOfTranscriptMs(live) + 5000;
    assertSameAsReplay(live, { nowMs }, "initial");
    live.length -= 3;
    assertSameAsReplay(live, { nowMs }, "truncated");
    live[4] = { type: "USER_INPUT", created_at: at(1), content: "replaced in place" };
    assertSameAsReplay(live, { nowMs }, "replaced");
    live.splice(2, 0, planner(0, { ctx: 5000 }));
    assertSameAsReplay(live, { nowMs }, "inserted");
    live.push(planner(90000, { ctx: 70000, calls: [command(`trunc-${seed}`, "npm test")] }), passed(`trunc-${seed}`, 90002));
    assertSameAsReplay(live, { nowMs: T_BASE + 90010000 }, "appended after edits");
    live.length = 0;
    assert.equal(assertSameAsReplay(live, { nowMs }, "cleared").turnsWithUsage, 0);
  }
});

test("a duplicate that rewrites an earlier step: committed turn, open turn, and tool result", () => {
  const live = [];
  for (let t = 0; t < 8; t++) {
    const id = `dup-${t}`;
    live.push(
      { ...planner(t * 30, { ctx: 20000 + t * 1500, calls: [command(id, "npm test")] }), step_index: t * 2 + 1 },
      { ...passed(id, t * 30 + 2), step_index: t * 2 + 2 }
    );
  }
  const nowMs = T_BASE + 600000;
  assert.equal(assertSameAsReplay(live, { nowMs }, "before duplicates").duplicateStepCount, 0);

  live.push({ ...live[2], output_tokens: 999, cache_read_tokens: 0 });
  const committedRewrite = assertSameAsReplay(live, { nowMs }, "duplicate of a committed planner");
  assert.equal(committedRewrite.duplicateStepCount, 1);

  live.push({ ...live[14], output_tokens: 555 });
  assert.equal(assertSameAsReplay(live, { nowMs }, "duplicate of the open planner").duplicateStepCount, 2);

  live.push({ ...live[15], content: "Command exited with code 1.\nCommand output:\nAssertionError: late\n" });
  const resultRewrite = assertSameAsReplay(live, { nowMs }, "duplicate of a tool result");
  assert.equal(resultRewrite.duplicateStepCount, 3);
  assert.deepStrictEqual(
    deduplicateTranscriptSteps(live.slice()).duplicateStepCount,
    3,
    "the online dedup counts what deduplicateTranscriptSteps counts"
  );

  live.push(planner(400, { ctx: 40000 }));
  assertSameAsReplay(live, { nowMs }, "append after duplicates");
});

test("option changes: every option set gets its own answer; more sets than ledgers kept per array", () => {
  const live = generateTranscript(70, { turns: 12 });
  const more = generateTranscript(71, { turns: 6 });
  for (let round = 0; round < 3; round++) {
    const nowMs = endOfTranscriptMs(live) + 5000;
    const seen = new Set();
    for (const options of OPTION_SETS) {
      const answer = assertSameAsReplay(live, { ...options, nowMs }, `round ${round} ${JSON.stringify(options).slice(0, 60)}`);
      seen.add(JSON.stringify([answer.cacheTtlSec, answer.warnTokens, answer.cacheDiscountRate, answer.modelProfile.windowTokens]));
    }
    assert.ok(seen.size >= 4, "different options must lead to different answers");
    live.push(...more.slice(round * 4, round * 4 + 4));
  }
  // An object-valued option edited in place between calls is read again.
  const history = { "claude-opus-4-6": { warm: [{ gapSec: 1200, atMs: T_BASE - 3600000 }], cold: [], updatedTs: T_BASE - 3600000 } };
  const nowMs = endOfTranscriptMs(live) + 5000;
  assertSameAsReplay(live, { historicalTtlByProfile: history, nowMs }, "history v1");
  history["claude-opus-4-6"].warm.push({ gapSec: 3000, atMs: T_BASE - 1800000 });
  history["claude-opus-4-6"].seen1hWrite = true;
  assertSameAsReplay(live, { historicalTtlByProfile: history, nowMs }, "history v2");
});

test("empty and malformed input", () => {
  assert.deepStrictEqual(analyzeTranscriptCache([], { nowMs: T_BASE }), fullReplay([], { nowMs: T_BASE }));
  const live = [null, undefined, 3, "stray", {}, { type: 9 }, [], { type: "GENERIC" }, { type: "PLANNER_RESPONSE" }];
  assertSameAsReplay(live, { nowMs: T_BASE }, "malformed only");
  live.push(planner(10, { calls: [command("mal-1", "npm test")] }), null, passed("mal-1", 12), { type: "TOOL_RESULT" });
  assertSameAsReplay(live, { nowMs: T_BASE + 60000 }, "malformed then valid");
  for (const notArray of [null, undefined, "steps", 7, { length: 2 }]) {
    const run = (disabled) =>
      withEnv("AGY_DART_DISABLE_INCREMENTAL_ANALYZER", disabled, () => {
        try {
          return { value: analyzeTranscriptCache(notArray, { nowMs: T_BASE }) };
        } catch (err) {
          return { threw: String(err && err.name) };
        }
      });
    assert.deepStrictEqual(run(undefined), run("1"), `non-array input ${String(notArray)}`);
  }
  assert.equal(typeof analyzeTranscriptCache(live).turnsWithUsage, "number", "options are optional");
});

// Outcome of `npm test` for each output body, recorded from the analyzer before the fast pre-checks were
// added: [body, alone, at head, in the unscanned middle, at tail, after a timeout line, at tail after a
// timeout line, after a cancel line].
const MARKER_GOLDEN = [
  ["AssertionError: expected 1 to equal 2\n    at Object.<anonymous> (src/a.js:3:9)","fail","fail","pass","fail","fail","fail","fail"],
  ["  TypeError: x is not a function","fail","fail","pass","fail","fail","fail","fail"],
  ["3 failed, 7 passed","fail","fail","pass","fail","fail","fail","fail"],
  ["1 failed","fail","fail","pass","fail","fail","fail","fail"],
  ["0 failed, 9 passed","pass","pass","pass","pass","timeout","timeout",null],
  ["error TS2345: Argument of type 'string' is not assignable.","pass","pass","pass","pass","pass","pass","pass"],
  ["src/b.ts(3,4): error TS1005: ';' expected.","pass","pass","pass","pass","pass","pass","pass"],
  ["src/b.ts:12:7 - error TS2322: Type 'number' is not assignable to type 'string'.","pass","pass","pass","pass","pass","pass","pass"],
  ["FAIL src/a.test.js","fail","fail","pass","fail","fail","fail","fail"],
  ["FAILED tests/test_c.py::test_parse - assert 1 == 2","pass","pass","pass","pass","pass","pass","pass"],
  ["not ok 3 - parses input","fail","fail","pass","fail","fail","fail","fail"],
  ["✖ 2 problems (2 errors, 0 warnings)","fail","fail","pass","fail","fail","fail","fail"],
  ["✖ 0 problems","fail","fail","pass","fail","timeout","timeout",null],
  ["Traceback (most recent call last):\n  File \"c.py\", line 3\nValueError: bad","fail","fail","pass","fail","fail","fail","fail"],
  ["Error: timed out waiting for server","pass","pass","pass","pass","timeout","timeout",null],
  ["Error: Cannot find module './x'","pass","pass","pass","pass","pass","pass","pass"],
  ["error[E0308]: mismatched types","pass","pass","pass","pass","pass","pass","pass"],
  ["Syntax error near unexpected token","pass","pass","pass","pass","pass","pass","pass"],
  ["Compilation failed","pass","pass","pass","pass","pass","pass","pass"],
  ["E   assert 1 == 2","pass","pass","pass","pass","pass","pass","pass"],
  ["Assertion failed: (x > 0)","pass","pass","pass","pass","pass","pass","pass"],
  ["FATAL ERROR: heap out of memory","pass","pass","pass","pass","pass","pass","pass"],
  ["ℹ fail 2","pass","pass","pass","pass","pass","pass","pass"],
  ["ℹ fail 0","pass","pass","pass","pass","timeout","timeout",null],
  ["✘ [ERROR] Could not resolve \"./x\"","pass","pass","pass","pass","pass","pass","pass"],
  ["Encountered error in step execution: boom","fail","fail","pass","fail","fail","fail","fail"],
  ["Tool error (edit): no match","fail","fail","pass","fail","fail","fail","fail"],
  ["Verify [FAIL exit 1] npm test","fail","fail","pass","fail","fail","fail","fail"],
  ["## [FAIL] test (exit 1)\nAssertionError: nope","fail","fail","pass","fail","fail","fail","fail"],
  ["## [ERROR] lint crashed","fail","fail","pass","fail","fail","fail","fail"],
  ["## [TIMEOUT] test","timeout","timeout","pass","timeout","timeout","timeout",null],
  ["Verify [TIMEOUT after 60s] npm test","timeout","timeout","pass","timeout","timeout","timeout",null],
  ["without errors and 0 warnings","pass","pass","pass","pass","timeout","timeout",null],
  ["warning: unused variable","pass","pass","pass","pass","timeout","timeout",null],
  ["errors: none","pass","pass","pass","pass","timeout","timeout",null]
];

test("oversized GENERIC outputs: classification and byte accounting match the full scan", () => {
  const noiseBlock = `${NOISE_LINES[0]}\n`.repeat(400);
  const outcomeOf = (content, label) => {
    const call = command("mk-1", "npm test");
    const live = [planner(0, { ctx: 21000, read: 20000, calls: [call] })];
    assertSameAsReplay(live, { nowMs: T_BASE + 1000 }, `${label}: planner alone`);
    live.push(result("mk-1", 2, content));
    const answer = assertSameAsReplay(live, { nowMs: T_BASE + 5000 }, `${label}: with result`);
    assert.equal(answer.contextComposition.toolResults.bytes, Buffer.byteLength(content, "utf8"), `${label}: bytes`);
    return answer.checkStatus.latestCheck?.outcome ?? null;
  };
  assert.equal(outcomeOf(`Command output:\n${noiseBlock}pass 3\nfail 0\n`, "clean noise"), "pass");
  for (const [body, alone, head, middle, tail, timedOut, timedOutTail, cancelled] of MARKER_GOLDEN) {
    const label = JSON.stringify(body).slice(0, 40);
    assert.equal(outcomeOf(`Command output:\n${body}\n`, label), alone, `${label} alone`);
    assert.equal(outcomeOf(`Command output:\n${body}\n${noiseBlock}`, label), head, `${label} at head`);
    assert.equal(outcomeOf(`Command output:\n${noiseBlock}${body}\n${noiseBlock}`, label), middle, `${label} in the middle`);
    assert.equal(outcomeOf(`Command output:\n${noiseBlock}${body}\n`, label), tail, `${label} at tail`);
    assert.equal(outcomeOf(`Command timed out after 60s\nCommand output:\n${body}\n`, label), timedOut, `${label} after a timeout`);
    assert.equal(
      outcomeOf(`Command timed out after 60s\nCommand output:\n${noiseBlock}${body}\n`, label),
      timedOutTail,
      `${label} at tail after a timeout`
    );
    assert.equal(outcomeOf(`Tool execution was cancelled\nCommand output:\n${body}\n`, label), cancelled, `${label} after a cancel`);
  }
});

test("canceled tools, edit and test failures, fail-then-pass, several check kinds", () => {
  const steps = [
    planner(0, { ctx: 20000, calls: [edit("s-1", "src/a.js")] }),
    result("s-1", 1, "File edited successfully."),
    planner(10, { ctx: 21000, calls: [command("s-2", "npm test")] }),
    failed("s-2", 12),
    planner(20, { ctx: 22000, calls: [command("s-3", "npm run lint")] }),
    result("s-3", 22, "Command exited with code 1.\nCommand output:\n✖ 2 problems (2 errors, 0 warnings)\n"),
    planner(30, { ctx: 23000, calls: [command("s-4", "npx tsc --noEmit")] }),
    result("s-4", 32, "Command exited with code 2.\nCommand output:\nsrc/b.ts(3,4): error TS1005: ';' expected.\n"),
    planner(40, { ctx: 24000, calls: [command("s-5", "npm test")] }),
    result("s-5", 42, "The command was canceled by the user.", { canceled: true }),
    planner(50, { ctx: 25000, calls: [edit("s-6", "src/a.js")] }),
    result("s-6", 51, "File edited successfully."),
    planner(60, { ctx: 26000, calls: [command("s-7", "npm test")] }),
    failed("s-7", 62),
    planner(70, { ctx: 27000, calls: [edit("s-8", "src/a.js")] }),
    result("s-8", 71, "Atomic edit aborted: hunk 2 did not match"),
    planner(80, { ctx: 28000, calls: [edit("s-9", "src/a.js")] }),
    result("s-9", 81, "File edited successfully."),
    planner(90, { ctx: 29000, calls: [command("s-10", "npm test")] }),
    failed("s-10", 92),
    planner(100, { ctx: 30000, calls: [command("s-11", "npm run lint")] }),
    passed("s-11", 102)
  ];
  const { live, last: midway } = growAndCompare(steps, {}, "failures");
  const kindsOf = (answer) => Object.entries(answer.checkStatus.checksByKind).map(([kind, record]) => `${kind}:${record.outcome}`);
  assert.equal(midway.checkStatus.latestCheck.outcome, "pass");
  assert.deepStrictEqual(
    midway.checkStatus.unresolvedFailures.map((record) => record.command),
    ["npm test", "npx tsc --noEmit"],
    "the failing test (newest failure first) and the failing typecheck stay unresolved"
  );
  assert.deepStrictEqual(kindsOf(midway), ["test:fail", "build:fail"], "one record per check kind, in first-seen order");
  assert.notEqual(midway.loopWatch.status, "ok", "the repeated failing test is flagged");

  live.push(planner(110, { ctx: 31000, calls: [command("s-12", "npm test")] }), passed("s-12", 112));
  const afterPass = assertSameAsReplay(live, { nowMs: T_BASE + 120000 }, "test passes");
  assert.deepStrictEqual(
    afterPass.checkStatus.unresolvedFailures.map((record) => record.command),
    ["npx tsc --noEmit"],
    "the passing test resolves its failure"
  );
  assert.equal(afterPass.checkStatus.latestRealFailure?.command, "npx tsc --noEmit");
  assert.deepStrictEqual(kindsOf(afterPass), ["build:fail", "test:pass"], "the resolved check moves behind the others");

  live.push(planner(120, { ctx: 32000, calls: [command("s-13", "npx tsc --noEmit")] }), passed("s-13", 122));
  const allGreen = assertSameAsReplay(live, { nowMs: T_BASE + 130000 }, "typecheck passes");
  assert.equal(allGreen.checkStatus.unresolvedFailures.length, 0);
  assert.equal(allGreen.checkStatus.latestRealFailure, null);
  assert.deepStrictEqual(kindsOf(allGreen), ["build:pass", "test:pass"]);
});

test("subagent steps and compaction events", () => {
  const steps = [
    { type: "USER_INPUT", created_at: at(0), content: "start" },
    planner(5, { ctx: 60000, calls: [{ id: "sub-1", name: "browser_subagent", args: { Task: "inspect" } }] }),
    { ...planner(8, { ctx: 9000, read: 0 }), is_subagent: true, subagent_id: "worker-1" },
    { type: "GENERIC", created_at: at(9), is_subagent: true, subagent_id: "worker-1", content: "sub tool output" },
    { ...planner(12, { ctx: 9800, read: 9000 }), is_subagent: true, subagent_id: "worker-1" },
    result("sub-1", 15, "subagent finished"),
    planner(20, { ctx: 64000, read: 60000 }),
    { type: "USER_INPUT", created_at: at(30), content: "/compact" },
    { type: "COMPACTION", created_at: at(31), content: "summary of earlier work" },
    planner(40, { ctx: 15000, read: 0 }),
    planner(50, { ctx: 16000, read: 15000 }),
    { type: "SYSTEM_MESSAGE", created_at: at(55), content: "Conversation was compacted. Summary of the previous conversation: ..." },
    planner(60, { ctx: 6000, read: 0 }),
    planner(70, { ctx: 6500, read: 6000 })
  ];
  const { last } = growAndCompare(steps, {}, "subagent+compaction");
  assert.equal(last.subagentBreakdown.subagentTurns, 2, "subagent turns are counted");
  assert.equal(last.compactionCount, 2, "both compactions are counted");
  assert.equal(last.latestCompactionEvent.kind, "compaction_bust");
  assert.equal(last.bustsByCause.compaction_or_truncation, 3);
  growAndCompare(steps, { isTailSlice: true }, "subagent+compaction tail slice");
});

test("an append folds only the appended steps: committed steps are never read again", () => {
  const reads = { committed: 0, open: 0 };
  const watch = (step, bucket) =>
    new Proxy(step, {
      get(target, key, receiver) {
        reads[bucket] += 1;
        return Reflect.get(target, key, receiver);
      },
      has(target, key) {
        reads[bucket] += 1;
        return Reflect.has(target, key);
      },
      ownKeys(target) {
        reads[bucket] += 1;
        return Reflect.ownKeys(target);
      },
      getOwnPropertyDescriptor(target, key) {
        reads[bucket] += 1;
        return Reflect.getOwnPropertyDescriptor(target, key);
      }
    });
  const bigOutput = `Command exited with code 0.\nCommand output:\n${`${NOISE_LINES[0]}\n`.repeat(120)}pass 10\nfail 0\n`;
  // The audit replays every step, so this one case runs without it.
  withEnv("AGY_DART_AUDIT_INCREMENTAL", undefined, () => {
    const live = [];
    for (let t = 0; t < 60; t++) {
      const id = `w-${t}`;
      live.push(
        watch(planner(t * 15, { ctx: 40000 + t * 300, calls: [command(id, `npm test -- --grep t${t}`)] }), "committed"),
        watch(result(id, t * 15 + 2, bigOutput), "committed")
      );
    }
    const first = analyzeTranscriptCache(live, { nowMs: T_BASE + 1000000 });
    assert.equal(first.turnsWithUsage, 60);
    assert.ok(reads.committed > 0, "the first call reads every step");

    // A whole turn appended: the previously open turn is kept as folded.
    reads.committed = 0;
    live.push(planner(900, { ctx: 60000, calls: [command("w-live-1", "npm test -- live")] }), result("w-live-1", 902, bigOutput));
    const second = analyzeTranscriptCache(live, { nowMs: T_BASE + 1000000 });
    assert.equal(second.turnsWithUsage, 61);
    assert.equal(reads.committed, 0, "no property of an earlier step is read when a turn is appended");

    // A planner appended alone, then its result: only that open planner is folded again.
    live.push(watch(planner(915, { ctx: 60500, calls: [command("w-live-2", "npm test -- live2")] }), "open"));
    analyzeTranscriptCache(live, { nowMs: T_BASE + 1000000 });
    reads.open = 0;
    live.push(result("w-live-2", 917, bigOutput));
    const third = analyzeTranscriptCache(live, { nowMs: T_BASE + 1000000 });
    assert.equal(third.turnsWithUsage, 62);
    assert.equal(reads.committed, 0, "no property of a committed step is read when a result arrives");
    assert.ok(reads.open > 0, "the open planner is folded again with its result");
    assert.deepStrictEqual(third, fullReplay(live, { nowMs: T_BASE + 1000000 }));
    assert.equal(third.contextComposition.toolResults.bytes, 62 * Buffer.byteLength(bigOutput, "utf8"));
  });
});

test("the audit catches what identity cannot: a folded step edited in place", () => {
  const live = [];
  for (let t = 0; t < 6; t++) live.push(planner(t * 20, { ctx: 20000 + t * 1000, calls: [command(`a-${t}`, "npm test")] }), passed(`a-${t}`, t * 20 + 2));
  const nowMs = T_BASE + 200000;
  analyzeTranscriptCache(live, { nowMs });
  live[2].cache_read_tokens = 0;
  live[2].input_tokens = 21000;
  assert.throws(() => analyzeTranscriptCache(live, { nowMs }), /diverged from full replay/);
  const detached = [structuredClone(live[0]), ...live.slice(1)];
  assertSameAsReplay(detached, { nowMs }, "fresh array with mutated step replays cleanly");
});

test("AGY_DART_DISABLE_INCREMENTAL_ANALYZER=1 replays in full and gives the same answer", () => {
  const live = generateTranscript(80, { turns: 10 });
  const nowMs = endOfTranscriptMs(live) + 5000;
  const incremental = analyzeTranscriptCache(live, { nowMs });
  const replayed = withEnv("AGY_DART_DISABLE_INCREMENTAL_ANALYZER", "1", () => analyzeTranscriptCache(live, { nowMs }));
  assert.deepStrictEqual(replayed, incremental);
});

test("answers never share objects with the ledger or with each other", () => {
  const live = generateTranscript(81, { turns: 12 });
  const nowMs = endOfTranscriptMs(live) + 5000;
  const first = analyzeTranscriptCache(live, { nowMs });
  const snapshot = structuredClone(first);
  const scribble = (value, depth) => {
    if (!value || typeof value !== "object" || depth > 6) return;
    for (const key of Object.keys(value)) {
      scribble(value[key], depth + 1);
      value[key] = Array.isArray(value[key]) ? [] : typeof value[key] === "number" ? -7 : "scribbled";
    }
    if (Array.isArray(value)) value.push("extra");
  };
  scribble(first, 0);
  assert.deepStrictEqual(analyzeTranscriptCache(live, { nowMs }), snapshot, "a caller editing its answer changes nothing");
  live.push(planner(99999, { ctx: 90000 }));
  assertSameAsReplay(live, { nowMs: T_BASE + 99999000 + 5000 }, "append after the caller edited its answer");
});

test("fold journal: rollback restores maps, sets, array lengths and added properties in order", () => {
  const journal = new FoldJournal();
  const map = new JournaledMap(journal);
  const set = new JournaledSet(journal);
  const log = [1, 2];
  const record = { kept: true };
  map.set("a", 1).set("b", 2).set("c", 3);
  set.add("x").add("y");

  journal.begin();
  map.set("b", 20);
  map.set("d", 4);
  map.delete("a");
  map.set("a", 100);
  set.delete("x");
  set.add("z");
  journal.noteArrayLength(log, log.length);
  log.push(3, 4);
  journal.noteAddedProperty(record, "extra");
  record.extra = 1;
  journal.rollback();
  assert.deepStrictEqual([...map], [["a", 1], ["b", 2], ["c", 3]], "map entries and their order");
  assert.deepStrictEqual([...set], ["x", "y"], "set values and their order");
  assert.deepStrictEqual(log, [1, 2]);
  assert.deepStrictEqual(Object.keys(record), ["kept"]);

  journal.begin();
  map.clear();
  set.clear();
  map.set("q", 9);
  set.add("q");
  journal.rollback();
  assert.deepStrictEqual([...map], [["a", 1], ["b", 2], ["c", 3]], "map after a rolled-back clear");
  assert.deepStrictEqual([...set], ["x", "y"], "set after a rolled-back clear");

  journal.begin();
  map.set("e", 5);
  set.add("w");
  journal.commit();
  journal.rollback();
  assert.equal(map.get("e"), 5, "a committed change survives a later rollback call");
  assert.ok(set.has("w"));
});

test("fold key and dedup key", () => {
  assert.equal(foldKeyOf({ nowMs: 1 }), foldKeyOf({ nowMs: 2 }), "nowMs is not part of the key");
  assert.equal(foldKeyOf({ ttlSec: 300, windowTokens: 5 }), foldKeyOf({ windowTokens: 5, ttlSec: 300 }), "key order is irrelevant");
  assert.notEqual(foldKeyOf({}), foldKeyOf({}, true), "a tail-truncated array has its own key");
  const keys = new Set([foldKeyOf({})]);
  for (const options of [
    { ttlSec: 300 },
    { ttlSec: "300" },
    { ttlSec: null },
    { windowTokens: 300 },
    { isTailSlice: true },
    { isTailSlice: false },
    { conversationId: "a" },
    { historicalTtlByProfile: { p: { warm: [] } } },
    { historicalTtlByProfile: { p: { warm: [{ gapSec: 1 }] } } },
    { workspaceCwd: "/a" },
    { unknownFutureOption: 1 }
  ]) {
    const key = foldKeyOf(options);
    assert.equal(typeof key, "string");
    assert.ok(!keys.has(key), `distinct key for ${JSON.stringify(options)}`);
    keys.add(key);
  }
  assert.equal(foldKeyOf({ hook: () => 1 }), null, "an option the key cannot describe means full replay");
  const withFunction = generateTranscript(82, { turns: 6 });
  const hooked = { nowMs: T_BASE, hook: () => 1 };
  assert.deepStrictEqual(analyzeTranscriptCache(withFunction, hooked), fullReplay(withFunction, hooked));

  assert.equal(dedupKeyOf({ type: "PLANNER_RESPONSE" }), null, "no explicit step index, no dedup");
  assert.equal(dedupKeyOf({ type: "GENERIC", step_index: 4 }), null, "a tool result needs its call id");
  assert.equal(
    dedupKeyOf({ type: "planner_response", step_index: 4 }),
    dedupKeyOf({ type: "PLANNER_RESPONSE", step_index: "4" })
  );
  assert.notEqual(
    dedupKeyOf({ type: "GENERIC", step_index: 4, tool_call_id: "a" }),
    dedupKeyOf({ type: "GENERIC", step_index: 4, tool_call_id: "b" })
  );
  assert.notEqual(
    dedupKeyOf({ type: "PLANNER_RESPONSE", step_index: 4 }),
    dedupKeyOf({ type: "PLANNER_RESPONSE", step_index: 4, subagent_id: "s1" })
  );
  assert.equal(dedupKeyOf({ type: "PLANNER_RESPONSE", step_index: 4, is_subagent: true }), null, "anonymous subagent steps are never merged");

  const probe = new NowProbe(5);
  assert.equal(probe.tainted, false);
  assert.equal(probe.fallback(), 5);
  assert.equal(probe.tainted, true, "reading the clock marks the fold as depending on it");
});

test("every reassigned binding of the fold is saved and restored by its savepoint", () => {
  const source = fs
    .readFileSync(new URL("../context/lib/cache-analyzer.js", import.meta.url), "utf8")
    .replace(/\r\n/g, "\n");
  const start = source.indexOf("function createTranscriptFold(");
  assert.ok(start > 0, "createTranscriptFold exists");
  const body = source.slice(start, source.indexOf("\n}\n", start));
  const declarations = [...body.matchAll(/^  let ([^\n]*)/gm)].map((m) => m[1]);
  for (const text of declarations) {
    assert.ok(/^[A-Za-z_$][\w$]*( =|;)/.test(text), `one binding per fold-level let: ${text}`);
  }
  const bindings = declarations.map((text) => text.match(/^[A-Za-z_$][\w$]*/)[0]);
  const listBetween = (open, close) => {
    const from = body.indexOf(open);
    assert.ok(from > 0, `found ${open}`);
    const begin = from + open.length;
    return body
      .slice(begin, body.indexOf(close, begin))
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
  };
  const saved = listBetween("const readScalars = () => [", "];");
  const restored = listBetween("const writeScalars = (values) => {\n    [", "] = values;");
  assert.deepStrictEqual(restored, saved, "readScalars and writeScalars list the same bindings in the same order");
  // Rebound on every call (options), dropped on purpose (per-step memo), or the savepoint itself.
  const exempt = ["historicalTtlByProfile", "editPathOptions", "callDescCache", "stepScanCtxCache", "stepClassCache", "saved"];
  assert.deepStrictEqual(
    bindings.filter((name) => !saved.includes(name)).sort(),
    exempt.slice().sort(),
    "a fold-level let missing from the savepoint lists"
  );
  assert.deepStrictEqual(saved.filter((name) => !bindings.includes(name)), [], "savepoint lists name only fold-level lets");
});

test("benchmark shape: 800 steps of ~9.5 KB outputs, two steps appended per call", () => {
  const payload = `${NOISE_LINES[0]}\n`.repeat(120);
  const live = [];
  for (let t = 0; t < 400; t++) {
    const id = `c-${t}`;
    live.push(
      {
        ...planner(t * 15, { ctx: 46200 + t * 200, read: 45000 + t * 200 }),
        step_index: t * 2 + 1,
        tool_calls: [t % 5 === 0 ? edit(id, `src/f${t % 10}.js`) : command(id, `npm test -- --grep t${t}`)]
      },
      { ...result(id, t * 15 + 2, `Created At: ${at(t * 15)}\nCompleted At: ${at(t * 15 + 2)}\nCommand exited with code 0.\nCommand output:\n${payload}pass 10\nfail 0\n`), step_index: t * 2 + 2 }
    );
  }
  withEnv("AGY_DART_AUDIT_INCREMENTAL", undefined, () => analyzeTranscriptCache(live, { nowMs: T_BASE + 7000000 }));
  for (let run = 0; run < 3; run++) {
    const turn = 400 + run;
    const id = `c-live-${run}`;
    live.push(
      { ...planner(turn * 15, { ctx: 126250 + run * 251, read: 125000 + run * 250, calls: [command(id, `npm test -- live-${run}`)] }), step_index: turn * 2 + 1 },
      { ...result(id, turn * 15 + 2, `Command exited with code 0.\nCommand output:\n${payload}live-${run} pass 12\n`), step_index: turn * 2 + 2 }
    );
    const answer = assertSameAsReplay(live, { nowMs: T_BASE + (turn * 15 + 5) * 1000 }, `run ${run}`);
    assert.equal(answer.turnsWithUsage, turn + 1);
    assert.equal(answer.checkStatus.latestCheck.outcome, "pass");
  }
});

test("fresh arrays sharing steps[0] hit the ledger incrementally and rebuild on divergence", () => {
  const reads = new Map();
  const base = generateTranscript(77, { turns: 10 });
  const watched = base.map((step, i) =>
    new Proxy(step, {
      get(target, prop, receiver) {
        reads.set(i, (reads.get(i) || 0) + 1);
        return Reflect.get(target, prop, receiver);
      }
    })
  );
  const firstBatch = watched.slice(0, 12);
  const now1 = endOfTranscriptMs(firstBatch) + 5000;
  withEnv("AGY_DART_AUDIT_INCREMENTAL", undefined, () => analyzeTranscriptCache(firstBatch, { nowMs: now1 }));
  reads.clear();

  // Monotonic fresh-array copy (matches readTranscriptStepsIncremental returning a new array)
  const secondBatch = watched.slice(0, 16);
  const now2 = endOfTranscriptMs(secondBatch) + 5000;
  reads.clear();
  const secondAns = withEnv("AGY_DART_AUDIT_INCREMENTAL", undefined, () => analyzeTranscriptCache(secondBatch, { nowMs: now2 }));
  const committedReads = [...reads.entries()].filter(([idx]) => idx < 8);
  assert.deepStrictEqual(committedReads, [], "fresh array extending prefix must not re-read committed steps");
  assert.deepStrictEqual(secondAns, fullReplay(secondBatch, { nowMs: now2 }));

  // Diverging fresh array sharing steps[0] must rebuild cleanly and match full replay
  const diverged = firstBatch.slice();
  diverged[5] = result("div-5", 999, "Command exited with code 1.\nAssertionError: diverged\n");
  assertSameAsReplay(diverged, { nowMs: now2 + 5000 }, "diverged fresh array");
});
