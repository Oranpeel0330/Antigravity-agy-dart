// Shared cold-path view for PostCompact and ctx_resume. Never change the
// persisted verification record to reflect a presentation decision.
import path from "node:path";
import { extractSessionRecoveryAnchors, isConfirmedSpecificId, recoveryInstructionKind } from "./handoff.js";
import { analyzeTranscriptCache, findPreferredTranscriptForConversation, readTranscriptTail,
  resolveConversationBrainDir, resolveConversationOwnedFile } from "./cache-analyzer.js";
import {
  checkDirectory, checkDirectoryKey, checkFileScope, extractBatchCheckIdentities, extractCheckIdentity,
  hasLegacyChecks, isAdhocProbe, legacyBatchSignature, needsBatchEvidence, needsDirectoryEvidence, needsSingleEvidence
} from "./check-identity.js";
import { checkCommandPreview } from "./failure-anchors.js";
import { redactSecrets } from "./security.js";
import { truncateUtf8Safe } from "./stable-json.js";

function probeEvidence(file, conversationId, workspaceCwd) {
  const steps = readTranscriptTail(file, 131072, { minUsageSteps: 2, preserveMalformed: true });
  if (!steps.length || steps.some(s => s.type === "INCOMPLETE_TRANSCRIPT_STEP")) return null;
  const agedChecks = new Map();
  analyzeTranscriptCache(steps, { conversationId, agedChecks, workspaceCwd });
  return agedChecks;
}

// Resolve the sources from the confirmed conversation, not from the caller's
// choice of transcript. Never let a stale compact copy hide a newer retry.
function evidenceFiles(id, { brainRoots = [], includeDefaultRoots = true, transcriptPath }) {
  const dir = resolveConversationBrainDir(id, brainRoots, { includeDefaultRoots });
  if (!dir) return [];
  const primary = findPreferredTranscriptForConversation(id, { convDirInfo: dir });
  if (!primary) return [];
  const files = [primary];
  if (path.basename(primary) === "transcript.jsonl") {
    const parent = path.relative(dir.dir, path.dirname(primary));
    const full = resolveConversationOwnedFile(dir, [...parent.split(path.sep).filter(Boolean), "transcript_full.jsonl"]);
    if (full) files.push(full.path);
  }
  // A host may use a short Windows path or a junction above the conversation.
  // Accept only the verified root's two spellings, with the entire suffix intact.
  if (transcriptPath && !files.some(file => {
    const viaRoot = path.join(dir.root, path.relative(dir.realRoot, file));
    return !path.relative(file, transcriptPath) || !path.relative(viaRoot, transcriptPath);
  })) return [];
  return files;
}

function legacyCandidate(rec, receipt, forRetry) {
  if (rec.missingDetails) {
    if (!forRetry || !receipt?.commands?.length || receipt.commands.length !== rec.batchTotalCount) return;
    const commands = receipt.commands.map(c => ({ ...c,
      name: redactSecrets(c.name).text, command: redactSecrets(c.command).text }));
    const scoped = extractBatchCheckIdentities(commands, [], { legacyScope: true });
    const directoryOnly = needsDirectoryEvidence(scoped);
    const old = directoryOnly ? scoped : extractBatchCheckIdentities(commands, [], { legacySelection: true });
    if (old.batchCommands.length !== rec.batchTotalCount || (!directoryOnly && !needsBatchEvidence(old))) return;
    const batch = extractBatchCheckIdentities(commands);
    // A flag entirely beyond the old preview can change the target while
    // leaving every old key, count and visible command unchanged.
    const hiddenOption = commands.some((c, i) =>
      /(?:^|\s)--?[a-z]/i.test(c.command.slice(old.batchCommands[i].command.trimEnd().length)));
    return { key: legacyBatchSignature({ ...rec, ...old }), scope: JSON.stringify(batch.batchKeys), batch, hiddenOption };
  }
  const cwdKey = checkDirectory(rec);
  if (!cwdKey || Buffer.byteLength(rec.command) < 509) return;
  const scope = redactSecrets(rec.command).text;
  const legacy = extractCheckIdentity(rec.kind, rec.name, scope, { cwdKey, legacySelection: true });
  return { key: JSON.stringify([legacy.checkKey, rec.name, truncateUtf8Safe(scope, 512)]), scope };
}

// A delayed hook can be confused with the next Fast write. Require a literal
// selector from the clipped part in the actual error, never a generic setup error.
function confirmsSelector(identity, line, preview) {
  const words = new Set(line.match(/[\p{L}\p{N}_-]+/gu));
  return identity.filters.some(filter => {
    if (!filter.startsWith("[")) return false;
    const [, value] = JSON.parse(filter); // serialized option/value pair from extractCheckIdentity
    return typeof value === "string" && value.split("|").some(s => words.has(s) && !preview.includes(s));
  });
}

