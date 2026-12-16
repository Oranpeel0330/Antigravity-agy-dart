import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dashboardInstance, inspectDashboardRuntime, PANEL_ENTRY } from "../sidecars/dashboard/runtime-discovery.mjs";

const INSTALL = fileURLToPath(new URL("../scripts/install.mjs", import.meta.url));
function sandbox(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agy-i40-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }));
  return home;
}

async function listen(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return server.address().port;
}

test("#40 install + doctor: independent service on port 0, plain/JSON compatibility and process exit", async (t) => {
  const home = sandbox(t);
  const target = path.join(home, "plugin");
  const env = {
    SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec,
    PATH: [path.dirname(process.execPath), ...(process.env.SystemRoot ? [path.join(process.env.SystemRoot, "System32")] : [])].join(path.delimiter),
    HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, TEMP: home, TMP: home, TMPDIR: home,
    AGY_DART_TEST_DISABLE_DEFAULT_BRAIN_ROOTS: "1", AGY_DART_DISABLE_COMPILE_CACHE: "1",
    AGY_DART_AGY_BIN: path.join(home, "nonexistent"), AGY_DART_DB_PATH: path.join(home, "test.db"),
    AGY_DART_CONFIG_PATH: path.join(home, "test.json"), SIDECAR_FORCE_HTTP: "1", PORT: "0"
  };
  const cli = (cmd, ...args) => execFileSync(process.execPath, [INSTALL, cmd, "--target", target, ...args], {
    cwd: home, env, windowsHide: true, encoding: "utf8", timeout: 30000
  });
  const installed = cli("install", "--no-sync-hosts");
  assert.match(installed, /Sidecar live\s+: not detected/);
  assert.match(installed, /Aux Pane.*agy-dart Context/);
  assert.ok(installed.includes(PANEL_ENTRY));
  assert.match(installed, /"islandAutoLaunch": true/);

  const child = spawn(process.execPath, [path.join(target, "sidecars/dashboard/server.mjs")], {
    env, cwd: home, windowsHide: true, stdio: ["ignore", "pipe", "pipe"]
  });
  const closed = once(child, "close");
  try {
    const port = await new Promise((resolve, reject) => {
      let output = "";
      const timer = setTimeout(() => reject(new Error("Dashboard startup timeout")), 15000);
      child.stdout.on("data", (chunk) => {
        output += chunk;
        const match = output.match(/standalone server listening at http:\/\/127\.0\.0\.1:(\d+)\r?\n/);
        if (match) { clearTimeout(timer); resolve(Number(match[1])); }
      });
      child.once("exit", () => { clearTimeout(timer); reject(new Error("Unexpected dashboard exit")); });
    });
    const url = `http://127.0.0.1:${port}/`;
    const json = JSON.parse(cli("doctor", "--json"));
    assert.equal(json.ok, true);
    assert.equal(json.sidecar, true);
    assert.deepEqual(json.sidecarRuntime, { status: "running", instances: [{ mode: "standalone", port, url }] });
    const plain = cli("doctor");
    assert.match(plain, /Sidecar UI\s+: OK/);
    assert.ok(plain.includes(`running (standalone, port ${port}) ${url}`));
    assert.equal((await inspectDashboardRuntime(home, home)).status, "not_detected");
    const response = await fetch(url);
    assert.equal(response.status, 200);
    await response.body.cancel();
    assert.equal((await fetch(url + "api/stats")).status, 403);
  } finally {
    child.kill();
    await closed;
  }
  assert.deepEqual(await inspectDashboardRuntime(target, home), { status: "not_detected", instances: [] });
});

test("#40 hosted and standalone instances: do not expose host tokens, mix target directories or trust port reuse", async (t) => {
  const home = sandbox(t);
  const hosted = dashboardInstance("hosted");
  const standalone = dashboardInstance("standalone");
  const requests = [];
  const serve = (instance) => listen(t, (req, res) => {
    requests.push(req.url);
    res.writeHead(200, instance.headers(req.url));
    res.end("not part of doctor output");
  });
  const one = await serve(hosted);
  const two = await serve(standalone);
  const releaseOne = hosted.register(home, one, home);
  const releaseTwo = standalone.register(home, two, home);
  const stale = dashboardInstance("standalone").register(home, one, home);
  try {
    const runtime = await inspectDashboardRuntime(home, home);
    assert.equal(runtime.status, "running");
    assert.deepEqual(runtime.instances.sort((a, b) => a.mode.localeCompare(b.mode)), [
      { mode: "hosted", port: one, url: PANEL_ENTRY },
      { mode: "standalone", port: two, url: `http://127.0.0.1:${two}/` }
    ]);
    assert.deepEqual(requests, ["/ui/favicon.svg", "/ui/favicon.svg"]);
    releaseTwo();
    releaseOne();
    assert.deepEqual(await inspectDashboardRuntime(home, home), { status: "unverified", instances: [] });
  } finally {
    releaseOne();
    releaseTwo();
    stale();
  }
});

test("#40 discovery: no redirects, bounded hung probes and no crash on an unavailable registry", async (t) => {
  const home = sandbox(t);
  const instance = dashboardInstance("standalone");
  const requests = [];
  const port = await listen(t, (req, res) => {
    requests.push(req.url);
    res.writeHead(302, { ...instance.headers(req.url), Location: "/other" }).end();
  });
  const hung = await listen(t, () => {});
  const release = instance.register(home, port, home);
  const releaseHung = dashboardInstance("standalone").register(home, hung, home);
  try {
    assert.deepEqual(await inspectDashboardRuntime(home, home), { status: "unverified", instances: [] });
    assert.deepEqual(requests, ["/ui/favicon.svg"]);
    const file = path.join(home, "file");
    fs.writeFileSync(file, "");
    assert.equal(instance.register(home, port, file), undefined);
    assert.notEqual((await inspectDashboardRuntime(home, file)).status, "running");
  } finally {
    release();
    releaseHung();
  }
});

test("#40: a dashboard started by the CLI is identifiable separately from the installed plugin", async (t) => {
  const home = sandbox(t);
  const target = path.join(home, "installed");
  fs.mkdirSync(target);
  const standalone = dashboardInstance("standalone");
  const port = await listen(t, (req, res) => res.writeHead(200, standalone.headers(req.url)).end());
  const release = standalone.register(home, port, home);
  try {
    assert.deepEqual((await inspectDashboardRuntime(target, home)).instances, []);
    assert.deepEqual((await inspectDashboardRuntime(target, home, home)).instances, [
      { mode: "standalone", port, source: "cli", url: `http://127.0.0.1:${port}/` }
    ]);
    assert.equal((await inspectDashboardRuntime(home, home, home)).instances.length, 1);
  } finally {
    release();
  }
});
