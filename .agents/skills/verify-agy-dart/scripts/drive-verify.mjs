#!/usr/bin/env node
/**
 * Zero-dependency ESM verification driver for agy-dart.
 * Drives real fast/mcp-server.mjs, context/server.js, hooks/pre-tool-use.mjs,
 * and hooks/stop.mjs against an isolated temp directory and writes evidence.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const WIRE_BUDGET_BYTES = 8800;
const RPC_TIMEOUT_MS = 15000;

function parseArgs(argv) {
  const opts = {
    evidenceDir: "",
    workspace: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".."),
    prefix: "verify"
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--evidence-dir" && i + 1 < argv.length) {
      opts.evidenceDir = argv[++i];
    } else if (arg === "--workspace" && i + 1 < argv.length) {
      opts.workspace = path.resolve(argv[++i]);
    } else if (arg === "--prefix" && i + 1 < argv.length) {
      opts.prefix = argv[++i].replace(/[^a-zA-Z0-9._-]/g, "_") || "verify";
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node drive-verify.mjs --evidence-dir <dir> [--workspace <repo-root>] [--prefix <label>]"
      );
      process.exit(0);
    }
  }
  if (!opts.evidenceDir) {
    throw new Error("Missing required --evidence-dir <dir> argument.");
  }
  opts.evidenceDir = path.resolve(opts.evidenceDir);
  return opts;
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function normalizePathForCompare(p) {
  let resolved = path.resolve(String(p || ""));
  try {
    resolved = fs.realpathSync(resolved);
  } catch {}
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

class StdioMcpClient {
  constructor(name, scriptPath, env, cwd, spawnedChildren) {
    this.name = name;
    this.scriptPath = scriptPath;
    this.child = spawn(process.execPath, [scriptPath], {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });
    spawnedChildren.add(this.child);
    this.stderrChunks = [];
    this.wireRecords = [];
    this.pending = new Map();
    this.nextId = 1;
    this.exited = new Promise((resolve) => {
      this.child.once("exit", (code, signal) => resolve({ code, signal }));
    });
    this.child.stderr.on("data", (chunk) => {
      this.stderrChunks.push(Buffer.from(chunk));
    });
    this.rl = readline.createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    this.rl.on("line", (line) => {
      if (!line.trim()) return;
      const wireBytes = Buffer.byteLength(line, "utf8");
      let msg;
      try {
        msg = JSON.parse(line);
      } catch (err) {
        return;
      }
      this.wireRecords.push({
        id: msg.id ?? null,
        method: msg.method ?? null,
        wireBytes
      });
      if (msg.id !== undefined && msg.id !== null && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        entry.resolve({ msg, wireBytes, elapsedMs: Number((performance.now() - entry.t0).toFixed(2)) });
      }
    });
  }

  request(method, params = {}) {
    const id = this.nextId++;
    const payload = { jsonrpc: "2.0", id, method, params };
    const line = JSON.stringify(payload) + "\n";
    return new Promise((resolve, reject) => {
      const t0 = performance.now();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${this.name}: timeout waiting for ${method} (id=${id})`));
      }, RPC_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer, t0 });
      this.child.stdin.write(line);
    });
  }

  notify(method, params = {}) {
    const payload = { jsonrpc: "2.0", method, params };
    this.child.stdin.write(JSON.stringify(payload) + "\n");
  }

  async close() {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(`${this.name}: closed while waiting for id=${id}`));
    }
    this.pending.clear();
    try {
      this.rl.close();
    } catch {}
    try {
      this.child.stdin.end();
    } catch {}
    const race = await Promise.race([
      this.exited,
      new Promise((resolve) => setTimeout(() => resolve(null), 2000))
    ]);
    if (race === null && !this.child.killed) {
      try {
        this.child.kill("SIGKILL");
      } catch {}
      await Promise.race([this.exited, new Promise((resolve) => setTimeout(resolve, 500))]);
    }
    return {
      stderrByteLength: Buffer.concat(this.stderrChunks).length,
      stderrText: Buffer.concat(this.stderrChunks).toString("utf8"),
      wireRecords: this.wireRecords
    };
  }
}

function runHookProcess(scriptPath, payload, env, cwd, spawnedChildren) {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const child = spawn(process.execPath, [scriptPath], {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });
    spawnedChildren.add(child);
    const stdoutChunks = [];
    const stderrChunks = [];
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {}
      reject(new Error(`Hook timeout: ${scriptPath}`));
    }, RPC_TIMEOUT_MS);

    child.stdout.on("data", (c) => stdoutChunks.push(Buffer.from(c)));
    child.stderr.on("data", (c) => stderrChunks.push(Buffer.from(c)));
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      const elapsedMs = Number((performance.now() - t0).toFixed(2));
      const stdoutText = Buffer.concat(stdoutChunks).toString("utf8");
      const stderrBuf = Buffer.concat(stderrChunks);
      resolve({
        exitCode: code,
        elapsedMs,
        stdoutText,
        stderrByteLength: stderrBuf.length,
        stderrText: stderrBuf.toString("utf8")
      });
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

async function driveFastServer(opts, env, fixtureDir, spawnedChildren) {
  const client = new StdioMcpClient(
    "agy-dart_fast",
    path.join(opts.workspace, "fast", "mcp-server.mjs"),
    env,
    fixtureDir,
    spawnedChildren
  );
  try {
    const init = await client.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "verify-agy-dart", version: "1.0.0" }
    });
    assert(init.msg.result?.serverInfo?.name, "fast initialize missing serverInfo");
    client.notify("notifications/initialized", {});

    const list = await client.request("tools/list", {});
    const toolNames = (list.msg.result?.tools || []).map((t) => t.name);
    for (const required of ["batch_search", "apply_edits", "read_slices", "run_checks"]) {
      assert(toolNames.includes(required), `fast tools/list missing ${required}`);
    }

    const searchRes = await client.request("tools/call", {
      name: "batch_search",
      arguments: {
        cwd: fixtureDir,
        queries: [
          { type: "text", pattern: "verifyTargetSymbol", outputMode: "content" },
          { type: "glob", pattern: "*.js" }
        ]
      }
    });
    assert(!searchRes.msg.result?.isError, "batch_search returned isError");
    const searchText = searchRes.msg.result?.content?.[0]?.text || "";
    assert(searchText.includes("verifyTargetSymbol"), "batch_search missing verifyTargetSymbol hit");
    assert(searchText.includes("sample.js"), "batch_search missing sample.js glob hit");

    const sliceRes = await client.request("tools/call", {
      name: "read_slices",
      arguments: {
        cwd: fixtureDir,
        outlines: ["sample.js"],
        lineRanges: ["sample.js:1-6"]
      }
    });
    assert(!sliceRes.msg.result?.isError, "read_slices returned isError");
    const sliceText = sliceRes.msg.result?.content?.[0]?.text || "";
    assert(sliceText.includes("verifyTargetSymbol"), "read_slices missing sample.js symbol/lines");

    const closed = await client.close();
    assert(closed.stderrByteLength === 0, `fast stderr non-zero (${closed.stderrByteLength} B): ${closed.stderrText}`);
    const maxWireBytes = Math.max(0, ...closed.wireRecords.map((r) => r.wireBytes));
    assert(maxWireBytes <= WIRE_BUDGET_BYTES, `fast wireBytes exceeded ${WIRE_BUDGET_BYTES}: ${maxWireBytes}`);

    return {
      status: "PASS",
      stderrByteLength: closed.stderrByteLength,
      maxWireBytes,
      wireBudgetBytes: WIRE_BUDGET_BYTES,
      toolNames,
      calls: {
        initialize: { elapsedMs: init.elapsedMs, wireBytes: init.wireBytes, serverInfo: init.msg.result.serverInfo },
        toolsList: { elapsedMs: list.elapsedMs, wireBytes: list.wireBytes, count: toolNames.length },
        batch_search: { elapsedMs: searchRes.elapsedMs, wireBytes: searchRes.wireBytes, preview: searchText.slice(0, 400) },
        read_slices: { elapsedMs: sliceRes.elapsedMs, wireBytes: sliceRes.wireBytes, preview: sliceText.slice(0, 400) }
      }
    };
  } catch (err) {
    await client.close().catch(() => {});
    throw err;
  }
}

async function driveContextServer(opts, env, fixtureDir, expectedDbPath, spawnedChildren) {
  const client = new StdioMcpClient(
    "agy-dart_context",
    path.join(opts.workspace, "context", "server.js"),
    env,
    fixtureDir,
    spawnedChildren
  );
  try {
    const init = await client.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "verify-agy-dart", version: "1.0.0" }
    });
    assert(init.msg.result?.serverInfo?.name, "context initialize missing serverInfo");
    client.notify("notifications/initialized", {});

    const list = await client.request("tools/list", {});
    const toolNames = (list.msg.result?.tools || []).map((t) => t.name);
    for (const required of ["ctx_doctor", "ctx_index", "ctx_search", "ctx_execute", "ctx_batch"]) {
      assert(toolNames.includes(required), `context tools/list missing ${required}`);
    }

    const doctorRes = await client.request("tools/call", {
      name: "ctx_doctor",
      arguments: { cwd: fixtureDir }
    });
    assert(!doctorRes.msg.result?.isError, "ctx_doctor returned isError");
    const doctorText = doctorRes.msg.result?.content?.[0]?.text || "";
    const doctorJson = JSON.parse(doctorText);
    const normExpectedDb = normalizePathForCompare(expectedDbPath);
    const normActualDb = normalizePathForCompare(doctorJson?.doctor?.dbPath || "");
    assert(
      normActualDb === normExpectedDb,
      `ctx_doctor dbPath not isolated to temp dir (expected=${normExpectedDb}, actual=${normActualDb})`
    );

    const sampleMd = path.join(fixtureDir, "sample.md");
    const indexRes = await client.request("tools/call", {
      name: "ctx_index",
      arguments: {
        cwd: fixtureDir,
        path: sampleMd,
        label: "verify-fixture"
      }
    });
    assert(!indexRes.msg.result?.isError, "ctx_index returned isError");
    const indexText = indexRes.msg.result?.content?.[0]?.text || "";

    const searchRes = await client.request("tools/call", {
      name: "ctx_search",
      arguments: {
        cwd: fixtureDir,
        queries: ["agyDartVerifyToken"],
        scope: "all"
      }
    });
    assert(!searchRes.msg.result?.isError, "ctx_search returned isError");
    const searchText = searchRes.msg.result?.content?.[0]?.text || "";
    assert(searchText.includes("agyDartVerifyToken"), "ctx_search missing indexed agyDartVerifyToken");

    const closed = await client.close();
    assert(closed.stderrByteLength === 0, `context stderr non-zero (${closed.stderrByteLength} B): ${closed.stderrText}`);
    const maxWireBytes = Math.max(0, ...closed.wireRecords.map((r) => r.wireBytes));
    assert(maxWireBytes <= WIRE_BUDGET_BYTES, `context wireBytes exceeded ${WIRE_BUDGET_BYTES}: ${maxWireBytes}`);

    return {
      status: "PASS",
      stderrByteLength: closed.stderrByteLength,
      maxWireBytes,
      wireBudgetBytes: WIRE_BUDGET_BYTES,
      isolatedDbPath: expectedDbPath,
      toolNames,
      calls: {
        initialize: { elapsedMs: init.elapsedMs, wireBytes: init.wireBytes, serverInfo: init.msg.result.serverInfo },
        toolsList: { elapsedMs: list.elapsedMs, wireBytes: list.wireBytes, count: toolNames.length },
        ctx_doctor: { elapsedMs: doctorRes.elapsedMs, wireBytes: doctorRes.wireBytes, preview: doctorText.slice(0, 500) },
        ctx_index: { elapsedMs: indexRes.elapsedMs, wireBytes: indexRes.wireBytes, preview: indexText.slice(0, 400) },
        ctx_search: { elapsedMs: searchRes.elapsedMs, wireBytes: searchRes.wireBytes, preview: searchText.slice(0, 400) }
      }
    };
  } catch (err) {
    await client.close().catch(() => {});
    throw err;
  }
}

async function driveLifecycleHooks(opts, env, fixtureDir, spawnedChildren) {
  const sampleJs = path.join(fixtureDir, "sample.js");
  const preToolPayload = {
    toolCall: {
      name: "read_file",
      args: {
        Path: sampleJs,
        StartLine: 1,
        EndLine: 10
      }
    },
    conversationId: "verify-conv-1"
  };
  const preRes = await runHookProcess(
    path.join(opts.workspace, "hooks", "pre-tool-use.mjs"),
    preToolPayload,
    env,
    fixtureDir,
    spawnedChildren
  );
  assert(preRes.exitCode === 0, `pre-tool-use.mjs exited ${preRes.exitCode}`);
  assert(preRes.stderrByteLength === 0, `pre-tool-use.mjs stderr non-zero (${preRes.stderrByteLength} B): ${preRes.stderrText}`);
  const preJson = JSON.parse(preRes.stdoutText.trim());
  assert(preJson.decision === "allow", `pre-tool-use.mjs unexpected decision: ${preRes.stdoutText}`);

  const stopPayload = {
    conversationId: "verify-conv-1",
    terminationReason: "COMPLETED"
  };
  const stopRes = await runHookProcess(
    path.join(opts.workspace, "hooks", "stop.mjs"),
    stopPayload,
    env,
    fixtureDir,
    spawnedChildren
  );
  assert(stopRes.exitCode === 0, `stop.mjs exited ${stopRes.exitCode}`);
  assert(stopRes.stderrByteLength === 0, `stop.mjs stderr non-zero (${stopRes.stderrByteLength} B): ${stopRes.stderrText}`);
  const stopJson = JSON.parse(stopRes.stdoutText.trim());
  assert(stopJson.decision === "allow", `stop.mjs unexpected decision: ${stopRes.stdoutText}`);
  assert(!Object.hasOwn(stopJson, "reason"), `stop.mjs must not emit reason field: ${stopRes.stdoutText}`);

  return {
    status: "PASS",
    preToolUse: {
      exitCode: preRes.exitCode,
      elapsedMs: preRes.elapsedMs,
      stderrByteLength: preRes.stderrByteLength,
      stdout: preJson
    },
    stop: {
      exitCode: stopRes.exitCode,
      elapsedMs: stopRes.elapsedMs,
      stderrByteLength: stopRes.stderrByteLength,
      stdout: stopJson
    }
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(opts.evidenceDir, { recursive: true });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dart-verify-"));
  const fixtureDir = path.join(tmpDir, "fixture");
  const dbPath = path.join(tmpDir, "context.db");
  const configPath = path.join(tmpDir, "config.json");
  const spawnedChildren = new Set();

  try {
    fs.mkdirSync(fixtureDir, { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify({ dbPath }, null, 2), "utf8");
    fs.writeFileSync(
      path.join(fixtureDir, "sample.js"),
      [
        "export function verifyTargetSymbol(input) {",
        "  const normalized = String(input || '').trim();",
        "  return { ok: normalized.length > 0, value: normalized };",
        "}",
        ""
      ].join("\n"),
      "utf8"
    );
    fs.writeFileSync(
      path.join(fixtureDir, "sample.md"),
      [
        "# Verify Fixture Document",
        "",
        "## Isolated FTS5 Section",
        "",
        "Unique verification token: agyDartVerifyToken.",
        ""
      ].join("\n"),
      "utf8"
    );

    const isolatedEnv = {
      ...process.env,
      AGY_DART_DB_PATH: dbPath,
      AGY_DART_CONFIG_PATH: configPath,
      AGY_DART_DISABLE_COMPILE_CACHE: "1"
    };

    const fastReport = await driveFastServer(opts, isolatedEnv, fixtureDir, spawnedChildren);
    const contextReport = await driveContextServer(opts, isolatedEnv, fixtureDir, dbPath, spawnedChildren);
    const hooksReport = await driveLifecycleHooks(opts, isolatedEnv, fixtureDir, spawnedChildren);

    const writeEvidence = (suffix, data) => {
      const target = path.join(opts.evidenceDir, `${opts.prefix}--${suffix}.json`);
      fs.writeFileSync(target, JSON.stringify(data, null, 2) + "\n", "utf8");
      return target;
    };

    const fastFile = writeEvidence("mcp-fast", fastReport);
    const contextFile = writeEvidence("mcp-context", contextReport);
    const hooksFile = writeEvidence("lifecycle-hooks", hooksReport);
    const summaryFile = writeEvidence("summary", {
      status: "PASS",
      timestamp: new Date().toISOString(),
      nodeVersion: process.version,
      workspace: opts.workspace,
      isolatedTmpDir: tmpDir,
      evidenceFiles: [fastFile, contextFile, hooksFile]
    });

    console.log(
      JSON.stringify(
        {
          status: "PASS",
          evidenceDir: opts.evidenceDir,
          files: [fastFile, contextFile, hooksFile, summaryFile],
          fastMaxWireBytes: fastReport.maxWireBytes,
          contextMaxWireBytes: contextReport.maxWireBytes,
          stderrBytesTotal:
            fastReport.stderrByteLength +
            contextReport.stderrByteLength +
            hooksReport.preToolUse.stderrByteLength +
            hooksReport.stop.stderrByteLength
        },
        null,
        2
      )
    );
  } finally {
    for (const child of spawnedChildren) {
      if (!child.killed && child.exitCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {}
      }
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
