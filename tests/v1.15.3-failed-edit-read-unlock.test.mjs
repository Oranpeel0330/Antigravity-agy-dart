import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ContextModeStore } from "../context/lib/store.js";
import { extractFailedEditUnlockPaths, isInPlaceEditTool } from "../hooks/post-tool-use.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PRE_HOOK = path.join(ROOT, "hooks", "pre-tool-use.mjs");
const POST_HOOK = path.join(ROOT, "hooks", "post-tool-use.mjs");

function runHook(scriptPath, payload, dbPath, extraEnv = {}) {
  const isolatedCfg = path.join(path.dirname(dbPath), "isolated-config.json");
  const res = spawnSync(process.execPath, [scriptPath], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    windowsHide: true,
    env: {
      ...process.env,
      AGY_DART_DB_PATH: dbPath,
      AGY_DART_CONFIG_PATH: isolatedCfg,
      AGY_DART_DISABLE_COMPILE_CACHE: "1",
      ...extraEnv
    }
  });
  assert.equal(res.status, 0, `Hook ${path.basename(scriptPath)} failed: ${res.stderr}`);
  assert.equal(res.stderr, "", `Hook ${path.basename(scriptPath)} emitted unexpected stderr: ${res.stderr}`);
  const out = (res.stdout || "").trim();
  return out ? JSON.parse(out) : {};
}

function makeMediumSource(tag, lines = 160) {
  return (
    Array.from(
      { length: lines },
      (_, i) => `export const ${tag}_${i + 1} = "payload_line_${String(i + 1).padStart(4, "0")}_abcdefghij";`
    ).join("\n") + "\n"
  );
}

test("v1.15.3-1: failed edit_file pre-unlocks exactly one re-read, keeps dedup afterward, and preserves checkpoint/session isolation", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1153-edit-unlock-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const dbPath = path.join(tmpDir, "context.db");
  const fileA = path.join(tmpDir, "alpha.js");
  fs.writeFileSync(fileA, makeMediumSource("alpha"), "utf8");

  const convMain = "conv-failed-edit-main";
  const convOther = "conv-failed-edit-other";

  // Both sessions read the same >4 KiB file
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convMain, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } }, dbPath).decision,
    "allow"
  );
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convOther, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } }, dbPath).decision,
    "allow"
  );

  // edit_file fails with target mismatch in convMain
  runHook(
    POST_HOOK,
    {
      conversationId: convMain,
      cwd: tmpDir,
      isError: true,
      toolCall: { name: "edit_file", args: { Path: fileA, Target: "nonexistent", Replacement: "x" } },
      toolResponse: "Encountered error in step execution: target text not found in file"
    },
    dbPath
  );

  // 1. Immediate re-read in convMain passes without hitting 1-strike read-dedup
  const reread1 = runHook(
    PRE_HOOK,
    { conversationId: convMain, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } },
    dbPath
  );
  assert.equal(reread1.decision, "allow", "First re-read after failed edit_file must be pre-unlocked");

  // 2. Subsequent duplicate re-read in convMain is back under read-dedup protection (one-shot unlock)
  const reread2 = runHook(
    PRE_HOOK,
    { conversationId: convMain, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } },
    dbPath
  );
  assert.equal(reread2.decision, "deny", "Second unchanged re-read after consuming unlock must hit read-dedup again");
  assert.match(reread2.reason, /\[agy-dart read-dedup\]/);

  // 3. Other session remains unaffected (strict per-session scope)
  const otherReread = runHook(
    PRE_HOOK,
    { conversationId: convOther, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } },
    dbPath
  );
  assert.equal(otherReread.decision, "deny", "Failed edit in one conversation must NOT unlock another conversation");
  assert.match(otherReread.reason, /\[agy-dart read-dedup\]/);

  // 4. Failed edit must NOT pollute checkpoint modifiedFiles
  const store = new ContextModeStore({ dbPath });
  try {
    const cp = store.getSessionCheckpoint(convMain);
    assert.ok(!cp || !cp.modifiedFiles.includes("alpha.js"), "Failed edit must never pollute checkpoint modifiedFiles");
  } finally {
    store.close();
  }
});

