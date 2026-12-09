// Track A: watch-coherent workspace index behind batch_search and read_slices.
// The index may only change how fast an answer arrives, so most checks here are differential:
// the same call with the index on and with it off (AGY_DART_DISABLE_WSINDEX=1) must return the same text.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SANDBOX = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "agy-wsindex-")));
const HOME = path.join(SANDBOX, "home");
fs.mkdirSync(HOME);
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
process.env.AGY_DART_CONFIG_PATH = path.join(SANDBOX, "settings.json");
process.env.AGY_DART_DB_PATH = path.join(SANDBOX, "state.db");
fs.writeFileSync(process.env.AGY_DART_CONFIG_PATH, "{}");
// The old path caches batch_search results for small trees, and such calls stay on it. The corpora
// here are small, so the cache is off except in the test that is about it.
process.env.AGY_DART_SEARCH_CACHE_TTL_MS = "0";
delete process.env.AGY_DART_DISABLE_WSINDEX;
delete process.env.AGY_DART_SENSITIVE_FILE_GUARD;

const { buildLineTable, lineOfOffset, lineSpan, lineText, rgLineCount } = await import("../context/lib/line-table.js");
const { lineNeedsRipgrep, translateRgRegex } = await import("../fast/wsindex/rg-dialect.mjs");
const shape = await import("../fast/search-shape.mjs");
const wsIndex = await import("../fast/workspace-index.mjs");
const fast = await import("../fast/mcp-server.mjs");

// The index is only enabled where the recursive watcher was verified.
const INDEXED = process.platform === "win32";
const HAS_RG = spawnSync("rg", ["--version"], { windowsHide: true }).status === 0;
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const KELVIN = String.fromCharCode(0x212a);
const EM_DASH = String.fromCharCode(0x2014);
const CJK = String.fromCharCode(0x4e2d, 0x6587);

