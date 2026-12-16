// Only loaded at a compact boundary or on an explicit DSH recovery request.
// Keep the host event log as the source of truth, without persisting a copy.
import { randomUUID } from "node:crypto";
import path from "node:path";
import { extractUserConstraintsFromMessages, recoveryInstructionKind } from "../context/lib/handoff.js";
import { instructionPreview, instructionSource, instructionWindow } from "../context/lib/instruction-recovery.js";

const MAX_BYTES = 256 * 1024;
const MAX_EVENTS = 8192;
const SOURCE = "agy-dart-recovery";

function collect(session, pending = [], checkpoint = null) {
  const start = session.inheritedEventCount ?? 0;
  const end = session.seq;
  if (!Number.isSafeInteger(end) || !Number.isSafeInteger(start) || start < 0 || end < start ||
      typeof session.eventAt !== "function") return null;
  const newest = [];
  let remaining = MAX_BYTES;
  let incomplete = false;
  function accept(message) {
    if (message?.source?.kind !== "user" || message.role !== "user") return true;
    const blocks = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
    if (!Array.isArray(blocks) || blocks.length > 256) return false;
    const parts = [];
    for (const block of blocks) {
      if (block?.type !== "text") continue;
      if (typeof block.text !== "string" || block.text.length > remaining) return false;
      remaining -= Buffer.byteLength(block.text) + (parts.length ? 1 : 0);
      if (remaining < 0) return false;
      parts.push(block.text);
    }
    if (parts.length) newest.push(parts.join("\n"));
    return true;
  }
  // The current user input hasn't necessarily been appended yet. Never infer
  // permission from a compact summary, generated reminder, or inherited turn.
  for (let i = pending.length - 1; i >= 0; i--) {
    if (!accept(pending[i])) { incomplete = true; break; }
  }
  for (let i = end - 1; !incomplete && i >= start; i--) {
    if (end - i > MAX_EVENTS) { incomplete = true; break; }
    let event;
    try { event = session.eventAt(i); } catch { incomplete = true; break; }
    if (!event) { incomplete = true; break; }
    if (event.type !== "user/message") continue;
    const source = event.data?.source;
    if (checkpoint !== null && source?.kind === SOURCE && source.checkpoint === checkpoint) return null;
    if (!accept(event.data)) incomplete = true;
  }
  const rows = extractUserConstraintsFromMessages(newest.reverse(), {
    preserveWhole: true, maxItems: 256, maxItemBytes: MAX_BYTES, maxTotalBytes: MAX_BYTES,
    onIncomplete() { incomplete = true; }
  });
  const rules = rows.map(row => row.text);
  const preview = instructionPreview(rules, recoveryInstructionKind);
  return { fullUserConstraints: rules, userConstraintsIncomplete: incomplete, preview,
    omitted: incomplete || preview.length < rules.length };
}

export function withRecoveryMessage(session, decision, checkpoint) {
  const event = session.eventAt(checkpoint);
  if (event?.type !== "user/message" || event.data?.source?.kind !== "compact-checkpoint") return decision;
  const recovered = collect(session, decision.messages, checkpoint);
  if (!recovered || (!recovered.preview.length && !recovered.omitted)) return decision;
  const lines = ["[agy-dart] Earlier user constraints. Follow the latest user correction."];
  for (const text of recovered.preview) lines.push("- " + text);
  if (recovered.omitted) lines.push("Partial preview. Use ctx_resume before acting. Ask the user if authorization is unclear.");
  const message = Object.freeze({
    id: randomUUID(), role: "user", source: Object.freeze({ kind: SOURCE, checkpoint }),
    content: Object.freeze([Object.freeze({ type: "text", text: lines.join("\n") })])
  });
  return { ...decision, messages: [message, ...decision.messages] };
}

function instructionSet(session, cwd, recovered) {
  const source = instructionSource(session.id, path.resolve(cwd), recovered);
  if (source) source.sourceId = source.sourceId.replace("user-instructions:", "user-instructions:dsh-");
  return source;
}

function render(payload, result = {}) {
  const content = [{ type: "text", text: JSON.stringify(payload) }];
  const value = { ...result.value, content };
  if (value.structuredContent) value.structuredContent = payload;
  if (Buffer.byteLength(JSON.stringify(value)) > 8500) return null;
  return { ...result, isError: false, content, value };
}

// DSH re-renders a wrapper's returned value. Leave failures and foreign
// workspaces alone, and never trim another tool's output mid-field.
export function withResumeInstructions(session, args, cwd, result) {
  try {
    if (result?.isError || args.seq != null || args.sessionId !== session.id || path.relative(cwd, args.cwd)) return result;
    const content = result?.value?.content ?? result?.content;
    if (content?.length !== 1 || content[0].type !== "text") return result;
    const payload = JSON.parse(content[0].text);
    if (payload.sessionId !== session.id) return result;
    const recovered = collect(session);
    if (!recovered || (!recovered.preview.length && !recovered.omitted)) return result;
    const updated = { ...payload, userConstraints: recovered.preview };
    for (const key of ["userConstraintsOmitted", "userConstraintCount", "userConstraintsIncomplete", "userConstraintLookup"]) {
      delete updated[key];
    }
    if (recovered.omitted) {
      updated.userConstraintsOmitted = true;
      updated.userConstraintCount = recovered.fullUserConstraints.length;
      if (recovered.userConstraintsIncomplete) updated.userConstraintsIncomplete = true;
      const source = instructionSet(session, cwd, recovered);
      updated.userConstraintLookup = source ? { sourceId: source.sourceId, sessionId: session.id, ord: 0,
        hint: "Pass sessionId, sourceId and successive ord values to ctx_search. Confirm unclear permissions with the user." }
        : "Incomplete history. Confirm the latest instructions with the user.";
    }
    let fitted = render(updated, result);
    for (const field of ["recentEvents", "recentSources"]) {
      while (!fitted && Array.isArray(updated[field]) && updated[field].length) {
        updated[field].pop();
        updated[field + "Omitted"] = true;
        fitted = render(updated, result);
      }
    }
    return fitted ?? result;
  } catch { return result; }
}

// Recompute the digest on every page so an intervening correction invalidates
// old handles. The DSH log remains in its own process.
export function instructionPage(session, args, cwd) {
  const missing = render({ found: false, hint: "Use ctx_resume again in the original session." });
  try {
    if (args.sessionId !== session.id || path.relative(cwd, args.cwd) || (args.scope && args.scope !== "session") ||
        !Number.isSafeInteger(args.ord) || args.ord < 0) return missing;
    const source = instructionSet(session, cwd, collect(session));
    if (!source || source.sourceId !== args.sourceId) return missing;
    const win = instructionWindow(source, args.ord, 0);
    if (!win) return missing;
    return render({ ...win, found: true, returned: 1 }) ?? missing;
  } catch { return missing; }
}
