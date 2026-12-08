import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { parseAntigravityIgnoreContent } from "../../context/lib/ignore-rules.js";
import {
  ANTIGRAVITY_IGNORE,
  BOUNDS,
  FLAG_ASCII,
  FLAG_BOM3,
  FLAG_FOLD_HAZARD,
  FLAG_NUL_EARLY,
  KLASS_NAMES,
  MAX_ANTIGRAVITY_IGNORE_BYTES,
  NOOP_IGNORE,
  PRUNED_DIRS,
  PRUNED_DIR_SET,
  RG_IGNORE_NAMES,
  classifyBuffer,
  isHiddenSkippedEntry,
  isWinDeletedWatchName,
  mtimeNsToMs
} from "./codec.mjs";
import { RgOracle } from "./rg-oracle.mjs";
import { TokenIndex } from "./token-index.mjs";

export { BOUNDS, PRUNED_DIRS } from "./codec.mjs";

function turn() {
  return new Promise((resolve) => setImmediate(resolve));
}
function compareRel(a, b) {
  return a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0;
}

export class Workspace {
  constructor(root, walkIgnoreDirs) {
    this.root = root;
    this.walkIgnoreDirs = walkIgnoreDirs;
    this.rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;
    this.rootPrefixLower = this.rootPrefix.toLowerCase();
    this.state = "building";
    this.deadReason = null;
    this.files = new Map();
    this.dirs = new Map();
    this.indexedBytes = 0;
    this.tokenIndex = new TokenIndex();
    this.foldHazardFiles = 0;
    this.foreignFiles = 0;
    this.nonText = new Set();
    this.scanOnly = new Set();
    this.orderDirty = true;
    this.ordered = [];
    this.extBuckets = new Map();
    this.pathBytes = 0;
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
    this.buildGen = 0;
    this.activeWorker = null;
    this._buildDataReady = null;
    this.tokensReady = true;
    this.stage2Promise = null;
    this._stage2Resolve = null;
    this.rgOracle = new RgOracle(this);
    this.gitPointerDirs = new Set();
    this.ignore = NOOP_IGNORE;
    this.ignoreGen = 0;
    this.stats = { builds: 0, drained: 0, reconciles: 0 };
    this.prefetchRg = true;
  }

  get slots() {
    return this.tokenIndex.slots;
  }

  noteControlChange() {
    this.eventSeq += 1;
  }

  snapshotStats() {
    return {
      ...this.stats,
      files: this.files.size,
      tokens: this.tokenIndex.tokenCount,
      reason: this.deadReason
    };
  }