test("v1.15.3-2: multi-file atomic apply_edits unlocks only the failing file, and bestEffort partial edit unlocks only the failed subset", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1153-apply-edits-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const dbPath = path.join(tmpDir, "context.db");
  fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
  const fileA = path.join(tmpDir, "src", "a.js");
  const fileB = path.join(tmpDir, "src", "b.js");
  fs.writeFileSync(fileA, makeMediumSource("fileA"), "utf8");
  fs.writeFileSync(fileB, makeMediumSource("fileB"), "utf8");

  // Case 1: Atomic 2-file apply_edits where only src/b.js fails target matching
  const convAtomic = "conv-atomic-multi";
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convAtomic, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } }, dbPath).decision,
    "allow"
  );
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convAtomic, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileB } } }, dbPath).decision,
    "allow"
  );

  runHook(
    POST_HOOK,
    {
      conversationId: convAtomic,
      cwd: tmpDir,
      isError: true,
      toolCall: {
        name: "call_mcp_tool",
        args: {
          ServerName: "agy-dart_fast",
          ToolName: "apply_edits",
          Arguments: {
            cwd: tmpDir,
            edits: [
              { path: "src/a.js", hunks: [{ target: "fileA_1", replacement: "fileA_1_new" }] },
              { path: "src/b.js", hunks: [{ target: "missing_symbol", replacement: "x" }] }
            ]
          }
        }
      },
      toolResponse: "Atomic edit aborted (0 files modified):\n- src/b.js hunk #1: target text not found."
    },
    dbPath
  );

  // src/b.js is pre-unlocked; src/a.js remains deduplicated
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convAtomic, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileB } } }, dbPath).decision,
    "allow",
    "Failing file src/b.js in atomic batch must be pre-unlocked"
  );
  const rereadA = runHook(
    PRE_HOOK,
    { conversationId: convAtomic, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } },
    dbPath
  );
  assert.equal(rereadA.decision, "deny", "Non-failing sibling src/a.js must stay deduplicated");
  assert.match(rereadA.reason, /\[agy-dart read-dedup\]/);

  // Case 2: bestEffort partial edit (src/a.js applied, src/b.js failed)
  const convPartial = "conv-partial-best-effort";
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convPartial, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } }, dbPath).decision,
    "allow"
  );
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convPartial, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileB } } }, dbPath).decision,
    "allow"
  );

  runHook(
    POST_HOOK,
    {
      conversationId: convPartial,
      cwd: tmpDir,
      isError: true,
      toolCall: {
        name: "apply_edits",
        args: {
          cwd: tmpDir,
          bestEffort: true,
          edits: [
            { path: "src/a.js", hunks: [] },
            { path: "src/b.js", hunks: [] }
          ]
        }
      },
      toolResponse:
        "Partial edit applied (1/2 file(s) written; 1 file(s) failed — do NOT re-send applied files):\n\nApplied:\n- src/a.js: updated (1 match), lines +1\n\nFailed (fix only these):\n- src/b.js hunk #1: target text not found."
    },
    dbPath
  );

  // Applied file invalidated -> allow; failed file pre-unlocked -> allow once, then dedup again
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convPartial, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileA } } }, dbPath).decision,
    "allow"
  );
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convPartial, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileB } } }, dbPath).decision,
    "allow",
    "Failed file in bestEffort batch must be pre-unlocked"
  );
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convPartial, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileB } } }, dbPath).decision,
    "deny",
    "Failed file unlock must be strictly one-shot"
  );

  const store = new ContextModeStore({ dbPath });
  try {
    const cpAtomic = store.getSessionCheckpoint(convAtomic);
    assert.ok(!cpAtomic || cpAtomic.modifiedFileCount === 0, "Atomic abort must record 0 modified files");
    const cpPartial = store.getSessionCheckpoint(convPartial);
    assert.deepEqual(cpPartial.modifiedFiles, ["src/a.js"], "Only applied file may appear in modifiedFiles");
  } finally {
    store.close();
  }
});

