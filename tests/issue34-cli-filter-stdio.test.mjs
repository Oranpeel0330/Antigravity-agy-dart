import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { ContextModeStore } from "../context/lib/store.js";
import { buildHandoffBrief } from "../context/lib/handoff.js";

const cli = fileURLToPath(new URL("../hooks/cli-filter.mjs", import.meta.url));
const windowsOnly = { skip: process.platform !== "win32" };

// A real detached child holds one inherited pipe until the filter returns.
// The IPC handshake avoids startup races. A deadline breaks old runners' deadlock.
const fixture = String.raw`
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const mode = process.argv[2];
const out = mode === "stdout" || mode === "brief";
const tail = "tail marker 末尾\n";

if (mode === "foreground") {
  setTimeout(() => console.log("foreground done"), 850);
} else if (process.argv[3] === "daemon") {
  process.once("disconnect", () => {
    if (mode === "brief") return setTimeout(() => process.stdout.write(tail), 50);
    const deadline = Date.now() + 5000;
    const poll = setInterval(() => {
      const released = fs.existsSync("release");
      if (released || Date.now() >= deadline) {
        clearInterval(poll);
        fs.writeFileSync(released ? "released" : "expired", "");
      }
    }, 25);
  });
  const ready = () => process.send("ready");
  if (mode === "silent" || mode === "brief") ready();
  else if (out) process.stdout.write(tail, ready);
  else if (mode === "partial") process.stderr.write("ERROR: partial", ready);
  else process.stderr.write(Buffer.concat([Buffer.from(tail + "ERROR: unfinished"), Buffer.from([0xe4, 0xb8])]), ready);
} else {
  console.log("foreground marker");
  if (mode === "stdout" || mode === "stderr" || mode === "brief") {
    console.log("x".repeat(2048));
    console.log((out ? "BUILD SUCCESSFUL " : "ERROR: compile failed ") + "诊断".repeat(80));
  }
  const child = spawn(process.execPath, [__filename, mode, "daemon"], {
    detached: true, windowsHide: true,
    stdio: ["ignore", out ? "inherit" : "ignore", out ? "ignore" : "inherit", "ipc"]
  });
  child.once("message", () => {
    if (mode === "silent") process.stdout.write("ERROR: valid-final");
    if (mode === "partial") console.log("OK");
    process.exitCode = out ? 0 : 7;
    child.disconnect();
    child.unref();
  });
}
`;

async function runFilter(t, command, exitCode, held = true) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "agy-stdio-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  fs.writeFileSync(path.join(cwd, "job.cjs"), fixture);
  fs.writeFileSync(path.join(cwd, "gradlew.bat"), "@echo off\r\nnode job.cjs stdout\r\nexit /b %ERRORLEVEL%\r\n");
  const dbPath = path.join(cwd, "context.db");
  const payload = "b:" + Buffer.from(command).toString("base64url");
  const result = spawnSync(process.execPath, [cli, "--rule", "gradle", "--b64", payload], {
    cwd, windowsHide: true, encoding: "utf8", timeout: 15_000,
    env: {
      ...process.env, HOME: cwd, USERPROFILE: cwd, TEMP: cwd, TMP: cwd, APPDATA: cwd, LOCALAPPDATA: cwd,
      AGY_DART_CONFIG_PATH: path.join(cwd, "config.json"), AGY_DART_DB_PATH: dbPath, AGY_DART_DISABLE_COMPILE_CACHE: "1"
    }
  });
  assert.ifError(result.error);
  assert.equal(result.status, exitCode, result.stderr);
  const output = result.stdout;
  if (held) {
    fs.writeFileSync(path.join(cwd, "release"), "");
    const released = path.join(cwd, "released");
    for (let i = 0; i < 100 && !fs.existsSync(released) && !fs.existsSync(path.join(cwd, "expired")); i++) await delay(25);
    assert.ok(fs.existsSync(released), "filter waited for daemon shutdown");
    assert.match(output, /foreground marker/);
    assert.match(output, /output pipe still open/);
  } else {
    assert.doesNotMatch(output, /output pipe still open/);
  }
  const store = new ContextModeStore({ dbPath });
  try {
    store.open();
    const row = store.db.prepare("SELECT session_id, last_build_json FROM session_checkpoints WHERE last_build_json IS NOT NULL").get();
    const build = JSON.parse(row.last_build_json);
    assert.equal(build.exitCode, exitCode);
    assert.equal(build.ok, exitCode === 0);
    const indexed = store.getSourceChunks(build.sourceId).map(chunk => chunk.body).join("\n");
    const brief = buildHandoffBrief({ store, sessionId: row.session_id, cwd, includeDefaultRoots: false });
    const handoff = brief.markdown.split("\n").find(line => line.includes("**Last Build**"));
    return { output, build, indexed, handoff };
  } finally {
    store.close();
  }
}

test("#34 Windows: gradlew.bat returns while a daemon still holds stdout", windowsOnly, async (t) => {
  const { output, build, indexed, handoff } = await runFilter(t, ".\\gradlew.bat help", 0);
  assert.match(output, /tail marker 末尾/);
  assert.match(indexed, /output pipe still open/);
  assert.match(indexed, /tail marker 末尾/);
  for (const text of [build.summary, handoff]) {
    assert.match(text, /later output may be missing/);
    assert.match(text, /BUILD SUCCESSFUL 诊断/);
  }
});

test("#34 Windows: inherited stderr preserves the exit code and marks incomplete output", windowsOnly, async (t) => {
  const { output, build, indexed, handoff } = await runFilter(t, "node job.cjs stderr", 7);
  assert.match(output, /tail marker 末尾/);
  assert.match(output, /partial output indexed/);
  assert.doesNotMatch(output, /full output indexed|\uFFFD/);
  assert.doesNotMatch([build.summary, build.failureExcerpt].join("\n"), /unfinished/);
  assert.match(indexed, /output pipe still open/);
  assert.match(indexed, /tail marker 末尾/);
  for (const text of [build.summary, handoff]) {
    assert.match(text, /later output may be missing/);
    assert.match(text, /ERROR: compile failed 诊断/);
  }
});

test("#34 Windows: a silent inherited stderr does not discard the last stdout line with 2>&1", windowsOnly, async (t) => {
  const { output, build } = await runFilter(t, "node job.cjs silent 2>&1", 7);
  assert.match(output, /ERROR: valid-final/);
  assert.match(build.summary, /ERROR: valid-final/);
  assert.match(build.failureExcerpt, /ERROR: valid-final/);
});

test("#34 Windows: stdout cannot complete a partial stderr diagnostic with 2>&1", windowsOnly, async (t) => {
  const { output, build } = await runFilter(t, "node job.cjs partial 2>&1", 7);
  assert.match(output, /ERROR: partial/);
  assert.match(output, /OK/);
  assert.doesNotMatch([build.summary, build.failureExcerpt].join("\n"), /partial/);
});

test("#34 Windows: a pipe that closes promptly keeps late output without a warning", windowsOnly, async (t) => {
  const { output, build, indexed, handoff } = await runFilter(t, "node job.cjs brief", 0, false);
  assert.match(output, /tail marker 末尾/);
  assert.match(indexed, /tail marker 末尾/);
  assert.doesNotMatch([build.summary, indexed, handoff].join("\n"), /output pipe still open|later output may be missing/);
});

test("#34 cli-filter waits for a running foreground command and keeps its final output", async (t) => {
  const { output } = await runFilter(t, "node job.cjs foreground", 0, false);
  assert.match(output, /foreground done/);
});
