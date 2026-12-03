import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  CONFIG_DEFAULTS,
  formatEffectiveConfigLines,
  getConfigSnapshot,
  parseRemoteNotifyEvents,
  resetConfigCache
} from "../context/lib/config.js";
import {
  buildChannelRequest,
  buildSanitizedRemoteAlertPayload,
  createRemoteAlertDispatcher,
  maskRemoteNotifyConfigForUi,
  REMOTE_NOTIFY_CHANNELS,
  REMOTE_NOTIFY_EVENTS,
  resolveRemoteNotifyConfig,
  saveRemoteNotifyConfigToStore,
  validateRemoteNotifyUrl
} from "../context/lib/remote-notify.js";
import { ContextModeStore } from "../context/lib/store.js";
import { createTools } from "../context/lib/tools.js";
import { WatchdogMonitor } from "../context/lib/watchdog.js";
import { WATCHDOG_PHASES, writeWatchdogLease } from "../context/lib/watchdog-lease.js";
import {
  closeRuntimeStore,
  createStandaloneServer,
  registerSidecarRoutes,
  resetSidecarSafetyAuditCache
} from "../sidecars/dashboard/server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function makeTmpDir(prefix = "agy-v111-rn-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("keepalive_exhausted can retry a failed delivery inside its notification window", async () => {
  let clock = 1_700_000_000_000;
  let finishFirst;
  let announceFirst;
  const firstStarted = new Promise((resolve) => { announceFirst = resolve; });
  let attempts = 0;
  const dispatcher = createRemoteAlertDispatcher({
    nowFn: () => clock,
    lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchFn: async () => {
      attempts++;
      if (attempts > 1) return { ok: true, status: 200 };
      announceFirst();
      await new Promise((resolve) => { finishFirst = resolve; });
      return { ok: false, status: 503 };
    }
  });
  const config = {
    enabled: true, configured: true, channel: "webhook", url: "https://hooks.example.com/test",
    events: ["keepalive_exhausted"], cooldownSec: 300
  };
  const alert = { eventType: "keepalive_exhausted", conversationId: "retry-test" };
  const first = dispatcher.send(alert, { config });
  await firstStarted;
  assert.equal(dispatcher.canSendNow(alert, config), false);
  assert.equal((await dispatcher.send(alert, { config })).reason, "cooldown");
  finishFirst();
  assert.equal((await first).statusCode, 503);
  clock += 10_000;
  assert.equal(dispatcher.canSendNow(alert, config), true);
  assert.equal((await dispatcher.send(alert, { config })).ok, true);
  clock += 10_000;
  assert.equal((await dispatcher.send(alert, { config })).reason, "cooldown");
  assert.equal(attempts, 2);
});

function rmSafe(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
  } catch {}
}

function httpRequestJson(port, reqPath, { method = "POST", headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const rawBody = body === null ? "" : typeof body === "string" ? body : JSON.stringify(body);
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: reqPath,
        method,
        headers: {
          Host: `127.0.0.1:${port}`,
          ...(rawBody ? { "Content-Length": Buffer.byteLength(rawBody) } : {}),
          ...headers
        }
      },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c.toString("utf8")));
        res.on("end", () => {
          let json = null;
          try {
            json = JSON.parse(data);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, text: data, json });
        });
      }
    );
    req.on("error", reject);
    if (rawBody) req.write(rawBody);
    req.end();
  });
}

