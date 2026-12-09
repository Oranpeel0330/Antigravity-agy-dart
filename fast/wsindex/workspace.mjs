import fs from "node:fs";
import path from "node:path";
import {
  ANTIGRAVITY_IGNORE_FILENAME,
  MAX_ANTIGRAVITY_IGNORE_BYTES,
  parseAntigravityIgnoreContent
} from "../../context/lib/ignore-rules.js";
import {
  BOUNDS,
  F_OVERSIZE,
  NOOP_IGNORE,
  PRUNED_DIRS,
  PRUNED_DIR_SET,
  RG_IGNORE_NAMES,
  isHiddenSkippedEntry,
  isWinDeletedWatchName,
  normalizeRel
} from "./codec.mjs";
import { RgOracle } from "./rg-oracle.mjs";
import { buildVarintIndexSliced } from "./varint-index.mjs";

const CASE_INSENSITIVE_FS = process.platform === "win32";

function turn() {
  return new Promise((resolve) => setImmediate(resolve));
}

function realpathLocal(target) {
  return CASE_INSENSITIVE_FS ? fs.realpathSync.native(target) : fs.realpathSync(target);
}

export class Workspace {
  constructor(root, walkIgnoreDirs) {
    this.root = root;
    this.walkIgnoreDirs = walkIgnoreDirs ?? new Set();
    this.rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;
    this.rootPrefixLower = this.rootPrefix.toLowerCase();
    this.state = "building";
    this.deadReason = null;
    this.index = null;
    this.dirs = new Map();
    this.watcher = null;
    this.hasRecursiveWatch = false;
    this.rootIdentity = null;
    this.eventSeq = 0;
    this.pendingChanges = new Map();
    this.pendingGen = 0;
    this.overflow = false;
    this.busy = false;
    this.waiters = 0;
    this.coldDeadline = Date.now() + BOUNDS.coldWaitMs;
    this.buildPromise = null;
    this.buildGen = 0;
    this.rgOracle = new RgOracle(this);
    this.gitPointerDirs = new Set();
    this.ignore = NOOP_IGNORE;
    this.ignoreHasNegation = false;
    this.ignoreGen = 0;
    this.stats = { builds: 0, drained: 0, reconciles: 0 };
    this.prefetchRg = true;
  }

  noteControlChange() {
    this.eventSeq += 1;
  }

  hasUtf16Files() {
    return Boolean(this.index && this.index.utf16Fids.length > 0);
  }

  snapshotStats() {
    const idx = this.index;
    return {
      ...this.stats,
      files: idx ? idx.liveFileCount() : 0,
      uniqueTrigrams: idx ? idx.dictTris.length : 0,
      indexBytes: idx ? idx.indexBytes() : 0,
      dirty: idx ? idx.dirtyFids.size : 0,
      added: idx ? idx.addedRels.size : 0,
      deleted: idx ? idx.deletedFids.size : 0,
      reason: this.deadReason
    };
  }

  async settled() {
    const keepAlive = setInterval(() => {}, 1000);
    this.waiters += 1;
    try {
      for (;;) {
        const pending = this.rgOracle.pendingScopePromises();
        if (!this.busy && pending.length === 0) return;
        await Promise.all([this.busy ? this.buildPromise : null, ...pending]);
      }
    } finally {
      this.waiters -= 1;
      clearInterval(keepAlive);
    }
  }

  start({ prefetchRg = true, waitForBuild = true } = {}) {
    this.prefetchRg = prefetchRg;
    if (!waitForBuild) this.coldDeadline = 0;
    if (!path.isAbsolute(this.root) || (CASE_INSENSITIVE_FS && this.root.startsWith("\\\\"))) {
      return this.die("not a local absolute path");
    }
    try {
      const real = realpathLocal(this.root);
      const same = CASE_INSENSITIVE_FS ? real.toLowerCase() === this.root.toLowerCase() : real === this.root;
      if (!same) return this.die("root is an alias of another path");
    } catch {
      return this.die("root is not readable");
    }
    const rootSegments = this.root.split(path.sep);
    if (PRUNED_DIRS.some((dir) => rootSegments.includes(dir))) {
      return this.die("root lies inside an excluded directory");
    }
    this.buildPromise = this.reconcile();
  }

