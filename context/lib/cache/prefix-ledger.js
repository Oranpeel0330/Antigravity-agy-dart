/**
 * Incremental prefix-state ledger for `analyzeTranscriptCache`.
 *
 * Governing rule: prove or delegate. A ledger answers only when it can prove that folding the
 * appended steps onto its stored state equals a full replay from step 0; every other case
 * (truncation, replacement, a duplicate rewriting a committed step, a different option set,
 * a different `nowMs` after the fold read it) rebuilds from step 0 through the same fold code.
 *
 * Limit of the proof: steps are compared by object identity. Editing a field of an already
 * folded step object in place is not detected; `AGY_DART_AUDIT_INCREMENTAL=1` catches it.
 */
import { isDeepStrictEqual } from "node:util";
import { deduplicateTranscriptSteps, parseExplicitStepIndex } from "./usage-normalizer.js";

const OP_MAP_DELETE_KEY = 1;
const OP_MAP_RESTORE_VALUE = 2;
const OP_SET_DELETE_VALUE = 3;
const OP_MAP_RESTORE_ALL = 4;
const OP_SET_RESTORE_ALL = 5;
const OP_ARRAY_TRUNCATE = 6;
const OP_DELETE_PROPERTY = 7;

const mapSet = Map.prototype.set;
const mapDelete = Map.prototype.delete;
const mapClear = Map.prototype.clear;
const setAdd = Set.prototype.add;
const setDelete = Set.prototype.delete;
const setClear = Set.prototype.clear;

/**
 * Undo log shared by every journaled collection of one fold. While `active`, each mutation
 * appends the record that reverses it; `rollback` replays the records newest-first.
 * Records are four flat slots (op, target, a, b) so an open-turn fold allocates no closures.
 */
export class FoldJournal {
  constructor() {
    this.active = false;
    this.epoch = 0;
    this.ops = [];
  }

  begin() {
    this.epoch += 1;
    this.ops.length = 0;
    this.active = true;
  }

  commit() {
    this.active = false;
    this.ops.length = 0;
  }

  /** Record that `array` (append-only while journaling) had `length` entries. */
  noteArrayLength(array, length) {
    if (this.active) this.ops.push(OP_ARRAY_TRUNCATE, array, length, undefined);
  }

  /** Record that `name` is about to be added to `target`, which does not have it yet. */
  noteAddedProperty(target, name) {
    if (this.active) this.ops.push(OP_DELETE_PROPERTY, target, name, undefined);
  }

  rollback() {
    this.active = false;
    const ops = this.ops;
    for (let i = ops.length - 4; i >= 0; i -= 4) {
      const target = ops[i + 1];
      const a = ops[i + 2];
      switch (ops[i]) {
        case OP_MAP_DELETE_KEY:
          mapDelete.call(target, a);
          break;
        case OP_MAP_RESTORE_VALUE:
          mapSet.call(target, a, ops[i + 3]);
          break;
        case OP_SET_DELETE_VALUE:
          setDelete.call(target, a);
          break;
        case OP_MAP_RESTORE_ALL:
          mapClear.call(target);
          for (let k = 0; k < a.length; k++) mapSet.call(target, a[k][0], a[k][1]);
          break;
        case OP_SET_RESTORE_ALL:
          setClear.call(target);
          for (let k = 0; k < a.length; k++) setAdd.call(target, a[k]);
          break;
        case OP_ARRAY_TRUNCATE:
          target.length = a;
          break;
        case OP_DELETE_PROPERTY:
          delete target[a];
          break;
        default:
          throw new Error(`FoldJournal: unknown undo op ${ops[i]}`);
      }
    }
    ops.length = 0;
  }
}

/**
 * Map whose mutations are reversible while its journal is active.
 * - `set` of a new key is undone by deleting it (it was appended last, so order is restored);
 *   `set` of an existing key is undone by restoring the old value in place.
 * - `delete` and `clear` cannot be undone positionally, so the first one in a savepoint stores
 *   every entry once; later mutations of the same map in that savepoint need no record.
 */
export class JournaledMap extends Map {
  constructor(journal) {
    super();
    this.journal = journal;
    this.snapshotEpoch = 0;
  }

  set(key, value) {
    const journal = this.journal;
    if (journal.active && this.snapshotEpoch !== journal.epoch) {
      if (super.has(key)) journal.ops.push(OP_MAP_RESTORE_VALUE, this, key, super.get(key));
      else journal.ops.push(OP_MAP_DELETE_KEY, this, key, undefined);
    }
    return super.set(key, value);
  }

