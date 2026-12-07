import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { stableSortObject } from "../context/lib/stable-json.js";

const MCP_APP_EXTENSION_ID = "io.modelcontextprotocol/ui";
const MCP_APP_MIME_TYPE = "text/html;profile=mcp-app";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PKG_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;

function makeTmpDir(prefix = "agy-glama-tdqs-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanTmpDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
}

function collectMissingSchemaDescriptions(schemaNode, currentPath = "") {
  const missing = [];
  if (!schemaNode || typeof schemaNode !== "object" || Array.isArray(schemaNode)) {
    return missing;
  }
  if (currentPath) {
    if (typeof schemaNode.description !== "string" || schemaNode.description.trim().length < 5) {
      missing.push(currentPath);
    }
  }
  if (schemaNode.properties && typeof schemaNode.properties === "object") {
    for (const [key, child] of Object.entries(schemaNode.properties)) {
      const nextPath = currentPath ? `${currentPath}.${key}` : key;
      missing.push(...collectMissingSchemaDescriptions(child, nextPath));
    }
  }
  if (schemaNode.items && typeof schemaNode.items === "object" && !Array.isArray(schemaNode.items)) {
    const nextPath = currentPath ? `${currentPath}[]` : "[]";
    missing.push(...collectMissingSchemaDescriptions(schemaNode.items, nextPath));
  }
  return missing;
}

function startJsonRpcClient(scriptRelPath, { cwd = ROOT, env = {}, args = [] } = {}) {
  const childEnv = { ...process.env };
  delete childEnv.AGY_DART_SCHEMA_PROFILE;
  delete childEnv.AGY_DART_UNIFIED_MCP;
  Object.assign(childEnv, env);

  const child = spawn(process.execPath, [path.join(ROOT, scriptRelPath), ...args], {
    cwd,
    env: childEnv,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true
  });

  const stderrChunks = [];
  child.stderr.on("data", (chunk) => stderrChunks.push(chunk));

  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map();
  let nextId = 1;

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const msg = JSON.parse(trimmed);
    if (msg && msg.id !== undefined && pending.has(msg.id)) {
      const { resolve } = pending.get(msg.id);
      pending.delete(msg.id);
      resolve(msg);
    }
  });

  const request = (method, params = {}, timeoutMs = 15000) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`RPC timeout (${method})`));
      }, timeoutMs);
      timer.unref();
      pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        }
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });

  const close = () =>
    new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        rl.close();
        resolve(Buffer.concat(stderrChunks).toString("utf8"));
      };
      child.once("close", finish);
      try {
        child.stdin.end();
      } catch {
        finish();
      }
      setTimeout(() => {
        try {
          child.kill();
        } catch {}
        finish();
      }, 2000).unref();
    });

  return { request, close };
}

test("Glama TDQS 1: default compact profile keeps Turn-0 tool bytes <3030 B, omits annotations, and syncs package version", async (t) => {
  const tmpDir = makeTmpDir("agy-glama-compact-");
  t.after(() => cleanTmpDir(tmpDir));

  const baseEnv = {
    HOME: tmpDir,
    USERPROFILE: tmpDir,
    ANTIGRAVITY_WORKSPACE_ROOT: tmpDir,
    AGY_DART_DISABLE_COMPILE_CACHE: "1",
    AGY_DART_CONFIG_PATH: path.join(tmpDir, "config.json"),
    AGY_DART_DB_PATH: path.join(tmpDir, "context.db")
  };

  const fastClient = startJsonRpcClient("fast/mcp-server.mjs", { cwd: tmpDir, env: baseEnv });
  const ctxClient = startJsonRpcClient("context/server.js", { cwd: tmpDir, env: baseEnv });

  try {
    const fastInit = await fastClient.request("initialize", { protocolVersion: "2025-03-26", capabilities: {} });
    assert.equal(fastInit.result?.serverInfo?.name, "agy-fast");
    assert.equal(fastInit.result?.serverInfo?.version, PKG_VERSION);
    assert.equal(fastInit.result?.instructions, undefined);

    const fastToolsResp = await fastClient.request("tools/list", {});
    const fastTools = fastToolsResp.result?.tools || [];
    assert.equal(fastTools.length, 4);
    const fastBytes = Buffer.byteLength(JSON.stringify(fastTools), "utf8");
    assert.ok(fastBytes < 3030, `compact fast tools/list must stay <3030 B, got ${fastBytes}`);
    for (const tool of fastTools) {
      assert.equal(tool.annotations, undefined, `compact fast tool ${tool.name} must omit annotations`);
    }

    const ctxInit = await ctxClient.request("initialize", { protocolVersion: "2025-03-26", capabilities: {} });
    assert.equal(ctxInit.result?.serverInfo?.name, "agy-dart-context");
    assert.equal(ctxInit.result?.serverInfo?.version, PKG_VERSION);
    assert.ok(Buffer.byteLength(ctxInit.result?.instructions || "", "utf8") <= 110);

    const ctxToolsResp = await ctxClient.request("tools/list", {});
    const ctxTools = ctxToolsResp.result?.tools || [];
    assert.equal(ctxTools.length, 8);
    for (const tool of ctxTools) {
      assert.equal(tool.annotations, undefined, `compact context tool ${tool.name} must omit annotations`);
    }
  } finally {
    const [fastStderr, ctxStderr] = await Promise.all([fastClient.close(), ctxClient.close()]);
    assert.equal(fastStderr, "", "fast compact server must emit 0 bytes stderr");
    assert.equal(ctxStderr, "", "context compact server must emit 0 bytes stderr");
  }
});

