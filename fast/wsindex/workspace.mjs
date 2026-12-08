// One watched workspace: the file tree, the content of its text files, a token index over that
// content, and the set of files ripgrep would search. `view()` is the only way in; it returns the
// workspace itself once every change made before the call has been applied, or null when that
// cannot be shown, in which case the caller runs its existing code unchanged.
import { spawn } from "node:child_process";
import { isAscii, isUtf8 } from "node:buffer";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { buildLineTable } from "../../context/lib/line-table.js";
import { parseAntigravityIgnoreContent } from "../../context/lib/ignore-rules.js";

export const LINE_SLOT_FACTOR = 4194304; // 2^22: a 2 MiB file has at most 2^21 + 1 lines
export const BOUNDS = Object.freeze({
  maxWorkspaces: 4,
  maxFiles: 20000,
  maxDirs: 8000,
  maxIndexedBytes: 48 * 1024 * 1024,
  maxFileBytes: 2 * 1024 * 1024,
  maxTokenBytes: 4096,
  maxDirtyPaths: 2048,
  maxBarrierRounds: 64,
  maxRgScopes: 12,
  coldWaitMs: 2500,
  sliceMs: 8,
  rgTimeoutMs: 15000,
  rgListBytes: 32 * 1024 * 1024
});

// Directory names ripgrep is told to exclude by the search tools; they are never indexed.
export const PRUNED_DIRS = Object.freeze([
  "node_modules",
  ".git",
  "dist",
  "build",
  "target",
  "coverage",
  "__pycache__",
  ".venv",
  ".next"
]);
const PRUNED = new Set(PRUNED_DIRS);
const RG_IGNORE_NAMES = new Set([".gitignore", ".ignore", ".rgignore"]);
const ANTIGRAVITY_IGNORE = ".antigravityignore";
const MAX_ANTIGRAVITY_IGNORE_BYTES = 64 * 1024;
const NOOP_IGNORE = Object.freeze({ hasRules: false, ignoreFilePath: null, fingerprint: "", isIgnored: () => false });
const LINE_BITS = LINE_SLOT_FACTOR;
const KELVIN = Buffer.from([0xe2, 0x84, 0xaa]);
const LONG_S = Buffer.from([0xc5, 0xbf]);

const WORD = new Uint8Array(256);
for (let c = 48; c <= 57; c++) WORD[c] = 1;
for (let c = 65; c <= 90; c++) WORD[c] = 1;
for (let c = 97; c <= 122; c++) WORD[c] = 1;
WORD[95] = 1;
export function matchBytesSpan(bytes, off, end, needleBytes, nLen, mode) {
  const len = end - off;
  if (mode === 0) {
    if (len !== nLen) return false;
    for (let k = 0; k < nLen; k++) {
      if (bytes[off + k] !== needleBytes[k]) return false;
    }
    return true;
  }
  if (len < nLen) return false;
  if (nLen === 0) return true;
  if (mode === 1) {
    for (let k = 0; k < nLen; k++) {
      if (bytes[off + k] !== needleBytes[k]) return false;
    }
    return true;
  }
  if (mode === 2) {
    const base = end - nLen;
    for (let k = 0; k < nLen; k++) {
      if (bytes[base + k] !== needleBytes[k]) return false;
    }
    return true;
  }
  const limit = end - nLen;
  const first = needleBytes[0];
  for (let pos = off; pos <= limit; pos++) {
    if (bytes[pos] !== first) continue;
    let k = 1;
    while (k < nLen && bytes[pos + k] === needleBytes[k]) k += 1;
    if (k === nLen) return true;
  }
  return false;
}

export function isWordByte(c) {
  return WORD[c] === 1;
}

const FOLD = new Uint8Array(256);
for (let c = 0; c < 256; c++) FOLD[c] = c >= 65 && c <= 90 ? c + 32 : c;
// One bit per byte trigram, ASCII letters folded to lower case. A literal whose trigrams are not
// all present cannot occur in the file in any letter case.
function buildTrigramBloom(buf) {
  let bits = 1024;
  while (bits < buf.length * 8 && bits < 8388608) bits *= 2;
  const bloom = new Uint32Array(bits >>> 5);
  const mask = bits - 1;
  for (let i = 0; i + 3 <= buf.length; i++) {
    const h = (Math.imul(Math.imul(FOLD[buf[i]], 65599) + FOLD[buf[i + 1]], 65599) + FOLD[buf[i + 2]]) & mask;
    bloom[h >>> 5] |= 1 << (h & 31);
  }
  return bloom;
}
/** False only when the literal provably does not occur in the bytes of a non-text file. */
export function nonTextMayContain(rec, literal, ignoreCase) {
  if (!rec.buf || !rec.bloom) return true;
  const mask = rec.bloom.length * 32 - 1;
  for (let i = 0; i + 3 <= literal.length; i++) {
    const h =
      (Math.imul(Math.imul(FOLD[literal[i]], 65599) + FOLD[literal[i + 1]], 65599) + FOLD[literal[i + 2]]) & mask;
    if ((rec.bloom[h >>> 5] & (1 << (h & 31))) === 0) return false;
  }
  return ignoreCase || literal.length < 3 || rec.buf.includes(literal);
}

function turn() {
  return new Promise((resolve) => setImmediate(resolve));
}
function compareRel(a, b) {
  return a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0;
}

/** File-selection arguments of every ripgrep call the search tool makes for one scope. */
export function rgSelectionArgs({ ignoreFilePath, typeGlobs, glob, searchRootPosix }) {
  const args = ["--no-config", "--no-messages", "--max-filesize", "2M", "--crlf"];
  if (ignoreFilePath) args.push("--ignore-file", ignoreFilePath);
  if (typeGlobs) {
    for (const g of typeGlobs) args.push("--type-add", `agyfilter:${g}`);
    args.push("--type", "agyfilter");
  }
  if (glob) args.push(`--glob=${glob}`);
  const segments = searchRootPosix.split("/");
  for (const dir of PRUNED_DIRS) {
    if (!segments.includes(dir)) args.push(`--glob=!**/${dir}/**`);
  }
  return args;
}

export class Workspace {
  /**
   * @param {string} root absolute directory, as the tool received it
   * @param {Set<string>} walkIgnoreDirs directory names the Node file walker never enters
   */
  constructor(root, walkIgnoreDirs, isSearchBusy = () => false) {
    this.root = root;
    this.walkIgnoreDirs = walkIgnoreDirs;
    this.isSearchBusy = isSearchBusy;
    this.rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;
    this.rootPrefixLower = this.rootPrefix.toLowerCase();
    /** "building" | "live" | "stale" | "dead" */
    this.state = "building";
    this.deadReason = null;
    this.files = new Map();
    this.dirs = new Map();
    this.indexedBytes = 0;
    // token index
    this.flatStage2 = null;
    this.tokenId = new Map();
    this.tokens = [];
    this.tokensLower = [];
    this.posts = [];
    this.tri = new Map();
    this.slots = [];
    this.livePosts = 0;
    this.deadPosts = 0;
    this.foldHazardFiles = 0;
    this.foreignFiles = 0;
    /** Files whose bytes are held but not token-indexed: binary, invalid UTF-8, UTF-16, unreadable. */
    this.nonText = new Set();
    /** Text files with a token too long to index. */
    this.scanOnly = new Set();
    // ordering
    this.orderDirty = true;
    this.orderGen = 0;
    this.ordered = [];
    this.extBuckets = new Map();
    this.pathBytes = 0;
    // change tracking
    this.watcher = null;
    this.rootIdentity = null;
    this.eventSeq = 0;
    this.dirty = new Map();
    this.dirtyGen = 0;
    this.overflow = false;
    this.busy = false;
    this.waiters = 0;
    this.coldDeadline = Date.now() + BOUNDS.coldWaitMs;
    this.buildPromise = null;
    this.activeWorker = null;
    this.activeChildren = new Set();
    this._buildDataReady = null;
    this.smallPass1Ok = false;
    this._stage1Promise = null;
    this._stage1Resolve = null;
    this.tokensReady = true;
    this.stage2Timer = null;
    this.stage2Promise = null;
    this._stage2Resolve = null;
    this._stage2Nudge = null;
    this._waitingPass2 = false;
    this._pass2Nudge = null;
    this._pass2Timer = null;
    this._settledWaiters = 0;
    // ripgrep file sets
    this.rgGen = 0;
    this.rgTrusted = true;
    this.rgScopes = new Map();
    this.controlWatchers = [];
    this.controlFileStats = [];
    this.controlDirty = false;
    this.controlErrors = 0;
    this.gitPointerDirs = new Set();
    // .antigravityignore
    this.ignore = NOOP_IGNORE;
    this.ignoreGen = 0;
    this.stats = { builds: 0, drained: 0, reconciles: 0 };
    this.prefetchRg = true;
  }

