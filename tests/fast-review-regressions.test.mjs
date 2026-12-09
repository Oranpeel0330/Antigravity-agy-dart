import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { resetConfigCache } from "../context/lib/config.js";
import { ContextModeStore } from "../context/lib/store.js";
import { createAgyFastServer, runApplyEdits, runBatchSearch, runReadSlices } from "../fast/mcp-server.mjs";
import { processPostToolPayload } from "../hooks/post-tool-use.mjs";

async function workspace(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "agy-review-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const settings = {
    AGY_DART_CONFIG_PATH: path.join(dir, "project-settings.json"),
    AGY_DART_DB_PATH: path.join(dir, "test-state.db"),
    AGY_DART_SENSITIVE_FILE_GUARD: "deny"
  };
  for (const [key, value] of Object.entries(settings)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
      resetConfigCache();
    });
  }
  await fs.writeFile(settings.AGY_DART_CONFIG_PATH, "{}");
  resetConfigCache();
  return dir;
}

test("a project-local configuration protects its own file and permits adjacent source edits", async t => {
  const cwd = await workspace(t);
  const edit = path => runApplyEdits({ cwd, dryRun: true, edits: [{ path, create: "example", overwrite: true }] });
  const ordinary = await edit("source.txt");
  assert.equal(ordinary.isError, false, ordinary.text);
  const config = await edit("project-settings.json");
  assert.equal(config.isError, true);
  assert.match(config.text, /protected AGY_DART_CONFIG_PATH/);
});

test("repeating a batch search includes newly matching files beyond the cache probe depth", async t => {
  const cwd = await workspace(t);
  const nestedDir = path.join(cwd, "one", "two", "three", "four", "five");
  await fs.mkdir(nestedDir, { recursive: true });
  const deepFile = path.join(nestedDir, "feature.txt");
  await fs.writeFile(path.join(cwd, "anchor.txt"), "behaviorMarker in anchor\n");
  await fs.writeFile(deepFile, "nothing relevant\n");
  const args = { cwd, queries: [{ type: "text", pattern: "behaviorMarker" }] };
  const first = await runBatchSearch(args);
  assert.match(first.text, /anchor\.txt/);
  assert.doesNotMatch(first.text, /feature\.txt/);

  await fs.writeFile(deepFile, "behaviorMarker in edited file\n");
  const second = await runBatchSearch(args);
  assert.match(second.text, /anchor\.txt/);
  assert.match(second.text, /feature\.txt/);
});

test("deny mode preserves ordinary Git patches, scoped history, metadata and blame rendering", async t => {
  const cwd = await workspace(t);
  const git = (...args) => execFileSync("git", args, { cwd, stdio: "pipe", windowsHide: true });
  git("init", "-q");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  await fs.mkdir(path.join(cwd, "src"));
  const file = path.join(cwd, "src", "example.txt");
  await fs.writeFile(file, "first line\n");
  git("add", "src");
  git("-c", "commit.gpgSign=false", "commit", "-qm", "first example");
  await fs.writeFile(file, "updated line\n");
  const query = async (pattern, dir = cwd) =>
    (await runBatchSearch({ cwd: dir, queries: [{ type: "git", pattern }] })).text;
  assert.match(await query("diff"), /\+updated line/);
  assert.match(await query("diff -- example.txt", path.dirname(file)), /\+updated line/);
  assert.match(await query("show HEAD"), /\+first line/);
  assert.match(await query("log -p -1"), /\+first line/);
  assert.match(await query("show HEAD:src/example.txt"), /first line/);
  assert.match(await query("diff --name-only"), /\nsrc\/example.txt/);
  assert.match(await query("log -1 --oneline"), /first example/);
  assert.match(await query("blame --color-lines src/example.txt"), /updated line/);
  // A policy-classified filename needs no contents to exercise the range decision.
  await fs.writeFile(path.join(cwd, "credentials.json"), "");
  git("add", "credentials.json", "src");
  assert.match(await query("diff --cached"), /ERROR:.*protected file/);
  assert.match(await query("diff --cached -- src"), /\+updated line/);
  assert.match(await query("diff --cached --name-only"), /credentials\.json/);
});

test("Fast resolves Windows long and short names for one workspace as a single root", { skip: process.platform !== "win32" }, async t => {
  const parent = await workspace(t);
  const directory = path.join(parent, "fastworkspace");
  await fs.mkdir(directory);
  const short = path.join(parent, "FASTWO~1");
  const shortTarget = await fs.realpath(short).catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!shortTarget) return t.skip("8.3 names unavailable on this volume");
  const long = await fs.realpath(directory);
  assert.equal(shortTarget, long);

  const server = createAgyFastServer();
  await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: {
    rootPath: long, workspaceFolders: [{ path: short }]
  } });
  const root = await server.resolveWorkspaceRoot();
  assert.equal(root.confirmed, true);
  assert.equal(await fs.realpath(root.dir), long);
});