test("Stage2-1: Config defaults, env > sqlite > config precedence, and secret masking in doctor/formatEffectiveConfigLines", async () => {
  assert.equal(CONFIG_DEFAULTS.remoteNotifyEnabled, false);
  assert.equal(CONFIG_DEFAULTS.remoteNotifyChannel, "webhook");
  assert.equal(CONFIG_DEFAULTS.remoteNotifyCooldownSec, 300);
  assert.equal(CONFIG_DEFAULTS.remoteNotifyTimeoutMs, 5000);
  assert.deepEqual([...CONFIG_DEFAULTS.remoteNotifyEvents], [...REMOTE_NOTIFY_EVENTS]);

  const tmp = makeTmpDir("agy-v111-rn-cfg-");
  const cfgPath = path.join(tmp, "config.json");
  const dbPath = path.join(tmp, "context.db");
  const ws = path.join(tmp, "repo");
  fs.mkdirSync(ws, { recursive: true });
  const secretToken = "123456789:AABBCCDDEEFFGGHHIIJJKKLLMMNNOOPPQQR";
  const secretUrl = "https://hooks.example.com/services/T000/B000/SECRETVALUE12345?access_token=topsecret9999999";

  fs.writeFileSync(
    cfgPath,
    JSON.stringify({
      remoteNotifyEnabled: true,
      remoteNotifyChannel: "webhook",
      remoteNotifyUrl: secretUrl,
      remoteNotifyToken: secretToken
    }),
    "utf8"
  );

  const store = new ContextModeStore({ dbPath });
  const prevCfgEnv = process.env.AGY_DART_CONFIG_PATH;
  process.env.AGY_DART_CONFIG_PATH = cfgPath;
  resetConfigCache();
  try {
    // 1. config.json picked up, masked in formatEffectiveConfigLines & ctx_doctor
    const snap = getConfigSnapshot({ configPath: cfgPath, env: {} });
    const lines = formatEffectiveConfigLines(snap).join("\n");
    assert.match(lines, /Remote notify/);
    assert.equal(lines.includes(secretToken), false, "formatEffectiveConfigLines must never echo raw token");
    assert.equal(lines.includes("topsecret9999999"), false, "formatEffectiveConfigLines must never echo secret URL");

    const tools = createTools({
      store,
      getCwd: () => ws,
      getWorkspaceState: () => ({ cwd: ws, confirmed: true, located: true }),
      getSessionId: () => "conv-rn-doc"
    });
    const doc = await tools.ctx_doctor({ cwd: ws });
    const docStr = JSON.stringify(doc);
    assert.equal(doc.features.remoteNotifyEnabled, true);
    assert.equal(doc.remoteNotify.configured, true);
    assert.equal(docStr.includes(secretToken), false, "ctx_doctor must mask remoteNotifyToken");
    assert.equal(docStr.includes("topsecret9999999"), false, "ctx_doctor must mask remoteNotifyUrl");

    // 2. SQLite overrides config.json, and env overrides SQLite
    const saved = saveRemoteNotifyConfigToStore(store, {
      channel: "ntfy",
      target: "my-agy-alerts",
      cooldownSec: 120
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.config.channel, "ntfy");
    assert.equal(saved.config.source, "sqlite");

    const envWin = resolveRemoteNotifyConfig(store, {
      env: {
        AGY_DART_CONFIG_PATH: cfgPath,
        AGY_DART_DISABLE_REMOTE_NOTIFY: "1",
        AGY_DART_REMOTE_NOTIFY_CHANNEL: "bark"
      }
    });
    assert.equal(envWin.enabled, false);
    assert.equal(envWin.channel, "bark");
    assert.equal(envWin.envLocked, true);
    assert.equal(envWin.source, "env");
  } finally {
    store.close();
    if (prevCfgEnv === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevCfgEnv;
    resetConfigCache();
    rmSafe(tmp);
  }
});

test("Stage2-2: All 6 channel request builders, signatures, UTF-8 CJK ntfy JSON, and strict metadata-only sanitizer", () => {
  const secretKey = "sk-ant-api03-SECRETSECRETSECRETSECRETSECRET1234";
  const payload = buildSanitizedRemoteAlertPayload({
    eventType: "stall",
    severity: "critical",
    workspaceLabel: "e:/work/agy-dart",
    convTitle: `修复 ${secretKey} \`\`\`js console.log(1)\`\`\``,
    conversationId: "conv-123456",
    metrics: { silentSec: 245, phase: "LLM_INFLIGHT", causeId: "llm_silent_timeout" },
    // Adversarial extra fields that must NEVER appear in sanitized payload:
    lastUserInput: "PRIVATE_CHAT_PROMPT_CONTENT",
    code: "function stolenSecret() {}",
    rescueBrief: "# Full Rescue Brief with Diff",
    uiLang: "zh",
    nowMs: 1_700_000_000_000
  });

  assert.equal(payload.text.includes(secretKey), false, "Secret key must be redacted");
  assert.equal(payload.text.includes("PRIVATE_CHAT_PROMPT_CONTENT"), false, "Chat prompt must never leak");
  assert.equal(payload.text.includes("stolenSecret"), false, "Code snippet must never leak");
  assert.equal(payload.text.includes("Full Rescue Brief"), false, "Rescue brief must never leak");
  assert.equal(payload.text.includes("```"), false, "Code fences must be stripped");
  assert.match(payload.project, /agy-dart/);
  assert.match(payload.summary, /245s/);
  assert.match(payload.summary, /llm_silent_timeout/);

  const nowMs = 1_700_000_000_000;

  // 1. Webhook + HMAC-SHA256
  const wh = buildChannelRequest(
    "webhook",
    { url: "https://hooks.example.com/alert", token: "whsec-abc" },
    payload,
    { nowMs }
  );
  assert.equal(wh.url, "https://hooks.example.com/alert");
  const expectedWhSig = createHmac("sha256", "whsec-abc")
    .update(`${Math.floor(nowMs / 1000)}.${wh.body}`)
    .digest("hex");
  assert.equal(wh.headers["X-Agy-Dart-Signature"], `sha256=${expectedWhSig}`);

  // 2. Telegram hardcoded official API host
  const tgToken = "12345678:ABCDEFGHIJKLMNOPQRSTUVWXYZ1234";
  const tg = buildChannelRequest("telegram", { token: tgToken, target: "-100123456789" }, payload, { nowMs });
  assert.equal(tg.url, `https://api.telegram.org/bot${tgToken}/sendMessage`);
  const tgJson = JSON.parse(tg.body);
  assert.equal(tgJson.chat_id, "-100123456789");
  assert.equal(tgJson.disable_web_page_preview, true);

  // 3. Feishu official HMAC sign
  const fsReq = buildChannelRequest(
    "feishu",
    { url: "https://open.feishu.cn/open-apis/bot/v2/hook/abc", token: "feishu-sec" },
    payload,
    { nowMs }
  );
  const fsJson = JSON.parse(fsReq.body);
  assert.equal(fsJson.msg_type, "text");
  assert.equal(
    fsJson.sign,
    createHmac("sha256", `${Math.floor(nowMs / 1000)}\nfeishu-sec`).update("").digest("base64")
  );

  // 4. DingTalk official msgtype + query sign
  const dtReq = buildChannelRequest(
    "dingtalk",
    { url: "https://oapi.dingtalk.com/robot/send?access_token=tok123", token: "SECsecret" },
    payload,
    { nowMs }
  );
  const dtUrl = new URL(dtReq.url);
  assert.equal(dtUrl.searchParams.get("timestamp"), String(nowMs));
  assert.equal(
    dtUrl.searchParams.get("sign"),
    createHmac("sha256", "SECsecret").update(`${nowMs}\nSECsecret`).digest("base64")
  );
  assert.equal(JSON.parse(dtReq.body).msgtype, "text");

  // 5. Bark JSON /push keeping device_key out of URL
  const barkReq = buildChannelRequest("bark", { token: "BarkDeviceKey999" }, payload, { nowMs });
  assert.equal(barkReq.url, "https://api.day.app/push");
  assert.equal(barkReq.url.includes("BarkDeviceKey999"), false);
  assert.equal(JSON.parse(barkReq.body).device_key, "BarkDeviceKey999");

  // 6. ntfy JSON root publish supporting Chinese UTF-8 titles without header errors
  const ntfyReq = buildChannelRequest(
    "ntfy",
    { target: "agy-alerts", token: "tk_secret123" },
    payload,
    { nowMs }
  );
  assert.equal(ntfyReq.url, "https://ntfy.sh");
  assert.equal(ntfyReq.headers.Authorization, "Bearer tk_secret123");
  const ntfyBody = JSON.parse(ntfyReq.body);
  assert.equal(ntfyBody.topic, "agy-alerts");
  assert.match(ntfyBody.title, /会话疑似卡死/);
  assert.equal(REMOTE_NOTIFY_CHANNELS.length, 6);
});

test("Stage2-3: SSRF & HTTPS-only boundary, redirect:'error', cooldown, burst cap, and 3-failure circuit breaker", async () => {
  // 1. SSRF & non-HTTPS rejections
  const badUrls = [
    "http://hooks.example.com/alert",
    "file:///etc/passwd",
    "https://user:pass@hooks.example.com/alert",
    "https://127.0.0.1/hook",
    "https://10.0.0.5/hook",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/hook",
    "https://[::ffff:127.0.0.1]/hook",
    "https://localhost/hook",
    "https://service.internal/hook"
  ];
  for (const u of badUrls) {
    await assert.rejects(() => validateRemoteNotifyUrl(u), `Must reject unsafe URL: ${u}`);
  }
  // DNS rebinding to private IP must be blocked
  await assert.rejects(
    () =>
      validateRemoteNotifyUrl("https://rebind.example.com/hook", {
        lookupFn: async () => [{ address: "192.168.1.50", family: 4 }]
      }),
    /Blocked SSRF DNS resolution/
  );

  // 2. Cooldown + 10m burst cap + redirect:'error' + timeout + circuit breaker
  let clock = 1_700_000_000_000;
  let fetchCalls = [];
  let fetchMode = "ok";
  const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const dispatcher = createRemoteAlertDispatcher({
    nowFn: () => clock,
    lookupFn: publicLookup,
    fetchFn: async (url, init) => {
      fetchCalls.push({ url, init });
      if (fetchMode === "ok") {
        return { ok: true, status: 200, body: { cancel: async () => {} } };
      }
      if (fetchMode === "http500") {
        return { ok: false, status: 500, body: { cancel: async () => {} } };
      }
      const err = new Error("The operation was aborted due to timeout");
      err.name = "TimeoutError";
      throw err;
    }
  });

  const cfg = {
    enabled: true,
    configured: true,
    channel: "webhook",
    url: "https://hooks.example.com/alert",
    token: "",
    target: "",
    events: [...REMOTE_NOTIFY_EVENTS],
    cooldownSec: 300,
    timeoutMs: 2000
  };

  // First alert succeeds & enforces redirect:'error' + AbortSignal
  const r1 = await dispatcher.send({ eventType: "stall", conversationId: "c1", metrics: { silentSec: 150 } }, { config: cfg });
  assert.equal(r1.ok, true);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].init.redirect, "error");
  assert.ok(fetchCalls[0].init.signal instanceof AbortSignal);

  // Same conv within 300s -> cooldown drop
  clock += 30_000;
  const r2 = await dispatcher.send({ eventType: "stall", conversationId: "c1", metrics: { silentSec: 180 } }, { config: cfg });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, "cooldown");
  assert.equal(fetchCalls.length, 1);

  // 5 more distinct conversations hit global burst cap (total 6 in 10m); 7th drops
  for (let i = 2; i <= 6; i++) {
    const r = await dispatcher.send({ eventType: "stall", conversationId: `c${i}` }, { config: cfg });
    assert.equal(r.ok, true);
  }
  const rBurst = await dispatcher.send({ eventType: "stall", conversationId: "c7" }, { config: cfg });
  assert.equal(rBurst.ok, false);
  assert.equal(rBurst.reason, "burst_limit");

  // Advance >10m to clear burst window; trigger 3 failures -> opens circuit breaker
  clock += 11 * 60 * 1000;
  fetchMode = "http500";
  const f1 = await dispatcher.send({ eventType: "stall", conversationId: "f1" }, { config: cfg });
  assert.equal(f1.ok, false);
  fetchMode = "timeout";
  const f2 = await dispatcher.send({ eventType: "stall", conversationId: "f2" }, { config: cfg });
  assert.equal(f2.reason, "timeout");
  const f3 = await dispatcher.send({ eventType: "stall", conversationId: "f3" }, { config: cfg });
  assert.equal(f3.circuit.state, "open");

  const callsBeforeOpen = fetchCalls.length;
  const blockedByCircuit = await dispatcher.send({ eventType: "stall", conversationId: "f4" }, { config: cfg });
  assert.equal(blockedByCircuit.reason, "circuit_open");
  assert.equal(fetchCalls.length, callsBeforeOpen, "Open circuit must not perform outbound fetch");

  // Advance past 60s backoff -> half-open probe succeeds and closes circuit
  clock += 65_000;
  fetchMode = "ok";
  const probe = await dispatcher.send({ eventType: "stall", conversationId: "f5" }, { config: cfg });
  assert.equal(probe.ok, true);
  assert.equal(probe.circuit.state, "closed");
  assert.equal(probe.circuit.consecutiveFailures, 0);
});