  delete(key) {
    const journal = this.journal;
    if (journal.active && this.snapshotEpoch !== journal.epoch && super.has(key)) {
      journal.ops.push(OP_MAP_RESTORE_ALL, this, Array.from(super.entries()), undefined);
      this.snapshotEpoch = journal.epoch;
    }
    return super.delete(key);
  }

  clear() {
    const journal = this.journal;
    if (journal.active && this.snapshotEpoch !== journal.epoch && this.size > 0) {
      journal.ops.push(OP_MAP_RESTORE_ALL, this, Array.from(super.entries()), undefined);
      this.snapshotEpoch = journal.epoch;
    }
    super.clear();
  }
}

/** Set counterpart of `JournaledMap`, same undo rules. */
export class JournaledSet extends Set {
  constructor(journal) {
    super();
    this.journal = journal;
    this.snapshotEpoch = 0;
  }

  add(value) {
    const journal = this.journal;
    if (journal.active && this.snapshotEpoch !== journal.epoch && !super.has(value)) {
      journal.ops.push(OP_SET_DELETE_VALUE, this, value, undefined);
    }
    return super.add(value);
  }

  delete(value) {
    const journal = this.journal;
    if (journal.active && this.snapshotEpoch !== journal.epoch && super.has(value)) {
      journal.ops.push(OP_SET_RESTORE_ALL, this, Array.from(super.values()), undefined);
      this.snapshotEpoch = journal.epoch;
    }
    return super.delete(value);
  }

  clear() {
    const journal = this.journal;
    if (journal.active && this.snapshotEpoch !== journal.epoch && this.size > 0) {
      journal.ops.push(OP_SET_RESTORE_ALL, this, Array.from(super.values()), undefined);
      this.snapshotEpoch = journal.epoch;
    }
    super.clear();
  }
}

/**
 * The only way a fold may read "now". Today's loop falls back to `nowMs` for steps without a
 * timestamp, which makes the folded state depend on it; asking for the fallback taints the
 * probe, and a tainted ledger is reused only for the same `nowMs`.
 */
export class NowProbe {
  constructor(nowMs = 0) {
    this.nowMs = nowMs;
    this.tainted = false;
  }

  fallback() {
    this.tainted = true;
    return this.nowMs;
  }
}

const MAX_OPTION_DEPTH = 8;