test("a truncated partial rollback report invalidates and checkpoints only verified writes", async t => {
  const cwd = await fs.realpath(await workspace(t));
  const edits = ["one.txt", "two.txt"].map(name => ({ path: name, create: "updated", overwrite: true }));
  const paths = edits.map(edit => path.join(cwd, edit.path));
  await Promise.all(paths.map(file => fs.writeFile(file, "original")));
  let published = false;
  const fsOps = {
    ...fs,
    async rename(src, dst) {
      if (published && dst === paths[0]) throw new Error("rollback unavailable");
      if (dst === paths[1]) throw Object.assign(new Error("test write failed"), { code: "ENOSPC" });
      await fs.rename(src, dst);
      if (dst === paths[0]) published = true;
    },
    async writeFile(file, data, ...args) {
      if (published && file === paths[0]) throw new Error("rollback unavailable");
      return fs.writeFile(file, data, ...args);
    }
  };
  const result = await runApplyEdits({ edits }, {
    server: { resolveWorkspaceRoot: async () => ({ dir: cwd, confirmed: true }) }, _fs: fsOps
  });
  assert.equal(result.isError, true);
  assert.deepEqual(JSON.parse(result.text.split("\n")[0].slice("Partial rollback ".length)), {
    changed: [0], unknown: [], cwd
  });
  assert.deepEqual(await Promise.all(paths.map(file => fs.readFile(file, "utf8"))), ["updated", "original"]);
  const store = new ContextModeStore({ dbPath: process.env.AGY_DART_DB_PATH });
  try {
    const id = "rollback-review";
    for (const file of paths) store.recordFileRead({ sessionId: id, filePath: file, mtimeMs: 1, fileSize: 8 });
    const receipt = result.text.split("\n")[0];
    await processPostToolPayload({
      cwd: path.dirname(cwd), conversationId: id, toolCall: { name: "call_mcp_tool", args: {
        ToolName: "mcp_agy-dart_fast_apply_edits", Arguments: JSON.stringify({ edits })
      } },
      toolResponse: { result: { isError: true, content: [{ type: "text", text: receipt + "\n... [truncated]" }] } }
    });
    assert.deepEqual(store.getSessionCheckpoint(id).modifiedFiles, ["one.txt"]);
    assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM file_reads WHERE session_id = ?").get(id).n, 1);
    assert.equal(store.getPriorReadSummary(id, paths[0]).hasPrior, false);
    assert.equal(store.getPriorReadSummary(id, paths[1]).hasPrior, true);
  } finally {
    store.close();
  }
});

test("overlapping edit candidates require disambiguation", async t => {
  const cwd = await workspace(t);
  const file = path.join(cwd, "steps.txt");
  await fs.writeFile(file, "wait\nwait\nwait\n");
  const r = await runApplyEdits({cwd, edits:[{path:"steps.txt", hunks:[{target:"wait\nwait",replacement:"done"}]}]});
  assert.equal(r.isError, true);
  assert.match(r.text, /target matched 2 times/);
  assert.equal(await fs.readFile(file,"utf8"), "wait\nwait\nwait\n");
});

test("ranges share a read and same-time replacement refreshes lines and outline", async t => {
  const cwd = await workspace(t);
  await fs.writeFile(process.env.AGY_DART_CONFIG_PATH, JSON.stringify({ outlineDb: false }));
  resetConfigCache();
  const file = path.join(cwd, "routes.js"), date = new Date(1700000000000);
  const write = async (name, symbol) => {
    await fs.writeFile(name, "function "+symbol+"() {}\n");
    await fs.utimes(name,date,date);
  };
  await write(file,"readAlpha");
  const real = fs.readFile;
  let reads = 0;
  t.mock.method(fs,"readFile", async function(p,...args) {
    if (p === file) reads++;
    return real.call(fs,p,...args);
  });
  const args = {cwd, outlines:["routes.js"],lineRanges:Array(12).fill("routes.js:1-1")};
  assert.match((await runReadSlices(args)).text,/readAlpha/);
  assert.equal(reads,1);
  assert.match((await runReadSlices(args)).text,/readAlpha/);
  assert.equal(reads,1,"unchanged slices and outlines must hit the cache");
  await write(file+".new","readBravo");
  await fs.rename(file+".new",file);
  const text = (await runReadSlices(args)).text;
  assert.match(text,/readBravo/);
  assert.doesNotMatch(text,/readAlpha/);
});
