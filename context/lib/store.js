import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  DEFAULT_ACTIVE_CATEGORIES,
  DEFAULT_CUTOFF_BYTES,
  DEFAULT_EXEMPT_EXTENSIONS,
  DEFAULT_FILE_READ_MAX_AGE_MS,
  FILE_CATEGORIES,
  MAX_CHUNK_BYTES,
  MAX_OUTLINE_CACHE_DB_ENTRIES,
  MAX_OUTLINE_JSON_BYTES,
  MAX_SNAPSHOTS_PER_SESSION,
  MAX_SNAPSHOT_BYTES,
  RRF_K,
  SNIPPET_MAX_BYTES,
  STATE_BUDGET,
  SchemaMethods,
  extractShortCjkQueryTerms,
  getDefaultDbPath,
  sanitizeFtsQuery,
  sanitizeTrigramQuery,
  truncateUtf8Bytes
} from "./store/schema.js";
import { AccessTouchQueue } from "./store/access-touch-queue.js";
import { ReadMethods } from "./store/reads.js";
import {
  CACHE_AUDIT_PASSED_META_KEY,
  HANDOFF_GREETING_CUSTOM_MAX_CHARS,
  HANDOFF_GREETING_META_KEY,
  HANDOFF_GREETING_MODES,
  LAST_PRIMARY_TURN_META_KEY,
  SESSION_WORKSPACE_PREFIX,
  STAR_PROMPT_META_KEY,
  STAR_PROMPT_MIN_SAVED_BYTES,
  STAR_PROMPT_MIN_SESSIONS,
  STAR_PROMPT_STATES,
  STAR_PROMPT_TERMINAL_STATES,
  SettingsMaintenanceMethods,
  UI_APPEARANCE_META_KEY,
  UI_PALETTES,
  UI_THEME_MODES,
  normalizeHandoffGreetingPref,
  normalizeStarPromptState,
  normalizeUiAppearancePref,
  sanitizeHandoffGreetingCustom
} from "./store/settings-maintenance.js";

export {
  CACHE_AUDIT_PASSED_META_KEY,
  DEFAULT_ACTIVE_CATEGORIES,
  DEFAULT_CUTOFF_BYTES,
  DEFAULT_EXEMPT_EXTENSIONS,
  DEFAULT_FILE_READ_MAX_AGE_MS,
  FILE_CATEGORIES,
  HANDOFF_GREETING_CUSTOM_MAX_CHARS,
  HANDOFF_GREETING_META_KEY,
  HANDOFF_GREETING_MODES,
  LAST_PRIMARY_TURN_META_KEY,
  MAX_CHUNK_BYTES,
  MAX_OUTLINE_CACHE_DB_ENTRIES,
  MAX_OUTLINE_JSON_BYTES,
  MAX_SNAPSHOTS_PER_SESSION,
  MAX_SNAPSHOT_BYTES,
  RRF_K,
  SESSION_WORKSPACE_PREFIX,
  SNIPPET_MAX_BYTES,
  STAR_PROMPT_META_KEY,
  STAR_PROMPT_MIN_SAVED_BYTES,
  STAR_PROMPT_MIN_SESSIONS,
  STAR_PROMPT_STATES,
  STAR_PROMPT_TERMINAL_STATES,
  STATE_BUDGET,
  UI_APPEARANCE_META_KEY,
  UI_PALETTES,
  UI_THEME_MODES,
  extractShortCjkQueryTerms,
  getDefaultDbPath,
  normalizeHandoffGreetingPref,
  normalizeStarPromptState,
  normalizeUiAppearancePref,
  sanitizeFtsQuery,
  sanitizeHandoffGreetingCustom,
  sanitizeTrigramQuery,
  truncateUtf8Bytes
};

const require = createRequire(import.meta.url);

function attachPrototypeMethods(TargetClass, ...MixinClasses) {
  for (const Mixin of MixinClasses) {
    for (const key of Object.getOwnPropertyNames(Mixin.prototype)) {
      if (key === "constructor") continue;
      const desc = Object.getOwnPropertyDescriptor(Mixin.prototype, key);
      if (desc) Object.defineProperty(TargetClass.prototype, key, desc);
    }
  }
}

function attachLazyPrototypeMethods(TargetClass, methodNames, loadMixin) {
  let loaded = false;
  const ensureLoaded = () => {
    if (loaded) return;
    attachPrototypeMethods(TargetClass, loadMixin());
    loaded = true;
  };
  for (const name of methodNames) {
    Object.defineProperty(TargetClass.prototype, name, {
      configurable: true,
      writable: true,
      value: function lazyStoreMethod(...args) {
        ensureLoaded();
        return TargetClass.prototype[name].apply(this, args);
      }
    });
  }
}

