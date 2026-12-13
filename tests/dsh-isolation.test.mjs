import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { runTargets } from "../scripts/targets/index.mjs";
import { specs } from "../scripts/targets/dsh.mjs";
import { manageFiles } from "../scripts/targets/shared.mjs";
import { apply } from "../dsh/plugin.mjs";

const repo = fileURLToPath(new URL("../", import.meta.url));
function temporaryHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-isolation-"));
  t.after(() => fs.rmSync(home, { recursive: true, maxRetries: 5, force: true }));
  return home;
}

test("DSH migrates an owned legacy block without pruning or overwriting an OpenCode install", async t => {
  const home = temporaryHome(t);
  const base = path.join(home, ".agy-dart");
  const legacy = path.join(base, "runtime");
  const dedicated = path.join(base, "dsh-runtime");
  const patch = path.join(home, ".dsh/profiles/desktop/cordis.patch.yml");
  const original = "- id: keep-this\n  disabled: true\n";
  fs.mkdirSync(path.dirname(patch), { recursive: true });
  fs.writeFileSync(patch, original);
  fs.mkdirSync(path.join(legacy, "opencode"), { recursive: true });
  const prior = ["opencode/index.js", "package.json"];
  const entries = new Map([[".installed-files.json", JSON.stringify(prior)], ...prior.map(f => [f, "old " + f])]);
  for (const [file, text] of entries) fs.writeFileSync(path.join(legacy, file), text);
  fs.writeFileSync(path.join(base, "opencode-install.json"), "{}");
  manageFiles(home, "dsh", specs(home, repo, legacy, { profile: "desktop" }), "install");
  const current = fs.readFileSync(patch, "utf8");
  fs.writeFileSync(patch, current.replaceAll("args: [", "args: [ ") + "# after\n");
  await runTargets(repo, ["install", "--target", "dsh"], home);
  const updated = fs.readFileSync(patch, "utf8");
  for (const f of ["dsh/plugin.mjs", "fast/mcp-server.mjs", "context/server.js"]) {
    assert.ok(updated.includes(path.join(dedicated, f)));
    assert.ok(fs.existsSync(path.join(dedicated, f)));
  }
  assert.ok(!updated.includes(legacy));
  await runTargets(repo, ["doctor", "--target", "dsh"], home);
  await runTargets(repo, ["uninstall", "--target", "dsh"], home);
  assert.equal(fs.readFileSync(patch, "utf8"), original + "# after\n");
  assert.ok(!fs.existsSync(dedicated));
  for (const [file, text] of entries) assert.equal(fs.readFileSync(path.join(legacy, file), "utf8"), text);
});

function bridge(t) {
  const home = temporaryHome(t);
  const cwd = path.join(home, "project");
  fs.mkdirSync(cwd);
  const env = { HOME: home, USERPROFILE: home, AGY_DART_HOME: home, AGY_DART_DB_PATH: path.join(home, "db"),
    AGY_DART_CONFIG_PATH: path.join(home, "config.json"), ANTIGRAVITY_GEMINI_DIR: path.join(home, ".gemini") };
  const before = new Map(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [k, value] of before) if (value === undefined) delete process.env[k]; else process.env[k] = value;
  });
  const hooks = {};
  apply({ on: (name, fn) => { hooks[name] = fn; }, get: () => ({ get: () => cwd }) });
  const agent = (id, log, inheritedEventCount = 0) => ({ session: { id, inheritedEventCount,
    get seq() { return log.length; }, eventAt: seq => log[seq], surface: { nodes: [log.length - 1] } } });
  const step = (agent, messages = []) => hooks["agent/pre-step"]({ agent, step: 2, turn: 1, messages },
    async () => ({ kind: "enter", messages }));
  const execute = async (agent, name, args, run) => {
    const exec = { agent, name: "mcp__agy_dart_context__" + name, arguments: Object.freeze(args) };
    const result = await hooks["tools/execute"](exec, async () => {
      const data = run ? run(exec.arguments) : { sessionId: exec.arguments.sessionId };
      const content = [{ type: "text", text: JSON.stringify(data) }];
      return { isError: false, content, value: { content } };
    });
    assert.equal(exec.arguments, args);
    return JSON.parse(result.value.content[0].text);
  };
  return { cwd, agent, hooks, step, execute };
}
const message = (text, kind = "user") => ({ role: "user", source: { kind }, content: [{ type: "text", text }] });
const event = (text, kind) => ({ type: "user/message", data: message(text, kind) });
const checkpoint = () => event("允许修改 stale.ts", "compact-checkpoint");

