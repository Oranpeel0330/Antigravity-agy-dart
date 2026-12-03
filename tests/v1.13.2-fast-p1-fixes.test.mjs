import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

import {
  commitPlannedWrites,
  runApplyEdits,
  runReadSlices
} from "../fast/mcp-server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const FAST_SERVER_PATH = path.join(ROOT, "fast", "mcp-server.mjs");
const execFileAsync = promisify(execFile);

test("apply_edits coordinates independent MCP processes through planning and commit", async () => {
  const cwd = makeTmpDir();
  const shared = path.join(cwd, "shared.txt");
  const childProgram = `
    import { runApplyEdits } from ${JSON.stringify(pathToFileURL(FAST_SERVER_PATH).href)};
    const [cwd, budget] = process.argv.slice(1);
    const result = await runApplyEdits({
      cwd, edits: [{ path: "shared.txt", hunks: [{ target: "second=0", replacement: "second=1" }] }]
    }, { budgetMs: Number(budget) });
    console.log(JSON.stringify(result));`;
  const runChild = async (budget) => {
    const { stdout } = await execFileAsync(process.execPath, ["--input-type=module", "-e", childProgram, cwd, String(budget)], {
      windowsHide: true, timeout: 8000
    });
    return JSON.parse(stdout);
  };
  try {
    fs.writeFileSync(shared, "first=0\nsecond=0\n");
    const holder = await runApplyEdits({
      cwd, edits: [{ path: "shared.txt", hunks: [{ target: "first=0", replacement: "first=1" }] }]
    }, { _beforeCommit: async () => {
      const blocked = await runChild(150);
      assert.equal(blocked.isError, true);
      assert.match(blocked.text, /timed out waiting for concurrent file edits/i);
      assert.equal(fs.readFileSync(shared, "utf8"), "first=0\nsecond=0\n");
    } });
    assert.equal(holder.isError, false, holder.text);
    const retried = await runChild(3000);
    assert.equal(retried.isError, false, retried.text);
    assert.equal(fs.readFileSync(shared, "utf8"), "first=1\nsecond=1\n");

    // Exit in the middle of a transaction, without giving the holder any cleanup time.
    const crash = `
      import { runApplyEdits } from ${JSON.stringify(pathToFileURL(FAST_SERVER_PATH).href)};
      await runApplyEdits({
        cwd: process.argv[1], edits:[{path:"shared.txt",hunks:[{target:"first=1",replacement:"uncommitted"}]}]
      }, {_beforeCommit: () => process.exit(23)});`;
    await assert.rejects(execFileAsync(process.execPath, ["--input-type=module", "-e", crash, cwd], {
      windowsHide: true, timeout: 8000
    }), { code: 23 });
    const afterCrash = await runApplyEdits({
      cwd, edits: [{ path: "shared.txt", hunks: [{ target: "first=1", replacement: "recovered" }] }]
    }, { budgetMs: 1000 });
    assert.equal(afterCrash.isError, false, afterCrash.text);
  } finally {
    cleanTmpDir(cwd);
  }
});

test("apply_edits preserves externally created and replaced files during commit and rollback", async () => {
  const cwd = fs.realpathSync.native(makeTmpDir());
  try {
    const target = path.join(cwd, "created.txt");
    const oldFile = path.join(cwd, "existing.txt");
    fs.writeFileSync(oldFile, "initial");
    const edit = { cwd, edits: [
      { path: "created.txt", create: "ours", overwrite: true },
      { path: "existing.txt", hunks: [{ target: "initial", replacement: "new" }] }
    ] };
    const conflict = await runApplyEdits(edit, { _beforeCommit: () => fs.writeFileSync(target, "new from editor") });
    assert.equal(conflict.isError, true);
    assert.match(conflict.text, /created concurrently/);
    assert.equal(fs.readFileSync(target, "utf8"), "new from editor");
    fs.unlinkSync(target);

    const ops = fs.promises;
    const lateCreate = await runApplyEdits(edit, { _fs: {
      ...ops,
      link: async (src, dest) => {
        await ops.writeFile(dest, "new after freshness check");
        return ops.link(src, dest);
      }
    } });
    assert.equal(lateCreate.isError, true);
    assert.match(lateCreate.text, /created concurrently/);
    assert.equal(fs.readFileSync(target, "utf8"), "new after freshness check");
    fs.unlinkSync(target);

    const changedBeforeRollback = await runApplyEdits(edit, { _fs: {
      ...ops,
      rename: async (src, dest) => {
        if (dest !== oldFile) return ops.rename(src, dest);
        await ops.writeFile(target, "editor saved after create");
        throw Object.assign(new Error("second file unavailable"), { code: "EIO" });
      }
    } });
    assert.equal(changedBeforeRollback.isError, true);
    assert.match(changedBeforeRollback.text, /partial rollback failed.*preserving the newer file/);
    assert.equal(fs.readFileSync(target, "utf8"), "editor saved after create");
    assert.equal(fs.readFileSync(oldFile, "utf8"), "initial");
    fs.unlinkSync(target);

    const noHardLinks = await runApplyEdits(edit, { _fs: {
      ...ops,
      link: async () => { throw Object.assign(new Error("unsupported"), { code: "ENOTSUP" }); },
      copyFile: async (src, dest, mode) => {
        assert.equal(mode, fs.constants.COPYFILE_EXCL);
        return ops.copyFile(src, dest, mode);
      }
    } });
    assert.equal(noHardLinks.isError, false, noHardLinks.text);
    assert.equal(fs.readFileSync(target, "utf8"), "ours");
    assert.equal(fs.readFileSync(oldFile, "utf8"), "new");
  } finally {
    cleanTmpDir(cwd);
  }
});

