import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { deduplicateTranscriptSteps, extractLatestCompactionEvent, extractStepTokenUsage, isSubagentStep, parseExplicitStepIndex } from "./cache-analyzer.js";
import { isSafeConversationId, resolveConversationBrainDir, resolveConversationOwnedFile } from "./cache/transcript-locator.js";
import { isWorkspacePathIgnored, loadAntigravityIgnore } from "./ignore-rules.js";
import { createOutputPemFilter } from "./output-pem-filter.js";
import { detectSensitiveFile, redactSecrets } from "./security.js";
import { recoveryMatcher, recoveryWindow } from "./recovery-chunks.js";
import { normalizeWorktreePathForMatch } from "./store/fts.js";

// A native read delivers at most 46 KB and Fast at most 8.8 KB. Allow JSON
// escaping and host metadata. An oversized/malformed record breaks call pairing.
const MAX_RECORD = 1024 * 1024;
const DEFAULT_MAX_SCAN_BYTES = 32 * 1024 * 1024;

async function* transcriptSteps(handle, size, { startOffset = 0 } = {}) {
  if (!size || startOffset >= size) return;
  const effectiveStart = startOffset > 0 ? startOffset - 1 : 0;
  const parts = [];
  let length = 0;
  let offset = effectiveStart;
  let skippingPartialLine = startOffset > 0;
  const parse = () => {
    if (length > MAX_RECORD) return null;
    try {
      const raw = Buffer.concat(parts, length);
      return { step: JSON.parse(raw.toString("utf8")), raw, offset };
    }
    catch { return null; }
  };
  for await (const buf of handle.createReadStream({ start: effectiveStart, end: size - 1, autoClose: false })) {
    for (let start = 0; start < buf.length;) {
      const newline = buf.indexOf(10, start);
      const end = newline === -1 ? buf.length : newline;
      length += end - start;
      if (!skippingPartialLine && length <= MAX_RECORD) parts.push(buf.subarray(start, end));
      if (newline === -1) break;
      if (skippingPartialLine) {
        skippingPartialLine = false;
      } else {
        yield parse();
      }
      offset += length + 1;
      parts.length = 0;
      length = 0;
      start = end + 1;
    }
  }
  if (!skippingPartialLine && length) yield parse();
}

function objectArgs(value) {
  if (typeof value !== "string") return value || {};
  try { return JSON.parse(value) || {}; } catch { return {}; }
}

const fastReads = new Set(["read_slices", "mcp_agy-dart_fast_read_slices", "mcp__agy-dart_fast__read_slices"]);

function stripDefaultApiPrefix(rawName) {
  if (typeof rawName !== "string") return "";
  return rawName.startsWith("default_api:") ? rawName.slice("default_api:".length) : rawName;
}

function normalizeToolCallName(call) {
  return stripDefaultApiPrefix(call?.name ?? call?.function?.name);
}

const nativeRead = call => ["read_file", "view_file"].includes(normalizeToolCallName(call));

// Match Fast's path spelling before checking workspace ownership, ignore rules
// and receipt headers. An unreadable file URL cannot identify a local target.
function fastPath(raw) {
  if (typeof raw !== "string") return raw;
  const value = raw.trim();
  if (!/^file:\/\//i.test(value)) return value;
  try { return fileURLToPath(value); } catch { return null; }
}

function declaredTargets(call) {
  let name = normalizeToolCallName(call);
  let args = objectArgs(call?.args ?? call?.arguments ?? call?.input ?? call?.function?.arguments);
  if (name === "call_mcp_tool") {
    if ((args.ServerName ?? args.serverName) !== "agy-dart_fast" ||
        (args.ToolName ?? args.toolName) !== "read_slices") return null;
    name = "read_slices";
    args = objectArgs(args.Arguments ?? args.arguments);
  }
  if (name === "read_file" || name === "view_file") {
    const raw = args.Path ?? args.AbsolutePath ?? args.path ?? args.filePath ?? args.absolutePath ?? args.file_path;
    // The compact Desktop transcript may JSON-encode an argument twice.
    const encoded = typeof raw === "string" && raw.startsWith('"');
    const file = encoded ? objectArgs(raw) : raw;
    if (typeof file !== "string" || file.startsWith('"')) return null;
    return { name, cwd: args.cwd, paths: [file], encoded: encoded ? raw : null };
  }
  if (!fastReads.has(name)) return null;
  const paths = [];
  for (const field of ["lineRanges", "outlines", "slices"]) {
    if (args[field] == null) continue;
    const raw = args[field];
    const list = typeof raw === "string" && raw.trimStart().startsWith("[") ? objectArgs(raw) : raw;
    for (const item of Array.isArray(list) ? list : [list]) {
      if (field === "lineRanges") paths.push(typeof item === "string" && /^(.*):\s*[Ll]?\d+(?:\s*[-,]\s*[Ll]?\d+)*\s*$/.exec(item)?.[1]);
      else paths.push(field === "slices" ? item?.path : item);
    }
  }
  const cwd = fastPath(args.cwd);
  if (args.cwd && !cwd) return null;
  return { name: "read_slices", cwd, paths: paths.map(fastPath) };
}

function visibleTargets(targets, cwd, ignore) {
  if (!targets?.paths.length || (targets.cwd && (typeof targets.cwd !== "string" || path.relative(cwd, targets.cwd)))) return null;
  const relative = [];
  for (const raw of targets.paths) {
    if (typeof raw !== "string" || !raw.trim() || /[\x00-\x1f]/.test(raw) || /^[\\/]{2}/.test(raw) ||
        /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(raw) || (!path.isAbsolute(raw) && path.win32.isAbsolute(raw)) ||
        raw.startsWith("~") || detectSensitiveFile(raw).sensitive) return null;
    const resolved = path.resolve(cwd, raw);
    const rel = path.relative(cwd, resolved);
    if (!rel || rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel) ||
        /(?:^|[\\/])\.(?:git|gemini|ssh|gnupg|aws)(?:[\\/]|$)/i.test(rel) ||
        detectSensitiveFile(resolved).sensitive || isWorkspacePathIgnored(ignore, cwd, resolved)) return null;
    // Never read the named file. Reject redirects, including a symlinked
    // ancestor of a since-deleted file. Only the tool's returned range is used.
    let check = resolved;
    while (path.relative(cwd, check)) {
      try {
        if (fs.lstatSync(check, { throwIfNoEntry: false })?.isSymbolicLink()) return null;
      } catch { return null; }
      const parent = path.dirname(check);
      if (parent === check) return null;
      check = parent;
    }
    relative.push(rel);
  }
  return relative;
}

