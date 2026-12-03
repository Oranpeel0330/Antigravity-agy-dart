#!/usr/bin/env node
/**
 * agy-dart Memory Bank Audit & Concurrency-Safe Consolidation CLI (devtools).
 * Subcommands:
 *   status [--workspace <dir>] [--memory-dir <dir>] [--json]
 *   audit  [--workspace <dir>] [--memory-dir <dir>] [--stale-days N] [--dup-threshold 0.55] [--json]
 *   prune  [--workspace <dir>] [--memory-dir <dir>] [--stale-days 30] [--dry-run] [--no-fts] [--json]
 *   apply  --topic <slug> --rev <N> (--file <path> | --stdin) [--workspace <dir>] [--memory-dir <dir>] [--retire a,b] [--dry-run] [--no-fts] [--json]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { suppressSqliteExperimentalWarning } from "../hooks/compile-cache.mjs";
import { getEffectiveConfig } from "../context/lib/config.js";
import {
  applyConsolidatedMemory,
  auditMemoryBank,
  consolidateMemoryBankDeterministic,
  inspectMemoryBankStatus
} from "../context/lib/memory-bank.js";

// Node 22 emits its SQLite warning when the store's ESM dependency is linked.
suppressSqliteExperimentalWarning();
const { ContextModeStore, getDefaultDbPath } = await import("../context/lib/store.js");

function formatBytesCompact(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  if (n < 1024) return `${Math.round(n)} B`;
  return `${(n / 1024).toFixed(1)} KB`;
}

function mdCell(val, fallback = "-") {
  const s = String(val ?? "").replace(/[\r\n]+/g, " ").replace(/\|/g, "\\|").trim();
  return s || fallback;
}

export function formatMemoryAuditMarkdown(report) {
  if (!report || !report.ok) {
    return `Memory audit failed: ${report?.reason || "unknown_error"}`;
  }
  const lines = [
    "# agy-dart Memory Bank Audit",
    "",
    `- **Workspace**: \`${report.workspacePath}\``,
    `- **Memory Root**: \`${report.memoryRoot}\` (${report.exists ? "exists" : "not initialized yet"})`,
    `- **Auto Memory Bank**: ${report.enabled ? "enabled" : "disabled in config (audit still works read-only)"}`,
    `- **Needs Consolidation**: ${report.needsConsolidation ? "**YES**" : "No (healthy)"}`
  ];

  const idx = report.index;
  if (idx) {
    lines.push(
      `- **MEMORY.md**: ${idx.exists ? `rev:${idx.rev}, ${idx.lines}/${idx.maxLines} lines (${idx.linePct}%), ${formatBytesCompact(idx.bytes)}/${formatBytesCompact(idx.maxBytes)} (${idx.bytePct}%)` : "not created yet"}`
    );
  }

  lines.push("", "## Topics", "");
  if (!report.topics || report.topics.length === 0) {
    lines.push("_No topic files recorded yet._");
  } else {
    lines.push("| Topic | Rev | Entries | Size | Quota | Status |");
    lines.push("| :--- | ---: | ---: | ---: | ---: | :--- |");
    for (const t of report.topics) {
      lines.push(
        `| \`${mdCell(t.topic)}\` | ${t.rev} | ${t.entryCount} | ${formatBytesCompact(t.bytes)} | ${t.usagePct}% | ${t.needsConsolidation ? "consolidate" : "ok"} |`
      );
    }
  }

  if (report.stalePaths?.length > 0) {
    lines.push("", `## Stale Paths (${report.stalePaths.length})`, "");
    for (const item of report.stalePaths.slice(0, 20)) {
      lines.push(`- \`${item.topic}\` [${item.entryFp}]: missing \`${item.path}\``);
    }
  }

  if (report.relativeTimeHits?.length > 0) {
    lines.push("", `## Unanchored Relative Time (${report.relativeTimeHits.length})`, "");
    for (const item of report.relativeTimeHits.slice(0, 20)) {
      const dateHint = item.createdDate ? ` (created ${item.createdDate})` : "";
      lines.push(
        `- \`${item.topic}\` [${item.entryFp}]${dateHint}: terms=[${item.matchedTerms.join(", ")}] — ${item.excerpt}`
      );
    }
  }

  if (report.duplicateCandidates?.length > 0) {
    lines.push("", `## Near-Duplicate Candidates (${report.duplicateCandidates.length})`, "");
    for (const item of report.duplicateCandidates.slice(0, 15)) {
      lines.push(
        `- \`${item.topic}\` (sim=${item.similarity}): [${item.entryA.fp}] "${item.entryA.heading}" <-> [${item.entryB.fp}] "${item.entryB.heading}"`
      );
    }
  }

  if (report.datedCandidates?.length > 0) {
    lines.push("", `## Dated Milestone Candidates (${report.datedCandidates.length})`, "");
    for (const item of report.datedCandidates.slice(0, 15)) {
      lines.push(
        `- \`${item.topic}\` [${item.entryFp}] (${item.createdDate}, ${item.ageDays}d old): ${item.heading}`
      );
    }
  }

  if (report.recommendations?.length > 0) {
    lines.push("", "## Next Steps", "");
    for (const rec of report.recommendations) {
      lines.push(`- ${rec}`);
    }
    if (
      report.stalePaths?.length > 0 ||
      report.datedCandidates?.length > 0 ||
      report.duplicateCandidates?.length > 0
    ) {
      lines.push(
        "- Preview zero-LLM deterministic cleanup safely via `node bin/agy-dart.mjs memory prune --workspace . --dry-run` (omit `--dry-run` to apply)."
      );
    }
    lines.push(
      "- Read `skills/agy-dart/references/memory-consolidate-playbook.md`, then write consolidated topics safely via `node bin/agy-dart.mjs memory apply --workspace . --topic <slug> --rev <N> --file <temp_md>`."
    );
  }

  return lines.join("\n");
}

function parseCliArgs(argv) {
  const args = Array.isArray(argv) ? [...argv] : [];
  let subcmd = "audit";
  let idx = 0;
  if (args[0] && !args[0].startsWith("-")) {
    subcmd = args[0].toLowerCase();
    idx = 1;
  }

  const opts = {
    subcmd,
    workspace: process.cwd(),
    memoryDir: null,
    topic: "",
    rev: null,
    file: "",
    useStdin: false,
    retireTopics: [],
    staleDays: 30,
    dupThreshold: 0.55,
    dryRun: false,
    noFts: false,
    dbPath: "",
    asJson: false,
    help: false
  };

  const readVal = (flag, inlineVal) => {
    if (inlineVal !== undefined) {
      if (!inlineVal.trim()) {
        throw new Error(`Option '${flag}' requires a non-empty value.`);
      }
      return inlineVal;
    }
    const next = args[++idx];
    if (next === undefined || next.startsWith("-") || !next.trim()) {
      throw new Error(`Option '${flag}' requires a value.`);
    }
    return next;
  };

  for (; idx < args.length; idx++) {
    const raw = args[idx];
    if (raw === "-h" || raw === "--help") {
      opts.help = true;
      continue;
    }
    if (raw === "--json") {
      opts.asJson = true;
      continue;
    }
    if (raw === "--stdin") {
      opts.useStdin = true;
      continue;
    }
    if (raw === "--dry-run") {
      opts.dryRun = true;
      continue;
    }
    if (raw === "--no-fts") {
      opts.noFts = true;
      continue;
    }

    const eqIdx = raw.indexOf("=");
    const flag = eqIdx > 0 ? raw.slice(0, eqIdx) : raw;
    const inlineVal = eqIdx > 0 ? raw.slice(eqIdx + 1) : undefined;

    if (flag === "--workspace" || flag === "-w") {
      opts.workspace = path.resolve(readVal(flag, inlineVal));
    } else if (flag === "--memory-dir") {
      opts.memoryDir = readVal(flag, inlineVal);
    } else if (flag === "--topic") {
      opts.topic = readVal(flag, inlineVal).trim();
    } else if (flag === "--rev") {
      const parsed = Number(readVal(flag, inlineVal));
      if (!Number.isInteger(parsed) || parsed < 0) {
        throw new Error("--rev must be a non-negative integer.");
      }
      opts.rev = parsed;
    } else if (flag === "--file") {
      opts.file = path.resolve(readVal(flag, inlineVal));
    } else if (flag === "--retire") {
      const val = readVal(flag, inlineVal);
      for (const part of val.split(",")) {
        const s = part.trim();
        if (s) opts.retireTopics.push(s);
      }
    } else if (flag === "--stale-days") {
      const n = Number(readVal(flag, inlineVal));
      if (!Number.isFinite(n) || n < 1) throw new Error("--stale-days must be >= 1.");
      opts.staleDays = Math.floor(n);
    } else if (flag === "--dup-threshold") {
      const n = Number(readVal(flag, inlineVal));
      if (!Number.isFinite(n) || n <= 0 || n > 1) throw new Error("--dup-threshold must be in (0, 1].");
      opts.dupThreshold = n;
    } else if (flag === "--db") {
      opts.dbPath = path.resolve(readVal(flag, inlineVal));
    } else {
      throw new Error(`Unknown option '${raw}'. Run with --help for usage.`);
    }
  }

  return opts;
}

function printHelp() {
  console.log(
    [
      "Usage: agy-dart memory <status|audit|prune|apply> [options]",
      "",
      "Subcommands:",
      "  status [--workspace <dir>] [--memory-dir <dir>] [--json]",
      "  audit  [--workspace <dir>] [--memory-dir <dir>] [--stale-days 30] [--dup-threshold 0.55] [--json]",
      "  prune  [--workspace <dir>] [--memory-dir <dir>] [--stale-days 30] [--dry-run] [--no-fts] [--json]  (alias: auto)",
      "  apply  --topic <slug> --rev <N> (--file <md> | --stdin) [--retire s1,s2] [--workspace <dir>] [--memory-dir <dir>] [--dry-run] [--no-fts] [--json]"
    ].join("\n")
  );
}

export function runMemoryConsolidateCli(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv);
  if (opts.help) {
    printHelp();
    return { exitCode: 0 };
  }

  const cfg = getEffectiveConfig();
  const homeDir = os.homedir();

  if (opts.subcmd === "status") {
    const dbPath = opts.dbPath || cfg?.dbPath || getDefaultDbPath();
    let store = null;
    try {
      if (dbPath && fs.existsSync(dbPath)) {
        store = new ContextModeStore({ dbPath });
        store.open();
      }
      const status = inspectMemoryBankStatus(store, {
        workspaceDir: opts.workspace,
        cfg: opts.memoryDir ? { ...cfg, memoryDir: opts.memoryDir } : cfg,
        homeDir
      });
      const audit = auditMemoryBank({
        workspaceDir: opts.workspace,
        cfg,
        homeDir,
        memoryDir: opts.memoryDir
      });
      const payload = {
        ...status,
        needsConsolidation: Boolean(audit?.needsConsolidation),
        summary: audit?.summary || null
      };
      if (opts.asJson) {
        process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
      } else {
        console.log(`Memory Bank: ${payload.enabled ? "enabled" : "disabled"} | exists=${payload.exists} | topics=${payload.topicCount} | indexed=${payload.indexedSources} | needsConsolidation=${payload.needsConsolidation}`);
        if (payload.dir) console.log(`  dir: ${payload.dir}`);
      }
      return { exitCode: 0, payload };
    } finally {
      try {
        store?.close();
      } catch {}
    }
  }

  if (opts.subcmd === "audit") {
    const report = auditMemoryBank({
      workspaceDir: opts.workspace,
      cfg,
      homeDir,
      memoryDir: opts.memoryDir,
      staleDays: opts.staleDays,
      dupThreshold: opts.dupThreshold
    });
    if (opts.asJson) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(`${formatMemoryAuditMarkdown(report)}\n`);
    }
    return { exitCode: report.ok ? 0 : 1, payload: report };
  }

  if (opts.subcmd === "prune" || opts.subcmd === "auto") {
    const dbPath = opts.dbPath || cfg?.dbPath || getDefaultDbPath();
    let store = null;
    try {
      if (!opts.dryRun && !opts.noFts && dbPath) {
        store = new ContextModeStore({ dbPath });
      }
      const res = consolidateMemoryBankDeterministic({
        workspaceDir: opts.workspace,
        cfg,
        homeDir,
        memoryDir: opts.memoryDir,
        staleDays: opts.staleDays,
        dryRun: opts.dryRun,
        store,
        syncFts: !opts.noFts
      });
      if (opts.asJson) {
        process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      } else if (!res.ok) {
        console.error(`memory prune failed (${res.reason || "unknown_error"}).`);
        if (res.failedTopics?.length > 0) {
          for (const f of res.failedTopics) {
            console.error(`  ! failed '${f.topic}': ${f.reason || "write_failed"}`);
          }
        }
        if (res.indexError) {
          console.error(`  ! failed 'MEMORY.md': ${res.indexError}`);
        }
        if (res.anyWritten) {
          const appliedTopics = (res.topics || []).filter((t) => t.applied);
          if (appliedTopics.length > 0) {
            console.error(
              `  ~ partially applied ${appliedTopics.length} topic(s): ${appliedTopics.map((t) => `${t.topic} (rev:${t.rev})`).join(", ")}`
            );
          }
        }
        if (res.blockedTopics?.length > 0) {
          for (const b of res.blockedTopics) {
            console.error(
              `  ! blocked '${b.topic}' by semantic gate: ${(b.violations || []).join(", ")}`
            );
          }
        }
      } else {
        const modeLabel = res.dryRun ? "dry-run" : "applied";
        const changedTopics = (res.topics || []).filter((t) => t.changed);
        if (changedTopics.length === 0) {
          console.log(
            `Memory Bank prune (${modeLabel}): no deterministic changes needed (${formatBytesCompact(res.totalBeforeBytes)}).`
          );
        } else {
          console.log(
            `Memory Bank prune (${modeLabel}): ${changedTopics.length} topic(s), removed=${res.removedCount}, merged=${res.mergedCount}, ${formatBytesCompact(res.totalBeforeBytes)} -> ${formatBytesCompact(res.totalAfterBytes)} (saved ${formatBytesCompact(res.savedBytes)}).`
          );
          for (const t of changedTopics) {
            console.log(
              `  - ${t.topic}: ${formatBytesCompact(t.beforeBytes)} -> ${formatBytesCompact(t.afterBytes)} (${t.actions.length} action(s))`
            );
          }
        }
        if (res.blockedTopics?.length > 0) {
          for (const b of res.blockedTopics) {
            console.error(
              `  ! blocked '${b.topic}' by semantic gate: ${(b.violations || []).join(", ")}`
            );
          }
        }
      }
      return { exitCode: res.ok ? 0 : 1, payload: res };
    } finally {
      try {
        store?.close();
      } catch {}
    }
  }

  if (opts.subcmd === "apply") {
    if (!opts.topic) {
      throw new Error("memory apply requires --topic <slug>.");
    }
    if (opts.rev === null) {
      throw new Error("memory apply requires --rev <N> for optimistic CAS safety.");
    }
    if (!opts.file && !opts.useStdin) {
      throw new Error("memory apply requires either --file <path> or --stdin.");
    }
    if (opts.file && opts.useStdin) {
      throw new Error("Specify only one of --file or --stdin.");
    }

    const content = opts.useStdin
      ? fs.readFileSync(0, "utf8")
      : fs.readFileSync(opts.file, "utf8");

    const dbPath = opts.dbPath || cfg?.dbPath || getDefaultDbPath();
    let store = null;
    try {
      if (!opts.dryRun && !opts.noFts && dbPath) {
        store = new ContextModeStore({ dbPath });
      }
      const res = applyConsolidatedMemory({
        workspaceDir: opts.workspace,
        topic: opts.topic,
        content,
        expectedRev: opts.rev,
        retireTopics: opts.retireTopics,
        dryRun: opts.dryRun,
        store,
        cfg,
        homeDir,
        memoryDir: opts.memoryDir
      });
      if (opts.asJson) {
        process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      } else if (res.ok && res.dryRun) {
        const retiredList = res.plannedRetireTopics || res.retiredTopics || [];
        const retiredNote = retiredList.length ? `, retire=[${retiredList.join(", ")}]` : "";
        const redactNote = res.redactedCount > 0 ? `, redacted=${res.redactedCount}` : "";
        const revNote = `rev:${res.currentRev ?? Math.max(0, (res.rev || 1) - 1)}->${res.rev}`;
        const sizeNote =
          res.beforeBytes > 0
            ? `${formatBytesCompact(res.beforeBytes)} -> ${formatBytesCompact(res.bytes)}`
            : formatBytesCompact(res.bytes);
        const idxNote = res.indexChanged
          ? `MEMORY.md -> rev:${res.indexRev ?? "-"}`
          : `MEMORY.md unchanged (rev:${res.indexRev ?? "-"})`;
        console.log(
          `[DRY-RUN] Would apply consolidated topic '${res.topic}' (${revNote}, ${sizeNote}${redactNote}${retiredNote}); ${idxNote}. No files modified.`
        );
      } else if (res.ok) {
        const retiredNote = res.retiredTopics?.length ? `, retired=[${res.retiredTopics.join(", ")}]` : "";
        const redactNote = res.redactedCount > 0 ? `, redacted=${res.redactedCount}` : "";
        console.log(
          `Applied consolidated topic '${res.topic}' (rev:${res.rev}, ${formatBytesCompact(res.bytes)}${redactNote}${retiredNote}); MEMORY.md rev:${res.indexRev ?? "-"}.`
        );
      } else if (res.conflict) {
        console.error(
          `CAS conflict on topic '${opts.topic}': expected rev:${res.expectedRev}, actual rev:${res.actualRev}. Re-run memory audit, merge updates, and retry.`
        );
      } else {
        console.error(`memory apply failed (${res.reason || "unknown_error"}).`);
      }
      return { exitCode: res.ok ? 0 : res.conflict ? 2 : 1, payload: res };
    } finally {
      try {
        store?.close();
      } catch {}
    }
  }

  throw new Error(`Unknown memory subcommand '${opts.subcmd}'. Expected status, audit, prune, or apply.`);
}

const selfPath = path.resolve(fileURLToPath(import.meta.url));
const isDirectRun = Boolean(
  process.argv[1] &&
    (process.platform === "win32"
      ? path.resolve(process.argv[1]).toLowerCase() === selfPath.toLowerCase()
      : path.resolve(process.argv[1]) === selfPath)
);

if (isDirectRun) {
  try {
    const res = runMemoryConsolidateCli(process.argv.slice(2));
    process.exitCode = res?.exitCode ?? 0;
  } catch (err) {
    console.error(`memory-consolidate error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}