after(() => {
  wsIndex.closeAllWorkspaces();
  fast.closeFastResources?.();
  fs.rmSync(SANDBOX, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

let rootSeq = 0;
function makeRoot(files) {
  const root = path.join(SANDBOX, `ws${++rootSeq}`);
  fs.mkdirSync(root, { recursive: true });
  for (const [rel, content] of Object.entries(files)) writeRel(root, rel, content);
  return root;
}
function writeRel(root, rel, content) {
  const abs = path.join(root, ...rel.split("/"));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return abs;
}
/** Brings the workspace to "live" through the server (so it gets the server's own settings). */
async function settle(root) {
  await fast.runBatchSearch({ cwd: root, queries: [{ type: "glob", pattern: "**/*" }] });
  if (process.env.AGY_DART_DISABLE_WSINDEX === "1") return null;
  let handle = null;
  for (let i = 0; i < 100 && !handle; i++) {
    handle = wsIndex.acquireWorkspace(root, { walkIgnoreDirs: new Set(), peek: "known" });
    if (!handle) await new Promise((r) => setTimeout(r, 10));
  }
  assert.ok(handle, "background cold build should register workspace handle");
  await handle.settled();
  return handle;
}
async function search(root, queries, { node = false, input = {} } = {}) {
  const probe = {};
  const res = await fast.runBatchSearch({ cwd: root, queries, ...input }, { forceNodeFallback: node, _indexProbe: probe });
  return { text: res.text, answered: probe.answered ?? queries.map(() => false) };
}
async function withoutIndex(fn) {
  process.env.AGY_DART_DISABLE_WSINDEX = "1";
  try {
    return await fn();
  } finally {
    delete process.env.AGY_DART_DISABLE_WSINDEX;
  }
}
async function slices(root, input) {
  const probe = {};
  const res = await fast.runReadSlices({ cwd: root, ...input }, { _indexProbe: probe });
  return { text: res.text, answered: probe.answered === true };
}

// ---------------------------------------------------------------- unit: LineTable

test("LineTable gives the same lines as splitting, for bytes and for strings", () => {
  const samples = ["", "a", "a\n", "a\nb", "a\r\nb\r\n", "\n\n", "x\ry\r\nz", "tail\r", `u${CJK}\n${EM_DASH}v\n`, "\r\n"];
  for (const sample of samples) {
    for (const source of [sample, Buffer.from(sample, "utf8")]) {
      const table = buildLineTable(source);
      const expected = sample.replace(/\r\n/g, "\n").split("\n");
      assert.equal(table.count, expected.length, JSON.stringify(sample));
      for (let n = 1; n <= table.count; n++) {
        assert.equal(lineText(source, table, n), expected[n - 1], `${JSON.stringify(sample)} line ${n}`);
        const [start, end] = lineSpan(source, table, n);
        assert.equal(lineOfOffset(table, start), n);
        if (end > start) assert.equal(lineOfOffset(table, end - 1), n);
      }
      assert.equal(lineSpan(source, table, 0), null);
      assert.equal(lineSpan(source, table, table.count + 1), null);
      assert.equal(lineText(source, table, table.count + 1), "");
      const scannerLines = sample.split(/\r?\n/);
      if (scannerLines.at(-1) === "") scannerLines.pop();
      assert.equal(rgLineCount(source, table), scannerLines.length, JSON.stringify(sample));
    }
  }
  const big = Buffer.from(Array.from({ length: 5000 }, (_, i) => `line ${i}`).join("\n"));
  const table = buildLineTable(big);
  assert.equal(table.count, 5000);
  assert.equal(lineText(big, table, 4321), "line 4320");
  assert.equal(lineOfOffset(table, big.length - 1), 5000);
});

// ---------------------------------------------------------------- unit: regex dialect gate

test("regex dialect gate accepts only constructs both engines read the same way", () => {
  const ok = translateRgRegex("export\\s+function\\s+extract[A-Za-z]+");
  assert.ok(ok);
  assert.deepEqual(ok.literals, [
    { text: "export", closedLeft: false, closedRight: true },
    { text: "function", closedLeft: true, closedRight: true },
    { text: "extract", closedLeft: true, closedRight: false }
  ]);
  assert.equal(ok.uses.space, true);
  assert.deepEqual(translateRgRegex("foo(?:bar)baz\\(").literals.map((l) => l.text), ["foobarbaz("]);
  assert.deepEqual(translateRgRegex("a(?P<n>b|c)d").literals.map((l) => l.text), ["a", "d"]);
  assert.deepEqual(translateRgRegex("needle(Alpha|Beta)?x").literals.map((l) => l.text), ["needle", "x"]);
  assert.equal(translateRgRegex("alpha|beta").literals.length, 0, "no literal is required by every branch");
  assert.equal(new RegExp(translateRgRegex("a]b}c").source, "u").test("a]b}c"), true);
  // ripgrep refuses to compile this one ("exceeds size limit"), so its error has to come from ripgrep.
  assert.equal(translateRgRegex("x" + "\\w{64}".repeat(40)), null);
  assert.notEqual(translateRgRegex("x\\w{64}"), null);
  for (const rejected of [
    "\\bword\\b", "(?i)x", "a{", "a{,2}", "[[:alpha:]]", "\\p{L}+", "(?=x)y", "(x)\\1", "a**", "\\x41", "\\u0041",
    "[a&&b]", "[]a]", "\\Aabc", "abc\\z", "a\\nb", "(?s:.)", "*a", "a{100}", "ne**dle", "\\<w", ""
  ]) {
    assert.equal(translateRgRegex(rejected), null, rejected);
  }
  const uses = { wordDigit: true, space: true, dot: true };
  assert.equal(lineNeedsRipgrep("plain ascii", uses), false);
  assert.equal(lineNeedsRipgrep("lone\rreturn", uses), true);
  assert.equal(lineNeedsRipgrep(`dash ${EM_DASH} only`, uses), false);
  assert.equal(lineNeedsRipgrep(`letters ${CJK}`, uses), true);
  assert.equal(lineNeedsRipgrep(`letters ${CJK}`, { wordDigit: false, space: true, dot: true }), false);
  assert.equal(lineNeedsRipgrep(`nel ${String.fromCharCode(0x85)}`, { wordDigit: false, space: true, dot: false }), true);
  assert.equal(lineNeedsRipgrep(`sep ${String.fromCharCode(0x2028)}`, { wordDigit: false, space: false, dot: true }), true);
});

// ---------------------------------------------------------------- unit: shared shaper

test("result shaper keeps the per-file cap, the global budget and the truncation flag", () => {
  const counted = [
    { relFile: "a", count: 3 },
    { relFile: "b", count: 51 },
    { relFile: "c", count: 2 }
  ];
  const picked = shape.chooseCountedFiles(counted, { maxResults: 40, perFileCap: 40, multiline: false });
  assert.deepEqual(picked.chosen.map((c) => c.relFile), ["a", "b"]);
  assert.equal(picked.truncated, true);
  const events = (relFile) =>
    Array.from({ length: relFile === "a" ? 3 : 41 }, (_, i) => ({ lineNumber: i + 1, text: `${relFile}${i}`, isMatch: true }));
  const shaped = shape.shapeChosenMatches(picked.chosen, events, {
    maxResults: 40, perFileCap: 40, contextLines: 0, multiline: false, truncated: picked.truncated
  });
  assert.equal(shaped.totalMatches, 40);
  assert.deepEqual(shaped.files.map((f) => f.lines.length), [3, 37]);
  assert.equal(shaped.truncated, true);
  const ranked = shape.rankFuzzyPaths("ab", ["x/ab.js", "ab", "a/b", "zzz"], 2);
  assert.equal(ranked.totalMatched, 3);
  assert.deepEqual(ranked.matches.map((m) => m.path), ["ab", "x/ab.js"]);
});

// ---------------------------------------------------------------- differential parity

function parityCorpus() {
  const files = {
    "src/alpha.js": [
      "import fs from 'node:fs';",
      "export function extractThing(a) { return needleAlpha(a); }",
      "function renderWidget(x) { return x; }",
      "const kelvinneedle = 1; // lower",
      "const zqalpha = 12px;",
      ...Array.from({ length: 60 }, (_, i) => `const common_token${i} = ${i}; // common_token`),
      "export function extractOther() {}"
    ].join("\n") + "\n",
    "src/beta.ts": "export const needleAlpha = 1;\nexport function extractBeta(): void {}\n// NEEDLEALPHA upper\n",
    "src/deep/gamma.py": "def needle_alpha():\n    return 'needleAlpha'\n",
    "docs/readme.md": `# Readme ${EM_DASH} intro\n${CJK} needleAlpha here\nexport function extractDoc\n`,
    "docs/crlf.txt": "first\r\nneedleAlpha crlf\r\nthird\r\n",
    "docs/bom.txt": Buffer.concat([BOM, Buffer.from("needleAlpha at bom\nsecond line\n")]),
    "docs/long.txt":
      `${"x".repeat(300)} needleAlpha ${"y".repeat(100)}\n${CJK.repeat(130)} needleAlpha ${"z".repeat(50)}\nshort\n`,
    "docs/noeol.txt": "needleAlpha no newline",
    "docs/cr-only.txt": "a\rneedleAlpha b\r\nplain\n",
    "docs/kelvin.txt": `${KELVIN}elvinneedle sign\nordinary\n`,
    "docs/empty.txt": "",
    "lib/Upper.JS": "needleAlpha in upper ext\n",
    "vendor/v.js": "needleAlpha in vendor\n",
    "node_modules/m/index.js": "needleAlpha in node_modules\n",
    ".hidden/h.js": "needleAlpha hidden\n",
    ".agents/skills/s.md": "needleAlpha in agents\n",
    "bin/data.bin": Buffer.concat([Buffer.from("needleAlpha\n"), Buffer.from([0, 1, 2]), Buffer.from("\nneedleAlpha again\n")]),
    "bin/late.bin": Buffer.concat([Buffer.from(`needleGamma\n${"p".repeat(9000)}\n`), Buffer.from([0]), Buffer.from("tail\n")]),
    "bad/invalid.txt": Buffer.concat([Buffer.from("needleBeta before\n"), Buffer.from([0xff, 0xfe, 0x41]), Buffer.from("\nafter\n")]),
    "secret/server.pem": "needleAlpha in pem\n",
    ".ignore": "ignored-by-rg/\n",
    "ignored-by-rg/x.js": "needleAlpha ignored by rg\n",
    ".antigravityignore": "agy-ignored/\n",
    "agy-ignored/y.js": "needleAlpha ignored by agy\n"
  };
  for (let i = 1; i <= 60; i++) files[`many/f${String(i).padStart(2, "0")}.js`] = `// file ${i}\nconst sharedNeedle = ${i};\n`;
  return files;
}

const TEXT_QUERIES = [
  { type: "text", pattern: "needleAlpha" },
  { type: "text", pattern: "sharedNeedle" },
  { type: "text", pattern: "common_token" },
  { type: "text", pattern: "needleAlpha", contextLines: 2 },
  { type: "text", pattern: "common_token", contextLines: 1 },
  { type: "text", pattern: "sharedNeedle", maxResults: 3 },
  { type: "text", pattern: "sharedNeedle", maxResults: 200, contextLines: 1 },
  { type: "text", pattern: "needleAlpha", outputMode: "count" },
  { type: "text", pattern: "common_token", outputMode: "count" },
  { type: "text", pattern: "sharedNeedle", outputMode: "files_with_matches", maxResults: 7 },
  { type: "text", pattern: "NEEDLEALPHA", caseSensitive: false },
  { type: "text", pattern: "needlealpha", caseSensitive: false, outputMode: "count" },
  { type: "text", pattern: "kelvinneedle", caseSensitive: false },
  { type: "text", pattern: "needleAlpha", path: "src" },
  { type: "text", pattern: "needleAlpha", path: "vendor" },
  { type: "text", pattern: "needleAlpha", path: "src/alpha.js" },
  { type: "text", pattern: "needleAlpha", glob: "*.js" },
  { type: "text", pattern: "needleAlpha", glob: "!*.md" },
  { type: "text", pattern: "needleAlpha", glob: ".hidden/*" },
  { type: "text", pattern: "needleAlpha", fileType: "js" },
  { type: "text", pattern: "needleAlpha", fileType: "py" },
  { type: "text", pattern: CJK },
  { type: "text", pattern: "renderWidget(" },
  { type: "text", pattern: "extract" },
  { type: "text", pattern: "zq" },
  { type: "text", pattern: "= 1" },
  { type: "text", pattern: "nopeNotHere" },
  { type: "text", pattern: "needleBeta" },
  { type: "text", pattern: "needleGamma" },
  { type: "text", pattern: "needleAlpha", multiline: true },
  { type: "regex", pattern: "export\\s+function\\s+extract[A-Za-z]+" },
  { type: "regex", pattern: "needle(Alpha|Beta)" },
  { type: "regex", pattern: "^import\\s" },
  { type: "regex", pattern: "crlf$" },
  { type: "regex", pattern: "\\bneedleAlpha\\b" },
  { type: "regex", pattern: "(a+)+$" },
  { type: "regex", pattern: "needleAlpha.*bom" },
  { type: "regex", pattern: "\\w+ needleAlpha" },
  { type: "regex", pattern: "[0-9]{2}px" },
  { type: "regex", pattern: "common_token\\d+", maxResults: 10 },
  { type: "regex", pattern: "common_token\\d+", outputMode: "count" },
  { type: "regex", pattern: "function\\s+render[A-Za-z]+\\(", contextLines: 1 },
  { type: "regex", pattern: "needleAlpha b" },
  { type: "regex", pattern: "foo(" },
  { type: "regex", pattern: "NEEDLEALPHA", caseSensitive: false }
];
const PATH_QUERIES = [
  { type: "glob", pattern: "**/*.js" },
  { type: "glob", pattern: "*.js" },
  { type: "glob", pattern: "src/**/*.js" },
  { type: "glob", pattern: "src/*.js" },
  { type: "glob", pattern: "many/*.js", maxResults: 10 },
  { type: "glob", pattern: "**/*" },
  { type: "glob", pattern: "docs/*.txt" },
  { type: "glob", pattern: "**/gamma.py" },
  { type: "glob", pattern: "gamma.py" },
  { type: "glob", pattern: "src/deep/gamma.py" },
  { type: "glob", pattern: "{src,lib}/**/*.{js,JS}" },
  { type: "glob", pattern: "**/*.JS" },
  { type: "glob", pattern: "src/**" },
  { type: "glob", pattern: "**/f[0-9]1.js" },
  { type: "glob", pattern: "many/f0?.js" },
  { type: "glob", pattern: "nomatch|alpha" },
  { type: "glob", pattern: "readme" },
  { type: "glob", pattern: "zzznothing" },
  { type: "glob", pattern: ".hidden/*" },
  { type: "glob", pattern: "**/*.js", path: "src" },
  { type: "glob", pattern: "*.py", path: "src/deep" },
  { type: "glob", pattern: "**/*.js", sortBy: "mtime", maxResults: 3 },
  { type: "glob", pattern: "**/*.md", path: ".agents" },
  { type: "fuzzy", pattern: "alpha" },
  { type: "fuzzy", pattern: "srcalp" },
  { type: "fuzzy", pattern: "gam py" },
  { type: "fuzzy", pattern: "readme" },
  { type: "fuzzy", pattern: "zzzzqq" },
  { type: "fuzzy", pattern: "f01" },
  { type: "fuzzy", pattern: "upper", fileType: "js" },
  { type: "fuzzy", pattern: "f", path: "many", maxResults: 5 },
  { type: "fuzzy", pattern: "f", maxResults: 200 },
  { type: "fuzzy", pattern: "DOCS/README.MD" }
];

test("batch_search answers equal the unindexed answers for text, regex, glob and fuzzy on both backends", async () => {
  const root = makeRoot(parityCorpus());
  const handle = await settle(root);
  const answeredByIndex = new Set();
  const backends = HAS_RG ? [false, true] : [true];
  for (const node of backends) {
    for (const query of node ? TEXT_QUERIES : [...TEXT_QUERIES, ...PATH_QUERIES]) {
      const label = `${node ? "node" : "rg"} ${JSON.stringify(query)}`;
      const first = await search(root, [query], { node });
      await handle.settled();
      const second = await search(root, [query], { node });
      const expected = await withoutIndex(async () => (await search(root, [query], { node })).text);
      assert.equal(first.text, expected, `first call: ${label}`);
      assert.equal(second.text, expected, `settled call: ${label}`);
      if (second.answered[0]) answeredByIndex.add(label);
    }
  }
  // A batch mixes answers from the index with answers from the old path.
  const mixed = [TEXT_QUERIES[0], TEXT_QUERIES[34], PATH_QUERIES[0], PATH_QUERIES[23], { type: "git", pattern: "status" }];
  const mixedIndexed = await search(root, mixed);
  const mixedPlain = await withoutIndex(async () => (await search(root, mixed)).text);
  assert.equal(mixedIndexed.text, mixedPlain);

  if (!INDEXED) return;
  const mustAnswer = [
    ...(HAS_RG
      ? [
          `rg ${JSON.stringify(TEXT_QUERIES[1])}`,
          `rg ${JSON.stringify(TEXT_QUERIES[5])}`,
          `rg ${JSON.stringify(TEXT_QUERIES[9])}`,
          `rg ${JSON.stringify({ type: "text", pattern: "needleAlpha", path: "src" })}`,
          `rg ${JSON.stringify({ type: "text", pattern: "needleAlpha", fileType: "js" })}`,
          `rg ${JSON.stringify({ type: "text", pattern: "renderWidget(" })}`,
          `rg ${JSON.stringify({ type: "regex", pattern: "export\\s+function\\s+extract[A-Za-z]+" })}`,
          `rg ${JSON.stringify({ type: "regex", pattern: "function\\s+render[A-Za-z]+\\(", contextLines: 1 })}`,
          `rg ${JSON.stringify({ type: "regex", pattern: "common_token\\d+", outputMode: "count" })}`
        ]
      : []),
    `node ${JSON.stringify(TEXT_QUERIES[1])}`,
    `node ${JSON.stringify({ type: "text", pattern: "needleAlpha", glob: "*.js" })}`,
    `node ${JSON.stringify({ type: "text", pattern: "NEEDLEALPHA", caseSensitive: false })}`,
    ...(HAS_RG ? PATH_QUERIES.filter((q) => !q.sortBy && !q.pattern.startsWith(".")).map((q) => `rg ${JSON.stringify(q)}`) : [])
  ];
  for (const label of mustAnswer) assert.ok(answeredByIndex.has(label), `expected the index to answer: ${label}`);
  // Cases the index must hand back: it cannot prove them.
  for (const label of [
    `rg ${JSON.stringify({ type: "text", pattern: "needleAlpha" })}`, // a binary file holds the needle
    `rg ${JSON.stringify({ type: "text", pattern: "needleBeta" })}`, // only in an invalid UTF-8 file
    `rg ${JSON.stringify({ type: "regex", pattern: "\\bneedleAlpha\\b" })}`,
    `rg ${JSON.stringify({ type: "regex", pattern: "(a+)+$" })}`,
    `rg ${JSON.stringify({ type: "regex", pattern: "needleAlpha b" })}`, // candidate line holds a lone CR
    `rg ${JSON.stringify({ type: "text", pattern: "kelvinneedle", caseSensitive: false })}`, // Kelvin sign folds onto k
    `rg ${JSON.stringify({ type: "text", pattern: "needleAlpha", multiline: true })}`,
    `rg ${JSON.stringify({ type: "text", pattern: "needleAlpha", path: "src/alpha.js" })}`,
    `rg ${JSON.stringify({ type: "glob", pattern: ".hidden/*" })}`,
    `node ${JSON.stringify({ type: "regex", pattern: "(a+)+$" })}`
  ]) {
    assert.ok(!answeredByIndex.has(label), `expected the old path to answer: ${label}`);
  }
});

test("read_slices answers equal the unindexed answers, and odd files go to the old path", async () => {
  const root = makeRoot(parityCorpus());
  await settle(root);
  const cases = [
    { outlines: ["src/alpha.js", "src/beta.ts", "src/deep/gamma.py"] },
    { lineRanges: ["src/alpha.js:1-5", "docs/crlf.txt:1-9", "docs/bom.txt:1-2", "docs/noeol.txt:1-1", "docs/long.txt:2-3"] },
    { outlines: ["src/alpha.js"], lineRanges: ["src/alpha.js:60-70", "docs/readme.md:1-3"] },
    { slices: [{ path: "src/alpha.js", ranges: [[3, 4], [500, 600], [9, 2], ["x", 1], [0, 2]] }] },
    { lineRanges: ["docs/empty.txt:1-3", "docs/cr-only.txt:1-3"] },
    { outlines: ["src/alpha.js"], lineRanges: ["src/alpha.js:1-66"], maxChars: 1200 },
    { lineRanges: ["bin/data.bin:1-2"] },
    { lineRanges: ["bad/invalid.txt:1-3"] },
    { lineRanges: ["missing/file.txt:1-3", "src/alpha.js:1-2"] },
    { outlines: [".hidden/h.js"] }
  ];
  const first = [];
  const repeated = [];
  for (const input of cases) {
    const indexed = await slices(root, input);
    const plain = await withoutIndex(async () => (await slices(root, input)).text);
    assert.equal(indexed.text, plain, JSON.stringify(input));
    const again = await slices(root, input);
    assert.equal(again.text, plain, `repeat of ${JSON.stringify(input)}`);
    first.push(indexed.answered);
    repeated.push(again.answered);
  }
  if (INDEXED) {
    // textFileAt returns null so read_slices stays on SLICE_LINES_CACHE + OS page cache (0 B workspace RAM).
    assert.deepEqual(first, first.map(() => false));
    assert.deepEqual(repeated, repeated.map(() => false));
  }
});

test("read_slices keeps the cache behaviour of the old path across a series of calls", async () => {
  const run = async (root, expectIndexed) => {
    const file = path.join(root, "sample.txt");
    const stamp = Math.floor(Date.now() / 1000) - 60;
    fs.utimesSync(file, stamp, stamp);
    const seen = [];
    const read = async (input) => {
      const res = await slices(root, input);
      if (expectIndexed !== null) assert.equal(res.answered, expectIndexed, JSON.stringify(input));
      seen.push(res.text);
      return res.text;
    };
    assert.match(await read({ slices: [{ path: "sample.txt", ranges: [[1, 3]] }] }), /alpha_0001/);
    // Same size and same modification time: the old path keeps serving the lines it cached.
    fs.writeFileSync(file, "DELTA_0001\nbeta__0002\ngamma_0003\n");
    fs.utimesSync(file, stamp, stamp);
    assert.match(await read({ slices: [{ path: "sample.txt", ranges: [[1, 2]] }] }), /alpha_0001/);
    const edit = await fast.runApplyEdits({ cwd: root, edits: [{ path: "sample.txt", hunks: [{ target: "DELTA_0001", replacement: "OMEGA_0001" }] }] });
    assert.ok(!edit.isError, edit.text);
    assert.match(await read({ slices: [{ path: "sample.txt", ranges: [[1, 2]] }] }), /OMEGA_0001/);
    // A new modification time is a cache miss on either path.
    fs.writeFileSync(file, "THETA_0001\nbeta__0002\ngamma_0003\n");
    assert.match(await read({ slices: [{ path: "sample.txt", ranges: [[1, 1]] }] }), /THETA_0001/);
    return seen;
  };
  const corpus = { "sample.txt": "alpha_0001\nbeta__0002\ngamma_0003\n" };
  const indexedRoot = makeRoot(corpus);
  await settle(indexedRoot);
  const indexed = await run(indexedRoot, INDEXED ? false : null);
  const plainRoot = makeRoot(corpus);
  const plain = await withoutIndex(() => run(plainRoot, false));
  assert.deepEqual(indexed, plain);
});

test("batch_search leaves a call to the old path wherever its result cache applies", { skip: !INDEXED || !HAS_RG }, async () => {
  const stamp = Math.floor(Date.now() / 1000) - 60;
  const restamp = (root, rels) => {
    for (const rel of rels) fs.utimesSync(path.join(root, ...rel.split("/")), stamp, stamp);
    fs.utimesSync(root, stamp, stamp);
  };
  const run = async (root, expected) => {
    const seen = [];
    const ask = async (pattern, label) => {
      const res = await search(root, [{ type: "text", pattern }]);
      if (expected) assert.deepEqual(res.answered, [expected[label]], `${label}: ${pattern}`);
      seen.push(res.text);
      return res.text;
    };
    restamp(root, ["src/service.js", "src"]);
    const first = await ask("NEEDLE_ALPHA_1111", "small");
    assert.match(first, /NEEDLE_ALPHA_1111/);
    // Same size, same times: the cache of the old path cannot tell, and returns what it stored.
    fs.writeFileSync(path.join(root, "src", "service.js"), 'export const TOKEN = "NEEDLE_OMEGA_9999";\n');
    restamp(root, ["src/service.js", "src"]);
    assert.equal(await ask("NEEDLE_ALPHA_1111", "small"), first);
    // Past 160 files the old path caches nothing, so the index answers and the write shows at once.
    for (let i = 0; i < 170; i++) writeRel(root, `bulk/f${i}.txt`, `filler ${i}\n`);
    await settle(root);
    assert.match(await ask("NEEDLE_ALPHA_1111", "large"), /\(no matches\)/);
    fs.writeFileSync(path.join(root, "src", "service.js"), 'export const TOKEN = "NEEDLE_GAMMA_3333";\n');
    restamp(root, ["src/service.js", "src"]);
    assert.match(await ask("NEEDLE_GAMMA_3333", "large"), /NEEDLE_GAMMA_3333/);
    return seen;
  };
  const corpus = { "src/service.js": 'export const TOKEN = "NEEDLE_ALPHA_1111";\n' };
  delete process.env.AGY_DART_SEARCH_CACHE_TTL_MS;
  try {
    const indexedRoot = makeRoot(corpus);
    await settle(indexedRoot);
    const indexed = await run(indexedRoot, { small: false, large: true });
    const plainRoot = makeRoot(corpus);
    const plain = await withoutIndex(() => run(plainRoot, null));
    assert.deepEqual(indexed, plain);
  } finally {
    process.env.AGY_DART_SEARCH_CACHE_TTL_MS = "0";
  }
});

// ---------------------------------------------------------------- coherence

test("a write is visible to the very next call, with no wait in between", { skip: !INDEXED }, async () => {
  const root = makeRoot({ "a.txt": "start marker0\n", "dir/b.js": "const marker0 = 0;\n", "keep.md": "unrelated\n" });
  await settle(root);
  const expectText = async (pattern, files) => {
    const res = await search(root, [{ type: "text", pattern }], { node: true });
    assert.deepEqual(res.answered, [true], `index answered ${pattern}`);
    const listed = res.text.split("\n").filter((line) => line && !line.startsWith(" ") && !line.startsWith("#") && !line.startsWith("("));
    assert.deepEqual(listed, files, res.text);
  };
  await expectText("marker0", ["a.txt", "dir/b.js"]);

  // One file, same tick.
  fs.writeFileSync(path.join(root, "a.txt"), "start marker1\n");
  await expectText("marker1", ["a.txt"]);
  await expectText("marker0", ["dir/b.js"]);

  // Several files at once: the change records for these arrive over more than one loop turn.
  for (let i = 0; i < 8; i++) writeRel(root, `multi/m${i}.txt`, `marker2 in ${i}\n`);
  await expectText("marker2", Array.from({ length: 8 }, (_, i) => `multi/m${i}.txt`));

  // Entered from an I/O callback, where a single setImmediate runs before any change record.
  await new Promise((resolve, reject) => {
    fs.readFile(path.join(root, "keep.md"), () => {
      fs.writeFileSync(path.join(root, "a.txt"), "start marker3\n");
      fs.writeFileSync(path.join(root, "dir", "b.js"), "const marker3 = 3;\n");
      expectText("marker3", ["a.txt", "dir/b.js"]).then(resolve, reject);
    });
  });

  // Delete, rename and a directory that appears with content already inside it.
  fs.rmSync(path.join(root, "a.txt"));
  fs.renameSync(path.join(root, "dir", "b.js"), path.join(root, "dir", "c.js"));
  await expectText("marker3", ["dir/c.js"]);
  const staging = path.join(SANDBOX, `staging${rootSeq}`);
  fs.mkdirSync(path.join(staging, "inner"), { recursive: true });
  fs.writeFileSync(path.join(staging, "inner", "moved.txt"), "marker4 moved in\n");
  fs.renameSync(staging, path.join(root, "arrived"));
  await expectText("marker4", ["arrived/inner/moved.txt"]);
  const globbed = await search(root, [{ type: "glob", pattern: "**/*.txt" }, { type: "fuzzy", pattern: "moved" }]);
  assert.deepEqual(globbed.answered, [true, true]);
  assert.match(globbed.text, /arrived\/inner\/moved\.txt/);
  assert.doesNotMatch(globbed.text, /a\.txt\n/);

  // apply_edits followed at once by a search and a read.
  const edit = await fast.runApplyEdits({ cwd: root, edits: [{ path: "keep.md", hunks: [{ target: "unrelated", replacement: "marker5 edited" }] }] });
  assert.ok(!edit.isError, edit.text);
  await expectText("marker5", ["keep.md"]);
  const read = await slices(root, { lineRanges: ["keep.md:1-1"] });
  assert.equal(read.answered, false);
  assert.match(read.text, /1: marker5 edited/);
  fs.writeFileSync(path.join(root, "keep.md"), "marker6 direct\nsecond\n");
  const reread = await slices(root, { outlines: ["keep.md"], lineRanges: ["keep.md:1-2"] });
  assert.equal(reread.answered, false);
  assert.match(reread.text, /1: marker6 direct\n2: second/);
  const rereadAgain = await slices(root, { outlines: ["keep.md"], lineRanges: ["keep.md:1-2"] });
  assert.equal(rereadAgain.answered, false);
  assert.equal(rereadAgain.text, reread.text);

  // The ripgrep backend: a new file changes ripgrep's file set, so the first answer comes from ripgrep itself.
  if (HAS_RG) {
    writeRel(root, "fresh/new.txt", "marker7 brand new\n");
    const viaRg = await search(root, [{ type: "text", pattern: "marker7" }]);
    assert.match(viaRg.text, /fresh\/new\.txt/);
    fs.writeFileSync(path.join(root, ".ignore"), "fresh/\n");
    const ignored = await search(root, [{ type: "text", pattern: "marker7" }]);
    assert.match(ignored.text, /\(no matches\)/);
    const handle = wsIndex.acquireWorkspace(root, { walkIgnoreDirs: new Set() });
    await handle.settled();
    const settled = await search(root, [{ type: "text", pattern: "marker7" }]);
    assert.match(settled.text, /\(no matches\)/);
    fs.rmSync(path.join(root, ".ignore"));
    assert.match((await search(root, [{ type: "text", pattern: "marker7" }])).text, /fresh\/new\.txt/);
  }
});

test("a burst too large for the watcher forces a rebuild, and answers stay correct throughout", { skip: !INDEXED }, async () => {
  const root = makeRoot({ "seed.txt": "burstseed\n" });
  const handle = await settle(root);
  const before = handle.stats().reconciles;
  for (let i = 0; i < 2300; i++) writeRel(root, `burst/d${i % 23}/f${i}.txt`, i === 2299 ? "burstlast needle\n" : `burst ${i}\n`);
  const during = await search(root, [{ type: "text", pattern: "burstlast" }], { node: true });
  assert.match(during.text, /burst\/d22\/f2299\.txt/);
  await handle.settled();
  assert.ok(handle.stats().reconciles > before, "the overflow triggered a metadata reconcile");
  assert.equal(handle.state(), "live");
  fs.writeFileSync(path.join(root, "burst", "d0", "f0.txt"), "burstafter needle\n");
  const afterwards = await search(root, [{ type: "text", pattern: "burstafter" }, { type: "text", pattern: "burstlast" }], { node: true });
  assert.deepEqual(afterwards.answered, [true, true]);
  assert.match(afterwards.text, /burst\/d0\/f0\.txt/);
  assert.match(afterwards.text, /burst\/d22\/f2299\.txt/);
});

test("deleting and recreating the workspace root never serves the old content", { skip: !INDEXED }, async () => {
  const root = makeRoot({ "old.txt": "rootgen one\n" });
  const handle = await settle(root);
  fs.rmSync(root, { recursive: true, force: true });
  const gone = await fast.runBatchSearch({ cwd: root, queries: [{ type: "text", pattern: "rootgen" }] }, { forceNodeFallback: true });
  assert.equal(gone.isError, true);
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, "new.txt"), "rootgen two\n");
  const back = await search(root, [{ type: "text", pattern: "rootgen" }], { node: true });
  assert.match(back.text, /new\.txt\n {2}1: rootgen two/);
  assert.doesNotMatch(back.text, /old\.txt/);
  await handle.settled();
  const settled = await search(root, [{ type: "text", pattern: "rootgen" }], { node: true });
  assert.deepEqual(settled.answered, [true]);
  assert.match(settled.text, /new\.txt\n {2}1: rootgen two/);
});

// ---------------------------------------------------------------- safety

test("sensitive files are never reported or read through the index when the guard denies them", async () => {
  const root = makeRoot({ "secret/server.pem": "pemneedle PRIVATE\n", "plain.txt": "pemneedle public\n" });
  await settle(root);
  process.env.AGY_DART_SENSITIVE_FILE_GUARD = "deny";
  try {
    for (const node of HAS_RG ? [false, true] : [true]) {
      const res = await search(root, [{ type: "text", pattern: "pemneedle" }, { type: "regex", pattern: "pemneedle\\s+[A-Z]+" }], { node });
      assert.doesNotMatch(res.text, /server\.pem/, res.text);
      assert.match(res.text, /plain\.txt/);
      const plain = await withoutIndex(async () => (await search(root, [{ type: "text", pattern: "pemneedle" }, { type: "regex", pattern: "pemneedle\\s+[A-Z]+" }], { node })).text);
      assert.equal(res.text, plain);
    }
    const read = await slices(root, { outlines: ["secret/server.pem"], lineRanges: ["secret/server.pem:1-1", "plain.txt:1-1"] });
    assert.equal(read.answered, false);
    assert.match(read.text, /Blocked reading sensitive file 'server\.pem'/);
    assert.doesNotMatch(read.text, /PRIVATE/);
  } finally {
    delete process.env.AGY_DART_SENSITIVE_FILE_GUARD;
  }
  const open = await search(root, [{ type: "text", pattern: "pemneedle" }], { node: true });
  assert.match(open.text, /secret\/server\.pem/);
});

test("catastrophic regexes are refused exactly as before and never run inside the index", async () => {
  const root = makeRoot({ "a.txt": `${"a".repeat(64)}!\n` });
  await settle(root);
  const unsafe = await search(root, [{ type: "regex", pattern: "(a+)+$" }, { type: "regex", pattern: "(a|aa)+$" }], { node: true });
  assert.deepEqual(unsafe.answered, [false, false]);
  assert.match(unsafe.text, /Unsafe regex: rejected to prevent catastrophic backtracking/);
  if (HAS_RG) {
    const started = Date.now();
    const viaRg = await search(root, [{ type: "regex", pattern: "(a+)+$" }]);
    assert.deepEqual(viaRg.answered, [false]);
    assert.ok(Date.now() - started < 5000);
  }
});

test("at most four workspaces stay indexed; the least recently used one is disposed", { skip: !INDEXED }, async () => {
  wsIndex.closeAllWorkspaces();
  const roots = Array.from({ length: 5 }, (_, i) => makeRoot({ "f.txt": `lru ${i}\n` }));
  const handles = [];
  for (const root of roots) handles.push(await settle(root));
  assert.equal(handles[0].state(), "dead");
  assert.deepEqual(handles.slice(1).map((h) => h.state()), ["live", "live", "live", "live"]);
  const again = await search(roots[0], [{ type: "text", pattern: "lru" }], { node: true });
  assert.match(again.text, /f\.txt\n {2}1: lru 0/);
  wsIndex.closeAllWorkspaces();
  assert.deepEqual(handles.slice(1).map((h) => h.state()), ["dead", "dead", "dead", "dead"]);
});

// ---------------------------------------------------------------- process hygiene

function runNode(args, { input, env = {}, timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: REPO,
      env: { ...process.env, AGY_DART_DISABLE_COMPILE_CACHE: "1", ...env },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });
    const out = [];
    const err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`child did not exit within ${timeoutMs} ms; stdout so far: ${Buffer.concat(out).toString().slice(0, 400)}`));
    }, timeoutMs);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err) });
    });
    if (typeof input === "function") input(child);
    else child.stdin.end(input ?? "");
  });
}