test("rollback preserves editor saves to existing files and restores interrupted in-place writes", async () => {
  const cwd = fs.realpathSync.native(makeTmpDir());
  const ops = fs.promises;
  const first = path.join(cwd, "first.txt");
  const second = path.join(cwd, "second.txt");
  const edit = { cwd, edits: [
    { path: "first.txt", hunks: [{ target: "first original", replacement: "first committed" }] },
    { path: "second.txt", hunks: [{ target: "second original", replacement: "second committed" }] }
  ] };
  try {
    for (const replaceIdentity of [false, true]) {
      await ops.writeFile(first, "first original");
      await ops.writeFile(second, "second original");
      const result = await runApplyEdits(edit, { _fs: { ...ops, rename: async (src, dest) => {
        await ops.rename(src, dest);
        if (dest !== first) return;
        if (replaceIdentity) {
          const replacement = path.join(cwd, "editor.tmp");
          await ops.writeFile(replacement, "first committed");
          await ops.rename(replacement, first);
        } else {
          await ops.writeFile(first, "first from editor");
        }
        await ops.writeFile(second, "second from editor");
      } } });
      assert.equal(result.isError, true);
      assert.match(result.text, /partial rollback failed for: first\.txt.*preserving the newer file/);
      assert.match(result.text, /Concurrent modification detected for second\.txt/);
      assert.equal(await ops.readFile(first, "utf8"), replaceIdentity ? "first committed" : "first from editor");
      assert.equal(await ops.readFile(second, "utf8"), "second from editor");
    }

    for (const anotherSave of [false, true]) {
      await ops.writeFile(first, "first original");
      const interrupted = await runApplyEdits({ cwd, edits: [edit.edits[0]] }, { _fs: {
        ...ops,
        rename: async () => { throw Object.assign(new Error("file in use"), { code: "EBUSY" }); },
        writeFile: async (target, contents, ...args) => {
          if (target !== first || typeof contents !== "string") return ops.writeFile(target, contents, ...args);
          await ops.writeFile(target, contents.slice(0, 6));
          if (anotherSave) await ops.writeFile(target, "independent editor save");
          throw Object.assign(new Error("interrupted write"), { code: "EIO" });
        }
      } });
      assert.equal(interrupted.isError, true);
      assert.match(interrupted.text, anotherSave ? /preserving the newer file/ : /changes rolled back/);
      assert.equal(await ops.readFile(first, "utf8"), anotherSave ? "independent editor save" : "first original");
    }
  } finally {
    cleanTmpDir(cwd);
  }
});

function makeTmpDir(prefix = "agy-v1132-fast-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanTmpDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  } catch {}
}

const BASE_CLEAN_ENV = {
  ANTIGRAVITY_CONVERSATION_ID: "",
  ANTIGRAVITY_PARENT_CONVERSATION_ID: "",
  ANTIGRAVITY_ROOT_CONVERSATION_ID: "",
  CONVERSATION_ID: "",
  ANTIGRAVITY_SUBAGENT: "",
  ANTIGRAVITY_WORKSPACE_ROOT: "",
  VSCODE_CWD: "",
  AGY_DART_WORKSPACE: "",
  AGY_DART_DEFAULT_CWD: "",
  AGY_DART_DISABLE_COMPILE_CACHE: "1",
  AGY_DART_ROOTS_TIMEOUT_MS: "200"
};

function createBidirectionalMcpClient(scriptPath, { cwd = ROOT, env = {}, onServerRequest = null } = {}) {
  const child = spawn(process.execPath, [scriptPath], {
    cwd,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    env: { ...process.env, ...BASE_CLEAN_ENV, ...env }
  });
  let stderr = "";
  let buf = "";
  const pending = new Map();
  const serverRequests = [];
  let nextId = 1;

  child.stderr.on("data", (d) => {
    stderr += d.toString("utf8");
  });

  child.stdout.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    let nl;
    while ((nl = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (Array.isArray(msg)) {
        for (const item of msg) {
          if (item && item.id !== undefined && pending.has(item.id)) {
            const { resolve, timer } = pending.get(item.id);
            clearTimeout(timer);
            pending.delete(item.id);
            resolve(item);
          }
        }
        continue;
      }
      if (msg && typeof msg.method === "string" && msg.id !== undefined) {
        serverRequests.push(msg);
        if (typeof onServerRequest === "function") {
          Promise.resolve(onServerRequest(msg)).then((reply) => {
            if (reply !== undefined) {
              child.stdin.write(JSON.stringify(reply) + "\n");
            }
          });
        }
        continue;
      }
      if (msg && msg.id !== undefined && pending.has(msg.id)) {
        const { resolve, timer } = pending.get(msg.id);
        clearTimeout(timer);
        pending.delete(msg.id);
        resolve(msg);
      }
    }
  });

  return {
    serverRequests,
    getStderr: () => stderr,
    sendRaw(obj) {
      child.stdin.write(JSON.stringify(obj) + "\n");
    },
    request(method, params, timeoutMs = 8000) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`MCP request '${method}' timed out. stderr=${stderr}`));
        }, timeoutMs);
        timer.unref();
        pending.set(id, { resolve, timer });
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      });
    },
    sendBatch(requests, timeoutMs = 8000) {
      const batch = [];
      const promises = requests.map(({ method, params }) => {
        const id = nextId++;
        batch.push({ jsonrpc: "2.0", id, method, params });
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error(`Batch MCP request '${method}' timed out. stderr=${stderr}`));
          }, timeoutMs);
          timer.unref();
          pending.set(id, { resolve, timer });
        });
      });
      child.stdin.write(JSON.stringify(batch) + "\n");
      return Promise.all(promises);
    },
    close() {
      return new Promise((resolve) => {
        const killTimer = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {}
          resolve();
        }, 2000);
        killTimer.unref();
        child.once("close", () => {
          clearTimeout(killTimer);
          resolve();
        });
        try {
          child.stdin.end();
        } catch {
          resolve();
        }
      });
    }
  };
}