function encodeOptionValue(value, depth) {
  switch (typeof value) {
    case "number":
      return Object.is(value, -0) ? "n-0" : `n${value}`;
    case "string":
      return `s${value.length}:${value}`;
    case "boolean":
      return value ? "b1" : "b0";
    case "undefined":
      return "u";
    case "bigint":
      return `i${value}`;
    case "object":
      break;
    default:
      return null;
  }
  if (value === null) return "z";
  if (depth >= MAX_OPTION_DEPTH) return null;
  if (Array.isArray(value)) {
    let out = `a${value.length}[`;
    for (let i = 0; i < value.length; i++) {
      const part = encodeOptionValue(value[i], depth + 1);
      if (part === null) return null;
      out += `${part},`;
    }
    return `${out}]`;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return null;
  const names = Object.keys(value).sort();
  let out = "o{";
  for (const name of names) {
    const part = encodeOptionValue(value[name], depth + 1);
    if (part === null) return null;
    out += `${name.length}:${name}=${part},`;
  }
  return `${out}}`;
}

/**
 * Canonical fingerprint of everything except `nowMs` that can influence the fold: every own
 * option (so a newly added option is covered without touching this function) plus whether the
 * step array is a tail slice. Returns `null` when the options cannot be fingerprinted exactly
 * (class instances, functions, cycles deeper than the cap); the caller then runs a full replay.
 * @param {object} options
 * @param {boolean} [tailTruncated]
 * @returns {string|null}
 */
export function foldKeyOf(options, tailTruncated = false) {
  if (options === null || typeof options !== "object" || Array.isArray(options)) return null;
  const proto = Object.getPrototypeOf(options);
  if (proto !== Object.prototype && proto !== null) return null;
  const names = Object.keys(options);
  const head = tailTruncated ? "T" : "F";
  if (names.length === 0 || (names.length === 1 && names[0] === "nowMs")) return head;
  names.sort();
  let key = head;
  for (const name of names) {
    if (name === "nowMs") continue;
    const part = encodeOptionValue(options[name], 0);
    if (part === null) return null;
    key += `|${name.length}:${name}=${part}`;
  }
  return key;
}

const PRIMARY_DEDUP_AGENT_NAMES = new Set(["", "primary", "main", "antigravity", "default"]);

function dedupAgentScopeOf(step) {
  const subId =
    typeof step.subagent_id === "string" && step.subagent_id.trim()
      ? step.subagent_id.trim().toLowerCase()
      : typeof step.subagentId === "string" && step.subagentId.trim()
        ? step.subagentId.trim().toLowerCase()
        : "";
  if (subId) return `sub:id:${subId}`;
  const agentName = typeof step.agent_name === "string" ? step.agent_name.trim().toLowerCase() : "";
  if (agentName && !PRIMARY_DEDUP_AGENT_NAMES.has(agentName)) return `sub:name:${agentName}`;
  const agent = typeof step.agent === "string" ? step.agent.trim().toLowerCase() : "";
  if (agent && !PRIMARY_DEDUP_AGENT_NAMES.has(agent)) return `sub:agent:${agent}`;
  const source = typeof step.source === "string" ? step.source.trim().toUpperCase() : "";
  const role = typeof step.role === "string" ? step.role.trim().toLowerCase() : "";
  if (
    step.subagent === true ||
    step.is_subagent === true ||
    step.isSubagent === true ||
    step.isSidechain === true ||
    source === "SUBAGENT" ||
    source === "SUB_AGENT" ||
    role === "subagent" ||
    role === "sub_agent"
  ) {
    return null;
  }
  return "main";
}

/**
 * Key under which `deduplicateTranscriptSteps` (usage-normalizer.js) collapses a step, or `null`
 * when that function always keeps it. Mirrors its key derivation; the merge itself is not
 * mirrored — `OnlineDedup` hands the colliding pair back to the real function.
 * @param {object} step a non-null object
 * @returns {string|null}
 */
export function dedupKeyOf(step) {
  const explicitIdx = parseExplicitStepIndex(step);
  if (explicitIdx === null) return null;
  const typeKey = typeof step.type === "string" ? step.type.trim().toUpperCase() : "";
  if (!typeKey) return null;
  const agentScope = dedupAgentScopeOf(step);
  if (agentScope === null) return null;
  if (typeKey === "GENERIC" || typeKey === "TOOL_RESULT") {
    const callId = step.tool_call_id ?? step.call_id ?? step.toolCallId ?? "";
    const normCallId = typeof callId === "string" || typeof callId === "number" ? String(callId).trim() : "";
    if (!normCallId) return null;
    return `${agentScope}|${typeKey}|${explicitIdx}|${normCallId}`;
  }
  return `${agentScope}|${typeKey}|${explicitIdx}`;
}

/** Thrown inside the ledger when the stored prefix can no longer be extended; never escapes. */
class LedgerInvalidated extends Error {}

const isTurnHead = (step) => step.type === "PLANNER_RESPONSE" || step.type === "USER_INPUT";
const isToolResult = (step) => step.type === "GENERIC" || step.type === "TOOL_RESULT";

/**
 * State after folding a prefix of one step array under one fold key.
 *
 * A PLANNER_RESPONSE looks ahead to the tool results that follow it, up to the next
 * PLANNER_RESPONSE or USER_INPUT, so the last planner turn can still change when steps are
 * appended. Steps before that planner are folded for good (`committed`); the planner and what
 * follows it are folded under a savepoint (`speculativeEnd`) and either kept when the next
 * turn head arrives with no new tool result in between, or rolled back and folded again.
 */
class PrefixLedger {
  constructor(fold, journal, probe) {
    this.fold = fold;
    this.journal = journal;
    this.probe = probe;
    /** raw step references by raw index: the identity witnesses of the proof */
    this.seen = [];
    /** output of the online `deduplicateTranscriptSteps` */
    this.normalized = [];
    this.dedupPositions = new Map();
    this.duplicateStepCount = 0;
    this.committed = 0;
    this.speculativeEnd = -1;
    this.taintedBeforeSavepoint = false;
    this.taintedNowMs = null;
  }

  /** @returns {boolean} whether `steps` provably extends the folded prefix for this `nowMs` */
  proves(steps, nowMs) {
    const seen = this.seen;
    const count = seen.length;
    if (steps.length < count) return false;
    for (let i = 0; i < count; i++) {
      if (steps[i] !== seen[i]) return false;
    }
    if (this.probe.tainted && this.taintedNowMs !== nowMs) {
      if (this.speculativeEnd < 0 || this.taintedBeforeSavepoint) return false;
      this.rollbackSpeculation();
    }
    return true;
  }

  rollbackSpeculation() {
    this.fold.rollback();
    this.probe.tainted = this.taintedBeforeSavepoint;
    this.speculativeEnd = -1;
  }

  /**
   * Online `deduplicateTranscriptSteps` over the appended raw steps.
   * @returns {number} lowest normalized index a duplicate rewrote, or Infinity
   */
  ingest(steps) {
    const seen = this.seen;
    const normalized = this.normalized;
    const positions = this.dedupPositions;
    let rewrittenFrom = Infinity;
    for (let r = seen.length; r < steps.length; r++) {
      const step = steps[r];
      seen.push(step);
      if (!step || typeof step !== "object") continue;
      const key = dedupKeyOf(step);
      if (key === null) {
        normalized.push(step);
        continue;
      }
      const prevPos = positions.get(key);
      if (prevPos === undefined) {
        positions.set(key, normalized.length);
        normalized.push(step);
        continue;
      }
      const merged = deduplicateTranscriptSteps([normalized[prevPos], step]);
      if (merged.steps.length !== 1 || merged.duplicateStepCount !== 1) {
        throw new LedgerInvalidated("dedup key drift");
      }
      this.duplicateStepCount += 1;
      normalized[prevPos] = merged.steps[0];
      if (prevPos < rewrittenFrom) rewrittenFrom = prevPos;
    }
    return rewrittenFrom;
  }

  advance(steps, nowMs) {
    const fold = this.fold;
    const normalized = this.normalized;
    this.probe.nowMs = nowMs;

    const rewrittenFrom = this.ingest(steps);
    if (rewrittenFrom < this.committed) throw new LedgerInvalidated("duplicate rewrote a committed step");
    const total = normalized.length;

    let from = this.committed;
    if (this.speculativeEnd >= 0) {
      let extendTo = this.speculativeEnd;
      let keep = rewrittenFrom >= this.speculativeEnd;
      while (keep && extendTo < total && !isTurnHead(normalized[extendTo])) {
        if (isToolResult(normalized[extendTo])) keep = false;
        else extendTo += 1;
      }
      if (keep) {
        for (let i = this.speculativeEnd; i < extendTo; i++) fold.foldStep(normalized, i);
        if (extendTo === total) {
          this.speculativeEnd = total;
          from = total;
        } else {
          fold.commit();
          this.speculativeEnd = -1;
          this.committed = extendTo;
          from = extendTo;
        }
      } else {
        this.rollbackSpeculation();
      }
    }

    if (from < total && this.speculativeEnd < 0) {
      let openHead = total;
      for (let i = total - 1; i >= from; i--) {
        if (isTurnHead(normalized[i])) {
          if (normalized[i].type === "PLANNER_RESPONSE") openHead = i;
          break;
        }
      }
      for (let i = from; i < openHead; i++) fold.foldStep(normalized, i);
      this.committed = openHead;
      fold.releaseStepMemo();
      if (openHead < total) {
        this.taintedBeforeSavepoint = this.probe.tainted;
        fold.savepoint();
        this.speculativeEnd = total;
        for (let i = openHead; i < total; i++) fold.foldStep(normalized, i);
      }
    }

    if (this.probe.tainted) this.taintedNowMs = nowMs;
    return fold.finalize(nowMs, this.duplicateStepCount);
  }
}

const MAX_LEDGERS_PER_ARRAY = 4;

/** @type {WeakMap<object[], Map<string, PrefixLedger>>} dies with the caller's step array */
const LEDGERS = new WeakMap();
/** @type {WeakMap<object, Map<string, PrefixLedger>>} also keyed by steps[0] so readTranscriptStepsIncremental's fresh arrays hit O(delta) */
const LEDGERS_BY_FIRST_STEP = new WeakMap();

function firstDifference(a, b, pathSoFar, depth) {
  if (isDeepStrictEqual(a, b)) return null;
  if (depth < 6 && a && b && typeof a === "object" && typeof b === "object") {
    const names = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const name of names) {
      const found = firstDifference(a[name], b[name], `${pathSoFar}.${name}`, depth + 1);
      if (found) return found;
    }
  }
  let left;
  let right;
  try {
    left = JSON.stringify(a);
    right = JSON.stringify(b);
  } catch {
    left = String(a);
    right = String(b);
  }
  return `${pathSoFar || "<root>"}: incremental=${String(left).slice(0, 200)} full=${String(right).slice(0, 200)}`;
}