  async settled() {
    const keepAlive = setInterval(() => {}, 1000);
    try {
      for (;;) {
        const pending = this.rgOracle.pendingScopePromises();
        if (!this.busy && !this.stage2Promise && pending.length === 0) return;
        await Promise.all([
          this.busy ? this.buildPromise : null,
          this.stage2Promise,
          ...pending
        ]);
      }
    } finally {
      clearInterval(keepAlive);
    }
  }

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
    this.cancelStage2();
    this.rgOracle.killChildren();
    this.releaseContent();
    this.closeWatchers();
    return undefined;
  }

  dispose() {
    this.die("disposed");
  }

  cancelStage2() {
    this.stage2Promise = null;
    const resolveStage2 = this._stage2Resolve;
    this._stage2Resolve = null;
    this.terminateWorker();
    if (resolveStage2) resolveStage2();
  }

  terminateWorker() {
    const worker = this.activeWorker;
    if (!worker) return;
    this.activeWorker = null;
    try {
      worker.terminate();
    } catch {}
  }

  resetTokenIndex() {
    this.tokenIndex.reset();
  }

  releaseContent() {
    this.files = new Map();
    this.dirs = new Map();
    this.tokenIndex.reset();
    this.ordered = [];
    this.extBuckets = new Map();
    this.rgOracle.clearScopes();
    this.dirty = new Map();
    this.nonText = new Set();
    this.scanOnly = new Set();
    this.foldHazardFiles = 0;
    this.foreignFiles = 0;
    this.indexedBytes = 0;
  }

  closeWatchers() {
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {}
      this.watcher = null;
    }
    this.rgOracle.closeWatchers();
  }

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

  onRootEvent(filename) {
    this.eventSeq += 1;
    if (filename === null || filename === undefined) {
      this.overflow = true;
      return;
    }
    const name = String(filename);
    // An absolute name is how Windows reports that the watched directory itself went away; close
    // immediately so the orphaned handle cannot pin the event loop open.
    if (isWinDeletedWatchName(name)) {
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

  async view({ waitRg = true, waitRgMs = 80 } = {}) {
    if (this.state === "dead") return null;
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
    if (this.state === "stale" && !this.busy) {
      this.buildPromise = this.reconcile();
      return null;
    }
    if (this.state !== "live") return null;
    if (waitRg) {
      await this.rgOracle.waitForRootScope(waitRgMs);
      if (this.state !== "live") return null;
    }
    // Windows delivers queued watcher batches one per loop turn; wait until two turns see no new events.
    let rounds = 0;
    let before;
    do {
      if (++rounds > BOUNDS.maxBarrierRounds) return null;
      before = this.eventSeq;
      await turn();
      await turn();
    } while (before !== this.eventSeq);
    if (this.state !== "live") return null;
    if (!this.rootUnchanged()) this.overflow = true;
    if (!this.overflow && this.dirty.size > 0) this.drain();
    if (this.overflow) {
      this.state = "stale";
      this.buildPromise = this.reconcile();
      return null;
    }
    if (this.tokenIndex.needsCompaction()) {
      this.state = "stale";
      this.buildPromise = this.reconcile({ reindexOnly: true });
      return null;
    }
    if (this.state !== "live") return null;
    if (this.rgOracle.checkControlFileStats()) {
      this.rgOracle.bumpGen({ controlDirty: true });
    }
    if (this.rgOracle.controlDirty) this.rgOracle.armControlWatchers(this.gitPointerDirs);
    if (this.orderDirty) this.rebuildOrder();
    return this;
  }

  schedule(fn) {
    if (this.waiters > 0) setImmediate(fn);
    else setTimeout(fn, 0).unref();
  }

  pause() {
    return new Promise((resolve) => this.schedule(resolve));
  }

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
            this.buildGen === 0 &&
            this.files.size === 0 &&
            process.env.AGY_DART_DISABLE_WSINDEX_WORKER !== "1"
          ) {
            const workerOutcome = await this.buildInWorker();
            if (workerOutcome === "dead" || this.state === "dead") return;
            if (workerOutcome === "live") {
              if (!this.tokensReady && !this.stage2Promise) {
                this.state = "stale";
                await this.reindexAll();
                if (this.state === "dead") return;
                if (!this.rootUnchanged()) {
                  this.releaseContent();
                  this.tokensReady = true;
                  continue;
                }
                if (!this.overflow && this.dirty.size > 0) this.drain();
                if (this.overflow) {
                  this.releaseContent();
                  this.tokensReady = true;
                  continue;
                }
                this.tokensReady = true;
                this.state = "live";
              }
              return;
            }
            this.cancelStage2();
            this.releaseContent();
            this.tokensReady = true;
            continue;
          }
          const tokensMissing = !this.tokensReady;
          this.cancelStage2();
          if (!(await this.scanTree())) return;
          if (tokensMissing) {
            await this.reindexAll();
            if (this.state === "dead") return;
            this.tokensReady = true;
          }
        } else {
          this.cancelStage2();
          await this.reindexAll();
          if (this.state === "dead") return;
          this.tokensReady = true;
        }
        if (this.state === "dead") return;
        if (!this.rootUnchanged()) continue;
        if (!this.overflow && this.dirty.size > 0) this.drain();
        if (this.overflow) continue;
        this.rgOracle.bumpGen();
        this.rgOracle.armControlWatchers(this.gitPointerDirs);
        this.rebuildOrder();
        this.tokensReady = true;
        this.state = "live";
        this.buildGen += 1;
        this.stats.builds += 1;
        if (this.prefetchRg) {
          const pending = this.rgOracle.startRootPrefetch();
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

  async buildInWorker() {
    let resolveDataReady;
    this._buildDataReady = new Promise((resolve) => {
      resolveDataReady = resolve;
    });
    this.rgOracle.bumpGen();
    let prefetchScope = null;
    let stage2Armed = false;
    let worker = null;
    let stage1Settled = false;
    let workerEnded = false;
    let onStage2Msg = null;
    let onStage2End = null;
    let pendingStage2Msg = null;
    try {
      const snapResult = await new Promise((resolve) => {
        const finishStage1 = (outcome) => {
          if (stage1Settled) return;
          stage1Settled = true;
          this.terminateWorker();
          resolve(outcome);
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
            if (msg.type === "pass1-ok") {
              if (this.prefetchRg && this.state !== "dead") {
                prefetchScope = this.rgOracle.startRootPrefetch();
              }
              return;
            }
            if (msg.type === "dead") {
              finishStage1({ status: "dead", reason: msg.reason || "build aborted" });
              return;
            }
            if (msg.type === "stage1") {
              stage1Settled = true;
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

      this.rgOracle.armControlWatchers(this.gitPointerDirs);
      this.rebuildOrder();
      this.state = "live";
      this.buildGen += 1;
      this.stats.builds += 1;
      const expectedGen = this.buildGen;
      resolveDataReady();
      this._buildDataReady = null;

      let resolveStage2;
      this.stage2Promise = new Promise((resolve) => {
        resolveStage2 = resolve;
      });
      this._stage2Resolve = resolveStage2;
      let stage2Done = false;
      const finishStage2 = ({ mounted = false } = {}) => {
        if (stage2Done) return;
        stage2Done = true;
        if (this._stage2Resolve === resolveStage2) this._stage2Resolve = null;
        this.stage2Promise = null;
        if (this.activeWorker === worker) this.terminateWorker();
        resolveStage2();
        if (!mounted && !this.tokensReady && this.state === "live" && !this.busy && this.buildGen === expectedGen) {
          this.state = "stale";
          this.buildPromise = this.reconcile({ reindexOnly: true });
        }
      };
      onStage2Msg = (msg) => {
        if (msg.type === "stage2") {
          this.mountStage2Tokens(msg, stage1Recs, expectedGen);
          finishStage2({ mounted: true });
        } else if (msg.type === "error") {
          finishStage2({ mounted: false });
        }
      };
      onStage2End = () => finishStage2({ mounted: false });
      if (pendingStage2Msg) {
        const buffered = pendingStage2Msg;
        pendingStage2Msg = null;
        onStage2Msg(buffered);
      } else if (workerEnded || this.activeWorker !== worker) {
        finishStage2({ mounted: false });
      } else {
        stage2Armed = true;
      }

      if (this.prefetchRg && this.state === "live" && this.rgOracle.trusted && this.foreignFiles === 0) {
        await this.rgOracle.awaitRootPrefetch(prefetchScope);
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
      resolveDataReady();
      this._buildDataReady = null;
    }
  }

  mountStage1Snapshot(snap) {
    const dirObjs = new Array(snap.dirs.length);
    for (let i = 0; i < snap.dirs.length; i++) {
      const d = snap.dirs[i];
      const parent = d.parentIdx >= 0 ? dirObjs[d.parentIdx] : null;
      const obj = this.makeDir(d.rel, d.key, parent, d.name, d.depth, d.blockDepth);
      dirObjs[i] = obj;
      this.dirs.set(d.key, obj);
    }
    this.gitPointerDirs = new Set(snap.gitPointerDirs);

    const N = snap.rels.length;
    const recs = new Array(N);
    const contentSab = snap.contentSab;
    for (let i = 0; i < N; i++) {
      const rel = snap.rels[i];
      const key = rel.toLowerCase();
      const slash = rel.lastIndexOf("/");
      const name = slash === -1 ? rel : rel.slice(slash + 1);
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
      const rec = this.makeFile(rel, key, dir, name, abs);
      rec.size = snap.sizes[i];
      rec.mtimeNs = mtimeNs;
      rec.mtimeMs = mtimeNsToMs(mtimeNs);
      rec.ino = BigInt.asUintN(64, snap.inos[i]);
      rec.klass = klass;
      rec.buf = hasBuf ? Buffer.from(contentSab, snap.bufOffsets[i], bLen) : null;
      rec.table =
        tLen > 0
          ? {
              starts: snap.tableSlab.subarray(snap.tableOffsets[i], snap.tableOffsets[i] + tLen),
              count: tLen - 1,
              unit: "bytes"
            }
          : null;
      rec.bomLen = (fl & FLAG_BOM3) !== 0 ? 3 : 0;
      rec.ascii = (fl & FLAG_ASCII) !== 0;
      rec.nulEarly = (fl & FLAG_NUL_EARLY) !== 0;
      rec.bloom = blLen > 0 ? snap.bloomSlab.subarray(snap.bloomOffsets[i], snap.bloomOffsets[i] + blLen) : null;
      rec.foldHazard = (fl & FLAG_FOLD_HAZARD) !== 0;
      rec.contentGen = 1;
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

    this.tokenIndex.reset();
    this.tokensReady = false;
    this.orderDirty = true;
    return recs;
  }

  mountStage2Tokens(msg, stage1Recs, expectedGen) {
    if (this.state !== "live" || this.buildGen !== expectedGen) {
      this.terminateWorker();
      return;
    }

    this.tokenIndex.mountFlat(msg, stage1Recs, (rec) => this.scanOnly.add(rec));

    const needReindex = [];
    for (const rec of this.files.values()) {
      if (rec.alive && rec.klass === "text" && rec.slot === -1 && !rec.scanOnly) {
        needReindex.push(rec);
      }
    }
    if (needReindex.length > 0) {
      this.tokenIndex.ensureMutable();
      for (let i = 0; i < needReindex.length; i++) {
        this.tokenIndex.indexFile(needReindex[i], (r) => this.scanOnly.add(r));
      }
    }

    this.tokensReady = true;
    this.terminateWorker();
  }

  async reindexAll() {
    this.tokenIndex.reset();
    let sliceStart = Date.now();
    for (const rec of this.files.values()) {
      rec.slot = -1;
      rec.postCount = 0;
      if (rec.klass === "text") this.tokenIndex.indexFile(rec, (r) => this.scanOnly.add(r));
      if (Date.now() - sliceStart >= BOUNDS.sliceMs) {
        await this.pause();
        sliceStart = Date.now();
        if (this.state === "dead") return;
      }
    }
    // Catch any live text file added or reloaded during pause slices.
    for (const rec of this.files.values()) {
      if (rec.alive && rec.klass === "text" && rec.slot === -1 && !rec.scanOnly) {
        this.tokenIndex.indexFile(rec, (r) => this.scanOnly.add(r));
      }
    }
  }

  async scanTree() {
    const scanMark = {};
    const racyAfterNs = BigInt(Date.now() - BOUNDS.racyWindowMs) * 1000000n;
    let rootDir = this.dirs.get("");
    if (!rootDir) {
      rootDir = this.makeDir("", "", null, "", 0, 0);
      this.dirs.set("", rootDir);
    }
    rootDir.mark = scanMark;
    this.gitPointerDirs = new Set();
    const stack = [rootDir];
    const toLoad = [];
    const budget = { bytes: 0 };
    let sliceStart = Date.now();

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
        if (!this._visitEntry(dir, absDir, entry, stack, scanMark, racyAfterNs, toLoad, budget)) {
          return false;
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

    for (const rec of [...this.files.values()]) {
      if (rec.mark !== scanMark) this.removeFile(rec);
    }
    for (const [key, dir] of [...this.dirs]) {
      if (dir.mark !== scanMark) this.dirs.delete(key);
    }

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

  scanDir(dir, stack, scanMark, racyAfterNs) {
    const absDir = dir.rel ? this.rootPrefix + dir.rel.split("/").join(path.sep) : this.root;
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return true;
    }
    for (const entry of entries) {
      if (!this._visitEntry(dir, absDir, entry, stack, scanMark, racyAfterNs, null, null)) {
        return false;
      }
    }
    return true;
  }

  _visitEntry(dir, absDir, entry, stack, scanMark, racyAfterNs, toLoad, budget) {
    const name = entry.name;
    const isDir = entry.isDirectory();
    if (isHiddenSkippedEntry(name, isDir)) {
      if (name === ".git" && !isDir) this.gitPointerDirs.add(absDir);
      return true;
    }
    const rel = dir.rel ? `${dir.rel}/${name}` : name;
    const key = rel.toLowerCase();
    if (isDir) {
      if (PRUNED_DIR_SET.has(name)) return true;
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
      return true;
    }
    if (!entry.isFile()) return true;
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
      return true;
    }
    const fileSize = Number(st.size);
    if (budget && fileSize <= BOUNDS.maxFileBytes) {
      budget.bytes += fileSize;
      if (budget.bytes > BOUNDS.maxIndexedBytes) {
        return void this.die("workspace content exceeds the index budget") ?? false;
      }
    }
    if (rec) {
      const unchanged =
        rec.mtimeNs === st.mtimeNs && rec.ino === st.ino && rec.size === fileSize && st.mtimeNs < racyAfterNs;
      if (!unchanged) {
        if (toLoad) toLoad.push([rec, st]);
        else this.loadFile(rec, st);
      }
    } else {
      if (this.files.size >= BOUNDS.maxFiles) return void this.die("too many files") ?? false;
      rec = this.makeFile(rel, key, dir, name, abs);
      this.files.set(key, rec);
      this.orderDirty = true;
      if (toLoad) toLoad.push([rec, st]);
      else this.loadFile(rec, st);
    }
    if (this.state === "dead") return false;
    rec.mark = scanMark;
    return true;
  }

  makeDir(rel, key, parent, name, depth = parent ? parent.depth + 1 : 0, blockDepth = undefined) {
    const resolvedBlockDepth =
      blockDepth !== undefined
        ? blockDepth
        : parent
          ? this.walkIgnoreDirs.has(name)
            ? parent.depth + 1
            : parent.blockDepth
          : 0;
    return {
      rel,
      key,
      depth,
      blockDepth: resolvedBlockDepth,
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
      mark: null
    };
  }

  loadFile(rec, st) {
    const wasOversize = rec.klass === "oversize";
    const hadContent = rec.klass !== "unread";
    this.dropContent(rec);
    rec.size = Number(st.size);
    rec.mtimeNs = st.mtimeNs;
    rec.mtimeMs = mtimeNsToMs(st.mtimeNs);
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
        if (buf.length !== rec.size) this.dirty.set(rec.abs.slice(this.rootPrefix.length), ++this.dirtyGen);
        this.classify(rec, buf);
      }
    }
    if (hadContent && wasOversize !== (rec.klass === "oversize")) this.rgOracle.bumpGen();
    if (this.indexedBytes > BOUNDS.maxIndexedBytes) this.die("workspace content exceeds the index budget");
  }

  classify(rec, buf) {
    rec.buf = buf;
    this.indexedBytes += buf.length;
    const info = classifyBuffer(buf);
    rec.klass = info.klass;
    rec.ascii = info.ascii;
    rec.nulEarly = info.nulEarly;
    rec.bomLen = info.bomLen;
    rec.table = info.table;
    rec.bloom = info.bloom;
    rec.foldHazard = info.foldHazard;
    if (info.klass === "foreign") {
      this.foreignFiles += 1;
      this.nonText.add(rec);
      return;
    }
    if (info.klass !== "text") {
      this.nonText.add(rec);
      return;
    }
    if (info.foldHazard) this.foldHazardFiles += 1;
    if (this.tokensReady) this.tokenIndex.indexFile(rec, (r) => this.scanOnly.add(r));
  }

  dropContent(rec) {
    if (rec.buf) this.indexedBytes -= rec.buf.length;
    if (rec.klass === "foreign") this.foreignFiles -= 1;
    if (rec.foldHazard) this.foldHazardFiles -= 1;
    this.tokenIndex.dropFile(rec);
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
    this.rgOracle.bumpGen();
  }

  drain() {
    const upto = this.dirtyGen;
    for (const [name, gen] of [...this.dirty]) {
      if (gen > upto) continue;
      this.applyDirty(name, 0);
      if (this.state === "dead" || this.overflow) return;
      if (this.dirty.get(name) === gen) this.dirty.delete(name);
      this.stats.drained += 1;
    }
  }

  applyDirty(name, depth) {
    if (depth > BOUNDS.maxDirtyDepth) {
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
          this.rgOracle.bumpGen({ controlDirty: true });
        }
        return;
      }
      if (PRUNED_DIR_SET.has(seg)) return;
      if (isHiddenSkippedEntry(seg, true)) return;
    }
    if (lastLower === ".git") {
      this.rgOracle.bumpGen({ controlDirty: true });
      return;
    }
    if (RG_IGNORE_NAMES.has(lastLower)) {
      this.rgOracle.bumpGen();
      return;
    }
    if (segs.length === 1 && lastLower === ANTIGRAVITY_IGNORE) {
      this.loadIgnore();
      this.rgOracle.bumpGen();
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
    if (isHiddenSkippedEntry(last, isDir)) {
      this.removePath(key);
      return;
    }
    if (isDir && PRUNED_DIR_SET.has(last)) {
      this.removePath(key);
      return;
    }
    const known = isDir ? this.dirs.get(key) : this.files.get(key);
    if (known && known.rel === rel) {
      if (isFile) this.loadFile(known, st);
      return;
    }
    let real;
    try {
      real = fs.realpathSync.native(abs);
    } catch {
      this.removePath(key);
      return;
    }
    if (!real.toLowerCase().startsWith(this.rootPrefixLower)) {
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
    const parent = this.dirs.get(parentKey);
    if (!parent || parent.rel !== segs.slice(0, -1).join("/")) {
      this.applyDirty(parentName, depth + 1);
      return;
    }
    this.rgOracle.bumpGen();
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
  }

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
}