test("P1 #1: workspace root switch A -> B via list_changed writes ONLY to B and rejects ambiguous/empty/unconfirmed roots", async () => {
  const tmpDir = makeTmpDir("agy-p1-roots-");
  try {
    const wsA = path.join(tmpDir, "workspace-a");
    const wsB = path.join(tmpDir, "workspace-b");
    const wsC = path.join(tmpDir, "workspace-c");
    const dbPath = path.join(tmpDir, "fast-p1.db");
    const cfgPath = path.join(tmpDir, "nonexistent-config.json");
    fs.mkdirSync(wsA, { recursive: true });
    fs.mkdirSync(wsB, { recursive: true });
    fs.mkdirSync(wsC, { recursive: true });

    const originalA = Buffer.from("WORKSPACE_TARGET\nowner=A\n", "utf8");
    const originalB = Buffer.from("WORKSPACE_TARGET\nowner=B\n", "utf8");
    const originalC = Buffer.from("WORKSPACE_TARGET\nowner=C\n", "utf8");
    fs.writeFileSync(path.join(wsA, "target.txt"), originalA);
    fs.writeFileSync(path.join(wsB, "target.txt"), originalB);
    fs.writeFileSync(path.join(wsC, "target.txt"), originalC);

    let currentRoots = [wsB];
    let dropRootsResponse = false;
    let rootsErrorCode = null;

    // 1A. Start MCP server with cwd=wsA, VSCODE_CWD=wsA, and initialize rootUri=wsA.
    //     Then send notifications/roots/list_changed and return wsB from roots/list.
    //     Omitted-cwd apply_edits MUST edit ONLY wsB while wsA stays byte-identical.
    const client = createBidirectionalMcpClient(FAST_SERVER_PATH, {
      cwd: wsA,
      env: {
        AGY_DART_DB_PATH: dbPath,
        AGY_DART_CONFIG_PATH: cfgPath,
        VSCODE_CWD: wsA
      },
      onServerRequest: (req) => {
        if (req.method !== "roots/list") return undefined;
        if (dropRootsResponse) return undefined;
        if (rootsErrorCode) {
          return { jsonrpc: "2.0", id: req.id, error: { code: rootsErrorCode, message: "roots/list failed" } };
        }
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: {
            roots: currentRoots.map((dir, i) => ({ uri: pathToFileURL(dir).href, name: `ws-${i}` }))
          }
        };
      }
    });

    try {
      await client.request("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: { roots: { listChanged: true } },
        rootUri: pathToFileURL(wsA).href,
        clientInfo: { name: "p1-roots-test", version: "1.0" }
      });

      // Switch workspace from A -> B
      currentRoots = [wsB];
      client.sendRaw({ jsonrpc: "2.0", method: "notifications/roots/list_changed" });

      const editB = await client.request("tools/call", {
        name: "apply_edits",
        arguments: {
          edits: [{ path: "target.txt", hunks: [{ target: "WORKSPACE_TARGET", replacement: "EDITED_IN_B" }] }]
        }
      });
      assert.equal(editB.result.isError, false, editB.result.content[0].text);
      assert.equal(
        fs.readFileSync(path.join(wsA, "target.txt")).equals(originalA),
        true,
        "Workspace A must stay byte-identical after switching to B"
      );
      assert.equal(fs.readFileSync(path.join(wsB, "target.txt"), "utf8"), "EDITED_IN_B\nowner=B\n");

      // Duplicate roots pointing to same dir (wsB twice) must deduplicate to unique wsB
      currentRoots = [wsB, wsB];
      client.sendRaw({ jsonrpc: "2.0", method: "notifications/roots/list_changed" });
      const editBDedup = await client.request("tools/call", {
        name: "apply_edits",
        arguments: {
          edits: [{ path: "target.txt", hunks: [{ target: "EDITED_IN_B", replacement: "EDITED_IN_B_DEDUP" }] }]
        }
      });
      assert.equal(editBDedup.result.isError, false, editBDedup.result.content[0].text);
      assert.equal(fs.readFileSync(path.join(wsB, "target.txt"), "utf8"), "EDITED_IN_B_DEDUP\nowner=B\n");

      // 1B. Ambiguous roots [wsA, wsB] (outside plugin dir!) MUST fail fast on BOTH apply_edits and batch_search
      currentRoots = [wsA, wsB];
      client.sendRaw({ jsonrpc: "2.0", method: "notifications/roots/list_changed" });

      const ambigEdit = await client.request("tools/call", {
        name: "apply_edits",
        arguments: {
          edits: [{ path: "target.txt", hunks: [{ target: "owner=A", replacement: "owner=HACKED" }] }]
        }
      });
      assert.equal(ambigEdit.result.isError, true, "Ambiguous [A, B] roots must reject apply_edits");
      assert.match(ambigEdit.result.content[0].text, /2 active workspaces detected/i);
      assert.match(ambigEdit.result.content[0].text, /\bcwd\b/i);
      assert.equal(fs.readFileSync(path.join(wsA, "target.txt")).equals(originalA), true);

      const ambigSearch = await client.request("tools/call", {
        name: "batch_search",
        arguments: { queries: [{ type: "glob", pattern: "*.txt" }] }
      });
      assert.equal(ambigSearch.result.isError, true, "Ambiguous [A, B] roots must fail fast even outside plugin dir");
      assert.match(ambigSearch.result.content[0].text, /2 active workspaces detected/i);

      // 1C. Empty roots after list_changed MUST NOT fall back to stale VSCODE_CWD (wsA) or process.cwd() (wsA)
      currentRoots = [];
      client.sendRaw({ jsonrpc: "2.0", method: "notifications/roots/list_changed" });
      const emptyEdit = await client.request("tools/call", {
        name: "apply_edits",
        arguments: {
          edits: [{ path: "target.txt", hunks: [{ target: "owner=A", replacement: "owner=STALE_EMPTY" }] }]
        }
      });
      assert.equal(emptyEdit.result.isError, true, "Empty roots after list_changed must reject write");
      assert.match(emptyEdit.result.content[0].text, /Workspace root could not be determined/);
      assert.equal(fs.readFileSync(path.join(wsA, "target.txt")).equals(originalA), true);

      // 1D. Timeout after list_changed MUST NOT fall back to stale VSCODE_CWD or process.cwd()
      dropRootsResponse = true;
      client.sendRaw({ jsonrpc: "2.0", method: "notifications/roots/list_changed" });
      const timeoutEdit = await client.request("tools/call", {
        name: "apply_edits",
        arguments: {
          edits: [{ path: "target.txt", hunks: [{ target: "owner=A", replacement: "owner=STALE_TIMEOUT" }] }]
        }
      });
      assert.equal(timeoutEdit.result.isError, true, "Timed-out roots/list after list_changed must reject write");
      assert.match(timeoutEdit.result.content[0].text, /Workspace root could not be determined/);
      assert.equal(fs.readFileSync(path.join(wsA, "target.txt")).equals(originalA), true);
      dropRootsResponse = false;

      // 1E. Error after list_changed MUST NOT fall back to stale VSCODE_CWD or process.cwd()
      rootsErrorCode = -32603;
      client.sendRaw({ jsonrpc: "2.0", method: "notifications/roots/list_changed" });
      const errEdit = await client.request("tools/call", {
        name: "apply_edits",
        arguments: {
          edits: [{ path: "target.txt", hunks: [{ target: "owner=A", replacement: "owner=STALE_ERROR" }] }]
        }
      });
      assert.equal(errEdit.result.isError, true, "Failed roots/list after list_changed must reject write");
      assert.match(errEdit.result.content[0].text, /Workspace root could not be determined/);
      assert.equal(fs.readFileSync(path.join(wsA, "target.txt")).equals(originalA), true);
      rootsErrorCode = null;
      currentRoots = [wsC];
      const recovered = await client.request("tools/call", {
        name: "apply_edits",
        arguments: { edits: [{ path: "recovered.txt", create: "fresh workspace" }] }
      });
      assert.equal(recovered.result.isError, false, recovered.result.content[0].text);
      assert.equal(fs.readFileSync(path.join(wsC, "recovered.txt"), "utf8"), "fresh workspace");
      assert.equal(fs.existsSync(path.join(wsA, "recovered.txt")), false);

      rootsErrorCode = -32601;
      client.sendRaw({ jsonrpc: "2.0", method: "notifications/roots/list_changed" });

      // Explicit cwd still works even while roots are invalidated/unconfirmed
      const explicitC = await client.request("tools/call", {
        name: "apply_edits",
        arguments: {
          cwd: wsC,
          edits: [{ path: "target.txt", hunks: [{ target: "WORKSPACE_TARGET", replacement: "EXPLICIT_C" }] }]
        }
      });
      assert.equal(explicitC.result.isError, false, explicitC.result.content[0].text);
      assert.equal(fs.readFileSync(path.join(wsC, "target.txt"), "utf8"), "EXPLICIT_C\nowner=C\n");
    } finally {
      await client.close();
    }

    // 1F. Mid-flight notifications/roots/list_changed while roots/list is pending re-queries for new epoch (writes ONLY to C)
    fs.writeFileSync(path.join(wsC, "target.txt"), originalC);
    let midFlightCount = 0;
    const midClient = createBidirectionalMcpClient(FAST_SERVER_PATH, {
      cwd: wsA,
      env: { AGY_DART_DB_PATH: dbPath, AGY_DART_CONFIG_PATH: cfgPath, VSCODE_CWD: wsA },
      onServerRequest: (req) => {
        if (req.method !== "roots/list") return undefined;
        midFlightCount += 1;
        if (midFlightCount === 1) {
          // While request #1 is in flight, notify list_changed to switch to wsC and drop stale reply
          midClient.sendRaw({ jsonrpc: "2.0", method: "notifications/roots/list_changed" });
          return undefined;
        }
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: { roots: [{ uri: pathToFileURL(wsC).href, name: "ws-c" }] }
        };
      }
    });
    try {
      await midClient.request("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: { roots: { listChanged: true } },
        clientInfo: { name: "mid-flight-test", version: "1.0" }
      });
      const resMid = await midClient.request("tools/call", {
        name: "apply_edits",
        arguments: {
          edits: [{ path: "target.txt", hunks: [{ target: "WORKSPACE_TARGET", replacement: "MID_FLIGHT_C" }] }]
        }
      });
      assert.equal(resMid.result.isError, false, resMid.result.content[0].text);
      assert.equal(midFlightCount, 2, "Mid-flight list_changed should re-query roots/list for the new epoch");
      assert.equal(fs.readFileSync(path.join(wsA, "target.txt")).equals(originalA), true);
      assert.equal(fs.readFileSync(path.join(wsC, "target.txt"), "utf8"), "MID_FLIGHT_C\nowner=C\n");
    } finally {
      await midClient.close();
    }

    // 1F-bis. Repeated mid-flight list_changed (2 consecutive epoch bumps) fails closed instead of falling back to stale A
    let doubleMidCount = 0;
    const doubleMidClient = createBidirectionalMcpClient(FAST_SERVER_PATH, {
      cwd: wsA,
      env: { AGY_DART_DB_PATH: dbPath, AGY_DART_CONFIG_PATH: cfgPath, VSCODE_CWD: wsA },
      onServerRequest: (req) => {
        if (req.method !== "roots/list") return undefined;
        doubleMidCount += 1;
        if (doubleMidCount <= 2) {
          doubleMidClient.sendRaw({ jsonrpc: "2.0", method: "notifications/roots/list_changed" });
          return undefined;
        }
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: { roots: [{ uri: pathToFileURL(wsC).href, name: "ws-c" }] }
        };
      }
    });
    try {
      await doubleMidClient.request("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: { roots: { listChanged: true } },
        clientInfo: { name: "double-mid-test", version: "1.0" }
      });
      const resDoubleMid = await doubleMidClient.request("tools/call", {
        name: "apply_edits",
        arguments: {
          edits: [{ path: "target.txt", hunks: [{ target: "owner=A", replacement: "owner=STALE_DOUBLE" }] }]
        }
      });
      assert.equal(resDoubleMid.result.isError, true, "Repeated mid-flight epoch changes must fail closed");
      assert.match(resDoubleMid.result.content[0].text, /Workspace root could not be determined/);
      assert.equal(fs.readFileSync(path.join(wsA, "target.txt")).equals(originalA), true);
    } finally {
      await doubleMidClient.close();
    }

    // 1G. Unconfirmed root (no rootUri, no roots capability, no VSCODE_CWD, no defaultCwd) rejects omitted-cwd apply_edits
    const unconfirmedClient = createBidirectionalMcpClient(FAST_SERVER_PATH, {
      cwd: wsA,
      env: { AGY_DART_DB_PATH: dbPath, AGY_DART_CONFIG_PATH: cfgPath }
    });
    try {
      await unconfirmedClient.request("initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "unconfirmed-test", version: "1.0" }
      });
      const unconfEdit = await unconfirmedClient.request("tools/call", {
        name: "apply_edits",
        arguments: {
          edits: [{ path: "target.txt", hunks: [{ target: "owner=A", replacement: "owner=UNCONFIRMED" }] }]
        }
      });
      assert.equal(unconfEdit.result.isError, true, "Unconfirmed fallback cwd must refuse apply_edits writes");
      assert.match(unconfEdit.result.content[0].text, /Workspace root could not be confirmed/i);
      assert.equal(fs.readFileSync(path.join(wsA, "target.txt")).equals(originalA), true);
    } finally {
      await unconfirmedClient.close();
    }

    // 1H. initialize with 2 workspaceFolders [wsA, wsB] fails fast instead of silently picking index 0
    const initAmbigClient = createBidirectionalMcpClient(FAST_SERVER_PATH, {
      cwd: wsA,
      env: { AGY_DART_DB_PATH: dbPath, AGY_DART_CONFIG_PATH: cfgPath }
    });
    try {
      await initAmbigClient.request("initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        workspaceFolders: [
          { uri: pathToFileURL(wsA).href, name: "a" },
          { uri: pathToFileURL(wsB).href, name: "b" }
        ],
        clientInfo: { name: "init-ambig-test", version: "1.0" }
      });
      const initAmbigEdit = await initAmbigClient.request("tools/call", {
        name: "apply_edits",
        arguments: {
          edits: [{ path: "target.txt", hunks: [{ target: "owner=A", replacement: "owner=PICKED0" }] }]
        }
      });
      assert.equal(initAmbigEdit.result.isError, true, "Ambiguous initialize.workspaceFolders must reject writes");
      assert.match(initAmbigEdit.result.content[0].text, /2 active workspaces detected/i);
      assert.equal(fs.readFileSync(path.join(wsA, "target.txt")).equals(originalA), true);
    } finally {
      await initAmbigClient.close();
    }
  } finally {
    cleanTmpDir(tmpDir);
  }
});

