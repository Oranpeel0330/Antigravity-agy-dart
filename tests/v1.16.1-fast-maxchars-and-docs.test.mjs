import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { auditPrefixBudget } from "../scripts/prefix-budget.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const FAST_SERVER = path.join(ROOT, "fast", "mcp-server.mjs");

function createMcpClient(scriptPath, extraEnv = {}) {
  const child = spawn(process.execPath, [scriptPath], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    env: { ...process.env, ...extraEnv }
  });
  let buf = "";
  let nextId = 1;
  const pending = new Map();
  child.stdout.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const msg = JSON.parse(trimmed);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        entry.resolve({ msg, rawBytes: Buffer.byteLength(trimmed, "utf8") });
      }
    }
  });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d.toString("utf8")));

  function request(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP timeout waiting for ${method} (id=${id}). stderr=${stderr}`));
      }, 15000);
      pending.set(id, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        }
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  function close() {
    return new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      const killTimer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch {}
      }, 3000);
      killTimer.unref();
      child.once("close", () => {
        clearTimeout(killTimer);
        resolve();
      });
      child.stdin.end();
    });
  }

  return { request, close, getStderr: () => stderr };
}

test("v1.16.1 Issue #12: agy-dart_fast schemas drop maximum, unify minimum: 1, and soft-clamp oversized/undersized/NaN maxChars within 8.8 KB wire cap", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-v1161-maxchars-"));
  const bigContent = Array.from(
    { length: 220 },
    (_, i) => `export const markerLine_${i} = "MATCH_TOKEN_${String(i).padStart(3, "0")}_${"x".repeat(60)}";`
  ).join("\n") + "\n";
  fs.writeFileSync(path.join(tmpDir, "big.js"), bigContent, "utf8");
  fs.writeFileSync(path.join(tmpDir, "edit-target.js"), "export const answer = 1;\n", "utf8");
  fs.writeFileSync(
    path.join(tmpDir, "noisy.cjs"),
    `for (let i = 0; i < 300; i++) console.log("CHECK_LINE_" + i + "_" + "y".repeat(60));\n`,
    "utf8"
  );

  const client = createMcpClient(FAST_SERVER, {
    AGY_DART_DISABLE_COMPILE_CACHE: "1",
    AGY_DART_DB_PATH: path.join(tmpDir, "fast.db"),
    AGY_DART_CONFIG_PATH: path.join(tmpDir, "config.json")
  });
  try {

  await client.request("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "v1.16.1-maxchars-test", version: "1.0" }
  });

  // 1. Schema verification: no maximum, minimum === 1, documented caps, and NO host toolSummary in required
  const listRes = await client.request("tools/list", {});
  const byName = new Map(listRes.msg.result.tools.map((tool) => [tool.name, tool]));
  for (const [toolName, propName, capMarker] of [
    ["batch_search", "maxChars", "maxChars<=8800"],
    ["apply_edits", "maxVerifyChars", "maxVerifyChars<=7500"],
    ["read_slices", "maxChars", "maxChars<=8800"],
    ["run_checks", "maxChars", "maxChars<=8800"]
  ]) {
    const tool = byName.get(toolName);
    assert.ok(tool, `Missing tool ${toolName}`);
    const prop = tool.inputSchema.properties[propName];
    assert.deepEqual(prop, { type: "integer", minimum: 1 }, `${toolName}.${propName} schema mismatch`);
    assert.ok(tool.description.includes(capMarker), `${toolName} description missing ${capMarker}`);
    assert.equal(
      (tool.inputSchema.required || []).includes("toolSummary"),
      false,
      `${toolName} must not declare host-injected toolSummary in inputSchema.required`
    );
  }

  // 2. batch_search: oversized (30000), undersized (200), and non-numeric ("nan" -> default 8500, NOT 500)
  for (const maxChars of [30000, 25000, 12000, 200]) {
    const res = await client.request("tools/call", {
      name: "batch_search",
      arguments: {
        cwd: tmpDir,
        maxChars,
        queries: [{ type: "text", pattern: "MATCH_TOKEN_" }]
      }
    });
    assert.equal(res.msg.error, undefined);
    assert.equal(res.msg.result.isError, false);
    assert.ok(res.rawBytes <= 8800, `batch_search(maxChars=${maxChars}) exceeded 8800 wire bytes: ${res.rawBytes}`);
    assert.ok(res.msg.result.content[0].text.includes("MATCH_TOKEN_000"));
  }
  const bsNan = await client.request("tools/call", {
    name: "batch_search",
    arguments: {
      cwd: tmpDir,
      maxChars: "nan",
      queries: [{ type: "text", pattern: "MATCH_TOKEN_" }]
    }
  });
  assert.equal(bsNan.msg.result.isError, false);
  assert.ok(bsNan.rawBytes <= 8800);
  assert.ok(
    bsNan.msg.result.content[0].text.length > 1000,
    `batch_search(maxChars="nan") should fall back to default 8500 instead of 500, got len=${bsNan.msg.result.content[0].text.length}`
  );

  // 3. read_slices: oversized (25000) and undersized positive (500 < old minimum 1000)
  for (const maxChars of [25000, 500]) {
    const res = await client.request("tools/call", {
      name: "read_slices",
      arguments: {
        cwd: tmpDir,
        maxChars,
        lineRanges: ["big.js:1-220"]
      }
    });
    assert.equal(res.msg.error, undefined);
    assert.equal(res.msg.result.isError, false);
    assert.ok(res.rawBytes <= 8800, `read_slices(maxChars=${maxChars}) exceeded 8800 wire bytes: ${res.rawBytes}`);
    assert.ok(res.msg.result.content[0].text.includes("markerLine_0"));
  }

  // 4. run_checks: oversized (30000), undersized (200), and non-numeric ("nan" -> default 8000, NOT 500)
  for (const maxChars of [30000, 200]) {
    const res = await client.request("tools/call", {
      name: "run_checks",
      arguments: {
        cwd: tmpDir,
        maxChars,
        outputMode: "full",
        commands: [{ name: "noisy", command: "node noisy.cjs" }]
      }
    });
    assert.equal(res.msg.error, undefined);
    assert.equal(res.msg.result.isError, false);
    assert.ok(res.rawBytes <= 8800, `run_checks(maxChars=${maxChars}) exceeded 8800 wire bytes: ${res.rawBytes}`);
    assert.ok(res.msg.result.content[0].text.includes("CHECK_LINE_"));
  }
  const rcNan = await client.request("tools/call", {
    name: "run_checks",
    arguments: {
      cwd: tmpDir,
      maxChars: "nan",
      outputMode: "full",
      commands: [{ name: "noisy", command: "node noisy.cjs" }]
    }
  });
  assert.equal(rcNan.msg.result.isError, false);
  assert.ok(rcNan.rawBytes <= 8800);
  assert.ok(
    rcNan.msg.result.content[0].text.length > 1000,
    `run_checks(maxChars="nan") should fall back to default 8000 instead of 500, got len=${rcNan.msg.result.content[0].text.length}`
  );

  // 5. apply_edits + verify: oversized (25000) and undersized (100) maxVerifyChars
  const aeBig = await client.request("tools/call", {
    name: "apply_edits",
    arguments: {
      cwd: tmpDir,
      maxVerifyChars: 25000,
      verify: "node noisy.cjs",
      edits: [{ path: "edit-target.js", hunks: [{ target: "answer = 1;", replacement: "answer = 2;" }] }]
    }
  });
  assert.equal(aeBig.msg.error, undefined);
  assert.equal(aeBig.msg.result.isError, false);
  assert.ok(aeBig.rawBytes <= 8800, `apply_edits(maxVerifyChars=25000) exceeded 8800 wire bytes: ${aeBig.rawBytes}`);
  assert.ok(aeBig.msg.result.content[0].text.includes("CHECK_LINE_"));

  const aeSmall = await client.request("tools/call", {
    name: "apply_edits",
    arguments: {
      cwd: tmpDir,
      maxVerifyChars: 100,
      verify: "node noisy.cjs",
      edits: [{ path: "edit-target.js", hunks: [{ target: "answer = 2;", replacement: "answer = 3;" }] }]
    }
  });
  assert.equal(aeSmall.msg.error, undefined);
  assert.equal(aeSmall.msg.result.isError, false);
  assert.ok(aeSmall.rawBytes <= 8800, `apply_edits(maxVerifyChars=100) exceeded 8800 wire bytes: ${aeSmall.rawBytes}`);
  assert.equal(client.getStderr(), "");
  } finally {
    await client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("v1.16.1 Issues #11/#12/#13: AGENTS.md, SKILL.md, and error-playbook.md document toolSummary, 8.8 KB cap, and scoped Turn budget within prefix budget", async () => {
  const agentsMd = fs.readFileSync(path.join(ROOT, "rules", "AGENTS.md"), "utf8");
  const skillMd = fs.readFileSync(path.join(ROOT, "skills", "agy-dart", "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
  const playbookMd = fs.readFileSync(path.join(ROOT, "skills", "agy-dart", "references", "error-playbook.md"), "utf8");

  // Issue #11: toolSummary documented in AGENTS.md, SKILL.md (Antigravity-scoped), and error-playbook.md
  assert.match(agentsMd, /call exposed tools \(pass `toolSummary`\)/);
  assert.match(skillMd, /In Antigravity,.*`toolSummary`.*`mcp_agy-dart_fast_\*`/);
  assert.match(skillMd, /tool-loading lazy/);
  assert.match(playbookMd, /missing property 'toolSummary'/);
  assert.match(playbookMd, /Missing `toolSummary`/);

  // Issue #12: 8.8 KB / soft-clamp documented in AGENTS.md and SKILL.md
  assert.match(agentsMd, /`agy-dart_fast` \([^)]*<=8\.8 KB/);
  assert.match(skillMd, /<=8\.8 KB.*`maxChars`.*<=8800.*`apply_edits\.maxVerifyChars`.*<=7500/);

  // Issue #13: user global rules precedence + scoped &&-shell + independent verify/review exemption
  assert.match(agentsMd, /Follow workspace and user global rules first\./);
  assert.match(agentsMd, /only for in-workspace read-only searches\/short checks/);
  assert.match(agentsMd, /external worktrees\/build-test chains/);
  assert.match(agentsMd, /except independent verify\/review/);

  // SKILL.md YAML frontmatter stays byte-for-byte unchanged and Turn-0 budgets stay within hard gates
  assert.ok(
    skillMd.startsWith(
      "---\nname: agy-dart\ndescription: Batch code work, filter logs, search indexed docs and diagnose context or cache usage.\n---\n"
    ),
    "SKILL.md YAML frontmatter must remain unchanged"
  );
  const report = await auditPrefixBudget(ROOT);
  assert.equal(report.blocks.tools.canonical, true);
  assert.ok(report.blocks.brake.tokens < 400, `rules/AGENTS.md must stay < 400 tok, got ${report.blocks.brake.tokens}`);
  assert.ok(report.blocks.tools.fast.bytes < 3100, `fast tools/list must stay < 3100 B, got ${report.blocks.tools.fast.bytes}`);
  assert.ok(report.totalTokens < 3150, `Turn-0 tokens must stay < 3150, got ${report.totalTokens}`);
});