test("v1.15.3-3: negative boundaries — dryRun, write_file failure, user cancel, hook deny, policy/validation abort MUST NOT pre-unlock", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1153-negative-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const dbPath = path.join(tmpDir, "context.db");
  const fileF = path.join(tmpDir, "guard.js");
  fs.writeFileSync(fileF, makeMediumSource("guard"), "utf8");

  assert.equal(isInPlaceEditTool("write_file", { Path: fileF }), false);
  assert.equal(isInPlaceEditTool("apply_edits", { dryRun: true, edits: [{ path: "guard.js" }] }), false);
  assert.equal(isInPlaceEditTool("edit_file", { Path: fileF }), true);

  const cases = [
    {
      label: "write_file failure",
      post: {
        isError: true,
        toolCall: { name: "write_file", args: { Path: fileF } },
        toolResponse: "Error: file already exists"
      }
    },
    {
      label: "apply_edits dryRun",
      post: {
        toolCall: { name: "apply_edits", args: { cwd: tmpDir, dryRun: true, edits: [{ path: "guard.js", hunks: [] }] } },
        toolResponse: "Dry run validated 1 file(s) (0 files modified):"
      }
    },
    {
      label: "user canceled edit_file",
      post: {
        canceled: true,
        toolCall: { name: "edit_file", args: { Path: fileF } },
        toolResponse: { error: "USER_CANCELED" }
      }
    },
    {
      label: "pre-tool hook denied edit_file",
      post: {
        isError: true,
        toolCall: { name: "edit_file", args: { Path: fileF } },
        toolResponse: "Encountered error in step execution: tool call denied by pre-tool hook: blocked"
      }
    },
    {
      label: "workspace escape policy error",
      post: {
        isError: true,
        toolCall: { name: "apply_edits", args: { cwd: tmpDir, edits: [{ path: "guard.js", hunks: [] }] } },
        toolResponse: "Atomic edit aborted (0 files modified):\n- guard.js: target path escapes workspace root"
      }
    },
    {
      label: "validation failed pre-read error",
      post: {
        isError: true,
        toolCall: { name: "apply_edits", args: { cwd: tmpDir, edits: [{ path: "guard.js", hunks: [] }] } },
        toolResponse: "Validation failed (0 files modified):\n- guard.js: invalid arguments"
      }
    },
    {
      label: "atomic apply_edits empty-response error",
      post: {
        isError: true,
        toolCall: { name: "apply_edits", args: { cwd: tmpDir, bestEffort: false, edits: [{ path: "guard.js", hunks: [] }] } }
      }
    },
    {
      label: "sensitive file policy block",
      post: {
        isError: true,
        toolCall: { name: "apply_edits", args: { cwd: tmpDir, edits: [{ path: "guard.js", hunks: [] }] } },
        toolResponse: "Atomic edit aborted (0 files modified):\n- guard.js: blocked sensitive file (.env) because sensitiveFileGuard is set to 'deny'"
      }
    },
    {
      label: "hunk schema error (empty target)",
      post: {
        isError: true,
        toolCall: { name: "apply_edits", args: { cwd: tmpDir, edits: [{ path: "guard.js", hunks: [] }] } },
        toolResponse: "Atomic edit aborted (0 files modified):\n- guard.js hunk #1: 'target' must be a non-empty string"
      }
    },
    {
      label: "hunk schema error (Invalid startLine)",
      post: {
        isError: true,
        toolCall: { name: "apply_edits", args: { cwd: tmpDir, edits: [{ path: "guard.js", hunks: [] }] } },
        toolResponse: "Atomic edit aborted (0 files modified):\n- guard.js hunk #1: Invalid startLine: 0 (must be integer >= 1)"
      }
    },
    {
      label: "structured object error with EACCES code",
      post: {
        toolCall: { name: "edit_file", args: { Path: fileF } },
        toolResponse: { error: { code: "EACCES", message: "target not found" } }
      }
    }
  ];

  for (let i = 0; i < cases.length; i += 1) {
    const c = cases[i];
    const conv = `conv-neg-${i}`;
    assert.equal(
      runHook(PRE_HOOK, { conversationId: conv, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileF } } }, dbPath).decision,
      "allow"
    );
    runHook(POST_HOOK, { conversationId: conv, cwd: tmpDir, ...c.post }, dbPath);
    const reread = runHook(
      PRE_HOOK,
      { conversationId: conv, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileF } } },
      dbPath
    );
    assert.equal(reread.decision, "deny", `${c.label} MUST NOT pre-unlock read-dedup`);
    assert.match(reread.reason, /\[agy-dart read-dedup\]/);
  }

  // Edge case A: single-file apply_edits whose filename contains "mismatch" + hunk schema error MUST NOT unlock
  const mismatchNamedFile = path.join(tmpDir, "mismatch-handler.js");
  fs.writeFileSync(mismatchNamedFile, makeMediumSource("mismatchFile"), "utf8");
  const convMismatchName = "conv-mismatch-filename";
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convMismatchName, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: mismatchNamedFile } } }, dbPath).decision,
    "allow"
  );
  runHook(
    POST_HOOK,
    {
      conversationId: convMismatchName,
      cwd: tmpDir,
      isError: true,
      toolCall: { name: "apply_edits", args: { cwd: tmpDir, edits: [{ path: "mismatch-handler.js", hunks: [] }] } },
      toolResponse: "Atomic edit aborted (0 files modified):\n- mismatch-handler.js hunk #1: 'target' must be a non-empty string"
    },
    dbPath
  );
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convMismatchName, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: mismatchNamedFile } } }, dbPath).decision,
    "deny",
    "Filename containing 'mismatch' with hunk schema error MUST NOT trigger false unlock"
  );

  // Edge case B: single-file apply_edits target mismatch whose Closest match snippet contains EACCES/policy tokens MUST still unlock
  const convSnippet = "conv-snippet-policy-tokens";
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convSnippet, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileF } } }, dbPath).decision,
    "allow"
  );
  runHook(
    POST_HOOK,
    {
      conversationId: convSnippet,
      cwd: tmpDir,
      isError: true,
      toolCall: { name: "apply_edits", args: { cwd: tmpDir, edits: [{ path: "guard.js", hunks: [] }] } },
      toolResponse:
        "Atomic edit aborted (0 files modified):\n- guard.js hunk #1: target text not found.\n  Closest match near line 42 (lines 40-44):\n    40: if (err.code === 'EACCES') throw new Error('permission denied');\n    41: // blocked sensitive file / target path escapes workspace root"
    },
    dbPath
  );
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convSnippet, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileF } } }, dbPath).decision,
    "allow",
    "Policy words inside indented Closest match snippet must NOT suppress unlock"
  );

  // Edge case C: CamelCase TargetContent & natural phrasing variants MUST unlock
  const variantErrors = [
    { label: "TargetContent not found", toolResponse: { error: "TargetContent not found" } },
    { label: "TargetContent did not match", toolResponse: "Encountered error in step execution: TargetContent did not match" },
    { label: "could not find target content", toolResponse: "Error: could not find target content in lines 10-20" }
  ];
  for (let i = 0; i < variantErrors.length; i += 1) {
    const v = variantErrors[i];
    const convVar = `conv-variant-${i}`;
    assert.equal(
      runHook(PRE_HOOK, { conversationId: convVar, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileF } } }, dbPath).decision,
      "allow"
    );
    runHook(
      POST_HOOK,
      {
        conversationId: convVar,
        cwd: tmpDir,
        isError: true,
        toolCall: { name: "edit_file", args: { Path: fileF } },
        toolResponse: v.toolResponse
      },
      dbPath
    );
    assert.equal(
      runHook(PRE_HOOK, { conversationId: convVar, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileF } } }, dbPath).decision,
      "allow",
      `${v.label} must pre-unlock re-read`
    );
  }

  // Edge case D: bestEffort empty-response PostToolUseFailure (without isError) still invalidates reads via unconfirmedEdit
  const convBeFailure = "conv-be-post-failure";
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convBeFailure, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileF } } }, dbPath).decision,
    "allow"
  );
  runHook(
    POST_HOOK,
    {
      conversationId: convBeFailure,
      cwd: tmpDir,
      hook_event_name: "PostToolUseFailure",
      toolCall: { name: "apply_edits", args: { cwd: tmpDir, bestEffort: true, edits: [{ path: "guard.js", hunks: [] }] } }
    },
    dbPath
  );
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convBeFailure, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileF } } }, dbPath).decision,
    "allow",
    "bestEffort empty-response PostToolUseFailure must still invalidate reads safely"
  );

  // Unit check: multi-file atomic abort where only policy-rejected path appears returns []
  const policyOnly = extractFailedEditUnlockPaths({
    toolName: "apply_edits",
    args: { cwd: tmpDir, edits: [{ path: "guard.js" }, { path: "other.js" }] },
    cwd: tmpDir,
    responseText: "Atomic edit aborted (0 files modified):\n- guard.js: writes to protected path",
    candidatePaths: [fileF, path.join(tmpDir, "other.js")],
    abortedNoWrite: true
  });
  assert.deepEqual(policyOnly, []);
});