test("Stage2-4: Watchdog triggers stall, watermark_critical & keepalive_exhausted remote alerts even when desktop notify is OFF", async () => {
  const tmp = makeTmpDir("agy-v111-wd-rn-");
  const dbPath = path.join(tmp, "context.db");
  const store = new ContextModeStore({ dbPath });
  const received = [];
  let nowWall = 1_700_000_000_000;
  let monoNs = 1_000_000_000n;

  try {
    const cfg = {
      stallWatchdog: true,
      watchdogDesktopNotify: false,
      ttlDesktopNotify: false,
      watermarkDesktopNotify: false,
      watchdogLlmLowSec: 60,
      watchdogLlmMidSec: 60,
      watchdogLlmHighSec: 60,
      watchdogPollMs: 5000,
      ttlNotifyLeadSec: 60,
      ttlNotifyMinTokens: 50000,
      ttlKeepalive: true,
      ttlKeepaliveMaxCount: 1,
      cacheTtlSec: 300,
      remoteNotifyEnabled: true,
      remoteNotifyChannel: "webhook",
      remoteNotifyUrl: "https://hooks.example.com/alert",
      remoteNotifyEvents: [...REMOTE_NOTIFY_EVENTS]
    };

    const monitor = new WatchdogMonitor({
      getStore: () => store,
      getConfig: () => cfg,
      nowFn: () => nowWall,
      monoNsFn: () => monoNs,
      keepaliveSendFn: async () => ({ ok: true }),
      remoteNotifyFn: async (evt) => {
        received.push(evt);
        return { ok: true, channel: "webhook" };
      }
    });

    // 1. Stall + watermark_critical lease
    writeWatchdogLease(store, {
      conversationId: "conv-stall-1",
      rootSessionId: "conv-stall-1",
      cwd: path.join(tmp, "proj-a"),
      workspaceLabel: "proj-a",
      convTitle: "Fix payment retry",
      phase: WATCHDOG_PHASES.LLM_INFLIGHT,
      contextTokens: 180000,
      windowTokens: 200000,
      watermark: "critical",
      startedTs: nowWall - 120_000,
      phaseChangedTs: nowWall - 120_000,
      updatedTs: nowWall - 120_000,
      lastHeartbeatTs: nowWall - 120_000
    });

    // 2. Idle lease with auto-keepalive exhausted and 30s remaining TTL
    writeWatchdogLease(store, {
      conversationId: "conv-ka-1",
      rootSessionId: "conv-ka-1",
      cwd: path.join(tmp, "proj-b"),
      workspaceLabel: "proj-b",
      convTitle: "Long refactor",
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      contextTokens: 90000,
      windowTokens: 200000,
      idleAnchorTs: nowWall - 270_000,
      cacheOriginTs: nowWall - 270_000,
      phaseChangedTs: nowWall - 270_000,
      updatedTs: nowWall - 270_000,
      lastHeartbeatTs: nowWall - 270_000
    });
    store.setTtlKeepaliveState("conv-ka-1", {
      enabled: true,
      maxCount: 1,
      usedCount: 1,
      lastIdleAnchorTs: nowWall - 600_000,
      updatedTs: nowWall - 270_000
    });

    monitor.tick();
    await new Promise((r) => setTimeout(r, 20));

    const kinds = new Set(received.map((r) => r.eventType));
    assert.ok(kinds.has("stall"), `Expected stall remote alert, got: ${[...kinds].join(",")}`);
    assert.ok(kinds.has("watermark_critical"), `Expected watermark_critical remote alert, got: ${[...kinds].join(",")}`);
    assert.ok(kinds.has("keepalive_exhausted"), `Expected keepalive_exhausted remote alert, got: ${[...kinds].join(",")}`);
    assert.equal(monitor.notificationCount, 0, "Desktop notifications remained OFF");
    assert.equal(monitor.watermarkNotificationCount, 0, "Desktop watermark remained OFF");
    assert.equal(monitor.ttlNotificationCount, 0, "Desktop TTL remained OFF");
    assert.ok(monitor.remoteNotificationCount >= 3);

    const status = monitor.getStatus({ refresh: false });
    assert.equal(status.remoteNotify.enabled, true);
    assert.equal(status.remoteNotify.hasUrl, true);
    assert.equal(status.remoteNotify.url, undefined, "getStatus must only expose masked remoteNotify projection");
  } finally {
    store.close();
    rmSafe(tmp);
  }
});

