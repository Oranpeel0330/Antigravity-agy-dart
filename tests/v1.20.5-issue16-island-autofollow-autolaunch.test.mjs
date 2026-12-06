import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

import { CONFIG_DEFAULTS, getConfigSnapshot, resetConfigCache } from "../context/lib/config.js";
import { ContextModeStore, LAST_PRIMARY_TURN_META_KEY } from "../context/lib/store.js";
import { recordHookLeaseTransition } from "../context/lib/watchdog-lease-core.js";
import { openPopoutCompanionWindow } from "../sidecars/dashboard/popout-window.mjs";
import {
  ISLAND_STATE_ROUTE,
  ISLAND_STREAM_ROUTE,
  POPOUT_ROUTE,
  attachIslandChild,
  clearIslandSessionDismissed,
  closeRuntimeStore,
  createStandaloneServer,
  getIslandStatePayload,
  isIslandSessionDismissed,
  markIslandSessionDismissed,
  maybeRestorePersistedIsland,
  readIslandRestoreState,
  reconcileAppSessionOverrides,
  resolveIslandAutoFollowConversation,
  resolvePopoutAutoLaunch,
  saveIslandRestoreState
} from "../sidecars/dashboard/server.mjs";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const POPOUT_ISLAND_WIN_SCRIPT = path.join(REPO_ROOT, "sidecars", "dashboard", "popout-island-win.ps1");
const SESSION_START_HOOK = path.join(REPO_ROOT, "hooks", "session-start.mjs");
const PRE_INVOCATION_HOOK = path.join(REPO_ROOT, "hooks", "pre-invocation.mjs");

