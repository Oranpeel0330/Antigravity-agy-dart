import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runTargets } from "../scripts/targets/index.mjs";
import { deepEqualYaml, parseYamlBlock, specs as dshSpecs } from "../scripts/targets/dsh.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(__dirname, "..");

function makeDshHome(t, profile = "desktop") {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dsh-yaml-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const profileDir = path.join(home, ".dsh", "profiles", profile);
  fs.mkdirSync(profileDir, { recursive: true });
  return { home, profileDir, patchFile: path.join(profileDir, "cordis.patch.yml") };
}

function yamlSingle(v) {
  return "'" + String(v).replaceAll("'", "''") + "'";
}

function yamlDouble(v) {
  return JSON.stringify(String(v));
}

function getManagedPaths(home) {
  const runtime = path.join(home, ".agy-dart", "dsh-runtime");
  return {
    node: process.execPath,
    fast: path.join(runtime, "fast", "mcp-server.mjs"),
    context: path.join(runtime, "context", "server.js"),
    native: path.join(runtime, "dsh", "plugin.mjs")
  };
}

test("v1.16.1 Issue #14: exact DSH host re-serialization (spaced flow args + blank line before end marker) passes doctor, reinstall, and uninstall", async (t) => {
  const { home, patchFile } = makeDshHome(t);
  const originalPatch = [
    "# existing user desktop entries",
    "- id: computer-use-cua-driver-native",
    "  disabled: false",
    ""
  ].join("\n");
  fs.writeFileSync(patchFile, originalPatch, "utf8");

  await runTargets(SRC, ["install", "--target", "dsh", "--profile", "desktop"], home);
  const installed = fs.readFileSync(patchFile, "utf8");

  // Simulate exact DSH 0.2.2-rc.5 host re-serialization on plugin reload:
  // `args: ['...']` -> `args: [ '...' ]` and blank line before `# <<< agy-dart <<<`
  const reserialized = installed
    .replace(/args: \['([^']+)'\]/g, "args: [ '$1' ]")
    .replace("\n# <<< agy-dart <<<\n", "\n\n# <<< agy-dart <<<\n");
  assert.notEqual(reserialized, installed);
  fs.writeFileSync(patchFile, reserialized, "utf8");

  await runTargets(SRC, ["doctor", "--target", "dsh", "--profile", "desktop"], home);
  await runTargets(SRC, ["install", "--target", "dsh", "--profile", "desktop"], home);
  const reinstalled = fs.readFileSync(patchFile, "utf8");
  assert.ok(reinstalled.startsWith(originalPatch), "existing user entries must stay intact after reinstall");
  assert.ok(reinstalled.includes("args: ['"), "reinstall should rewrite canonical installer rendering");

  // Re-serialize again and verify uninstall cleanly restores original user entries
  const reserializedAgain = reinstalled
    .replace(/args: \['([^']+)'\]/g, "args: [ '$1' ]")
    .replace("\n# <<< agy-dart <<<\n", "\n\n# <<< agy-dart <<<\n");
  fs.writeFileSync(patchFile, reserializedAgain, "utf8");
  await runTargets(SRC, ["uninstall", "--target", "dsh", "--profile", "desktop"], home);
  assert.equal(fs.readFileSync(patchFile, "utf8"), originalPatch);

  // Also verify empty `[]\n` file restores to `[]\n` after host re-serialization + uninstall
  const emptyDoc = "[]\n";
  fs.writeFileSync(patchFile, emptyDoc, "utf8");
  await runTargets(SRC, ["install", "--target", "dsh", "--profile", "desktop"], home);
  const emptyInstalled = fs.readFileSync(patchFile, "utf8");
  const emptyReserialized = emptyInstalled
    .replace(/args: \['([^']+)'\]/g, "args: [ '$1' ]")
    .replace("\n# <<< agy-dart <<<\n", "\n\n# <<< agy-dart <<<\n");
  fs.writeFileSync(patchFile, emptyReserialized, "utf8");
  await runTargets(SRC, ["doctor", "--target", "dsh", "--profile", "desktop"], home);
  await runTargets(SRC, ["uninstall", "--target", "dsh", "--profile", "desktop"], home);
  assert.equal(fs.readFileSync(patchFile, "utf8"), emptyDoc);
});