/** @returns {boolean} whether `AGY_DART_AUDIT_INCREMENTAL=1` asks every answer to be checked */
export function isIncrementalAuditEnabled() {
  return process.env.AGY_DART_AUDIT_INCREMENTAL === "1";
}

/** @returns {boolean} whether `AGY_DART_DISABLE_INCREMENTAL_ANALYZER=1` forces full replays */
export function isIncrementalAnalyzerDisabled() {
  return process.env.AGY_DART_DISABLE_INCREMENTAL_ANALYZER === "1";
}

/**
 * Throw when the incremental answer is not deeply equal to the full replay.
 * @param {object} incremental @param {object} full
 */
export function assertMatchesFullReplay(incremental, full) {
  const diff = firstDifference(incremental, full, "", 0);
  if (diff) {
    throw new Error(`agy-dart incremental transcript analysis diverged from full replay at ${diff}`);
  }
}

/**
 * @typedef {object} TranscriptFold
 * @property {(normalizedSteps: object[], index: number) => void} foldStep
 * @property {(nowMs: number, duplicateStepCount: number) => object} finalize  returns fresh objects; the only
 *   fold state it may touch is resume points and views that a recomputation from the folded steps would equal
 * @property {() => void} savepoint   opens the journal and remembers every non-journaled member
 * @property {() => void} rollback    returns to the last savepoint
 * @property {() => void} commit      keeps what was folded since the last savepoint
 * @property {() => void} releaseStepMemo  drops per-step scan caches of steps folded for good
 * @property {(options: object) => void} rebindOptions  re-reads the object-valued options
 */