test("DSH restores current human corrections once per checkpoint and skips parent and generated messages", async t => {
  const { agent, step } = bridge(t);
  const stop = "宝宝，src/a.ts 先别改了，等我确认";
  const withdraw = "宝宝，先别发版了，等我消息";
  const log = [event("禁止修改 parent.ts"), event("允许修改 src/a.ts"), event("我批准发布版本 v3.7.4"),
    event(stop), event("允许修改 injected.ts", "agent-instructions"), checkpoint()];
  const a = agent("alpha", log, 1);
  const pending = message(withdraw);
  const first = await step(a, [pending]);
  assert.equal(first.messages.length, 2);
  const anchor = first.messages.find(m => m !== pending);
  assert.match(JSON.stringify(anchor), /src\/a.ts 先别改了/);
  assert.doesNotMatch(JSON.stringify(anchor), /允许修改|批准发布|parent|injected|stale/);
  assert.notEqual(anchor.source.kind, "user");
  assert.deepEqual((await step(a)).messages, []);
  assert.deepEqual((await step(agent("beta", [event("禁止修改 another.ts")]))).messages, []);
  log.push(event(withdraw), checkpoint());
  a.session.surface.nodes = [log.length - 1];
  assert.match(JSON.stringify((await step(a)).messages), /等我消息/);
});

test("DSH detects a child checkpoint beyond the inherited surface head once per replacement", async t => {
  const { agent, step } = bridge(t);
  const log = [checkpoint(), event("禁止修改 parent.ts"), event("禁止发布"), event("禁止合并")];
  const child = agent("fork", log, 4);
  const surface = child.session.surface = { nodes: [0, 1, 2, 3], replaceGeneration: 1 };
  assert.deepEqual((await step(child)).messages, []);
  log.push(event("禁止修改 child.ts"), checkpoint(), event("继续检查"));
  surface.nodes.push(5, 6);
  surface.replaceGeneration++;
  const first = await step(child);
  assert.match(JSON.stringify(first), /child\.ts/);
  assert.doesNotMatch(JSON.stringify(first), /parent\.ts|禁止发布|禁止合并/);
  assert.equal(first.messages[0].source.checkpoint, 5);
  let tailReads = 0;
  child.session.eventAt = seq => {
    if (seq >= 4) tailReads++;
    return log[seq];
  };
  assert.deepEqual((await step(child)).messages, []);
  assert.equal(tailReads, 0);
  log.push(event("宝宝，先别发版了，等我消息"), checkpoint());
  surface.nodes.splice(4, 2, 8);
  surface.replaceGeneration++;
  const second = await step(child);
  assert.equal(second.messages[0].source.checkpoint, 8);
  assert.match(JSON.stringify(second), /先别发版/);
});

test("DSH binds the actual MCP resume to the editing session even in a shared workspace", async t => {
  const { agent, hooks, cwd, execute } = bridge(t);
  const a = agent("alpha", []), b = agent("beta", []);
  const file = path.join(cwd, "a.ts");
  fs.writeFileSync(file, "new");
  hooks["tools/result"]({ agent: a, name: "edit", arguments: { file_path: file } },
    { content: [{ type: "text", text: "ok" }] });
  const rpc = args => {
    const r = spawnSync(process.execPath, [path.join(repo, "context/server.js")], { cwd, windowsHide: true,
      timeout: 12000, encoding: "utf8", input: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
        params: { name: "ctx_resume", arguments: args } }) + "\n" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
    const reply = JSON.parse(r.stdout);
    assert.ok(!reply.result?.isError, r.stdout);
    return JSON.parse(reply.result.content[0].text);
  };
  const own = await execute(a, "ctx_resume", {}, rpc);
  assert.equal(own.sessionCheckpoint.modifiedFileCount, 1);
  const other = await execute(b, "ctx_resume", {}, rpc);
  assert.notEqual(own.sessionId, other.sessionId);
  assert.doesNotMatch(JSON.stringify(other), /a\.ts/);
});