test("v1.16.1 Issue #14: semantic YAML matching accepts diverse YAML 1.2 serializer styles (and cross-checks PyYAML when installed)", async (t) => {
  const { home, patchFile } = makeDshHome(t);
  fs.writeFileSync(patchFile, "[]\n", "utf8");
  await runTargets(SRC, ["install", "--target", "dsh", "--profile", "desktop"], home);
  const p = getManagedPaths(home);

  const variants = [
    {
      name: "block-sequence args + 2-space indentless sequences + reordered mapping keys",
      doc: [
        "# >>> agy-dart >>>",
        "",
        "- insert:",
        "  - config:",
        "      toolCallTimeoutMs: 180000",
        "      args:",
        `      - ${yamlSingle(p.fast)}`,
        `      command: ${yamlDouble(p.node)}`,
        "      transport: \"stdio\"",
        "      serverName: 'agy_dart_fast'",
        "    name: \"@deepseek-ai/dsh-mcp-client\"",
        "    id: 'mcp-agy-dart-fast'",
        "  - name: '@deepseek-ai/dsh-mcp-client'",
        "    id: mcp-agy-dart-context",
        "    config:",
        "      args:",
        `        - ${yamlDouble(p.context)}`,
        "      toolCallTimeoutMs: 310000",
        "      transport: stdio",
        `      command: ${yamlSingle(p.node)}`,
        "      serverName: agy_dart_context",
        "  - name: " + yamlDouble(p.native),
        "    id: agy-dart-native",
        "",
        "  # <<< agy-dart <<<",
        ""
      ].join("\r\n")
    },
    {
      name: "flow mappings + multiline flow sequences with trailing comma + plain unquoted Windows/POSIX paths",
      doc: [
        "  # >>> agy-dart >>>  ",
        "- {",
        "    insert: [",
        "      {",
        "        'id': 'mcp-agy-dart-fast',",
        "        \"name\": \"@deepseek-ai/dsh-mcp-client\",",
        "        config: {",
        "          serverName: agy_dart_fast,",
        "          transport: stdio,",
        `          command: ${p.node},`,
        "          args: [",
        `            ${p.fast},`,
        "          ],",
        "          toolCallTimeoutMs: 180000,",
        "        }",
        "      },",
        "      {",
        "        id: mcp-agy-dart-context,",
        "        name: '@deepseek-ai/dsh-mcp-client',",
        "        config: {",
        "          serverName: agy_dart_context,",
        "          transport: stdio,",
        `          command: ${yamlDouble(p.node)},`,
        `          args: [ ${yamlSingle(p.context)} ],`,
        "          toolCallTimeoutMs: 310000",
        "        }",
        "      },",
        "      { id: agy-dart-native, name: " + yamlDouble(p.native) + " }",
        "    ]",
        "  }",
        "# <<< agy-dart <<<"
      ].join("\n")
    },
    {
      name: "non-compact block sequences + double-quoted backslash-newline continuation + block scalar strip",
      doc: (() => {
        const splitAt = Math.max(1, Math.floor(p.fast.length / 2));
        const fastPart1 = JSON.stringify(p.fast.slice(0, splitAt)).slice(0, -1);
        const fastPart2 = JSON.stringify(p.fast.slice(splitAt)).slice(1);
        return [
          "# >>> agy-dart >>>",
          "-",
          "  insert:",
          "    -",
          "      id: mcp-agy-dart-fast",
          "      name: '@deepseek-ai/dsh-mcp-client'",
          "      config:",
          "        serverName: agy_dart_fast",
          "        transport: stdio",
          "        command: |-",
          `          ${p.node}`,
          "        args:",
          `          - ${fastPart1}\\`,
          `            ${fastPart2}`,
          "        toolCallTimeoutMs: 180000",
          "    - id: mcp-agy-dart-context",
          "      name: '@deepseek-ai/dsh-mcp-client'",
          "      config:",
          "        serverName: agy_dart_context",
          "        transport: stdio",
          `        command: ${yamlSingle(p.node)}`,
          `        args: [ ${yamlSingle(p.context)} ]`,
          "        toolCallTimeoutMs: 310000",
          "    - id: agy-dart-native",
          `      name: ${yamlSingle(p.native)}`,
          "# <<< agy-dart <<<",
          ""
        ].join("\n");
      })()
    }
  ];

  // Probe optional Python PyYAML for cross-checking semantic equivalence
  const pyCheck = spawnSync("python", ["-c", "import yaml"], { encoding: "utf8", windowsHide: true });
  const hasPyYaml = pyCheck.status === 0;

  for (const variant of variants) {
    fs.writeFileSync(patchFile, variant.doc, "utf8");
    await runTargets(SRC, ["doctor", "--target", "dsh", "--profile", "desktop"], home);
    await runTargets(SRC, ["install", "--target", "dsh", "--profile", "desktop"], home);

    if (hasPyYaml) {
      const startLineEnd = variant.doc.indexOf("\n") + 1;
      const endLineStart = variant.doc.lastIndexOf("# <<< agy-dart <<<");
      const body = variant.doc.slice(startLineEnd, variant.doc.lastIndexOf("\n", endLineStart) + 1);
      const pyRes = spawnSync(
        "python",
        ["-c", "import sys, json, yaml; print(json.dumps(yaml.safe_load(sys.stdin.read())))"],
        { input: body, encoding: "utf8", windowsHide: true }
      );
      assert.equal(pyRes.status, 0, `PyYAML failed on ${variant.name}: ${pyRes.stderr}`);
      const pyParsed = JSON.parse(pyRes.stdout);
      const jsParsed = parseYamlBlock(body);
      assert.equal(
        deepEqualYaml(jsParsed, pyParsed),
        true,
        `parseYamlBlock diverged from PyYAML on ${variant.name}`
      );
    }
  }

  // Test paths with apostrophes (`O'Brien`), `#` (`C#Dev`), spaces, and multiline folded quotes directly via dshSpecs
  const specialRuntime = path.join("C:\\Users\\O'Brien\\C#Dev App\\.agy-dart\\runtime");
  const specialExec = "C:\\Program Files\\Node's #1\\node.exe";
  const [spec] = dshSpecs(home, SRC, specialRuntime, { profile: "desktop", mcpOnly: false, action: "doctor" });
  const specialYaml = [
    "# >>> agy-dart >>>",
    "- insert:",
    "    - id: mcp-agy-dart-fast",
    "      name: '@deepseek-ai/dsh-mcp-client'",
    "      config:",
    "        serverName: agy_dart_fast",
    "        transport: stdio",
    "        command: 'C:\\Program",
    "          Files\\Node''s #1\\node.exe'",
    `        args: [ ${path.join(specialRuntime, "fast", "mcp-server.mjs")} ]`,
    "        toolCallTimeoutMs: 180000",
    "    - id: mcp-agy-dart-context",
    "      name: '@deepseek-ai/dsh-mcp-client'",
    "      config:",
    "        serverName: agy_dart_context",
    "        transport: stdio",
    `        command: ${yamlDouble(specialExec)}`,
    `        args: [ ${yamlSingle(path.join(specialRuntime, "context", "server.js"))} ]`,
    "        toolCallTimeoutMs: 310000",
    "    - id: agy-dart-native",
    `      name: ${yamlDouble(path.join(specialRuntime, "dsh", "plugin.mjs"))}`,
    "",
    "# <<< agy-dart <<<",
    ""
  ].join("\n");
  assert.equal(spec.remove(specialYaml, { executable: specialExec, mcpOnly: false }), "");

  // Also test --mcp-only mode with host re-serialization
  await runTargets(SRC, ["uninstall", "--target", "dsh", "--profile", "desktop"], home);
  fs.writeFileSync(patchFile, "[]\n", "utf8");
  await runTargets(SRC, ["install", "--target", "dsh", "--profile", "desktop", "--mcp-only"], home);
  const mcpOnlyInstalled = fs.readFileSync(patchFile, "utf8");
  const mcpOnlyReserialized = mcpOnlyInstalled
    .replace(/args: \['([^']+)'\]/g, "args: [ '$1' ]")
    .replace("\n# <<< agy-dart <<<\n", "\n\n# <<< agy-dart <<<\n");
  fs.writeFileSync(patchFile, mcpOnlyReserialized, "utf8");
  await runTargets(SRC, ["doctor", "--target", "dsh", "--profile", "desktop", "--mcp-only"], home);
  await runTargets(SRC, ["install", "--target", "dsh", "--profile", "desktop", "--mcp-only"], home);
  await runTargets(SRC, ["uninstall", "--target", "dsh", "--profile", "desktop"], home);
  assert.equal(fs.readFileSync(patchFile, "utf8"), "[]\n");
});

