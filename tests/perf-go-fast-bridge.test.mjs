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