function listenEphemeral(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function httpRequest(baseUrl, method, reqPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(reqPath, baseUrl);
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method,
        headers
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on("error", reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

function makeFakeChild() {
  const child = new EventEmitter();
  child.exitCode = null;
  child.killed = false;
  child.kill = () => {
    child.killed = true;
    return true;
  };
  return child;
}

async function withIsolatedRuntime(fn, prefix = "agy-dart-issue16-") {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const prevDb = process.env.AGY_DART_DB_PATH;
  const prevCfg = process.env.AGY_DART_CONFIG_PATH;
  const prevAnn = process.env.AGY_DART_ANNOTATIONS_DIR;
  const prevAuto = process.env.AGY_DART_ISLAND_AUTO_LAUNCH;
  process.env.AGY_DART_DB_PATH = path.join(tmpDir, "context.db");
  process.env.AGY_DART_CONFIG_PATH = path.join(tmpDir, "config.json");
  delete process.env.AGY_DART_ANNOTATIONS_DIR;
  delete process.env.AGY_DART_ISLAND_AUTO_LAUNCH;
  resetConfigCache();
  closeRuntimeStore();
  try {
    return await fn(tmpDir);
  } finally {
    closeRuntimeStore();
    resetConfigCache();
    if (prevDb === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDb;
    if (prevCfg === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevCfg;
    if (prevAnn === undefined) delete process.env.AGY_DART_ANNOTATIONS_DIR;
    else process.env.AGY_DART_ANNOTATIONS_DIR = prevAnn;
    if (prevAuto === undefined) delete process.env.AGY_DART_ISLAND_AUTO_LAUNCH;
    else process.env.AGY_DART_ISLAND_AUTO_LAUNCH = prevAuto;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test("1. resolveIslandAutoFollowConversation stays on new conversation after IDLE (no snap-back), blocks keepalive/CLI/tool-heartbeat hijacks, and handles Watchdog-OFF + clock jitter", () => {
  const st = { convId: "", lastAppliedHostFocusTs: 0, lastAnchorTs: 0 };

  // 1a. Opened island on conv-old at T=1000
  const r0 = resolveIslandAutoFollowConversation({
    sessions: [
      { conversationId: "conv-old", phase: "IDLE", lastUserTurnTs: 800, lastActivityTs: 900, isSubagent: false }
    ],
    lastHostFocused: { conversationId: "conv-old", ts: 1000, title: "Old Chat" },
    state: st
  });
  assert.equal(r0.conversationId, "conv-old");

  // 1b. Brand-new conversation starts at T=2000 (no annotation pbtxt update yet)
  const r1 = resolveIslandAutoFollowConversation({
    sessions: [
      { conversationId: "conv-old", phase: "IDLE", lastUserTurnTs: 800, lastActivityTs: 900, isSubagent: false },
      { conversationId: "conv-new", phase: "LLM_INFLIGHT", lastUserTurnTs: 2000, lastActivityTs: 2000, isSubagent: false }
    ],
    lastHostFocused: { conversationId: "conv-old", ts: 1000, title: "Old Chat" },
    state: st
  });
  assert.equal(r1.conversationId, "conv-new");

  // 1c. CRITICAL Issue #16 bug fix: conv-new finishes -> phase=IDLE. Must NOT snap back to conv-old!
  const r2 = resolveIslandAutoFollowConversation({
    sessions: [
      { conversationId: "conv-old", phase: "IDLE", lastUserTurnTs: 800, lastActivityTs: 900, isSubagent: false },
      { conversationId: "conv-new", phase: "IDLE", lastUserTurnTs: 2000, lastActivityTs: 2008, isSubagent: false }
    ],
    lastHostFocused: { conversationId: "conv-old", ts: 1000, title: "Old Chat" },
    state: st
  });
  assert.equal(r2.conversationId, "conv-new", "new conversation must remain followed after transitioning to IDLE");

  // 1d. Background TTL keepalive, tool heartbeat, CLI session, stale_cleanup & subagent must NEVER hijack
  const r3 = resolveIslandAutoFollowConversation({
    sessions: [
      { conversationId: "conv-old", phase: "IDLE", lastUserTurnTs: 800, lastActivityTs: 900, isSubagent: false },
      { conversationId: "conv-new", phase: "IDLE", lastUserTurnTs: 2000, lastActivityTs: 2008, isSubagent: false },
      { conversationId: "conv-ka", phase: "LLM_INFLIGHT", startedTs: 5000, lastUserTurnTs: 500, lastTurnSynthetic: true, lastActivityTs: 5000, isSubagent: false },
      { conversationId: "conv-bg-tool", phase: "TOOL_RUNNING", startedTs: 1500, lastUserTurnTs: 1500, lastActivityTs: 6000, isSubagent: false },
      { conversationId: "conv-cli", phase: "LLM_INFLIGHT", lastUserTurnTs: 7000, lastActivityTs: 7000, isSubagent: false, isCliSession: true },
      { conversationId: "conv-stale", phase: "IDLE", subphase: "stale_cleanup", lastUserTurnTs: 1000, lastActivityTs: 8000, isSubagent: false },
      { conversationId: "conv-sub", phase: "LLM_INFLIGHT", lastUserTurnTs: 9000, lastActivityTs: 9000, isSubagent: true }
    ],
    lastHostFocused: { conversationId: "conv-old", ts: 1000, title: "Old Chat" },
    state: st
  });
  assert.equal(r3.conversationId, "conv-new", "synthetic keepalive, CLI, background tools, stale_cleanup and subagent must not hijack");

  // 1e. Clicking back to conv-old (even within 306ms clock skew) immediately switches back and does not bounce
  const r4 = resolveIslandAutoFollowConversation({
    sessions: [
      { conversationId: "conv-old", phase: "IDLE", lastUserTurnTs: 800, lastActivityTs: 900, isSubagent: false },
      { conversationId: "conv-new", phase: "IDLE", lastUserTurnTs: 2000, lastActivityTs: 2008, isSubagent: false }
    ],
    lastHostFocused: { conversationId: "conv-old", ts: 1694, title: "Old Chat" },
    state: st
  });
  assert.equal(r4.conversationId, "conv-old", "new hostFocus within 500ms clock skew must cleanly switch back");

  const r5 = resolveIslandAutoFollowConversation({
    sessions: [
      { conversationId: "conv-old", phase: "IDLE", lastUserTurnTs: 800, lastActivityTs: 900, isSubagent: false },
      { conversationId: "conv-new", phase: "IDLE", lastUserTurnTs: 2000, lastActivityTs: 2008, isSubagent: false }
    ],
    lastHostFocused: { conversationId: "conv-old", ts: 1694, title: "Old Chat" },
    state: st
  });
  assert.equal(r5.conversationId, "conv-old", "unchanged poll after hostFocus switch must stay on conv-old");

  // 1f. Watchdog disabled -> last_primary_turn fallback still follows brand-new conversation
  const r6 = resolveIslandAutoFollowConversation({
    sessions: [],
    watchdogEnabled: false,
    lastHostFocused: { conversationId: "conv-old", ts: 1694, title: "Old Chat" },
    lastPrimaryTurn: { conversationId: "conv-brand-new", ts: 4000, title: "Brand New Without Watchdog" },
    state: st
  });
  assert.equal(r6.conversationId, "conv-brand-new");

  // 1g. Delayed older baseline hostFocus must NEVER resurrect on call #2 after a newer turn already won
  const stFresh = { convId: "", lastAppliedHostFocusTs: 0, lastAnchorTs: 0 };
  const f1 = resolveIslandAutoFollowConversation({
    sessions: [{ conversationId: "conv-fresh", phase: "IDLE", lastUserTurnTs: 10_000, lastActivityTs: 10_000, isSubagent: false }],
    lastHostFocused: { conversationId: "conv-ancient", ts: 5_000, title: "Ancient" },
    state: stFresh
  });
  assert.equal(f1.conversationId, "conv-fresh");
  const f2 = resolveIslandAutoFollowConversation({
    sessions: [{ conversationId: "conv-fresh", phase: "IDLE", lastUserTurnTs: 10_000, lastActivityTs: 10_000, isSubagent: false }],
    lastHostFocused: { conversationId: "conv-ancient", ts: 5_000, title: "Ancient" },
    state: stFresh
  });
  assert.equal(f2.conversationId, "conv-fresh", "older rejected hostFocus must not hijack on the second poll");

  // 1h. Blocker #3 regression: lastPrimaryTurn revives a stale_cleanup sole pool entry and promotes newer turn ts
  const stRevive = { convId: "conv-old", lastAppliedHostFocusTs: 1500, lastAnchorTs: 1500 };
  const revived = resolveIslandAutoFollowConversation({
    sessions: [
      { conversationId: "conv-a", phase: "IDLE", subphase: "stale_cleanup", lastUserTurnTs: 1000, lastActivityTs: 1000, isSubagent: false }
    ],
    lastHostFocused: { conversationId: "conv-old", ts: 1500, title: "Old" },
    lastPrimaryTurn: { conversationId: "conv-a", ts: 3000, title: "Revived A" },
    state: stRevive
  });
  assert.equal(revived.conversationId, "conv-a", "newer lastPrimaryTurn must revive stale_cleanup entry in pool and switch to it");
});

test("2. End-to-end getIslandStatePayload + annotations burst disambiguation uses active followed convId and exposes activeConversationTitle", async () => {
  await withIsolatedRuntime(async (tmpDir) => {
    const annDir = path.join(tmpDir, "annotations");
    fs.mkdirSync(annDir, { recursive: true });
    process.env.AGY_DART_ANNOTATIONS_DIR = annDir;

    const writePb = (cid, { title, sec, nanos = 0, mtimeMs }) => {
      const p = path.join(annDir, `${cid}.pbtxt`);
      fs.writeFileSync(p, `title:"${title}"  last_user_view_time:{seconds:${sec}  nanos:${nanos}}\n`, "utf8");
      const t = new Date(mtimeMs);
      fs.utimesSync(p, t, t);
    };

    const baseSec = Math.floor(Date.now() / 1000) - 60;
    const baseMs = baseSec * 1000;
    writePb("conv-old", { title: "Existing Window A", sec: baseSec, mtimeMs: baseMs + 10 });

    const s0 = getIslandStatePayload({ autoFollow: true });
    assert.equal(s0.activeConversationId, "conv-old");
    assert.equal(s0.activeConversationTitle, "Existing Window A");

    // Start new conversation conv-new (NO .pbtxt yet) via hooks -> PreInvocation then Stop (IDLE)
    const hookStore = new ContextModeStore(process.env.AGY_DART_DB_PATH);
    try {
      recordHookLeaseTransition(
        hookStore,
        "PreInvocation",
        { conversationId: "conv-new", lastUserInput: "hello new chat", invocationNum: 0 },
        { directConvId: "conv-new", nowMs: baseMs + 5000, convTitle: "Fresh New Chat" }
      );
      hookStore.recordLastPrimaryTurn("conv-new", {
        ts: baseMs + 5000,
        source: "PreInvocation",
        title: "Fresh New Chat"
      });
    } finally {
      hookStore.close();
    }

    const s1 = getIslandStatePayload({ autoFollow: true });
    assert.equal(s1.activeConversationId, "conv-new");
    assert.equal(s1.activeConversationTitle, "Fresh New Chat");

    // Finish turn (Stop -> IDLE) without any pbtxt or plugin panel open -> MUST stay on conv-new!
    const stopStore = new ContextModeStore(process.env.AGY_DART_DB_PATH);
    try {
      recordHookLeaseTransition(
        stopStore,
        "Stop",
        { conversationId: "conv-new" },
        { directConvId: "conv-new", nowMs: baseMs + 8000 }
      );
    } finally {
      stopStore.close();
    }

    const s2 = getIslandStatePayload({ autoFollow: true });
    assert.equal(s2.activeConversationId, "conv-new", "must stay on conv-new after Stop -> IDLE");
    assert.equal(s2.activeConversationTitle, "Fresh New Chat");

    // User clicks back to conv-old -> Antigravity writes departing conv-new + arriving conv-old burst
    // Because syncAnnotationViewHostFocus now passes prevConvId = conv-new, burst picks conv-old (not departing conv-new)!
    const backSec = baseSec + 20;
    const backMs = backSec * 1000;
    writePb("conv-new", { title: "Fresh New Chat", sec: backSec, nanos: 0, mtimeMs: backMs + 1 });
    writePb("conv-old", { title: "Existing Window A", sec: backSec, nanos: 0, mtimeMs: backMs + 3 });
    const bump = new Date(Date.now() + 2000);
    fs.utimesSync(annDir, bump, bump);
    await new Promise((r) => setTimeout(r, 330));

    const s3 = getIslandStatePayload({ autoFollow: true });
    assert.equal(s3.activeConversationId, "conv-old", "switching back from untitled/new conv must disambiguate burst to conv-old");
    assert.equal(s3.activeConversationTitle, "Existing Window A");

    // Watchdog OFF + brand-new conversation recorded only via last_primary_turn
    const wdOffStore = new ContextModeStore(process.env.AGY_DART_DB_PATH);
    try {
      wdOffStore.setWatchdogEnabled(false);
      wdOffStore.recordLastPrimaryTurn("conv-nowd", {
        ts: backMs + 5000,
        source: "SessionStart",
        title: "No Watchdog Chat"
      });
    } finally {
      wdOffStore.close();
    }
    const s4 = getIslandStatePayload({ autoFollow: true });
    assert.equal(s4.activeConversationId, "conv-nowd", "must still follow new conversation via last_primary_turn when Watchdog is disabled");
    assert.equal(s4.activeConversationTitle, "No Watchdog Chat");

    // Blocker #1 regression: when island is locked (autoFollow=false) and user switches conv-A -> conv-B -> conv-A
    // via annotations while _islandAutoFollowState still holds an older convId, syncAnnotationViewHostFocus must NOT invert the burst!
    const lockStore = new ContextModeStore(process.env.AGY_DART_DB_PATH);
    try {
      lockStore.setWatchdogEnabled(true);
    } finally {
      lockStore.close();
    }
    const tLock1 = backSec + 10;
    writePb("conv-old", { title: "Existing Window A", sec: tLock1, nanos: 0, mtimeMs: tLock1 * 1000 + 2 });
    const bumpLock1 = new Date(Date.now() + 4000);
    fs.utimesSync(annDir, bumpLock1, bumpLock1);
    await new Promise((r) => setTimeout(r, 330));
    const sLockInit = getIslandStatePayload({ autoFollow: true });
    assert.equal(sLockInit.activeConversationId, "conv-old");

    // Lock island on conv-old, then switch conv-old -> conv-b (tLock2) and conv-b -> conv-old (tLock3 burst)
    const tLock2 = tLock1 + 10;
    writePb("conv-old", { title: "Existing Window A", sec: tLock2, nanos: 0, mtimeMs: tLock2 * 1000 + 1 });
    writePb("conv-b", { title: "Window B", sec: tLock2, nanos: 0, mtimeMs: tLock2 * 1000 + 3 });
    const bumpLock2 = new Date(Date.now() + 6000);
    fs.utimesSync(annDir, bumpLock2, bumpLock2);
    await new Promise((r) => setTimeout(r, 330));
    const lockedPoll1 = getIslandStatePayload({ autoFollow: false, conversationId: "conv-old" });
    assert.equal(lockedPoll1.status.lastHostFocused?.conversationId, "conv-b", "locked poll must observe switch to conv-b");

    const tLock3 = tLock2 + 10;
    writePb("conv-b", { title: "Window B", sec: tLock3, nanos: 0, mtimeMs: tLock3 * 1000 + 1 });
    writePb("conv-old", { title: "Existing Window A", sec: tLock3, nanos: 0, mtimeMs: tLock3 * 1000 + 3 });
    const bumpLock3 = new Date(Date.now() + 8000);
    fs.utimesSync(annDir, bumpLock3, bumpLock3);
    await new Promise((r) => setTimeout(r, 330));
    const lockedPoll2 = getIslandStatePayload({ autoFollow: false, conversationId: "conv-old" });
    assert.equal(
      lockedPoll2.status.lastHostFocused?.conversationId,
      "conv-old",
      "stale _islandAutoFollowState while locked must NOT invert burst {conv-b, conv-old} back to departing conv-b"
    );
  });
});

test("3. SessionStart preserves island_restore_state & records last_primary_turn, while host restart still clears session restore/dismiss keys", async () => {
  await withIsolatedRuntime(async (tmpDir) => {
    const store = new ContextModeStore(process.env.AGY_DART_DB_PATH);
    const hostStartA = 1_760_000_000_000;
    const hostStartB = hostStartA + 120_000;
    try {
      store.open();
      reconcileAppSessionOverrides(store, hostStartA, "host-A");
      store.setMeta("cutoff_bytes:session:app", "2048");
      saveIslandRestoreState(
        { theme: "mocha", palette: "sakura", lang: "zh", alwaysOnTop: true },
        { store, hostStartTs: hostStartA, hostSessionId: "host-A", nowMs: hostStartA + 1000 }
      );
      markIslandSessionDismissed({ store });

      // SessionStart clearSessionOverrides({ preserveIslandRestore: true }) clears normal session overrides
      // but preserves island_restore_state:session:app & island_dismissed_session:session:app
      store.clearSessionOverrides({ preserveIslandRestore: true });
      assert.equal(store.getMeta("cutoff_bytes:session:app", ""), "", "normal :session:app override must still be cleared");
      assert.ok(
        readIslandRestoreState({ store, hostStartTs: hostStartA, hostSessionId: "host-A", nowMs: hostStartA + 2000 }),
        "island_restore_state:session:app must survive new-conversation SessionStart"
      );
      assert.equal(isIslandSessionDismissed({ store }), true, "island_dismissed_session:session:app must survive SessionStart");
    } finally {
      store.close();
    }

    // Spawn real hooks/session-start.mjs for a primary conversation -> must preserve island restore & write last_primary_turn
    const workDir = path.join(tmpDir, "workspace");
    fs.mkdirSync(workDir, { recursive: true });
    await new Promise((resolve, reject) => {
      const child = execFile(
        process.execPath,
        [SESSION_START_HOOK],
        {
          encoding: "utf8",
          timeout: 8000,
          windowsHide: true,
          env: {
            ...process.env,
            AGY_DART_DB_PATH: process.env.AGY_DART_DB_PATH,
            AGY_DART_CONFIG_PATH: process.env.AGY_DART_CONFIG_PATH
          }
        },
        (err) => (err ? reject(err) : resolve())
      );
      child.stdin.end(JSON.stringify({ conversationId: "conv-ss-primary", cwd: workDir }));
    });

    const verifyStore = new ContextModeStore(process.env.AGY_DART_DB_PATH);
    try {
      assert.ok(
        readIslandRestoreState({ store: verifyStore, hostStartTs: hostStartA, hostSessionId: "host-A", nowMs: hostStartA + 3000 }),
        "real SessionStart hook must preserve island_restore_state:session:app"
      );
      const pt = verifyStore.getLastPrimaryTurn();
      assert.equal(pt?.conversationId, "conv-ss-primary");
      assert.equal(pt?.source, "SessionStart");
      assert.ok(verifyStore.getMeta(LAST_PRIMARY_TURN_META_KEY, "").includes("conv-ss-primary"));

      // Subagent SessionStart must NOT overwrite last_primary_turn
      await new Promise((resolve, reject) => {
        const child = execFile(
          process.execPath,
          [SESSION_START_HOOK],
          {
            encoding: "utf8",
            timeout: 8000,
            windowsHide: true,
            env: {
              ...process.env,
              AGY_DART_DB_PATH: process.env.AGY_DART_DB_PATH,
              AGY_DART_CONFIG_PATH: process.env.AGY_DART_CONFIG_PATH
            }
          },
          (err) => (err ? reject(err) : resolve())
        );
        child.stdin.end(
          JSON.stringify({
            conversationId: "conv-ss-subagent",
            parentConversationId: "conv-ss-primary",
            cwd: workDir
          })
        );
      });
      assert.equal(
        verifyStore.getLastPrimaryTurn()?.conversationId,
        "conv-ss-primary",
        "subagent SessionStart must never overwrite last_primary_turn"
      );

      // Full host restart clears BOTH restore & dismissed session markers
      const rec = reconcileAppSessionOverrides(verifyStore, hostStartB, "host-B");
      assert.equal(rec.cleared, true);
      assert.equal(
        readIslandRestoreState({ store: verifyStore, hostStartTs: hostStartB, hostSessionId: "host-B", nowMs: hostStartB + 1000 }),
        null
      );
      assert.equal(isIslandSessionDismissed({ store: verifyStore }), false);
    } finally {
      verifyStore.close();
    }
  });
});

test("4. Opt-in islandAutoLaunch config precedence, /api/popout setAutoLaunch + SSE push, cross-restart auto-launch, and same-session dismiss guard", async () => {
  assert.equal(CONFIG_DEFAULTS.islandAutoLaunch, false, "islandAutoLaunch must default to false");

  await withIsolatedRuntime(async (tmpDir) => {
    const cfgPath = process.env.AGY_DART_CONFIG_PATH;
    const dbPath = process.env.AGY_DART_DB_PATH;

    // 4a. config.json & env precedence
    fs.writeFileSync(cfgPath, JSON.stringify({ islandAutoLaunch: true }), "utf8");
    resetConfigCache();
    assert.equal(getConfigSnapshot().values.islandAutoLaunch, true);
    assert.equal(resolvePopoutAutoLaunch(), true);

    let server1 = null;
    let server2 = null;
    let sseReq = null;
    let openReceivedAutoLaunch = null;
    try {
      server1 = createStandaloneServer({
        safetyRemotePollMs: 0,
        popoutOptions: {
          platform: "win32",
          openWindowFn: async (url, opts) => {
            openReceivedAutoLaunch = opts.autoLaunch;
            return {
              ok: true,
              launched: true,
              focusedExisting: false,
              url,
              mode: "island",
              browser: "wpf-island",
              alwaysOnTopSupported: true,
              alwaysOnTop: true
            };
          }
        }
      });
      const { baseUrl: url1 } = await listenEphemeral(server1);
      const csrf1 = server1._agyDartCsrfToken;
      const jsonHeaders1 = { "X-Agy-Dart-Token": csrf1, "Content-Type": "application/json" };

      // Bad type -> 400
      const badRes = await httpRequest(url1, "POST", POPOUT_ROUTE, {
        headers: jsonHeaders1,
        body: JSON.stringify({ action: "setAutoLaunch", enabled: "yes" })
      });
      assert.equal(badRes.status, 400);

      // Subscribe to SSE before toggling
      const sseEvents = [];
      const u1 = new URL(`${ISLAND_STREAM_ROUTE}?autoFollow=1`, url1);
      await new Promise((resolve, reject) => {
        sseReq = http.request(
          {
            hostname: u1.hostname,
            port: u1.port,
            path: u1.pathname + u1.search,
            method: "GET",
            headers: { "X-Agy-Dart-Token": csrf1 }
          },
          (res) => {
            assert.equal(res.statusCode, 200);
            let buf = "";
            res.on("data", (chunk) => {
              buf += chunk.toString("utf8");
              let idx;
              while ((idx = buf.indexOf("\n\n")) >= 0) {
                const frame = buf.slice(0, idx);
                buf = buf.slice(idx + 2);
                const dataLine = frame.split("\n").find((l) => l.startsWith("data: "));
                if (dataLine) {
                  sseEvents.push(JSON.parse(dataLine.slice(6)));
                  if (sseEvents.length === 1) resolve();
                }
              }
            });
            res.on("end", () => {
              if (sseEvents.length === 0) reject(new Error("SSE closed before initial snapshot"));
            });
          }
        );
        sseReq.on("error", reject);
        sseReq.end();
      });
      assert.equal(sseEvents[0].status.autoLaunch, true, "initial SSE must reflect config.json islandAutoLaunch=true");

      // SQLite toggle OFF overrides config.json=true & pushes immediately over SSE
      const toggleOff = await httpRequest(url1, "POST", POPOUT_ROUTE, {
        headers: jsonHeaders1,
        body: JSON.stringify({ action: "setAutoLaunch", enabled: false })
      });
      assert.equal(toggleOff.status, 200);
      assert.equal(toggleOff.json.ok, true);
      assert.equal(toggleOff.json.autoLaunch, false);

      const dl1 = Date.now() + 1500;
      while (Date.now() < dl1 && !sseEvents.some((e) => e.status?.autoLaunch === false)) {
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.ok(sseEvents.some((e) => e.status?.autoLaunch === false), "SSE must push autoLaunch=false");

      // Env var overrides SQLite
      assert.equal(resolvePopoutAutoLaunch({ env: { AGY_DART_ISLAND_AUTO_LAUNCH: "1" } }), true);

      // Blocker #2 regression: calling setAutoLaunch(true) BEFORE opening an island (fresh or restarted)
      // must NOT overwrite saved island_launch_prefs or clobber default alwaysOnTop=true with false!
      const preOpenToggle = await httpRequest(url1, "POST", POPOUT_ROUTE, {
        headers: jsonHeaders1,
        body: JSON.stringify({ action: "setAutoLaunch", enabled: true })
      });
      assert.equal(preOpenToggle.status, 200);
      const checkFreshDefault = await maybeRestorePersistedIsland({
        env: {},
        openPopoutFn: async (prefs) => ({ ok: true, prefs })
      });
      assert.equal(checkFreshDefault.reason, "auto_launch");
      assert.equal(checkFreshDefault.state.alwaysOnTop, true, "setAutoLaunch before open must keep default alwaysOnTop=true");

      // Open island with mocha/unit00 + alwaysOnTop=true so durable launch prefs are saved, then verify restart + setAutoLaunch(true) preserves them
      await httpRequest(url1, "POST", POPOUT_ROUTE, {
        headers: jsonHeaders1,
        body: JSON.stringify({ action: "open", focusExisting: false, theme: "mocha", palette: "unit00", alwaysOnTop: true })
      });
      assert.equal(openReceivedAutoLaunch, true, "open must forward autoLaunch=true");

      // Env-only propagation in openPopoutCompanionWindow
      const spawned = [];
      const fakeSpawn = (_cmd, args, opts) => {
        spawned.push({ args, env: opts?.env || {} });
        return { pid: 34567, once: (ev, fn) => { if (ev === "spawn") queueMicrotask(fn); }, off() {}, unref() {} };
      };
      await openPopoutCompanionWindow("http://127.0.0.1:43210/?popout=1", {
        platform: "win32",
        autoLaunch: true,
        spawnFn: fakeSpawn,
        existsSync: () => true
      });
      await openPopoutCompanionWindow("http://127.0.0.1:43210/?popout=1", {
        platform: "win32",
        autoLaunch: false,
        spawnFn: fakeSpawn,
        existsSync: () => true
      });
      assert.equal(spawned[0].env.AGY_DART_ISLAND_AUTO_LAUNCH, "1");
      assert.equal(spawned[1].env.AGY_DART_ISLAND_AUTO_LAUNCH, "0");
      assert.equal(spawned[0].args.join(" ").includes("AUTO_LAUNCH"), false, "autoLaunch must never appear in argv");

      // Restart server against SAME DB (simulating fresh Antigravity restart without island_restore_state)
      sseReq.destroy();
      sseReq = null;
      server1.closeAllConnections?.();
      await new Promise((resolve) => server1.close(resolve));
      server1 = null;
      closeRuntimeStore();

      // Clear config.json override to prove SQLite persistence alone drives cross-restart auto-launch
      fs.writeFileSync(cfgPath, JSON.stringify({}), "utf8");
      resetConfigCache();

      const freshStore = new ContextModeStore(dbPath);
      try {
        // Simulate full host restart clearing :session:app keys
        freshStore.clearSessionOverrides();
        assert.equal(readIslandRestoreState({ store: freshStore }), null);
        assert.equal(resolvePopoutAutoLaunch({ store: freshStore, env: {} }), true);

        const launchedPrefs = [];
        const autoRes = await maybeRestorePersistedIsland({
          store: freshStore,
          env: {},
          openPopoutFn: async (prefs) => {
            launchedPrefs.push(prefs);
            return { ok: true, launched: true };
          }
        });
        assert.equal(autoRes.attempted, true);
        assert.equal(autoRes.reason, "auto_launch");
        assert.equal(launchedPrefs.length, 1);
        assert.equal(launchedPrefs[0].theme, "mocha");
        assert.equal(launchedPrefs[0].palette, "unit00");

        // User manually closes island (exit code 0) -> marks same-session dismissed, so mid-session reload won't re-pop
        markIslandSessionDismissed({ store: freshStore });
        const suppressedSameSession = await maybeRestorePersistedIsland({
          store: freshStore,
          env: {},
          openPopoutFn: async () => {
            launchedPrefs.push({ unexpected: true });
            return { ok: true };
          }
        });
        assert.equal(suppressedSameSession.attempted, false);
        assert.equal(suppressedSameSession.reason, "none");
        assert.equal(launchedPrefs.length, 1);

        // Next full host restart wipes :session:app -> auto-launch works again!
        clearIslandSessionDismissed({ store: freshStore });
        const nextBootRes = await maybeRestorePersistedIsland({
          store: freshStore,
          env: {},
          openPopoutFn: async (prefs) => {
            launchedPrefs.push(prefs);
            return { ok: true, launched: true };
          }
        });
        assert.equal(nextBootRes.attempted, true);
        assert.equal(nextBootRes.reason, "auto_launch");
        assert.equal(launchedPrefs.length, 2);
      } finally {
        freshStore.close();
      }

      // attachIslandChild exit code 0 sets same-session dismissed marker
      server2 = createStandaloneServer({ safetyRemotePollMs: 0 });
      const { baseUrl: url2 } = await listenEphemeral(server2);
      const csrf2 = server2._agyDartCsrfToken;
      // Blocker #2 counterexample A: calling setAutoLaunch(true) on restarted server before opening island must preserve mocha/unit00/alwaysOnTop=true
      await httpRequest(url2, "POST", POPOUT_ROUTE, {
        headers: { "X-Agy-Dart-Token": csrf2, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setAutoLaunch", enabled: true })
      });
      const afterPreOpenRes = await maybeRestorePersistedIsland({
        env: {},
        openPopoutFn: async (prefs) => ({ ok: true, prefs })
      });
      assert.equal(afterPreOpenRes.reason, "auto_launch");
      assert.equal(afterPreOpenRes.state.theme, "mocha", "setAutoLaunch before open must preserve saved theme");
      assert.equal(afterPreOpenRes.state.palette, "unit00", "setAutoLaunch before open must preserve saved palette");
      assert.equal(afterPreOpenRes.state.alwaysOnTop, true, "setAutoLaunch before open must preserve saved alwaysOnTop=true");

      const fakeChild = makeFakeChild();
      attachIslandChild(fakeChild, { mode: "island", browser: "wpf-island" });
      fakeChild.exitCode = 0;
      fakeChild.emit("exit", 0, null);
      assert.equal(isIslandSessionDismissed(), true, "manual island close (exit 0) must set same-session dismissed flag");
    } finally {
      try {
        sseReq?.destroy();
      } catch {}
      if (server1?.listening) {
        server1.closeAllConnections?.();
        await new Promise((resolve) => server1.close(resolve));
      }
      if (server2?.listening) {
        server2.closeAllConnections?.();
        await new Promise((resolve) => server2.close(resolve));
      }
    }
  });
});

test("5. Windows WPF Dynamic Island: miAutoLaunch menu, followed conversation title & tooltip, Row 0 <= 322 DIP, and legacy IDLE follow", async () => {
  const serverSrc = fs.readFileSync(path.join(REPO_ROOT, "sidecars", "dashboard", "server.mjs"), "utf8");
  const cliOpenMatch = serverSrc.match(/const runCliOpen = openPopoutCompanionWindow\([\s\S]*?\)\.then\(/);
  assert.ok(cliOpenMatch, "standalone CLI --popout branch must exist");
  assert.ok(
    cliOpenMatch[0].includes("autoLaunch: resolvePopoutAutoLaunch"),
    "standalone CLI --popout branch must forward resolved autoLaunch preference"
  );

  const winBuf = fs.readFileSync(POPOUT_ISLAND_WIN_SCRIPT);
  assert.equal(winBuf[0] === 0xef && winBuf[1] === 0xbb && winBuf[2] === 0xbf, true, "UTF-8 BOM must be preserved");
  const winSrc = winBuf.toString("utf8").replace(/^\uFEFF/, "");
  const trimmedLines = winSrc.trimEnd().split(/\r?\n/);
  assert.equal(trimmedLines[trimmedLines.length - 1], "[void]$window.ShowDialog()", "last line must remain [void]$window.ShowDialog()");
  for (const forbidden of ["Microsoft YaHei", "Segoe UI", "Consolas", "Arial", "Helvetica", "PingFang", "SimSun", "SimHei"]) {
    assert.equal(winSrc.includes(forbidden), false, `must not contain forbidden font: ${forbidden}`);
  }
  assert.ok(winSrc.includes("AGY_DART_ISLAND_AUTO_LAUNCH") && winSrc.includes("setAutoLaunch") && winSrc.includes("ActiveConvSubtitle"));

  if (process.platform !== "win32") return;

  // 5a. PowerShell 5.1 AST 0 errors
  const { stdout: astOut } = await execFileAsync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `$t=$null;$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile($env:TARGET_PS1,[ref]$t,[ref]$e);if($e.Count -gt 0){$e|ForEach-Object{$_.ToString()};exit 1};'AST_OK'`
    ],
    { encoding: "utf8", windowsHide: true, env: { ...process.env, TARGET_PS1: POPOUT_ISLAND_WIN_SCRIPT } }
  );
  assert.ok(astOut.includes("AST_OK"), "popout-island-win.ps1 must pass PS 5.1 AST parser with 0 errors");

  // 5b. Live WPF harness: autoLaunch menu toggle + POST, conversation title display + tooltip + CARD_H invariance, Row 0 <= 322, and legacy IDLE non-snap-back
  const popoutPosts = [];
  const mockServer = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    if (req.headers["x-agy-dart-token"] !== "tok-issue16-wpf") {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false }));
      return;
    }
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      let body = null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {}
      res.writeHead(200, { "Content-Type": "application/json" });
      if (reqUrl.pathname === POPOUT_ROUTE) {
        if (body?.action === "setAutoLaunch") {
          popoutPosts.push(body);
          res.end(JSON.stringify({ ok: true, autoLaunch: Boolean(body.enabled), prefsSeq: popoutPosts.length }));
          return;
        }
        res.end(
          JSON.stringify({
            ok: true,
            alwaysOnTop: true,
            autoLaunch: false,
            theme: "light",
            palette: "macaron",
            lang: "zh",
            prefsSeq: 1,
            focusSeq: 0,
            lastHostFocused: { conversationId: "conv-old", ts: 1000, title: "Old Chat" }
          })
        );
        return;
      }
      if (reqUrl.pathname === "/api/watchdog") {
        res.end(
          JSON.stringify({
            ok: true,
            lastHostFocused: { conversationId: "conv-old", ts: 1000, title: "Old Chat" },
            sessions: [
              { conversationId: "conv-old", convTitle: "Old Chat", isSubagent: false, phase: "IDLE", lastUserTurnTs: 800, lastActivityTs: 900 },
              { conversationId: "conv-new-idle", convTitle: "New Finished Chat", isSubagent: false, phase: "IDLE", lastUserTurnTs: 2000, lastActivityTs: 2010 }
            ]
          })
        );
        return;
      }
      if (reqUrl.pathname === "/api/cache-diag") {
        res.end(
          JSON.stringify({
            ok: true,
            transcriptFound: true,
            turnsWithUsage: 2,
            currentContextTokens: 24000,
            modelProfile: { windowTokens: 200000 },
            watermark: "ok",
            cacheTtlSec: 300,
            ttlRemainingSec: 250,
            ttlKeepalive: { enabled: false, usedCount: 0, maxCount: 1 }
          })
        );
        return;
      }
      res.end(JSON.stringify({ ok: true }));
    });
  });

  const { baseUrl } = await listenEphemeral(mockServer);
  try {
    const harness = [
      "$ErrorActionPreference = 'Stop'",
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      "$src = [System.IO.File]::ReadAllText($env:TARGET_PS1, [System.Text.Encoding]::UTF8)",
      "$idx = $src.LastIndexOf('[void]$window.ShowDialog()')",
      "if ($idx -lt 0) { throw 'SHOWDIALOG_NOT_FOUND' }",
      "$headless = $src.Substring(0, $idx) -replace 'Local\\\\AgyDartCompanionIsland', ('Local\\AgyDartIssue16Test' + [Guid]::NewGuid().ToString('N').Substring(0,8))",
      "$tail = @'",
      "Apply-StaticThemeAndLang $true",
      "Apply-VisualState $true",
      "Recalibrate-CardHeight",
      "$baseCardH = $script:CARD_H",
      "$subInitVis = [string]$el['ActiveConvSubtitle'].Visibility",
      "$alInit = [bool]$script:miAutoLaunch.IsChecked",
      "$alHdrZh = [string]$script:miAutoLaunch.Header",
      "Set-IslandAutoLaunch $true $true",
      "$alOn = [bool]$script:miAutoLaunch.IsChecked",
      "$snapJson = '{\"ok\":true,\"autoFollow\":true,\"activeConversationId\":\"conv-new-1\",\"activeConversationTitle\":\"Issue 16 New Chat\",\"activePhase\":\"IDLE\",\"isBusy\":false,\"hasUsage\":true,\"contextTokens\":32000,\"windowTokens\":200000,\"contextPct\":16,\"watermark\":\"ok\",\"ttlRemainingSec\":240,\"ttlMaxSec\":300,\"keepalive\":{\"enabled\":false,\"usedCount\":0,\"maxCount\":1}}'",
      "Apply-IslandSnapshotJson $snapJson",
      "$subVisWithTitle = [string]$el['ActiveConvSubtitle'].Visibility",
      "$subTxtZh = [string]$el['ActiveConvSubtitle'].Text",
      "$cardHWithTitle = $script:CARD_H",
      "$spring.SnapShell($true)",
      "$marginWithTitle = [Math]::Round($el['ContentClipHost'].Clip.Rect.Bottom - (22.0 + $el['ExpandedView'].DesiredSize.Height), 2)",
      "$snapNewline = '{\"ok\":true,\"autoFollow\":true,\"activeConversationId\":\"conv-new-1\",\"activeConversationTitle\":\"Line A\\nLine B\",\"activePhase\":\"IDLE\",\"isBusy\":false,\"hasUsage\":true,\"contextTokens\":32000,\"windowTokens\":200000,\"contextPct\":16,\"watermark\":\"ok\",\"ttlRemainingSec\":240,\"ttlMaxSec\":300,\"keepalive\":{\"enabled\":false,\"usedCount\":0,\"maxCount\":1}}'",
      "Apply-IslandSnapshotJson $snapNewline",
      "$newlineFlat = (-not $el['ActiveConvSubtitle'].Text.Contains(\"`n\")) -and ($script:CARD_H -eq $cardHWithTitle)",
      "Apply-IslandSnapshotJson $snapJson",
      "$nowMs = [int64][Math]::Floor(([DateTime]::UtcNow - $script:UnixEpochUtc).TotalMilliseconds)",
      "$snapSubQuota = @{ ok = $true; autoFollow = $true; activeConversationId = 'conv-new-1'; activeConversationTitle = 'Issue 16 New Chat'; activePhase = 'IDLE'; isBusy = $false; hasUsage = $true; contextTokens = 32000; windowTokens = 200000; contextPct = 16; watermark = 'ok'; ttlRemainingSec = 240; ttlMaxSec = 300; keepalive = @{ enabled = $false; usedCount = 0; maxCount = 1 }; quota = @{ available = $true; refreshing = $false; stale = $false; fetchedAt = $nowMs; gemini = @{ fiveHour = @{ remainingPct = 88; resetAtMs = ($nowMs + 3600000); level = 'ok' }; weekly = @{ remainingPct = 62; resetAtMs = ($nowMs + 86400000); level = 'ok' } } } }",
      "Apply-IslandSnapshotJson ($snapSubQuota | ConvertTo-Json -Compress -Depth 8)",
      "$cardHSubQuota = $script:CARD_H",
      "$winHSubQuota = $window.Height",
      "$spring.SnapShell($true)",
      "$marginSubQuota = [Math]::Round($el['ContentClipHost'].Clip.Rect.Bottom - (22.0 + $el['ExpandedView'].DesiredSize.Height), 2)",
      "Select-IslandPalette 'kairos'",
      "$cardHKairos = $script:CARD_H",
      "$winHKairos = $window.Height",
      "$spring.SnapShell($true)",
      "$marginKairos = [Math]::Round($el['ContentClipHost'].Clip.Rect.Bottom - (22.0 + $el['ExpandedView'].DesiredSize.Height), 2)",
      "Select-IslandPalette 'macaron'",
      "$cardHMacaronBack = $script:CARD_H",
      "$snapNoQuota = '{\"ok\":true,\"autoFollow\":true,\"activeConversationId\":\"conv-new-1\",\"activeConversationTitle\":\"Issue 16 New Chat\",\"activePhase\":\"IDLE\",\"isBusy\":false,\"hasUsage\":true,\"contextTokens\":32000,\"windowTokens\":200000,\"contextPct\":16,\"watermark\":\"ok\",\"ttlRemainingSec\":240,\"ttlMaxSec\":300,\"keepalive\":{\"enabled\":false,\"usedCount\":0,\"maxCount\":1},\"quota\":{\"available\":false}}'",
      "Apply-IslandSnapshotJson $snapNoQuota",
      "$tipZh = [string]$el['AutoFollowBtn'].ToolTip",
      "$pillTipZh = [string]$el['PillView'].ToolTip",
      "$state.Lang = 'en'; Apply-VisualState $true",
      "$alHdrEn = [string]$script:miAutoLaunch.Header",
      "$subTxtEn = [string]$el['ActiveConvSubtitle'].Text",
      "$row0 = $el['ExpandedView'].Children[0]",
      "$inf = New-Object System.Windows.Size([double]::PositiveInfinity, [double]::PositiveInfinity)",
      "$row0.Measure($inf); $row0.Arrange((New-Object System.Windows.Rect($row0.DesiredSize))); $row0.UpdateLayout(); $row0.Measure($inf)",
      "$row0En = [Math]::Ceiling($row0.DesiredSize.Width)",
      "$state.Lang = 'zh'; Apply-VisualState $true",
      "$snapEmpty = '{\"ok\":true,\"autoFollow\":true,\"activeConversationId\":\"conv-new-1\",\"activeConversationTitle\":\"\",\"activePhase\":\"IDLE\",\"isBusy\":false,\"hasUsage\":true,\"contextTokens\":32000,\"windowTokens\":200000,\"contextPct\":16,\"watermark\":\"ok\",\"ttlRemainingSec\":240,\"ttlMaxSec\":300,\"keepalive\":{\"enabled\":false,\"usedCount\":0,\"maxCount\":1},\"quota\":{\"available\":false}}'",
      "Apply-IslandSnapshotJson $snapEmpty",
      "$subCollapsedBack = [string]$el['ActiveConvSubtitle'].Visibility",
      "$cardHBack = $script:CARD_H",
      "$state.AutoFollow = $false; $state.LockedConvId = 'conv-locked-keep'; $state.ActiveConvTitle = 'Locked Title'",
      "$snapStaleInFlight = '{\"ok\":true,\"autoFollow\":true,\"activeConversationId\":\"conv-other\",\"activeConversationTitle\":\"Wrong Other Title\",\"activePhase\":\"IDLE\",\"isBusy\":false,\"hasUsage\":true,\"contextTokens\":32000,\"windowTokens\":200000,\"contextPct\":16,\"watermark\":\"ok\",\"ttlRemainingSec\":240,\"ttlMaxSec\":300,\"keepalive\":{\"enabled\":false,\"usedCount\":0,\"maxCount\":1}}'",
      "Apply-IslandSnapshotJson $snapStaleInFlight",
      "$lockedTitleKept = [string]$state.ActiveConvTitle",
      "$state.AutoFollow = $true; $state.LockedConvId = ''",
      "Poll-LegacyTelemetryAsync",
      "$script:frame = New-Object System.Windows.Threading.DispatcherFrame",
      "$script:tWait = New-Object System.Windows.Threading.DispatcherTimer",
      "$script:tWait.Interval = [TimeSpan]::FromMilliseconds(600)",
      "$script:tWait.Add_Tick({ $script:tWait.Stop(); $script:frame.Continue = $false })",
      "$script:tWait.Start()",
      "[System.Windows.Threading.Dispatcher]::PushFrame($script:frame)",
      "$legacyConv = [string]$state.ActiveConvId",
      "$legacyTitle = [string]$state.ActiveConvTitle",
      "try { [AgyDartIsland.IslandWin32]::DetachWindow() } catch {}",
      "try { $netClient.Stop() } catch {}",
      "try { $spring.Dispose() } catch {}",
      "try { $singleMutex.ReleaseMutex() } catch {}",
      "try { $singleMutex.Dispose() } catch {}",
      "Write-Output ('ISSUE16_WPF_OK|' + $alInit + '|' + $alOn + '|' + ($alHdrZh -ne $alHdrEn) + '|' + $subInitVis + '|' + $subVisWithTitle + '|' + $subTxtZh + '|' + $subTxtEn + '|' + $tipZh.Contains('Issue 16 New Chat') + '|' + $pillTipZh.Contains('Issue 16 New Chat') + '|' + $row0En + '|' + $subCollapsedBack + '|' + ($cardHBack -eq $baseCardH) + '|' + $lockedTitleKept + '|' + $legacyConv + '|' + $legacyTitle + '|' + $baseCardH + '|' + $cardHWithTitle + '|' + $marginWithTitle + '|' + $newlineFlat + '|' + $cardHSubQuota + '|' + $winHSubQuota + '|' + $marginSubQuota + '|' + $cardHKairos + '|' + $winHKairos + '|' + $marginKairos + '|' + $cardHMacaronBack)",
      "'@",
      "Invoke-Expression ($headless + \"`n\" + $tail)"
    ].join("\n");

    const { stdout, stderr } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-STA", "-Command", harness],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 35_000,
        env: {
          ...process.env,
          TARGET_PS1: POPOUT_ISLAND_WIN_SCRIPT,
          AGY_DART_ISLAND_API_BASE: baseUrl,
          AGY_DART_ISLAND_TOKEN: "tok-issue16-wpf",
          AGY_DART_ISLAND_LANG: "zh",
          AGY_DART_ISLAND_AUTO_LAUNCH: "0",
          AGY_DART_ISLAND_DEMO: "0"
        }
      }
    );
    assert.equal(stderr.trim(), "", `WPF harness must have empty stderr, got:\n${stderr}`);
    const okLine = stdout.split(/\r?\n/).find((l) => l.startsWith("ISSUE16_WPF_OK|"));
    assert.ok(okLine, `WPF harness failed:\n${stdout}`);
    const [
      ,
      alInit,
      alOn,
      alHdrChanged,
      subInitVis,
      subVisWithTitle,
      subTxtZh,
      subTxtEn,
      tipHasTitle,
      pillTipHasTitle,
      row0En,
      subCollapsedBack,
      cardHRestored,
      lockedTitleKept,
      legacyConv,
      legacyTitle,
      baseCardH,
      cardHWithTitle,
      marginWithTitle,
      newlineFlat,
      cardHSubQuota,
      winHSubQuota,
      marginSubQuota,
      cardHKairos,
      winHKairos,
      marginKairos,
      cardHMacaronBack
    ] = okLine.trim().split("|");

    assert.equal(alInit, "False", "autoLaunch menu must boot unchecked when env=0");
    assert.equal(alOn, "True", "Set-IslandAutoLaunch(true) must check miAutoLaunch");
    assert.equal(alHdrChanged, "True", "miAutoLaunch header must localize ZH <-> EN");
    assert.equal(subInitVis, "Collapsed", "ActiveConvSubtitle must be Collapsed when untitled");
    assert.equal(subVisWithTitle, "Visible", "ActiveConvSubtitle must show when activeConversationTitle is present");
    assert.equal(subTxtZh, "跟随：Issue 16 New Chat");
    assert.equal(subTxtEn, "Following: Issue 16 New Chat");
    assert.equal(tipHasTitle, "True", "AutoFollowBtn.ToolTip must include followed conversation title");
    assert.equal(pillTipHasTitle, "True", "PillView.ToolTip must include followed conversation title");
    assert.ok(Number(row0En) <= 322, `Row 0 EN width must remain <= 322 DIP (got ${row0En})`);
    assert.equal(subCollapsedBack, "Collapsed", "ActiveConvSubtitle must collapse when title clears");
    assert.equal(cardHRestored, "True", "CARD_H must return to baseline when subtitle collapses");
    assert.ok(
      Number(cardHWithTitle) >= Number(baseCardH) + 14,
      `CARD_H must grow when ActiveConvSubtitle appears (${baseCardH} -> ${cardHWithTitle})`
    );
    assert.ok(
      Number(marginWithTitle) >= 10,
      `Bottom action buttons must keep >=10 DIP inside clip when ActiveConvSubtitle is visible (got ${marginWithTitle})`
    );
    assert.equal(newlineFlat, "True", "Embedded newlines in activeConversationTitle must flatten to a single line");
    assert.ok(
      Number(cardHSubQuota) > Number(cardHWithTitle),
      `CARD_H must grow further when QuotaRow joins ActiveConvSubtitle (${cardHWithTitle} -> ${cardHSubQuota})`
    );
    assert.ok(
      Number(winHSubQuota) >= Number(cardHSubQuota) + 44,
      `Window.Height must accommodate CARD_H + shadow margin (${winHSubQuota} vs ${cardHSubQuota})`
    );
    assert.ok(
      Number(marginSubQuota) >= 10,
      `Bottom action buttons must keep >=10 DIP inside clip when subtitle + quota are both visible (got ${marginSubQuota})`
    );
    assert.ok(
      Number(cardHKairos) > Number(cardHSubQuota),
      `CARD_H must recalibrate upward when switching to taller comic palette (${cardHSubQuota} -> ${cardHKairos})`
    );
    assert.ok(
      Number(winHKairos) >= Number(cardHKairos) + 44,
      `Window.Height must grow for comic palette + subtitle + quota (${winHKairos} vs ${cardHKairos})`
    );
    assert.ok(
      Number(marginKairos) >= 10,
      `Bottom action buttons must keep >=10 DIP inside clip on comic palette (got ${marginKairos})`
    );
    assert.equal(
      Number(cardHMacaronBack),
      Number(cardHSubQuota),
      `CARD_H must restore cleanly when switching back from comic palette (${cardHMacaronBack} vs ${cardHSubQuota})`
    );
    assert.equal(lockedTitleKept, "Locked Title", "in-flight autoFollow frame must not clobber locked conversation title");
    assert.equal(legacyConv, "conv-new-idle", "legacyStep2Cb must keep new IDLE conversation instead of snapping back to old hostFocus");
    assert.equal(legacyTitle, "New Finished Chat", "legacyStep2Cb must carry followed conversation title");

    assert.ok(
      popoutPosts.some((p) => p.action === "setAutoLaunch" && p.enabled === true),
      `expected POST setAutoLaunch(true), got ${JSON.stringify(popoutPosts)}`
    );
  } finally {
    mockServer.closeAllConnections?.();
    await new Promise((resolve) => mockServer.close(resolve));
  }
});

