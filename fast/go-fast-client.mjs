import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

export function resolveGoFastBinary(env = process.env, repoRoot = REPO_ROOT) {
  const override = typeof env?.AGY_DART_GO_FAST_BIN === "string" ? env.AGY_DART_GO_FAST_BIN.trim() : "";
  const exeName = process.platform === "win32" ? "agy-fast.exe" : "agy-fast";
  const candidates = override ? [override] : [path.join(repoRoot, "native", "agy-fast", "dist", exeName)];
  for (const cand of candidates) {
    try {
      if (fs.statSync(cand).isFile()) return cand;
    } catch {}
  }
  return null;
}

export class GoFastClient {
  constructor(binaryPath, { env = process.env, timeoutMs = 15000, buildTimeoutMs = 60000 } = {}) {
    this.binaryPath = binaryPath;
    this.env = env;
    this.timeoutMs = timeoutMs;
    const envBuildTimeout = Number(env?.AGY_DART_GO_FAST_BUILD_TIMEOUT_MS);
    this.buildTimeoutMs = Number.isFinite(envBuildTimeout) && envBuildTimeout > 0 ? envBuildTimeout : buildTimeoutMs;
    this.proc = null;
    this.nextId = 1;
    this.pending = new Map();
    this.buf = "";
    this.stderrBytes = 0;
  }

  start() {
    if (this.proc) return;
    const child = spawn(this.binaryPath, ["serve"], {
      env: this.env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });
    this.proc = child;
    child.stdin.on("error", () => {});
    child.stderr.on("data", (chunk) => {
      this.stderrBytes += chunk.length;
    });
    child.stdout.on("data", (chunk) => {
      this.buf += chunk.toString("utf8");
      let nl;
      while ((nl = this.buf.indexOf("\n")) !== -1) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        const waiter = this.pending.get(msg.id);
        if (!waiter) continue;
        this.pending.delete(msg.id);
        clearTimeout(waiter.timer);
        if (msg.error) {
          waiter.reject(new Error(msg.error.message || `go-fast error ${msg.error.code}`));
        } else {
          waiter.resolve(msg.result);
        }
      }
    });
    const failAll = (err) => {
      this.proc = null;
      for (const [id, waiter] of this.pending.entries()) {
        this.pending.delete(id);
        clearTimeout(waiter.timer);
        waiter.reject(err);
      }
    };
    child.on("error", (err) => failAll(err));
    child.on("close", (code) => failAll(new Error(`agy-fast exited (${code})`)));
  }

  request(method, params = {}, options = {}) {
    this.start();
    const id = this.nextId++;
    const payload = `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`;
    const effectiveTimeout =
      Number.isFinite(options?.timeoutMs) && options.timeoutMs > 0
        ? options.timeoutMs
        : method === "search" && params?.waitIndex
          ? this.buildTimeoutMs
          : this.timeoutMs;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        try {
          this.proc?.kill();
        } catch {}
        reject(new Error(`agy-fast timeout on ${method}`));
      }, effectiveTimeout);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.proc.stdin.write(payload);
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  async close() {
    const child = this.proc;
    if (!child) return;
    try {
      await Promise.race([
        this.request("shutdown", {}),
        new Promise((resolve) => setTimeout(resolve, 1000))
      ]);
    } catch {}
    try {
      child.stdin.end();
    } catch {}
    if (child.exitCode !== null || child.signalCode !== null) {
      this.proc = null;
      return;
    }
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        try {
          child.kill();
        } catch {}
        resolve();
      }, 1500);
      t.unref?.();
      child.once("close", () => {
        clearTimeout(t);
        resolve();
      });
    });
    this.proc = null;
  }
}