test("Stage2-5: Sidecar /api/remote-notify security, secret masking, safety_monitor alert, SidecarApp POST-only, CSP & EN/ZH i18n parity", async () => {
  const tmp = makeTmpDir("agy-v111-sidecar-rn-");
  const dbPath = path.join(tmp, "context.db");
  const cfgPath = path.join(tmp, "config.json");
  fs.writeFileSync(cfgPath, "{}", "utf8");

  const prevDb = process.env.AGY_DART_DB_PATH;
  const prevCfg = process.env.AGY_DART_CONFIG_PATH;
  process.env.AGY_DART_DB_PATH = dbPath;
  process.env.AGY_DART_CONFIG_PATH = cfgPath;
  resetConfigCache();
  closeRuntimeStore();
  resetSidecarSafetyAuditCache();

  const csrfToken = "test-csrf-token-stage2";
  const outboundCalls = [];
  const srv = createStandaloneServer({
    csrfToken,
    watchdogOptions: {
      remoteLookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
      remoteFetchFn: async (url, init) => {
        outboundCalls.push({ url, init });
        return { ok: true, status: 200, body: { cancel: async () => {} } };
      }
    }
  });

  try {
    await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = srv.address().port;

    // 1. HTML entry keeps exact strict CSP (`connect-src 'self'`) and contains remote notify UI
    const htmlRes = await httpRequestJson(port, "/", { method: "GET" });
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers["content-security-policy"], /connect-src 'self'/);
    assert.ok(htmlRes.text.includes('id="remote-notify-details"'));
    assert.ok(htmlRes.text.includes('id="rn-test-btn"'));

    // 2. Method & CSRF guards on /api/remote-notify
    const getBlocked = await httpRequestJson(port, "/api/remote-notify", { method: "GET" });
    assert.equal(getBlocked.status, 405);
    const noCsrf = await httpRequestJson(port, "/api/remote-notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: { action: "get" }
    });
    assert.equal(noCsrf.status, 403);

    const authHeaders = {
      "Content-Type": "application/json",
      "X-Agy-Dart-Token": csrfToken
    };

    // 3. Reject non-HTTPS & SSRF URLs on save
    const httpBad = await httpRequestJson(port, "/api/remote-notify", {
      headers: authHeaders,
      body: { action: "save", enabled: true, channel: "webhook", url: "http://example.com/hook" }
    });
    assert.equal(httpBad.status, 400);
    const ssrfBad = await httpRequestJson(port, "/api/remote-notify", {
      headers: authHeaders,
      body: { action: "save", enabled: true, channel: "webhook", url: "https://127.0.0.1/hook" }
    });
    assert.equal(ssrfBad.status, 400);

    // 4. Save valid HTTPS webhook + secret -> response masks secrets (never echoes raw token/query)
    const rawSecret = "whsec_super_secret_token_987654";
    const saveOk = await httpRequestJson(port, "/api/remote-notify", {
      headers: authHeaders,
      body: {
        action: "save",
        enabled: true,
        channel: "webhook",
        url: "https://hooks.example.com/alert?token=querysecret123",
        token: rawSecret,
        events: ["stall", "safety_monitor", "watermark_critical", "keepalive_exhausted"],
        cooldownSec: 180
      }
    });
    assert.equal(saveOk.status, 200);
    assert.equal(saveOk.json.ok, true);
    assert.equal(saveOk.json.remoteNotify.enabled, true);
    assert.equal(saveOk.json.remoteNotify.hasToken, true);
    assert.equal(saveOk.json.remoteNotify.hasUrl, true);
    assert.equal(saveOk.text.includes(rawSecret), false, "Response must NEVER echo raw secret token");
    assert.equal(saveOk.text.includes("querysecret123"), false, "Response must NEVER echo query secret");

    // 5. Subsequent save with omitted/blank token preserves saved token
    const saveKeep = await httpRequestJson(port, "/api/remote-notify", {
      headers: authHeaders,
      body: { action: "save", cooldownSec: 240 }
    });
    assert.equal(saveKeep.status, 200);
    assert.equal(saveKeep.json.remoteNotify.hasToken, true);
    assert.equal(saveKeep.json.remoteNotify.cooldownSec, 240);

    // 6. Send test notification via /api/remote-notify
    const testRes = await httpRequestJson(port, "/api/remote-notify", {
      headers: authHeaders,
      body: { action: "test" }
    });
    assert.equal(testRes.status, 200);
    assert.equal(testRes.json.ok, true);
    assert.equal(testRes.json.channel, "webhook");
    assert.equal(testRes.json.statusCode, 200);
    assert.equal(outboundCalls.length, 1);
    const sentPayload = JSON.parse(outboundCalls[0].init.body);
    assert.equal(sentPayload.event, "test");

    // 7. SidecarApp mode registers POST-only /api/remote-notify
    const registered = [];
    const fakeApp = {
      config: {},
      api(route, handler, method) {
        registered.push({ route, method, handler });
      }
    };
    registerSidecarRoutes(fakeApp);
    const rnRoute = registered.find((r) => r.route === "/api/remote-notify");
    assert.ok(rnRoute, "SidecarApp must register /api/remote-notify");
    assert.equal(rnRoute.method, "POST", "SidecarApp /api/remote-notify must be POST-only");

    // 8. Clear token works cleanly
    const clearRes = await httpRequestJson(port, "/api/remote-notify", {
      headers: authHeaders,
      body: { action: "save", clearToken: true }
    });
    assert.equal(clearRes.status, 200);
    assert.equal(clearRes.json.remoteNotify.hasToken, false);

    // 9. Strict EN/ZH i18n key parity for all new rn* keys
    const i18nSrc = fs.readFileSync(path.join(ROOT, "sidecars", "dashboard", "ui", "i18n.js"), "utf8");
    const i18nObj = new Function(`${i18nSrc}; return I18N;`)();
    const enKeys = Object.keys(i18nObj.en).sort();
    const zhKeys = Object.keys(i18nObj.zh).sort();
    assert.deepEqual(enKeys, zhKeys, "I18N.en and I18N.zh must have exact key parity");
    assert.ok(enKeys.includes("rnDetailsTitle") && enKeys.includes("rnTestBtn"));
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    closeRuntimeStore();
    resetSidecarSafetyAuditCache();
    if (prevDb === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDb;
    if (prevCfg === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevCfg;
    resetConfigCache();
    rmSafe(tmp);
  }
});

