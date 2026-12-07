import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { isSafeRegex } from "../hooks/filter-rules.mjs";
import { cleanFilePath, evaluatePreToolPayload, isSubagentReadPayload } from "../hooks/pre-tool-use.mjs";
import { processPostToolPayload } from "../hooks/post-tool-use.mjs";
import { ContextModeStore } from "../context/lib/store.js";
import { resetConfigCache } from "../context/lib/config.js";
import { readWatchdogLease } from "../context/lib/watchdog-lease-core.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

/** Temporarily override process.env keys and restore exact prior values on exit. */
async function withIsolatedEnv(overrides, fn) {
  const prev = new Map();
  for (const key of Object.keys(overrides)) {
    prev.set(key, Object.prototype.hasOwnProperty.call(process.env, key) ? process.env[key] : undefined);
    const val = overrides[key];
    if (val === undefined || val === null) {
      delete process.env[key];
    } else {
      process.env[key] = String(val);
    }
  }
  try {
    resetConfigCache();
    return await fn();
  } finally {
    for (const [key, oldVal] of prev.entries()) {
      if (oldVal === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = oldVal;
      }
    }
    resetConfigCache();
  }
}

test("H3 (cli-filter#1): isSafeRegex catches Unicode /i & /iu alternation folding ambiguity and conservatively rejects quantified non-ASCII alternations", () => {
  // Both escaped \uXXXX and raw literal Unicode code points (final sigma U+03C2 vs sigma U+03C3 fold to U+03A3 under /i)
  assert.equal(isSafeRegex("(\\u03c2|\\u03c3)+!"), false, "Escaped Greek sigma quantified alternation must be rejected");
  assert.equal(isSafeRegex("(\u03c2|\u03c3)+!"), false, "Raw literal Greek final sigma/sigma quantified alternation must be rejected");
  assert.equal(isSafeRegex("(\u03c2|\u03c3)+!", "i"), false);
  assert.equal(isSafeRegex("(\u03c2|\u03c3)+!", "iu"), false);
  // Chained non-quantified Unicode ambiguous alternations must exhaust the non-deterministic choice budget
  assert.equal(isSafeRegex("(\u03c2|\u03c3)".repeat(13) + "!", "i"), false);
  // Other ECMA-262 legacy /i single-unit toUpperCase() collisions (beta U+03B2 vs curled beta U+03D0)
  assert.equal(isSafeRegex("(\u03b2|\u03d0)+!", "i"), false);
  assert.equal(isSafeRegex("(\u03b2|\u03d0)".repeat(13) + "!", "i"), false);

  // Full Unicode /iu CaseFolding pairs: U+017F (ſ) <-> s, U+212A (K) <-> k, U+00DF (ß) <-> U+1E9E (ẞ)
  assert.equal(isSafeRegex("(\u017f|s)+!", "iu"), false);
  assert.equal(isSafeRegex("(\u212a|k)+!", "iu"), false);
  assert.equal(isSafeRegex("(\u00df|\u1e9e)+!", "iu"), false);
  assert.equal(isSafeRegex("(\u017f|s)".repeat(13) + "!", "iu"), false);
  assert.equal(isSafeRegex("(\u212a|k)".repeat(13) + "!", "iu"), false);
  assert.equal(isSafeRegex("(\u00df|\u1e9e)".repeat(13) + "!", "iu"), false);
  assert.equal(isSafeRegex("(a\u00df|a\u1e9e)".repeat(13) + "!", "iu"), false);

  // Non-/u /i must NOT fold U+017F to ASCII 's' on unquantified alternations,
  // while ANY quantified alternation containing non-ASCII characters is conservatively rejected.
  assert.equal(isSafeRegex("(\u017f|s)+!", "i"), false);
  assert.equal(isSafeRegex("(\u4e00|\u4e01)+", "i"), false);
  assert.equal(isSafeRegex("(\u4e00|\u4e01)+", ""), false);

  // Safe controls remain accepted
  assert.equal(isSafeRegex("\u4e00+\u4e01+"), true, "Distinct sequential CJK repeats without alternation remain safe");
  assert.equal(isSafeRegex("(?:a|b)+"), true, "Disjoint ASCII quantified alternation remains safe");
  assert.equal(isSafeRegex("(?:\u9519\u8bef|\u8b66\u544a)"), true, "Unquantified disjoint non-ASCII alternation remains safe");
  assert.equal(isSafeRegex("(?:A|a)+", ""), true, "Case-sensitive disjoint ASCII alternation remains safe");
  assert.equal(isSafeRegex("(?:A|a)+", "i"), false, "Case-insensitive overlapping ASCII alternation must be rejected");
});