  // ---------------------------------------------------------------- lifecycle

  /**
   * @param {{prefetchRg?: boolean, waitForBuild?: boolean}} [opts] prefetchRg: list ripgrep's files as part
   *   of the build; waitForBuild: let the first callers wait for the build instead of using the old path
   */
  start({ prefetchRg = true, waitForBuild = true } = {}) {
    this.prefetchRg = prefetchRg;
    if (!waitForBuild) this.coldDeadline = 0;
    if (process.platform !== "win32") return this.die("recursive watch is only verified on Windows");
    if (!path.isAbsolute(this.root) || this.root.startsWith("\\\\")) return this.die("not a local absolute path");
    try {
      if (fs.realpathSync.native(this.root).toLowerCase() !== this.root.toLowerCase()) {
        return this.die("root is an alias of another path");
      }
    } catch {
      return this.die("root is not readable");
    }
    const rootSegments = this.root.split(path.sep);
    if (PRUNED_DIRS.some((dir) => rootSegments.includes(dir))) return this.die("root lies inside an excluded directory");
    this.buildPromise = this.reconcile();
  }

  die(reason) {
    this.state = "dead";
    this.deadReason = reason;
    this.smallPass1Ok = false;
    const resolveStage1 = this._stage1Resolve;
    this._stage1Resolve = null;
    this._stage1Promise = null;
    this.cancelStage2();
    for (const child of this.activeChildren) {
      try {
        child.kill();
      } catch {}
    }
    this.activeChildren.clear();
    this.releaseContent();
    this.closeWatchers();
    if (resolveStage1) resolveStage1();
    return undefined;
  }

  cancelStage2() {
    if (this._pass2Timer) {
      clearTimeout(this._pass2Timer);
      this._pass2Timer = null;
    }
    this._waitingPass2 = false;
    this._pass2Nudge = null;
    if (this.stage2Timer) {
      clearTimeout(this.stage2Timer);
      this.stage2Timer = null;
    }
    this._stage2Nudge = null;
    this.stage2Promise = null;
    const resolveStage2 = this._stage2Resolve;
    this._stage2Resolve = null;
    this.terminateWorker();
    if (resolveStage2) resolveStage2();
  }

  nudgePass2() {
    if (this._pass2Nudge) this._pass2Nudge();
  }

  nudgeStage2() {
    if (this._stage2Nudge) this._stage2Nudge();
  }

  terminateWorker() {
    const worker = this.activeWorker;
    if (!worker) return;
    this.activeWorker = null;
    try {
      worker.terminate();
    } catch {}
  }

  dispose() {
    this.die("disposed");
  }

  releaseContent() {
    this.files = new Map();
    this.dirs = new Map();
    this.resetTokenIndex();
    this.ordered = [];
    this.extBuckets = new Map();
    this.rgScopes = new Map();
    this.dirty = new Map();
    this.nonText = new Set();
    this.scanOnly = new Set();
    this.foldHazardFiles = 0;
    this.foreignFiles = 0;
    this.indexedBytes = 0;
    this.orderGen += 1;
  }

  resetTokenIndex() {
    this.flatStage2 = null;
    this.tokenId = new Map();
    this.tokens = [];
    this.tokensLower = [];
    this.posts = [];
    this.tri = new Map();
    this.slots = [];
    this.livePosts = 0;
    this.deadPosts = 0;
  }