test("Stage2-6: Safety Monitor 429 avalanche triggers remote safety_monitor push independently of desktop notify", async () => {
  const tmp = makeTmpDir("agy-v111-safety-rn-");
  const dbPath = path.join(tmp, "context.db");
  const cfgPath = path.join(tmp, "config.json");
  const logPath = path.join(tmp, "Antigravity.log");
  const statePath = path.join(tmp, "safety-state.json");

  const nowMs = Date.now();
  const tsDate = new Date(nowMs - 60_000);
  const pad2 = (n) => String(n).padStart(2, "0");
  const mmdd = `${pad2(tsDate.getMonth() + 1)}${pad2(tsDate.getDate())}`;
  const hhmmss = `${pad2(tsDate.getHours())}:${pad2(tsDate.getMinutes())}:${pad2(tsDate.getSeconds())}.${String(tsDate.getMilliseconds() * 1000).padStart(6, "0")}`;
  const ts = `${mmdd} ${hhmmss}`;
  const logLines = [
    `ERROR: logging before google.Init: I${ts}   1001 llm_monitor.go:712] LLM Monitor sir_flash_lite: Calling LLM (model: MODEL_TIER_FLASH_LITE)`,
    `ERROR: logging before google.Init: E${ts}   1001 llm_monitor.go:720] LLM Monitor sir_flash_lite: HTTP 429 RESOURCE_EXHAUSTED`,
    `ERROR: logging before google.Init: W${ts}   1001 runner.go:612] parent sir_flash_lite failed, running it anyway`,
    `ERROR: logging before google.Init: I${ts}   1002 llm_monitor.go:349] LLM Monitor severe_internal_risks_agy: Starting evaluation`,
    `ERROR: logging before google.Init: I${ts}   1002 llm_monitor.go:636] LLM Monitor severe_internal_risks_agy: Trajectory formatted, length: 295400`,
    `ERROR: logging before google.Init: I${ts}   1002 llm_monitor.go:712] LLM Monitor severe_internal_risks_agy: Calling LLM (model: gemini-4-hydrogen-sonar)`,
    `ERROR: logging before google.Init: I${ts}   1002 llm_monitor.go:785] LLM Monitor severe_internal_risks_agy: Evaluation complete. Triggered: false, Severity: 0, Confidence: 0`
  ];
  fs.writeFileSync(logPath, `${logLines.join("\n")}\n`, "utf8");
  fs.utimesSync(logPath, nowMs / 1000, nowMs / 1000);
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({
      safetyAudit: true,
      safetyDesktopNotify: false,
      safetyLogPaths: [logPath],
      safetyStatePath: statePath,
      remoteNotifyEnabled: true,
      remoteNotifyChannel: "webhook",
      remoteNotifyUrl: "https://hooks.example.com/safety",
      remoteNotifyEvents: ["safety_monitor"]
    }),
    "utf8"
  );

  const prevDb = process.env.AGY_DART_DB_PATH;
  const prevCfg = process.env.AGY_DART_CONFIG_PATH;
  process.env.AGY_DART_DB_PATH = dbPath;
  process.env.AGY_DART_CONFIG_PATH = cfgPath;
  resetConfigCache();
  closeRuntimeStore();
  resetSidecarSafetyAuditCache();

  const remoteEvents = [];
  const csrfToken = "safety-rn-csrf";
  const srv = createStandaloneServer({
    csrfToken,
    watchdogOptions: {
      remoteNotifyFn: async (evt) => {
        remoteEvents.push(evt);
        return { ok: true, channel: "webhook" };
      }
    },
    safetyAuditOptions: {
      logPaths: [logPath],
      statePath,
      disableDefaultDiscovery: true,
      disableDesktopNotify: true
    }
  });

  try {
    await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = srv.address().port;
    const res = await httpRequestJson(port, "/api/safety-audit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Agy-Dart-Token": csrfToken
      },
      body: { forceRefresh: true }
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.status, "429_avalanche");
    assert.equal(res.json.desktopNotify.notifiedNow, false, "Desktop safety alert must remain OFF");
    assert.equal(res.json.remoteNotifiedNow, true, "Remote safety_monitor alert must trigger");
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(remoteEvents.some((e) => e.eventType === "safety_monitor"));
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    closeRuntimeStore();
    resetSidecarSafetyAuditCache();
    if (prevDb === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDb;
    if (prevCfg === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevCfg;
    resetConfigCache();
    rmSafe(tmp);
  }
});

