import { stableSortObject } from "./stable-json.js";

export const FULL_SERVER_INSTRUCTIONS =
  "Workspace & context suite (<=8.8 KB UTF-8 responses, secret-redacted): use batch_search and read_slices for live codebase discovery, apply_edits and run_checks for atomic edits and concurrent verification, ctx_execute or ctx_batch to filter >16 KB logs/data locally, ctx_index + ctx_search for long docs/URLs, ctx_resume after compaction, and ctx_doctor/ctx_stats/ctx_purge for health, savings, and cleanup.";

export function resolveMcpSchemaProfile(env = process.env, argv = process.argv) {
  const raw = typeof env?.AGY_DART_SCHEMA_PROFILE === "string" ? env.AGY_DART_SCHEMA_PROFILE.trim().toLowerCase() : "";
  if (raw === "compact" || raw === "lean" || raw === "minimal") {
    return "compact";
  }
  if (raw === "full" || raw === "rich" || raw === "glama" || raw === "tdqs") {
    return "full";
  }
  if (Array.isArray(argv)) {
    if (argv.includes("--compact-schema") || argv.includes("--schema-profile=compact")) {
      return "compact";
    }
    if (
      argv.includes("--full-schema") ||
      argv.includes("--schema-profile=full") ||
      argv.includes("--unified")
    ) {
      return "full";
    }
  }
  return "compact";
}

export function isUnifiedMcpEnabled(env = process.env, argv = process.argv) {
  const raw = typeof env?.AGY_DART_UNIFIED_MCP === "string" ? env.AGY_DART_UNIFIED_MCP.trim().toLowerCase() : "";
  if (raw === "1" || raw === "true" || raw === "yes" || raw === "on") {
    return true;
  }
  return Array.isArray(argv) && argv.includes("--unified");
}

// Canonical compact Turn-0 definitions for the 8 context tools (byte-identical to historical fingerprint).
export const RAW_CONTEXT_TOOL_DEFINITIONS = Object.freeze([
  {
    name: "ctx_batch",
    description: "Run shell commands in order; index output and return preview or query hits.",
    inputSchema: {
      type: "object",
      properties: {
        commands: { type: "array", items: { type: "string" } },
        cwd: { type: "string" },
        queries: { type: "array", items: { type: "string" } }
      },
      required: ["commands"]
    }
  },
  {
    name: "ctx_doctor",
    description: "Check DB, config and runtime health.",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string" }
      }
    }
  },
  {
    name: "ctx_execute",
    description:
      "Filter large data locally; preview & index output. Give intent first; >5 lines use scratch dir (or OS temp) with file + args.",
    inputSchema: {
      type: "object",
      properties: {
        intent: { type: "string" },
        language: { type: "string", enum: ["javascript", "nodejs", "python", "shell", "powershell", "cmd"] },
        code: { type: "string" },
        file: { type: "string" },
        args: { type: "array", items: { type: "string" } },
        cwd: { type: "string" },
        sessionId: { type: "string" },
        timeoutSec: { type: "integer", minimum: 1, maximum: 300 }
      }
    }
  },
  {
    name: "ctx_index",
    description: "Index file, directory, URL or text for ctx_search.",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string" },
        path: { type: "string" },
        glob: { type: "string" },
        maxFiles: { type: "integer", minimum: 1, maximum: 500 },
        url: { type: "string" },
        content: { type: "string" },
        label: { type: "string" }
      }
    }
  },
  {
    name: "ctx_purge",
    description: "Delete indexed data by scope (default: session).",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string" },
        scope: { type: "string", enum: ["session", "worktree", "all", "stale"] },
        sessionId: { type: "string" },
        olderThanDays: { type: "integer" },
        vacuum: { type: "boolean" }
      }
    }
  },
  {
    name: "ctx_resume",
    description: "Restore post-/compact state or fetch event by seq.",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string" },
        seq: { type: "integer" },
        sessionId: { type: "string" }
      }
    }
  },
  {
    name: "ctx_search",
    description: "Search ranked snippets or expand chunk by sourceId+ord.",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string" },
        queries: { type: "array", items: { type: "string" } },
        sourceId: { type: "string" },
        ord: { type: "integer", minimum: 0 },
        contextChunks: { type: "integer", minimum: 0, maximum: 3 },
        scope: { type: "string", enum: ["session", "worktree", "all"] },
        limit: { type: "integer" },
        offset: { type: "integer" }
      }
    }
  },
  {
    name: "ctx_stats",
    description: "Report context savings (reset purges session).",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string" },
        reset: { type: "boolean" },
        sessionId: { type: "string" }
      }
    }
  }
]);

