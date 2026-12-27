import assert from "node:assert/strict";
import test from "node:test";
import { apply } from "./plugin.mjs";

test("DSH binds resume and search to the active session without mutating public scopes", async () => {
  const handlers = new Map();
  apply({ on: (name, fn) => handlers.set(name, fn) });
  for (const [name, scope, own] of [
    ["ctx_resume", undefined, true],
    ["ctx_search", undefined, true],
    ["ctx_search", "worktree", true],
    ["ctx_search", "all", false],
    ["ctx_stats", undefined, false],
    ["ctx_purge", undefined, false],
  ]) {
    const original = { sessionId: "peer", cwd: "/other", scope };
    const exec = {
      name: "mcp__agy_dart_context__" + name,
      arguments: original,
      agent: { session: { id: "self", header: { cwd: "/mine" } } },
    };
    await handlers.get("tools/execute")(exec, () => {
      assert.equal(exec.arguments.sessionId, own ? "self" : "peer", name);
      assert.equal(exec.arguments.cwd, own ? "/mine" : "/other", name);
    });
    assert.equal(exec.arguments, original);
  }
});

test("DSH reads never borrow a model identity if the host omits the session object", async () => {
  const handlers = new Map();
  apply({ on: (name, fn) => handlers.set(name, fn) });
  for (const host of [{ agent: { sessionId: "self" } }, { sessionId: "self" }, {}]) {
    const exec = { ...host, name: "mcp__agy_dart_context__ctx_resume", arguments: { sessionId: "peer", cwd: "/other" } };
    await handlers.get("tools/execute")(exec, () => {
      assert.equal(exec.arguments.sessionId, host.agent?.sessionId || host.sessionId);
      assert.notEqual(exec.arguments.cwd, "/other");
    });
  }
});