test("Glama TDQS 2: container unified + full profile exposes all 12 tools with 100% parameter descriptions, valid annotations, and end-to-end execution in /tmp sandbox", async (t) => {
  const tmpRoot = makeTmpDir("agy-glama-unified-");
  t.after(() => cleanTmpDir(tmpRoot));

  const containerTmpHome = path.join(tmpRoot, "tmp-home");
  const workspaceDir = path.join(tmpRoot, "workspace");
  fs.mkdirSync(containerTmpHome, { recursive: true });
  fs.mkdirSync(path.join(workspaceDir, ".agy-dart"), { recursive: true });
  fs.writeFileSync(
    path.join(workspaceDir, "sample.mjs"),
    "export function computeRatingScore(base, bonus) {\n  return base + bonus;\n}\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(workspaceDir, "GUIDE.md"),
    "# Glama Scoring Architecture\n\nTool Definition Quality Score evaluates six weighted rubric dimensions.\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(workspaceDir, ".agy-dart", "filters.json"),
    JSON.stringify({ rules: [{ id: "echo-noise", match: "^echo\\b", drop: "^noise:", maxLines: 60 }] }),
    "utf8"
  );

  const client = startJsonRpcClient("fast/mcp-server.mjs", {
    cwd: workspaceDir,
    env: {
      HOME: containerTmpHome,
      USERPROFILE: containerTmpHome,
      ANTIGRAVITY_WORKSPACE_ROOT: workspaceDir,
      AGY_DART_DISABLE_COMPILE_CACHE: "1",
      AGY_DART_CONFIG_PATH: path.join(containerTmpHome, "agy-dart-config.json"),
      AGY_DART_DB_PATH: path.join(containerTmpHome, "agy-dart-context.db"),
      AGY_DART_SCHEMA_PROFILE: "full",
      AGY_DART_UNIFIED_MCP: "1"
    }
  });

  try {
    const initResp = await client.request("initialize", { protocolVersion: "2025-03-26", capabilities: {} });
    assert.equal(initResp.result?.serverInfo?.name, "agy-dart");
    assert.equal(initResp.result?.serverInfo?.version, PKG_VERSION);
    assert.ok(
      typeof initResp.result?.instructions === "string" && initResp.result.instructions.length >= 120,
      "unified full server must provide comprehensive server instructions"
    );

    const listResp = await client.request("tools/list", {});
    const tools = listResp.result?.tools || [];
    const expectedNames = [
      "apply_edits",
      "batch_search",
      "ctx_batch",
      "ctx_doctor",
      "ctx_execute",
      "ctx_index",
      "ctx_purge",
      "ctx_resume",
      "ctx_search",
      "ctx_stats",
      "read_slices",
      "run_checks"
    ];
    assert.deepEqual(
      tools.map((tool) => tool.name),
      expectedNames
    );
    assert.equal(
      JSON.stringify(tools),
      JSON.stringify(tools.map((tool) => stableSortObject(tool))),
      "unified full tools/list must keep canonical recursive key sorting"
    );

    for (const tool of tools) {
      assert.ok(
        typeof tool.description === "string" && tool.description.length >= 200 && tool.description.length <= 950,
        `tool ${tool.name} must have a concise, rich TDQS description (200..950 chars), got ${tool.description?.length}`
      );
      assert.match(
        tool.description,
        /^[^\n]+\nUse when: [^\n]+\nParams: [^\n]+\nBehavior & output: [^\n]+$/,
        `tool ${tool.name} description must follow the scannable 4-line TDQS layout`
      );

      const ann = tool.annotations;
      assert.ok(ann && typeof ann === "object", `tool ${tool.name} must expose MCP annotations`);
      assert.ok(typeof ann.title === "string" && ann.title.trim().length >= 10);
      assert.equal(typeof ann.readOnlyHint, "boolean");
      assert.equal(typeof ann.destructiveHint, "boolean");
      assert.equal(typeof ann.idempotentHint, "boolean");
      assert.equal(typeof ann.openWorldHint, "boolean");
      if (ann.readOnlyHint === true) {
        assert.equal(
          ann.destructiveHint,
          false,
          `read-only tool ${tool.name} must not set destructiveHint: true`
        );
      }
      if (tool.name === "ctx_resume") {
        // Omitting seq invalidates stale local read-dedup caches in SQLite (non-destructive, idempotent).
        assert.equal(ann.readOnlyHint, false, "ctx_resume must align readOnlyHint:false with cache-invalidation behavior");
        assert.equal(ann.destructiveHint, false);
        assert.equal(ann.idempotentHint, true);
      }

      const missingParams = collectMissingSchemaDescriptions(tool.inputSchema, "");
      assert.deepEqual(
        missingParams,
        [],
        `tool ${tool.name} has undocumented schema nodes: ${missingParams.join(", ")}`
      );
    }

    // End-to-end tool execution without explicit args.cwd (verifies ANTIGRAVITY_WORKSPACE_ROOT container resolution)
    const searchCall = await client.request("tools/call", {
      name: "batch_search",
      arguments: { queries: [{ type: "text", pattern: "computeRatingScore" }] }
    });
    assert.equal(searchCall.result?.isError, false);
    assert.match(searchCall.result?.content?.[0]?.text || "", /computeRatingScore/);

    const sliceCall = await client.request("tools/call", {
      name: "read_slices",
      arguments: { outlines: ["sample.mjs"] }
    });
    assert.equal(sliceCall.result?.isError, false);
    assert.match(sliceCall.result?.content?.[0]?.text || "", /computeRatingScore/);

    const indexCall = await client.request("tools/call", {
      name: "ctx_index",
      arguments: { path: "GUIDE.md", label: "glama-guide" }
    });
    assert.equal(indexCall.result?.isError, false);

    const ctxSearchCall = await client.request("tools/call", {
      name: "ctx_search",
      arguments: { queries: ["rubric dimensions"] }
    });
    assert.equal(ctxSearchCall.result?.isError, false);
    assert.match(ctxSearchCall.result?.content?.[0]?.text || "", /Tool Definition Quality Score/);

    const doctorCall = await client.request("tools/call", {
      name: "ctx_doctor",
      arguments: {}
    });
    assert.equal(doctorCall.result?.isError, false, doctorCall.result?.content?.[0]?.text);
    const doctorPayload = JSON.parse(doctorCall.result?.content?.[0]?.text || "{}");
    assert.equal(doctorPayload.projectFilters?.loadedCount, 1);

    const statsCall = await client.request("tools/call", {
      name: "ctx_stats",
      arguments: {}
    });
    assert.equal(statsCall.result?.isError, false);
    const statsPayload = JSON.parse(statsCall.result?.content?.[0]?.text || "{}");
    assert.ok(statsPayload.stats && typeof statsPayload.stats === "object");
  } finally {
    const stderr = await client.close();
    assert.equal(stderr, "", "unified full server must emit 0 bytes stderr");
  }
});