export const TOOL_ANNOTATIONS = Object.freeze({
  apply_edits: Object.freeze({
    title: "Atomic Multi-File Edits & Verification",
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false
  }),
  batch_search: Object.freeze({
    title: "Concurrent Workspace & Read-Only Git Search",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false
  }),
  read_slices: Object.freeze({
    title: "Read File Symbol Outlines & Line Ranges",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false
  }),
  run_checks: Object.freeze({
    title: "Run Concurrent Shell Verification Checks",
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true
  }),
  ctx_batch: Object.freeze({
    title: "Run Sequential Commands & Index Output",
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true
  }),
  ctx_doctor: Object.freeze({
    title: "Diagnose Database, Config & Runtime Health",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false
  }),
  ctx_execute: Object.freeze({
    title: "Filter Large Data via Local Script Execution",
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true
  }),
  ctx_index: Object.freeze({
    title: "Index Files, Directories, URLs or Text into FTS5",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true
  }),
  ctx_purge: Object.freeze({
    title: "Purge Indexed FTS5 Data by Scope",
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false
  }),
  ctx_resume: Object.freeze({
    title: "Restore Post-Compaction Checkpoint or Event",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false
  }),
  ctx_search: Object.freeze({
    title: "Search Indexed FTS5 Snippets or Expand Chunks",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false
  }),
  ctx_stats: Object.freeze({
    title: "Report Context Savings & Feature ROI",
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false
  })
});