/**
 * Answer `analyzeTranscriptCache(steps, options)` from a prefix ledger.
 * @param {object[]} steps
 * @param {object} options
 * @param {number} nowMs
 * @param {{
 *   isTailTruncated: (steps: object[]) => boolean,
 *   createFold: (options: object, tailTruncated: boolean, journal: FoldJournal, probe: NowProbe) => TranscriptFold
 * }} host
 * @returns {object|undefined} the diagnostics, or `undefined` when the caller must run a full replay
 */
export function analyzeWithPrefixLedger(steps, options, nowMs, host) {
  const tailTruncated = host.isTailTruncated(steps);
  const key = foldKeyOf(options, tailTruncated);
  if (key === null) return undefined;

  let byKey = LEDGERS.get(steps);
  const firstStep = steps.length > 0 && steps[0] && typeof steps[0] === "object" ? steps[0] : null;
  if (!byKey && firstStep) {
    const byFirst = LEDGERS_BY_FIRST_STEP.get(firstStep);
    if (byFirst) {
      const candidate = byFirst.get(key);
      if (candidate && candidate.proves(steps, nowMs)) {
        byKey = byFirst;
        LEDGERS.set(steps, byKey);
      }
    }
  }
  if (!byKey) {
    byKey = new Map();
    LEDGERS.set(steps, byKey);
    if (firstStep && !LEDGERS_BY_FIRST_STEP.has(firstStep)) {
      LEDGERS_BY_FIRST_STEP.set(firstStep, byKey);
    }
  }
  let ledger = byKey.get(key);
  if (ledger && !ledger.proves(steps, nowMs)) ledger = undefined;

  try {
    if (ledger) {
      ledger.fold.rebindOptions(options);
      try {
        return ledger.advance(steps, nowMs);
      } catch (err) {
        if (!(err instanceof LedgerInvalidated)) throw err;
      }
    }
    const journal = new FoldJournal();
    const probe = new NowProbe(nowMs);
    ledger = new PrefixLedger(host.createFold(options, tailTruncated, journal, probe), journal, probe);
    byKey.delete(key);
    byKey.set(key, ledger);
    if (byKey.size > MAX_LEDGERS_PER_ARRAY) byKey.delete(byKey.keys().next().value);
    if (firstStep && LEDGERS_BY_FIRST_STEP.get(firstStep) !== byKey) {
      LEDGERS_BY_FIRST_STEP.set(firstStep, byKey);
    }
    return ledger.advance(steps, nowMs);
  } catch (err) {
    byKey.delete(key);
    if (err instanceof LedgerInvalidated) return undefined;
    throw err;
  }
}

/** Test hook: forget the ledgers of one step array. */
export function dropPrefixLedgers(steps) {
  if (steps && typeof steps === "object") {
    LEDGERS.delete(steps);
    if (Array.isArray(steps) && steps.length > 0 && steps[0] && typeof steps[0] === "object") {
      LEDGERS_BY_FIRST_STEP.delete(steps[0]);
    }
  }
}
