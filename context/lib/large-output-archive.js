import { createRequire } from "node:module";
import { StringDecoder } from "node:string_decoder";
import fs from "node:fs";
import os from "node:os";
import { redactSecrets } from "./security.js";
import { createOutputPemFilter } from "./output-pem-filter.js";

const require = createRequire(import.meta.url);
const SEGMENT = 256 * 1024;
const DEFAULT_MAX_TOTAL_ARCHIVE_BYTES = 64 * 1024 * 1024;

function formatArchiveCap(bytes) {
  if (bytes >= 1024 * 1024) {
    const mib = bytes / (1024 * 1024);
    return `${Number.isInteger(mib) ? mib : mib.toFixed(1)} MiB`;
  }
  return `${bytes} B`;
}

// Do not separate an authorization/assignment prefix from a value on the next
// line. Each candidate line is examined at most once per boundary scan.
export function safeLineBreak(text) {
  let boundary = text.lastIndexOf("\n");
  while (boundary >= 0) {
    const prev = boundary ? text.lastIndexOf("\n", boundary - 1) : -1;
    const line = text.slice(prev + 1, boundary).trim();
    if (line && !/^[\s"'=:]+$/.test(line) &&
        !/(?:authorization|bearer|api_?key|secret_?key|access_?key|auth_?token|private_?key|client_?secret|db_?password|api_?secret|signing_?secret|access_?token|refresh_?token)[\s"'=:]*$/i.test(line)) return boundary + 1;
    boundary = prev;
  }
  return 0;
}

// A retained tail can begin in the middle of a credential or its multiline
// prefix. Discard that partial line and the possible continuation record.
export function safeArchiveTail(text) {
  let start = text.indexOf("\n");
  while (start !== -1) {
    const end = text.indexOf("\n", start + 1);
    if (end === -1) return "";
    const line = text.slice(start + 1, end + 1);
    if (safeLineBreak(line)) return text.slice(end + 1);
    start = end;
  }
  return "";
}

// The empty SQLite filename creates a private temporary database which SQLite
// deletes on close. No database or write occurs for ordinary-sized output.
export class LargeOutputArchive {
  constructor(maxSegmentBytes, maxTotalBytesOrOpts = null) {
    this.remaining = maxSegmentBytes;
    this.maxSegmentBytes = maxSegmentBytes;
    const rawTotal =
      maxTotalBytesOrOpts && typeof maxTotalBytesOrOpts === "object"
        ? maxTotalBytesOrOpts.maxTotalBytes
        : maxTotalBytesOrOpts;
    const defaultTotal = Math.max(
      DEFAULT_MAX_TOTAL_ARCHIVE_BYTES,
      Number.isFinite(Number(maxSegmentBytes)) && Number(maxSegmentBytes) > 0
        ? Math.floor(Number(maxSegmentBytes) * 2)
        : DEFAULT_MAX_TOTAL_ARCHIVE_BYTES
    );
    this.maxTotalBytes =
      rawTotal !== null && rawTotal !== undefined && Number.isFinite(Number(rawTotal)) && Number(rawTotal) > 0
        ? Math.floor(Number(rawTotal))
        : defaultTotal;
    this.totalArchivedBytes = 0;
    this.nextStream = 0;
    this.db = null;
    this.uncheckedBytes = 4 * 1024 * 1024;
  }

  startStream() {
    if (this.failed) return null;
    try {
      if (!this.db) {
        const { DatabaseSync } = require("node:sqlite");
        this.db = new DatabaseSync("");
        this.db.exec("PRAGMA journal_mode=OFF; PRAGMA cache_size=-1024; CREATE TABLE parts (stream INTEGER, ord INTEGER, text TEXT, PRIMARY KEY(stream, ord)) WITHOUT ROWID");
        this.insert = this.db.prepare("INSERT INTO parts VALUES (?, ?, ?)");
        this.select = this.db.prepare("SELECT text FROM parts WHERE stream=? ORDER BY ord");
      }
    } catch {
      this.failed = true;
      this.failureReason = "temporary archive storage unavailable";
      return null;
    }
    const id = ++this.nextStream;
    let ord = 0;
    let pending = "";
    const minCheck = Math.min(SEGMENT, this.maxTotalBytes);
    let nextCheck = minCheck;
    let redactions = 0;
    const decoder = new StringDecoder("utf8");
    const pem = createOutputPemFilter();
    const save = (text) => {
      if (!text) return;
      if (Buffer.byteLength(text) > this.maxSegmentBytes) throw new Error("record exceeds segment budget");
      const redacted = redactSecrets(text, { force: true });
      const savedBytes = Buffer.byteLength(redacted.text);
      if (this.totalArchivedBytes + savedBytes > this.maxTotalBytes) {
        throw new Error("archive total byte cap exceeded");
      }
      redactions += redacted.redactedCount;
      if (this.uncheckedBytes >= 4 * 1024 * 1024) {
        this.uncheckedBytes = 0;
        const disk = fs.statfsSync(os.tmpdir());
        if (disk.bavail * disk.bsize < 64 * 1024 * 1024) throw new Error("temporary archive disk reserve reached");
      }
      this.insert.run(id, ord++, redacted.text);
      this.totalArchivedBytes += savedBytes;
      this.uncheckedBytes += savedBytes;
    };
    const flush = (end) => {
      if (this.failed) return;
      try {
        if (end) {
          pending += pem.push(decoder.end(), true);
          save(pending);
          pending = "";
          return;
        }
        const nearTotalCap = this.totalArchivedBytes + pending.length * 3 > this.maxTotalBytes;
        if (pending.length < nextCheck && !nearTotalCap) return;
        const boundary = safeLineBreak(pending);
        if (boundary) {
          save(pending.slice(0, boundary));
          pending = pending.slice(boundary);
        }
        const pendingBytes = Buffer.byteLength(pending);
        if (pendingBytes > this.maxSegmentBytes) throw new Error("record exceeds segment budget");
        if (this.totalArchivedBytes + pendingBytes > this.maxTotalBytes) {
          throw new Error("archive total byte cap exceeded");
        }
        nextCheck = Math.max(minCheck, Math.min(this.maxSegmentBytes, this.maxTotalBytes, pending.length * 2));
      } catch (error) {
        this.failed = true;
        this.failureReason =
          error.message === "record exceeds segment budget"
            ? "a logical record exceeded the safe segment limit"
            : error.message === "archive total byte cap exceeded"
              ? `output exceeded the temporary archive cap (${formatArchiveCap(this.maxTotalBytes)})`
              : "temporary archive storage failed";
        pending = "";
        this.close();
      }
    };
    return {
      write: (chunk) => {
        if (!this.failed) {
          pending += pem.push(decoder.write(chunk));
          flush(false);
        }
      },
      finish: () => flush(true),
      parts: () => (this.failed || !this.db ? [][Symbol.iterator]() : this.select.iterate(id)),
      get redactions() { return redactions + pem.redactions; }
    };
  }

  close() {
    this.db?.close();
    this.db = null;
  }
}