export const RICH_TOOL_OVERRIDES = Object.freeze({
  batch_search: {
    description:
      "Execute 1-20 read-only workspace text, safe-regex, glob, fuzzy-path, or git queries concurrently and return water-filled results within an <=8.8 KB UTF-8 secret-redacted budget. Use when running multiple live codebase or git history lookups in one round-trip; use read_slices to inspect symbol outlines or known line ranges, or ctx_search to query previously indexed external docs and command logs. Strictly read-only: blocks sensitive files (such as .env or SSH keys), honors .antigravityignore, rejects ReDoS patterns, and forbids mutating git subcommands.",
    propertyDescriptions: {
      cwd: "Absolute workspace directory path to search within; defaults to the active MCP workspace root.",
      maxChars: "Maximum UTF-8 character budget across all combined query results (capped to keep wire payload <=8.8 KB).",
      queries: "List of 1 to 20 independent search specifications executed concurrently with fair water-fill output budgeting.",
      "queries[]": "Single search query specification.",
      "queries[].type":
        "Search engine mode: 'text' (literal substring), 'regex' (ReDoS-checked regular expression), 'glob' (file path pattern), 'fuzzy' (approximate file/symbol match), or 'git' (whitelisted read-only git arguments such as 'log -n 5 --oneline' or 'blame -L 1,20 file').",
      "queries[].pattern":
        "Search term, regular expression, glob pattern, or space-separated read-only git subcommand arguments.",
      "queries[].path":
        "Optional workspace-relative subdirectory or file path restricting the scope of this query.",
      "queries[].glob":
        "Optional filename glob filter (for example '*.ts' or '!dist/**') applied before scanning content.",
      "queries[].caseSensitive":
        "Whether text or regex matching is case-sensitive; defaults to case-insensitive unless pattern case requires otherwise.",
      "queries[].fileType":
        "Optional language/type shorthand filter (such as 'js', 'ts', 'py', 'md', 'json').",
      "queries[].multiline":
        "Allow regex patterns to match across newline boundaries within a single file.",
      "queries[].outputMode":
        "Result verbosity: 'content' (matching lines with line numbers), 'files_with_matches' (unique file paths only), or 'count' (match totals per file).",
      "queries[].sortBy":
        "Ordering for matched files: 'path' (lexicographical, deterministic default) or 'mtime' (most recently modified first).",
      "queries[].contextLines":
        "Number of surrounding lines (0-5) to include before and after each 'content' match.",
      "queries[].maxResults":
        "Maximum matches (1-200) returned for this individual query before truncation."
    }
  },
  apply_edits: {
    description:
      "Apply multi-file text replacements, file creations, or full overwrites atomically inside the workspace, with optional post-edit shell verification within an <=8.8 KB secret-redacted response. Use when modifying 1-50 local files (especially multi-hunk refactors paired with a quick build/lint check); use run_checks instead when executing standalone checks without editing files. Groups all hunks per target path, blocks path traversal, symlinks outside workspace, and sensitive files (.env/credentials), and rolls back all written files automatically if any hunk fails unless bestEffort is true (or previews diffs without writing when dryRun is true).",
    propertyDescriptions: {
      cwd: "Absolute workspace root directory governing relative file paths and the optional verify command.",
      edits: "Ordered batch of 1 to 50 per-file edit operations; combine multiple hunks for the same file into one entry.",
      "edits[]": "Per-file edit operation targeting a single workspace path.",
      "edits[].path": "Workspace-relative or in-workspace file path to modify, create, or overwrite.",
      "edits[].hunks":
        "Non-overlapping exact text replacement hunks applied to an existing file (mutually exclusive with create).",
      "edits[].hunks[]": "Single exact-match text replacement hunk within the target file.",
      "edits[].hunks[].target":
        "Exact existing substring (including indentation and whitespace) to locate in the target file.",
      "edits[].hunks[].replacement":
        "Drop-in replacement string substituted for target (pass empty string '' to delete target).",
      "edits[].hunks[].startLine":
        "Optional 1-based inclusive lower line bound restricting where target is searched.",
      "edits[].hunks[].endLine":
        "Optional 1-based inclusive upper line bound restricting where target is searched.",
      "edits[].hunks[].replaceAll":
        "Replace every occurrence of target in range when true; when false (default), ambiguous duplicate matches fail safely.",
      "edits[].create":
        "Full UTF-8 text content used to create a new file (fails if the file already exists unless overwrite is true).",
      "edits[].overwrite":
        "Permit create to replace an existing file completely instead of failing on collision.",
      dryRun:
        "Validate all targets and compute edit previews without writing any changes to disk or running verify.",
      bestEffort:
        "Commit valid file edits while skipping files whose hunks fail validation; defaults to false (all-or-nothing atomic rollback).",
      verify:
        "Optional shell command (such as 'npm test' or 'tsc --noEmit') executed in cwd after edits commit (skipped when dryRun is true).",
      verifyTimeoutSec:
        "Wall-clock timeout in seconds (1-170) for the post-edit verify command before terminating its process tree.",
      maxVerifyChars:
        "Maximum UTF-8 characters (up to 7500) allocated to filtered verify stdout/stderr in the tool response."
    }
  },
  read_slices: {
    description:
      "Read structural symbol outlines (functions, classes, signatures, or .patch/.diff summaries) and exact 1-based inclusive line ranges across multiple workspace files within an <=8.8 KB UTF-8 budget. Use when inspecting unfamiliar files via outlines first or reading targeted slices across up to 40 files in one call; use batch_search instead when you do not yet know which files or line numbers contain a symbol. Strictly read-only over workspace files: blocks sensitive credential files, enforces water-fill byte budgets across items, and requires at least one of outlines, slices, or lineRanges.",
    propertyDescriptions: {
      cwd: "Absolute workspace root directory used to resolve relative file paths.",
      outlines:
        "Up to 40 workspace file paths (source files or .patch/.diff files) for which compact symbol/change outlines with 1-based line spans are extracted.",
      "outlines[]": "Workspace-relative or in-workspace file path to outline.",
      slices:
        "Up to 30 structured file-range requests returning numbered source lines for exact 1-based inclusive [startLine, endLine] intervals.",
      "slices[]": "Structured line-range read request for a single file.",
      "slices[].path": "Workspace-relative or in-workspace file path to slice.",
      "slices[].ranges":
        "One or more [startLine, endLine] pairs (1-based inclusive integers, startLine <= endLine) to extract from path.",
      "slices[].ranges[]":
        "Two-element tuple [startLine, endLine] specifying a 1-based inclusive line interval.",
      "slices[].ranges[][]": "1-based positive line number.",
      lineRanges:
        "Up to 30 compact shorthand range specs formatted as 'relative/path.ts:1-25,60-95' (1-based inclusive line spans).",
      "lineRanges[]": "Compact range string formatted as 'path:start-end[,start2-end2]'.",
      maxChars:
        "Maximum total UTF-8 characters returned across all outlines and slices (water-filled fairly and capped <=8.8 KB)."
    }
  },
  run_checks: {
    description:
      "Execute 1-12 shell verification commands (tests, typechecks, linters) concurrently with bounded concurrency, process-tree timeouts, and failure-anchor prioritization within <=8.8 KB UTF-8. Use for short multi-command verification passes where compact pass/fail status and key error lines are needed immediately; use ctx_batch when sequential commands must be indexed into SQLite FTS5 for follow-up search, or ctx_execute for custom Python/JS log-filtering scripts. Commands run under current user privileges and may modify files or access external networks depending on the command text; secrets in output are automatically redacted.",
    propertyDescriptions: {
      cwd: "Default absolute working directory for all commands that do not specify an item-level cwd.",
      commands: "List of 1 to 12 shell command specifications scheduled concurrently.",
      "commands[]": "Single concurrent shell check specification.",
      "commands[].name": "Optional short label (such as 'unit' or 'lint') displayed in the aggregated check report.",
      "commands[].command": "Shell command string to execute.",
      "commands[].cwd": "Optional working directory override for this specific command.",
      "commands[].timeoutSec":
        "Optional per-command timeout in seconds (1-170); overrides the top-level timeoutSec.",
      concurrency: "Maximum number of commands running in parallel (1-8; defaults to bounded parallel execution).",
      timeoutSec: "Default per-command timeout in seconds (1-170) before killing the command process tree.",
      outputMode:
        "Output compression strategy: 'compact' (default; prioritizes exit codes and failure stack anchors) or 'full' (unfiltered up to maxChars).",
      maxChars: "Maximum combined UTF-8 characters returned across all command outputs (wire-capped <=8.8 KB)."
    }
  },
  ctx_batch: {
    description:
      "Execute an ordered sequence of shell commands one after another, index their complete redacted stdout/stderr into local SQLite FTS5, and return either ranked query matches or a bounded <=8.8 KB preview. Use when sequential build/migration commands produce large outputs that you want persisted and immediately searched via queries; prefer run_checks for concurrent independent pass/fail checks, or ctx_execute for custom programmatic data filtering. Commands run sequentially in the target workspace and may mutate state or reach network services depending on the commands supplied.",
    propertyDescriptions: {
      commands: "Ordered non-empty array of shell command strings executed sequentially.",
      cwd: "Absolute workspace directory in which each command runs; defaults to the active workspace root.",
      queries:
        "Optional list of FTS5 search queries immediately evaluated against the newly indexed command outputs so only matching failure/metric snippets are returned.",
      "commands[]": "Single shell command string executed in sequence.",
      "queries[]": "Keyword or phrase query matched against indexed command output chunks."
    }
  },
  ctx_doctor: {
    description:
      "Run a read-only diagnostic check on the local SQLite WAL/FTS5 database, effective configuration sources, read-guard cutoffs, custom regex filter safety, and runtime health. Use when troubleshooting indexing/search behavior, verifying database integrity, or inspecting active configuration overrides; use ctx_stats instead to view cumulative byte/token savings and feature ROI metrics. Performs zero mutations, zero network calls, and redacts any sensitive paths or values.",
    propertyDescriptions: {
      cwd: "Optional absolute workspace directory used to inspect project-local .agy-dart/filters.json and workspace binding."
    }
  },
  ctx_execute: {
    description:
      "Run a bounded local script (JavaScript/Node.js, Python, Shell, PowerShell, or CMD) to parse, aggregate, or filter large (>16 KB) logs, JSON/CSV datasets, or command outputs, indexing raw output into SQLite FTS5 and returning an <=8.8 KB redacted summary. Use when raw files or API/CLI dumps are too large to inline directly; prefer batch_search or read_slices for normal source code navigation, and run_checks for standard test suites. Supply intent first to focus preview extraction; keep inline code <=5 lines or pass a scratch/temp script via file + args. Executes with an allowlisted environment (credentials stripped) and kills the child process tree on timeoutSec.",
    propertyDescriptions: {
      intent:
        "Concise goal statement (for example 'top 5 HTTP 500 endpoints and stack traces') used to rank and extract relevant output lines.",
      language:
        "Runtime interpreter for inline code or file execution ('javascript', 'nodejs', 'python', 'shell', 'powershell', or 'cmd'); inferred from file extension when omitted.",
      code:
        "Short inline script source (recommended <=5 lines; mutually exclusive with file, though at least one of code or file is required).",
      file:
        "Path to a local script file (prefer scratch or OS temp directory for multi-line scripts) executed instead of inline code.",
      args: "Positional command-line arguments passed cleanly as argv entries to the executed script file.",
      "args[]": "Single positional argument string passed to the script.",
      cwd: "Absolute working directory for script execution; defaults to the active workspace root.",
      sessionId: "Optional session identifier attributing FTS5 index entries and context-savings telemetry.",
      timeoutSec: "Maximum execution time in seconds (1-300) before terminating the child process tree."
    }
  },
  ctx_index: {
    description:
      "Ingest and chunk a local file, directory tree, inline text payload, or HTTP(S) documentation URL into the local SQLite FTS5 store (heading-aware Markdown chunking + SHA-256 deduplication) for fast retrieval via ctx_search. Use before querying long specifications, external web docs, or generated artifacts repeatedly; use batch_search instead for unindexed live workspace code. Non-destructive and idempotent (unchanged content hashes deduplicate cleanly); blocks sensitive local files (.env/keys), redacts secrets prior to storage, and enforces strict SSRF DNS-pinning (blocking loopback, link-local, and private IPs) on url fetches. Supply one target source: path, url, or content.",
    propertyDescriptions: {
      cwd: "Absolute workspace directory used to resolve relative path targets and scope worktree metadata.",
      path: "Local file or directory path to index (respects .antigravityignore and binary/sensitive-file exclusions).",
      glob: "Optional glob filter (such as 'docs/**/*.md') applied when path points to a directory.",
      maxFiles: "Maximum number of files (1-500, default 100) indexed when scanning a directory path.",
      url: "Public HTTP or HTTPS URL to fetch (SSRF-checked with hop-by-hop DNS pinning), strip/convert, and index.",
      content: "Raw text or Markdown string to chunk and index directly without reading a file or URL.",
      label: "Human-readable source label stored alongside indexed chunks for filtering and citation in ctx_search."
    }
  },
  ctx_purge: {
    description:
      "Delete indexed SQLite FTS5 sources, chunks, and recorded session events within the specified local scope, with optional SQLite VACUUM compaction. Use when clearing sensitive or obsolete indexed material or reclaiming disk space; use ctx_stats with reset:false or ctx_doctor for non-destructive inspection. Destructive to stored index caches within scope (defaults to 'session' so other workspaces remain untouched) and idempotent when repeated; never modifies workspace source files.",
    propertyDescriptions: {
      cwd: "Absolute workspace directory identifying the target worktree or anonymous workspace session.",
      scope:
        "Deletion boundary: 'session' (default; current session only), 'worktree' (current workspace), 'stale' (entries older than olderThanDays), or 'all' (entire FTS5 store).",
      sessionId: "Optional explicit session identifier to purge when scope is 'session'.",
      olderThanDays: "Age threshold in days used when scope is 'stale' to prune expired records.",
      vacuum: "Run SQLite VACUUM after deletion to reclaim free pages and compact the database file on disk."
    }
  },
  ctx_resume: {
    description:
      "Retrieve the structured post-compaction session checkpoint (modified files, latest test/build verification results, and active FTS5 source handles) or fetch a specific historical session event by sequence number. Use after context compaction (/compact) or session handoff when full checkpoint or FTS5 handles are needed; use ctx_search to query indexed document chunks by keyword. Strictly read-only and idempotent over local SQLite checkpoint metadata.",
    propertyDescriptions: {
      cwd: "Absolute workspace directory used to locate workspace-scoped session checkpoints.",
      seq: "Optional 1-based event sequence number to inspect a single recorded historical session event in detail.",
      sessionId: "Optional explicit session identifier to restore on shared or multi-conversation hosts."
    }
  },
  ctx_search: {
    description:
      "Query previously indexed SQLite FTS5 chunks using hybrid Porter-BM25 + trigram reciprocal-rank-fusion ranking, or expand contiguous chunks around a known sourceId and ord within <=8.8 KB UTF-8. Use after ctx_index, ctx_execute, or ctx_batch to retrieve exact sections from long docs, URLs, or command logs; use batch_search or read_slices instead for live workspace source files. Strictly read-only and local: pass queries for ranked keyword/phrase retrieval, or pass sourceId + ord (with optional contextChunks) to read sequential chunks.",
    propertyDescriptions: {
      cwd: "Absolute workspace directory used to resolve 'session' or 'worktree' search scopes.",
      queries: "One or more keyword, identifier, or CJK/substring search queries fused and ranked across indexed chunks.",
      "queries[]": "Search query string evaluated via BM25 + trigram FTS5 matching.",
      sourceId: "Exact indexed source identifier (returned by ctx_index/ctx_search) for direct chunk expansion.",
      ord: "Zero-based chunk ordinal within sourceId to read directly when expanding a specific section.",
      contextChunks:
        "Number of adjacent chunks (0-3) before and after ord to include when expanding a sourceId chunk.",
      scope:
        "Search visibility boundary: 'session' (current conversation), 'worktree' (all sessions in cwd), or 'all' (global store).",
      limit: "Maximum number of ranked snippet hits to return per call.",
      offset: "Zero-based pagination offset into ranked search hits."
    }
  },
  ctx_stats: {
    description:
      "Report session and workspace context-window byte/token savings, Ghost Registry read-deduplication efficiency, and per-feature ROI telemetry, or reset the current session's counters when reset is true. Use to quantify token savings or clear session telemetry baselines; use ctx_doctor to check SQLite/config health, or ctx_purge for granular scope/stale cleanup. Read-only when reset is false or omitted; passing reset:true destructively purges the target session's stored telemetry and indexed session records.",
    propertyDescriptions: {
      cwd: "Absolute workspace directory used to resolve workspace-scoped session statistics.",
      reset:
        "When true, destructively clears recorded statistics and session data for the target session after reporting; defaults to false.",
      sessionId: "Optional explicit session identifier to inspect or reset."
    }
  }
});