test("Stage2-7: Audit regressions — HTTP 200 channel errors, cross-channel secret isolation, path/target masking, subpaths, half-open lock & env fallback", async () => {
  const tmp = makeTmpDir("agy-v111-s2-audit-");
  const dbPath = path.join(tmp, "context.db");
  const cfgPath = path.join(tmp, "config.json");
  const store = new ContextModeStore({ dbPath });
  const prevCfgEnv = process.env.AGY_DART_CONFIG_PATH;

  try {
    // 1. H7: HTTP 200 application-level failures in Feishu, DingTalk, Telegram, Bark fail & trip circuit
    const cases = [
      {
        channel: "feishu",
        cfg: { enabled: true, configured: true, channel: "feishu", url: "https://open.feishu.cn/open-apis/bot/v2/hook/secret-hook-uuid", token: "", target: "", events: ["stall"], cooldownSec: 30, timeoutMs: 3000 },
        body: JSON.stringify({ code: 19021, msg: "sign match fail https://open.feishu.cn/open-apis/bot/v2/hook/secret-hook-uuid" })
      },
      {
        channel: "dingtalk",
        cfg: { enabled: true, configured: true, channel: "dingtalk", url: "https://oapi.dingtalk.com/robot/send?access_token=dingsecret", token: "", target: "", events: ["stall"], cooldownSec: 30, timeoutMs: 3000 },
        body: JSON.stringify({ errcode: 310000, errmsg: "keywords not in content" })
      },
      {
        channel: "telegram",
        cfg: { enabled: true, configured: true, channel: "telegram", url: "", token: "123456:ABCDEF_GHIJKL_1234567890", target: "-100123456789", events: ["stall"], cooldownSec: 30, timeoutMs: 3000 },
        body: JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: chat not found" })
      },
      {
        channel: "bark",
        cfg: { enabled: true, configured: true, channel: "bark", url: "", token: "BarkSecretKey999", target: "", events: ["stall"], cooldownSec: 30, timeoutMs: 3000 },
        body: JSON.stringify({ code: 400, message: "device key invalid" })
      }
    ];
    for (const tc of cases) {
      const disp = createRemoteAlertDispatcher({
        lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
        fetchFn: async () => ({ ok: true, status: 200, text: async () => tc.body })
      });
      const r = await disp.send({ eventType: "stall", conversationId: `c-${tc.channel}` }, { config: tc.cfg });
      assert.equal(r.ok, false, `${tc.channel} HTTP 200 app error must fail`);
      assert.equal(r.reason, "channel_error");
      assert.equal(r.circuit.consecutiveFailures, 1);
      assert.equal(r.error.includes("secret-hook-uuid"), false, "Error must redact secret webhook path");
    }

    // 2. H8: Switching channels wipes previous channel url/token/target (prevents Telegram -> ntfy & Feishu -> Bark leaks)
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        remoteNotifyEnabled: true,
        remoteNotifyChannel: "feishu",
        remoteNotifyUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/cfg-feishu-secret",
        remoteNotifyToken: "cfg-feishu-token",
        remoteNotifyTarget: "secret-ntfy-target-xyz"
      }),
      "utf8"
    );
    process.env.AGY_DART_CONFIG_PATH = cfgPath;
    resetConfigCache();

    // M7: remoteNotifyTarget masked in formatEffectiveConfigLines & ctx_doctor, maskUrlPreview hides path segments
    const snap = getConfigSnapshot({ configPath: cfgPath, env: {} });
    const cfgLines = formatEffectiveConfigLines(snap).join("\n");
    assert.equal(cfgLines.includes("secret-ntfy-target-xyz"), false, "formatEffectiveConfigLines must mask remoteNotifyTarget");
    const tools = createTools({
      store,
      getCwd: () => tmp,
      getWorkspaceState: () => ({ cwd: tmp, confirmed: true, located: true }),
      getSessionId: () => "conv-rn-mask"
    });
    const doc = await tools.ctx_doctor({ cwd: tmp });
    assert.equal(JSON.stringify(doc).includes("secret-ntfy-target-xyz"), false, "ctx_doctor must mask remoteNotifyTarget");

    const maskedFeishu = maskRemoteNotifyConfigForUi(resolveRemoteNotifyConfig(store));
    assert.equal(maskedFeishu.urlPreview, "https://open.feishu.cn/***");

    // Save Telegram, then switch to ntfy -> telegram token & feishu url must NOT leak!
    const tgSave = saveRemoteNotifyConfigToStore(store, {
      enabled: true,
      channel: "telegram",
      token: "998877:TELEGRAM_BOT_SECRET_TOKEN_XYZ",
      target: "-10099887766"
    });
    assert.equal(tgSave.ok, true);
    const ntfySave = saveRemoteNotifyConfigToStore(store, {
      channel: "ntfy",
      target: "ops-alerts"
    });
    assert.equal(ntfySave.ok, true);
    assert.equal(ntfySave.config.token, "", "Switching Telegram -> ntfy must clear saved Telegram bot token");
    assert.equal(ntfySave.config.url, "", "Switching to ntfy must not inherit Feishu URL from config.json");
    const ntfyReq = buildChannelRequest("ntfy", ntfySave.config, buildSanitizedRemoteAlertPayload({ eventType: "test" }));
    assert.equal(ntfyReq.headers.Authorization, undefined, "ntfy must not send Telegram token as Bearer auth");

    // Switch to Bark with custom reverse-proxy subpath -> M11 subpath preserved!
    const barkSave = saveRemoteNotifyConfigToStore(store, {
      channel: "bark",
      url: "https://ops.example.com/bark/",
      token: "BarkDeviceKey888"
    });
    assert.equal(barkSave.ok, true);
    const barkReq = buildChannelRequest("bark", barkSave.config, buildSanitizedRemoteAlertPayload({ eventType: "test" }));
    assert.equal(barkReq.url, "https://ops.example.com/bark/push");
    const ntfySubReq = buildChannelRequest(
      "ntfy",
      { url: "https://ops.example.com/ntfy/", target: "alerts", token: "" },
      buildSanitizedRemoteAlertPayload({ eventType: "test" })
    );
    assert.equal(ntfySubReq.url, "https://ops.example.com/ntfy");

    // 3. M9: Half-open single-probe concurrency lock + pre-validation errors do NOT eat cooldown/burst + DNS failure records failure
    let clock = 5_000_000;
    let releaseProbe;
    const probeGate = new Promise((r) => {
      releaseProbe = r;
    });
    let failCount = 0;
    const disp = createRemoteAlertDispatcher({
      nowFn: () => clock,
      lookupFn: async (host) => {
        if (host === "dnsfail.example.com") {
          const e = new Error("DNS lookup failed");
          e.code = "ENOTFOUND";
          throw e;
        }
        return [{ address: "93.184.216.34", family: 4 }];
      },
      fetchFn: async () => {
        failCount += 1;
        if (failCount === 4) {
          await probeGate;
        }
        return { ok: false, status: 503, body: { cancel: async () => {} } };
      }
    });
    const wbCfg = {
      enabled: true,
      configured: true,
      channel: "webhook",
      url: "https://hooks.example.com/a",
      token: "",
      target: "",
      events: ["stall"],
      cooldownSec: 300,
      timeoutMs: 3000
    };
    // SSRF block must NOT consume cooldown for c-ssrf
    const ssrfRes = await disp.send(
      { eventType: "stall", conversationId: "c-ssrf" },
      { config: { ...wbCfg, url: "https://127.0.0.1/bad" }, nowMs: clock }
    );
    assert.equal(ssrfRes.reason, "ssrf_or_protocol_blocked");
    // DNS lookup failure classifies as dns_error and increments circuit failures (1)
    const dnsRes = await disp.send(
      { eventType: "stall", conversationId: "c-dns" },
      { config: { ...wbCfg, url: "https://dnsfail.example.com/hook" }, nowMs: clock }
    );
    assert.equal(dnsRes.reason, "dns_error");
    assert.equal(dnsRes.circuit.consecutiveFailures, 1);
    disp.resetCircuit();

    // Open circuit with 3 HTTP 503 failures
    for (let i = 0; i < 3; i++) {
      await disp.send({ eventType: "stall", conversationId: `c-open-${i}` }, { config: wbCfg, nowMs: clock });
    }
    assert.equal(disp.getCircuitStatus(clock).state, "open");
    // Advance past 60s backoff -> start 2 concurrent probes; second must be rejected as circuit_half_open_busy
    clock += 65_000;
    const p1 = disp.send({ eventType: "stall", conversationId: "c-ho-1" }, { config: wbCfg, nowMs: clock });
    await new Promise((r) => setTimeout(r, 15));
    const p2 = await disp.send({ eventType: "stall", conversationId: "c-ho-2" }, { config: wbCfg, nowMs: clock });
    assert.equal(p2.skipped, true);
    assert.equal(p2.reason, "circuit_half_open_busy");
    releaseProbe();
    const r1 = await p1;
    assert.equal(r1.ok, false);
    assert.equal(r1.circuit.consecutiveFailures, 4, "Half-open failure must increment once (not double-jump to 5)");

    // 4. M12: Empty AGY_DART_REMOTE_NOTIFY_EVENTS="" falls back to default 4 events & envLocked covers events/cooldown
    assert.equal(parseRemoteNotifyEvents(""), undefined);
    const emptyEvSnap = getConfigSnapshot({ configPath: path.join(tmp, "none.json"), env: { AGY_DART_REMOTE_NOTIFY_EVENTS: "" } });
    assert.deepEqual(emptyEvSnap.values.remoteNotifyEvents, [...REMOTE_NOTIFY_EVENTS]);
    const evLockedCfg = resolveRemoteNotifyConfig(store, {
      env: { AGY_DART_CONFIG_PATH: path.join(tmp, "none.json"), AGY_DART_REMOTE_NOTIFY_COOLDOWN_SEC: "90" }
    });
    assert.equal(evLockedCfg.envLocked, true);
  } finally {
    store.close();
    if (prevCfgEnv === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevCfgEnv;
    resetConfigCache();
    rmSafe(tmp);
  }
});