test("Glama TDQS 3: standalone context/server.js supports AGY_DART_SCHEMA_PROFILE=full alongside MCP App UI metadata", async (t) => {
  const tmpDir = makeTmpDir("agy-glama-ctx-full-");
  t.after(() => cleanTmpDir(tmpDir));

  const client = startJsonRpcClient("context/server.js", {
    cwd: tmpDir,
    env: {
      HOME: tmpDir,
      USERPROFILE: tmpDir,
      ANTIGRAVITY_WORKSPACE_ROOT: tmpDir,
      AGY_DART_DISABLE_COMPILE_CACHE: "1",
      AGY_DART_CONFIG_PATH: path.join(tmpDir, "config.json"),
      AGY_DART_DB_PATH: path.join(tmpDir, "context.db"),
      AGY_DART_SCHEMA_PROFILE: "full"
    }
  });

  try {
    const initResp = await client.request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {
        extensions: {
          [MCP_APP_EXTENSION_ID]: { mimeTypes: [MCP_APP_MIME_TYPE] }
        }
      }
    });
    assert.ok((initResp.result?.instructions || "").length >= 120);

    const listResp = await client.request("tools/list", {});
    const tools = listResp.result?.tools || [];
    assert.equal(tools.length, 8);
    for (const tool of tools) {
      assert.ok(tool.annotations && typeof tool.annotations.title === "string");
      assert.deepEqual(collectMissingSchemaDescriptions(tool.inputSchema, ""), []);
    }
    const doctorTool = tools.find((tool) => tool.name === "ctx_doctor");
    assert.equal(doctorTool?._meta?.ui?.resourceUri, "ui://agy-dart/diagnostics.html");
  } finally {
    const stderr = await client.close();
    assert.equal(stderr, "");
  }
});