test("a process that used the index exits on its own with empty stderr, even after its root was deleted", async () => {
  const root = makeRoot({ "a.txt": "exitneedle\n", "sub/b.txt": "exitneedle too\n" });
  const script = path.join(SANDBOX, `exit-${rootSeq}.mjs`);
  fs.writeFileSync(
    script,
    [
      `import fs from "node:fs";`,
      `const fast = await import(${JSON.stringify(pathToFileURL(path.join(REPO, "fast", "mcp-server.mjs")).href)});`,
      `const wsIndex = await import(${JSON.stringify(pathToFileURL(path.join(REPO, "fast", "workspace-index.mjs")).href)});`,
      `const root = ${JSON.stringify(root)};`,
      `const probe = {};`,
      `await fast.runBatchSearch({ cwd: root, queries: [{ type: "text", pattern: "exitneedle" }] }, { forceNodeFallback: true });`,
      `let handle = null;`,
      `for (let i = 0; i < 100 && !handle; i++) { handle = wsIndex.acquireWorkspace(root, { walkIgnoreDirs: new Set(), peek: "known" }); if (!handle) await new Promise((r) => setTimeout(r, 10)); }`,
      `if (handle) await handle.settled();`,
      `const res = await fast.runBatchSearch({ cwd: root, queries: [{ type: "text", pattern: "exitneedle" }] }, { forceNodeFallback: true, _indexProbe: probe });`,
      `await fast.runReadSlices({ cwd: root, lineRanges: ["a.txt:1-1"] });`,
      `if (process.argv[2] === "delete") { fs.rmSync(root, { recursive: true, force: true }); await new Promise((r) => setTimeout(r, 300)); }`,
      `process.stdout.write(JSON.stringify({ text: res.text, answered: probe.answered ?? null }));`
    ].join("\n")
  );
  for (const mode of ["keep", "delete"]) {
    const started = Date.now();
    const done = await runNode([script, mode], { timeoutMs: 30000 });
    assert.equal(done.code, 0, `${mode}: exit code`);
    assert.equal(done.stderr.length, 0, `${mode}: stderr must stay empty, got ${done.stderr.toString().slice(0, 300)}`);
    const parsed = JSON.parse(done.stdout);
    assert.match(parsed.text, /a\.txt\n {2}1: exitneedle/);
    if (INDEXED) assert.deepEqual(parsed.answered, [true], `${mode}: the index answered`);
    assert.ok(Date.now() - started < 20000);
  }
});