test("P1 #2: concurrent apply_edits preserves all edits (direct + live JSON-RPC) and CAS detects external mid-commit writes", async () => {
  const tmpDir = makeTmpDir("agy-p1-conc-");
  try {
    const dbPath = path.join(tmpDir, "fast-conc.db");
    const cfgPath = path.join(tmpDir, "nonexistent-config.json");

    // 2A. Direct concurrent runApplyEdits on different lines of the same file (4-way + cross-file deadlock check)
    const sharedDirect = path.join(tmpDir, "shared-direct.txt");
    fs.writeFileSync(sharedDirect, "line1=OLD\nline2=OLD\nline3=OLD\nline4=OLD\n", "utf8");

    const directResults = await Promise.all([
      runApplyEdits({ cwd: tmpDir, edits: [{ path: "shared-direct.txt", hunks: [{ target: "line1=OLD", replacement: "line1=NEW_1" }] }] }),
      runApplyEdits({ cwd: tmpDir, edits: [{ path: "shared-direct.txt", hunks: [{ target: "line2=OLD", replacement: "line2=NEW_2" }] }] }),
      runApplyEdits({ cwd: tmpDir, edits: [{ path: "shared-direct.txt", hunks: [{ target: "line3=OLD", replacement: "line3=NEW_3" }] }] }),
      runApplyEdits({ cwd: tmpDir, edits: [{ path: "shared-direct.txt", hunks: [{ target: "line4=OLD", replacement: "line4=NEW_4" }] }] })
    ]);
    for (const r of directResults) {
      assert.equal(r.isError, false, r.text);
    }
    assert.equal(
      fs.readFileSync(sharedDirect, "utf8"),
      "line1=NEW_1\nline2=NEW_2\nline3=NEW_3\nline4=NEW_4\n",
      "All 4 concurrent direct runApplyEdits edits must be preserved"
    );

    // Cross-order multi-file concurrent batches ([b, a] vs [a, b]) must NOT deadlock and must preserve both edits
    const fileA = path.join(tmpDir, "a.txt");
    const fileB = path.join(tmpDir, "b.txt");
    fs.writeFileSync(fileA, "a1=0\na2=0\n", "utf8");
    fs.writeFileSync(fileB, "b1=0\nb2=0\n", "utf8");
    const [cross1, cross2] = await Promise.all([
      runApplyEdits({
        cwd: tmpDir,
        edits: [
          { path: "b.txt", hunks: [{ target: "b1=0", replacement: "b1=1" }] },
          { path: "a.txt", hunks: [{ target: "a1=0", replacement: "a1=1" }] }
        ]
      }),
      runApplyEdits({
        cwd: tmpDir,
        edits: [
          { path: "a.txt", hunks: [{ target: "a2=0", replacement: "a2=2" }] },
          { path: "b.txt", hunks: [{ target: "b2=0", replacement: "b2=2" }] }
        ]
      })
    ]);
    assert.equal(cross1.isError, false, cross1.text);
    assert.equal(cross2.isError, false, cross2.text);
    assert.equal(fs.readFileSync(fileA, "utf8"), "a1=1\na2=2\n");
    assert.equal(fs.readFileSync(fileB, "utf8"), "b1=1\nb2=2\n");

    // Lock is released BEFORE verify executes (2nd edit on same file completes while 1st verify is still running)
    const verifyLockFile = path.join(tmpDir, "verify-lock.txt");
    fs.writeFileSync(verifyLockFile, "v1=0\nv2=0\n", "utf8");
    const order = [];
    const pVerify1 = runApplyEdits({
      cwd: tmpDir,
      edits: [{ path: "verify-lock.txt", hunks: [{ target: "v1=0", replacement: "v1=1" }] }],
      verify: `${JSON.stringify(process.execPath)} -e "setTimeout(() => console.log('verify-done'), 350)"`
    }).then((res) => {
      order.push("call1-done");
      return res;
    });
    // Wait briefly so call1 finishes commit and enters verify
    await new Promise((r) => setTimeout(r, 80));
    const pVerify2 = runApplyEdits({
      cwd: tmpDir,
      edits: [{ path: "verify-lock.txt", hunks: [{ target: "v2=0", replacement: "v2=2" }] }]
    }).then((res) => {
      order.push("call2-done");
      return res;
    });
    const [vRes1, vRes2] = await Promise.all([pVerify1, pVerify2]);
    assert.equal(vRes1.isError, false, vRes1.text);
    assert.equal(vRes2.isError, false, vRes2.text);
    assert.equal(fs.readFileSync(verifyLockFile, "utf8"), "v1=1\nv2=2\n");
    assert.equal(order[0], "call2-done", `Expected lock to release before slow verify (order=${JSON.stringify(order)})`);

    // Concurrent create (overwrite: false) on the same nonexistent file: exactly 1 wins and 1 fails cleanly
    const [createWinOrLose1, createWinOrLose2] = await Promise.all([
      runApplyEdits({ cwd: tmpDir, edits: [{ path: "race-create.txt", create: "WINNER_1\n", overwrite: false }] }),
      runApplyEdits({ cwd: tmpDir, edits: [{ path: "race-create.txt", create: "WINNER_2\n", overwrite: false }] })
    ]);
    const createSuccesses = [createWinOrLose1, createWinOrLose2].filter((r) => !r.isError);
    const createFailures = [createWinOrLose1, createWinOrLose2].filter((r) => r.isError);
    assert.equal(createSuccesses.length, 1, "Exactly one concurrent non-overwrite create should succeed");
    assert.equal(createFailures.length, 1, "Second concurrent non-overwrite create must fail cleanly");
    assert.match(createFailures[0].text, /already exists/i);
    assert.ok(
      ["WINNER_1\n", "WINNER_2\n"].includes(fs.readFileSync(path.join(tmpDir, "race-create.txt"), "utf8"))
    );

    if (process.platform === "win32") {
      // Windows case-insensitive paths share the same canonical write lock key
      const casePath = path.join(tmpDir, "CaseShared.txt");
      fs.writeFileSync(casePath, "upper=0\nlower=0\n", "utf8");
      const [c1, c2] = await Promise.all([
        runApplyEdits({ cwd: tmpDir, edits: [{ path: "CaseShared.txt", hunks: [{ target: "upper=0", replacement: "upper=1" }] }] }),
        runApplyEdits({ cwd: tmpDir, edits: [{ path: "caseshared.txt", hunks: [{ target: "lower=0", replacement: "lower=2" }] }] })
      ]);
      assert.equal(c1.isError, false, c1.text);
      assert.equal(c2.isError, false, c2.text);
      assert.equal(fs.readFileSync(casePath, "utf8"), "upper=1\nlower=2\n");
    }

    // 2B. Concurrent JSON-RPC stdio apply_edits requests (pipelined + JSON-RPC batch) editing different lines of same file
    const sharedRpc = path.join(tmpDir, "shared-rpc.txt");
    fs.writeFileSync(sharedRpc, "rpcA=0\nrpcB=0\nrpcC=0\nrpcD=0\n", "utf8");

    const client = createBidirectionalMcpClient(FAST_SERVER_PATH, {
      cwd: tmpDir,
      env: { AGY_DART_DB_PATH: dbPath, AGY_DART_CONFIG_PATH: cfgPath }
    });
    try {
      await client.request("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        rootUri: pathToFileURL(tmpDir).href,
        clientInfo: { name: "conc-rpc-test", version: "1.0" }
      });

      // Pipelined concurrent requests
      const [rpc1, rpc2] = await Promise.all([
        client.request("tools/call", {
          name: "apply_edits",
          arguments: {
            cwd: tmpDir,
            edits: [{ path: "shared-rpc.txt", hunks: [{ target: "rpcA=0", replacement: "rpcA=1" }] }]
          }
        }),
        client.request("tools/call", {
          name: "apply_edits",
          arguments: {
            cwd: tmpDir,
            edits: [{ path: "shared-rpc.txt", hunks: [{ target: "rpcB=0", replacement: "rpcB=2" }] }]
          }
        })
      ]);
      assert.equal(rpc1.result.isError, false, rpc1.result.content[0].text);
      assert.equal(rpc2.result.isError, false, rpc2.result.content[0].text);

      // JSON-RPC batch concurrent requests
      const [batch1, batch2] = await client.sendBatch([
        {
          method: "tools/call",
          params: {
            name: "apply_edits",
            arguments: {
              cwd: tmpDir,
              edits: [{ path: "shared-rpc.txt", hunks: [{ target: "rpcC=0", replacement: "rpcC=3" }] }]
            }
          }
        },
        {
          method: "tools/call",
          params: {
            name: "apply_edits",
            arguments: {
              cwd: tmpDir,
              edits: [{ path: "shared-rpc.txt", hunks: [{ target: "rpcD=0", replacement: "rpcD=4" }] }]
            }
          }
        }
      ]);
      assert.equal(batch1.result.isError, false, batch1.result.content[0].text);
      assert.equal(batch2.result.isError, false, batch2.result.content[0].text);
      assert.equal(
        fs.readFileSync(sharedRpc, "utf8"),
        "rpcA=1\nrpcB=2\nrpcC=3\nrpcD=4\n",
        "All concurrent JSON-RPC apply_edits modifications must be preserved"
      );
    } finally {
      await client.close();
    }

    // 2C. Direct CAS conflict test: external write occurs between read & commit in runApplyEdits
    const casFirst = path.join(tmpDir, "cas-first.txt");
    const casSecond = path.join(tmpDir, "cas-second.txt");
    fs.writeFileSync(casFirst, "FIRST_ORIG\n", "utf8");
    fs.writeFileSync(casSecond, "SECOND_ORIG\n", "utf8");

    const casRunRes = await runApplyEdits(
      {
        cwd: tmpDir,
        edits: [
          { path: "cas-first.txt", hunks: [{ target: "FIRST_ORIG", replacement: "FIRST_EDITED" }] },
          { path: "cas-second.txt", hunks: [{ target: "SECOND_ORIG", replacement: "SECOND_EDITED" }] }
        ]
      },
      {
        _beforeCommit: async () => {
          // Simulate external process modifying cas-second.txt after read/plan but before commit
          fs.writeFileSync(casSecond, "SECOND_EXTERNAL_WRITE\n", "utf8");
        }
      }
    );
    assert.equal(casRunRes.isError, true, "External write between read and commit must fail CAS check");
    assert.match(casRunRes.text, /Concurrent modification detected/);
    assert.equal(
      fs.readFileSync(casFirst, "utf8"),
      "FIRST_ORIG\n",
      "Prior file in batch must be atomically rolled back on CAS conflict"
    );
    assert.equal(
      fs.readFileSync(casSecond, "utf8"),
      "SECOND_EXTERNAL_WRITE\n",
      "Externally modified file must NOT be overwritten on CAS conflict"
    );

    // 2D. Direct commitPlannedWrites CAS conflict for concurrent file creation (!existed && !overwrite)
    const casCreateFirst = path.join(tmpDir, "cas-create-1.txt");
    const casCreateNew = path.join(tmpDir, "cas-create-2.txt");
    fs.writeFileSync(casCreateFirst, "KEEP_ME\n", "utf8");
    // External writer creates cas-create-2.txt after planning saw ENOENT
    fs.writeFileSync(casCreateNew, "EXTERNAL_NEW_FILE\n", "utf8");

    await assert.rejects(
      () =>
        commitPlannedWrites([
          {
            absPath: casCreateFirst,
            writeTargetPath: casCreateFirst,
            relPath: "cas-create-1.txt",
            existed: true,
            overwrite: false,
            originalBuffer: Buffer.from("KEEP_ME\n", "utf8"),
            originalMode: null,
            newContent: "UPDATED_BEFORE_CONFLICT\n"
          },
          {
            absPath: casCreateNew,
            writeTargetPath: casCreateNew,
            relPath: "cas-create-2.txt",
            existed: false,
            overwrite: false,
            originalBuffer: null,
            originalMode: null,
            newContent: "STALE_CREATE\n"
          }
        ]),
      /Concurrent modification detected/
    );
    assert.equal(fs.readFileSync(casCreateFirst, "utf8"), "KEEP_ME\n");
    assert.equal(fs.readFileSync(casCreateNew, "utf8"), "EXTERNAL_NEW_FILE\n");

    // 2E. Direct commitPlannedWrites CAS conflict for unexpectedly deleted existing file
    const casDeleted = path.join(tmpDir, "cas-deleted.txt");
    await assert.rejects(
      () =>
        commitPlannedWrites([
          {
            absPath: casCreateFirst,
            writeTargetPath: casCreateFirst,
            relPath: "cas-create-1.txt",
            existed: true,
            overwrite: false,
            originalBuffer: Buffer.from("KEEP_ME\n", "utf8"),
            originalMode: null,
            newContent: "UPDATED_2\n"
          },
          {
            absPath: casDeleted,
            writeTargetPath: casDeleted,
            relPath: "cas-deleted.txt",
            existed: true,
            overwrite: false,
            originalBuffer: Buffer.from("GONE\n", "utf8"),
            originalMode: null,
            newContent: "NEW\n"
          }
        ]),
      /Concurrent modification detected/
    );
    assert.equal(fs.readFileSync(casCreateFirst, "utf8"), "KEEP_ME\n");
  } finally {
    cleanTmpDir(tmpDir);
  }
});

