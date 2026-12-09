import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GoFastClient, resolveGoFastBinary } from "../fast/go-fast-client.mjs";

test("Go agy-fast stdio bridge: cold search, full/trigram-only index, slice, invalidation, and 0B stderr shutdown", async (t) => {
  const bin = resolveGoFastBinary();
  if (!bin) {
    t.skip("native/agy-fast binary not built; run native/agy-fast/build.ps1 or build.sh");
    return;
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-gofast-e2e-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  fs.writeFileSync(path.join(root, "alpha.js"), "line1\nexport const GoBridgeNeedle = 42;\nline3\n", "utf8");
  fs.writeFileSync(path.join(root, ".env"), "SECRET=GoBridgeNeedle\n", "utf8");

  const client = new GoFastClient(bin);
  t.after(() => client.close());

  const pong = await client.request("ping");
  assert.equal(pong.pong, true);

  // Cold search (zero subprocesses inside Go) + async index build
  const cold = await client.request("search", {
    cwd: root,
    queries: [{ type: "text", pattern: "GoBridgeNeedle", denySensitive: true }],
    waitIndex: false,
    asyncBuild: true
  });
  assert.equal(cold.results[0].engine, "cold-parallel");
  assert.equal(cold.results[0].totalMatches, 1);
  assert.equal(cold.results[0].files[0].file, "alpha.js");

  // Indexed search + stats
  const warm = await client.request("search", {
    cwd: root,
    queries: [{ type: "text", pattern: "GoBridgeNeedle", denySensitive: true, contextLines: 1 }],
    waitIndex: true
  });
  assert.equal(warm.results[0].engine, "index-full");
  assert.equal(warm.results[0].totalMatches, 1);
  assert.equal(warm.results[0].files[0].lines.length, 3);

  const st = await client.request("stats", { cwd: root });
  assert.equal(st.indexed, true);
  assert.equal(st.stats.mode, "full");

  // Slice read + boundary/sensitive enforcement
  const sl = await client.request("slice", { cwd: root, path: "alpha.js", ranges: [{ start: 2, end: 2 }] });
  assert.equal(sl.fromIndex, true);
  assert.deepEqual(sl.segments[0].lines, ["export const GoBridgeNeedle = 42;"]);
  await assert.rejects(
    () => client.request("slice", { cwd: root, path: "../escape.js", ranges: [{ start: 1, end: 1 }] }),
    /boundary/
  );
  await assert.rejects(
    () => client.request("slice", { cwd: root, path: ".env", ranges: [{ start: 1, end: 1 }], denySensitive: true }),
    /sensitive/
  );

  // Synchronous write invalidation
  const beta = path.join(root, "beta.js");
  fs.writeFileSync(beta, "export const FreshBetaToken = 7;\n", "utf8");
  await client.request("invalidate", { cwd: root, paths: [beta] });
  const afterWrite = await client.request("search", {
    cwd: root,
    queries: [{ type: "text", pattern: "FreshBetaToken" }],
    waitIndex: true
  });
  assert.equal(afterWrite.results[0].totalMatches, 1);
  assert.equal(afterWrite.results[0].files[0].file, "beta.js");

  await client.close();
  assert.equal(client.stderrBytes, 0, "agy-fast serve must emit 0 bytes to stderr");
});

test("fast/mcp-server.mjs opt-in AGY_DART_USE_GO_FAST=1 routes batch_search, forwards apply_edits invalidate, and fails open cleanly", async (t) => {
  const bin = resolveGoFastBinary();
  if (!bin) {
    t.skip("native/agy-fast binary not built; run native/agy-fast/build.ps1 or build.sh");
    return;
  }
  const fast = await import("../fast/mcp-server.mjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-gofast-mcp-"));
  const prevUse = process.env.AGY_DART_USE_GO_FAST;
  const prevBin = process.env.AGY_DART_GO_FAST_BIN;
  const prevSens = process.env.AGY_DART_SENSITIVE_FILE_GUARD;
  t.after(() => {
    fast.closeFastResources();
    if (prevUse === undefined) delete process.env.AGY_DART_USE_GO_FAST;
    else process.env.AGY_DART_USE_GO_FAST = prevUse;
    if (prevBin === undefined) delete process.env.AGY_DART_GO_FAST_BIN;
    else process.env.AGY_DART_GO_FAST_BIN = prevBin;
    if (prevSens === undefined) delete process.env.AGY_DART_SENSITIVE_FILE_GUARD;
    else process.env.AGY_DART_SENSITIVE_FILE_GUARD = prevSens;
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  fs.writeFileSync(path.join(root, "alpha.js"), "export const GoMcpNeedle = 1;\n", "utf8");
  fs.writeFileSync(path.join(root, "secret.yaml"), "token: GoMcpNeedle\n", "utf8");
  process.env.AGY_DART_USE_GO_FAST = "1";
  process.env.AGY_DART_SENSITIVE_FILE_GUARD = "deny";

  // 1. Cold + warm batch_search routed via Go engine, blocking secret.yaml
  const probe1 = {};
  const r1 = await fast.runBatchSearch(
    { cwd: root, queries: [{ type: "text", pattern: "GoMcpNeedle" }] },
    { _goFastProbe: probe1, _goFastWaitIndex: true }
  );
  assert.equal(r1.isError, false);
  assert.deepEqual(probe1.engines, ["index-full"]);
  assert.ok(r1.text.includes("alpha.js"), "alpha.js must match");
  assert.ok(!r1.text.includes("secret.yaml"), "secret.yaml must be blocked under sensitiveFileGuard=deny");

  // 2. apply_edits write must immediately invalidate Go index before returning
  const ed = await fast.runApplyEdits({
    cwd: root,
    edits: [{ path: "alpha.js", hunks: [{ target: "GoMcpNeedle = 1;", replacement: "GoMcpUpdatedToken = 2;" }] }]
  });
  assert.equal(ed.isError, false);
  const probe2 = {};
  const r2 = await fast.runBatchSearch(
    { cwd: root, queries: [{ type: "text", pattern: "GoMcpUpdatedToken" }] },
    { _goFastProbe: probe2, _goFastWaitIndex: true }
  );
  assert.equal(r2.isError, false);
  assert.deepEqual(probe2.engines, ["index-full"]);
  assert.ok(r2.text.includes("GoMcpUpdatedToken"), "updated token must be immediately searchable after apply_edits");

  // 3. Fail-open when AGY_DART_GO_FAST_BIN points to a missing binary
  process.env.AGY_DART_GO_FAST_BIN = path.join(root, "nonexistent-agy-fast.exe");
  const probe3 = {};
  const r3 = await fast.runBatchSearch(
    { cwd: root, queries: [{ type: "text", pattern: "GoMcpUpdatedToken" }] },
    { _goFastProbe: probe3 }
  );
  assert.equal(r3.isError, false);
  assert.equal(probe3.engines, undefined, "missing Go binary must fail open to JS path");
  assert.ok(r3.text.includes("GoMcpUpdatedToken"));

  // 4. Production asyncBuild path (NO _goFastWaitIndex): Call 1 starts async build, apply_edits creates a file
  //    mid-build and forwards invalidate, and once the index goes live the created file is indexed (never dropped).
  delete process.env.AGY_DART_GO_FAST_BIN;
  const asyncRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-gofast-async-"));
  t.after(() => fs.rmSync(asyncRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  for (let i = 0; i < 400; i++) {
    fs.writeFileSync(path.join(asyncRoot, `f_${String(i).padStart(4, "0")}.js`), `export const filler_${i} = ${i};\n`);
  }
  const coldProbe = {};
  const coldRes = await fast.runBatchSearch(
    { cwd: asyncRoot, queries: [{ type: "text", pattern: "filler_0" }] },
    { _goFastProbe: coldProbe }
  );
  assert.equal(coldRes.isError, false);
  assert.deepEqual(coldProbe.engines, ["cold-parallel"]);
  const createRes = await fast.runApplyEdits({
    cwd: asyncRoot,
    edits: [{ path: "created_during_build.js", create: "export const AsyncMidBuildNeedle = 999;\n" }]
  });
  assert.equal(createRes.isError, false);
  let settledIndexed = false;
  let finalText = "";
  for (let i = 0; i < 100; i++) {
    const p = {};
    const res = await fast.runBatchSearch(
      { cwd: asyncRoot, queries: [{ type: "text", pattern: "AsyncMidBuildNeedle" }] },
      { _goFastProbe: p }
    );
    assert.equal(res.isError, false);
    finalText = res.text;
    if (p.engines?.[0] === "index-full") {
      settledIndexed = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.equal(settledIndexed, true, "asyncBuild workspace must become live");
  assert.ok(
    finalText.includes("created_during_build.js") && finalText.includes("AsyncMidBuildNeedle"),
    "file created via apply_edits during asyncBuild must never be dropped once index goes live"
  );
});