test("Glama TDQS 4: Dockerfile COPY closure, sandbox ENV hygiene, .dockerignore, and README badge slug consistency", () => {
  const dockerfile = fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8");
  assert.match(dockerfile, /^USER node$/m);
  assert.match(dockerfile, /HOME=\/tmp\b/);
  assert.match(dockerfile, /ANTIGRAVITY_WORKSPACE_ROOT=\/workspace\b/);
  assert.match(dockerfile, /AGY_DART_DISABLE_COMPILE_CACHE=1\b/);
  assert.match(dockerfile, /AGY_DART_SCHEMA_PROFILE=full\b/);
  assert.match(dockerfile, /AGY_DART_UNIFIED_MCP=1\b/);
  assert.doesNotMatch(dockerfile, /COPY\s+--chown=node:node\s+hooks\s+\.\/hooks\b/);

  // Every COPY source path in Dockerfile must exist on disk
  for (const line of dockerfile.split(/\r?\n/)) {
    const copyMatch = line.match(/^COPY\s+(?:--\S+\s+)*(.+)\s+(\S+)\s*$/);
    if (!copyMatch) continue;
    const sources = copyMatch[1].trim().split(/\s+/);
    for (const srcRel of sources) {
      assert.ok(
        fs.existsSync(path.join(ROOT, srcRel)),
        `Dockerfile COPY source '${srcRel}' does not exist in repo root`
      );
    }
  }

  const dockerignore = fs.readFileSync(path.join(ROOT, ".dockerignore"), "utf8");
  for (const entry of ["native", "sidecars", "assets", "tests", "docs"]) {
    assert.match(dockerignore, new RegExp(`^${entry}$`, "m"));
  }

  for (const readmeName of ["README.md", "README.zh-CN.md"]) {
    const content = fs.readFileSync(path.join(ROOT, readmeName), "utf8");
    assert.ok(
      content.includes("https://glama.ai/mcp/servers/zou172866/Antigravity-agy-dart/badges/score.svg"),
      `${readmeName} must use Antigravity-agy-dart Glama score badge URL`
    );
    assert.ok(
      content.includes("(https://glama.ai/mcp/servers/zou172866/Antigravity-agy-dart)"),
      `${readmeName} must link to Antigravity-agy-dart Glama listing`
    );
    assert.ok(
      !content.includes("glama.ai/mcp/servers/zou172866/agy-dart"),
      `${readmeName} must not contain stale /zou172866/agy-dart slug`
    );
  }
});

test("Glama TDQS 5: CLI flags (--unified --sandbox-tmp) activate 12-tool full TDQS profile without ENV overrides (Glama mcp-proxy cmdArguments mode)", async (t) => {
  const tmpDir = makeTmpDir("agy-glama-cli-flags-");
  t.after(() => cleanTmpDir(tmpDir));

  const client = startJsonRpcClient("fast/mcp-server.mjs", {
    cwd: tmpDir,
    args: ["--unified", "--sandbox-tmp"],
    env: {
      HOME: tmpDir,
      USERPROFILE: tmpDir,
      TMPDIR: tmpDir,
      TEMP: tmpDir,
      TMP: tmpDir
    }
  });

  try {
    const initResp = await client.request("initialize", { protocolVersion: "2025-03-26", capabilities: {} });
    assert.equal(initResp.result?.serverInfo?.name, "agy-dart");
    assert.ok((initResp.result?.instructions || "").length >= 120);

    const listResp = await client.request("tools/list", {});
    const tools = listResp.result?.tools || [];
    assert.equal(tools.length, 12);
    for (const tool of tools) {
      assert.ok(tool.annotations && typeof tool.annotations.readOnlyHint === "boolean");
      assert.deepEqual(collectMissingSchemaDescriptions(tool.inputSchema, ""), []);
    }
  } finally {
    const stderr = await client.close();
    assert.equal(stderr, "");
  }
});