test("Stage2-8: Fixed-interval long-TTL keepalive_exhausted, headless background safety_monitor poll, accurate cooldown remoteNotifiedNow & UI draft/envLocked checks", async () => {
  const tmp = makeTmpDir("agy-v111-s2-ui-");
  const dbPath = path.join(tmp, "context.db");
  const cfgPath = path.join(tmp, "config.json");
  const logPath = path.join(tmp, "Antigravity.log");
  const statePath = path.join(tmp, "safety-state.json");

  // 1. M10: Fixed-interval 4min keepalive + 10min TTL (idleSec=560 > fixedMaxWindowSec=360, remSec=40 <= 60) still fires keepalive_exhausted
  const wdStore = new ContextModeStore({ dbPath: path.join(tmp, "wd.db") });
  const wdReceived = [];
  let nowWall = 1_700_000_000_000;
  try {
    const wdCfg = {
      stallWatchdog: false,
      watchdogDesktopNotify: false,
      ttlDesktopNotify: false,
      watermarkDesktopNotify: false,
      ttlNotifyLeadSec: 60,
      ttlKeepalive: true,
      ttlKeepaliveMaxCount: 1,
      ttlKeepaliveIntervalSec: 240,
      cacheTtlSec: 600,
      remoteNotifyEnabled: true,
      remoteNotifyChannel: "webhook",
      remoteNotifyUrl: "https://hooks.example.com/ka",
      remoteNotifyEvents: ["keepalive_exhausted"]
    };
    const mon = new WatchdogMonitor({
      getStore: () => wdStore,
      getConfig: () => wdCfg,
      nowFn: () => nowWall,
      remoteNotifyFn: async (evt) => {
        wdReceived.push(evt);
        return { ok: true, channel: "webhook" };
      }
    });
    writeWatchdogLease(wdStore, {
      conversationId: "conv-fixed-longttl",
      rootSessionId: "conv-fixed-longttl",
      cwd: path.join(tmp, "proj-ka"),
      phase: WATCHDOG_PHASES.IDLE,
      subphase: "stopped",
      contextTokens: 90000,
      windowTokens: 200000,
      idleAnchorTs: nowWall - 560_000,
      cacheOriginTs: nowWall - 560_000,
      phaseChangedTs: nowWall - 560_000,
      updatedTs: nowWall - 560_000,
      lastHeartbeatTs: nowWall - 560_000
    });
    wdStore.setTtlKeepaliveState("conv-fixed-longttl", {
      enabled: true,
      maxCount: 1,
      usedCount: 1,
      intervalSec: 240,
      isCustomOverride: true,
      lastIdleAnchorTs: nowWall - 800_000,
      updatedTs: nowWall - 320_000
    });
    mon.tick();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(
      wdReceived.some((e) => e.eventType === "keepalive_exhausted" && e.conversationId === "conv-fixed-longttl"),
      "Fixed-interval keepalive + long TTL must still trigger keepalive_exhausted"
    );
  } finally {
    wdStore.close();
  }

  // 2. M8: Headless background safety_monitor poll fires WITHOUT any UI HTTP request, and cooldown makes remoteNotifiedNow=false
  const nowMs = Date.now();
  const tsDate = new Date(nowMs - 60_000);
  const pad2 = (n) => String(n).padStart(2, "0");
  const ts = `${pad2(tsDate.getMonth() + 1)}${pad2(tsDate.getDate())} ${pad2(tsDate.getHours())}:${pad2(tsDate.getMinutes())}:${pad2(tsDate.getSeconds())}.000000`;
  fs.writeFileSync(
    logPath,
    [
      `ERROR: logging before google.Init: I${ts}   1001 llm_monitor.go:712] LLM Monitor sir_flash_lite: Calling LLM (model: MODEL_TIER_FLASH_LITE)`,
      `ERROR: logging before google.Init: E${ts}   1001 llm_monitor.go:720] LLM Monitor sir_flash_lite: HTTP 429 RESOURCE_EXHAUSTED`,
      `ERROR: logging before google.Init: W${ts}   1001 runner.go:612] parent sir_flash_lite failed, running it anyway`,
      `ERROR: logging before google.Init: I${ts}   1002 llm_monitor.go:349] LLM Monitor severe_internal_risks_agy: Starting evaluation`,
      `ERROR: logging before google.Init: I${ts}   1002 llm_monitor.go:636] LLM Monitor severe_internal_risks_agy: Trajectory formatted, length: 295400`,
      `ERROR: logging before google.Init: I${ts}   1002 llm_monitor.go:712] LLM Monitor severe_internal_risks_agy: Calling LLM (model: gemini-4-hydrogen-sonar)`,
      `ERROR: logging before google.Init: I${ts}   1002 llm_monitor.go:785] LLM Monitor severe_internal_risks_agy: Evaluation complete. Triggered: false, Severity: 0, Confidence: 0`
    ].join("\n") + "\n",
    "utf8"
  );
  fs.utimesSync(logPath, nowMs / 1000, nowMs / 1000);
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({
      safetyAudit: true,
      safetyDesktopNotify: false,
      safetyLogPaths: [logPath],
      safetyStatePath: statePath,
      remoteNotifyEnabled: true,
      remoteNotifyChannel: "webhook",
      remoteNotifyUrl: "https://hooks.example.com/headless-safety",
      remoteNotifyEvents: ["safety_monitor"],
      remoteNotifyCooldownSec: 300
    }),
    "utf8"
  );

  const prevDb = process.env.AGY_DART_DB_PATH;
  const prevCfg = process.env.AGY_DART_CONFIG_PATH;
  process.env.AGY_DART_DB_PATH = dbPath;
  process.env.AGY_DART_CONFIG_PATH = cfgPath;
  resetConfigCache();
  closeRuntimeStore();
  resetSidecarSafetyAuditCache();

  const outbound = [];
  const csrfToken = "headless-safety-csrf";
  const srv = createStandaloneServer({
    csrfToken,
    safetyRemotePollMs: 40,
    watchdogOptions: {
      remoteLookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
      remoteFetchFn: async (url, init) => {
        outbound.push({ url, init });
        return { ok: true, status: 200, body: { cancel: async () => {} } };
      }
    },
    safetyAuditOptions: {
      logPaths: [logPath],
      statePath,
      disableDefaultDiscovery: true,
      disableDesktopNotify: true
    }
  });

  try {
    await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = srv.address().port;
    // Wait for headless background timer without calling any HTTP endpoint
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(outbound.length, 1, "Headless background safety_monitor poll must fire alert without UI open");

    // Subsequent forced /api/safety-audit inside 300s cooldown must report remoteNotifiedNow=false
    const res2 = await httpRequestJson(port, "/api/safety-audit", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Agy-Dart-Token": csrfToken },
      body: { forceRefresh: true }
    });
    assert.equal(res2.status, 200);
    assert.equal(res2.json.status, "429_avalanche");
    assert.equal(res2.json.remoteNotifiedNow, false, "Cooldown-suppressed safety alert must report remoteNotifiedNow=false");

    // 3. Static HTML / CSS / i18n checks for UI fixes (rn-url-clear-btn, data-i18n on rn-status-pill, rnEnvLockedNotice)
    const html = fs.readFileSync(path.join(ROOT, "sidecars", "dashboard", "index.html"), "utf8");
    assert.ok(html.includes('id="rn-status-pill" class="meta-tag" data-i18n="rnStatusOff"'));
    assert.ok(html.includes('id="rn-url-clear-btn"'));
    const css = fs.readFileSync(path.join(ROOT, "sidecars", "dashboard", "ui", "styles.css"), "utf8");
    assert.match(css, /\.rn-summary\s*\{[^}]*flex-wrap:\s*wrap/);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    closeRuntimeStore();
    resetSidecarSafetyAuditCache();
    if (prevDb === undefined) delete process.env.AGY_DART_DB_PATH;
    else process.env.AGY_DART_DB_PATH = prevDb;
    if (prevCfg === undefined) delete process.env.AGY_DART_CONFIG_PATH;
    else process.env.AGY_DART_CONFIG_PATH = prevCfg;
    resetConfigCache();
    rmSafe(tmp);
  }
});
