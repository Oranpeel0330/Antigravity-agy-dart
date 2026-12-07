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
      "Run 1-20 workspace text, safe-regex, glob, fuzzy-path, or git queries concurrently in one call, water-filling output within an <=8.8 KB UTF-8 secret-redacted Markdown report. Use for multi-query codebase or git-history discovery; use read_slices for symbol outlines or known line spans, or ctx_search for indexed external docs and logs. Each query executes independently with isolated errors: a rejected regex, missing path, or disallowed git flag renders an inline ERROR under its '## Query N [type]' section while sibling queries still return matches. File filters (glob, fileType, caseSensitive, multiline, outputMode) apply to 'text' and 'regex' modes, contextLines applies only when outputMode is 'content', and 'git' ignores file filters. Blocks sensitive credential files, honors .antigravityignore, and imposes no external rate limits.",
    propertyDescriptions: {
      cwd: "Absolute workspace directory path to search within; defaults to the active MCP workspace root.",
      maxChars: "Maximum UTF-8 character budget across all combined query results (default 8500, capped <=8.8 KB wire size).",
      queries: "List of 1 to 20 independent search specifications executed concurrently with fair water-fill output budgeting.",
      "queries[]": "Single search query specification.",
      "queries[].type":
        "Search engine mode: 'text' (literal substring), 'regex' (ReDoS-checked regular expression), 'glob' (file path pattern), 'fuzzy' (approximate file/symbol match), or 'git' (whitelisted read-only git arguments such as 'log -n 5 --oneline' or 'blame -L 1,20 file').",
      "queries[].pattern":
        "Search term, regular expression, glob pattern, or space-separated read-only git subcommand arguments.",
      "queries[].path":
        "Optional workspace-relative subdirectory or file path restricting the scope of this query.",
      "queries[].glob":
        "Optional filename glob filter (for example '*.ts' or '!dist/**') applied in 'text' and 'regex' modes.",
      "queries[].caseSensitive":
        "Whether text or regex matching is case-sensitive; defaults to case-insensitive unless pattern case requires otherwise.",
      "queries[].fileType":
        "Optional language/type shorthand filter (such as 'js', 'ts', 'py', 'md', 'json') for 'text' and 'regex' modes.",
      "queries[].multiline":
        "Allow regex patterns to match across newline boundaries within a single file.",
      "queries[].outputMode":
        "Result verbosity for 'text' and 'regex': 'content' (matching lines with line numbers, default), 'files_with_matches' (unique file paths only), or 'count' (match totals per file).",
      "queries[].sortBy":
        "Ordering for matched files: 'path' (lexicographical, deterministic default) or 'mtime' (most recently modified first).",
      "queries[].contextLines":
        "Number of surrounding lines (0-5) included before and after each match when outputMode is 'content'.",
      "queries[].maxResults":
        "Maximum matches (1-200) returned for this individual query before truncation."
    }
  },
  apply_edits: {
    description:
      "Modify, create, or overwrite 1-50 workspace files atomically and optionally run a post-edit verification command within an <=8.8 KB redacted report. Use for single- or multi-file code changes paired with a build or test check; use run_checks instead for standalone verification without file edits. Each edits entry takes either hunks for existing files or create for full-file writes, never both; overwrite applies only to create, and startLine/endLine scope hunk matching where duplicate matches fail unless replaceAll is true. Blocks path traversal, external symlinks, and sensitive credential files. Any failed file triggers full batch rollback unless bestEffort is true; dryRun previews diffs without writing and skips verify.",
    propertyDescriptions: {
      cwd: "Absolute workspace root directory governing relative file paths and the optional verify command.",
      edits: "Ordered batch of 1 to 50 per-file edit operations; combine multiple hunks for the same file into one entry.",
      "edits[]": "Per-file edit operation targeting a single workspace path.",
      "edits[].path": "Workspace-relative or in-workspace file path to modify, create, or overwrite.",
      "edits[].hunks":
        "Non-overlapping exact text replacement hunks applied to an existing file; mutually exclusive with create.",
      "edits[].hunks[]": "Single exact-match text replacement hunk within the target file.",
      "edits[].hunks[].target":
        "Exact existing substring (including indentation and whitespace) to locate in the target file.",
      "edits[].hunks[].replacement":
        "Drop-in replacement string substituted for target; pass empty string '' to delete target.",
      "edits[].hunks[].startLine":
        "Optional 1-based inclusive lower line bound restricting where target is searched.",
      "edits[].hunks[].endLine":
        "Optional 1-based inclusive upper line bound restricting where target is searched.",
      "edits[].hunks[].replaceAll":
        "Replace every occurrence of target in range when true; when false (default), ambiguous duplicate matches fail safely.",
      "edits[].create":
        "Full UTF-8 text content used to create a new file; fails if the file already exists unless overwrite is true.",
      "edits[].overwrite":
        "Permit create to replace an existing file completely instead of failing on collision.",
      dryRun:
        "Validate all targets and compute diff previews without writing changes to disk or running verify.",
      bestEffort:
        "Commit valid file edits while skipping files whose hunks fail validation; defaults to false (all-or-nothing atomic rollback).",
      verify:
        "Optional shell command (such as 'npm test' or 'tsc --noEmit') executed in cwd after edits commit; skipped when dryRun is true.",
      verifyTimeoutSec:
        "Wall-clock timeout in seconds (1-170) for the post-edit verify command before terminating its process tree.",
      maxVerifyChars:
        "Maximum UTF-8 characters (up to 7500) allocated to filtered verify stdout/stderr in the tool response."
    }
  },
  read_slices: {
    description:
      "Extract symbol outlines (functions, classes, signatures, or .patch/.diff hunks) and exact 1-based inclusive line slices across workspace files within an <=8.8 KB UTF-8 Markdown response. Use to inspect file structure first or read targeted spans across up to 40 outlines and 30 slice files in one call; use batch_search when target file paths or line numbers are unknown. At least one of outlines, slices, or lineRanges is required; all three may be combined in one call and share a single water-filled maxChars budget (default 8500), with lineRanges ('path:1-25,60-95') merged alongside structured slices. End lines past EOF clamp to file length, while missing, binary, or blocked sensitive credential files emit per-file error banners without aborting remaining files.",
    propertyDescriptions: {
      cwd: "Absolute workspace root directory used to resolve relative file paths.",
      outlines:
        "Up to 40 workspace file paths (source files or .patch/.diff files) for which compact symbol or diff outlines with 1-based line spans are extracted.",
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
        "Maximum total UTF-8 characters returned across all combined outlines and slices (default 8500, capped <=8.8 KB)."
    }
  },
  run_checks: {
    description:
      "Run 1-12 shell verification commands concurrently and return a pass/fail summary with redacted failure output within <=8.8 KB UTF-8. Use for parallel test, typecheck, and lint passes; use ctx_batch when sequential commands must be indexed into FTS5, or ctx_execute for custom log-filtering scripts. All commands run to completion without fail-fast cancellation: a non-zero exit or timeout marks that check failed while sibling checks finish, bounded by a 170s total call deadline. Item-level cwd (relative to top-level cwd) and timeoutSec override top-level defaults (concurrency 4, timeoutSec 60, outputMode 'compact' prioritizing error anchors vs 'full'). Commands run with current user filesystem and network permissions.",
    propertyDescriptions: {
      cwd: "Default absolute working directory for commands that do not specify an item-level cwd.",
      commands: "List of 1 to 12 shell command specifications scheduled concurrently.",
      "commands[]": "Single concurrent shell check specification.",
      "commands[].name": "Optional short label (such as 'unit' or 'lint') displayed in the aggregated check report.",
      "commands[].command": "Shell command string to execute.",
      "commands[].cwd": "Optional working directory override for this command (resolved relative to top-level cwd).",
      "commands[].timeoutSec":
        "Optional per-command timeout in seconds (1-170); overrides top-level timeoutSec.",
      concurrency: "Maximum number of commands running in parallel (1-8, default 4).",
      timeoutSec: "Default per-command timeout in seconds (1-170, default 60) before killing the command process tree.",
      outputMode:
        "Output compression strategy: 'compact' (default; prioritizes exit codes and failure stack anchors) or 'full' (unfiltered up to maxChars).",
      maxChars: "Maximum combined UTF-8 characters returned across all command outputs (default 8000, wire-capped <=8.8 KB)."
    }
  },
  ctx_batch: {
    description:
      "Run shell commands sequentially in cwd, index all captured stdout/stderr into local SQLite FTS5, and return JSON { commandsRun, sourceId, deduplicated, rawBytes, returnedBytes, content } within <=8.8 KB. Use when sequential build or migration steps emit large logs you want persisted and searched; use run_checks for concurrent pass/fail checks, or ctx_execute for custom Python/JS filtering scripts. Does not stop early on error: non-zero exits or timeouts are logged in each '=== Command (exit: N) ===' section while later commands still run. Scrubs API keys, bearer tokens, private keys, and URL credentials prior to indexing. Omitting queries fills content with per-command head/tail previews; providing queries switches content to ranked '[ord N]' FTS5 matches from sourceId.",
    propertyDescriptions: {
      commands: "Ordered non-empty array of shell command strings executed sequentially without fail-fast abort.",
      cwd: "Absolute workspace directory in which each command runs; defaults to the active workspace root.",
      queries:
        "Optional FTS5 search queries evaluated against the newly indexed batch output; switches content from command previews to ranked match snippets.",
      "commands[]": "Single shell command string executed in sequence.",
      "queries[]": "Keyword or phrase query matched against indexed command output chunks."
    }
  },
  ctx_doctor: {
    description:
      "Audit local SQLite WAL/FTS5 database integrity, active configuration provenance, read-guard thresholds, project filter rules, and Node.js runtime health. Use to troubleshoot indexing, config overrides, or custom regex filters; use ctx_stats instead for byte/token savings and feature ROI. Supplying cwd binds workspace-local .agy-dart/filters.json validation, memory-bank status, and session cutoff resolution to that directory; omitting cwd falls back to the active workspace root while still completing global database and runtime checks. Masks notification tokens and sensitive override values before returning JSON (<=8.8 KB) with keys { doctor, features, readGuard, readDedup, config, projectFilters, memoryBank, remoteNotify, safetyMonitor, runtimes }.",
    propertyDescriptions: {
      cwd: "Optional absolute workspace directory binding project-local .agy-dart/filters.json audit, memory-bank status, and session cutoffs."
    }
  },
  ctx_execute: {
    description:
      "Execute a local script to filter or aggregate large (>16 KB) logs, JSON/CSV files, or data dumps, indexing full redacted output into SQLite FTS5 and returning <=8.8 KB JSON { ok, exitCode, elapsedMs, sourceId, rawBytes, returnedBytes, output }. Use for programmatic data reduction; use batch_search or read_slices for source navigation, and run_checks for standard test suites. Scripts run unsandboxed with host user filesystem and network privileges, bounded by credential-stripped environment variables, stream capture caps, and process-tree kill at timeoutSec (default 30s, max 300s). Provide either inline code (<=5 lines, requires language) or a script file path (infers language from extension and accepts args); intent prioritizes matching lines and error anchors in output.",
    propertyDescriptions: {
      intent:
        "Concise goal statement (for example 'top 5 HTTP 500 endpoints and stack traces') steering relevant line extraction in output.",
      language:
        "Runtime interpreter ('javascript', 'nodejs', 'python', 'shell', 'powershell', or 'cmd'); required for inline code and inferred from file extension when omitted.",
      code:
        "Short inline script source (recommended <=5 lines); mutually exclusive with file.",
      file:
        "Path to a local script file executed instead of inline code; mutually exclusive with code.",
      args: "Positional argv strings passed only when executing a script via file.",
      "args[]": "Single positional argument string passed to the script file.",
      cwd: "Absolute working directory for script execution; defaults to the active workspace root.",
      sessionId: "Optional session identifier attributing FTS5 index entries and context-savings telemetry.",
      timeoutSec: "Maximum execution time in seconds (1-300, default 30) before terminating the child process tree."
    }
  },
  ctx_index: {
    description:
      "Chunk and store a URL, local file, directory tree, or raw text in local SQLite FTS5 using heading-aware Markdown splitting and SHA-256 content deduplication for ctx_search. Use before repeatedly querying long docs, specs, or web pages; use batch_search for live workspace code. Target sources resolve in precedence url > path > content; glob and maxFiles (default 100) apply only when path is a directory, and label defaults to the sanitized URL or path. Enforces hop-by-hop DNS-pinned SSRF blocking on url fetches, blocks sensitive files (.env, SSH keys) in deny mode, and redacts API keys/tokens before storage. Returns JSON { sourceId, label, bytesTotal, chunkCount, deduplicated, message }, adding { filesIndexed, skipped, truncatedByMaxFiles } with per-reason skip counts (ignored, binary, oversized, sensitive) for directories.",
    propertyDescriptions: {
      cwd: "Absolute workspace directory used to resolve relative path targets and scope worktree metadata.",
      path: "Local file or directory path to index when url is not set (respects .antigravityignore and sensitive-file guards).",
      glob: "Optional glob filter (such as 'docs/**/*.md') applied only when path is a directory.",
      maxFiles: "Maximum number of files (1-500, default 100) indexed when scanning a directory path.",
      url: "Highest-precedence target: public HTTP/HTTPS URL to fetch (SSRF-checked with DNS pinning) and index.",
      content: "Fallback raw text or Markdown string indexed when neither url nor path is supplied.",
      label: "Human-readable source label stored with chunks; defaults to sanitized url, path, or 'manual_index'."
    }
  },
  ctx_purge: {
    description:
      "Delete stored SQLite FTS5 sources, chunks, session checkpoints, and read caches within a chosen scope while leaving workspace source files untouched. Use to clear sensitive or obsolete index records and reclaim disk space; use ctx_stats (with reset false) or ctx_doctor for non-destructive inspection. Parameter precedence follows scope: 'session' (default) targets sessionId or the cwd-derived session family, 'worktree' requires a confirmed cwd and ignores sessionId, 'stale' prunes entries older than olderThanDays (default 14) across sessions, and 'all' wipes the entire store while ignoring cwd, sessionId, and olderThanDays. Runs WAL compaction and VACUUM only when vacuum is true (or by default for 'all'). Returns JSON { ok, purged, vacuumed, checkpointStatus } with the target scope identifier.",
    propertyDescriptions: {
      cwd: "Absolute workspace directory required for 'worktree' scope and used as fallback session lookup for 'session' scope.",
      scope:
        "Deletion boundary: 'session' (default; current session family), 'worktree' (all records in cwd), 'stale' (records older than olderThanDays), or 'all' (entire FTS5 database).",
      sessionId: "Explicit session identifier consulted only when scope is 'session'.",
      olderThanDays: "Retention threshold in days (default 14) consulted only when scope is 'stale'.",
      vacuum: "Run SQLite WAL checkpoint and VACUUM to shrink disk usage; defaults to true for 'all' and false otherwise."
    }
  },
  ctx_resume: {
    description:
      "Recover post-compaction session state from local SQLite or inspect a single recorded event by sequence number within <=8.8 KB JSON. Use after context compaction (/compact) or session handoff to restore modified-file lists, latest test/build status, and FTS5 source handles; use ctx_search to query indexed chunks by keyword. Explicit sessionId overrides the cwd-derived workspace session. Passing seq selects single-event mode, returning { event } or an error if seq is missing; omitting seq clears stale session read-dedup caches and returns { sessionId, stats, sessionCheckpoint, recentSources, recentEvents }. If the resolved session has no recorded history, returns zeroed stats, empty arrays, and an empty checkpoint (plus a recovery hint when named conversation checkpoints exist).",
    propertyDescriptions: {
      cwd: "Absolute workspace directory used to derive the workspace session when sessionId is omitted.",
      seq: "Optional 1-based event sequence number; when set, takes precedence over full checkpoint recovery and returns { event }.",
      sessionId: "Optional explicit session identifier overriding cwd-based session resolution."
    }
  },
  ctx_search: {
    description:
      "Retrieve indexed SQLite FTS5 content via hybrid Porter-BM25 + trigram ranking or contiguous chunk-window expansion within <=8.8 KB JSON. Use after ctx_index, ctx_execute, or ctx_batch to read long docs, URLs, or captured logs; use batch_search or read_slices for live workspace files. Mode precedence: supplying ord (which requires sourceId) enters chunk-window mode using contextChunks (0-3) and ignores queries, limit, and offset, returning { mode: 'chunk_window', sourceId, found, startOrd, endOrd, chunkCount, hasPrev, hasNext, chunks } (found:false with empty chunks if missing). Omitting ord requires non-empty queries (optionally filtered to one sourceId, default limit 5, offset 0, scope 'session') and returns { queries, totalMatches, returned, offset, hits } with per-hit sourceId, ord, title, score, and snippet.",
    propertyDescriptions: {
      cwd: "Absolute workspace directory used to resolve 'session' or 'worktree' search scopes.",
      queries: "Keyword, phrase, or CJK search strings fused via BM25 + trigram ranking when ord is omitted.",
      "queries[]": "Search query string evaluated via BM25 + trigram FTS5 matching.",
      sourceId: "Indexed source identifier (from ctx_index/ctx_search); required when ord is set, or optional filter in queries mode.",
      ord: "Zero-based chunk ordinal; when provided, switches from ranked search to contiguous chunk-window expansion.",
      contextChunks:
        "Number of adjacent neighbor chunks (0-3, default 0) included before and after ord in chunk-window mode.",
      scope:
        "Search visibility boundary: 'session' (default; current conversation), 'worktree' (all sessions in cwd), or 'all' (entire store).",
      limit: "Maximum ranked hits returned per page in queries mode (default 5); ignored when ord is set.",
      offset: "Zero-based pagination offset into ranked hits in queries mode (default 0); ignored when ord is set."
    }
  },
  ctx_stats: {
    description:
      "Report cumulative context-window byte/token savings, read-deduplication efficiency, and per-feature ROI for a session, optionally resetting that session's stored records. Use to audit token reduction or clear a session baseline; use ctx_doctor for DB/config health, or ctx_purge for worktree/stale cleanup. Explicit sessionId overrides the cwd-derived workspace session. Read-only when reset is false or omitted; when reset is true, purges the resolved session's telemetry, checkpoints, and indexed FTS5 data first, then returns the freshly zeroed snapshot. Returns JSON { stats, ghost, featureRoi } reporting calls, totalRawBytes, totalReturnedBytes, keptOutBytes, tokensKeptOut, savingsPercent, operation breakdown, and ghost recall ratios.",
    propertyDescriptions: {
      cwd: "Absolute workspace directory used to derive the workspace session when sessionId is omitted.",
      reset:
        "When true, purges the target session's stored telemetry and FTS5 records before returning the zeroed snapshot; defaults to false.",
      sessionId: "Optional explicit session identifier overriding cwd-based session resolution."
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