test("H4 (cli-filter#2): isSafeRegex does not clear curPrev on ^ or $ inside lookarounds", () => {
  assert.equal(isSafeRegex(".*(?<=^x.*)"), false, "Lookbehind with ^ must not reset outer .* curPrev");
  assert.equal(isSafeRegex(".*(?<=^.*)"), false);
  assert.equal(isSafeRegex(".*(?<=(?:^x.*))"), false, "Nested group inside lookbehind with ^ must not reset curPrev");
  assert.equal(isSafeRegex(".*(?=^x.*)"), false);
  assert.equal(isSafeRegex("a+(?=$a+)"), false);
  assert.equal(isSafeRegex("\\w+(?<=^foo\\w+)"), false);

  // Safe lookarounds with anchors remain accepted
  assert.equal(isSafeRegex("foo(?=\\s|$)"), true);
  assert.equal(isSafeRegex("(?<=^error:\\s)\\w+"), true);
  assert.equal(isSafeRegex(".*(?<=^\\n[^\\n]+)"), true);
});

test("H5 (cli-filter#5): isSafeRegex(source, flags) respects m/s/i/u/v flags, \\p{}/\\P{}, \\u{HEX}, and non-/i case sensitivity", () => {
  // Backward-compatible default flags = "i"
  assert.equal(isSafeRegex("ERROR|WARN"), true);
  assert.equal(isSafeRegex("(a+)+$"), false);

  // Invalid or duplicate flags fail closed
  assert.equal(isSafeRegex("abc", "z"), false);
  assert.equal(isSafeRegex("abc", "ii"), false);
  assert.equal(isSafeRegex("abc", "uv"), false);
  assert.equal(isSafeRegex("abc", null), false);

  // Multiline (/m): ^/$ match line boundaries and must NOT reset curPrev or establish start-anchor exemption
  assert.equal(isSafeRegex(".+$.+$.+$.+!", "m"), false);
  assert.equal(isSafeRegex(".+$.+$.+$.+!", "im"), false);
  assert.equal(isSafeRegex(".+$.+$.+$.+!", "gmsu"), false);
  assert.equal(isSafeRegex("^\\s+.*!", "m"), false);
  assert.equal(isSafeRegex("^\\s+.*!", "im"), false);
  assert.equal(isSafeRegex("^\\s+.*!", "gmsu"), false);
  assert.equal(isSafeRegex("^function\\s+\\w+", "m"), true);
  assert.equal(isSafeRegex("^a+b+$", "m"), true);

  // DotAll (/s): `.` matches newlines (\n/\r) and overlaps \s
  assert.equal(isSafeRegex(".+\\n.+", "s"), false);
  assert.equal(isSafeRegex(".+\\n.+", "is"), false);
  assert.equal(isSafeRegex("^\\s+.*!", "s"), false);
  assert.equal(isSafeRegex(".+\\n.+", "i"), true, "Without /s, \\n is a disjoint barrier for `.`");

  // Non-ignoreCase (inIgnoreCase === false): [^a] includes 'A', causing O(N^4) overlap with A+
  assert.equal(isSafeRegex("[^a]+A+[^a]+A+!", ""), false);
  assert.equal(isSafeRegex("[^a]+A+[^a]+A+!", "gmsu"), false);
  assert.equal(isSafeRegex("[^a-z]+A+[^a-z]+A+!", ""), false);
  assert.equal(isSafeRegex("^[A-Z]+[a-z]+$", ""), true);
  assert.equal(isSafeRegex("[^a]+a+[^a]+a+!", ""), true);

  // Unicode /u code point escapes \u{HEX} must resolve to exact characters, not literals
  assert.equal(isSafeRegex("\\u{6a}+\\u{6a}+\\u{6a}+\\u{6a}+!", "u"), false);
  assert.equal(isSafeRegex("\\u{6a}+\\u{6a}+\\u{6a}+\\u{6a}+!", "gmsu"), false);
  assert.equal(isSafeRegex("\\u{6a}+j+", "u"), false);
  assert.equal(isSafeRegex("\\u{6a}+\\u{4a}+", "iu"), false);
  assert.equal(isSafeRegex("\\u{6a}+\\u{4a}+", "u"), true, "Case-sensitive /u distinguishes \\u{6a} ('j') from \\u{4a} ('J')");
  assert.equal(isSafeRegex("\\u{6a}+\\u{6b}+", "u"), true);
  assert.equal(isSafeRegex("[\\u{6a}]+[\\u{6a}]+", "u"), false);
  assert.equal(isSafeRegex("\\u{017f}+s+", "iu"), false);
  assert.equal(isSafeRegex("\\u{212a}+k+", "iu"), false);
  assert.equal(isSafeRegex("\\w+\\u{017f}+", "iu"), false);
  assert.equal(isSafeRegex("\\u{110000}", "u"), false);
  assert.equal(isSafeRegex("\\u{xyz}", "u"), false);

  // Unicode property escapes \p{...} / \P{...} under /u and /v
  assert.equal(isSafeRegex("\\p{L}+\\p{L}+!", "u"), false);
  assert.equal(isSafeRegex("\\p{L}+\\p{L}+!", "gmsu"), false);
  assert.equal(isSafeRegex("\\P{ASCII}+\\P{ASCII}+!", "u"), false);
  assert.equal(isSafeRegex("\\p{L}+\\w+!", "u"), false);
  assert.equal(isSafeRegex("[^\\p{L}]+[^\\p{L}]+!", "u"), false);
  assert.equal(isSafeRegex("(?:\\p{L}+)+!", "u"), false);
  assert.equal(isSafeRegex("^\\p{L}+$", "u"), true);
  assert.equal(isSafeRegex("(?:\\p{1,9})+!", "i"), false, "Non-/u \\p{1,9} identity-escape quantifier bypass stays rejected");

  // /v unicodeSets safety: reject multi-codepoint properties of strings & nested set operations
  assert.equal(isSafeRegex("\\p{RGI_Emoji}+!", "v"), false);
  assert.equal(isSafeRegex("[\\q{a|aa}]+!", "v"), false);
  assert.equal(isSafeRegex("[[a-z]&&[a-z]]+!", "v"), false);
  assert.equal(isSafeRegex("^\\p{L}+$", "v"), true);

  // Compile validation enforces actual flags (invalid /u identity escape must fail closed)
  assert.equal(isSafeRegex("\\a", "u"), false);
});