test("the stdio server answers from the index within the size cap, writes nothing to stderr and exits when stdin closes", async () => {
  const root = makeRoot(parityCorpus());
  const queries = [
    { type: "text", pattern: "sharedNeedle" },
    { type: "regex", pattern: "export\\s+function\\s+extract[A-Za-z]+" },
    { type: "glob", pattern: "**/*.js" },
    { type: "fuzzy", pattern: "alpha" }
  ];
  const responses = new Map();
  const done = await runNode([path.join(REPO, "fast", "mcp-server.mjs")], {
    env: { ANTIGRAVITY_WORKSPACE_ROOT: root },
    input(child) {
      let buffered = "";
      const send = (id, method, params) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      const steps = [
        () => send(1, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "wsindex-test", version: "1.0" } }),
        () => send(2, "tools/call", { name: "batch_search", arguments: { cwd: root, queries } }),
        () => send(3, "tools/call", { name: "batch_search", arguments: { cwd: root, queries } }),
        () => send(4, "tools/call", { name: "read_slices", arguments: { cwd: root, outlines: ["src/alpha.js"], lineRanges: ["src/alpha.js:1-40"] } }),
        () => child.stdin.end()
      ];
      child.stdout.on("data", (chunk) => {
        buffered += chunk.toString("utf8");
        let nl;
        while ((nl = buffered.indexOf("\n")) !== -1) {
          const line = buffered.slice(0, nl).trim();
          buffered = buffered.slice(nl + 1);
          if (!line) continue;
          const msg = JSON.parse(line);
          if (msg.id === undefined) continue;
          responses.set(msg.id, { msg, bytes: Buffer.byteLength(line, "utf8") });
          steps.shift()?.();
        }
      });
      steps.shift()();
    }
  });
  assert.equal(done.code, 0);
  assert.equal(done.stderr.length, 0, done.stderr.toString().slice(0, 300));
  for (const id of [2, 3, 4]) {
    const entry = responses.get(id);
    assert.ok(entry, `response ${id}`);
    assert.ok(entry.bytes <= 8800, `response ${id} is ${entry.bytes} bytes`);
    assert.equal(entry.msg.result.isError, false);
  }
  const text = (id) => responses.get(id).msg.result.content[0].text;
  assert.equal(text(2), text(3), "the cold call and the indexed call return the same text");
  const direct = await withoutIndex(async () => (await search(root, queries)).text);
  assert.equal(text(3), direct);
});