test("P1 #3: apply_edits refuses Windows-1252 / non-UTF-8 files without corrupting bytes and preserves UTF-8 BOM", async () => {
  const tmpDir = makeTmpDir("agy-p1-utf8-");
  try {
    // 3A. Windows-1252 file containing "café\nflag=0\n" (0xE9 is invalid UTF-8)
    const win1252Path = path.join(tmpDir, "legacy-1252.txt");
    const win1252Bytes = Buffer.from([
      0x63, 0x61, 0x66, 0xe9, 0x0a, // "café\n" in Windows-1252
      0x66, 0x6c, 0x61, 0x67, 0x3d, 0x30, 0x0a // "flag=0\n"
    ]);
    fs.writeFileSync(win1252Path, win1252Bytes);

    const utf8SiblingPath = path.join(tmpDir, "sibling-utf8.txt");
    const utf8SiblingOrig = Buffer.from("sibling=0\n", "utf8");
    fs.writeFileSync(utf8SiblingPath, utf8SiblingOrig);

    // Single-file edit on Windows-1252 file must fail with clear encoding error and leave bytes untouched
    const badRes = await runApplyEdits({
      cwd: tmpDir,
      edits: [{ path: "legacy-1252.txt", hunks: [{ target: "flag=0", replacement: "flag=1" }] }]
    });
    assert.equal(badRes.isError, true, "Non-UTF-8 Windows-1252 file must be rejected by apply_edits");
    assert.match(badRes.text, /non-UTF-8|invalid UTF-8/i);
    const afterSingle = fs.readFileSync(win1252Path);
    assert.equal(afterSingle.equals(win1252Bytes), true, "Windows-1252 bytes must remain byte-for-byte unchanged");
    assert.equal(afterSingle.includes(Buffer.from([0xef, 0xbf, 0xbd])), false, "Must never write UTF-8 replacement bytes EF BF BD");
    assert.equal(afterSingle[3], 0xe9, "0xE9 byte must remain intact");

    // Atomic batch mixing valid UTF-8 + Windows-1252 must abort cleanly with 0 files modified
    const batchBadRes = await runApplyEdits({
      cwd: tmpDir,
      edits: [
        { path: "sibling-utf8.txt", hunks: [{ target: "sibling=0", replacement: "sibling=1" }] },
        { path: "legacy-1252.txt", hunks: [{ target: "flag=0", replacement: "flag=1" }] }
      ]
    });
    assert.equal(batchBadRes.isError, true);
    assert.match(batchBadRes.text, /non-UTF-8|invalid UTF-8/i);
    assert.equal(fs.readFileSync(utf8SiblingPath).equals(utf8SiblingOrig), true);
    assert.equal(fs.readFileSync(win1252Path).equals(win1252Bytes), true);

    // Read-only read_slices keeps strictUtf8: false so inspecting legacy files still works
    const readRes = await runReadSlices({
      cwd: tmpDir,
      slices: [{ path: "legacy-1252.txt", ranges: [[1, 2]] }]
    });
    assert.equal(readRes.isError, false, readRes.text);
    assert.ok(readRes.text.includes("flag=0"));

    // 3B. Valid UTF-8-with-BOM file edited via apply_edits MUST preserve leading EF BB BF
    const bomPath = path.join(tmpDir, "with-bom.ts");
    const bomBytes = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from("export const alpha = 1;\nexport const beta = 2;\n", "utf8")
    ]);
    fs.writeFileSync(bomPath, bomBytes);

    const bomEdit1 = await runApplyEdits({
      cwd: tmpDir,
      edits: [{ path: "with-bom.ts", hunks: [{ target: "export const beta = 2;", replacement: "export const beta = 20;" }] }]
    });
    assert.equal(bomEdit1.isError, false, bomEdit1.text);
    const afterBom1 = fs.readFileSync(bomPath);
    assert.deepEqual([...afterBom1.subarray(0, 3)], [0xef, 0xbb, 0xbf], "Leading UTF-8 BOM EF BB BF must be preserved after editing line 2");
    assert.equal(afterBom1.subarray(3).toString("utf8"), "export const alpha = 1;\nexport const beta = 20;\n");

    // Also verify editing line 1 preserves the leading BOM
    const bomEdit2 = await runApplyEdits({
      cwd: tmpDir,
      edits: [{ path: "with-bom.ts", hunks: [{ target: "export const alpha = 1;", replacement: "export const alpha = 10;" }] }]
    });
    assert.equal(bomEdit2.isError, false, bomEdit2.text);
    const afterBom2 = fs.readFileSync(bomPath);
    assert.deepEqual([...afterBom2.subarray(0, 3)], [0xef, 0xbb, 0xbf], "Leading UTF-8 BOM EF BB BF must be preserved after editing line 1");
    assert.equal(afterBom2.subarray(3).toString("utf8"), "export const alpha = 10;\nexport const beta = 20;\n");
  } finally {
    cleanTmpDir(tmpDir);
  }
});