// v1.22.5 stored lossy keys and 512-byte (batch: 120-byte) previews.
// Never reuse an older, already settled attempt to fill in a missing suffix.
export function legacyCheckEvidence(id, checkpoint, options) {
  if (!isConfirmedSpecificId(id) || !checkpoint) return;
  const forRetry = options === undefined || options.forRetry === true;
  const workspaceCwd = checkpoint.worktree;
  const workspaceKey = checkDirectoryKey(workspaceCwd);
  const files = evidenceFiles(id, forRetry ? {
    brainRoots: (process.env.AGY_DART_TEST_BRAIN_ROOTS || "").split(path.delimiter).filter(Boolean),
    includeDefaultRoots: process.env.AGY_DART_TEST_DISABLE_DEFAULT_BRAIN_ROOTS !== "1" && !process.env.NODE_TEST_CONTEXT
  } : options);
  const callId = options?.retryCallId;
  const excludeRetry = forRetry && callId != null && String(callId).trim() &&
    [checkpoint.lastTest, checkpoint.lastBuild].some(slot =>
      slot?.unresolvedFailures?.some(f => f?.missingDetails && needsDirectoryEvidence(f)));
  const evidence = new Map();
  for (const file of files) {
    const steps = readTranscriptTail(file, 2 * 1024 * 1024, { preserveMalformed: true });
    if (steps.some(s => s.type === "INCOMPLETE_TRANSCRIPT_STEP")) return;
    // PostToolUse may run after its own result was appended. Reconstruct
    // pending failures before this result, never using it as historical proof.
    if (excludeRetry) {
      const current = s => (s.type === "TOOL_RESULT" || s.type === "GENERIC") &&
        (s.tool_call_id ?? s.call_id ?? s.toolCallId) === callId;
      const index = steps.findIndex(current);
      if (index >= 0) {
        if (steps.findLastIndex(current) !== index) return;
        steps.splice(index, 1);
      }
    }
    const latest = new Map();
    const { checkStatus } = analyzeTranscriptCache(steps, {
      conversationId: id, workspaceCwd,
      onCheckFailure(rec, receipt) {
        const candidate = legacyCandidate(rec, receipt, forRetry);
        if (!candidate) return;
        const { key, scope } = candidate;
        const prior = evidence.get(key);
        if (prior === null || (prior && prior.scope !== scope)) {
          evidence.set(key, null);
          return;
        }
        if (!prior) evidence.set(key, { ...candidate, start: -Infinity, end: Infinity, results: [] });
        latest.set(key, { rec, receipt });
      }
    });
    const pending = new Set(checkStatus.unresolvedFailures.map(f => f.seq));
    for (const [key, { rec, receipt }] of latest) {
      const proof = evidence.get(key);
      if (!proof) continue;
      // Intersect the last attempt in each copy. A folded selector written
      // after the result may belong to a new call whose receipt is missing.
      const next = Date.parse(receipt?.nextTurnAt);
      const result = Date.parse(receipt?.at);
      const start = Date.parse(rec.at);
      if (Number.isFinite(start)) proof.start = Math.max(proof.start, start);
      if (Number.isFinite(next)) proof.end = Math.min(proof.end, next - 1);
      else if (!pending.has(rec.seq)) proof.end = -Infinity;
      if (Number.isFinite(result)) proof.end = Math.min(proof.end, result + 5000); // PostToolUse timeout
      proof.results.push({ result, exitCode: rec.exitCode, excerpt: rec.errorExcerpt });
    }
  }
  if (!evidence.size) return;
  return item => {
    if (item?.missingDetails ? !needsBatchEvidence(item) : !needsSingleEvidence(item)) return item;
    const key = checkDirectory(item) ? item.checkKey : workspaceKey + item.checkKey;
    const match = evidence.get(item.missingDetails ? legacyBatchSignature(item) : JSON.stringify([key, item.name, item.command]));
    const at = Date.parse(item.at);
    if (!match || !Number.isFinite(at) || at < match.start || at > match.end) return item;
    const uncertainTime = match.results.some(r => !Number.isFinite(r.result) || at > r.result);
    if (item.missingDetails) {
      if (uncertainTime && match.hiddenOption) return item;
      return { ...item, _batchIdentities: match.batch.identities };
    }
    const full = match.scope;
    const line = item.failureExcerpt?.split("\n", 1)[0]?.trim() || "";
    if (match.results.some(r => (item.exitCode != null && item.exitCode !== r.exitCode) ||
        (line && !r.excerpt?.includes(line)))) return item;
    const identity = extractCheckIdentity(item.kind, item.name, full, { cwdKey: checkDirectory(item) || workspaceKey });
    if (uncertainTime && (line || match.results.some(r => at > r.result)) &&
        !confirmsSelector(identity, line, item.command)) return item;
    const { checkKey } = identity;
    const fileScope = forRetry && checkFileScope(identity);
    return { ...item, checkKey, command: checkCommandPreview(full, 512, checkKey),
      ...(fileScope ? { _fileScope: fileScope } : {}) };
  };
}