const FTS_METHOD_NAMES = [
  "adoptLegacyWorkspaceData",
  "_splitOversizedLine",
  "_isMarkdownContent",
  "chunkContentDetailed",
  "chunkContent",
  "indexContent",
  "indexDocuments",
  "_getFtsMirror",
  "_resolveSessionFamilyCached",
  "_normalizeSearchArgs",
  "search",
  "_searchSql",
  "recordEvent",
  "_resolveValidClaimOwner",
  "claimExecutionReceipts",
  "claimFastToolEvent",
  "claimFastToolClaims",
  "getResumeState",
  "getEventBySeq",
  "getSourceChunks",
  "getChunkWindow"
];

const CHECKPOINT_METHOD_NAMES = [
  "recordModifiedFiles",
  "recordVerificationResult",
  "getSessionCheckpoint",
  "hasNonDefaultCheckpoints",
  "getRepoCache",
  "setRepoCache",
  "getOutlineCache",
  "setOutlineCache",
  "deleteOutlineCache"
];

export class ContextModeStore {
  constructor(optionsOrDbPath) {
    const opts =
      optionsOrDbPath && typeof optionsOrDbPath === "object" ? optionsOrDbPath : {};
    if (typeof optionsOrDbPath === "string" && optionsOrDbPath.trim()) {
      this.dbPath = optionsOrDbPath.trim();
    } else if (typeof opts.dbPath === "string" && opts.dbPath.trim()) {
      this.dbPath = opts.dbPath.trim();
    } else {
      this.dbPath = getDefaultDbPath();
    }
    this.hookMode = Boolean(opts.hookMode);
    this.busyTimeoutMs =
      Number.isFinite(opts.busyTimeoutMs) && opts.busyTimeoutMs >= 0
        ? Math.floor(opts.busyTimeoutMs)
        : this.hookMode
          ? 200
          : 5000;
    this.maxBusyRetries =
      Number.isFinite(opts.maxBusyRetries) && opts.maxBusyRetries >= 1
        ? Math.floor(opts.maxBusyRetries)
        : this.hookMode
          ? 2
          : 5;
    this.maxRetryDeadlineMs =
      Number.isFinite(opts.maxRetryDeadlineMs) && opts.maxRetryDeadlineMs >= 0
        ? Math.floor(opts.maxRetryDeadlineMs)
        : this.hookMode
          ? 500
          : 0;
    this._hookBusyAborted = false;
    this._writeTxDepth = 0;
    this._txFlushedTouches = null;
    this.db = null;
    this.sourceCounter = 0;
    this._stmtCache = new Map();
    this._localWriteGen = 0;
    this._ftsMirror = null;
    this._sessionFamilyCache = null;
    this._accessTouchQueue = new AccessTouchQueue(this);
  }

  isOpen() {
    return Boolean(this.db);
  }

  isHealthy() {
    return !this._hookBusyAborted;
  }

  isInTransaction() {
    return this._writeTxDepth > 0 || this.db?.isTransaction === true;
  }

  _hasTrackedWriteTx() {
    return this._txFlushedTouches !== null;
  }

  _recordTxFlushedTouches(batch) {
    if (batch && this._txFlushedTouches) this._txFlushedTouches.push(batch);
  }

  _txFlushedTouchCount() {
    if (!this._txFlushedTouches) return 0;
    let total = 0;
    for (let i = 0; i < this._txFlushedTouches.length; i++) {
      total += this._txFlushedTouches[i].length;
    }
    return total;
  }

  _touchSource(sourceId, ts) {
    this._accessTouchQueue.touch(sourceId, ts);
  }

  noteNonFtsWrite(tcBefore, tcAfter) {
    this._ftsMirror?.noteNonFtsWrite(tcBefore, tcAfter);
  }

  /** Per-connection prepared statement cache (cleared on close) */
  _stmt(sql) {
    if (!this.db) this.open();
    let stmt = this._stmtCache.get(sql);
    if (!stmt) {
      if (this._stmtCache.size >= 256) {
        this._stmtCache.clear();
      }
      stmt = this.db.prepare(sql);
      this._stmtCache.set(sql, stmt);
    }
    return stmt;
  }

  _bumpLocalWriteGen() {
    this._localWriteGen = (this._localWriteGen + 1) | 0;
  }

  _flushAccessTouches() {
    if (this._accessTouchQueue && this._accessTouchQueue.hasPending()) {
      this._accessTouchQueue.flush();
    }
  }

  /** Open or initialize SQLite database */
  open() {
    if (this.db) return this.db;
    if (this.hookMode && this._hookBusyAborted) {
      const err = new Error("SQLite busy budget already exhausted in hook mode");
      err.code = "ERR_SQLITE_ERROR";
      throw err;
    }
    const dbDir = path.dirname(this.dbPath);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    try {
      this.initSchema();
    } catch (err) {
      this._stmtCache.clear();
      try {
        this.db.close();
      } catch {}
      this.db = null;
      const msg = String(err?.message || err || "");
      if (
        this.hookMode &&
        err?.code === "ERR_SQLITE_ERROR" &&
        /database is locked|SQLITE_BUSY|SQLITE_LOCKED/i.test(msg)
      ) {
        this._hookBusyAborted = true;
      }
      throw err;
    }
    return this.db;
  }