test("the server never loads the index at startup", () => {
  const source = fs.readFileSync(path.join(REPO, "fast", "mcp-server.mjs"), "utf8");
  assert.doesNotMatch(source, /^import[^\n]*workspace-index/m);
  assert.doesNotMatch(source, /^import[^\n]*wsindex\//m);
  assert.deepEqual(Object.keys(wsIndex).sort(), ["acquireWorkspace", "closeAllWorkspaces", "noteWritten"]);
});

test("interrogate regression: scanOnly files (>4096B token) honor caseSensitive:false text search", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-ws-scanonly-"));
  t.after(() => {
    wsIndex.closeAllWorkspaces();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  fs.writeFileSync(path.join(root, "long.txt"), "x".repeat(4097) + " Needle here\n", "utf8");
  fs.writeFileSync(path.join(root, "normal.txt"), "another needle line\n", "utf8");
  // Prime index
  await search(root, [{ type: "text", pattern: "Needle", caseSensitive: true, outputMode: "files_with_matches" }]);
  for (const pat of ["needle", "NEEDLE"]) {
    const queries = [{ type: "text", pattern: pat, caseSensitive: false, outputMode: "files_with_matches" }];
    const indexed = await search(root, queries);
    const direct = await withoutIndex(() => search(root, queries));
    assert.equal(indexed.text, direct.text, `case-insensitive scanOnly mismatch for ${pat}`);
    assert.ok(indexed.text.includes("long.txt"), `long.txt must match ${pat}`);
  }
});

test("cold-start policy: read_slices never triggers build, first batch_search stays unindexed, idle background build serves call 2", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-ws-coldpolicy-"));
  t.after(() => {
    wsIndex.closeAllWorkspaces();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  fs.writeFileSync(path.join(root, "alpha.js"), "export const coldAlphaToken = 42;\n", "utf8");
  fs.writeFileSync(path.join(root, "beta.js"), "export const coldBetaToken = 99;\n", "utf8");

  // 1. read_slices on an unseen root never creates or starts a workspace index
  const readProbe = {};
  const rRead = await fast.runReadSlices(
    { cwd: root, lineRanges: ["alpha.js:1-1"] },
    { _indexProbe: readProbe }
  );
  assert.equal(rRead.isError, false);
  assert.equal(readProbe.answered, undefined, "read_slices must not trigger or wait on a cold build");
  assert.equal(wsIndex.acquireWorkspace(root, { walkIgnoreDirs: new Set(), peek: "known" }), null);

  // 2. First batch_search on a cold root runs unindexed (zero contention with background build)
  const probe1 = {};
  const r1 = await fast.runBatchSearch(
    { cwd: root, queries: [{ type: "text", pattern: "coldAlphaToken" }] },
    { forceNodeFallback: true, _indexProbe: probe1 }
  );
  assert.equal(r1.isError, false);
  assert.equal(probe1.answered, undefined, "first batch_search on cold root should take unindexed path");
  assert.equal(
    wsIndex.acquireWorkspace(root, { walkIgnoreDirs: new Set(), peek: "known" }),
    null,
    "Call 1 must not start Worker build during Call 1"
  );

  // 3. Yield until the 35 ms idle timer registers and finishes the background Worker build
  let handle = null;
  for (let i = 0; i < 100 && !handle; i++) {
    await new Promise((r) => setTimeout(r, 15));
    handle = wsIndex.acquireWorkspace(root, { walkIgnoreDirs: new Set(), peek: "known" });
  }
  assert.ok(handle, "background Worker build must register a workspace handle");
  await handle.settled();

  // 4. Subsequent batch_search and read_slices are answered by the live index
  const probe2 = {};
  const r2 = await fast.runBatchSearch(
    { cwd: root, queries: [{ type: "text", pattern: "coldBetaToken" }] },
    { forceNodeFallback: true, _indexProbe: probe2 }
  );
  assert.equal(r2.isError, false);
  if (INDEXED) assert.deepEqual(probe2.answered, [true], "second batch_search after idle build must hit index");

  const readProbe2 = {};
  const rRead2 = await fast.runReadSlices(
    { cwd: root, lineRanges: ["beta.js:1-1"] },
    { _indexProbe: readProbe2 }
  );
  assert.equal(rRead2.isError, false);
  if (INDEXED) assert.equal(readProbe2.answered, false, "read_slices delegates cleanly to SLICE_LINES_CACHE (0 B workspace RAM)");

  // 5. 0 ms burst Call 2 cancels the 35 ms idle timer, runs unindexed with zero contention,
  //    then flushes immediately after Call 2 so Call 3 hits the live index.
  const burstRoot = makeRoot({ "burst.js": "export const burstToken = 123;\n" });
  const burstProbe1 = {};
  const b1 = await fast.runBatchSearch(
    { cwd: burstRoot, queries: [{ type: "text", pattern: "burstToken" }] },
    { forceNodeFallback: true, _indexProbe: burstProbe1 }
  );
  assert.equal(b1.isError, false);
  assert.equal(burstProbe1.answered, undefined);

  const burstProbe2 = {};
  const b2 = await fast.runBatchSearch(
    { cwd: burstRoot, queries: [{ type: "text", pattern: "burstToken" }] },
    { forceNodeFallback: true, _indexProbe: burstProbe2 }
  );
  assert.equal(b2.isError, false);
  assert.equal(burstProbe2.answered, undefined, "0 ms burst Call 2 must run unindexed without blocking");
  assert.equal(
    wsIndex.acquireWorkspace(burstRoot, { walkIgnoreDirs: new Set(), peek: "known" }),
    null,
    "0 ms burst Call 2 must not start Worker until after Call 2 completes"
  );

  let burstHandle = null;
  for (let i = 0; i < 100 && !burstHandle; i++) {
    await new Promise((r) => setTimeout(r, 10));
    burstHandle = wsIndex.acquireWorkspace(burstRoot, { walkIgnoreDirs: new Set(), peek: "known" });
  }
  assert.ok(burstHandle, "burst Call 2 completion must trigger immediate background Worker build");
  await burstHandle.settled();

  const burstProbe3 = {};
  const b3 = await fast.runBatchSearch(
    { cwd: burstRoot, queries: [{ type: "text", pattern: "burstToken" }] },
    { forceNodeFallback: true, _indexProbe: burstProbe3 }
  );
  assert.equal(b3.isError, false);
  if (INDEXED) assert.deepEqual(burstProbe3.answered, [true], "Call 3 after burst flush must hit live index");
});

test("stdio batch_search never drops an in-flight response on stdin EOF while waitRg is pending", async () => {
  const root = makeRoot(
    Object.fromEntries(
      Array.from({ length: 8 }, (_, i) => [i % 2 ? `src/f${i}.txt` : `f${i}.txt`, `alpha line ${i}\nbeta ${i}\n`])
    )
  );
  const serverPath = path.join(REPO, "fast", "mcp-server.mjs");
  for (const delay of [20, 60, 150]) {
    const child = spawn(process.execPath, [serverPath], {
      cwd: root,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, ANTIGRAVITY_WORKSPACE_ROOT: root }
    });
    let out = "";
    let stderrBytes = 0;
    const waiters = new Map();
    const got = new Set();
    child.stdout.on("data", (d) => {
      out += d.toString("utf8");
      let nl;
      while ((nl = out.indexOf("\n")) >= 0) {
        const line = out.slice(0, nl).trim();
        out = out.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined) {
          got.add(msg.id);
          waiters.get(msg.id)?.(msg);
        }
      }
    });
    child.stderr.on("data", (d) => {
      stderrBytes += d.length;
    });
    const send = (id, method, params) => {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      return new Promise((resolve) => waiters.set(id, resolve));
    };
    const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
    await send(1, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "eof-liveness-test", version: "1.0" }
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    const call = (id) =>
      send(id, "tools/call", {
        name: "batch_search",
        arguments: { cwd: root, queries: [{ type: "text", pattern: "alpha" }] }
      });
    await Promise.all([call(2), call(3)]);
    await new Promise((r) => setTimeout(r, delay));
    call(4);
    child.stdin.end();
    const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r("TIMEOUT"), 8000))]);
    if (code === "TIMEOUT") child.kill();
    assert.equal(code, 0, `server must exit cleanly with code 0 (delay=${delay}ms)`);
    assert.equal(stderrBytes, 0, `server must emit 0 bytes on stderr (delay=${delay}ms)`);
    assert.equal(got.has(4), true, `in-flight batch_search response must not be dropped on stdin EOF (delay=${delay}ms)`);
  }
});