function visibleCheckpoint(checkpoint, id, options) {
  const slot = checkpoint?.lastTest;
  const failures = slot?.unresolvedFailures;
  if (!Array.isArray(failures) || !failures.some(f => f && isAdhocProbe(f)) ||
      slot.timedOut || slot.missingDetails || slot.previousFailure || slot.unresolvedCount > failures.length ||
      options.checkpointSessionId !== id) return checkpoint;
  try {
    if (options.store.resolveRootSessionId(id) !== id) return checkpoint;
    const evidence = evidenceFiles(id, options).map(file => probeEvidence(file, id, checkpoint.worktree));
    if (!evidence.length || evidence.some(map => !map?.size)) return checkpoint;
    const remaining = failures.filter(f => {
      if (!isAdhocProbe(f)) return true;
      const at = Date.parse(f.at);
      const first = evidence[0].get(f.checkKey);
      // The same normalized key can be reused by a later attempt.
      return !first || first.name !== f.name || first.command !== f.command ||
        !(first.launched <= at && at < first.before) || evidence.some(map => {
          const proof = map.get(f.checkKey);
          return !proof || proof.name !== first.name || proof.command !== first.command ||
            proof.launched !== first.launched || proof.before !== first.before;
        });
    });
    if (remaining.length === failures.length) return checkpoint;
    // A batch summary is evidence too. Retire it only if all its failures
    // were accounted for, without manufacturing a successful result.
    let head = slot;
    if (slot.ok === false && !remaining.some(f => f.at === slot.at)) {
      const count = Number(slot.summary?.match(/,\s*(\d+) failed\b/)?.[1] ?? 1);
      if (failures.filter(f => f.at === slot.at).length < count) return checkpoint;
      if (!remaining.length) return { ...checkpoint, lastTest: null };
      head = { ...remaining[0], ok: false, outcome: "fail" };
    }
    const { unresolvedCount, unresolvedFailures, ...lastTest } = head;
    if (remaining.length) {
      lastTest.unresolvedFailures = remaining;
      lastTest.unresolvedCount = remaining.length;
    }
    return { ...checkpoint, lastTest };
  } catch { return checkpoint; }
}

// Both cold resume and memory distillation consume the same read-only view.
// Do not copy the head's excerpt, counters, exit status or time from a child.
export function restoreLegacyCheckpoint(id, checkpoint, options) {
  if (options.checkpointSessionId !== id || !hasLegacyChecks(checkpoint)) return checkpoint;
  try {
    const restore = legacyCheckEvidence(id, checkpoint, options);
    if (!restore) return checkpoint;
    const result = { ...checkpoint };
    for (const field of ["lastTest", "lastBuild"]) {
      const slot = checkpoint[field];
      if (!Array.isArray(slot?.unresolvedFailures)) continue;
      const unresolvedFailures = slot.unresolvedFailures.map(f => f.missingDetails ? f : restore(f));
      const head = slot.unresolvedFailures.findIndex(f => f && f.checkKey === slot.checkKey);
      const view = { ...slot, unresolvedFailures };
      if (!slot.ok && head >= 0 && unresolvedFailures[head] !== slot.unresolvedFailures[head]) {
        view.command = unresolvedFailures[head].command;
        view.checkKey = unresolvedFailures[head].checkKey;
      }
      result[field] = view;
    }
    return result;
  } catch { return checkpoint; }
}

export function recoverSession(id, options) {
  if (!isConfirmedSpecificId(id)) return { checkpoint: options.checkpoint };
  const anchors = extractSessionRecoveryAnchors(id, options);
  const checkpoint = restoreLegacyCheckpoint(id, options.checkpoint, options);
  return {
    ...anchors,
    checkpoint: visibleCheckpoint(checkpoint, id, options),
    hasUserDecision: anchors.userConstraints.some(line =>
      ["grant", "scope", "revocation", "test-status", "phase-status"].includes(recoveryInstructionKind(line)))
  };
}

export { recoveryInstructionKind };