function failed(result) {
  if (!result || typeof result !== "object") return false;
  return result.error || result.success === false || Number(result.exit_code ?? result.exitCode ?? 0) !== 0 ||
    ["isError", "is_error", "aborted", "cancelled", "canceled", "is_interrupt", "isCancelled", "isCanceled",
      "is_cancelled", "is_canceled", "rejected", "denied", "interrupted", "failed"].some((key) => result[key] === true) ||
    [result.status, result.stop_reason, result.state, result.outcome, result.reason, result.code]
      .some((s) => /^(?:error|failed|failure|cancelled|canceled|aborted|denied|rejected|interrupted)$/i.test(s || ""));
}

function responseText(value) {
  return typeof value === "string" ? value : Array.isArray(value) ?
    value.filter((item) => item?.type === "text" && typeof item.text === "string").map((item) => item.text).join("\n") : value?.text;
}

function failedDelivery(step) {
  return [step, step.result, step.content, step.toolResult, step.tool_result, step.toolResponse, step.tool_response].some(failed);
}

// Match only the header. Keep the encoding tag in the delivered text, never in the path.
const fastHeader = /^## (Slice|Outline): ([^\r\n]+?) \((\d+) lines\)( \[encoding: (?:utf-16le|utf-16be|gb18030), read-only\])?(?=\r?\n|$)/;

