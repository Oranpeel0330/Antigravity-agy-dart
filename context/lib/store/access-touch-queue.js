const DEFAULT_TOUCH_FLUSH_MS = 250;

export class AccessTouchQueue {
  constructor(store, flushIntervalMs = DEFAULT_TOUCH_FLUSH_MS) {
    this.store = store;
    this.flushIntervalMs = flushIntervalMs;
    this._pending = new Map();
    this._timer = null;
    this._flushing = false;
  }

  touch(sourceId, ts) {
    if (!sourceId) return;
    const prev = this._pending.get(sourceId);
    if (prev === undefined || ts > prev) {
      this._pending.set(sourceId, ts);
    }
    this._schedule();
  }

  hasPending() {
    return this._pending.size > 0;
  }

  _schedule() {
    if (this._timer || this._pending.size === 0) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      this.flush();
    }, this.flushIntervalMs);
    if (typeof this._timer.unref === "function") {
      this._timer.unref();
    }
  }

  cancel() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    this._pending.clear();
  }

  flushInTx() {
    if (this._flushing || this._pending.size === 0 || !this.store?.isOpen?.()) return null;
    this._flushing = true;
    const entries = Array.from(this._pending.entries());
    try {
      const stmt = this.store._stmt("UPDATE sources SET accessed_ts = ? WHERE id = ?");
      for (let i = 0; i < entries.length; i++) {
        stmt.run(entries[i][1], entries[i][0]);
      }
      return entries;
    } catch {
      return null;
    } finally {
      this._flushing = false;
    }
  }

  confirmFlushed(entries) {
    if (!entries) return 0;
    let cleared = 0;
    for (let i = 0; i < entries.length; i++) {
      const [id, ts] = entries[i];
      const cur = this._pending.get(id);
      if (cur !== undefined && cur <= ts) {
        this._pending.delete(id);
        cleared += 1;
      }
    }
    if (this._pending.size === 0 && this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    return cleared;
  }

  flush() {
    if (this._flushing || this._pending.size === 0 || !this.store?.isOpen?.()) return 0;
    if (this.store.isInTransaction()) {
      const flushed = this.flushInTx();
      if (!flushed) {
        if (this._pending.size > 0) this._schedule();
        return 0;
      }
      if (this.store._hasTrackedWriteTx()) this.store._recordTxFlushedTouches(flushed);
      else this.confirmFlushed(flushed);
      return flushed.length;
    }
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    try {
      let tcBefore = -1;
      try {
        tcBefore = Number(this.store._stmt("SELECT total_changes() AS tc").get()?.tc ?? -1);
      } catch {}
      let flushedCount = 0;
      this.store._withWriteTx(() => {
        flushedCount = this.store._txFlushedTouchCount();
      });
      if (tcBefore >= 0) {
        try {
          const tcAfter = Number(this.store._stmt("SELECT total_changes() AS tc").get()?.tc ?? tcBefore);
          this.store.noteNonFtsWrite(tcBefore, tcAfter);
        } catch {}
      }
      if (this._pending.size > 0) this._schedule();
      return flushedCount;
    } catch {
      if (this._pending.size > 0) this._schedule();
      return 0;
    }
  }
}