  close() {
    if (this.db) {
      this._flushAccessTouches();
    }
    if (this._accessTouchQueue) {
      this._accessTouchQueue.cancel();
    }
    if (this._stmtCache) {
      this._stmtCache.clear();
    }
    this._ftsMirror = null;
    this._sessionFamilyCache = null;
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // ignore close error
      }
      this.db = null;
    }
    this._writeTxDepth = 0;
  }

  /** Retry helper for transient SQLITE_BUSY / database-locked contention across parallel hooks */
  _withBusyRetry(fn, maxAttempts = null) {
    if (this.hookMode && this._hookBusyAborted) {
      const err = new Error("SQLite busy budget already exhausted in hook mode");
      err.code = "ERR_SQLITE_ERROR";
      throw err;
    }
    const effectiveMax = this.hookMode
      ? Math.max(1, Math.min(maxAttempts ?? this.maxBusyRetries, this.maxBusyRetries))
      : Math.max(1, maxAttempts ?? this.maxBusyRetries);
    const deadline = this.maxRetryDeadlineMs > 0 ? Date.now() + this.maxRetryDeadlineMs : 0;
    let lastErr;
    const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
    for (let attempt = 0; attempt < effectiveMax; attempt++) {
      try {
        return fn();
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || err || "");
        const isBusy = err?.code === "ERR_SQLITE_ERROR" && /database is locked|SQLITE_BUSY|SQLITE_LOCKED/i.test(msg);
        if (!isBusy) throw err;
        if (attempt === effectiveMax - 1 || (deadline > 0 && Date.now() >= deadline)) {
          if (this.hookMode) this._hookBusyAborted = true;
          throw err;
        }
        try {
          const jitter = Math.floor(Math.random() * 15);
          const waitMs = 15 * (attempt + 1) + jitter;
          const remaining = deadline > 0 ? Math.max(0, deadline - Date.now()) : waitMs;
          if (remaining > 0) {
            Atomics.wait(sleepBuf, 0, 0, Math.min(waitMs, remaining));
          }
        } catch {}
      }
    }
    throw lastErr;
  }

  /** Execute a single write statement with busy retry when outside an active transaction */
  _runWriteOp(fn, maxAttempts = null) {
    if (this._writeTxDepth > 0 || this.db?.isTransaction === true) {
      return fn();
    }
    return this._withBusyRetry(fn, maxAttempts);
  }

  /** Execute a multi-statement write inside a re-entrant IMMEDIATE transaction (SAVEPOINT when nested) with busy retry */
  _withWriteTx(fn, maxAttempts = null) {
    if (this._writeTxDepth > 0 || this.db?.isTransaction === true) {
      const sp = `sp_agy_${this._writeTxDepth + 1}`;
      const touchMark = this._txFlushedTouches ? this._txFlushedTouches.length : -1;
      this.db.exec(`SAVEPOINT ${sp}`);
      this._writeTxDepth += 1;
      try {
        const res = fn();
        this.db.exec(`RELEASE SAVEPOINT ${sp}`);
        return res;
      } catch (err) {
        if (touchMark >= 0 && this._txFlushedTouches) {
          this._txFlushedTouches.length = touchMark;
        }
        try {
          this.db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
          this.db.exec(`RELEASE SAVEPOINT ${sp}`);
        } catch {}
        throw err;
      } finally {
        this._writeTxDepth -= 1;
      }
    }
    return this._withBusyRetry(() => {
      this.db.exec("BEGIN IMMEDIATE");
      this._writeTxDepth += 1;
      this._txFlushedTouches = [];
      try {
        if (this._accessTouchQueue && this._accessTouchQueue.hasPending()) {
          this._recordTxFlushedTouches(this._accessTouchQueue.flushInTx());
        }
        const res = fn();
        this.db.exec("COMMIT");
        const batches = this._txFlushedTouches;
        this._txFlushedTouches = null;
        if (batches && this._accessTouchQueue) {
          for (let i = 0; i < batches.length; i++) {
            this._accessTouchQueue.confirmFlushed(batches[i]);
          }
        }
        return res;
      } catch (err) {
        try {
          this.db.exec("ROLLBACK");
        } catch {}
        throw err;
      } finally {
        this._txFlushedTouches = null;
        this._writeTxDepth -= 1;
      }
    }, maxAttempts);
  }
}

attachPrototypeMethods(
  ContextModeStore,
  SchemaMethods,
  ReadMethods,
  SettingsMaintenanceMethods
);
attachLazyPrototypeMethods(ContextModeStore, FTS_METHOD_NAMES, () => require("./store/fts.js").FtsMethods);
attachLazyPrototypeMethods(ContextModeStore, CHECKPOINT_METHOD_NAMES, () => require("./store/checkpoints.js").CheckpointMethods);