// Both foreign cwd evidence and local indexing require an actual delivery.
// Fast reports per-file errors in text even when the MCP call succeeded.
function deliveredText(step, target, cwd, plainOnly = false) {
  if (failedDelivery(step)) return "";
  let text = responseText(target.child ? target.summary : step.content ?? step.result?.content ?? step.text);
  if (typeof text !== "string" || !text.trim()) return "";
  const namedPaths = [step.file_path, step.filePath, step.absolutePath].filter((p) => typeof p === "string");
  if (target.name === "read_slices") {
    const sections = text.split(/(?=^## (?:Slice|Outline): )/m);
    const successful = [];
    const paths = [];
    let tagged = 0;
    for (const section of sections) {
      const head = fastHeader.exec(section);
      if (!head || (plainOnly && head[4])) continue;
      // Fast renders one header per file. A later range can still deliver
      // numbered lines when the first range failed validation.
      if (/^## (?:Slice|Outline): [^\n]+\r?\nERROR:/i.test(section) &&
          !/^--- L(\d+)-L\d+ \(of \d+\) ---\r?\n[ \t]*\1: /m.test(section)) continue;
      const shown = path.resolve(cwd, head[2]);
      const expected = target.paths.find(p => typeof p === "string" && p && !path.relative(path.resolve(cwd, p), shown));
      if (!expected) return "";
      if (head[4]) tagged++;
      paths.push(expected);
      successful.push(section.trimEnd());
    }
    if (!successful.length) return "";
    target.mixedEncoding = tagged > 0 && tagged < successful.length;
    target.paths = [...new Set(paths)];
    if (successful.length !== sections.length) text = successful.join("\n\n");
  } else if (/^\s*(?:error(?:\s+in\b|:)|ENOENT\b|EACCES\b|permission denied\b|(?:tool|read|operation) (?:was )?(?:failed|cancelled|canceled|denied)\b)/i.test(text)) return "";
  if (namedPaths.some((p) => !target.paths.some((expected) => !path.relative(path.resolve(cwd, expected), path.resolve(cwd, p))))) return "";
  return text;
}

function isNativeReadReply(step) {
  if (step.type !== "GENERIC" ||
      step.source !== "MODEL" || step.status !== "DONE" || typeof step.content !== "string") return false;
  const header =
    /^Created At: ([^\r\n]+)\r?\nCompleted At: ([^\r\n]+)\r?\n(?:Showing lines (\d+)-(\d+) of (\d+)|Partial read \(lines (\d+)-(\d+) of (\d+)\)\. Showing bytes [^\r\n]*)\r?\n\s*(\d+): /.exec(
      step.content
    );
  if (!header || !Number.isFinite(Date.parse(header[1])) || !Number.isFinite(Date.parse(header[2]))) return false;
  const start = header[3] ?? header[6];
  const end = header[4] ?? header[7];
  const total = header[5] ?? header[8];
  const first = header[9];
  return start === first && Number(start) > 0 && Number(start) <= Number(end) && Number(end) <= Number(total);
}

// Never infer an unnamed result from the last unconsumed call. Verify the
// host framing and compare every original declaration, including denied ones.
function anonymousFastCall(step, calls, cwd) {
  const typedFast = fastReads.has(stripDefaultApiPrefix(step.tool_name));
  if (!typedFast && step.type !== "TOOL_RESULT") return -1;
  const targets = calls.map(declaredTargets);
  if (!typedFast && targets.some(t => t?.name !== "read_slices")) return -1;
  const text = responseText(step.content ?? step.result?.content ?? step.text);
  if (typeof text !== "string" || !text.startsWith("## ")) return -1;
  const lines = text.split(/\r?\n/);
  const reported = new Set();
  for (let i = 0; i < lines.length; i++) {
    if (i && !/^## (?:Slice|Outline):/.test(lines[i])) continue;
    const errorHead = /^## (Slice|Outline): (.+)$/.exec(lines[i]);
    const errorSection = errorHead && /^ERROR:/.test(lines[i + 1] || "");
    const head = errorSection ? errorHead : fastHeader.exec(lines[i]);
    if (!head) return -1;
    const shown = head[2];
    if (/[\x00-\x1f\\]/.test(shown) || path.isAbsolute(shown) || path.win32.isAbsolute(shown) ||
        shown.split("/").some(part => !part || part === "." || part === "..")) return -1;
    if (!errorSection && head[1] === "Slice") {
      const range = /^--- L(\d+)-L(\d+) \(of (\d+)\) ---$/.exec(lines[i + 1] || "");
      const first = /^\s*(\d+): /.exec(lines[i + 2] || "");
      if (!range || !first || first[1] !== range[1] || range[3] !== head[3]) return -1;
    }
    reported.add(normalizeWorktreePathForMatch(path.resolve(cwd, shown)));
  }
  if (!reported.size) return -1;
  let match = -1;
  for (const [i,target] of targets.entries()) {
    if (target?.name !== "read_slices" || !target.paths.every(p => typeof p === "string" && p)) continue;
    const declared = new Set(target.paths.map(p => normalizeWorktreePathForMatch(path.resolve(cwd, p))));
    if (![...reported].every(p => declared.has(p))) continue;
    if (match !== -1 || declared.size !== reported.size) return -1;
    match = i;
  }
  return match;
}

const locations = [".system_generated/logs", ".system_generated", ""].flatMap((parent) =>
  ["transcript.jsonl", "transcript_full.jsonl"].map((name) => [...(parent ? parent.split("/") : []), name]));
const key = (id) => "read_history:" + id;
const digest = (...buffers) => {
  const hash = createHash("sha256");
  for (const buf of buffers) hash.update(buf);
  return hash.digest("hex");
};
export const workspaceKey = (cwd) => digest(normalizeWorktreePathForMatch(cwd));
const callId = (call) => call?.id ?? call?.tool_call_id ?? call?.toolCallId ?? call?.call_id;
const resultId = (step) => step.tool_call_id ?? step.call_id ?? step.toolCallId;
const ownedStep = (step, id) => step && !isSubagentStep(step) &&
  ![step.conversation_id, step.conversationId, step.session_id, step.sessionId].some((sid) => sid && sid !== id);

function ownedLog(dir, location) {
  if (!dir || !locations[location]) return null;
  const parts = locations[location];
  const file = resolveConversationOwnedFile(dir, parts);
  return file && !path.relative(path.join(dir.dir, ...parts), file.path) ? file : null;
}

// Resolve ownership on both sides of open. Some Windows path-based stat
// implementations report dev=0 while the handle returns the volume serial.
// Both the indexed identity and every byte read come from the verified handle.
async function* openedLogs(dir, entries) {
  for (const entry of entries) {
    const file = ownedLog(dir, entry.location);
    if (!file) continue;
    let handle;
    try {
      handle = await fs.promises.open(file.path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      const stat = await handle.stat();
      const verified = ownedLog(dir, entry.location);
      if (!stat.isFile() || verified?.path !== file.path || file.stat.dev !== verified.stat.dev ||
          [file.stat, verified.stat].some(s => s.ino !== stat.ino || s.birthtimeMs !== stat.birthtimeMs ||
            (s.dev !== stat.dev && !(process.platform === "win32" && s.dev === 0)))) continue;
      yield { entry, handle, stat, pathStat: verified.stat };
    } catch { /* A rotated or inaccessible host artifact supplies no evidence. */ }
    finally { if (handle) await handle.close(); }
  }
}

function matchesSnapshot(log, stat) {
  return stat.dev === log.dev && stat.ino === log.ino && stat.birthtimeMs === log.birthtimeMs &&
    (stat.size > log.size || (stat.size === log.size && stat.mtimeMs === log.mtimeMs));
}

function launchedChild(call, result, conversationId) {
  const name = call?.name ?? call?.function?.name;
  if (!["invoke_subagent", "default_api:invoke_subagent", "default_api.invoke_subagent"].includes(name)) return null;
  if (callId(call) == null || resultId(result) !== callId(call) ||
      (result.tool_name && ![name, "invoke_subagent"].includes(result.tool_name))) return null;
  const envelope = result.tool_result ?? result.toolResult ?? result.result;
  const child = envelope?.conversationId ?? envelope?.conversation_id;
  if (!isSafeConversationId(child) || child !== child.trim() || child === conversationId || failed(call) || failed(result) || failed(envelope) ||
      /^(?:system|default|all|none|null|unknown|__unbound__)$/i.test(child)) return null;
  if ([envelope.parentConversationId, envelope.parent_conversation_id].some((p) => p && p !== conversationId)) return null;
  return child;
}

function hostDelivery(step, conversationId) {
  if (step?.type !== "SYSTEM_MESSAGE" || step.source !== "SYSTEM" || failed(step) || !ownedStep(step, conversationId) ||
      typeof step.content !== "string") return null;
  // Only a host message with its actual routing header can complete a launch.
  // USER_INPUT wrappers, arbitrary SYSTEM text and background-task IDs are excluded.
  let text = step.content.trim();
  if (text.startsWith("The following is a <SYSTEM_MESSAGE> not actually sent by the user.")) {
    const line = text.indexOf("\n");
    if (line < 0) return null;
    text = text.slice(line + 1).trim();
  }
  if (text.startsWith("<SYSTEM_MESSAGE>")) {
    if (!text.endsWith("</SYSTEM_MESSAGE>")) return null;
    text = text.slice("<SYSTEM_MESSAGE>".length, -"</SYSTEM_MESSAGE>".length).trim();
  }
  const header = /^\[Message\][ \t]+timestamp=(\S+)[ \t]+sender=([A-Za-z0-9._-]+)[ \t]+(?:priority=\S+[ \t]+)?content=([\s\S]+)$/.exec(text);
  // A concatenated envelope has no authenticated delimiter between a host
  // header and identical text quoted by a child. Do not assign it to one child.
  if (!header || !Number.isFinite(Date.parse(header[1])) || /\n[ \t]*\[Message\][ \t]+timestamp=/.test(header[3])) return null;
  return { child: header[2], summary: header[3] };
}

function deliveredReport(call, result, conversationId, message) {
  const child = launchedChild(call, result, conversationId);
  if (!child) return null;
  if (message) {
    const report = hostDelivery(message, conversationId);
    if (report?.child !== child) return null;
    return { name: "subagent report", ...report, paths: [], call: callId(call) };
  }
  const summary = (result.tool_result ?? result.toolResult ?? result.result)?.summary;
  if (typeof summary !== "string" || !summary.trim()) return null;
  // A rendered reply is authoritative about what reached the parent. A
  // structured TOOL_RESULT can also deliver a summary without a text mirror.
  const shown = result.content ?? result.text;
  if (shown == null && result.type !== "TOOL_RESULT") return null;
  if (shown != null) {
    const text = Array.isArray(shown) ? shown.filter((v) => v?.type === "text").map((v) => v.text).join("\n") :
      typeof shown === "string" ? shown : shown?.text;
    if (typeof text !== "string" || !text.includes(summary)) return null;
  }
  return { name: "subagent report", child, summary, paths: [], call: callId(call) };
}

function visibleCall(planner, call, result, options, message = null) {
  if (failed(planner) || failed(call) || failed(result)) return null;
  if ([planner.cwd, result.cwd, message?.cwd].some((p) => p && (typeof p !== "string" || path.relative(options.cwd, p)))) return null;
  const report = deliveredReport(call, result, options.conversationId, message);
  if (report) return { ...report, relative: !planner.cwd && !result.cwd && !message?.cwd };
  if (message) return null;
  const targets = declaredTargets(call);
  const callName = normalizeToolCallName(call);
  const resToolName = stripDefaultApiPrefix(result.tool_name);
  if (!targets || (result.tool_name && ![call.name, callName, targets.name].includes(result.tool_name) && ![callName, targets.name].includes(resToolName))) return null;
  if ([planner.cwd, result.cwd, targets.cwd].some((p) => p && (typeof p !== "string" || path.relative(options.cwd, p)))) return null;
  const paths = visibleTargets(targets, options.cwd, options.ignore);
  if (!paths) return null;
  // Encoded spelling is for pre-upgrade hashes only, never for access decisions.
  const identity = targets.encoded ? [path.relative(options.cwd, path.resolve(options.cwd, targets.encoded))] : null;
  return { name: targets.name, paths, identity, relative: !targets.cwd && !planner.cwd && !result.cwd && targets.paths.some((p) => !path.isAbsolute(p)) };
}

// Only retain usage measurements while streaming. The diagnostic normalizer
// coalesces draft/final copies of the same planner turn before detecting a drop.
function measuredTurn(step, offset) {
  if (step.type !== "PLANNER_RESPONSE" || failed(step)) return null;
  const u = extractStepTokenUsage(step);
  if (!u.contextTokens) return null;
  return { type: step.type, step_index: parseExplicitStepIndex(step), created_at: step.created_at, model: step.model,
    input_tokens: u.inputTokens, cache_creation_tokens: u.cacheCreationTokens, offset,
    ...(u.cacheReadReported ? { cache_read_tokens: u.cacheReadTokens } : {}) };
}

function latestMeasuredBoundary(turns) {
  const first = new Map();
  for (const turn of turns) {
    if (turn.step_index != null && !first.has(turn.step_index)) first.set(turn.step_index, turn);
  }
  const normalized = deduplicateTranscriptSteps(turns).steps;
  let prev = null, activeModel = "", boundary = null;
  for (const turn of normalized) {
    if (prev && !(activeModel && turn.model && turn.model !== activeModel)) {
      const event = extractLatestCompactionEvent([prev, turn]);
      if (event?.kind === "compaction_bust" || event?.kind === "context_shrink") boundary = first.get(turn.step_index) || turn;
    }
    if (turn.model) activeModel = turn.model;
    prev = turn;
  }
  return boundary;
}

// A reply can identify one call, or prove a delivery to an entire native
// batch. Its ordinal within that batch is never used as a filename.
const GROUP = -1;
function newBatch(planner) {
  const calls = planner.step.tool_calls;
  if (!Array.isArray(calls) || !calls.length) return null;
  const grouped = calls.length > 1 && calls.every(c => nativeRead(c) && callId(c) == null);
  return { planner, calls, pending: new Set(calls.keys()), grouped, receipts: [], steps: new Set() };
}

// An anonymous reply may consume a call, but it cannot make a reused ID unique.
// Check the original declarations both when indexing and reopening old offsets.
function uniqueCallIndex(calls, id) {
  const matches = call => callId(call) === id;
  const first = calls.findIndex(matches);
  if (first < 0) return null;
  return calls.findLastIndex(matches) === first ? first : undefined;
}

function matchReply(batch, step, cwd) {
  const { calls, pending } = batch;
  const id = resultId(step);
  // Only a unique call ID can span an intervening child notification.
  if (batch.requireId && !(typeof id === "string" ? id.trim() : Number.isSafeInteger(id))) return undefined;
  if (batch.grouped) {
    const index = parseExplicitStepIndex(step);
    if (index != null && batch.steps.has(index)) return null;
    batch.steps.add(index);
    return GROUP;
  }
  if (id != null) {
    const i = uniqueCallIndex(calls, id);
    return i === null || pending.has(i) ? i : undefined;
  }
  if (calls.length > 1) {
    const i = anonymousFastCall(step, calls, cwd);
    return pending.has(i) ? i : undefined;
  }
  const typed = step.type === "TOOL_RESULT" || step.tool_name || (nativeRead(calls[0]) && isNativeReadReply(step));
  return typed && callId(calls[0]) == null ? 0 : null;
}

function groupTarget(record, result, options) {
  if (!isNativeReadReply(result) || resultId(result) != null ||
      (result.tool_name && !nativeRead({ name: result.tool_name })) ||
      (result.cwd && (typeof result.cwd !== "string" || path.relative(options.cwd, result.cwd)))) return null;
  // A batch shares one visibility check, scoped to this scan or search.
  if (options.group?.raw.equals(record.raw)) return options.group.target;
  const planner = record.step;
  const calls = planner.tool_calls;
  if (calls.length < 2 || !calls.every(c => nativeRead(c) && callId(c) == null)) return null;
  const members = calls.map(c => visibleCall(planner, c, {}, options));
  if (members.some(t => !t)) return null;
  const target = { name: "parallel native read", grouped: true,
    paths: members.flatMap(t => t.paths), relative: members.some(t => t.relative) };
  options.group = { raw: record.raw, target };
  return target;
}

const sourceIdOf = data => "read-history:" + digest(JSON.stringify(data));

// Both indexing and expansion reconstruct the same receipt from the original
// records. A path is never opened for content. Its current visibility is checked
// even when expanding an old handle or replaying a compact copy.
function readReceipt(record, index, result, message, options, plainOnly = false) {
  const planner = record.step;
  const call = planner.tool_calls[index];
  const step = message ?? result;
  const target = index === GROUP && !message
    ? groupTarget(record, result, options)
    : visibleCall(planner, call, result, options, message);
  if (!target) return null;
  const paths = target.paths;
  const text = deliveredText(step, target, options.cwd, plainOnly);
  if (!text) return null;
  const body = redactSecrets(createOutputPemFilter().push(text, true), { force: true }).text;
  if (!body) return null;
  const time = Date.parse(step.created_at);
  const position = parseExplicitStepIndex(step);
  const origin = target.child ? { child: target.child, call: target.call } : target.identity ?? target.paths;
  const base = sourceIdOf([options.conversationId, options.ws, origin, body]);
  let read = null;
  if (!target.child) {
    const id = callId(call) ?? resultId(step);
    const anchor = id != null ? ["call", id] : Number.isFinite(time) ? ["time", time] : ["step", position];
    read = { group: digest(JSON.stringify([target.name, origin, body, anchor])),
      time: Number.isFinite(time) ? time : null, step: position };
  }
  return { body, target, paths, time, step: position, base, read };
}

// A compact/full pair has to agree on identity, both visible ends and
// the byte count of the omitted middle. Keep only digests during the scan.
function registerMirror(mirrors, location, pair, target, result) {
  if (!pair.time || typeof result.content !== "string" || (pair.step == null && !isNativeReadReply(result)) ||
      (!target.grouped && !nativeRead(target))) return;
  const key = digest(JSON.stringify([Math.floor(location / 2), pair.time, pair.step,
    target.name, target.paths, resultId(result)]));
  const text = result.content;
  if (locations[location].at(-1) === "transcript.jsonl") {
    const gap = /\r?\n<truncated ([1-9]\d*) bytes>\r?\n/.exec(text);
    // With no step number, require an exact, unique native receipt. A gap
    // may hide distinct content delivered at the same time.
    if (pair.step == null && gap) return;
    if (!gap && !target.identity) return;
    const head = gap ? text.slice(0, gap.index) : text;
    const tail = gap ? text.slice(gap.index + gap[0].length) : "";
    if (!head || (gap && !tail)) return;
    mirrors.set(key, mirrors.has(key) ? null : { pair, head: Buffer.byteLength(head), tail: Buffer.byteLength(tail),
      gap: Number(gap?.[1] ?? 0), proof: digest(head, tail) });
    return;
  }
  const compact = mirrors.get(key);
  if (!compact) return;
  const bytes = Buffer.from(text);
  if (bytes.length !== compact.head + compact.gap + compact.tail ||
      digest(bytes.subarray(0, compact.head), bytes.subarray(bytes.length - compact.tail)) !== compact.proof) return;
  // Two possible counterparts are ambiguous. Never discard either.
  if (compact.pair.preferred) {
    delete compact.pair.preferred;
    mirrors.set(key, null);
  } else compact.pair.preferred = pair;
}

// Select identities before traversing either copy. In particular, the first
// occurrence of A in a shortened log may be the *second* A in the full log.
// A unique call ID or timestamp survives host renumbering. When that anchor
// recurs, use the most complete log's coordinates, never a partial copy's rank.
function reconcileOccurrences(files) {
  const groups = new Map();
  for (const file of files) {
    const local = new Map();
    for (const pair of file.pairs) {
      if (!pair.read) continue;
      const key = pair.read.group;
      if (!local.has(key)) local.set(key, []);
      local.get(key).push(pair);
    }
    for (const [key, entries] of local) {
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ entries, full: locations[file.location].at(-1) === "transcript_full.jsonl" });
    }
  }
  for (const [key, copies] of groups) {
    const primary = copies.reduce((a, b) =>
      b.entries.length > a.entries.length || (b.entries.length === a.entries.length && b.full && !a.full) ? b : a).entries;
    const times = new Set();
    for (const {entries} of copies) for (const { read } of entries) {
      if (read.time !== null) times.add(read.time);
    }
    if (primary.length === 1 && times.size <= 1) {
      for (const {entries} of copies) entries[0].occurrence = key;
      continue;
    }
    const coordinates = new Map();
    const unnumbered = new Map();
    const timeSlots = new Map();
    const primaryDated = primary.every(p => p.read.time !== null);
    for (const pair of primary) {
      const { time, step } = pair.read;
      const coordinate = JSON.stringify([key, time, step]);
      pair.occurrence = time === null && step === null ? key : digest(coordinate);
      // A complete native batch proves the number of delivered receipts,
      // even if the host omitted step indices. Preserve the legacy first ID.
      if (step == null && pair.ref[4] === GROUP) {
        const rank = unnumbered.get(coordinate) ?? 0;
        if (rank) pair.occurrence = digest(JSON.stringify([coordinate, rank]));
        unnumbered.set(coordinate, rank + 1);
      }
      coordinates.set(coordinate, unnumbered.get(coordinate) > 1 ? null : pair.occurrence);
      if (time !== null) timeSlots.set(time, timeSlots.has(time) ? null : pair.occurrence);
    }
    for (const {entries:copy} of copies) {
      if (copy === primary) continue;
      // An exact sequence of step/time pairs also proves repeated same-time
      // reads when the primary log later rotates. A sparse copy cannot.
      if (copy.length === primary.length && copy.every(({ read, ref }, i) => (read.step != null || ref[4] === GROUP) &&
          read.time === primary[i].read.time && read.step === primary[i].read.step)) {
        copy.forEach((pair, i) => { pair.occurrence = primary[i].occurrence; });
        continue;
      }
      for (const pair of copy) {
        const { time, step } = pair.read;
        const coordinate = JSON.stringify([key, time, step]);
        // The primary already proves every repeated equal-time occurrence.
        // Do not assign a sparse, possibly renumbered copy to any one of them.
        if (time !== null && timeSlots.has(time)) pair.occurrence = timeSlots.get(time);
        else if (coordinates.has(coordinate)) pair.occurrence = coordinates.get(coordinate);
        else if (time !== null && primaryDated) {
          pair.occurrence = digest(coordinate);
          timeSlots.set(time, pair.occurrence);
        } else pair.occurrence = null;
      }
    }
  }
}

// A planner proposal is not a workspace transition. Only matched replies can
// corroborate a per-call cwd. A group reply cannot identify a single member.
function confirmsOtherWorkspace(planner, call, result, cwd) {
  const target = declaredTargets(call);
  if (typeof target?.cwd !== "string" || !path.isAbsolute(target.cwd) || !path.relative(cwd, target.cwd)) return false;
  if (failed(planner) || failed(call)) return false;
  if (result.tool_name && ![normalizeToolCallName(call), target.name].includes(stripDefaultApiPrefix(result.tool_name))) return false;
  return Boolean(deliveredText(result, target, target.cwd));
}

// ctx_resume creates an offset index. It stores no path, tool arguments, returned text or query.
// A checkpoint in a compact sibling bounds the full log only when both supply host timestamps.
export async function indexReadHistory(store, { conversationId, cwd, brainRoots, includeDefaultRoots, hasUserInstructions = false, maxScanBytes = DEFAULT_MAX_SCAN_BYTES }) {
  const dir = resolveConversationBrainDir(conversationId, brainRoots, { includeDefaultRoots });
  const markerKey = key(conversationId);
  const previous = store.getTimedMeta(markerKey, null);
  const ws = workspaceKey(cwd);
  let old = null;
  try { old = previous ? JSON.parse(previous) : null; } catch {}
  let ambiguousWorkspace = Boolean(old?.ambiguousWorkspace || (old && old.ws !== ws));
  const files = [];
  let incomplete = false;
  let latestCheckpointTime = 0;
  const ignore = loadAntigravityIgnore(cwd);
  const scope = { conversationId, cwd, ignore, ws };
  const mirrors = new Map();
  const plainSlices = [];
  const entries = locations.map((_, location) => ({ location }));
  let remainingScanBytes =
    Number.isFinite(Number(maxScanBytes)) && Number(maxScanBytes) > 0
      ? Math.floor(Number(maxScanBytes))
      : DEFAULT_MAX_SCAN_BYTES;
  for await (const { entry: { location }, handle, stat } of openedLogs(dir, entries)) {
    if (remainingScanBytes <= 0) { incomplete = true; break; }
    const { dev, ino, birthtimeMs, size, mtimeMs } = stat;
    const scanStartOffset = size > remainingScanBytes ? size - remainingScanBytes : 0;
    if (scanStartOffset > 0) incomplete = true;
    const bytesToScan = Math.max(0, size - scanStartOffset);
    remainingScanBytes = Math.max(0, remainingScanBytes - bytesToScan);
    const log = { location, dev, ino, birthtimeMs, size, mtimeMs, boundary: -1, boundaryTime: 0, pairs: [] };
    const turns = [];
    const launches = new Map();
    let batch = null;
    let unfinishedGroups = 0;
    let fileCheckpointTime = 0;
    for await (const record of transcriptSteps(handle, size, { startOffset: scanStartOffset })) {
      const step = record?.step;
      if (!ownedStep(step, conversationId)) { batch = null; continue; }
      if (typeof step.cwd === "string" && path.isAbsolute(step.cwd) && path.relative(cwd, step.cwd)) ambiguousWorkspace = true;
      const delivery = hostDelivery(step, conversationId);
      if (delivery) {
        const launch = launches.get(delivery.child);
        const verified = launch && (!step.cwd || (typeof step.cwd === "string" && !path.relative(cwd, step.cwd)));
        if (verified) {
          log.pairs.push({ time: Date.parse(step.created_at) || 0, relative: launch.relative && !step.cwd,
            ref: [...launch.ref, record.offset, record.raw.length, digest(record.raw)] });
        }
        if (verified && batch && !batch.grouped) batch.requireId = true;
        else batch = null;
        continue;
      }
      if (/^(?:CHECKPOINT|CONTEXT_(?:COMPACTION|RESET|SUMMARY)|CONVERSATION_SUMMARY)$/i.test(step.type)) {
        turns.length = 0;
        log.boundary = record.offset;
        log.boundaryTime = Date.parse(step.created_at) || 0;
        fileCheckpointTime = Math.max(fileCheckpointTime, log.boundaryTime);
      }
      if (step.type === "PLANNER_RESPONSE") {
        const turn = measuredTurn(step, record.offset);
        if (turn) turns.push(turn);
        batch = newBatch(record);
        continue;
      }
      if (!batch || !["GENERIC", "TOOL_RESULT"].includes(step.type)) { batch = null; continue; }
      const { planner, calls, pending } = batch;
      const i = matchReply(batch, step, cwd);
      if (i === undefined) continue; // Unrelated, repeated or ambiguous response.
      if (i === null) { batch = null; continue; }
      if (i === GROUP) {
        if (!batch.receipts.length) unfinishedGroups++;
      } else if (!ambiguousWorkspace) {
        ambiguousWorkspace = confirmsOtherWorkspace(planner.step, calls[i], step, cwd);
      }
      const ref = [planner.offset, planner.raw.length, record.offset, record.raw.length, i, digest(planner.raw, record.raw)];
      const child = launchedChild(calls[i], step, conversationId);
      if (child && !failed(planner.step) && [planner.step.cwd, step.cwd].every(p =>
          !p || (typeof p === "string" && !path.relative(cwd, p)))) {
        // A child ID reported by two distinct parent calls cannot authenticate an asynchronous sender.
        const previous = launches.get(child);
        launches.set(child, previous === null || (previous && (previous.ref[0] !== ref[0] || previous.ref[4] !== i)) ? null :
          { ref, relative: !planner.step.cwd && !step.cwd });
      }
      const receipt = readReceipt(planner, i, step, null, scope);
      if (receipt) {
        const { target, base, time, step: position, read } = receipt;
        const pair = { base, read, time: time || 0, step: position, relative: target.relative, ref };
        registerMirror(mirrors, location, pair, target, step);
        if (i === GROUP) batch.receipts.push(pair);
        else log.pairs.push(pair);
        // An older index saw only the untagged sections. Keep that view for
        // exact handles and occurrence numbering, but prefer the whole reply.
        if (target.mixedEncoding) {
          const plain = readReceipt(planner, i, step, null, scope, true);
          if (plain) {
            const oldView = { ...pair, base: plain.base, read: plain.read, preferred: pair };
            log.pairs.push(oldView);
            plainSlices.push(oldView);
          }
        }
      }
      if (i === GROUP) {
        if (!receipt) { batch = null; continue; }
        if (batch.receipts.length < calls.length) continue;
        unfinishedGroups--;
        log.pairs.push(...batch.receipts);
      } else {
        pending.delete(i);
        if (pending.size) continue;
      }
      batch = null;
    }
    const measured = latestMeasuredBoundary(turns);
    if (measured) {
      log.boundary = measured.offset;
      log.boundaryTime = Date.parse(measured.created_at) || 0;
      fileCheckpointTime = Math.max(fileCheckpointTime, log.boundaryTime);
    }
    if (!matchesSnapshot(log, await handle.stat())) { incomplete = true; continue; }
    if (unfinishedGroups && (log.boundary >= 0 || latestCheckpointTime)) incomplete = true;
    latestCheckpointTime = Math.max(latestCheckpointTime, fileCheckpointTime);
    files.push(log);
  }
  for (const log of files) {
    const { boundary, boundaryTime } = log;
    log.pairs = log.pairs.filter(({ ref, time, relative }) => {
      const historical = (ref[6] ?? ref[2]) < boundary || (time > 0 && time < latestCheckpointTime &&
        (boundary < 0 || (boundaryTime > 0 && boundaryTime < latestCheckpointTime && time >= boundaryTime)));
      if (historical && ambiguousWorkspace && relative) { incomplete = true; return false; }
      return historical;
    });
  }
  reconcileOccurrences(files);
  // A shorter transcript may contain that same plain view. Suppress it only
  // while the complete reply at the same step is available and verified.
  if (files.length > 1 && plainSlices.length) {
    const complete = new Map();
    for (const p of plainSlices) if (p.occurrence && p.preferred.occurrence) complete.set(p.occurrence, p.preferred);
    for (const { pairs } of files) for (const p of pairs) {
      const full = complete.get(p.occurrence);
      if (full && !p.preferred && p.time === full.time && p.step === full.step) p.preferred = full;
    }
  }
  const logs = files.filter(f => f.pairs.length).map(({ boundary, boundaryTime, pairs, ...identity }) => ({
    ...identity,
    order: pairs.map(p => [p.time, p.step ?? null]),
    handles: pairs.map(p => p.base ? [p.base, ...(p.occurrence ? [p.occurrence, p.read.group].map(id => sourceIdOf([p.base, id])) : [])] : null),
    ...(pairs.some(p => p.preferred?.occurrence) && { preferred: pairs.map(({ preferred: p }) =>
      p?.occurrence ? sourceIdOf([p.base, p.occurrence]) : null) }),
    refs: pairs.map(p => p.ref), occurrences: pairs.map(p => p.occurrence ?? null)
  }));
  if (logs.length || old || hasUserInstructions || ambiguousWorkspace) {
    store.setTimedMeta(markerKey, JSON.stringify({ ws, ambiguousWorkspace, fileIdentity: "fstat", logs, hasUserInstructions }));
  }
  return { available: logs.length > 0, incomplete };
}

export async function prepareReadHistory(store, options) {
  return (await indexReadHistory(store, options)).available;
}

function readRecord(fd, offset, length) {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length <= 0 || length > MAX_RECORD) return null;
  const buf = Buffer.allocUnsafe(length);
  return fs.readSync(fd, buf, 0, length, offset) === length ? buf : null;
}

const queryMemo = new WeakMap();

async function* deliveredReads({ conversationId, cwd, brainRoots, includeDefaultRoots, marker }, requested, memo, skipCached) {
  if (marker.ws !== workspaceKey(cwd)) return;
  const dir = resolveConversationBrainDir(conversationId, brainRoots, { includeDefaultRoots });
  const ignore = loadAntigravityIgnore(cwd);
  const scope = { conversationId, cwd, ignore, ws: marker.ws };
  const checked = new Set();
  const seen = new Set();
  const readers = [];
  const items = [];
  try {
    for (const log of marker.logs) {
      const reader = openedLogs(dir, [log]);
      readers.push(reader);
      const opened = (await reader.next()).value;
      if (!opened) continue;
      const { handle, stat, pathStat } = opened;
      if (!matchesSnapshot(log, stat)) {
        // Older Windows markers recorded a path-based dev of zero. Require
        // that both the old marker and the newly verified path still agree;
        // the open descriptor must independently match its size and timestamp.
        if (process.platform !== "win32" || Object.hasOwn(marker, "fileIdentity") ||
            log.dev !== 0 || pathStat.dev !== 0 || !matchesSnapshot(log, pathStat) ||
            stat.size !== pathStat.size || stat.mtimeMs !== pathStat.mtimeMs) continue;
      }
      const stamp = [stat.dev, stat.ino, stat.ctimeMs, stat.mtimeMs, stat.size].join(":");
      for (const [n, ref] of log.refs.entries()) {
        if (requested && log.handles?.[n] && !log.handles[n].includes(requested)) continue;
        const [time, step] = log.order?.[n] || [0, null];
        items.push({ log, n, ref, fd: handle.fd, time, step, stamp, preferred: log.preferred?.[n] });
      }
    }
    items.sort((a, b) => a.time - b.time || (a.step ?? Infinity) - (b.step ?? Infinity) ||
      Number(Boolean(a.preferred)) - Number(Boolean(b.preferred)) || b.log.refs.length - a.log.refs.length || a.n - b.n);
    for (const {log, n, ref, fd, stamp, preferred} of items) {
      if (!requested && preferred && seen.has(preferred)) continue;
      try {
        const [startCall, lenCall, startReply, lenReply, i, proof, atMessage, lenMessage, messageProof] = ref;
        const cacheKey = [stamp, i, proof, messageProof, log.occurrences?.[n]].join(":");
        const cached = memo?.get(cacheKey);
        if (cached) {
          if (seen.has(cached.sourceId)) continue;
          if (cached.paths.length && !checked.has(cached.paths)) {
            if (!visibleTargets({ paths: cached.paths }, cwd, ignore)) continue;
            checked.add(cached.paths);
          }
          if (skipCached(cached.count)) { seen.add(cached.sourceId); continue; }
        }
        const a = readRecord(fd, startCall, lenCall);
        const b = readRecord(fd, startReply, lenReply);
        if (!a || !b || digest(a, b) !== proof) continue;
        const planner = JSON.parse(a.toString("utf8"));
        const result = JSON.parse(b.toString("utf8"));
        const id = resultId(result);
        if (id != null && uniqueCallIndex(planner.tool_calls, id) !== i) continue;
        let delivery = result;
        if (atMessage !== undefined) {
          const msg = readRecord(fd, atMessage, lenMessage);
          if (!msg || digest(msg) !== messageProof) continue;
          delivery = JSON.parse(msg.toString("utf8"));
        }
        const record = { step: planner, raw: a };
        let receipt = readReceipt(record, i, result, delivery === result ? null : delivery, scope);
        if (!receipt) continue;
        // Match the verified bytes to the indexed view before applying ord.
        const indexedBase = log.handles?.[n]?.[0];
        if (receipt.target.mixedEncoding && indexedBase !== receipt.base) {
          receipt = readReceipt(record, i, result, null, scope, true);
          if (!receipt || (indexedBase && indexedBase !== receipt.base)) continue;
        }
        const { paths, body, base: legacySourceId, target, time: at, step: stepIndex, read } = receipt;
        if (read && log.occurrences && !log.occurrences[n]) continue;
        const sourceId = read && log.occurrences ? sourceIdOf([legacySourceId, log.occurrences[n]]) : legacySourceId;
        const groupSourceId = read && log.occurrences ? sourceIdOf([legacySourceId, read.group]) : null;
        if (seen.has(sourceId)) continue;
        seen.add(sourceId);
        const when = Number.isFinite(at) ? new Date(at).toISOString() : "";
        const position = stepIndex !== null ? "step " + stepIndex : "";
        const source = target.grouped ? "file unconfirmed" : target.child || redactSecrets(target.paths.join(", "), { force: true }).text;
        const contentLabel = "Pre-compaction " + target.name + " · " + source + " · historical content (occurrence unspecified)";
        const noOccurrence = !target.child && (!log.occurrences ||
          (!when && !position && callId(planner.tool_calls[i]) == null && resultId(result) == null));
        yield { cacheKey, paths, sourceId, legacySourceId, groupSourceId, contentLabel, body, kind: target.child ? "subagent_report" : "read_history",
          label: noOccurrence ? contentLabel : ["Pre-compaction " + target.name, source, when, position].filter(Boolean).join(" · ") };
      } catch { /* A rotated or incomplete record is unavailable. */ }
    }
  } finally {
    for (const reader of readers) await reader.return();
  }
}

export async function searchReadHistory(options, { store, sourceId, queries, res, ord, contextChunks }) {
  const { terms, match } = recoveryMatcher(queries);
  const skip = res ? Math.max(0, res.offset - res.totalMatches) : 0;
  let matchesSeen = 0;
  const memoKey = JSON.stringify([options.conversationId, options.marker.ws, terms]);
  let memo;
  if (!sourceId) {
    if (queryMemo.get(store)?.key !== memoKey) queryMemo.set(store, {key: memoKey, entries: new Map()});
    memo = queryMemo.get(store).entries;
  }
  const skipCached = count => {
    if (count && matchesSeen + count > skip && res.hits.length < res.limit) return false;
    matchesSeen += count;
    return true;
  };
  for await (const read of deliveredReads(options, sourceId, memo, skipCached)) {
    const occurrenceAlias = sourceId && sourceId !== read.sourceId &&
      (sourceId === read.legacySourceId || sourceId === read.groupSourceId);
    if (sourceId && read.sourceId !== sourceId && !occurrenceAlias) continue;
    const label = occurrenceAlias ? read.contentLabel : read.label;
    const text = read.body.replace(/\r\n/g, "\n");
    const chunks = store.chunkContent(text, 3200);
    if (ord !== undefined) {
      return recoveryWindow({ sourceId, label, kind: read.kind, chunks }, ord, contextChunks);
    }
    const before = matchesSeen;
    let offset = 0;
    for (const [i, body] of chunks.entries()) {
      const start = text.indexOf(body, offset);
      if (start >= 0) offset = start + body.length;
      const hit = match(body, text, start);
      if (!hit || ++matchesSeen <= skip || res.hits.length >= res.limit) continue;
      const { matches } = hit;
      const { snippet, truncated } = hit.preview();
      res.hits.push({ sourceId: sourceId || read.sourceId, ord: i, title: label, rrfScore: 0, matches, snippet });
      res.truncatedHits.push(truncated);
    }
    if (memo && memo.size < 4096) memo.set(read.cacheKey, { sourceId: read.sourceId, paths: read.paths, count: matchesSeen - before });
    if (sourceId) break;
  }
  if (res) res.totalMatches += matchesSeen;
  return null;
}