function cloneAndEnrichSchemaNode(node, descMap, pathPrefix = "") {
  if (!node || typeof node !== "object" || Array.isArray(node)) return node;
  const out = { ...node };
  if (pathPrefix && Object.hasOwn(descMap, pathPrefix) && typeof descMap[pathPrefix] === "string") {
    out.description = descMap[pathPrefix];
  }
  if (out.properties && typeof out.properties === "object" && !Array.isArray(out.properties)) {
    const nextProps = {};
    for (const [propName, propSchema] of Object.entries(out.properties)) {
      const childPath = pathPrefix ? `${pathPrefix}.${propName}` : propName;
      nextProps[propName] = cloneAndEnrichSchemaNode(propSchema, descMap, childPath);
    }
    out.properties = nextProps;
  }
  if (out.items && typeof out.items === "object" && !Array.isArray(out.items)) {
    const itemPath = pathPrefix ? `${pathPrefix}[]` : "[]";
    out.items = cloneAndEnrichSchemaNode(out.items, descMap, itemPath);
  }
  return out;
}

export function enrichToolDefinition(rawDef, { profile = "compact" } = {}) {
  if (!rawDef || typeof rawDef !== "object" || profile !== "full") {
    return rawDef;
  }
  const name = rawDef.name;
  const rich = Object.hasOwn(RICH_TOOL_OVERRIDES, name) ? RICH_TOOL_OVERRIDES[name] : null;
  const annotations = Object.hasOwn(TOOL_ANNOTATIONS, name) ? TOOL_ANNOTATIONS[name] : null;
  const enriched = {
    ...rawDef,
    ...(rich?.description ? { description: rich.description } : {}),
    ...(rawDef.inputSchema
      ? {
          inputSchema: cloneAndEnrichSchemaNode(
            rawDef.inputSchema,
            rich?.propertyDescriptions || {},
            ""
          )
        }
      : {}),
    ...(annotations ? { annotations: { ...annotations } } : {})
  };
  return stableSortObject(enriched);
}
