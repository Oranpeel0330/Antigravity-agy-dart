import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  ContextModeStore,
  SNIPPET_MAX_BYTES,
  extractShortCjkQueryTerms
} from "../context/lib/store.js";
import { extractMatchCenteredSnippet } from "../context/lib/store/fts.js";
import { matchPathGlob } from "../context/lib/ignore-rules.js";
import { createTools, enforceToolCallWireBudget } from "../context/lib/tools.js";
import { stableStringify } from "../context/lib/stable-json.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function makeTempDir(prefix = "agy-v1141-search-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function mcpSession(scriptPath, requests, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, ...extraEnv }
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`MCP session timed out: ${stderr || stdout}`));
    }, 15000);
    timer.unref();

    child.stdout.on("data", (d) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", () => {
      clearTimeout(timer);
      const rawLines = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const responses = rawLines.map((l) => JSON.parse(l));
      resolve({ rawLines, responses, stderr });
    });

    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "v1141-test", version: "1.0" }
        }
      }) + "\n"
    );
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    for (const req of requests) {
      child.stdin.write(JSON.stringify(req) + "\n");
    }
    child.stdin.end();
  });
}

test("v1.14.1-1: Match-centered snippet windowing surfaces tail matches in 4 KB chunks (ASCII & CJK) within SNIPPET_MAX_BYTES", async () => {
  const tmpDir = makeTempDir("agy-v1141-snip-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "ctx.db") });
  try {
    // 1. Long single-chunk text (~3.4 KB) with target SKU & warranty buried near byte 3100
    const fillerLines = Array.from(
      { length: 42 },
      (_, i) => `Product item #${String(i + 1).padStart(2, "0")}: Standard trekking accessory with generic specs and foam grip.`
    ).join("\n");
    const tailFact = "Product CX-15350: Summit Ultra Tent — Warranty: 7 years, Weight: 1120g, Price: $399.";
    const longAsciiChunk = `${fillerLines}\n${tailFact}\nEnd of section notes.`;
    assert.ok(Buffer.byteLength(longAsciiChunk, "utf8") > 3000 && Buffer.byteLength(longAsciiChunk, "utf8") < 4096);

    const directSnip = extractMatchCenteredSnippet(longAsciiChunk, ["CX-15350"], SNIPPET_MAX_BYTES);
    assert.ok(Buffer.byteLength(directSnip, "utf8") <= SNIPPET_MAX_BYTES, "Snippet must stay <= SNIPPET_MAX_BYTES");
    assert.ok(directSnip.includes("CX-15350"), "Centered snippet must include tail-located SKU");
    assert.ok(directSnip.includes("Warranty: 7 years"), "Centered snippet must preserve trailing fact after match");
    assert.ok(directSnip.startsWith("... [excerpt]\n"), "Offset snippet must indicate head elision");
    assert.equal(directSnip.includes("\uFFFD"), false, "Snippet must never split UTF-8 bytes");

    // 2. End-to-end via ctx_search on indexed content
    const sid = "conv-snip-center";
    const tools = createTools({ store, getCwd: () => tmpDir, getSessionId: () => sid });
    const idx = await tools.ctx_index({ content: longAsciiChunk, label: "catalog.txt" });
    assert.equal(idx.chunkCount, 1);

    const res = await tools.ctx_search({ queries: ["CX-15350"], sourceId: idx.sourceId });
    assert.equal(res.returned, 1);
    assert.ok(res.hits[0].snippet.includes("CX-15350"), "ctx_search hit snippet must surface tail match");
    assert.ok(res.hits[0].snippet.includes("Warranty: 7 years"));
    assert.ok(Buffer.byteLength(res.hits[0].snippet, "utf8") <= SNIPPET_MAX_BYTES);

    // 3. Multi-byte CJK tail match must stay UTF-8 safe and <= SNIPPET_MAX_BYTES
    const cjkFiller = Array.from(
      { length: 30 },
      (_, i) => `第${i + 1}条常规说明：此处记录历史巡检与默认运行参数，不涉及目标异常字段。`
    ).join("\n");
    const cjkTail = "关键结论：防盗链签名过期会导致服务端缓存命中率骤降至12%。";
    const cjkDoc = `${cjkFiller}\n${cjkTail}`;
    const cjkSnip = extractMatchCenteredSnippet(cjkDoc, ["防盗链签名"], SNIPPET_MAX_BYTES);
    assert.ok(Buffer.byteLength(cjkSnip, "utf8") <= SNIPPET_MAX_BYTES);
    assert.ok(cjkSnip.includes("防盗链签名过期"));
    assert.equal(cjkSnip.includes("\uFFFD"), false, "CJK snippet must not contain replacement chars");

    // 4. Multi-term query prefers dense co-occurring window over earlier single-term hit
    const multiDoc = [
      "Early alpha mention without companion detail.",
      ...Array.from({ length: 24 }, (_, i) => `Spacer line ${i}: neutral background record for offset separation.`),
      "Target zone: alpha and omega appear together with answer=42.",
      "Closing footer."
    ].join("\n");
    const denseSnip = extractMatchCenteredSnippet(multiDoc, ["alpha", "omega"], SNIPPET_MAX_BYTES);
    assert.ok(denseSnip.includes("alpha and omega"), "Should center on densest multi-term window");
    assert.ok(denseSnip.includes("answer=42"));

    // 5. Head match omits excerpt prefix; short chunk returned verbatim; tiny maxBytes always respected
    const headSnip = extractMatchCenteredSnippet(longAsciiChunk, ["Product item #01"], SNIPPET_MAX_BYTES);
    assert.equal(headSnip.startsWith("... [excerpt]"), false);
    assert.equal(extractMatchCenteredSnippet("tiny body", ["tiny"], SNIPPET_MAX_BYTES), "tiny body");
    const tiny150 = extractMatchCenteredSnippet(longAsciiChunk, ["CX-15350"], 150);
    assert.ok(Buffer.byteLength(tiny150, "utf8") <= 150, `Expected <= 150 B, got ${Buffer.byteLength(tiny150, "utf8")}`);
    const tiny40 = extractMatchCenteredSnippet(cjkDoc, ["防盗链签名"], 40);
    assert.ok(Buffer.byteLength(tiny40, "utf8") <= 40);
    assert.equal(tiny40.includes("\uFFFD"), false);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v1.14.1-2: 2-char CJK fallback & mixed SKU+CJK RRF work across scope, sinceTs, and pagination without impacting non-2-char queries", async () => {
  // Unit checks on extractShortCjkQueryTerms
  assert.deepEqual(extractShortCjkQueryTerms("缓存"), ["缓存"]);
  assert.deepEqual(extractShortCjkQueryTerms("CX-15350 保修"), ["cx-15350", "保修"]);
  assert.deepEqual(extractShortCjkQueryTerms("cache miss"), []);
  assert.deepEqual(extractShortCjkQueryTerms("防盗链配置"), []); // 5-char CJK already uses trigram

  const tmpDir = makeTempDir("agy-v1141-cjk2-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "ctx.db") });
  try {
    const sid = "conv-cjk2-main";
    const otherSid = "conv-cjk2-other";
    const tools = createTools({ store, getCwd: () => tmpDir, getSessionId: () => sid });

    // Continuous unspaced Chinese sentences (unicode61 + trigram both miss 2-char "保修" / "缓存" here)
    const docBoth = await tools.ctx_index({
      content: "型号CX-15350冲锋衣享受五年免费保修服务，防水透气。",
      label: "sku-warranty.md"
    });
    const docSkuOnly = await tools.ctx_index({
      content: "型号CX-15350冲锋衣重量420克，颜色为深海蓝。",
      label: "sku-weight.md"
    });
    const docCache = await tools.ctx_index({
      content: "当服务端缓存命中率异常下跌时，建议固定代理出口节点。",
      label: "cache-note.md"
    });

    // Pure 2-char CJK query recalls embedded Chinese word
    const cacheHit = await tools.ctx_search({ queries: ["缓存"] });
    assert.equal(cacheHit.totalMatches, 1);
    assert.equal(cacheHit.hits[0].sourceId, docCache.sourceId);
    assert.ok(cacheHit.hits[0].snippet.includes("服务端缓存命中率"));

    // Mixed ASCII SKU + 2-char CJK query ranks the doc with BOTH terms strictly #1
    const mixedHit = await tools.ctx_search({ queries: ["CX-15350 保修"] });
    assert.ok(mixedHit.returned >= 1);
    assert.equal(
      mixedHit.hits[0].sourceId,
      docBoth.sourceId,
      "Chunk containing both CX-15350 and 保修 must outrank SKU-only chunk"
    );
    assert.notEqual(mixedHit.hits[0].sourceId, docSkuOnly.sourceId);

    // Scope isolation: another session cannot see private 2-char CJK source under scope='session'
    const otherTools = createTools({ store, getCwd: () => tmpDir, getSessionId: () => otherSid });
    const isolated = await otherTools.ctx_search({ queries: ["保修"], scope: "session" });
    assert.equal(isolated.totalMatches, 0);

    const sharedWt = await otherTools.ctx_search({ queries: ["保修"], scope: "worktree" });
    assert.equal(sharedWt.totalMatches, 1);
    assert.equal(sharedWt.hits[0].sourceId, docBoth.sourceId);

    // sinceTs pushdown & pagination on 2-char CJK stream
    const oldTs = Date.now() - 3600_000;
    store.db.prepare("UPDATE sources SET created_ts = ? WHERE id = ?").run(oldTs, docCache.sourceId);
    const freshTs = Date.now() - 500;
    const recentIds = new Set();
    for (let i = 0; i < 7; i++) {
      const idx = store.indexContent({
        sessionId: sid,
        worktree: tmpDir,
        kind: "doc",
        label: `refund-${i}.md`,
        content: `订单规则第${i}项说明：七天无理由退款自动原路返回。`
      });
      store.db.prepare("UPDATE sources SET created_ts = ? WHERE id = ?").run(freshTs + 1000 + i, idx.sourceId);
      recentIds.add(idx.sourceId);
    }

    const sinceFiltered = store.search({ queries: ["缓存"], sessionId: sid, sinceTs: freshTs });
    assert.equal(sinceFiltered.totalMatches, 0, "Older 2-char CJK source must be excluded by sinceTs");

    const p1 = await tools.ctx_search({ queries: ["退款"], limit: 4, offset: 0 });
    const p2 = await tools.ctx_search({ queries: ["退款"], limit: 4, offset: 4 });
    assert.equal(p1.totalMatches, 7);
    assert.equal(p2.totalMatches, 7);
    assert.equal(p1.hits.length, 4);
    assert.equal(p2.hits.length, 3);
    const seen = new Set([...p1.hits, ...p2.hits].map((h) => h.sourceId));
    assert.equal(seen.size, 7);
    for (const id of recentIds) assert.ok(seen.has(id));

    // >20 duplicate/distinct 2-char CJK queries stay bounded far below SQLite's 500 compound-SELECT limit
    const manyShortQueries = Array.from({ length: 60 }, (_, i) => (i === 0 ? "退款" : `词${String.fromCharCode(0x4e00 + i)}`));
    const manyRes = await tools.ctx_search({ queries: manyShortQueries });
    assert.equal(manyRes.totalMatches, 7);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v1.14.1-3: ctx_search chunk-window drill-down expands full & adjacent chunks with session isolation and <=8.8KB cap", async () => {
  const tmpDir = makeTempDir("agy-v1141-window-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "ctx.db") });
  try {
    const sidA = "conv-win-alpha";
    const sidB = "conv-win-beta";
    const toolsA = createTools({ store, getCwd: () => tmpDir, getSessionId: () => sidA });
    const toolsB = createTools({ store, getCwd: () => tmpDir, getSessionId: () => sidB });

    // Create a 6-section Markdown doc (~1.8 KB per section -> 6 distinct chunks, ord 0..5)
    const sections = Array.from({ length: 6 }, (_, i) => {
      const pad = `Section ${i} context line `.repeat(60);
      return `## Section ${i}\nMarker_${i}: UniqueAnchor_${i}\n${pad}\nTailOfSection_${i}`;
    }).join("\n\n");

    const idx = await toolsA.ctx_index({ content: sections, label: "manual.md" });
    assert.equal(idx.chunkCount, 6);

    // 1. Search discovers ord=2, then expand with contextChunks=1 -> returns ord 1, 2, 3 in order
    const searchHit = await toolsA.ctx_search({ queries: ["UniqueAnchor_2"], sourceId: idx.sourceId });
    assert.equal(searchHit.returned, 1);
    assert.equal(searchHit.hits[0].ord, 2);

    const win = await toolsA.ctx_search({
      sourceId: idx.sourceId,
      ord: 2,
      contextChunks: 1
    });
    assert.equal(win.mode, "chunk_window");
    assert.equal(win.found, true);
    assert.equal(win.chunkCount, 6);
    assert.equal(win.startOrd, 1);
    assert.equal(win.endOrd, 3);
    assert.equal(win.hasPrev, true);
    assert.equal(win.hasNext, true);
    assert.deepEqual(
      win.chunks.map((c) => c.ord),
      [1, 2, 3]
    );
    assert.ok(win.chunks[1].body.includes("TailOfSection_2"), "Target chunk must return full body");
    assert.ok(Buffer.byteLength(JSON.stringify(win, null, 2), "utf8") <= 8800);

    // 2. Large 4 KB chunks with contextChunks=3 must stay <= 8.8 KB AND always preserve target `ord`
    const bigSections = Array.from({ length: 5 }, (_, i) => {
      const body = `BIG_CHUNK_${i}_START\n${`Data_${i}_`.repeat(430)}\nBIG_CHUNK_${i}_END`;
      return `## Big ${i}\n${body}`;
    }).join("\n\n");
    const bigIdx = await toolsA.ctx_index({ content: bigSections, label: "big.md" });
    assert.ok(bigIdx.chunkCount >= 5);

    const cappedWin = await toolsA.ctx_search({
      sourceId: bigIdx.sourceId,
      ord: 2,
      contextChunks: 3
    });
    const wireBytes = Buffer.byteLength(JSON.stringify(cappedWin, null, 2), "utf8");
    assert.ok(wireBytes <= 8800, `Expected <= 8800 B, got ${wireBytes} B`);
    assert.equal(cappedWin.truncated, true);
    const targetEntry = cappedWin.chunks.find((c) => c.ord === 2);
    assert.ok(targetEntry, "Target ord=2 chunk must always be kept");
    assert.ok(targetEntry.body.includes("BIG_CHUNK_2_START"));
    assert.ok(targetEntry.body.includes("BIG_CHUNK_2_END"), "Target chunk should remain intact before neighbor trimming");
    assert.equal(cappedWin.startOrd, cappedWin.chunks[0].ord);
    assert.equal(cappedWin.endOrd, cappedWin.chunks[cappedWin.chunks.length - 1].ord);
    assert.equal(cappedWin.hasPrev, cappedWin.startOrd > 0);
    assert.equal(cappedWin.hasNext, cappedWin.endOrd < cappedWin.chunkCount - 1);

    // 2b. Quote- and newline-heavy 3.4-4 KB JSON chunks stay <= 8800 B AFTER double-encoded JSON-RPC wire framing
    //     and survive enforceToolCallWireBudget without losing mode/label or target ord
    const quoteDenseSections = Array.from({ length: 4 }, (_, i) => {
      const rows = Array.from(
        { length: 45 },
        (_, r) => `{"id":"row_${i}_${r}","key":"quoted_\\"val\\"_${r}","note":"line\\n${r}"}`
      ).join("\n");
      return `## QuoteBlock ${i}\n${rows}`;
    }).join("\n\n");
    const quoteIdx = await toolsA.ctx_index({ content: quoteDenseSections, label: "quote-heavy.md" });
    assert.ok(quoteIdx.chunkCount >= 4);

    const quoteWin = await toolsA.ctx_search({ sourceId: quoteIdx.sourceId, ord: 2, contextChunks: 1 });
    const rawResp = { content: [{ type: "text", text: JSON.stringify(quoteWin) }], isError: false };
    const enforced = enforceToolCallWireBudget("00000000-0000-0000-0000-000000000000", rawResp, 8800);
    const wireLineBytes = Buffer.byteLength(
      JSON.stringify({ jsonrpc: "2.0", id: "00000000-0000-0000-0000-000000000000", result: enforced }),
      "utf8"
    );
    assert.ok(wireLineBytes <= 8800, `Expected double-encoded JSON-RPC line <= 8800 B, got ${wireLineBytes} B`);
    const parsedEnforced = JSON.parse(enforced.content[0].text);
    assert.equal(parsedEnforced.mode, "chunk_window");
    assert.equal(parsedEnforced.label, "quote-heavy.md");
    assert.ok(
      parsedEnforced.chunks.some((c) => c.ord === 2),
      "Target ord=2 chunk must survive enforceToolCallWireBudget on quote-dense JSON"
    );

    const singleQuoteWin = await toolsA.ctx_search({ sourceId: quoteIdx.sourceId, ord: 0, contextChunks: 0 });
    const singleEnforced = enforceToolCallWireBudget(
      "00000000-0000-0000-0000-000000000000",
      { content: [{ type: "text", text: JSON.stringify(singleQuoteWin) }], isError: false },
      8800
    );
    const parsedSingle = JSON.parse(singleEnforced.content[0].text);
    assert.equal(parsedSingle.mode, "chunk_window");
    assert.equal(parsedSingle.chunks.length, 1);
    assert.equal(parsedSingle.chunks[0].ord, 0);

    // 3. Session isolation: Session B cannot inspect Session A's source under default scope='session'
    const denied = await toolsB.ctx_search({ sourceId: idx.sourceId, ord: 2, scope: "session" });
    assert.equal(denied.found, false);
    assert.deepEqual(denied.chunks, []);

    const allowedWt = await toolsB.ctx_search({ sourceId: idx.sourceId, ord: 2, scope: "worktree" });
    assert.equal(allowedWt.found, true);
    assert.equal(allowedWt.chunks.length, 1);

    // 4. Out-of-range ord & invalid input validation
    const oob = await toolsA.ctx_search({ sourceId: idx.sourceId, ord: 99 });
    assert.equal(oob.found, true);
    assert.deepEqual(oob.chunks, []);

    await assert.rejects(() => toolsA.ctx_search({ ord: 0 }), /sourceId.*required/i);
    await assert.rejects(() => toolsA.ctx_search({ sourceId: idx.sourceId, ord: -1 }), /non-negative integer/i);
    await assert.rejects(() => toolsA.ctx_search({ sourceId: idx.sourceId, ord: "   " }), /Provide non-empty 'queries'/i);
    await assert.rejects(() => toolsA.ctx_search({ queries: [] }), /Provide non-empty 'queries'/i);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v1.14.1-4: ctx_index safe directory/glob batch indexing deduplicates, preserves file breadcrumbs, and enforces security guards", async () => {
  // Unit checks for zero-ReDoS matchPathGlob
  assert.equal(matchPathGlob("*.md", "README.md"), true);
  assert.equal(matchPathGlob("*.md", "sub/deep/guide.md"), true);
  assert.equal(matchPathGlob("*.md", "sub/deep/guide.txt"), false);
  assert.equal(matchPathGlob("**/*.{md,txt}", "a/b/notes.txt"), true);
  assert.equal(matchPathGlob("api/*.md", "api/auth.md"), true);
  assert.equal(matchPathGlob("api/*.md", "other/api/auth.md"), false);
  assert.equal(matchPathGlob("{literal}/*.{md,txt}", "{literal}/note.txt"), true);

  const tmpDir = makeTempDir("agy-v1141-diridx-");
  const docsDir = path.join(tmpDir, "docs");
  const outsideDir = makeTempDir("agy-v1141-outside-");
  const wsAliasParent = makeTempDir("agy-v1141-wsalias-");
  const store = new ContextModeStore({ dbPath: path.join(tmpDir, "ctx.db") });
  const prevCfg = process.env.AGY_DART_CONFIG_PATH;
  const prevGuard = process.env.AGY_DART_SENSITIVE_FILE_GUARD;
  process.env.AGY_DART_CONFIG_PATH = path.join(tmpDir, "config.json");
  try {
    fs.mkdirSync(path.join(docsDir, "api"), { recursive: true });
    fs.mkdirSync(path.join(docsDir, "node_modules", "pkg"), { recursive: true });
    fs.mkdirSync(path.join(docsDir, "ignored_dir"), { recursive: true });

    fs.writeFileSync(path.join(tmpDir, ".antigravityignore"), "docs/ws-ignored.md\n", "utf8");
    fs.writeFileSync(path.join(docsDir, ".antigravityignore"), ".antigravityignore\nignored_dir/\nsecret-draft.md\n", "utf8");
    fs.writeFileSync(
      path.join(docsDir, "api", "auth.md"),
      "# Authentication\n## Token Refresh\nUse rotating refresh tokens with SKU_TOKEN_8821.\nDummy token ghp_123456789012345678901234567890123456 should be redacted.\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(docsDir, "guide.md"),
      "# 用户指南\n支持多跳检索和七天无理由退款规则。\n",
      "utf8"
    );
    fs.writeFileSync(path.join(docsDir, "notes.txt"), "Plain text changelog entry v2.\n", "utf8");
    fs.writeFileSync(path.join(docsDir, "secret-draft.md"), "IGNORED_SECRET_DRAFT_MARKER\n", "utf8");
    fs.writeFileSync(path.join(docsDir, "ws-ignored.md"), "WS_IGNORED_MARKER\n", "utf8");
    fs.writeFileSync(path.join(docsDir, "ignored_dir", "hidden.md"), "IGNORED_DIR_MARKER\n", "utf8");
    fs.writeFileSync(path.join(docsDir, "node_modules", "pkg", "index.md"), "NODE_MODULES_MARKER\n", "utf8");
    fs.writeFileSync(path.join(docsDir, ".env"), "OPENAI_API_KEY=sk-proj-supersecretvalue1234567890\n", "utf8");
    fs.writeFileSync(path.join(docsDir, "diagram.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
    fs.writeFileSync(path.join(docsDir, "raw.bin.txt"), Buffer.from([0x41, 0x42, 0x00, 0x43, 0x44]));
    fs.writeFileSync(path.join(outsideDir, "escape.md"), "ESCAPED_OUTSIDE_SYMLINK_MARKER\n", "utf8");

    // Create symlinks/junctions: (a) outside root escape, (b) internal alias to node_modules & ignored file, (c) symlinked workspace alias
    let symlinkCreated = false;
    let internalNmLink = false;
    let internalFileLink = false;
    let wsAliasPath = "";
    try {
      fs.symlinkSync(
        outsideDir,
        path.join(docsDir, "escape_link"),
        process.platform === "win32" ? "junction" : "dir"
      );
      symlinkCreated = true;
    } catch {}
    try {
      fs.symlinkSync(
        path.join(docsDir, "node_modules"),
        path.join(docsDir, "nm_alias"),
        process.platform === "win32" ? "junction" : "dir"
      );
      internalNmLink = true;
    } catch {}
    try {
      fs.symlinkSync(
        path.join(docsDir, "secret-draft.md"),
        path.join(docsDir, "secret-alias.md"),
        "file"
      );
      internalFileLink = true;
    } catch {}
    try {
      const alias = path.join(wsAliasParent, "ws_link");
      fs.symlinkSync(tmpDir, alias, process.platform === "win32" ? "junction" : "dir");
      wsAliasPath = alias;
    } catch {}

    const sid = "conv-dir-index";
    const tools = createTools({ store, getCwd: () => tmpDir, getSessionId: () => sid });

    // 0. indexDocuments sorts by relPath internally for order-independent SHA-256 dedup
    const orderA = store.indexDocuments({
      sessionId: "conv-order-dedup",
      worktree: tmpDir,
      label: "order-test",
      documents: [
        { relPath: "b.md", content: "# B\nSecond doc" },
        { relPath: "a.md", content: "# A\nFirst doc" }
      ],
      dedup: true
    });
    const orderB = store.indexDocuments({
      sessionId: "conv-order-dedup",
      worktree: tmpDir,
      label: "order-test",
      documents: [
        { relPath: "a.md", content: "# A\nFirst doc" },
        { relPath: "b.md", content: "# B\nSecond doc" }
      ],
      dedup: true
    });
    assert.equal(orderA.contentHash, orderB.contentHash);
    assert.equal(orderB.deduplicated, true);
    assert.equal(orderB.sourceId, orderA.sourceId);
    assert.ok(store.getSourceChunks(orderA.sourceId)[0].title.startsWith("a.md"));

    // 1. Index directory with glob="**/*.md" (also verifies internal symlink to node_modules / ignored file cannot bypass)
    const res1 = await tools.ctx_index({ path: "docs", glob: "**/*.md", label: "project-docs" });
    assert.equal(res1.kind, "directory");
    assert.equal(res1.filesIndexed, 2, "Only api/auth.md and guide.md should be indexed");
    assert.equal(res1.deduplicated, false);
    assert.ok(res1.skipped.ignored >= 4, "Should skip local + workspace .antigravityignore entries & node_modules");
    assert.ok(res1.skipped.glob >= 2, "Should skip non-.md files via glob");
    if (symlinkCreated) {
      assert.ok(res1.skipped.symlink >= 1, "Should block symlink escaping directory root");
    }
    if (internalNmLink || internalFileLink) {
      assert.ok(res1.skipped.ignored >= 5, "Internal symlinks to ignored/node_modules targets must be skipped");
    }
    assert.ok(res1.redactedSecrets >= 1, "Should redact embedded secret token");

    // 1b. Symlinked workspace cwd must STILL honor workspace-root .antigravityignore (docs/ws-ignored.md)
    if (wsAliasPath) {
      const aliasTools = createTools({ store, getCwd: () => wsAliasPath, getSessionId: () => "conv-ws-alias" });
      const resAlias = await aliasTools.ctx_index({ path: "docs", glob: "**/*.md", cwd: wsAliasPath, label: "alias-docs" });
      assert.equal(resAlias.filesIndexed, 2, "Symlinked workspace cwd must still exclude docs/ws-ignored.md");
      const wsMiss = await aliasTools.ctx_search({ queries: ["WS_IGNORED_MARKER"], sourceId: resAlias.sourceId, cwd: wsAliasPath });
      assert.equal(wsMiss.totalMatches, 0);
    }

    // 2. Re-indexing unchanged directory returns deduplicated=true & same sourceId
    const res2 = await tools.ctx_index({ path: "docs", glob: "**/*.md", label: "project-docs" });
    assert.equal(res2.deduplicated, true);
    assert.equal(res2.sourceId, res1.sourceId);

    // 3. Search verifies per-file + heading breadcrumb titles, secret redaction, and exclusion of ignored/escaped content
    const authHit = await tools.ctx_search({ queries: ["SKU_TOKEN_8821"], sourceId: res1.sourceId });
    assert.equal(authHit.returned, 1);
    assert.equal(authHit.hits[0].title, "api/auth.md :: Authentication > Token Refresh");
    assert.equal(authHit.hits[0].snippet.includes("ghp_1234567890"), false, "Redacted token must never appear");

    const cjkHit = await tools.ctx_search({ queries: ["退款"], sourceId: res1.sourceId });
    assert.equal(cjkHit.returned, 1);
    assert.ok(cjkHit.hits[0].title.startsWith("guide.md"));

    for (const forbidden of [
      "IGNORED_SECRET_DRAFT_MARKER",
      "WS_IGNORED_MARKER",
      "IGNORED_DIR_MARKER",
      "NODE_MODULES_MARKER",
      "ESCAPED_OUTSIDE_SYMLINK_MARKER"
    ]) {
      const miss = await tools.ctx_search({ queries: [forbidden], sourceId: res1.sourceId });
      assert.equal(miss.totalMatches, 0, `Forbidden content '${forbidden}' must not be indexed`);
    }

    // 4a. Under guard=deny without glob: .env is skipped (skipped.sensitive + skippedSensitive), binary files skipped
    process.env.AGY_DART_SENSITIVE_FILE_GUARD = "deny";
    const resDeny = await tools.ctx_index({ path: "docs", maxFiles: null, label: "all-docs-deny" });
    assert.equal(resDeny.filesIndexed, 3, "Should index api/auth.md, guide.md, notes.txt under guard=deny (maxFiles: null uses default)");
    assert.equal(resDeny.skipped.sensitive, 1, ".env must be skipped under deny guard");
    assert.equal(resDeny.skippedSensitive, 1, "Top-level skippedSensitive must match skipped.sensitive");
    assert.ok(resDeny.skipped.binary >= 2, "Both .png and NUL-byte .txt must be skipped as binary");
    const envLeakDeny = await tools.ctx_search({ queries: ["supersecretvalue1234567890"], sourceId: resDeny.sourceId });
    assert.equal(envLeakDeny.totalMatches, 0);

    // 4b. Under guard=warn without glob: .env is redacted and emits sensitiveFileWarning, still zero secret leak
    process.env.AGY_DART_SENSITIVE_FILE_GUARD = "warn";
    const resWarn = await tools.ctx_index({ path: "docs", label: "all-docs-warn" });
    assert.equal(resWarn.filesIndexed, 4, "Should include redacted .env under guard=warn");
    assert.match(String(resWarn.sensitiveFileWarning || ""), /redacted/i);
    assert.ok(resWarn.redactedSecrets >= 2, "Both ghp_ token and OpenAI key in .env must be redacted");
    const envLeakWarn = await tools.ctx_search({ queries: ["supersecretvalue1234567890"], sourceId: resWarn.sourceId });
    assert.equal(envLeakWarn.totalMatches, 0);

    // 5. maxFiles cap works cleanly
    process.env.AGY_DART_SENSITIVE_FILE_GUARD = "deny";
    const resCapped = await tools.ctx_index({ path: "docs", maxFiles: 1, label: "capped-docs" });
    assert.equal(resCapped.filesIndexed, 1);
    assert.equal(resCapped.truncatedByMaxFiles, true);

    // 6. Refuses overly broad directories (filesystem root, user home, and symlink/junction pointing to root)
    await assert.rejects(
      () => tools.ctx_index({ path: path.parse(tmpDir).root }),
      /Refused to index overly broad directory/i
    );
    await assert.rejects(
      () => tools.ctx_index({ path: os.homedir() }),
      /Refused to index overly broad directory/i
    );
    const rootLink = path.join(wsAliasParent, "root_link");
    let rootLinkCreated = false;
    try {
      const targetRoot =
        process.platform === "win32" && fs.existsSync("C:\\") ? "C:\\" : path.parse(tmpDir).root;
      fs.symlinkSync(targetRoot, rootLink, process.platform === "win32" ? "junction" : "dir");
      rootLinkCreated = true;
    } catch {}
    if (rootLinkCreated) {
      await assert.rejects(
        () => tools.ctx_index({ path: rootLink }),
        /Refused to index overly broad directory/i
      );
    }
  } finally {
    if (prevCfg === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevCfg;
    if (prevGuard === undefined) delete process.env.AGY_DART_SENSITIVE_FILE_GUARD;
    else process.env.AGY_DART_SENSITIVE_FILE_GUARD = prevGuard;
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
    fs.rmSync(wsAliasParent, { recursive: true, force: true });
  }
});

test("v1.14.1-5: context/server.js MCP JSON-RPC schema & end-to-end directory index + 2-char CJK search + ord expansion stay <=8.8KB and canonical", async () => {
  const tmpDir = makeTempDir("agy-v1141-mcp-");
  const docsDir = path.join(tmpDir, "kb");
  const tmpDb = path.join(tmpDir, "context.db");
  const tmpCfg = path.join(tmpDir, "config.json");
  try {
    fs.mkdirSync(docsDir, { recursive: true });
    const longChapter = Array.from(
      { length: 4 },
      (_, i) => `## 章节${i}\n${`基础背景描述行${i}，用于撑开段落长度。`.repeat(35)}\n节点${i}：支持两跳检索与保修核验。`
    ).join("\n\n");
    fs.writeFileSync(path.join(docsDir, "policy.md"), longChapter, "utf8");

    const env = {
      AGY_DART_DB_PATH: tmpDb,
      AGY_DART_CONFIG_PATH: tmpCfg,
      AGY_DART_DISABLE_COMPILE_CACHE: "1",
      ANTIGRAVITY_WORKSPACE_ROOT: tmpDir,
      ANTIGRAVITY_CONVERSATION_ID: "conv-mcp-v1141"
    };

    // 1. Check canonical tools/list schema
    const listRes = await mcpSession(
      path.join(ROOT, "context", "server.js"),
      [{ jsonrpc: "2.0", id: 2, method: "tools/list" }],
      env
    );
    const toolsList = listRes.responses[1].result.tools;
    assert.deepEqual(
      toolsList.map((t) => t.name),
      ["ctx_batch", "ctx_doctor", "ctx_execute", "ctx_index", "ctx_purge", "ctx_resume", "ctx_search", "ctx_stats"]
    );
    assert.equal(JSON.stringify(toolsList), stableStringify(toolsList), "tools/list must remain recursively canonical");

    const idxTool = toolsList.find((t) => t.name === "ctx_index");
    assert.ok(idxTool.inputSchema.properties.glob);
    assert.ok(idxTool.inputSchema.properties.maxFiles);

    const searchTool = toolsList.find((t) => t.name === "ctx_search");
    assert.ok(searchTool.inputSchema.properties.ord);
    assert.ok(searchTool.inputSchema.properties.contextChunks);
    assert.equal(searchTool.inputSchema.required, undefined, "ctx_search schema must allow ord-only calls without queries");

    // 2. End-to-end tool flow: ctx_index(dir) -> ctx_search(2-char CJK) -> ctx_search(sourceId + ord + contextChunks)
    const idxCall = await mcpSession(
      path.join(ROOT, "context", "server.js"),
      [
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "ctx_index",
            arguments: { path: "kb", glob: "*.md", cwd: tmpDir }
          }
        }
      ],
      env
    );
    assert.ok(Buffer.byteLength(idxCall.rawLines[1], "utf8") <= 8800);
    const idxPayload = JSON.parse(idxCall.responses[1].result.content[0].text);
    assert.equal(idxPayload.kind, "directory");
    assert.equal(idxPayload.filesIndexed, 1);
    assert.ok(idxPayload.sourceId);

    const searchCall = await mcpSession(
      path.join(ROOT, "context", "server.js"),
      [
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "ctx_search",
            arguments: { queries: ["保修"], sourceId: idxPayload.sourceId, cwd: tmpDir }
          }
        },
        {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "ctx_search",
            arguments: { sourceId: idxPayload.sourceId, ord: 1, contextChunks: 1, cwd: tmpDir }
          }
        }
      ],
      env
    );
    assert.ok(Buffer.byteLength(searchCall.rawLines[1], "utf8") <= 8800);
    assert.ok(Buffer.byteLength(searchCall.rawLines[2], "utf8") <= 8800);

    const searchPayload = JSON.parse(searchCall.responses[1].result.content[0].text);
    assert.ok(searchPayload.returned >= 1);
    assert.ok(searchPayload.hits[0].snippet.includes("保修"));

    const winPayload = JSON.parse(searchCall.responses[2].result.content[0].text);
    assert.equal(winPayload.mode, "chunk_window");
    assert.equal(winPayload.found, true);
    assert.equal(winPayload.ord, 1);
    assert.ok(winPayload.chunks.some((c) => c.ord === 1 && c.body.includes("章节1")));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