test("varint-index: mid-build noteWritten coherence, >48 MiB corpus without raw-content cap, and buffer detachment", async () => {
  const { Workspace } = await import("../fast/wsindex/workspace.mjs");
  const { detachBuffer } = await import("../fast/wsindex/codec.mjs");
  const { resolveSearchDir, searchLines } = await import("../fast/wsindex/query.mjs");

  const ownBuf = new Uint32Array(4096);
  assert.equal(ownBuf.buffer.byteLength, 16384);
  detachBuffer(ownBuf);
  assert.equal(ownBuf.buffer.byteLength, 0, "owned TypedArray backing ArrayBuffer must detach to 0 bytes");

  const pooled = Buffer.allocUnsafe(32);
  const pooledBackingLen = pooled.buffer.byteLength;
  detachBuffer(pooled);
  assert.equal(pooled.buffer.byteLength, pooledBackingLen, "shared Buffer pool slice must never be detached");

  const files = {};
  for (let i = 0; i < 400; i++) {
    files[`src/f${String(i).padStart(3, "0")}.js`] =
      `export const item_${i} = ${i};\n` + "export function pad(a, b) { return a + b; }\n".repeat(40);
  }
  files["src/target.js"] = "export const beforeMidBuild = 1;\n";
  const midRoot = makeRoot(files);

  const wsMid = new Workspace(midRoot, new Set());
  wsMid.start({ waitForBuild: true, prefetchRg: false });
  try {
    assert.equal(wsMid.state, "building");
    const targetAbs = path.join(midRoot, "src", "target.js");
    const addedAbs = path.join(midRoot, "src", "added-mid.js");
    fs.writeFileSync(targetAbs, "export const midBuildUpdatedNeedle = 42;\n");
    fs.writeFileSync(addedAbs, "export const midBuildAddedNeedle = 99;\n");
    wsMid.noteWritten(targetAbs);
    wsMid.noteWritten(addedAbs);
    await wsMid.settled();
    assert.equal(wsMid.state, "live");
    const v = await wsMid.view({ waitRg: false });
    assert.ok(v, "workspace must be live after mid-build writes");
    const dir = resolveSearchDir(v, midRoot);
    const updatedRes = searchLines(v, {
      type: "text",
      pattern: "midBuildUpdatedNeedle",
      ignoreCase: false,
      usesRg: false,
      maxResults: 20,
      contextLines: 0,
      outputMode: "content",
      dir,
      searchRootAbs: midRoot
    });
    assert.ok(updatedRes && updatedRes.totalMatches === 1 && updatedRes.files[0].file === "src/target.js");
    const addedRes = searchLines(v, {
      type: "text",
      pattern: "midBuildAddedNeedle",
      ignoreCase: false,
      usesRg: false,
      maxResults: 20,
      contextLines: 0,
      outputMode: "content",
      dir,
      searchRootAbs: midRoot
    });
    assert.ok(addedRes && addedRes.totalMatches === 1 && addedRes.files[0].file === "src/added-mid.js");
  } finally {
    wsMid.dispose();
  }

  // >48 MiB raw corpus (52 MiB across 260 files) must build cleanly without hitting a 48 MiB raw-content cap.
  const bigRoot = path.join(SANDBOX, `ws-big-${++rootSeq}`);
  fs.mkdirSync(path.join(bigRoot, "pkg"), { recursive: true });
  const chunkLine = "export function repeatedServiceHelper(alpha, beta, gamma) { return alpha + beta + gamma; }\n";
  const bigBody = chunkLine.repeat(2200); // ~200 KiB per file * 260 = ~52 MiB
  for (let i = 0; i < 260; i++) {
    const suffix = i === 187 ? "\nexport const needleOver48MiB = 777;\n" : `\nexport const slot_${i} = ${i};\n`;
    fs.writeFileSync(path.join(bigRoot, "pkg", `mod_${String(i).padStart(3, "0")}.js`), bigBody + suffix);
  }
  const wsBig = new Workspace(bigRoot, new Set());
  wsBig.start({ waitForBuild: true, prefetchRg: false });
  try {
    await wsBig.settled();
    assert.equal(wsBig.state, "live", `>48 MiB corpus must stay live, got reason=${wsBig.deadReason}`);
    const stats = wsBig.snapshotStats();
    assert.equal(stats.files, 260);
    assert.ok(stats.indexBytes > 0 && stats.indexBytes < 2 * 1024 * 1024, `compact indexBytes=${stats.indexBytes} must be < 2 MiB for 52 MiB corpus`);
    const v = await wsBig.view({ waitRg: false });
    const dir = resolveSearchDir(v, bigRoot);
    const hit = searchLines(v, {
      type: "text",
      pattern: "needleOver48MiB",
      ignoreCase: false,
      usesRg: false,
      maxResults: 10,
      contextLines: 0,
      outputMode: "content",
      dir,
      searchRootAbs: bigRoot
    });
    assert.ok(hit && hit.totalMatches === 1 && hit.files[0].file === "pkg/mod_187.js");
    const dictRef = wsBig.index.dictTris;
    wsBig.dispose();
    assert.equal(dictRef.buffer.byteLength, 0, "dispose() must detach retained index TypedArrays");
  } finally {
    wsBig.dispose();
  }
});