test("6. Direct hooks/pre-invocation.mjs spawn records last_primary_turn even when Watchdog is OFF, passes isSubagent to session_workspace, and filters subagent/keepalive/mid-turn/CLI", async () => {
  await withIsolatedRuntime(async (tmpDir) => {
    const dbPath = process.env.AGY_DART_DB_PATH;
    const workDir = path.join(tmpDir, "project");
    fs.mkdirSync(workDir, { recursive: true });
    const cliTxDir = path.join(tmpDir, ".gemini", "antigravity-cli", "brain", "conv-cli-hook", ".system_generated", "logs");
    fs.mkdirSync(cliTxDir, { recursive: true });
    const cliTxPath = path.join(cliTxDir, "transcript.jsonl");
    fs.writeFileSync(cliTxPath, JSON.stringify({ type: "USER_INPUT", user_input: "cli run" }) + "\n", "utf8");

    // Seed DB with Watchdog explicitly disabled
    const seed = new ContextModeStore(dbPath);
    try {
      seed.setWatchdogEnabled(false);
    } finally {
      seed.close();
    }

    const runPreInv = (payload) =>
      new Promise((resolve, reject) => {
        const child = execFile(
          process.execPath,
          [PRE_INVOCATION_HOOK],
          {
            encoding: "utf8",
            timeout: 10_000,
            windowsHide: true,
            env: {
              ...process.env,
              AGY_DART_DB_PATH: dbPath,
              AGY_DART_CONFIG_PATH: process.env.AGY_DART_CONFIG_PATH
            }
          },
          (err, stdout) => (err ? reject(err) : resolve(stdout))
        );
        child.stdin.end(JSON.stringify(payload));
      });

    // 6a. Genuine Turn-0 primary prompt with Watchdog OFF -> writes last_primary_turn & session_workspace(isSubagent:false)
    await runPreInv({
      conversationId: "conv-preinv-primary",
      cwd: workDir,
      invocationNum: 0,
      lastUserInput: "Fix Issue #16 please"
    });
    const check1 = new ContextModeStore(dbPath);
    try {
      const pt1 = check1.getLastPrimaryTurn();
      assert.equal(pt1?.conversationId, "conv-preinv-primary");
      assert.equal(pt1?.source, "PreInvocation");
      const swPrimary = JSON.parse(check1.getMeta("session_workspace:conv-preinv-primary", "{}"));
      assert.equal(swPrimary.isSubagent, false);
    } finally {
      check1.close();
    }

    // 6b. Subagent invocation -> must NOT overwrite last_primary_turn, and must tag session_workspace(isSubagent:true)
    await runPreInv({
      conversationId: "conv-preinv-sub",
      parentConversationId: "conv-preinv-primary",
      cwd: workDir,
      invocationNum: 0,
      lastUserInput: "Research subagent task"
    });

    // 6c. Keepalive prompt -> must NOT overwrite last_primary_turn
    await runPreInv({
      conversationId: "conv-preinv-ka",
      cwd: workDir,
      invocationNum: 0,
      lastUserInput: "[agy-dart TTL保活 1/1] 仅回复 OK 以保持上下文缓存热度"
    });

    // 6d. Mid-turn continuation (invocationNum >= 1) -> must NOT overwrite last_primary_turn
    await runPreInv({
      conversationId: "conv-preinv-mid",
      cwd: workDir,
      invocationNum: 1,
      lastUserInput: "Mid-turn tool continuation"
    });

    // 6e. CLI transcript path -> must NOT overwrite last_primary_turn
    await runPreInv({
      conversationId: "conv-cli-hook",
      cwd: workDir,
      invocationNum: 0,
      transcriptPath: cliTxPath,
      lastUserInput: "CLI session turn"
    });

    const check2 = new ContextModeStore(dbPath);
    try {
      const ptFinal = check2.getLastPrimaryTurn();
      assert.equal(
        ptFinal?.conversationId,
        "conv-preinv-primary",
        "subagent, keepalive, mid-turn continuation, and CLI invocations must never overwrite last_primary_turn"
      );
      const swSub = JSON.parse(check2.getMeta("session_workspace:conv-preinv-sub", "{}"));
      assert.equal(swSub.isSubagent, true, "PreInvocation must persist isSubagent=true on session_workspace");
    } finally {
      check2.close();
    }
  });
});