  closeWatchers() {
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {}
      this.watcher = null;
    }
    for (const w of this.controlWatchers) {
      try {
        w.close();
      } catch {}
    }
    this.controlWatchers = [];
  }

  // ---------------------------------------------------------------- watching

  armRootWatcher() {
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {}
      this.watcher = null;
    }
    const identity = fs.statSync(this.root, { bigint: true, throwIfNoEntry: false });
    if (!identity || !identity.isDirectory()) return false;
    const watcher = fs.watch(this.root, { recursive: true, persistent: false });
    watcher.on("error", () => {
      this.eventSeq += 1;
      this.overflow = true;
    });
    watcher.on("change", (_eventType, filename) => this.onRootEvent(filename));
    watcher.unref();
    this.watcher = watcher;
    this.rootIdentity = identity;
    return true;
  }

  // The watcher callback only records. Everything else happens in drain(), after the barrier.
  onRootEvent(filename) {
    this.eventSeq += 1;
    if (filename === null || filename === undefined) {
      this.overflow = true;
      return;
    }
    const name = String(filename);
    // An absolute name is how Windows reports that the watched directory itself went away. A watch
    // left open on a deleted directory keeps the event loop spinning and the process can never
    // exit, so it is closed right here; the next call rebuilds if the directory exists again.
    if (name.charCodeAt(1) === 58 || name.startsWith("\\\\")) {
      this.overflow = true;
      try {
        this.watcher?.close();
      } catch {}
      this.watcher = null;
      if (this.state === "live") this.state = "stale";
      return;
    }
    if (this.dirty.size >= BOUNDS.maxDirtyPaths) {
      this.overflow = true;
      return;
    }
    this.dirty.set(name, ++this.dirtyGen);
  }

  /** Synchronous invalidation for a path this process just wrote. */
  noteWritten(absPath) {
    if (this.state === "dead" || typeof absPath !== "string") return;
    const resolved = path.resolve(absPath);
    if (!resolved.toLowerCase().startsWith(this.rootPrefixLower)) return;
    if (this.dirty.size >= BOUNDS.maxDirtyPaths) {
      this.overflow = true;
      return;
    }
    this.dirty.set(resolved.slice(this.rootPrefix.length), ++this.dirtyGen);
  }

  rootUnchanged() {
    const now = fs.statSync(this.root, { bigint: true, throwIfNoEntry: false });
    const was = this.rootIdentity;
    return Boolean(now && was && now.ino === was.ino && now.dev === was.dev && now.isDirectory());
  }

  /**
   * @param {{waitRg?: boolean, waitSmallMs?: number, waitRgMs?: number}} [opts]
   * @returns {Promise<Workspace | null>} this, valid until the caller next yields to the event loop
   */
  async view({ waitRg = true, waitSmallMs = 0, waitRgMs = 80 } = {}) {
    if (this.state === "dead") return null;
    if (this.state === "building" && this.buildPromise) {
      if (waitSmallMs > 0 && this.smallPass1Ok && this._stage1Promise) {
        this.waiters += 1;
        let timer;
        try {
          await Promise.race([
            this._stage1Promise,
            new Promise((resolve) => {
              timer = setTimeout(resolve, waitSmallMs);
              timer.unref();
            })
          ]);
        } finally {
          clearTimeout(timer);
          this.waiters -= 1;
        }
      }
      if (this.state === "building" && this.buildPromise) {
        if (this.coldDeadline === 0) return null;
        const left = this.coldDeadline - Date.now();
        if (left <= 0) return null;
        this.waiters += 1;
        let timer;
        try {
          await Promise.race([
            this.buildPromise,
            new Promise((resolve) => {
              timer = setTimeout(resolve, left);
            })
          ]);
        } finally {
          clearTimeout(timer);
          this.waiters -= 1;
        }
      }
    }
    if (this.state === "stale" && !this.busy) {
      this.buildPromise = this.reconcile();
      return null;
    }
    if (this.state !== "live") return null;
    if (waitRg && waitRgMs > 0 && this.rgScopes.size > 0) {
      const defSpec = this.scopeSpec(this.root, null, undefined);
      const pending = this.rgScopes.get(defSpec.key);
      if (pending && pending.gen === this.rgGen && pending.state === "pending" && pending.done) {
        let timer;
        try {
          await Promise.race([
            pending.done,
            new Promise((resolve) => {
              timer = setTimeout(resolve, waitRgMs);
              timer.unref();
            })
          ]);
        } finally {
          clearTimeout(timer);
        }
        if (this.state !== "live") return null;
      }
    }
    // Watch barrier. Windows hands over queued change records one batch per loop turn, so one
    // turn is not enough: wait until two turns in a row bring nothing new.
    let rounds = 0;
    let before;
    do {
      if (++rounds > BOUNDS.maxBarrierRounds) return null;
      before = this.eventSeq;
      await turn();
      await turn();
    } while (before !== this.eventSeq);
    if (this.state !== "live") return null;
    // No awaits below this line: the index is coherent for the rest of this turn.
    if (!this.rootUnchanged()) this.overflow = true;
    if (!this.overflow && this.dirty.size > 0) this.drain();
    if (this.overflow) {
      this.state = "stale";
      this.buildPromise = this.reconcile();
      return null;
    }
    if (this.deadPosts > 200000 && this.deadPosts > this.livePosts) {
      this.state = "stale";
      this.buildPromise = this.reconcile({ reindexOnly: true });
      return null;
    }
    if (this.state !== "live") return null;
    if (this.checkControlFileStats()) {
      this.rgGen += 1;
      this.controlDirty = true;
    }
    if (this.controlDirty) this.armControlWatchers();
    if (this.orderDirty) this.rebuildOrder();
    return this;
  }

  // ---------------------------------------------------------------- build and reconcile

  schedule(fn) {
    // Unreferenced timers still fire while something else keeps the loop alive, and never hold
    // the process open; an unreferenced immediate would not run until the loop woke for another reason.
    if (this.waiters > 0) setImmediate(fn);
    else setTimeout(fn, 0).unref();
  }

  pause() {
    return new Promise((resolve) => this.schedule(resolve));
  }

  /** Full metadata pass that keeps every file whose stamp is unchanged. Also the cold build. */
  async reconcile({ reindexOnly = false } = {}) {
    if (this.busy) return;
    this.busy = true;
    this.stats.reconciles += 1;
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        if (this.state === "dead") return;
        if (!reindexOnly || attempt > 0) {
          let armed = false;
          try {
            armed = this.armRootWatcher();
          } catch {
            return void this.die("cannot watch root");
          }
          if (!armed) {
            // The root is gone. Stay stale; a later call retries once it exists again.
            this.releaseContent();
            this.state = "stale";
            return;
          }
          this.overflow = false;
          this.dirty.clear();
          this.loadIgnore();
          if (
            attempt === 0 &&
            !reindexOnly &&
            this.stats.builds === 0 &&
            this.files.size === 0 &&
            process.env.AGY_DART_DISABLE_WSINDEX_WORKER !== "1"
          ) {
            const workerOutcome = await this.buildInWorker();
            if (workerOutcome === "live" || workerOutcome === "dead" || this.state === "dead") return;
            this.cancelStage2();
            this.releaseContent();
            this.tokensReady = true;
            continue;
          }
          this.cancelStage2();
          this.tokensReady = true;
          if (!(await this.scanTree())) return;
        } else {
          this.cancelStage2();
          this.tokensReady = true;
          await this.reindexAll();
        }
        if (this.state === "dead") return;
        if (!this.rootUnchanged()) continue;
        if (!this.overflow && this.dirty.size > 0) this.drain();
        if (this.overflow) continue;
        this.rgGen += 1;
        this.armControlWatchers();
        this.rebuildOrder();
        this.tokensReady = true;
        this.state = "live";
        this.stats.builds += 1;
        if (this.prefetchRg) {
          // Have the whole-workspace file set ready before the first search asks for it.
          const spec = this.scopeSpec(this.root, null, undefined);
          this.rgScope(spec.key, spec.args, this.root);
          const pending = this.rgScopes.get(spec.key);
          if (pending?.done) await pending.done;
        }
        return;
      }
      this.state = "stale";
    } catch (err) {
      this.die(`build failed: ${err?.message ?? err}`);
    } finally {
      this.busy = false;
    }
  }

  /** Offloads cold initial Pass 1 + Stage 1 build to a worker, then upgrades tokens in Stage 2. */
  async buildInWorker() {
    this.smallPass1Ok = false;
    let resolveStage1;
    this._stage1Promise = new Promise((resolve) => {
      resolveStage1 = resolve;
    });
    this._stage1Resolve = resolveStage1;
    const resolveStage1Wait = () => {
      this.smallPass1Ok = false;
      if (this._stage1Resolve === resolveStage1) {
        this._stage1Resolve = null;
        this._stage1Promise = null;
        resolveStage1();
      }
    };
    let resolveDataReady;
    this._buildDataReady = new Promise((resolve) => {
      resolveDataReady = resolve;
    });
    this.rgGen += 1;
    let prefetchScope = null;
    let stage2Armed = false;
    let sawPass1Large = false;
    let worker = null;
    let stage1Settled = false;
    let workerEnded = false;
    let onStage2Msg = null;
    let onStage2End = null;
    let pendingStage2Msg = null;
    const clearPass2Wait = () => {
      this._waitingPass2 = false;
      this._pass2Nudge = null;
      if (this._pass2Timer) {
        clearTimeout(this._pass2Timer);
        this._pass2Timer = null;
      }
    };
    try {
      const snapResult = await new Promise((resolve) => {
        const finishStage1 = (outcome) => {
          if (stage1Settled) return;
          stage1Settled = true;
          clearPass2Wait();
          this.terminateWorker();
          resolve(outcome);
        };
        const sendStartPass2 = () => {
          if (!this._waitingPass2) return;
          clearPass2Wait();
          if (stage1Settled || this.state === "dead" || this.activeWorker !== worker) return;
          try {
            worker.postMessage({ type: "start-pass2" });
          } catch {
            finishStage1({ status: "fallback" });
          }
        };
        try {
          worker = new Worker(new URL("./build-worker.mjs", import.meta.url), {
            workerData: { root: this.root, walkIgnoreDirs: [...this.walkIgnoreDirs] },
            execArgv: []
          });
        } catch {
          finishStage1({ status: "fallback" });
          return;
        }
        worker.unref();
        this.activeWorker = worker;
        worker.on("message", (msg) => {
          if (!msg || typeof msg !== "object") return;
          if (!stage1Settled) {
            if (msg.type === "pass1-large") {
              sawPass1Large = true;
              this._waitingPass2 = true;
              if (this._settledWaiters > 0 || !this.isSearchBusy()) {
                sendStartPass2();
              } else {
                this._pass2Nudge = sendStartPass2;
                this._pass2Timer = setTimeout(sendStartPass2, 1500);
                this._pass2Timer.unref();
              }
              return;
            }
            if (msg.type === "pass1-ok") {
              if (!sawPass1Large && !this._waitingPass2) this.smallPass1Ok = true;
              if (this.prefetchRg && this.state !== "dead") {
                const spec = this.scopeSpec(this.root, null, undefined);
                this.rgScope(spec.key, spec.args, this.root);
                prefetchScope = this.rgScopes.get(spec.key) ?? null;
              }
              return;
            }
            if (msg.type === "dead") {
              finishStage1({ status: "dead", reason: msg.reason || "build aborted" });
              return;
            }
            if (msg.type === "stage1") {
              stage1Settled = true;
              clearPass2Wait();
              resolve({ status: "stage1", snap: msg });
              return;
            }
            if (msg.type === "error") {
              finishStage1({ status: "fallback" });
            }
            return;
          }
          if (onStage2Msg) onStage2Msg(msg);
          else if (msg.type === "stage2" || msg.type === "error") pendingStage2Msg = msg;
        });
        worker.on("error", () => {
          if (!stage1Settled) finishStage1({ status: "fallback" });
          else {
            workerEnded = true;
            if (onStage2End) onStage2End();
          }
        });
        worker.on("exit", () => {
          if (!stage1Settled) {
            if (this.state === "dead") finishStage1({ status: "dead", reason: this.deadReason || "disposed" });
            else finishStage1({ status: "fallback" });
          } else {
            workerEnded = true;
            if (onStage2End) onStage2End();
          }
        });
      });

      if (this.state === "dead") return "dead";
      if (snapResult.status === "dead") {
        this.die(snapResult.reason);
        return "dead";
      }
      if (snapResult.status !== "stage1") return "fallback";

      const stage1Recs = this.mountStage1Snapshot(snapResult.snap);
      if (!this.rootUnchanged()) return "fallback";
      if (!this.overflow && this.dirty.size > 0) this.drain();
      if (this.state === "dead") return "dead";
      if (this.overflow) return "fallback";

      this.armControlWatchers();
      this.rebuildOrder();
      this.state = "live";
      this.stats.builds += 1;
      const expectedBuild = this.stats.builds;
      resolveStage1Wait();
      resolveDataReady();
      this._buildDataReady = null;

      let resolveStage2;
      this.stage2Promise = new Promise((resolve) => {
        resolveStage2 = resolve;
      });
      this._stage2Resolve = resolveStage2;
      let stage2Done = false;
      const finishStage2 = () => {
        if (stage2Done) return;
        stage2Done = true;
        if (this.stage2Timer) {
          clearTimeout(this.stage2Timer);
          this.stage2Timer = null;
        }
        this._stage2Nudge = null;
        if (this._stage2Resolve === resolveStage2) this._stage2Resolve = null;
        this.stage2Promise = null;
        if (this.activeWorker === worker) this.terminateWorker();
        resolveStage2();
      };
      onStage2Msg = (msg) => {
        if (msg.type === "stage2") {
          this.mountStage2Tokens(msg, stage1Recs, expectedBuild);
          finishStage2();
        } else if (msg.type === "error") {
          finishStage2();
        }
      };
      onStage2End = finishStage2;
      if (pendingStage2Msg) {
        const buffered = pendingStage2Msg;
        pendingStage2Msg = null;
        onStage2Msg(buffered);
      } else if (workerEnded || this.activeWorker !== worker) {
        finishStage2();
      } else {
        stage2Armed = true;
      }

      if (this.prefetchRg && this.state === "live" && this.rgTrusted && this.foreignFiles === 0) {
        if (prefetchScope && prefetchScope.gen === this.rgGen && prefetchScope.done) {
          await prefetchScope.done;
        }
        if (this.state === "live" && this.rgTrusted && this.foreignFiles === 0) {
          const spec = this.scopeSpec(this.root, null, undefined);
          const cur = this.rgScopes.get(spec.key);
          if (!cur || cur.gen !== this.rgGen || cur.state === "failed") {
            this.rgScope(spec.key, spec.args, this.root);
            const next = this.rgScopes.get(spec.key);
            if (next?.done) await next.done;
          }
        }
      }
      if (this.state === "dead") {
        this.cancelStage2();
        return "dead";
      }
      return "live";
    } catch (err) {
      this.cancelStage2();
      throw err;
    } finally {
      if (!stage2Armed) this.terminateWorker();
      resolveStage1Wait();
      resolveDataReady();
      this._buildDataReady = null;
    }
  }

  mountStage1Snapshot(snap) {
    const dirObjs = new Array(snap.dirs.length);
    for (let i = 0; i < snap.dirs.length; i++) {
      const d = snap.dirs[i];
      const obj = {
        rel: d.rel,
        key: d.key,
        depth: d.depth,
        blockDepth: d.blockDepth,
        name: d.name,
        parent: d.parentIdx >= 0 ? dirObjs[d.parentIdx] : null,
        mark: null
      };
      dirObjs[i] = obj;
      this.dirs.set(d.key, obj);
    }
    this.gitPointerDirs = new Set(snap.gitPointerDirs);

    const N = snap.rels.length;
    const recs = new Array(N);
    const contentSab = snap.contentSab;
    const KLASS_NAMES = ["unread", "text", "opaque", "lossy", "foreign", "oversize"];
    for (let i = 0; i < N; i++) {
      const rel = snap.rels[i];
      const key = rel.toLowerCase();
      const slash = rel.lastIndexOf("/");
      const name = slash === -1 ? rel : rel.slice(slash + 1);
      const dot = name.lastIndexOf(".");
      const relWin = slash === -1 ? rel : rel.split("/").join(path.sep);
      const abs = this.rootPrefix + relWin;
      const dir = dirObjs[snap.dirIndices[i]];
      const klass = KLASS_NAMES[snap.klasses[i]] ?? "unread";
      const fl = snap.flags[i];
      const mtimeNs = snap.mtimeNs[i];
      const bLen = snap.bufLens[i];
      const tLen = snap.tableLens[i];
      const blLen = snap.bloomLens[i];
      const hasBuf = klass !== "unread" && klass !== "oversize";
      const buf = hasBuf ? Buffer.from(contentSab, snap.bufOffsets[i], bLen) : null;
      const table =
        tLen > 0
          ? {
              starts: snap.tableSlab.subarray(snap.tableOffsets[i], snap.tableOffsets[i] + tLen),
              count: tLen - 1,
              unit: "bytes"
            }
          : null;
      const bloom = blLen > 0 ? snap.bloomSlab.subarray(snap.bloomOffsets[i], snap.bloomOffsets[i] + blLen) : null;
      const rec = {
        rel,
        key,
        name,
        dir,
        abs,
        ext: dot > 0 ? name.slice(dot) : "",
        size: snap.sizes[i],
        mtimeNs,
        mtimeMs: Number(mtimeNs / 1000000000n) * 1e3 + Number(mtimeNs % 1000000000n) / 1e6,
        ino: BigInt.asUintN(64, snap.inos[i]),
        klass,
        buf,
        table,
        bomLen: (fl & 16) !== 0 ? 3 : 0,
        ascii: (fl & 1) !== 0,
        nulEarly: (fl & 2) !== 0,
        scanOnly: false,
        bloom,
        foldHazard: (fl & 8) !== 0,
        slot: -1,
        postCount: 0,
        alive: true,
        rank: 0,
        contentGen: 1,
        sens: undefined,
        ignoreGen: -1,
        ignored: false,
        maskLo: 0,
        maskHi: 0,
        memo: null,
        mark: null
      };
      recs[i] = rec;
      this.files.set(key, rec);
      if (hasBuf) this.indexedBytes += bLen;
      if (klass === "foreign") this.foreignFiles += 1;
      if (rec.foldHazard) this.foldHazardFiles += 1;
      if (klass === "foreign" || klass === "opaque" || klass === "lossy" || klass === "unread") {
        this.nonText.add(rec);
      }
      if (snap.racyMask[i] !== 0) {
        this.dirty.set(relWin, ++this.dirtyGen);
      }
    }

    this.resetTokenIndex();
    this.tokensReady = false;
    this.orderDirty = true;
    return recs;
  }

  mountStage2Tokens(msg, stage1Recs, expectedBuild) {
    if (this.state !== "live" || this.stats.builds !== expectedBuild) {
      this.terminateWorker();
      return;
    }

    this.tokenId = new Map();
    this.tokens = [];
    this.tokensLower = [];
    this.posts = [];
    this.tri = new Map();

    const { tokenBytes, tokenLowerBytes } = msg;
    this.flatStage2 = {
      tokenBuf: Buffer.from(tokenBytes.buffer, tokenBytes.byteOffset, tokenBytes.byteLength),
      tokenLowerBuf: Buffer.from(tokenLowerBytes.buffer, tokenLowerBytes.byteOffset, tokenLowerBytes.byteLength),
      tokenOffsets: msg.tokenOffsets,
      postOffsets: msg.postOffsets,
      postData: msg.postData,
      triHashKeys: msg.triHashKeys,
      triHashOff: msg.triHashOff,
      triHashLen: msg.triHashLen,
      triData: msg.triData,
      triMask: msg.triHashKeys.length - 1,
      twoCharIds: msg.twoCharIds,
      tokenCount: msg.tokenCount
    };

    const S = msg.slotFileIndices.length;
    this.slots = new Array(S);
    this.livePosts = 0;
    this.deadPosts = 0;
    for (let s = 0; s < S; s++) {
      const fi = msg.slotFileIndices[s];
      const rec = stage1Recs[fi];
      const postCount = msg.postCounts[fi];
      if (!rec.alive || rec.contentGen !== 1 || rec.klass !== "text") {
        this.slots[s] = null;
        this.deadPosts += postCount;
        rec.slot = -1;
        rec.postCount = 0;
      } else {
        this.slots[s] = rec;
        rec.slot = s;
        rec.postCount = postCount;
        this.livePosts += postCount;
        if (msg.scanOnlyMask[fi] === 1) {
          rec.scanOnly = true;
          this.scanOnly.add(rec);
        }
      }
    }

    const needReindex = [];
    for (const rec of this.files.values()) {
      if (rec.alive && rec.klass === "text" && rec.slot === -1 && !rec.scanOnly) {
        needReindex.push(rec);
      }
    }
    if (needReindex.length > 0) {
      this.ensureMutableTokenIndex();
      for (let i = 0; i < needReindex.length; i++) {
        this.indexTokens(needReindex[i]);
      }
    }

    this.tokensReady = true;
    this.terminateWorker();
  }

  ensureMutableTokenIndex() {
    const flat = this.flatStage2;
    if (!flat) return;
    this.flatStage2 = null;
    const {
      tokenBuf,
      tokenLowerBuf,
      tokenOffsets,
      postOffsets,
      postData,
      triHashKeys,
      triHashOff,
      triHashLen,
      triData,
      tokenCount: T
    } = flat;

    const tokenId = new Map();
    const tokens = new Array(T);
    const tokensLower = new Array(T);
    const posts = new Array(T);
    for (let id = 0; id < T; id++) {
      const tStart = tokenOffsets[id];
      const tEnd = tokenOffsets[id + 1];
      const tok = tokenBuf.latin1Slice(tStart, tEnd);
      const low = tokenLowerBuf.latin1Slice(tStart, tEnd);
      tokenId.set(tok, id);
      tokens[id] = tok;
      tokensLower[id] = low;
      posts[id] = postData.subarray(postOffsets[id], postOffsets[id + 1]);
    }

    const tri = new Map();
    for (let slot = 0; slot < triHashKeys.length; slot++) {
      const key = triHashKeys[slot];
      if (key === 0xffffffff) continue;
      const off = triHashOff[slot];
      tri.set(key, triData.subarray(off, off + triHashLen[slot]));
    }

    this.tokenId = tokenId;
    this.tokens = tokens;
    this.tokensLower = tokensLower;
    this.posts = posts;
    this.tri = tri;
  }

  triIds(key) {
    const flat = this.flatStage2;
    if (!flat) return this.tri.get(key);
    if (key < 0 || key > 0x00ffffff) return undefined;
    const { triHashKeys, triHashOff, triHashLen, triData, triMask } = flat;
    let slot = (Math.imul(key, 2654435761) >>> 0) & triMask;
    for (;;) {
      const k = triHashKeys[slot];
      if (k === key) {
        const off = triHashOff[slot];
        return triData.subarray(off, off + triHashLen[slot]);
      }
      if (k === 0xffffffff) return undefined;
      slot = (slot + 1) & triMask;
    }
  }

  tokenIdOf(token) {
    const flat = this.flatStage2;
    if (!flat) return this.tokenId.get(token);
    const len = token.length;
    if (len < 2) return undefined;
    if (len === 2) {
      const c0 = token.charCodeAt(0);
      const c1 = token.charCodeAt(1);
      if (c0 >= 128 || c1 >= 128) return undefined;
      const id = flat.twoCharIds[(c0 << 7) | c1];
      return id === -1 ? undefined : id;
    }
    for (let i = 0; i < len; i++) {
      if (token.charCodeAt(i) >= 128) return undefined;
    }
    const lower = token.toLowerCase();
    let best = null;
    for (let j = 0; j + 3 <= len; j++) {
      const list = this.triIds((lower.charCodeAt(j) << 16) | (lower.charCodeAt(j + 1) << 8) | lower.charCodeAt(j + 2));
      if (!list) return undefined;
      if (!best || list.length < best.length) best = list;
    }
    const { tokenBuf, tokenOffsets } = flat;
    for (let i = 0; i < best.length; i++) {
      const id = best[i];
      const off = tokenOffsets[id];
      if (tokenOffsets[id + 1] - off !== len) continue;
      let match = true;
      for (let k = 0; k < len; k++) {
        if (tokenBuf[off + k] !== token.charCodeAt(k)) {
          match = false;
          break;
        }
      }
      if (match) return id;
    }
    return undefined;
  }

  tokenText(id) {
    const flat = this.flatStage2;
    if (!flat) return this.tokens[id];
    return flat.tokenBuf.latin1Slice(flat.tokenOffsets[id], flat.tokenOffsets[id + 1]);
  }

  tokenLowerText(id) {
    const flat = this.flatStage2;
    if (!flat) return this.tokensLower[id];
    return flat.tokenLowerBuf.latin1Slice(flat.tokenOffsets[id], flat.tokenOffsets[id + 1]);
  }

  matchTokenBytes(id, needleBytes, ignoreCase, closedLeft, closedRight) {
    const flat = this.flatStage2;
    if (!flat) return false;
    const mode = closedLeft ? (closedRight ? 0 : 1) : (closedRight ? 2 : 3);
    const bytes = ignoreCase ? flat.tokenLowerBuf : flat.tokenBuf;
    return matchBytesSpan(bytes, flat.tokenOffsets[id], flat.tokenOffsets[id + 1], needleBytes, needleBytes.length, mode);
  }

  postsOf(id) {
    const flat = this.flatStage2;
    if (!flat) return this.posts[id];
    return flat.postData.subarray(flat.postOffsets[id], flat.postOffsets[id + 1]);
  }

  async reindexAll() {
    this.resetTokenIndex();
    let sliceStart = Date.now();
    for (const rec of this.files.values()) {
      rec.slot = -1;
      rec.postCount = 0;
      if (rec.klass === "text") this.indexTokens(rec);
      if (Date.now() - sliceStart >= BOUNDS.sliceMs) {
        await this.pause();
        sliceStart = Date.now();
        if (this.state === "dead") return;
      }
    }
  }

  async scanTree() {
    const scanMark = {};
    const racyAfterNs = BigInt(Date.now() - 2000) * 1000000n;
    let rootDir = this.dirs.get("");
    if (!rootDir) {
      rootDir = { rel: "", key: "", depth: 0, blockDepth: 0, mark: scanMark };
      this.dirs.set("", rootDir);
    }
    rootDir.mark = scanMark;
    this.gitPointerDirs = new Set();
    const stack = [rootDir];
    const toLoad = [];
    const budget = { bytes: 0 };
    let sliceStart = Date.now();

    // Pass 1: metadata-only walk (readdir + lstat) to fail fast on over-budget workspaces
    // before reading any file content or allocating buffers.
    while (stack.length > 0) {
      const dir = stack.pop();
      const absDir = dir.rel ? this.rootPrefix + dir.rel.split("/").join(path.sep) : this.root;
      let entries;
      try {
        entries = fs.readdirSync(absDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (let ei = 0; ei < entries.length; ei++) {
        const entry = entries[ei];
        const name = entry.name;
        const isDir = entry.isDirectory();
        if (name.charCodeAt(0) === 46 && !(isDir && name === ".agents")) {
          if (name === ".git" && !isDir) this.gitPointerDirs.add(absDir);
          continue;
        }
        const rel = dir.rel ? `${dir.rel}/${name}` : name;
        const key = rel.toLowerCase();
        if (isDir) {
          if (PRUNED.has(name)) continue;
          let child = this.dirs.get(key);
          if (child && child.rel !== rel) {
            if (child.mark === scanMark) return void this.die("paths differ only by case") ?? false;
            this.removeDirTree(key);
            child = undefined;
          }
          if (!child) {
            if (this.dirs.size >= BOUNDS.maxDirs) return void this.die("too many directories") ?? false;
            child = this.makeDir(rel, key, dir, name);
            this.dirs.set(key, child);
          }
          if (this.files.has(key)) this.removeFile(this.files.get(key));
          child.mark = scanMark;
          stack.push(child);
        } else if (entry.isFile()) {
          let rec = this.files.get(key);
          if (rec && rec.rel !== rel) {
            if (rec.mark === scanMark) return void this.die("paths differ only by case") ?? false;
            this.removeFile(rec);
            rec = undefined;
          }
          const abs = absDir + path.sep + name;
          const st = fs.lstatSync(abs, { bigint: true, throwIfNoEntry: false });
          if (!st || !st.isFile()) {
            if (rec) this.removeFile(rec);
            continue;
          }
          const fileSize = Number(st.size);
          if (fileSize <= BOUNDS.maxFileBytes) {
            budget.bytes += fileSize;
            if (budget.bytes > BOUNDS.maxIndexedBytes) {
              return void this.die("workspace content exceeds the index budget") ?? false;
            }
          }
          if (rec) {
            const unchanged =
              rec.mtimeNs === st.mtimeNs && rec.ino === st.ino && rec.size === fileSize && st.mtimeNs < racyAfterNs;
            if (!unchanged) toLoad.push([rec, st]);
          } else {
            if (this.files.size >= BOUNDS.maxFiles) return void this.die("too many files") ?? false;
            rec = this.makeFile(rel, key, dir, name, abs);
            this.files.set(key, rec);
            this.orderDirty = true;
            toLoad.push([rec, st]);
          }
          rec.mark = scanMark;
        }
        if ((ei & 63) === 63 && Date.now() - sliceStart >= BOUNDS.sliceMs) {
          await this.pause();
          sliceStart = Date.now();
          if (this.state === "dead") return false;
        }
      }
      if (Date.now() - sliceStart >= BOUNDS.sliceMs) {
        await this.pause();
        sliceStart = Date.now();
        if (this.state === "dead") return false;
      }
    }

    // Drop vanished files/dirs before reading new content so freed bytes are reclaimed first.
    for (const rec of [...this.files.values()]) {
      if (rec.mark !== scanMark) this.removeFile(rec);
    }
    for (const [key, dir] of [...this.dirs]) {
      if (dir.mark !== scanMark) this.dirs.delete(key);
    }

    // Pass 2: per-file content load and token indexing with <= sliceMs event-loop slices.
    for (let i = 0; i < toLoad.length; i++) {
      const [rec, st] = toLoad[i];
      if (!rec.alive) continue;
      this.loadFile(rec, st);
      if (this.state === "dead") return false;
      if (Date.now() - sliceStart >= BOUNDS.sliceMs) {
        await this.pause();
        sliceStart = Date.now();
        if (this.state === "dead") return false;
      }
    }
    return true;
  }

  /** Reads one directory synchronously (used by drain() for newly appeared subtrees). */
  scanDir(dir, stack, scanMark, racyAfterNs) {
    const absDir = dir.rel ? this.rootPrefix + dir.rel.split("/").join(path.sep) : this.root;
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return true;
    }
    for (const entry of entries) {
      const name = entry.name;
      const isDir = entry.isDirectory();
      if (name.charCodeAt(0) === 46 && !(isDir && name === ".agents")) {
        if (name === ".git" && !isDir) this.gitPointerDirs.add(absDir);
        continue;
      }
      const rel = dir.rel ? `${dir.rel}/${name}` : name;
      const key = rel.toLowerCase();
      if (isDir) {
        if (PRUNED.has(name)) continue;
        let child = this.dirs.get(key);
        if (child && child.rel !== rel) {
          if (child.mark === scanMark) return void this.die("paths differ only by case") ?? false;
          this.removeDirTree(key);
          child = undefined;
        }
        if (!child) {
          if (this.dirs.size >= BOUNDS.maxDirs) return void this.die("too many directories") ?? false;
          child = this.makeDir(rel, key, dir, name);
          this.dirs.set(key, child);
        }
        if (this.files.has(key)) this.removeFile(this.files.get(key));
        child.mark = scanMark;
        stack.push(child);
      } else if (entry.isFile()) {
        let rec = this.files.get(key);
        if (rec && rec.rel !== rel) {
          if (rec.mark === scanMark) return void this.die("paths differ only by case") ?? false;
          this.removeFile(rec);
          rec = undefined;
        }
        const abs = absDir + path.sep + name;
        const st = fs.lstatSync(abs, { bigint: true, throwIfNoEntry: false });
        if (!st || !st.isFile()) {
          if (rec) this.removeFile(rec);
          continue;
        }
        if (rec) {
          const unchanged =
            rec.mtimeNs === st.mtimeNs && rec.ino === st.ino && rec.size === Number(st.size) && st.mtimeNs < racyAfterNs;
          if (!unchanged) this.loadFile(rec, st);
        } else {
          if (this.files.size >= BOUNDS.maxFiles) return void this.die("too many files") ?? false;
          rec = this.makeFile(rel, key, dir, name, abs);
          this.files.set(key, rec);
          this.orderDirty = true;
          this.loadFile(rec, st);
        }
        if (this.state === "dead") return false;
        rec.mark = scanMark;
      }
    }
    return true;
  }

  makeDir(rel, key, parent, name) {
    return {
      rel,
      key,
      depth: parent.depth + 1,
      // Depth of the deepest path component that the Node walker refuses to enter, 0 when none.
      blockDepth: this.walkIgnoreDirs.has(name) ? parent.depth + 1 : parent.blockDepth,
      name,
      parent,
      mark: null
    };
  }

  makeFile(rel, key, dir, name, abs) {
    const dot = name.lastIndexOf(".");
    return {
      rel,
      key,
      name,
      dir,
      abs,
      ext: dot > 0 ? name.slice(dot) : "",
      size: 0,
      mtimeNs: 0n,
      mtimeMs: 0,
      ino: 0n,
      /** "text" | "opaque" | "lossy" | "foreign" | "oversize" | "unread" */
      klass: "unread",
      buf: null,
      table: null,
      bomLen: 0,
      ascii: true,
      nulEarly: false,
      scanOnly: false,
      bloom: null,
      foldHazard: false,
      slot: -1,
      postCount: 0,
      alive: true,
      rank: 0,
      contentGen: 0,
      sens: undefined,
      ignoreGen: -1,
      ignored: false,
      maskLo: 0,
      maskHi: 0,
      memo: null,
      mark: null
    };
  }

  /** (Re)reads one file and replaces everything derived from its previous content. */
  loadFile(rec, st) {
    const wasOversize = rec.klass === "oversize";
    const hadContent = rec.klass !== "unread";
    this.dropContent(rec);
    rec.size = Number(st.size);
    rec.mtimeNs = st.mtimeNs;
    // The same arithmetic fs.stat uses for its mtimeMs, so the stamp compares equal to one taken by path.
    rec.mtimeMs = Number(st.mtimeNs / 1000000000n) * 1e3 + Number(st.mtimeNs % 1000000000n) / 1e6;
    rec.ino = st.ino;
    rec.contentGen += 1;
    if (rec.size > BOUNDS.maxFileBytes) {
      rec.klass = "oversize";
    } else {
      let buf;
      try {
        buf = fs.readFileSync(rec.abs);
      } catch {
        buf = null;
      }
      if (!buf) {
        rec.klass = "unread";
        this.nonText.add(rec);
        this.dirty.set(rec.abs.slice(this.rootPrefix.length), ++this.dirtyGen);
        return;
      }
      if (buf.length > BOUNDS.maxFileBytes) {
        rec.klass = "oversize";
        rec.size = buf.length;
      } else {
        // The stamp was taken before the read; a write in between changes the length or sends an event.
        if (buf.length !== rec.size) this.dirty.set(rec.abs.slice(this.rootPrefix.length), ++this.dirtyGen);
        this.classify(rec, buf);
      }
    }
    if (hadContent && wasOversize !== (rec.klass === "oversize")) this.rgGen += 1;
    if (this.indexedBytes > BOUNDS.maxIndexedBytes) this.die("workspace content exceeds the index budget");
  }

  classify(rec, buf) {
    rec.buf = buf;
    this.indexedBytes += buf.length;
    const firstNul = buf.indexOf(0);
    rec.nulEarly = firstNul !== -1 && firstNul < 8192;
    if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) {
      rec.klass = "foreign";
      this.foreignFiles += 1;
      this.nonText.add(rec);
      return;
    }
    rec.ascii = firstNul === -1 && isAscii(buf);
    if (firstNul !== -1 || (!rec.ascii && !isUtf8(buf))) {
      rec.klass = firstNul !== -1 ? "opaque" : "lossy";
      rec.bloom = buildTrigramBloom(buf);
      this.nonText.add(rec);
      return;
    }
    rec.klass = "text";
    rec.bomLen = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? 3 : 0;
    rec.table = buildLineTable(buf);
    if (!rec.ascii && (buf.includes(KELVIN) || buf.includes(LONG_S))) {
      rec.foldHazard = true;
      this.foldHazardFiles += 1;
    }
    if (this.tokensReady) this.indexTokens(rec);
  }

  dropContent(rec) {
    if (rec.buf) this.indexedBytes -= rec.buf.length;
    if (rec.klass === "foreign") this.foreignFiles -= 1;
    if (rec.foldHazard) this.foldHazardFiles -= 1;
    if (rec.slot !== -1) {
      this.slots[rec.slot] = null;
      this.deadPosts += rec.postCount;
      this.livePosts -= rec.postCount;
    }
    this.nonText.delete(rec);
    this.scanOnly.delete(rec);
    rec.bloom = null;
    rec.buf = null;
    rec.table = null;
    rec.bomLen = 0;
    rec.ascii = true;
    rec.nulEarly = false;
    rec.scanOnly = false;
    rec.foldHazard = false;
    rec.slot = -1;
    rec.postCount = 0;
    rec.memo = null;
  }

  // Tokens are maximal runs of [A-Za-z0-9_] bytes, two bytes or longer. Each token keeps the
  // lines it occurs on; trigrams over the distinct tokens answer "which tokens contain this run".
  indexTokens(rec) {
    if (this.flatStage2) this.ensureMutableTokenIndex();
    const buf = rec.buf;
    const n = buf.length;
    const slot = this.slots.length;
    this.slots.push(rec);
    rec.slot = slot;
    const base = slot * LINE_BITS;
    const { tokenId, posts } = this;
    let line = 1;
    let added = 0;
    let i = 0;
    while (i < n) {
      const c = buf[i];
      if (WORD[c] === 0) {
        if (c === 10) line += 1;
        i += 1;
        continue;
      }
      const start = i;
      i += 1;
      while (i < n && WORD[buf[i]] === 1) i += 1;
      const len = i - start;
      if (len < 2) continue;
      if (len > BOUNDS.maxTokenBytes) {
        // Too long to index; queries scan this file's bytes instead of trusting its postings.
        rec.scanOnly = true;
        this.scanOnly.add(rec);
        continue;
      }
      const token = buf.latin1Slice(start, i);
      let id = tokenId.get(token);
      if (id === undefined) id = this.addToken(token);
      let list = posts[id];
      if (!Array.isArray(list)) {
        list = Array.from(list);
        posts[id] = list;
      }
      const packed = base + line;
      if (list[list.length - 1] !== packed) {
        list.push(packed);
        added += 1;
      }
    }
    rec.postCount = added;
    this.livePosts += added;
  }

  addToken(token) {
    if (this.flatStage2) this.ensureMutableTokenIndex();
    const id = this.tokens.length;
    const lower = token.toLowerCase();
    this.tokenId.set(token, id);
    this.tokens.push(token);
    this.tokensLower.push(lower);
    this.posts.push([]);
    const tri = this.tri;
    for (let j = 0; j + 3 <= lower.length; j++) {
      const key = (lower.charCodeAt(j) << 16) | (lower.charCodeAt(j + 1) << 8) | lower.charCodeAt(j + 2);
      let list = tri.get(key);
      if (list === undefined) tri.set(key, [id]);
      else {
        if (!Array.isArray(list)) {
          list = Array.from(list);
          tri.set(key, list);
        }
        if (list[list.length - 1] !== id) list.push(id);
      }
    }
    return id;
  }

  removeFile(rec) {
    if (this.files.get(rec.key) !== rec) return;
    this.files.delete(rec.key);
    this.dropContent(rec);
    rec.alive = false;
    this.orderDirty = true;
  }

  removeDirTree(key) {
    const prefix = key ? `${key}/` : "";
    for (const dirKey of [...this.dirs.keys()]) {
      if (dirKey === key || dirKey.startsWith(prefix)) {
        if (dirKey !== "") this.dirs.delete(dirKey);
      }
    }
    for (const rec of [...this.files.values()]) {
      if (rec.key.startsWith(prefix)) this.removeFile(rec);
    }
    // Ignore files inside the directory disappear without an event of their own.
    this.rgGen += 1;
  }

  // ---------------------------------------------------------------- drain

  /** Applies every recorded change. Runs synchronously, so nothing can be recorded meanwhile. */
  drain() {
    const upto = this.dirtyGen;
    for (const [name, gen] of [...this.dirty]) {
      if (gen > upto) continue;
      this.applyDirty(name, 0);
      if (this.state === "dead" || this.overflow) return;
      // Clear only what was recorded before this pass looked at the path.
      if (this.dirty.get(name) === gen) this.dirty.delete(name);
      this.stats.drained += 1;
    }
  }

  applyDirty(name, depth) {
    if (depth > 40) {
      this.overflow = true;
      return;
    }
    const segs = name.split(path.sep);
    const last = segs[segs.length - 1];
    if (!last) return;
    const lastLower = last.toLowerCase();
    for (let i = 0; i < segs.length - 1; i++) {
      const seg = segs[i];
      if (seg.toLowerCase() === ".git") {
        if (lastLower === "exclude" || lastLower === "info" || lastLower === "commondir") {
          this.rgGen += 1;
          this.controlDirty = true;
        }
        return;
      }
      if (PRUNED.has(seg)) return;
      if (seg.charCodeAt(0) === 46 && seg !== ".agents") return;
    }
    if (lastLower === ".git") {
      this.rgGen += 1;
      this.controlDirty = true;
      return;
    }
    if (RG_IGNORE_NAMES.has(lastLower)) {
      this.rgGen += 1;
      return;
    }
    if (segs.length === 1 && lastLower === ANTIGRAVITY_IGNORE) {
      this.loadIgnore();
      this.rgGen += 1;
      return;
    }
    const rel = segs.join("/");
    const key = rel.toLowerCase();
    const abs = this.rootPrefix + name;
    const st = fs.lstatSync(abs, { bigint: true, throwIfNoEntry: false });
    const isDir = Boolean(st && st.isDirectory() && !st.isSymbolicLink());
    const isFile = Boolean(st && st.isFile());
    if (!isDir && !isFile) {
      this.removePath(key);
      return;
    }
    if (last.charCodeAt(0) === 46 && !(isDir && last === ".agents")) {
      this.removePath(key);
      return;
    }
    if (isDir && PRUNED.has(last)) {
      this.removePath(key);
      return;
    }
    const known = isDir ? this.dirs.get(key) : this.files.get(key);
    if (known && known.rel === rel) {
      if (isFile) this.loadFile(known, st);
      return;
    }
    // New entry, or a name that differs from the record: take the spelling the disk reports.
    let real;
    try {
      real = fs.realpathSync.native(abs);
    } catch {
      this.removePath(key);
      return;
    }
    if (!real.toLowerCase().startsWith(this.rootPrefixLower)) {
      // Reached through a link that leaves the tree; the walkers skip such entries too.
      this.removePath(key);
      return;
    }
    const realName = real.slice(this.rootPrefix.length);
    if (realName !== name) {
      if (realName.toLowerCase() !== name.toLowerCase()) this.removePath(key);
      this.applyDirty(realName, depth + 1);
      return;
    }
    this.removePath(key);
    const parentName = segs.slice(0, -1).join(path.sep);
    const parentKey = segs.slice(0, -1).join("/").toLowerCase();
    let parent = this.dirs.get(parentKey);
    if (!parent || parent.rel !== segs.slice(0, -1).join("/")) {
      // The parent is new as well; adding it brings this entry along.
      this.applyDirty(parentName, depth + 1);
      return;
    }
    this.rgGen += 1;
    this.orderDirty = true;
    if (isFile) {
      if (this.files.size >= BOUNDS.maxFiles) return void this.die("too many files");
      const rec = this.makeFile(rel, key, parent, last, abs);
      this.files.set(key, rec);
      this.loadFile(rec, st);
      return;
    }
    if (this.dirs.size >= BOUNDS.maxDirs) return void this.die("too many directories");
    const dir = this.makeDir(rel, key, parent, last);
    this.dirs.set(key, dir);
    const stack = [dir];
    const mark = {};
    while (stack.length > 0) {
      if (!this.scanDir(stack.pop(), stack, mark, 0n)) return;
    }
  }

  removePath(key) {
    const rec = this.files.get(key);
    if (rec) this.removeFile(rec);
    if (key && this.dirs.has(key)) this.removeDirTree(key);
  }

  // ---------------------------------------------------------------- ordering

  rebuildOrder() {
    const ordered = [...this.files.values()].sort(compareRel);
    const extBuckets = new Map();
    let pathBytes = 0;
    for (let i = 0; i < ordered.length; i++) {
      const rec = ordered[i];
      rec.rank = i;
      pathBytes += rec.abs.length + 16;
      let bucket = extBuckets.get(rec.ext);
      if (!bucket) extBuckets.set(rec.ext, (bucket = []));
      bucket.push(rec);
    }
    this.ordered = ordered;
    this.extBuckets = extBuckets;
    this.pathBytes = pathBytes;
    this.orderDirty = false;
    this.orderGen += 1;
  }

  /** Records under one directory, in path order. */
  rangeOf(dir) {
    if (!dir.rel) return this.ordered;
    const prefix = `${dir.rel}/`;
    const list = this.ordered;
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (list[mid].rel < prefix) lo = mid + 1;
      else hi = mid;
    }
    let end = lo;
    while (end < list.length && list[end].rel.startsWith(prefix)) end += 1;
    return list.slice(lo, end);
  }

  // ---------------------------------------------------------------- .antigravityignore

  loadIgnore() {
    this.ignoreGen += 1;
    this.ignore = NOOP_IGNORE;
    const ignorePath = path.join(path.resolve(this.root), ANTIGRAVITY_IGNORE);
    try {
      const st = fs.statSync(ignorePath);
      if (!st.isFile() || st.size <= 0 || st.size > MAX_ANTIGRAVITY_IGNORE_BYTES) return;
      this.ignore = parseAntigravityIgnoreContent(fs.readFileSync(ignorePath, "utf8"), {
        caseInsensitive: process.platform === "win32",
        ignoreFilePath: ignorePath,
        fingerprint: `${st.mtimeMs}:${st.size}`
      });
    } catch {
      this.ignore = NOOP_IGNORE;
    }
  }

  isIgnored(rec) {
    if (rec.ignoreGen !== this.ignoreGen) {
      rec.ignoreGen = this.ignoreGen;
      rec.ignored = this.ignore.hasRules ? this.ignore.isIgnored(rec.rel, false) : false;
    }
    return rec.ignored;
  }

  // ---------------------------------------------------------------- ripgrep file sets

  /** Cache key and file-selection arguments of the ripgrep scope a search uses. */
  scopeSpec(searchRootAbs, typeGlobs, glob) {
    const ignoreFilePath = this.ignore.hasRules && this.ignore.ignoreFilePath ? this.ignore.ignoreFilePath : null;
    return {
      key: JSON.stringify([searchRootAbs, ignoreFilePath, typeGlobs ?? null, glob ?? null]),
      args: rgSelectionArgs({
        ignoreFilePath,
        typeGlobs,
        glob,
        searchRootPosix: searchRootAbs.split(path.sep).join("/")
      })
    };
  }

  /**
   * Files ripgrep would search for one scope, or null while that is not known.
   * A set is good for one generation; anything that can change ripgrep's selection starts a new one.
   * @returns {Set<object> | null}
   */
  rgScope(key, args, searchRootAbs) {
    if (!this.rgTrusted || this.foreignFiles > 0) return null;
    const have = this.rgScopes.get(key);
    if (have && have.gen === this.rgGen) {
      if (have.state !== "ready") return null;
      this.rgScopes.delete(key);
      this.rgScopes.set(key, have);
      return have.members;
    }
    if (this.rgScopes.size >= BOUNDS.maxRgScopes && !have) {
      this.rgScopes.delete(this.rgScopes.keys().next().value);
    }
    const scope = { gen: this.rgGen, state: "pending", members: null, done: null };
    this.rgScopes.set(key, scope);
    const dataReady = this._buildDataReady;
    const listPromise = dataReady
      ? Promise.all([this.listRgFiles(args, searchRootAbs), dataReady]).then(([paths]) => paths)
      : this.listRgFiles(args, searchRootAbs);
    scope.done = listPromise.then((paths) => {
      if (this.rgScopes.get(key) !== scope) return;
      if (!paths || scope.gen !== this.rgGen || !this.rgTrusted || this.foreignFiles > 0) {
        scope.state = "failed";
        return;
      }
      const members = new Set();
      for (const p of paths) {
        const lower = p.toLowerCase();
        const rec = lower.startsWith(this.rootPrefixLower)
          ? this.files.get(lower.slice(this.rootPrefix.length).split(path.sep).join("/"))
          : undefined;
        if (!rec) {
          // ripgrep sees a file the index does not hold: not provable, stay with ripgrep.
          scope.state = "failed";
          return;
        }
        members.add(rec);
      }
      scope.members = members;
      scope.state = "ready";
    });
    return null;
  }

  listRgFiles(args, searchRootAbs) {
    return new Promise((resolve) => {
      let child;
      try {
        child = spawn("rg", [...args, "--files", "--null", "--", searchRootAbs], {
          cwd: this.root,
          windowsHide: true,
          stdio: ["ignore", "pipe", "ignore"]
        });
      } catch {
        resolve(null);
        return;
      }
      const chunks = [];
      let bytes = 0;
      let settled = false;
      this.activeChildren.add(child);
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.activeChildren.delete(child);
        resolve(value);
      };
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {}
        finish(null);
      }, BOUNDS.rgTimeoutMs);
      timer.unref();
      child.unref();
      child.stdout.unref?.();
      child.stdout.on("data", (chunk) => {
        bytes += chunk.length;
        if (bytes > BOUNDS.rgListBytes) {
          try {
            child.kill();
          } catch {}
          finish(null);
          return;
        }
        chunks.push(chunk);
      });
      child.on("error", () => finish(null));
      child.on("close", (code) => {
        if (code !== 0 && code !== 1) return finish(null);
        const out = Buffer.concat(chunks).toString("utf8");
        finish(out ? out.split("\0").filter(Boolean) : []);
      });
    });
  }

  // Ignore rules that live outside the watched tree: parent directories, the git directory of a
  // worktree, and git's global excludes. Any change there starts a new ripgrep generation.
  armControlWatchers() {
    for (const w of this.controlWatchers) {
      try {
        w.close();
      } catch {}
    }
    this.controlWatchers = [];
    this.controlFileStats = [];
    this.controlDirty = false;
    if (this.controlErrors > 3) {
      // A watcher that keeps failing cannot vouch for ripgrep's ignore rules.
      this.rgTrusted = false;
      return;
    }
    let trusted = true;
    const bump = () => {
      this.eventSeq += 1;
      this.rgGen += 1;
      this.controlDirty = true;
    };
    const failed = () => {
      this.controlErrors += 1;
      bump();
    };
    const watchDir = (dir, names) => {
      try {
        const w = fs.watch(dir, { persistent: false }, (_eventType, filename) => {
          const name = filename === null || filename === undefined ? null : String(filename);
          if (name !== null && (name.charCodeAt(1) === 58 || name.startsWith("\\\\"))) {
            // The watched directory itself was removed; see onRootEvent for why the watch must close.
            try {
              w.close();
            } catch {}
            bump();
          } else if (name === null || names.has(name.toLowerCase())) {
            bump();
          }
        });
        w.on("error", failed);
        w.unref();
        this.controlWatchers.push(w);
      } catch (err) {
        if (err?.code !== "ENOENT" && err?.code !== "ENOTDIR") trusted = false;
      }
    };
    const watchGitDir = (gitDir) => {
      watchDir(gitDir, new Set(["info", "commondir"]));
      watchDir(path.join(gitDir, "info"), new Set(["exclude"]));
      try {
        const common = fs.readFileSync(path.join(gitDir, "commondir"), "utf8").trim();
        if (common) {
          const commonDir = path.resolve(gitDir, common);
          watchDir(commonDir, new Set(["info"]));
          watchDir(path.join(commonDir, "info"), new Set(["exclude"]));
        }
      } catch {}
    };
    const followGitPointer = (dir) => {
      const dotGit = path.join(dir, ".git");
      const st = fs.statSync(dotGit, { throwIfNoEntry: false });
      if (!st) return;
      if (st.isDirectory()) {
        if (!dotGit.toLowerCase().startsWith(this.rootPrefixLower)) watchGitDir(dotGit);
        return;
      }
      try {
        const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, "utf8"));
        if (m) watchGitDir(path.resolve(dir, m[1]));
        else trusted = false;
      } catch {
        trusted = false;
      }
    };
    try {
      const parentNames = new Set([...RG_IGNORE_NAMES, ".git"]);
      followGitPointer(this.root);
      for (let dir = path.dirname(this.root), prev = this.root; dir !== prev; prev = dir, dir = path.dirname(dir)) {
        watchDir(dir, parentNames);
        followGitPointer(dir);
      }
      for (const dir of this.gitPointerDirs) followGitPointer(dir);
      const home = os.homedir();
      const configHome = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
      const snapStat = (filePath) => {
        const st = fs.statSync(filePath, { throwIfNoEntry: false });
        return st ? `${st.size}:${st.mtimeMs}` : "ENOENT";
      };
      watchDir(home, new Set([".gitconfig", ".config"]));
      watchDir(configHome, new Set(["git"]));
      watchDir(path.join(configHome, "git"), new Set(["config", "ignore"]));
      const trackedControlFiles = [path.join(home, ".gitconfig"), path.join(configHome, "git", "config")];
      for (const configFile of trackedControlFiles) {
        this.controlFileStats.push([configFile, snapStat(configFile)]);
        let text;
        try {
          text = fs.readFileSync(configFile, "utf8");
        } catch {
          continue;
        }
        const m = /^[ \t]*excludesfile[ \t]*=[ \t]*"?[ \t]*(\S+?)[ \t]*"?[ \t]*$/im.exec(text);
        if (!m) continue;
        const target = m[1].startsWith("~/") ? path.join(home, m[1].slice(2)) : path.resolve(m[1]);
        this.controlFileStats.push([target, snapStat(target)]);
        const targetDir = path.dirname(target);
        if (!fs.statSync(targetDir, { throwIfNoEntry: false })) trusted = false;
        else watchDir(targetDir, new Set([path.basename(target).toLowerCase()]));
      }
    } catch {
      trusted = false;
    }
    this.rgTrusted = trusted;
  }

  /** Detect immediate external changes to global git config / excludesfile before fs.watch delivers. */
  checkControlFileStats() {
    const entries = this.controlFileStats;
    if (!entries || entries.length === 0) return false;
    for (let i = 0; i < entries.length; i++) {
      const [filePath, prev] = entries[i];
      const st = fs.statSync(filePath, { throwIfNoEntry: false });
      const cur = st ? `${st.size}:${st.mtimeMs}` : "ENOENT";
      if (cur !== prev) return true;
    }
    return false;
  }
}