test("rg-bin resolves Windows Scoop shims without args and preserves parity on literal Pass-2 fast path", async (t) => {
  const { resolveRgBinary, resolveScoopShimTarget } = await import("../fast/rg-bin.mjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-rgbin-"));
  t.after(() => {
    wsIndex.closeAllWorkspaces();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const shimDir = path.join(root, "shims");
  const realDir = path.join(root, "real");
  fs.mkdirSync(shimDir, { recursive: true });
  fs.mkdirSync(realDir, { recursive: true });
  const shimExe = path.join(shimDir, "rg.exe");
  const realExe = path.join(realDir, "rg.exe");
  fs.writeFileSync(shimExe, "stub");
  fs.writeFileSync(realExe, "real");
  fs.writeFileSync(path.join(shimDir, "rg.shim"), `path = "${realExe}"\n`);

  assert.equal(resolveScoopShimTarget(shimExe), realExe);
  const resolved = resolveRgBinary({ PATH: shimDir }, "win32");
  assert.equal(resolved.bin, realExe);
  assert.equal(resolved.found, true);
  assert.equal(resolved.unshimmed, true);

  // Shims with extra args must stay on the shim binary so args are not dropped.
  fs.writeFileSync(path.join(shimDir, "rg.shim"), `path = "${realExe}"\nargs = --hidden\n`);
  assert.equal(resolveScoopShimTarget(shimExe), null);
  assert.equal(resolveRgBinary({ PATH: shimDir }, "win32").bin, shimExe);
  assert.equal(resolveRgBinary({ PATH: path.join(root, "empty") }, "win32").found, false);

  // Literal Pass-2 Node fast path matches forceNodeFallback across contextLines, long lines, and case-insensitive UTF-8.
  const wsDir = path.join(root, "ws");
  fs.mkdirSync(wsDir, { recursive: true });
  fs.writeFileSync(
    path.join(wsDir, "a.txt"),
    `before\n${"p".repeat(260)}AlphaNeedle${"q".repeat(260)}\nafter\nalphaNeedle\n`,
    "utf8"
  );
  fs.writeFileSync(path.join(wsDir, "unicode.txt"), "café AlphaNeedle\nſample needle\n", "utf8");
  for (const q of [
    { type: "text", pattern: "AlphaNeedle", contextLines: 1, maxResults: 10 },
    { type: "text", pattern: "alphaneedle", caseSensitive: false, contextLines: 1, maxResults: 10 },
    { type: "text", pattern: "AlphaNeedle", path: "a.txt", contextLines: 1, maxResults: 1 }
  ]) {
    const viaRg = await withoutIndex(() => fast.runBatchSearch({ cwd: wsDir, queries: [q] }));
    const viaNode = await withoutIndex(() =>
      fast.runBatchSearch({ cwd: wsDir, queries: [q] }, { forceNodeFallback: true })
    );
    assert.equal(viaRg.isError, false);
    assert.equal(viaRg.text, viaNode.text, `parity mismatch for ${JSON.stringify(q)}`);
  }

  // UTF-8 BOM and UTF-16LE BOM files must delegate back to rg so BOM is stripped and UTF-16 matches are not dropped.
  const bomDir = path.join(root, "bom-ws");
  fs.mkdirSync(bomDir, { recursive: true });
  fs.writeFileSync(path.join(bomDir, "bom8.txt"), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("BomNeedle at start\n", "utf8")]));
  fs.writeFileSync(path.join(bomDir, "u16.txt"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("hello BomNeedle\n", "utf16le")]));
  fs.writeFileSync(path.join(bomDir, "plain.txt"), "plain BomNeedle\n", "utf8");
  const bomRes = await withoutIndex(() =>
    fast.runBatchSearch({ cwd: bomDir, queries: [{ type: "text", pattern: "BomNeedle" }] })
  );
  assert.equal(bomRes.isError, false);
  assert.ok(bomRes.text.includes("bom8.txt"), "UTF-8 BOM file must be reported");
  assert.ok(!bomRes.text.includes("\uFEFF"), "UTF-8 BOM must be stripped just like rg");
  assert.ok(bomRes.text.includes("u16.txt") && bomRes.text.includes("hello BomNeedle"), "UTF-16LE BOM file must not be dropped");
  assert.ok(bomRes.text.includes("plain.txt"), "plain UTF-8 file must still match");
});
