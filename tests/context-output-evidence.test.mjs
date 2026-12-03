import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ContextModeStore } from "../context/lib/store.js";
import { createTools, enforceToolCallWireBudget } from "../context/lib/tools.js";

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "dart-context-evidence-"));
  const store = new ContextModeStore({ dbPath: path.join(cwd, "context.db") });
  t.after(() => {
    store.close();
    fs.rmSync(cwd, { recursive: true, force: true });
  });
  return { cwd, tools: createTools({ store, getCwd: () => cwd, getSessionId: () => "output-evidence" }) };
}

function sent(payload) {
  const id = "tool-call-123";
  const result = enforceToolCallWireBudget(id, { content: [{ type: "text", text: JSON.stringify(payload) }], isError: false });
  assert.ok(Buffer.byteLength(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n") <= 8800);
  return JSON.parse(result.content[0].text);
}

test("ctx_execute retains opening, middle failure and final stderr in an escaped preview", async t => {
  const { tools } = fixture(t);
  const result = sent(await tools.ctx_execute({ language: "nodejs", code: [
    'console.log("SETUP_BEGINS");',
    'const noise = JSON.stringify({progress: "测试", stage: "waiting"});',
    'for (let i = 0; i < 200; i++) console.log(noise);',
    'console.log("Error: CODEC_INITIALIZATION_FAILED");',
    'for (let i = 0; i < 200; i++) console.log(noise);',
    'console.error("FINAL_STATUS"); process.exitCode = 1;'
  ].join("\n") }));
  for (const clue of ["SETUP_BEGINS", "CODEC_INITIALIZATION_FAILED", "FINAL_STATUS"]) {
    assert.ok(result.output.includes(clue), clue);
  }
  assert.equal(result.exitCode, 1);
  const warning = sent(await tools.ctx_execute({ language: "nodejs", code: [
    'console.log("START_CODEC_CHECK");',
    'const progress = "data ".repeat(34) + "\\n";',
    'process.stdout.write(progress.repeat(4000));',
    'console.log("warning: DECODER_FALLBACK");',
    'console.log("Error: FIRST_CODEC_FAILURE");',
    'process.stdout.write(progress.repeat(4000));',
    'console.log("DONE_CODEC_CHECK");'
  ].join("\n") }));
  for (const clue of ["START_CODEC_CHECK", "DECODER_FALLBACK", "FIRST_CODEC_FAILURE", "DONE_CODEC_CHECK"]) {
    assert.ok(warning.output.includes(clue), clue);
  }
});

test("ctx_batch gives each command room for its diagnostics and exit code", async t => {
  const { cwd, tools } = fixture(t);
  for (const [id, code] of [["alpha", 0], ["beta", 1], ["gamma", 0]]) {
    fs.writeFileSync(path.join(cwd, id + ".cjs"), [
      `console.log("OPEN_${id}");`,
      'for (let i = 0; i < 500; i++) console.log("work item " + i);',
      `console.error("Error: SENTINEL_${id}"); process.exitCode = ${code};`
    ].join("\n"));
  }
  const result = sent(await tools.ctx_batch({ commands: ["node alpha.cjs", "node beta.cjs", "node gamma.cjs"] }));
  for (const [id, code] of [["alpha", 0], ["beta", 1], ["gamma", 0]]) {
    for (const clue of ["OPEN_" + id, "SENTINEL_" + id, id + ".cjs (exit: " + code + ")"]) {
      assert.ok(result.content.includes(clue), clue);
    }
  }
});

test("ctx_search pagination keeps every matching snippet across double-escaped wire pages", async t => {
  const { tools } = fixture(t);
  for (let i = 0; i < 16; i++) {
    await tools.ctx_index({
      content: '\\"'.repeat(180) + " SEARCH_NEEDLE " + i + " " + "z ".repeat(212),
      label: `source${i}-${"w".repeat(130)}.log`
    });
  }
  const seen = new Set();
  while (seen.size < 16) {
    const page = sent(await tools.ctx_search({ queries: ["SEARCH_NEEDLE"], offset: seen.size, limit: 20 }));
    assert.equal(page.returned, page.hits.length);
    assert.ok(page.returned > 0);
    for (const hit of page.hits) {
      assert.match(hit.snippet, /SEARCH_NEEDLE/);
      assert.ok(!seen.has(hit.sourceId));
      seen.add(hit.sourceId);
    }
  }
});

test("ctx_batch keeps command identity at both ends under tight escaped wire shares", async t => {
  const { cwd, tools } = fixture(t);
  fs.writeFileSync(path.join(cwd, "emit.cjs"), [
    'console.log("START_" + process.argv[2]);',
    'process.stdout.write(String.fromCharCode(1).repeat(5000));',
    'console.log("\\nEND_" + process.argv[2]);'
  ].join("\n"));
  const commands = Array.from({ length: 7 }, (_, i) => "node emit.cjs " + i);
  const result = sent(await tools.ctx_batch({ commands }));
  for (const [i, cmd] of commands.entries()) {
    assert.ok(result.content.includes(cmd + " (exit: 0)"), cmd);
    assert.ok(result.content.includes("START_" + i), cmd);
    assert.ok(result.content.includes("END_" + i), cmd);
  }
});

test("ctx_batch query previews deliver complete matches on the serialized wire", async t => {
  const { cwd, tools } = fixture(t);
  fs.writeFileSync(path.join(cwd, "searchable.cjs"), [
    'const filler = String.fromCharCode(1).repeat(1200);',
    'for (let i = 0; i < 20; i++) console.log(filler.slice(0, 580) + " QUERY_NEEDLE " + i + " " + filler);'
  ].join("\n"));
  const result = sent(await tools.ctx_batch({ commands: ["node searchable.cjs"], queries: ["QUERY_NEEDLE"] }));
  const hits = result.content.split("[ord ").slice(1);
  assert.ok(hits.length > 0);
  for (const hit of hits) assert.ok(hit.includes("QUERY_NEEDLE"));
  assert.match(result.content, /ctx_search/);
});

test("ctx_execute structured previews remain parseable after JSON-in-JSON escaping", async t => {
  const { tools } = fixture(t);
  const result = sent(await tools.ctx_execute({ language: "nodejs", code: [
    `const data = Array.from({length: 80}, (_, i) => Object.fromEntries(Array.from({length: 10}, (_, k) => ["col" + k, String.fromCharCode(92).repeat(40)])));`,
    'data[42].error = "rare codec failure"; console.log(JSON.stringify(data));'
  ].join("\n") }));
  assert.equal(result.crushedJson, true);
  assert.equal(JSON.parse(result.output)._crushed, true);
  assert.match(result.output, /rare codec failure/);
});

test("ctx_execute keeps the final diagnostic searchable past the per-stream capture limit", async t => {
  const { tools } = fixture(t);
  const result = sent(await tools.ctx_execute({ language: "nodejs", code: [
    'console.log("STREAM_START");',
    'process.stdout.write("x".repeat(10 * 1024 * 1024));',
    'console.log("\\nError: FINAL_CODEC_FAILURE"); process.exitCode = 1;'
  ].join("\n") }));
  assert.equal(result.captureTruncated, true);
  assert.match(result.output, /STREAM_START/);
  assert.match(result.output, /FINAL_CODEC_FAILURE/);
  const page = await tools.ctx_search({ sourceId: result.sourceId, queries: ["FINAL_CODEC_FAILURE"] });
  assert.ok(page.hits.some(hit => hit.snippet.includes("FINAL_CODEC_FAILURE")));
});