  die(reason) {
    this.state = "dead";
    this.deadReason = reason;
    this.rgOracle.killChildren();
    this.releaseContent();
    this.closeWatchers();
    return undefined;
  }

  dispose() {
    this.die("disposed");
  }

  releaseContent() {
    if (this.index) {
      this.index.dispose();
      this.index = null;
    }
    this.dirs = new Map();
    this.rgOracle.clearScopes();
    this.pendingChanges.clear();
  }

  closeWatchers() {
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {}
      this.watcher = null;
    }
    this.hasRecursiveWatch = false;
    this.rgOracle.closeWatchers();
  }

  armRootWatcher() {
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {}
      this.watcher = null;
    }
    this.hasRecursiveWatch = false;
    const identity = fs.statSync(this.root, { bigint: true, throwIfNoEntry: false });
    if (!identity || !identity.isDirectory()) return false;
    this.rootIdentity = identity;
    try {
      const watcher = fs.watch(this.root, { recursive: true, persistent: false });
      watcher.on("error", () => {
        this.eventSeq += 1;
        this.overflow = true;
      });
      watcher.on("change", (_eventType, filename) => this.onRootEvent(filename));
      watcher.unref();
      this.watcher = watcher;
      this.hasRecursiveWatch = true;
    } catch (err) {
      // On platforms without recursive fs.watch support, stay live via noteWritten + stat checks.
      if (err?.code === "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM" || err?.code === "ENOSYS") {
        this.hasRecursiveWatch = false;
        return true;
      }
      if (CASE_INSENSITIVE_FS) throw err;
      this.hasRecursiveWatch = false;
    }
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
    if (CASE_INSENSITIVE_FS && isWinDeletedWatchName(name)) {
      this.overflow = true;
      this.rgOracle.killChildren();
      try {
        this.watcher?.close();
      } catch {}
      this.watcher = null;
      this.hasRecursiveWatch = false;
      if (this.state === "live") this.state = "stale";
      return;
    }
    if (this.pendingChanges.size >= BOUNDS.maxDirtyPaths) {
      this.overflow = true;
      return;
    }
    this.pendingChanges.set(name, ++this.pendingGen);
  }

  noteWritten(absPath) {
    if (this.state === "dead" || typeof absPath !== "string") return;
    const resolved = path.resolve(absPath);
    const inside = CASE_INSENSITIVE_FS
      ? resolved.toLowerCase().startsWith(this.rootPrefixLower)
      : resolved.startsWith(this.rootPrefix);
    if (!inside) return;
    if (this.pendingChanges.size >= BOUNDS.maxDirtyPaths) {
      this.overflow = true;
      return;
    }
    this.pendingChanges.set(resolved.slice(this.rootPrefix.length), ++this.pendingGen);
  }

  rootUnchanged() {
    const now = fs.statSync(this.root, { bigint: true, throwIfNoEntry: false });
    const was = this.rootIdentity;
    return Boolean(now && was && now.ino === was.ino && now.dev === was.dev && now.isDirectory());
  }

  schedule(fn) {
    if (this.waiters > 0) setImmediate(fn);
    else setTimeout(fn, 0).unref();
  }

  pause() {
    return new Promise((resolve) => this.schedule(resolve));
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
      this.state = "building";
      this.buildPromise = this.reconcile();
      return null;
    }
    if (this.state !== "live" || !this.index) return null;
    if (waitRg) {
      await this.rgOracle.waitForRootScope(waitRgMs);
      if (this.state !== "live" || !this.index) return null;
    }
    // Windows delivers queued watcher batches one per loop turn; wait until two turns see no new events.
    if (this.hasRecursiveWatch) {
      let rounds = 0;
      let before;
      do {
        if (++rounds > BOUNDS.maxBarrierRounds) return null;
        before = this.eventSeq;
        await turn();
        await turn();
      } while (before !== this.eventSeq);
    }
    if (this.state !== "live" || !this.index) return null;
    if (!this.rootUnchanged()) this.overflow = true;
    if (!this.overflow && this.pendingChanges.size > 0) this.drain();
    if (this.index) {
      const overlaySize = this.index.dirtyFids.size + this.index.addedRels.size + this.index.deletedFids.size;
      if (overlaySize > BOUNDS.maxDirtyPaths) this.overflow = true;
    }
    if (this.overflow) {
      this.state = "building";
      this.buildPromise = this.reconcile();
      return null;
    }
    if (this.state !== "live" || !this.index) return null;
    if (this.rgOracle.checkControlFileStats()) {
      this.rgOracle.bumpGen({ controlDirty: true });
    }
    if (this.rgOracle.controlDirty) this.rgOracle.armControlWatchers(this.gitPointerDirs);
    return this;
  }

  async reconcile() {
    if (this.busy) return;
    this.busy = true;
    this.stats.reconciles += 1;
    try {
      // Defer background cold builds by one unref'd tick so short-lived callers/tests never race on root deletion.
      if (this.waiters === 0 && this.buildGen === 0) {
        await this.pause();
        if (this.state === "dead") return;
      }
      for (let attempt = 0; attempt < 4; attempt++) {
        if (this.state === "dead") return;
        this.state = "building";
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
        this.pendingChanges.clear();
        this.loadIgnore();

        let resolveDataReady;
        const dataReady = new Promise((resolve) => {
          resolveDataReady = resolve;
        });
        this.rgOracle.bumpGen();
        let prefetchScope = null;

        try {
          const built = await buildVarintIndexSliced({
            rootDir: this.root,
            walkIgnoreDirs: this.walkIgnoreDirs,
            bounds: BOUNDS,
            pause: () => this.pause(),
            isCancelled: () => this.state === "dead",
            onScanDone: () => {
              if (this.prefetchRg && this.state !== "dead") {
                prefetchScope = this.rgOracle.startRootPrefetch(dataReady);
              }
            }
          });
          if (this.state === "dead" || built.status === "cancelled") return;
          if (built.status === "dead") {
            this.die(built.reason || "build aborted");
            return;
          }

          const oldIndex = this.index;
          this.index = built.index;
          this.dirs = built.dirs;
          this.gitPointerDirs = built.gitPointerDirs;
          if (oldIndex) oldIndex.dispose();

          if (!this.rootUnchanged()) continue;
          // Apply every fs.watch and noteWritten event queued during the time-sliced build before going live.
          if (!this.overflow && this.pendingChanges.size > 0) this.drain();
          if (this.state === "dead") return;
          if (this.overflow) continue;

          this.rgOracle.armControlWatchers(this.gitPointerDirs);
          this.state = "live";
          this.buildGen += 1;
          this.stats.builds += 1;
          resolveDataReady();

          if (this.prefetchRg && this.state === "live" && this.rgOracle.trusted && !this.hasUtf16Files()) {
            await this.rgOracle.awaitRootPrefetch(prefetchScope);
          }
          if (this.state === "dead") return;
          return;
        } finally {
          resolveDataReady();
        }
      }
      this.state = "stale";
    } catch (err) {
      this.die(`build failed: ${err?.message ?? err}`);
    } finally {
      this.busy = false;
    }
  }

  drain() {
    const upto = this.pendingGen;
    for (const [name, gen] of [...this.pendingChanges]) {
      if (gen > upto) continue;
      this.applyDirty(name, 0);
      if (this.state === "dead" || this.overflow) return;
      if (this.pendingChanges.get(name) === gen) this.pendingChanges.delete(name);
      this.stats.drained += 1;
    }
  }

  applyDirty(name, depth) {
    if (depth > BOUNDS.maxDirtyDepth) {
      this.overflow = true;
      return;
    }
    const index = this.index;
    if (!index) {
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
    if (segs.length === 1 && lastLower === ANTIGRAVITY_IGNORE_FILENAME) {
      this.loadIgnore();
      this.rgOracle.bumpGen();
      return;
    }
    const rel = segs.join("/");
    const key = CASE_INSENSITIVE_FS ? rel.toLowerCase() : rel;
    const abs = this.rootPrefix + name;
    const st = fs.lstatSync(abs, { bigint: true, throwIfNoEntry: false });
    const isDir = Boolean(st && st.isDirectory() && !st.isSymbolicLink());
    const isFile = Boolean(st && st.isFile());

    if (!isDir && !isFile) {
      this.removePath(key, rel);
      return;
    }
    if (isHiddenSkippedEntry(last, isDir)) {
      this.removePath(key, rel);
      return;
    }
    if (isDir && PRUNED_DIR_SET.has(last)) {
      this.removePath(key, rel);
      return;
    }

    if (isFile) {
      const existingFid = index.findFidByRelInsensitive(rel);
      if (existingFid !== -1 && index.relPathOf(existingFid) === rel && !index.deletedFids.has(existingFid)) {
        const wasOversize = (index.fileFlags[existingFid] & F_OVERSIZE) !== 0;
        const isOversize = Number(st.size) > BOUNDS.maxFileBytes;
        index.markDirty(existingFid);
        if (wasOversize !== isOversize) this.rgOracle.bumpGen();
        return;
      }
      if (index.addedRels.has(rel)) {
        return;
      }
    } else if (isDir) {
      const knownDir = this.dirs.get(key);
      if (knownDir && knownDir.rel === rel) return;
    }

    let real;
    try {
      real = realpathLocal(abs);
    } catch {
      this.removePath(key, rel);
      return;
    }
    const inside = CASE_INSENSITIVE_FS
      ? real.toLowerCase().startsWith(this.rootPrefixLower)
      : real.startsWith(this.rootPrefix);
    if (!inside) {
      this.removePath(key, rel);
      return;
    }
    const realName = real.slice(this.rootPrefix.length);
    if (realName !== name) {
      if (CASE_INSENSITIVE_FS ? realName.toLowerCase() !== name.toLowerCase() : realName !== name) {
        this.removePath(key, rel);
      }
      this.applyDirty(realName, depth + 1);
      return;
    }

    this.removePath(key, rel);
    const parentSegs = segs.slice(0, -1);
    const parentRel = parentSegs.join("/");
    const parentKey = CASE_INSENSITIVE_FS ? parentRel.toLowerCase() : parentRel;
    const parent = this.dirs.get(parentKey);
    if (!parent || parent.rel !== parentRel) {
      this.applyDirty(parentSegs.join(path.sep), depth + 1);
      return;
    }

    this.rgOracle.bumpGen();
    if (isFile) {
      if (index.liveFileCount() >= BOUNDS.maxFiles) {
        this.die("too many files");
        return;
      }
      index.markAdded(rel, parent.depth, parent.blockDepth);
      return;
    }

    // Newly appeared directory (e.g. moved in with files already inside).
    if (this.dirs.size >= BOUNDS.maxDirs) {
      this.die("too many directories");
      return;
    }
    const dirDepth = parent.depth + 1;
    const dirBlockDepth = this.walkIgnoreDirs.has(last) ? dirDepth : parent.blockDepth;
    const newDir = { rel, key, depth: dirDepth, blockDepth: dirBlockDepth };
    this.dirs.set(key, newDir);
    this.scanNewDir(newDir);
  }

  scanNewDir(startDir) {
    const index = this.index;
    const stack = [startDir];
    let added = 0;
    while (stack.length > 0) {
      const dir = stack.pop();
      const absDir = dir.rel ? this.rootPrefix + dir.rel.split("/").join(path.sep) : this.root;
      let entries;
      try {
        entries = fs.readdirSync(absDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const name = entry.name;
        const isDir = entry.isDirectory();
        if (isHiddenSkippedEntry(name, isDir)) {
          if (name === ".git" && !isDir) {
            this.gitPointerDirs.add(absDir);
            this.rgOracle.bumpGen({ controlDirty: true });
          }
          continue;
        }
        const rel = dir.rel ? `${dir.rel}/${name}` : name;
        const key = CASE_INSENSITIVE_FS ? rel.toLowerCase() : rel;
        if (isDir) {
          if (PRUNED_DIR_SET.has(name)) continue;
          if (this.dirs.size >= BOUNDS.maxDirs) {
            this.die("too many directories");
            return;
          }
          const depth = dir.depth + 1;
          const blockDepth = this.walkIgnoreDirs.has(name) ? depth : dir.blockDepth;
          const child = { rel, key, depth, blockDepth };
          this.dirs.set(key, child);
          stack.push(child);
        } else if (entry.isFile()) {
          if (index.liveFileCount() >= BOUNDS.maxFiles) {
            this.die("too many files");
            return;
          }
          index.markAdded(rel, dir.depth, dir.blockDepth);
          if (++added > BOUNDS.maxDirtyPaths) {
            this.overflow = true;
            return;
          }
        }
      }
    }
  }

  removePath(key, rel) {
    const index = this.index;
    if (!index) return;
    const hadAdded = index.findAddedRelInsensitive(rel) !== null;
    const fid = index.findFidByRelInsensitive(rel);
    const hadBase = fid !== -1 && !index.deletedFids.has(fid);
    if (hadAdded || hadBase) {
      index.markDeletedRel(rel);
      this.rgOracle.bumpGen();
    }
    if (key && this.dirs.has(key)) {
      const dir = this.dirs.get(key);
      const dirPrefix = `${key}/`;
      for (const dirKey of [...this.dirs.keys()]) {
        if (dirKey === key || dirKey.startsWith(dirPrefix)) {
          if (dirKey !== "") this.dirs.delete(dirKey);
        }
      }
      index.markDirDeleted(dir.rel);
      this.rgOracle.bumpGen();
    }
  }

  loadIgnore() {
    this.ignoreGen += 1;
    this.ignore = NOOP_IGNORE;
    this.ignoreHasNegation = false;
    const ignorePath = path.join(path.resolve(this.root), ANTIGRAVITY_IGNORE_FILENAME);
    try {
      const st = fs.statSync(ignorePath);
      if (!st.isFile() || st.size <= 0 || st.size > MAX_ANTIGRAVITY_IGNORE_BYTES) return;
      const raw = fs.readFileSync(ignorePath, "utf8");
      this.ignoreHasNegation = /^[ \t]*!/m.test(raw);
      this.ignore = parseAntigravityIgnoreContent(raw, {
        caseInsensitive: CASE_INSENSITIVE_FS,
        ignoreFilePath: ignorePath,
        fingerprint: `${st.mtimeMs}:${st.size}`
      });
    } catch {
      this.ignore = NOOP_IGNORE;
      this.ignoreHasNegation = false;
    }
  }

  isIgnoredRel(rel) {
    return this.ignore.hasRules ? this.ignore.isIgnored(rel, false) : false;
  }

  resolveRel(absPath) {
    const inside = CASE_INSENSITIVE_FS
      ? absPath.toLowerCase().startsWith(this.rootPrefixLower)
      : absPath.startsWith(this.rootPrefix);
    if (!inside) return null;
    return normalizeRel(absPath.slice(this.rootPrefix.length));
  }
}