test("v1.16.1 Issue #14: strict safety invariants reject semantic changes, comments, duplicate keys, tabs, anchors, and corrupted markers without touching file", async (t) => {
  const { home, patchFile } = makeDshHome(t);
  fs.writeFileSync(patchFile, "- id: user-plugin\n  disabled: false\n", "utf8");
  await runTargets(SRC, ["install", "--target", "dsh", "--profile", "desktop"], home);
  const canonical = fs.readFileSync(patchFile, "utf8");

  const hostileCases = [
    {
      name: "modified toolCallTimeoutMs number",
      mutate: (s) => s.replace("toolCallTimeoutMs: 180000", "toolCallTimeoutMs: 180001")
    },
    {
      name: "stringified toolCallTimeoutMs ('180000' vs 180000)",
      mutate: (s) => s.replace("toolCallTimeoutMs: 180000", "toolCallTimeoutMs: '180000'")
    },
    {
      name: "modified args path",
      mutate: (s) => s.replace("mcp-server.mjs", "mcp-server-tampered.mjs")
    },
    {
      name: "extra mapping key (disabled: true)",
      mutate: (s) => s.replace("      name: '@deepseek-ai/dsh-mcp-client'", "      disabled: true\n      name: '@deepseek-ai/dsh-mcp-client'")
    },
    {
      name: "extra plugin entry inside - insert:",
      mutate: (s) => s.replace("# <<< agy-dart <<<", "    - id: user-extra\n      name: custom\n# <<< agy-dart <<<")
    },
    {
      name: "user comment line inside managed block",
      mutate: (s) => s.replace("toolCallTimeoutMs: 180000", "toolCallTimeoutMs: 180000\n        # keep this timeout high")
    },
    {
      name: "inline comment inside managed block",
      mutate: (s) => s.replace("toolCallTimeoutMs: 180000", "toolCallTimeoutMs: 180000 # user note")
    },
    {
      name: "commented-out agy-dart-native inside managed block",
      mutate: (s) => s.replace("    - id: agy-dart-native", "    # - id: agy-dart-native")
    },
    {
      name: "duplicate mapping key",
      mutate: (s) => s.replace("transport: stdio", "transport: stdio\n        transport: stdio")
    },
    {
      name: "tab indentation",
      mutate: (s) => s.replace("        transport: stdio", "\t\ttransport: stdio")
    },
    {
      name: "YAML anchor / tag injection",
      mutate: (s) => s.replace("transport: stdio", "transport: &t stdio")
    },
    {
      name: "YAML document marker inside managed block",
      mutate: (s) => s.replace("- insert:", "---\n- insert:")
    },
    {
      name: "trailing text on start marker line",
      mutate: (s) => s.replace("# >>> agy-dart >>>", "# >>> agy-dart >>> extra")
    },
    {
      name: "trailing text on end marker line",
      mutate: (s) => s.replace("# <<< agy-dart <<<", "# <<< agy-dart <<< extra")
    },
    {
      name: "malformed YAML inside managed block",
      mutate: (s) => s.replace("args: ['", "args: ['unterminated")
    },
    {
      name: "wrong mcpOnly variant (native entry deleted while full install recorded)",
      mutate: (s) => s.replace(/\n {4}- id: agy-dart-native\n {6}name: '[^']+'/, "")
    }
  ];

  for (const hc of hostileCases) {
    const mutated = hc.mutate(canonical);
    assert.notEqual(mutated, canonical, `Case '${hc.name}' did not mutate canonical doc`);
    fs.writeFileSync(patchFile, mutated, "utf8");
    await assert.rejects(
      () => runTargets(SRC, ["install", "--target", "dsh", "--profile", "desktop"], home),
      /Conflicting agy-dart DSH patch block/,
      `Expected conflict rejection for: ${hc.name}`
    );
    assert.equal(
      fs.readFileSync(patchFile, "utf8"),
      mutated,
      `Conflict on '${hc.name}' must NOT modify cordis.patch.yml`
    );
  }
});
