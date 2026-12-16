// Shared cold-path view for PostCompact and ctx_resume. Never change the
// persisted verification record to reflect a presentation decision.
import path from "node:path";
import { extractSessionRecoveryAnchors, isConfirmedSpecificId, recoveryInstructionKind } from "./handoff.js";
import { analyzeTranscriptCache, findPreferredTranscriptForConversation, readTranscriptTail,
  resolveConversationBrainDir, resolveConversationOwnedFile } from "./cache-analyzer.js";
import { isAdhocProbe } from "./check-identity.js";

function probeEvidence(file, conversationId, workspaceCwd) {
  const steps = readTranscriptTail(file, 131072, { minUsageSteps: 2, preserveMalformed: true });
  if (!steps.length || steps.some(s => s.type === "INCOMPLETE_TRANSCRIPT_STEP")) return null;
  const agedChecks = new Map();
  analyzeTranscriptCache(steps, { conversationId, agedChecks, workspaceCwd });
  return agedChecks;
}

// Resolve the sources from the confirmed conversation, not from the caller's
// choice of transcript. Never let a stale compact copy hide a newer retry.
function evidenceFor(id, { brainRoots = [], includeDefaultRoots = true, transcriptPath, checkpoint }) {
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
  return files.map(file => probeEvidence(file, id, checkpoint?.worktree));
}

function visibleCheckpoint(checkpoint, id, options) {
  const slot = checkpoint?.lastTest;
  const failures = slot?.unresolvedFailures;
  if (!Array.isArray(failures) || !failures.some(f => f && isAdhocProbe(f)) ||
      slot.timedOut || slot.missingDetails || slot.previousFailure || slot.unresolvedCount > failures.length ||
      options.checkpointSessionId !== id) return checkpoint;
  try {
    if (options.store.resolveRootSessionId(id) !== id) return checkpoint;
    const evidence = evidenceFor(id, options);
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

export function recoverSession(id, options) {
  const { checkpoint } = options;
  if (!isConfirmedSpecificId(id)) return { checkpoint };
  const anchors = extractSessionRecoveryAnchors(id, options);
  return {
    ...anchors,
    checkpoint: visibleCheckpoint(checkpoint, id, options),
    hasUserDecision: anchors.userConstraints.some(line =>
      ["grant", "scope", "revocation", "test-status", "phase-status"].includes(recoveryInstructionKind(line)))
  };
}

export { recoveryInstructionKind };