test("H6 (hooks-pretool#5): Per-call storeCtx eliminates sharedStore singleton leaks and cross-call _hookBusyAborted contamination", async () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, "hooks", "pre-tool-use.mjs"), "utf8");
  assert.equal(/\bsharedStore\b|\bgetSharedStore\b|\bcloseSharedStore\b/.test(src), false, "Module-level sharedStore singleton must be removed");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-h6-storectx-"));
  const dbPath = path.join(tmpDir, "context.db");
  const cfgPath = path.join(tmpDir, "config.json");
  const largeFile = path.join(tmpDir, "large.js");
  const smallFile = path.join(tmpDir, "small.js");

  fs.writeFileSync(cfgPath, JSON.stringify({ readGuardMode: "soft", stallWatchdog: false }), "utf8");
  fs.writeFileSync(largeFile, Array.from({ length: 1600 }, (_, i) => `export const v${i} = ${i}; // padding`).join("\n") + "\n", "utf8");
  fs.writeFileSync(smallFile, "export const ok = true;\n", "utf8");

  try {
    await withIsolatedEnv(
      {
        AGY_DART_DB_PATH: dbPath,
        AGY_DART_CONFIG_PATH: cfgPath,
        AGY_DART_SENSITIVE_FILE_GUARD: "off",
        AGY_DART_READ_GUARD_MODE: "soft"
      },
      async () => {
        // Seed DB first so concurrent readers/writers contend on a real initialized DB
        const initStore = new ContextModeStore({ dbPath });
        initStore.open();
        initStore.close();

        // 1. Concurrent same-process evaluatePreToolPayload calls (like dsh/plugin.mjs) must each close their own store
        const concurrentPayloads = Array.from({ length: 8 }, (_, idx) => ({
          conversationId: `h6-conc-${idx}`,
          cwd: tmpDir,
          toolCall: { name: "read_file", args: { Path: idx % 2 === 0 ? largeFile : smallFile } }
        }));
        const results = await Promise.all(concurrentPayloads.map((p) => evaluatePreToolPayload(p)));
        assert.equal(results.length, 8);
        for (let idx = 0; idx < results.length; idx++) {
          if (idx % 2 === 0) {
            assert.equal(results[idx].verdict.decision, "deny", `Concurrent large-file Strike 1 #${idx} should deny`);
          } else {
            assert.equal(results[idx].verdict.decision, "allow", `Concurrent small-file #${idx} should allow`);
          }
        }

        // 2. Lock contention during Call 1 (which sets _hookBusyAborted on Call 1's local store)
        //    must NOT contaminate Call 2 in the same process after the lock is released.
        const locker = new DatabaseSync(dbPath);
        locker.exec("BEGIN EXCLUSIVE;");
        let lockedVerdict;
        try {
          ({ verdict: lockedVerdict } = await evaluatePreToolPayload({
            conversationId: "h6-lock-1",
            cwd: tmpDir,
            toolCall: { name: "read_file", args: { Path: largeFile } }
          }));
        } finally {
          try {
            locker.exec("ROLLBACK;");
          } catch {}
          locker.close();
        }
        assert.equal(lockedVerdict.decision, "allow", "Locked soft-guard call must fail open");

        // Immediately call again in the SAME process: fresh storeCtx must NOT inherit _hookBusyAborted
        const afterUnlock1 = await evaluatePreToolPayload({
          conversationId: "h6-after-unlock",
          cwd: tmpDir,
          toolCall: { name: "read_file", args: { Path: largeFile } }
        });
        assert.equal(afterUnlock1.verdict.decision, "deny", "Fresh call after unlock must enforce Strike 1 without _hookBusyAborted pollution");
        const afterUnlock2 = await evaluatePreToolPayload({
          conversationId: "h6-after-unlock",
          cwd: tmpDir,
          toolCall: { name: "read_file", args: { Path: largeFile } }
        });
        assert.equal(afterUnlock2.verdict.decision, "allow", "Strike 2 must succeed because Strike 1 persisted its token cleanly");

        // 3. Prove zero leaked SQLite handles: on Windows, unlinking the DB immediately fails with EBUSY if any handle leaked
        fs.unlinkSync(dbPath);
        assert.equal(fs.existsSync(dbPath), false, "DB file must be immediately removable with zero leaked handles");
      }
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("H7 (hooks-pretool#6): Battle Mode main conversation is excluded from subagent misdetection across large-file guard, read-dedup, diff-read & watchdog lease", async () => {
  // 1. Unit checks on isSubagentReadPayload alignment with session-start.mjs & watchdog-lease-core.js
  assert.equal(
    isSubagentReadPayload({ conversationId: "fork-B", rootConversationId: "root-A", isBattleMode: true }, {}),
    false
  );
  assert.equal(
    isSubagentReadPayload({ conversationId: "fork-B", rootConversationId: "root-A", is_battle_mode: true }, {}),
    false
  );
  assert.equal(
    isSubagentReadPayload({ common: { conversationId: "fork-B", rootConversationId: "root-A", isBattleMode: true } }, {}),
    false
  );
  assert.equal(
    isSubagentReadPayload({ conversationId: "fork-B", metadata: { rootConversationId: "root-A", isBattleModeFork: true } }, {}),
    false
  );
  assert.equal(
    isSubagentReadPayload({ conversationId: "sub-C", rootConversationId: "root-A" }, {}),
    true,
    "Non-Battle rootConversationId !== conversationId must still classify as subagent"
  );
  assert.equal(
    isSubagentReadPayload({ conversationId: "sub-C", rootConversationId: "root-A", parentConversationId: "fork-B", isBattleMode: true }, {}),
    true,
    "True child subagent with parentConversationId inside Battle Mode must still classify as subagent"
  );
  assert.equal(
    isSubagentReadPayload({ conversationId: "sub-C", rootConversationId: "root-A", isBattleMode: true, subagent: true }, {}),
    true,
    "Explicit subagent flag inside Battle Mode must still classify as subagent"
  );

  // 2. End-to-end behavioral verification in Battle Mode
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-h7-battle-"));
  const dbPath = path.join(tmpDir, "context.db");
  const cfgPath = path.join(tmpDir, "config.json");
  const bigFile = path.join(tmpDir, "big-module.js");
  const medFile = path.join(tmpDir, "medium-module.js");

  fs.writeFileSync(
    cfgPath,
    JSON.stringify({ readGuardMode: "soft", diffRead: true, stallWatchdog: true }),
    "utf8"
  );
  fs.writeFileSync(
    bigFile,
    Array.from({ length: 1600 }, (_, i) => `export function fn${i}() { return ${i}; } // battle-mode test line`).join("\n") + "\n",
    "utf8"
  );
  const medLines = Array.from({ length: 160 }, (_, i) => `export const item_${i} = "value_${i}_padding_text";`);
  fs.writeFileSync(medFile, medLines.join("\n") + "\n", "utf8");

  const battleBase = {
    conversationId: "battle-fork-B",
    rootConversationId: "battle-root-A",
    isBattleMode: true,
    cwd: tmpDir
  };

  try {
    await withIsolatedEnv(
      {
        AGY_DART_DB_PATH: dbPath,
        AGY_DART_CONFIG_PATH: cfgPath,
        AGY_DART_SENSITIVE_FILE_GUARD: "off",
        AGY_DART_READ_GUARD_MODE: "soft",
        AGY_DART_ENABLE_DIFF_READ: "1"
      },
      async () => {
        // 2a. Large file guard MUST trigger Strike 1 deny in Battle Mode (not bypassed as independent subagent)
        const bigStrike1 = await evaluatePreToolPayload({
          ...battleBase,
          toolCall: { name: "read_file", args: { Path: bigFile } }
        });
        assert.equal(bigStrike1.verdict.decision, "deny", "Battle Mode Strike 1 on large file must deny");
        assert.match(bigStrike1.verdict.reason, /\[agy-dart protection\]/);

        // 2b. Watchdog lease MUST classify Battle Mode fork as main conversation (isSubagent: false)
        const checkStore = new ContextModeStore({ dbPath });
        const lease = readWatchdogLease(checkStore, "battle-fork-B");
        checkStore.close();
        assert.ok(lease, "Watchdog lease should be recorded for battle-fork-B");
        assert.equal(lease.isSubagent, false, "Battle Mode fork must NOT be marked isSubagent=true in watchdog lease");

        // Strike 2 on large file allows cleanly
        const bigStrike2 = await evaluatePreToolPayload({
          ...battleBase,
          toolCall: { name: "read_file", args: { Path: bigFile } }
        });
        assert.equal(bigStrike2.verdict.decision, "allow", "Battle Mode Strike 2 on large file must allow");

        // 2c. Read dedup MUST enforce on 2nd identical read (even after watchdog lease with rootSessionId != directConvId exists!)
        const medRead1 = await evaluatePreToolPayload({
          ...battleBase,
          toolCall: { name: "read_file", args: { Path: medFile } }
        });
        assert.equal(medRead1.verdict.decision, "allow");

        const medRead2 = await evaluatePreToolPayload({
          ...battleBase,
          toolCall: { name: "read_file", args: { Path: medFile } }
        });
        assert.equal(medRead2.verdict.decision, "deny", "Battle Mode 2nd unchanged read must trigger read-dedup");
        assert.match(medRead2.verdict.reason, /\[agy-dart read-dedup\]/);

        // 2d. Diff-read MUST trigger when file changes slightly in Battle Mode
        const modifiedLines = medLines.slice();
        modifiedLines[10] = 'export const item_10 = "UPDATED_VALUE_10_padding_text";';
        fs.writeFileSync(medFile, modifiedLines.join("\n") + "\n", "utf8");
        const nowPlus = new Date(Date.now() + 2000);
        fs.utimesSync(medFile, nowPlus, nowPlus);

        const medReadDiff = await evaluatePreToolPayload({
          ...battleBase,
          toolCall: { name: "read_file", args: { Path: medFile } }
        });
        assert.equal(medReadDiff.verdict.decision, "deny", "Battle Mode small file edit must trigger diff-read");
        assert.match(medReadDiff.verdict.reason, /\[agy-dart diff-read\]/);
      }
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("H8 (hooks-pretool#8): SQLite lock/read-only errors keep Section 1a active under sensitiveFileGuard=warn and Fail-Open on soft 2-strike paths", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-h8-failopen-"));
  const dbPath = path.join(tmpDir, "context.db");
  const cfgPath = path.join(tmpDir, "config.json");
  const largeEnvFile = path.join(tmpDir, ".env");
  const smallEnvFile = path.join(tmpDir, ".env.local");
  const largeSourceFile = path.join(tmpDir, "huge-source.js");

  fs.writeFileSync(cfgPath, JSON.stringify({ stallWatchdog: false }), "utf8");
  fs.writeFileSync(
    largeEnvFile,
    Array.from({ length: 1600 }, (_, i) => `SECRET_KEY_${i}=dummy_value_${i}_padding_secret_line`).join("\n") + "\n",
    "utf8"
  );
  fs.writeFileSync(smallEnvFile, "API_KEY=small_dummy_value\n", "utf8");
  fs.writeFileSync(
    largeSourceFile,
    Array.from({ length: 1600 }, (_, i) => `export const line_${i} = ${i}; // large source padding`).join("\n") + "\n",
    "utf8"
  );

  try {
    // Initialize DB first
    const initStore = new ContextModeStore({ dbPath });
    initStore.open();
    initStore.close();

    // Case 1: WAL write-lock (BEGIN IMMEDIATE) -> getTimedMeta succeeds ("") while setTimedMeta throws SQLITE_BUSY
    const writeLocker = new DatabaseSync(dbPath);
    writeLocker.exec("BEGIN IMMEDIATE;");
    try {
      // 1a. sensitiveFileGuard=warn + readGuardMode=strict on a large .env:
      //     setTimedMeta failure MUST be caught locally and MUST NOT skip Section 1a large-file guard!
      await withIsolatedEnv(
        {
          AGY_DART_DB_PATH: dbPath,
          AGY_DART_CONFIG_PATH: cfgPath,
          AGY_DART_SENSITIVE_FILE_GUARD: "warn",
          AGY_DART_READ_GUARD_MODE: "strict"
        },
        async () => {
          const res = await evaluatePreToolPayload({
            conversationId: "h8-sens-strict-wlock",
            cwd: tmpDir,
            toolCall: { name: "read_file", args: { Path: largeEnvFile } }
          });
          assert.equal(res.verdict.decision, "deny", "Section 1a strict large-file guard must still deny when sensitiveFileGuard=warn DB write fails");
          assert.match(res.verdict.reason, /\[agy-dart protection\]/, "Deny reason must come from Section 1a, not an unpersisted sensitive-file 2-strike loop");
        }
      );

      // 1b. sensitiveFileGuard=warn on small .env while DB write-locked: must fail open (no infinite warn loop)
      await withIsolatedEnv(
        {
          AGY_DART_DB_PATH: dbPath,
          AGY_DART_CONFIG_PATH: cfgPath,
          AGY_DART_SENSITIVE_FILE_GUARD: "warn",
          AGY_DART_READ_GUARD_MODE: "soft"
        },
        async () => {
          const res = await evaluatePreToolPayload({
            conversationId: "h8-sens-small-wlock",
            cwd: tmpDir,
            toolCall: { name: "read_file", args: { Path: smallEnvFile } }
          });
          assert.equal(res.verdict.decision, "allow", "Small sensitive file under warn must fail open when confirm token cannot be written");
        }
      );

      // 1c. Default readGuardMode=soft on large source file while DB write-locked:
      //     getTimedMeta succeeds ("") and setTimedMeta throws -> MUST Fail-Open instead of infinite 2-strike deny loop!
      await withIsolatedEnv(
        {
          AGY_DART_DB_PATH: dbPath,
          AGY_DART_CONFIG_PATH: cfgPath,
          AGY_DART_SENSITIVE_FILE_GUARD: "off",
          AGY_DART_READ_GUARD_MODE: "soft"
        },
        async () => {
          const res1 = await evaluatePreToolPayload({
            conversationId: "h8-soft-wlock",
            cwd: tmpDir,
            toolCall: { name: "read_file", args: { Path: largeSourceFile } }
          });
          const res2 = await evaluatePreToolPayload({
            conversationId: "h8-soft-wlock",
            cwd: tmpDir,
            toolCall: { name: "read_file", args: { Path: largeSourceFile } }
          });
          assert.equal(res1.verdict.decision, "allow", "Soft 2-strike must Fail-Open when confirm token setTimedMeta fails on write-locked DB");
          assert.equal(res2.verdict.decision, "allow", "Repeated calls on write-locked DB must never enter infinite 2-strike deny loop");
        }
      );
    } finally {
      try {
        writeLocker.exec("ROLLBACK;");
      } catch {}
      writeLocker.close();
    }

    // Case 2: Exclusive lock (BEGIN EXCLUSIVE) -> getTimedMeta itself throws SQLITE_BUSY
    const exclLocker = new DatabaseSync(dbPath);
    exclLocker.exec("BEGIN EXCLUSIVE;");
    try {
      // 2a. sensitiveFileGuard=warn + readGuardMode=strict on large .env -> still reaches Section 1a deny
      await withIsolatedEnv(
        {
          AGY_DART_DB_PATH: dbPath,
          AGY_DART_CONFIG_PATH: cfgPath,
          AGY_DART_SENSITIVE_FILE_GUARD: "warn",
          AGY_DART_READ_GUARD_MODE: "strict"
        },
        async () => {
          const res = await evaluatePreToolPayload({
            conversationId: "h8-sens-strict-elock",
            cwd: tmpDir,
            toolCall: { name: "read_file", args: { Path: largeEnvFile } }
          });
          assert.equal(res.verdict.decision, "deny", "Section 1a strict large-file guard must still execute when sensitiveFileGuard=warn getTimedMeta fails");
          assert.match(res.verdict.reason, /\[agy-dart protection\]/);
        }
      );

      // 2b. Default readGuardMode=soft on large source file under exclusive lock -> Fail-Open immediately
      await withIsolatedEnv(
        {
          AGY_DART_DB_PATH: dbPath,
          AGY_DART_CONFIG_PATH: cfgPath,
          AGY_DART_SENSITIVE_FILE_GUARD: "off",
          AGY_DART_READ_GUARD_MODE: "soft"
        },
        async () => {
          const res = await evaluatePreToolPayload({
            conversationId: "h8-soft-elock",
            cwd: tmpDir,
            toolCall: { name: "read_file", args: { Path: largeSourceFile } }
          });
          assert.equal(res.verdict.decision, "allow", "Soft 2-strike must Fail-Open when DB is exclusively locked");
        }
      );
    } finally {
      try {
        exclLocker.exec("ROLLBACK;");
      } catch {}
      exclLocker.close();
    }

    // Case 3: exercise SQLITE_READONLY even under a uid that can override file permissions.
    const writableMode = fs.statSync(dbPath).mode & 0o777;
    fs.chmodSync(dbPath, 0o444);
    let readOnlyOpen;
    try {
      let chmodEnforced = false;
      try {
        const fd = fs.openSync(dbPath, "r+");
        fs.closeSync(fd);
      } catch (err) {
        if (!["EACCES", "EPERM", "EROFS"].includes(err.code)) throw err;
        chmodEnforced = true;
      }
      if (!chmodEnforced) {
        const open = ContextModeStore.prototype.open;
        readOnlyOpen = t.mock.method(ContextModeStore.prototype, "open", function () {
          const db = open.call(this);
          db.exec("PRAGMA query_only = ON");
          return db;
        });
      }
      await withIsolatedEnv(
        {
          AGY_DART_DB_PATH: dbPath,
          AGY_DART_CONFIG_PATH: cfgPath,
          AGY_DART_SENSITIVE_FILE_GUARD: "warn",
          AGY_DART_READ_GUARD_MODE: "strict"
        },
        async () => {
          const res = await evaluatePreToolPayload({
            conversationId: "h8-sens-strict-ro",
            cwd: tmpDir,
            toolCall: { name: "read_file", args: { Path: largeEnvFile } }
          });
          assert.equal(res.verdict.decision, "deny", "Section 1a strict large-file guard must still execute on read-only DB under sensitiveFileGuard=warn");
          assert.match(res.verdict.reason, /\[agy-dart protection\]/);
        }
      );

      await withIsolatedEnv(
        {
          AGY_DART_DB_PATH: dbPath,
          AGY_DART_CONFIG_PATH: cfgPath,
          AGY_DART_SENSITIVE_FILE_GUARD: "off",
          AGY_DART_READ_GUARD_MODE: "soft"
        },
        async () => {
          const res1 = await evaluatePreToolPayload({
            conversationId: "h8-soft-ro",
            cwd: tmpDir,
            toolCall: { name: "read_file", args: { Path: largeSourceFile } }
          });
          const res2 = await evaluatePreToolPayload({
            conversationId: "h8-soft-ro",
            cwd: tmpDir,
            toolCall: { name: "read_file", args: { Path: largeSourceFile } }
          });
          assert.equal(res1.verdict.decision, "allow", "Soft 2-strike must Fail-Open on read-only DB");
          assert.equal(res2.verdict.decision, "allow", "Repeated calls on read-only DB must never loop in 2-strike denial");
        }
      );
    } finally {
      readOnlyOpen?.mock.restore();
      // SQLite can create its WAL and shared-memory files with the DB's read-only mode.
      for (const file of [dbPath, dbPath + "-wal", dbPath + "-shm"]) {
        if (fs.existsSync(file)) fs.chmodSync(file, writableMode);
      }
    }

    // Case 4: Once unlocked and writable, normal healthy 2-strike soft guard and sensitiveFileGuard=warn resume cleanly
    await withIsolatedEnv(
      {
        AGY_DART_DB_PATH: dbPath,
        AGY_DART_CONFIG_PATH: cfgPath,
        AGY_DART_SENSITIVE_FILE_GUARD: "warn",
        AGY_DART_READ_GUARD_MODE: "soft"
      },
      async () => {
        const s1 = await evaluatePreToolPayload({
          conversationId: "h8-healthy",
          cwd: tmpDir,
          toolCall: { name: "read_file", args: { Path: smallEnvFile } }
        });
        assert.equal(s1.verdict.decision, "deny");
        assert.match(s1.verdict.reason, /\[agy-dart sensitive-file\]/);

        const s2 = await evaluatePreToolPayload({
          conversationId: "h8-healthy",
          cwd: tmpDir,
          toolCall: { name: "read_file", args: { Path: smallEnvFile } }
        });
        assert.equal(s2.verdict.decision, "allow");
      }
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("PreToolUse & PostToolUse hardening: ~ expansion, wildcard+limiter sensitive deny, heredoc bodies, and offset-less read(limit) failure range", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-hook-hardening-"));
  const fakeHome = path.join(tmpDir, "home");
  const workDir = path.join(tmpDir, "work");
  const dbPath = path.join(tmpDir, "context.db");
  const cfgPath = path.join(tmpDir, "config.json");
  fs.mkdirSync(path.join(fakeHome, ".ssh"), { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });
  fs.writeFileSync(path.join(fakeHome, ".ssh", "id_rsa"), "PRIVATE_KEY_MATERIAL\n", "utf8");
  fs.writeFileSync(path.join(fakeHome, "small.txt"), "hello home\n", "utf8");
  fs.writeFileSync(path.join(workDir, ".env"), "SECRET_KEY=topsecret\n", "utf8");
  fs.writeFileSync(path.join(workDir, "notes.txt"), "harmless notes\n", "utf8");
  const bigSrcPath = path.join(workDir, "big.js");
  const bigLines = Array.from({ length: 600 }, (_, idx) => `const line_${idx + 1} = ${idx + 1};`).join("\n");
  fs.writeFileSync(bigSrcPath, bigLines, "utf8");

  try {
    await withIsolatedEnv(
      {
        HOME: fakeHome,
        USERPROFILE: fakeHome,
        AGY_DART_DB_PATH: dbPath,
        AGY_DART_CONFIG_PATH: cfgPath,
        AGY_DART_SENSITIVE_FILE_GUARD: "deny",
        AGY_DART_DISABLE_COMPILE_CACHE: "1",
        AGY_DART_STALL_WATCHDOG: "0"
      },
      async () => {
        // 1. ~ / $HOME expansion in cleanFilePath: blocks ~/.ssh/id_rsa on read_file & allows cat ~/small.txt
        assert.equal(cleanFilePath("~/.ssh/id_rsa"), path.join(fakeHome, ".ssh", "id_rsa"));
        const tildeSens = await evaluatePreToolPayload({
          conversationId: "conv-hook-1",
          cwd: workDir,
          toolCall: { name: "read_file", args: { Path: "~/.ssh/id_rsa" } }
        });
        assert.equal(tildeSens.verdict.decision, "deny");
        assert.match(tildeSens.verdict.reason, /AGY_DART_SENSITIVE_FILE_GUARD=deny/);

        const tildeSmallCat = await evaluatePreToolPayload({
          conversationId: "conv-hook-1",
          cwd: workDir,
          toolCall: { name: "run_command", args: { CommandLine: "cat ~/small.txt" } }
        });
        assert.equal(tildeSmallCat.verdict.decision, "allow", "cat ~/small.txt must resolve ~ and pass size check");

        // 2. Wildcard + limiter (cat .en? | head -n 50, Get-Content .env* -Head 50) MUST still be denied under sensitiveFileGuard=deny
        const wildPosix = await evaluatePreToolPayload({
          conversationId: "conv-hook-1",
          cwd: workDir,
          toolCall: { name: "run_command", args: { CommandLine: "cat .en? | head -n 50" } }
        });
        assert.equal(wildPosix.verdict.decision, "deny");
        assert.match(wildPosix.verdict.reason, /sensitive-file/);

        const wildPs = await evaluatePreToolPayload({
          conversationId: "conv-hook-1",
          cwd: workDir,
          toolCall: { name: "run_command", args: { CommandLine: "Get-Content .env* -Head 50" } }
        });
        assert.equal(wildPs.verdict.decision, "deny");
        assert.match(wildPs.verdict.reason, /sensitive-file/);

        const wildBenign = await evaluatePreToolPayload({
          conversationId: "conv-hook-1",
          cwd: workDir,
          toolCall: { name: "run_command", args: { CommandLine: "cat *.txt | head -n 50" } }
        });
        assert.equal(wildBenign.verdict.decision, "allow", "non-sensitive wildcard with limiter must still be allowed");

        // 3. Heredoc commands: quoted heredoc with `git log` / `cat` inside body or piped to python3 is allowed;
        //    unquoted heredoc smuggling $(cat .env) is still denied!
        const heredocPipe = await evaluatePreToolPayload({
          conversationId: "conv-hook-1",
          cwd: workDir,
          toolCall: {
            name: "run_command",
            args: { CommandLine: "cat << 'EOF' | python3 -\nimport sys\nprint('ok')\nEOF" }
          }
        });
        assert.equal(heredocPipe.verdict.decision, "allow", "cat << 'EOF' | python3 - must not fail dump target check");

        const heredocScript = await evaluatePreToolPayload({
          conversationId: "conv-hook-1",
          cwd: workDir,
          toolCall: {
            name: "run_command",
            args: { CommandLine: "cat << 'EOF' > script.sh\ngit log\ncat huge_nonexistent.json\nEOF\necho ok" }
          }
        });
        assert.equal(heredocScript.verdict.decision, "allow", "quoted heredoc body lines must not be split as top-level commands");

        const unquotedHeredocSecret = await evaluatePreToolPayload({
          conversationId: "conv-hook-1",
          cwd: workDir,
          toolCall: {
            name: "run_command",
            args: { CommandLine: "cat << EOF > out.txt\n$(cat .env)\nEOF" }
          }
        });
        assert.equal(unquotedHeredocSecret.verdict.decision, "deny", "unquoted heredoc $(cat .env) substitution must still be blocked");

        // 4. PostToolUse offset-less read({ file_path, limit: 50 }) failure invalidates only 1..50, preserving non-overlapping 200..250 slice
        const store = new ContextModeStore({ dbPath });
        store.open();
        const st = fs.statSync(bigSrcPath);
        store.recordFileRead({
          sessionId: "conv-post-slice",
          filePath: bigSrcPath,
          startLine: 1,
          endLine: 50,
          mtimeMs: st.mtimeMs,
          fileSize: st.size
        });
        store.recordFileRead({
          sessionId: "conv-post-slice",
          filePath: bigSrcPath,
          startLine: 200,
          endLine: 250,
          mtimeMs: st.mtimeMs,
          fileSize: st.size
        });
        store.close();

        await processPostToolPayload({
          conversationId: "conv-post-slice",
          cwd: workDir,
          isError: true,
          toolCall: { name: "read", args: { file_path: bigSrcPath, limit: 50 } },
          toolResponse: "Error: transient read timeout"
        });

        const verifyStore = new ContextModeStore({ dbPath });
        verifyStore.open();
        const remainingRows = verifyStore.db
          .prepare("SELECT start_line, end_line FROM file_reads WHERE session_id = ? ORDER BY start_line ASC")
          .all("conv-post-slice");
        verifyStore.close();
        assert.deepEqual(
          remainingRows.map((r) => [Number(r.start_line), Number(r.end_line)]),
          [[200, 250]],
          "offset-less read(limit:50) failure must invalidate 1..50 without wiping 200..250"
        );
      }
    );
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 80 });
    } catch {}
  }
});