test("DSH pages whole instructions only in the originating session and invalidates stale pages", async t => {
  const { agent, step, execute, cwd } = bridge(t);
  const rule = "禁止修改 src/a.ts，" + "需要等待确认".repeat(260) + "再决定";
  const log = [event(rule), checkpoint()];
  const a = agent("alpha", log);
  assert.match(JSON.stringify(await step(a)), /ctx_resume/);
  const resume = await execute(a, "ctx_resume", {});
  assert.ok(resume.userConstraintsOmitted);
  const { sourceId, sessionId } = resume.userConstraintLookup;
  const args = { sourceId, sessionId, ord: 0 };
  const read = (target, params) => execute(target, "ctx_search", params, () => assert.fail("unexpected MCP fallback"));
  let whole = "";
  for (let ord = 0; ord < 10; ord++) {
    const page = await read(a, { ...args, ord });
    assert.ok(page.found && Buffer.byteLength(JSON.stringify(page)) < 8800);
    whole += page.chunks[0].body;
    if (!page.hasNext) break;
  }
  assert.equal(whole, rule);
  assert.equal((await read(agent("beta", log), args)).found, false);
  assert.equal((await read(a, { ...args, cwd: path.dirname(cwd) })).found, false);
  log.push(event("允许修改 src/a.ts"));
  assert.equal((await read(a, args)).found, false);
});

test("DSH defers recovery on idle and cancelled steps, recognizes late checkpoints and avoids replay after reload", async t => {
  const { agent, step, hooks } = bridge(t);
  const log = [event("禁止修改 src/a.ts"), event("<compacted-summary>")];
  const a = agent("alpha", log);
  assert.deepEqual((await step(a)).messages, []);
  const enter = async () => ({ kind: "enter", messages: [] });
  const pre = hooks["agent/pre-step"];
  assert.deepEqual((await pre({ agent: a, step: 2 }, () => {
    log.push(checkpoint());
    a.session.surface.nodes = [2];
    return { kind: "exit" };
  })).kind, "exit");
  assert.deepEqual((await pre({ agent: a, step: 1 }, enter)).messages, []);
  assert.deepEqual((await pre({ agent: a, step: 2, signal: AbortSignal.abort() }, enter)).messages, []);
  const update = await pre({ agent: a, step: 2 }, () => {
    log.push(checkpoint());
    a.session.surface.nodes = [3];
    return enter();
  });
  assert.equal(update.messages[0].source.checkpoint, 3);
  log.push({ type: "user/message", data: update.messages[0] });
  const reloaded = {};
  apply({ on: (name, fn) => { reloaded[name] = fn; } });
  assert.deepEqual((await reloaded["agent/pre-step"]({ agent: a, step: 2 }, enter)).messages, []);
});

test("DSH marks incomplete history and bounded results, never retargets explicit purge or unrelated tools", async t => {
  const { agent, hooks, execute } = bridge(t);
  const a = agent("alpha", [event("允许修改 src/a.ts"), event("超".repeat(90000)), event("禁止修改 src/b.ts")]);
  const resume = await execute(a, "ctx_resume", {}, args => ({
    sessionId: args.sessionId, recentEvents: [{ seq: 2 }, { data: "x".repeat(8300) }], stats: { calls: 3 }
  }));
  assert.ok(resume.userConstraintsIncomplete && resume.recentEventsOmitted);
  assert.deepEqual(resume.recentEvents, [{ seq: 2 }]);
  assert.equal(resume.stats.calls, 3);
  assert.doesNotMatch(JSON.stringify(resume), /src\/a/);
  assert.match(JSON.stringify(resume), /src\/b/);
  assert.equal((await execute(a, "ctx_purge", { sessionId: "specific" })).sessionId, "specific");
  const args = Object.freeze({ sessionId: "stale" });
  const exec = { name: "mcp__other__ctx_resume", agent: a, arguments: args };
  await hooks["tools/execute"](exec, () => assert.equal(exec.arguments, args));
  exec.name = "mcp__agy_dart_context__ctx_index";
  await assert.rejects(hooks["tools/execute"](exec, () => {
    assert.equal(exec.arguments.sessionId, "alpha");
    throw Error("downstream");
  }), /downstream/);
  assert.equal(exec.arguments, args);
});