test("v1.15.3-4: diffRead compatibility — failed second edit after prior edit unlocks one verbatim re-read and resets bypass_armed on subset re-read", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1153-diffread-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const dbPath = path.join(tmpDir, "context.db");
  const fileD = path.join(tmpDir, "diff-target.js");
  const v1 = makeMediumSource("diffv1");
  fs.writeFileSync(fileD, v1, "utf8");

  const conv = "conv-diffread-unlock";
  const convControl = "conv-diffread-control";
  const diffEnv = { AGY_DART_ENABLE_DIFF_READ: "1" };

  // 1. Initial full read creates file_reads + file_snapshots baseline in both conversations
  assert.equal(
    runHook(PRE_HOOK, { conversationId: conv, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileD } } }, dbPath, diffEnv).decision,
    "allow"
  );
  assert.equal(
    runHook(PRE_HOOK, { conversationId: convControl, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileD } } }, dbPath, diffEnv).decision,
    "allow"
  );

  // 2. First edit succeeds (file_reads deleted; file_snapshots kept as diff baseline)
  const v2 = v1.replace("diffv1_5 =", "diffv1_5_edited =");
  fs.writeFileSync(fileD, v2, "utf8");
  runHook(
    POST_HOOK,
    {
      conversationId: conv,
      cwd: tmpDir,
      toolCall: { name: "edit_file", args: { Path: fileD } },
      toolResponse: "Applied edit successfully"
    },
    dbPath,
    diffEnv
  );

  // Control check: without a failed edit, reading the modified file hits [agy-dart diff-read]
  const controlDiff = runHook(
    PRE_HOOK,
    { conversationId: convControl, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileD } } },
    dbPath,
    diffEnv
  );
  assert.equal(controlDiff.decision, "deny", "Control read of modified file under diffRead=true should hit diff-read");
  assert.match(controlDiff.reason, /\[agy-dart diff-read\]/);

  // 3. Second edit fails with target mismatch -> arms file_snapshots bypass_armed = 1
  runHook(
    POST_HOOK,
    {
      conversationId: conv,
      cwd: tmpDir,
      isError: true,
      toolCall: { name: "edit_file", args: { Path: fileD } },
      toolResponse: "Error: target not found"
    },
    dbPath,
    diffEnv
  );

  // 4. Re-read passes straight through with full verbatim content (not blocked by diff-read)
  const verbatimRead = runHook(
    PRE_HOOK,
    { conversationId: conv, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileD } } },
    dbPath,
    diffEnv
  );
  assert.equal(verbatimRead.decision, "allow", "Failed edit under diffRead=true must pre-unlock verbatim re-read");

  // 4b. E2E follow-up: immediate duplicate unchanged re-read hits read-dedup again, and a later modified read hits diff-read again
  const postVerbatimDup = runHook(
    PRE_HOOK,
    { conversationId: conv, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileD } } },
    dbPath,
    diffEnv
  );
  assert.equal(postVerbatimDup.decision, "deny", "After consuming verbatim unlock, immediate unchanged re-read must hit read-dedup");
  assert.match(postVerbatimDup.reason, /\[agy-dart read-dedup\]/);

  const v3 = v2.replace("diffv1_10 =", "diffv1_10_edited =");
  fs.writeFileSync(fileD, v3, "utf8");
  runHook(
    POST_HOOK,
    {
      conversationId: conv,
      cwd: tmpDir,
      toolCall: { name: "edit_file", args: { Path: fileD } },
      toolResponse: "Applied edit successfully"
    },
    dbPath,
    diffEnv
  );
  const postV3Diff = runHook(
    PRE_HOOK,
    { conversationId: conv, cwd: tmpDir, toolCall: { name: "read_file", args: { Path: fileD } } },
    dbPath,
    diffEnv
  );
  assert.equal(postV3Diff.decision, "deny", "After consuming unlock and editing again, normal diff-read must resume");
  assert.match(postV3Diff.reason, /\[agy-dart diff-read\]/);

  // 5. Store-level check: saveFileSnapshot with armed=0 resets stale armed bypass on superset rows
  const store = new ContextModeStore({ dbPath });
  try {
    store.armReadBypassForPath({ sessionId: conv, filePath: fileD, includeSnapshots: true });
    store.saveFileSnapshot({
      sessionId: conv,
      filePath: fileD,
      startLine: 10,
      endLine: 40,
      content: "subset_line\n".repeat(31),
      bypassArmed: 0
    });
    const fullSnap = store.findFileSnapshot({ sessionId: conv, filePath: fileD, startLine: 1, endLine: null });
    assert.ok(fullSnap, "Full snapshot baseline should remain present");
    assert.equal(Number(fullSnap.bypass_armed), 0, "Consuming subset read must reset superset snapshot bypass_armed to 0");
  } finally {
    store.close();
  }
});
