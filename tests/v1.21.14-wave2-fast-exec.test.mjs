import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { resetConfigCache } from "../context/lib/config.js";
import {
  buildSafeChildEnv,
  executeCode,
  hasEmbeddedProxyCredentials
} from "../context/lib/executor.js";
import { runBatchSearch } from "../fast/mcp-server.mjs";

function makeTmpDir(prefix = "agy-w2-fast-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanTmpDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  } catch {}
}

function setScopedEnv(t, overrides) {
  const prev = new Map();
  for (const [k, v] of Object.entries(overrides)) {
    prev.set(k, process.env[k]);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetConfigCache();
  t.after(() => {
    for (const [k, oldVal] of prev.entries()) {
      if (oldVal === undefined) delete process.env[k];
      else process.env[k] = oldVal;
    }
    resetConfigCache();
  });
}

test("Wave2-1: sensitiveFileGuard=deny blocks .env, private keys, and credentials in glob and fuzzy queries", async (t) => {
  const tmpDir = makeTmpDir("agy-w2-sens-");
  t.after(() => cleanTmpDir(tmpDir));

  const stateDir = path.join(tmpDir, "state");
  const wsDir = path.join(tmpDir, "ws");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(path.join(wsDir, "src"), { recursive: true });
  fs.mkdirSync(path.join(wsDir, ".ssh"), { recursive: true });

  fs.writeFileSync(path.join(wsDir, "src", "app.js"), "export const app = 1;\n", "utf8");
  fs.writeFileSync(path.join(wsDir, "src", "helper.js"), "export const helper = 2;\n", "utf8");
  fs.writeFileSync(path.join(wsDir, ".gitignore"), "node_modules/\n", "utf8");
  fs.writeFileSync(path.join(wsDir, ".env"), "SECRET_KEY=topsecret\n", "utf8");
  fs.writeFileSync(path.join(wsDir, ".env.local"), "API_TOKEN=localtoken\n", "utf8");
  fs.writeFileSync(path.join(wsDir, "credentials.json"), '{"token":"secret"}\n', "utf8");
  fs.writeFileSync(path.join(wsDir, "private.pem"), "-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----\n", "utf8");
  fs.writeFileSync(path.join(wsDir, "server.key"), "key-data\n", "utf8");
  fs.writeFileSync(path.join(wsDir, ".ssh", "id_rsa"), "ssh-key-data\n", "utf8");

  const cfgPath = path.join(stateDir, "config.json");
  const dbPath = path.join(stateDir, "context.db");
  fs.writeFileSync(cfgPath, "{}\n", "utf8");

  setScopedEnv(t, {
    AGY_DART_CONFIG_PATH: cfgPath,
    AGY_DART_DB_PATH: dbPath,
    AGY_DART_SENSITIVE_FILE_GUARD: "deny"
  });

  // 1a. glob queries must never enumerate sensitive paths (direct, wildcard, fallback, and file-target)
  const globRes = await runBatchSearch({
    cwd: wsDir,
    queries: [
      { type: "glob", pattern: ".env*" },
      { type: "glob", pattern: "**/*" },
      { type: "glob", pattern: "*.pem" },
      { type: "glob", pattern: "*.key" },
      { type: "glob", pattern: "credentials|app" },
      { type: "glob", path: ".env", pattern: "*" },
      { type: "glob", path: "private.pem", pattern: "*" }
    ]
  });
  assert.equal(globRes.isError, false, globRes.text);
  const globSections = globRes.text.split(/^## Query /m).slice(1);
  assert.equal(globSections.length, 7);
  assert.match(globSections[0], /\(no files matched\)/, `.env* must not enumerate .env files:\n${globSections[0]}`);
  assert.match(globSections[1], /src\/app\.js/, "**/* must keep ordinary files");
  assert.doesNotMatch(globSections[1], /credentials\.json|private\.pem|server\.key|\.env|id_rsa/, "**/* must filter all sensitive files");
  assert.match(globSections[2], /\(no files matched\)/);
  assert.match(globSections[3], /\(no files matched\)/);
  assert.match(globSections[4], /src\/app\.js/, "fallback glob must keep non-sensitive match");
  assert.doesNotMatch(globSections[4], /credentials\.json/, "fallback glob must filter sensitive match");
  assert.match(globSections[5], /\(no files matched\)/, "file-target glob on .env must be blocked");
  assert.match(globSections[6], /\(no files matched\)/, "file-target glob on private.pem must be blocked");

  // 1b. fuzzy queries must never enumerate sensitive paths (directory walk, hidden subdir, and file-target)
  const fuzzyRes = await runBatchSearch({
    cwd: wsDir,
    queries: [
      { type: "fuzzy", pattern: "credentials" },
      { type: "fuzzy", pattern: "private" },
      { type: "fuzzy", pattern: "server" },
      { type: "fuzzy", path: ".ssh", pattern: "id_rsa" },
      { type: "fuzzy", path: ".env", pattern: "env" },
      { type: "fuzzy", pattern: "app" }
    ]
  });
  assert.equal(fuzzyRes.isError, false, fuzzyRes.text);
  const fuzzySections = fuzzyRes.text.split(/^## Query /m).slice(1);
  assert.equal(fuzzySections.length, 6);
  assert.match(fuzzySections[0], /\(no files matched\)/, "fuzzy must not return credentials.json");
  assert.match(fuzzySections[1], /\(no files matched\)/, "fuzzy must not return private.pem");
  assert.match(fuzzySections[2], /\(no files matched\)/, "fuzzy must not return server.key");
  assert.match(fuzzySections[3], /\(no files matched\)/, "fuzzy in .ssh must not return id_rsa");
  assert.match(fuzzySections[4], /\(no files matched\)/, "file-target fuzzy on .env must be blocked");
  assert.match(fuzzySections[5], /src\/app\.js/, "fuzzy must still return ordinary files");

  // 1c. Toggling sensitiveFileGuard off -> deny must not serve stale cached .env listings
  process.env.AGY_DART_SENSITIVE_FILE_GUARD = "off";
  resetConfigCache();
  const offGlob = await runBatchSearch({ cwd: wsDir, queries: [{ type: "glob", pattern: ".env*" }] });
  assert.match(offGlob.text, /\.env/, "sensitiveFileGuard=off should allow .env* glob");

  process.env.AGY_DART_SENSITIVE_FILE_GUARD = "deny";
  resetConfigCache();
  const denyAgain = await runBatchSearch({ cwd: wsDir, queries: [{ type: "glob", pattern: ".env*" }] });
  assert.match(denyAgain.text, /\(no files matched\)/, "re-enabling deny must not leak cached off results");
});

test("Wave2-2: explicit user glob (e.g. dist/**, build/*.js) overrides default directory exclusions in rg and Node fallback", async (t) => {
  const tmpDir = makeTmpDir("agy-w2-rg-glob-");
  t.after(() => cleanTmpDir(tmpDir));

  const stateDir = path.join(tmpDir, "state");
  const wsDir = path.join(tmpDir, "ws");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(path.join(wsDir, "src"), { recursive: true });
  fs.mkdirSync(path.join(wsDir, "dist"), { recursive: true });
  fs.mkdirSync(path.join(wsDir, "build"), { recursive: true });
  fs.mkdirSync(path.join(wsDir, "node_modules", "pkg"), { recursive: true });

  fs.writeFileSync(path.join(wsDir, "src", "index.js"), "const marker = 'WAVE2_NEEDLE_SRC';\n", "utf8");
  fs.writeFileSync(path.join(wsDir, "dist", "bundle.js"), "const marker = 'WAVE2_NEEDLE_DIST';\n", "utf8");
  fs.writeFileSync(path.join(wsDir, "build", "out.js"), "const marker = 'WAVE2_NEEDLE_BUILD';\n", "utf8");
  fs.writeFileSync(path.join(wsDir, "node_modules", "pkg", "lib.js"), "const marker = 'WAVE2_NEEDLE_NM';\n", "utf8");

  setScopedEnv(t, {
    AGY_DART_CONFIG_PATH: path.join(stateDir, "config.json"),
    AGY_DART_DB_PATH: path.join(stateDir, "context.db")
  });

  for (const forceNodeFallback of [false, true]) {
    const label = forceNodeFallback ? "node" : "rg";

    // Default query without glob still excludes dist/, build/, node_modules/
    const defaultRes = await runBatchSearch(
      { cwd: wsDir, queries: [{ type: "text", pattern: "WAVE2_NEEDLE_" }] },
      { forceNodeFallback }
    );
    assert.equal(defaultRes.isError, false, defaultRes.text);
    assert.match(defaultRes.text, /WAVE2_NEEDLE_SRC/, `[${label}] default must find src`);
    assert.doesNotMatch(defaultRes.text, /WAVE2_NEEDLE_DIST|WAVE2_NEEDLE_BUILD|WAVE2_NEEDLE_NM/, `[${label}] default must exclude dist/build/node_modules`);

    // Explicit glob: "dist/**" must win over default !**/dist/** exclusion
    const distRes = await runBatchSearch(
      {
        cwd: wsDir,
        queries: [
          { type: "text", pattern: "WAVE2_NEEDLE_", glob: "dist/**" },
          { type: "text", pattern: "WAVE2_NEEDLE_", glob: "dist/**", outputMode: "files_with_matches" },
          { type: "text", pattern: "WAVE2_NEEDLE_", glob: "build/*.js" },
          { type: "text", pattern: "WAVE2_NEEDLE_", glob: "!src/index.js" }
        ]
      },
      { forceNodeFallback }
    );
    assert.equal(distRes.isError, false, distRes.text);
    const sections = distRes.text.split(/^## Query /m).slice(1);
    assert.equal(sections.length, 4);
    assert.match(sections[0], /dist\/bundle\.js/, `[${label}] glob='dist/**' must match dist/bundle.js:\n${sections[0]}`);
    assert.match(sections[0], /WAVE2_NEEDLE_DIST/);
    assert.doesNotMatch(sections[0], /WAVE2_NEEDLE_SRC|WAVE2_NEEDLE_NM/);
    assert.match(sections[1], /dist\/bundle\.js/, `[${label}] files_with_matches with glob='dist/**' must match`);
    assert.match(sections[2], /build\/out\.js/, `[${label}] glob='build/*.js' must match build/out.js`);
    assert.match(sections[2], /WAVE2_NEEDLE_BUILD/);
    assert.match(sections[3], /\(no matches\)/, `[${label}] negated user glob must still keep default dir exclusions`);
  }
});

test("Wave2-3a: hasEmbeddedProxyCredentials catches malformed token@proxy without colon and buildSafeChildEnv strips it by default while preserving execEnvAllowlist opt-in", (t) => {
  const tmpDir = makeTmpDir("agy-w2-proxy-");
  t.after(() => cleanTmpDir(tmpDir));

  const cfgPath = path.join(tmpDir, "config.json");
  fs.writeFileSync(cfgPath, "{}\n", "utf8");
  setScopedEnv(t, {
    AGY_DART_CONFIG_PATH: cfgPath,
    AGY_DART_DB_PATH: path.join(tmpDir, "context.db")
  });

  // Malformed and well-formed token@proxy without ':' must all be detected
  for (const credProxy of [
    "http://token@proxy.corp:8080",
    "token@proxy.corp:8080",
    "http://token@proxy:badport",
    "token@proxy:badport",
    "http://tok en@proxy:8080",
    "https://secret_token@proxy.internal:notaport",
    "socks5h://tok@en@127.0.0.1:invalid",
    "http://user:pass@proxy:badport"
  ]) {
    assert.equal(
      hasEmbeddedProxyCredentials(credProxy),
      true,
      `Expected hasEmbeddedProxyCredentials(${JSON.stringify(credProxy)}) === true`
    );
  }

  // Non-credentialed proxy URLs (including '@' only in path/query/fragment or empty userinfo) remain false
  for (const plainProxy of [
    "http://proxy.corp:8080",
    "https://proxy.corp:8443",
    "socks5h://127.0.0.1:1080",
    "http://proxy.corp:8080/a@b",
    "http://proxy.corp:8080?user=a@b",
    "http://proxy.corp:8080#a@b",
    "http://@proxy.corp:8080",
    "",
    "   "
  ]) {
    assert.equal(
      hasEmbeddedProxyCredentials(plainProxy),
      false,
      `Expected hasEmbeddedProxyCredentials(${JSON.stringify(plainProxy)}) === false`
    );
  }

  const baseEnv = {
    PATH: process.env.PATH || "",
    HTTP_PROXY: "http://token@proxy:badport",
    HTTPS_PROXY: "https://bearer_tok@proxy.corp:badport",
    ALL_PROXY: "token@127.0.0.1:invalid",
    NO_PROXY: "localhost"
  };

  // Default: all malformed token@proxy vars stripped
  const defaultOut = buildSafeChildEnv(baseEnv, { allowlist: [] });
  assert.equal(defaultOut.HTTP_PROXY, undefined);
  assert.equal(defaultOut.HTTPS_PROXY, undefined);
  assert.equal(defaultOut.ALL_PROXY, undefined);
  assert.equal(defaultOut.NO_PROXY, "localhost");

  // Explicit execEnvAllowlist opt-in (d3d916c contract) still permits only the explicitly opted-in proxy var
  fs.writeFileSync(cfgPath, JSON.stringify({ execEnvAllowlist: ["HTTPS_PROXY"] }), "utf8");
  resetConfigCache();
  const optedIn = buildSafeChildEnv(baseEnv);
  assert.equal(optedIn.HTTPS_PROXY, "https://bearer_tok@proxy.corp:badport");
  assert.equal(optedIn.HTTP_PROXY, undefined);
  assert.equal(optedIn.ALL_PROXY, undefined);
});

test("Wave2-3b: executor.js runPowerShellCommand propagates exact $LASTEXITCODE on inline PowerShell without args", {
  skip: process.platform !== "win32"
}, async (t) => {
  const cwd = makeTmpDir("agy-w2-exec-ps-");
  t.after(() => cleanTmpDir(cwd));

  // Inline native exit 2 via language: "powershell" -> must exit 2 (not collapse to 1)
  const psExit2 = await executeCode({
    language: "powershell",
    code: "node -e 'process.exit(2)'",
    cwd
  });
  assert.equal(psExit2.ok, false);
  assert.equal(psExit2.exitCode, 2, `Expected exitCode 2, got ${psExit2.exitCode} (stderr=${psExit2.stderr})`);

  // Default Windows shell (language: "shell") also uses runPowerShellCommand
  const shellExit4 = await executeCode({
    language: "shell",
    code: "node -e 'process.exit(4)'",
    cwd
  });
  assert.equal(shellExit4.ok, false);
  assert.equal(shellExit4.exitCode, 4);

  // Multiline native failure followed by cmdlet output must NOT collapse to exit 0
  const multilineFail = await executeCode({
    language: "powershell",
    code: "node -e 'process.exit(2)'\nWrite-Output after_line",
    cwd
  });
  assert.equal(multilineFail.ok, false);
  assert.equal(multilineFail.exitCode, 2);
  assert.match(multilineFail.stdout, /after_line/);

  // Trailing comment must not swallow exit-code epilogue
  const commentFail = await executeCode({
    language: "powershell",
    code: "node -e 'process.exit(3)' # trailing comment",
    cwd
  });
  assert.equal(commentFail.ok, false);
  assert.equal(commentFail.exitCode, 3);

  // Non-terminating cmdlet error exits 1
  const cmdletErr = await executeCode({
    language: "powershell",
    code: "Get-Item '__definitely_missing_agy_exec_item__'",
    cwd
  });
  assert.equal(cmdletErr.ok, false);
  assert.equal(cmdletErr.exitCode, 1);

  // Explicit exit 0 override and UTF-8 pass cases stay exit 0
  const explicitZero = await executeCode({
    language: "powershell",
    code: "node -e 'process.exit(2)'; exit 0",
    cwd
  });
  assert.equal(explicitZero.ok, true);
  assert.equal(explicitZero.exitCode, 0);

  const utf8Ok = await executeCode({
    language: "powershell",
    code: "Write-Output ([char]0x4E2D + 'OK')",
    cwd
  });
  assert.equal(utf8Ok.ok, true);
  assert.equal(utf8Ok.exitCode, 0);
  assert.match(utf8Ok.stdout, /中OK/);

  const emptyOk = await executeCode({
    language: "powershell",
    code: "   ",
    cwd
  });
  assert.equal(emptyOk.ok, true);
  assert.equal(emptyOk.exitCode, 0);
});
