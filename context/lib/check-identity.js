import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sha256Hex, truncateUtf8Safe } from "./stable-json.js";

const CHECK_DURATION_SUFFIX_RE = /\s+\(\d+(?:\.\d+)?\s*(?:ms|s)\)$/i;

const BUILD_CHECK_KIND_RE =
  /\b(?:build|bundle|compile|tsc|vue-tsc|svelte-check|typecheck|type-check|lint|eslint|oxlint|biome|ruff|flake8|mypy|pyright|basedpyright|pylint|stylelint|shellcheck|clippy|vet|webpack|rollup|tsup|esbuild|vite\s+build|electron-vite\s+build|next\s+build|nuxt\s+build|astro\s+build|cargo\s+(?:build|check|clippy)|go\s+(?:build|vet)|dotnet\s+build|gradle\s+build|mvn\s+(?:compile|package))\b/i;

const TEST_RUNNER_CMD_RE =
  /\b(?:vitest|jest|pytest|mocha|ava|playwright|cypress|unittest|rspec|phpunit|ctest|node\s+--test|cargo\s+test|go\s+test|dotnet\s+test|bun\s+test|npm\s+(?:t|test|run\s+[a-z0-9_.:/-]*test[a-z0-9_.:/-]*)|pnpm\s+(?:run\s+)?[a-z0-9_.:/-]*test[a-z0-9_.:/-]*|yarn\s+(?:run\s+)?[a-z0-9_.:/-]*test[a-z0-9_.:/-]*)\b/i;

const FILTER_STAGE_CMD_RE =
  /^(?:&\s+)?(?:(?:[a-z]:)?[\\/][^\s]+?[\\/])?(?:select-string|sls|grep|egrep|fgrep|rg|ripgrep|findstr)(?:\.exe)?(?:\s|$)/i;

const WIN_DRIVE_OR_UNC_PATH_BEFORE_TRAILING_BS_RE =
  /^(?:[a-zA-Z]:(?:[\\/][^"'`<>|;&=()]*)?|(?:\\\\|\.\.?\\)[^"'`<>|;&=()]*)$/;
const WIN_REL_PATH_BEFORE_TRAILING_BS_RE =
  /^(?:[^"'`<>|;&=()\s][^"'`<>|;&=()]*\\[^"'`<>|;&=()]*|[^\s"'`<>|;&=()]+)$/;

const PURE_SETUP_CLAUSE_RE =
  /^(?:(?:cd|chdir|pushd|set-location|push-location|sl)(?:\s|$)|export\s+[a-z_][a-z0-9_]*=|set\s+(?:"[a-z_][a-z0-9_]*=|[a-z_][a-z0-9_]*=)|\$env:[a-z0-9_]+\s*=|[a-z_][a-z0-9_]*=(?:"[^"]*"|'[^']*'|\S+)(?:\s+[a-z_][a-z0-9_]*=(?:"[^"]*"|'[^']*'|\S+))*$)/i;

const READ_ONLY_STAGE_HEAD_RE =
  /^(?:git(?:\.exe)?\s+(?:(?:-C\s+(?:"[^"]*"|'[^']*'|\S+)|--no-pager|-c\s+(?:"[^"]*"|'[^']*'|\S+))\s+)*(?:diff|status|log|show|branch|rev-parse|ls-files|grep|blame|shortlog|describe|tag|reflog|ls-tree|cat-file|check-ignore|for-each-ref|remote(?!\s+(?:add|remove|rm|rename|set-url|set-head|set-branches|prune|update)\b))|(?:cat|head|tail|less|more|ls|dir|echo|printf|pwd|which|where|type|rg|ripgrep|grep|egrep|fgrep|select-string|sls|findstr|get-content|get-childitem|get-location|get-item|gc|gci|gl|stat|wc|file|tree|find|write-output|write-host|format-table|select-object|measure-object|sort-object|test-path|resolve-path|true)(?:\.exe)?)(?:\s|$)/i;

const PURE_INSPECTION_STAGE_HEAD_RE =
  /^(?:git(?:\.exe)?\s+(?:(?:-C\s+(?:"[^"]*"|'[^']*'|\S+)|--no-pager|-c\s+(?:"[^"]*"|'[^']*'|\S+))\s+)*(?:diff(?!(?:.*\s)?(?:--exit-code|--check)(?:\s|$))|status|log|show|branch(?=\s+(?:-a|--all|-r|--remotes|-l|--list|-v|-vv|--verbose|--show-current|--contains(?:=|\s)|--merged(?:\s|$)|--no-merged(?:\s|$))|$)|rev-parse|ls-files|blame|shortlog|describe|tag(?=\s+(?:-l|--list|--sort(?:=|\s)|--contains(?:=|\s)|--points-at(?:=|\s)|--merged(?:\s|$)|--no-merged(?:\s|$))|$)|reflog|ls-tree|cat-file|check-ignore|for-each-ref|remote(?!\s+(?:add|remove|rm|rename|set-url|set-head|set-branches|prune|update)\b))|(?:cat|head|tail|less|more|ls|dir|echo|printf|pwd|which|where|type|get-content|get-childitem|get-location|get-item|gc|gci|gl|stat|wc|file|tree|write-output|write-host|format-table|select-object|measure-object|sort-object|test-path|resolve-path|true)(?:\.exe)?)(?:\s|$)/i;

const SAFE_INSPECTION_PIPE_STAGE_RE =
  /^(?:cat|head|tail|less|more|wc|sort|uniq|tr|cut|tee|select-object|measure-object|sort-object|format-table|format-list|out-string|write-output|write-host)(?:\.exe)?(?:\s|$)/i;

const XARGS_PREFIX_RE =
  /^xargs(?:\.exe)?(?:\s+(?:-(?:[0-9a-zA-Z]+)(?:\s+(?:"[^"]*"|'[^']*'|\S+))?|--[a-z0-9-]+(?:=(?:"[^"]*"|'[^']*'|\S+))?))*\s+/i;

const PS_FAILFAST_ABORT_RE =
  /^if\s*\(\s*(?:\$lastexitcode\s+-ne\s+0|-not\s+\$\?)\s*\)\s*\{\s*(?:exit\s+(?:\$lastexitcode|[1-9]\d*)|throw\b[^}]*)\s*;?\s*\}$/i;

const PS_IF_PREV_OK_BLOCK_RE =
  /^if\s*\(\s*(?:\$lastexitcode\s+-eq\s+0|\$\?)\s*\)\s*\{([\s\S]+)\}$/i;

const ADHOC_INLINE_PROBE_STAGE_RE =
  /^(?:(?:node|bun|deno)(?:\.exe)?\s+(?:--[a-z0-9-]+(?:=\S+)?\s+)*(?:-e|--eval|-p|--print)(?:\s|$)|(?:python3?|py)(?:\.exe)?\s+(?:-[a-zA-Z0-9]+\s+)*-c(?:\s|$))/i;

const ADHOC_INSPECTION_NAME_RE =
  /^(?:inspect|probe|show|list|dump|read|debug|git|status|log|diff|version|versions|commits?|tags?|branches?|files?|env)(?:[-_:\s]|$)/i;

const REAL_VERIFY_NAME_RE =
  /(?:^|[-_:\s/])(?:test|tests|spec|e2e|smoke|unit|integration|build|bundle|compile|tsc|typecheck|lint|eslint|biome|verify|validate|audit|doctor|health|budget|check)(?:$|[-_:\s/])/i;

const RUNNER_PREFIX_RE =
  /^(?:(?:npx(?:\.cmd)?(?:\s+(?:-y|--yes|--no-install|-p\s+\S+))*|npm(?:\.cmd)?\s+exec(?:\s+--)?|(?:pnpm|yarn|bun)(?:\.cmd)?\s+(?:exec|dlx)(?:\s+--)?|bunx(?:\.cmd)?|(?:uv|poetry|pipenv|pdm|hatch)(?:\.exe)?\s+run|(?:python3?|py)(?:\.exe)?(?:\s+-[a-zA-Z0-9]+)*\s+-m|dotnet(?:\.exe)?\s+tool\s+run)\s+)+/i;

const SHELL_WRAPPER_CMD_RE =
  /^(?:(?:powershell|pwsh)(?:\.exe)?\s+(?:(?:-(?:NoProfile|NonInteractive|NoLogo|nop|noni)|-ExecutionPolicy\s+\S+)\s+)*(?:-Command|-c)\s+|(?:bash|sh|zsh)(?:\.exe)?\s+(?:-[a-zA-Z]*c)\s+|cmd(?:\.exe)?\s+(?:\/[a-zA-Z]+\s+)*\/c\s+)(.+)$/i;

const MAX_REAL_VERIFY_STAGE_LEN = 2048;

const REAL_VERIFY_STAGE_RE =
  /^(?:(?:vitest|jest|pytest|mocha|ava|playwright|cypress|unittest|rspec|phpunit|ctest|tsc|vue-tsc|svelte-check|typecheck|type-check|eslint|oxlint|biome|ruff|flake8|mypy|pyright|basedpyright|pylint|stylelint|shellcheck|webpack|rollup|tsup|esbuild|swc|gradle|gradlew|mvn|mvnw|make|cmake|doc-health-check|health-check|healthcheck)(?:\.(?:exe|cmd|bat|ps1|sh))?(?:\s|$)|prettier(?:\.(?:exe|cmd))?\s+(?:.*\s)?--check(?:\s|$)|agy(?:\.(?:exe|cmd|bat))?\s+plugin\s+(?:validate|check|verify|test)(?:\s|$)|node(?:\.exe)?\s+(?:--[a-z0-9-]+(?:=\S+)?\s+)*(?:--test|--check|-c)(?:\s|$)|deno(?:\.exe)?\s+(?:test|check|lint)(?:\s|$)|cargo(?:\.exe)?\s+(?:test|check|build|clippy)(?:\s|$)|go(?:\.exe)?\s+(?:test|build|vet)(?:\s|$)|dotnet(?:\.exe)?\s+(?:test|build)(?:\s|$)|(?:electron-)?vite(?:\.(?:exe|cmd))?\s+build(?:\s|$)|(?:next|nuxt|astro|svelte-kit|remix|rsbuild|parcel|turbo|nx)(?:\.(?:exe|cmd))?\s+(?:build|typecheck|lint|check|test)(?:\s|$)|npm(?:\.cmd)?\s+(?:(?:--(?:prefix|cwd|dir|filter|workspace)(?:=|\s+)\S+|-(?:w|C)\s+\S+)\s+)*(?:t|test|run(?:-script)?\s+[a-z0-9_.:/-]*(?:build|check|verify|lint|test|typecheck|type-check|validate|audit|smoke|e2e|health|doctor|prefix:budget)[a-z0-9_.:/-]*)(?:\s|$)|(?:pnpm|yarn|bun)(?:\.cmd)?\s+(?:(?:--(?:prefix|cwd|dir|filter|workspace)(?:=|\s+)\S+|-w|-(?:C|F)\s+\S+)\s+)*(?:t|test|(?:run\s+)?[a-z0-9_.:/-]*(?:build|check|verify|lint|test|typecheck|type-check|validate|audit|smoke|e2e|health|doctor|prefix:budget)[a-z0-9_.:/-]*)(?:\s|$))/i;

const VERIFY_SCRIPT_INTERPRETER_RE =
  /^(?:node|tsx|ts-node|bun|deno|python3?|py|bash|sh|zsh|pwsh|powershell|ruby|perl)(?:\.exe)?$/i;

const VERIFY_SCRIPT_PATH_RE =
  /(?:^|[\\/])scripts[\\/][a-z0-9_.-]*(?:check|verify|lint|test|validate|build|audit|doctor)[a-z0-9_.-]*$/i;

const JS_TEST_TOOLS = new Set(["vitest", "jest", "mocha", "ava", "playwright", "cypress", "node-test"]);
const TEST_SUITES = new Set([...JS_TEST_TOOLS, "pkg-test", "pytest", "rspec", "phpunit", "ctest",
  "cargo-test", "go-test", "deno-test", "dotnet-test"]);
const DART_TOOLS = new Set(["dart", "flutter"]);

const GENERIC_CHECK_NAMES = new Set([
  "test",
  "tests",
  "unit",
  "spec",
  "vitest",
  "jest",
  "pytest",
  "mocha",
  "ava",
  "playwright",
  "cypress",
  "build",
  "tsc",
  "typecheck",
  "type-check",
  "lint",
  "eslint",
  "biome",
  "check",
  "checks",
  "verify",
  "run_checks"
]);

// Paths controlling discovery are part of the suite, even without a file target.
const DISCOVERY_FLAGS = new Set(["--config", "--root", "--dir", "--cwd", "--prefix", "-c"]);

const DEFAULT_FILTER_VALUE_FLAGS = new Set([
  "-t",
  "--testnamepattern",
  "--test-name-pattern",
  "--test-skip-pattern",
  "-k",
  "--grep",
  "-g",
  "--fgrep",
  "--filter",
  "-f",
  "-m",
  "--mark",
  "--tag",
  "--tags",
  "--group",
  "--suite",
  "--case",
  "--match",
  "--select",
  "--test-match",
  "--test-filter",
  "-run",
  "--run",
  "-skip",
  "--skip"
]);

const DEFAULT_SELECTOR_VALUE_FLAGS = new Set(["-p", "--project", "-w", "--workspace"]);

const DEFAULT_NARROWING_BOOL_FLAGS = new Set([
  "--only",
  "--only-failures",
  "--lf",
  "--last-failed",
  "--ff",
  "--failed-first",
  "--changed",
  "--onlychanged",
  "--only-changed",
  "--related",
  "--exact"
]);

const DEFAULT_IGNORED_VALUE_FLAGS = new Set([
  "--reporter",
  "-r",
  "--config",
  "-c",
  "--timeout",
  "--test-timeout",
  "--workers",
  "--maxworkers",
  "--max-workers",
  "--pool",
  "--tb",
  "--maxfail",
  "--dir",
  "--root",
  "--cwd",
  "--prefix",
  "--env",
  "--environment",
  "--output",
  "-o"
]);

const GENERIC_CLI_BOOL_FLAGS = new Set([
  "--all",
  "--bail",
  "--check",
  "--ci",
  "--color",
  "--coverage",
  "--debug",
  "--dry-run",
  "--fail-fast",
  "--fix",
  "--force",
  "--full",
  "--help",
  "--json",
  "--list",
  "--no-color",
  "--quiet",
  "--recursive",
  "--run",
  "--short",
  "--silent",
  "--strict",
  "--summary",
  "--verbose",
  "--version",
  "--watch",
  "--yes"
]);

function isSinglePipe(s, i) {
  return s[i] === "|" && s[i + 1] !== "|" && s[i - 1] !== "|" ? 1 : 0;
}

export function stripCheckDurationSuffix(name = "") {
  const collapsed = String(name || "").replace(/\s+/g, " ").trim();
  if (!collapsed) return "";
  return collapsed.replace(CHECK_DURATION_SUFFIX_RE, "").trim();
}

/**
 * Unwrap a single outer double- or single-quoted wrapper string (e.g. host JSON-encoded
 * tool args or shell-quoted command wrappers) without corrupting multi-token commands
 * such as `"C:\Program Files\nodejs\node.exe" "tests/a.test.mjs"` or `'echo a' && 'echo b'`.
 */
export function unwrapQuotedWrapperArg(val) {
  if (typeof val !== "string") return "";
  const trimmed = val.trim();
  if (trimmed.length < 2) return trimmed;
  const q = trimmed[0];
  if ((q !== '"' && q !== "'") || trimmed[trimmed.length - 1] !== q) {
    return trimmed;
  }
  if (q === '"') {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === "string") return parsed.trim();
    } catch {
      // Fall through to quote-balanced shell unwrapping (handles Windows paths & PS backtick escapes)
    }
  }
  let closedAt = -1;
  for (let i = 1; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (q === '"') {
      if (ch === "`" && i + 1 < trimmed.length && (trimmed[i + 1] === '"' || trimmed[i + 1] === "`")) {
        i++;
        continue;
      }
      if (ch === "\\" && i + 1 < trimmed.length && (trimmed[i + 1] === "\\" || trimmed[i + 1] === '"')) {
        if (trimmed[i + 1] === "\\") {
          i++;
          continue;
        }
        const atEnd = i + 2 === trimmed.length;
        if (!atEnd || !WIN_DRIVE_OR_UNC_PATH_BEFORE_TRAILING_BS_RE.test(trimmed.slice(1, i))) {
          i++;
          continue;
        }
      }
    }
    if (ch === q) {
      closedAt = i;
      break;
    }
  }
  if (closedAt === trimmed.length - 1) {
    const inner = trimmed.slice(1, -1);
    return q === "'" ? inner.trim() : inner.replace(/\\"/g, '"').replace(/`"/g, '"').trim();
  }
  return trimmed;
}

function hasEvenRemainingDoubleQuotes(str, startIdx) {
  let count = 0;
  let inSingle = false;
  let inDouble = false;
  for (let j = startIdx; j < str.length; j++) {
    const c = str[j];
    if (inSingle) {
      if (c === "'") inSingle = false;
      continue;
    }
    if (!inDouble && c === "'") {
      inSingle = true;
      continue;
    }
    if (inDouble) {
      if (c === "`" && j + 1 < str.length && (str[j + 1] === '"' || str[j + 1] === "`")) {
        j++;
        continue;
      }
      if (c === "\\" && j + 1 < str.length) {
        if (str[j + 1] === "\\") {
          j++;
          continue;
        }
        if (str[j + 1] === '"') {
          const after = str[j + 2];
          if (after !== undefined && !/[\s;|&<>)]/.test(after)) {
            j++;
            continue;
          }
        }
      }
    }
    if (c === '"') {
      count += 1;
      inDouble = !inDouble;
    }
  }
  return count % 2 === 0;
}

export function splitOutsideQuotesWithOps(str, isSepFn) {
  const parts = [];
  const ops = [];
  let cur = "";
  let quote = "";
  let quoteStartIdx = -1;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (quote) {
      if (quote === '"') {
        if (ch === "`" && i + 1 < str.length && (str[i + 1] === '"' || str[i + 1] === "`")) {
          cur += ch + str[++i];
          continue;
        }
        if (ch === "\\" && i + 1 < str.length) {
          if (str[i + 1] === "\\") {
            cur += ch + str[++i];
            continue;
          }
          if (str[i + 1] === '"') {
            const quoteContent = str.slice(quoteStartIdx + 1, i);
            const nextAfter = str[i + 2];
            const atTokenEnd = nextAfter === undefined || /[\s;|&<>)]/.test(nextAfter);
            const isWinTrailingBs =
              atTokenEnd &&
              (WIN_DRIVE_OR_UNC_PATH_BEFORE_TRAILING_BS_RE.test(quoteContent) ||
                (WIN_REL_PATH_BEFORE_TRAILING_BS_RE.test(quoteContent) &&
                  hasEvenRemainingDoubleQuotes(str, i + 2)));
            if (!isWinTrailingBs) {
              cur += ch + str[++i];
              continue;
            }
          }
        }
      }
      cur += ch;
      if (ch === quote) {
        quote = "";
        quoteStartIdx = -1;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      quoteStartIdx = i;
      cur += ch;
      continue;
    }
    const sepLen = isSepFn(str, i);
    if (sepLen > 0) {
      if (cur.trim()) {
        parts.push(cur.trim());
        ops.push(str.slice(i, i + sepLen));
      }
      cur = "";
      i += sepLen - 1;
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) {
    parts.push(cur.trim());
  } else if (ops.length > 0 && ops.length >= parts.length) {
    ops.pop();
  }
  return { parts, ops };
}

export function splitOutsideQuotes(str, isSepFn) {
  // A stage without a pipe needs no quote-aware pipeline scan.
  if (isSepFn === isSinglePipe && !str.includes("|")) {
    const part = str.trim();
    return part ? [part] : [];
  }
  return splitOutsideQuotesWithOps(str, isSepFn).parts;
}

export function splitShellArgsSimple(text = "") {
  const out = [];
  let cur = "";
  let quote = "";
  const s = String(text || "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === quote) {
        quote = "";
      } else if (ch === "\\" && quote === '"' && i + 1 < s.length && (s[i + 1] === '"' || s[i + 1] === "\\")) {
        cur += s[++i];
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur) {
        out.push(cur);
        cur = "";
      }
      continue;
    }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

export function unwrapShellPayloadToken(payload) {
  const s = String(payload || "")
    .replace(/\s+2>&1\s*$/g, "")
    .replace(/\s+2>(?:\/dev\/null|\$null|nul)\s*$/gi, "")
    .trim();
  if (!s) return "";
  if (s.length >= 2 && (s[0] === '"' || s[0] === "'")) {
    const q = s[0];
    let closedAt = -1;
    for (let i = 1; i < s.length; i++) {
      const ch = s[i];
      if (q === '"') {
        if (ch === "`" && i + 1 < s.length && (s[i + 1] === '"' || s[i + 1] === "`")) {
          i++;
          continue;
        }
        if (ch === "\\" && i + 1 < s.length && (s[i + 1] === "\\" || s[i + 1] === '"')) {
          if (s[i + 1] === "\\") {
            i++;
            continue;
          }
          const atEnd = i + 2 === s.length;
          if (!atEnd || !WIN_DRIVE_OR_UNC_PATH_BEFORE_TRAILING_BS_RE.test(s.slice(1, i))) {
            i++;
            continue;
          }
        }
      }
      if (ch === q) {
        closedAt = i;
        break;
      }
    }
    if (closedAt === s.length - 1) {
      const inner = s.slice(1, -1);
      if (q === "'") return inner.trim();
      return inner.replace(/\\"/g, '"').replace(/`"/g, '"').trim();
    }
    return "";
  }
  return s;
}

export function stripExecPathPrefix(stageStr) {
  const quotedExec = stageStr.match(/^("([^"]+)"|'([^']+)')(?:\s+(.*))?$/);
  if (quotedExec) {
    const rawExec = quotedExec[2] ?? quotedExec[3] ?? "";
    const rest = quotedExec[4] || "";
    if (!/(?:^|[\\/])scripts[\\/]/i.test(rawExec) && /[\\/]/.test(rawExec)) {
      const base = rawExec.replace(/^.*[\\/]/, "");
      return rest ? `${base} ${rest}` : base;
    }
    return stageStr;
  }
  const unquotedExec = stageStr.match(/^([^\s"']+)(?:\s+(.*))?$/);
  if (unquotedExec) {
    const rawExec = unquotedExec[1];
    const rest = unquotedExec[2] || "";
    if (!/(?:^|[\\/])scripts[\\/]/i.test(rawExec) && /[\\/]/.test(rawExec)) {
      const base = rawExec.replace(/^.*[\\/]/, "");
      return rest ? `${base} ${rest}` : base;
    }
  }
  return stageStr;
}

export function normalizeStageCommandHead(stage) {
  let s = String(stage || "").trim();
  if (!s) return "";
  s = s.replace(/^&\s+/, "");
  while (true) {
    s = stripExecPathPrefix(s);
    const envCmd = s.match(/^(?:env|cross-env)(?:\s+(?:-u\s+\S+|-i))*\s+(.*)$/i);
    if (envCmd) {
      s = envCmd[1].trim();
      continue;
    }
    const assign = s.match(/^[a-z_][a-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]+)\s+(.*)$/i);
    if (assign) {
      s = assign[1].trim();
      continue;
    }
    break;
  }
  return stripExecPathPrefix(s);
}

export function stripRunnerPrefix(normalizedHead) {
  return String(normalizedHead || "").replace(RUNNER_PREFIX_RE, "").trim();
}

export function cleanPipeStageHead(stage) {
  return normalizeStageCommandHead(
    String(stage || "")
      .replace(/\b2>&1\b/g, "")
      .replace(/\b[12]>(?:\/dev\/null|\$null|nul|\S+)\b/gi, "")
      .trim()
  );
}

export function unwrapSingleShellWrapperClause(clause) {
  const stages = splitOutsideQuotes(String(clause || "").trim(), isSinglePipe);
  if (stages.length !== 1) return "";
  const head = normalizeStageCommandHead(stages[0]);
  const m = head.match(SHELL_WRAPPER_CMD_RE);
  if (!m || !m[1]) return "";
  return unwrapShellPayloadToken(m[1]);
}

export function splitShellClauses(commandText, depth = 0) {
  if (!commandText || typeof commandText !== "string") return { clauses: [], operators: [] };
  const cleaned = depth === 0 ? unwrapQuotedWrapperArg(commandText).trim() : commandText.trim();
  if (!cleaned) return { clauses: [], operators: [] };
  const { parts, ops } = splitOutsideQuotesWithOps(cleaned, (s, i) => {
    if (s[i] === ";") return 1;
    if ((s[i] === "&" && s[i + 1] === "&") || (s[i] === "|" && s[i + 1] === "|")) return 2;
    return 0;
  });
  if (depth >= 2 || parts.length === 0) {
    return { clauses: parts, operators: ops };
  }
  const expandedClauses = [];
  const expandedOps = [];
  for (let idx = 0; idx < parts.length; idx++) {
    const unwrapped = unwrapSingleShellWrapperClause(parts[idx]);
    if (unwrapped && unwrapped !== parts[idx]) {
      const sub = splitShellClauses(unwrapped, depth + 1);
      if (sub.clauses.length > 0) {
        for (let j = 0; j < sub.clauses.length; j++) {
          expandedClauses.push(sub.clauses[j]);
          if (j < sub.operators.length) expandedOps.push(sub.operators[j]);
        }
        if (idx < ops.length) expandedOps.push(ops[idx]);
        continue;
      }
    }
    expandedClauses.push(parts[idx]);
    if (idx < ops.length) expandedOps.push(ops[idx]);
  }
  return { clauses: expandedClauses, operators: expandedOps };
}

export function getTrailingSemicolonSegment(commandText) {
  const { clauses, operators } = splitShellClauses(commandText);
  if (clauses.length === 0) return { clauses: [], operators: [] };
  let lastSemi = -1;
  for (let i = 0; i < operators.length; i++) {
    if (operators[i] === ";") lastSemi = i;
  }
  if (lastSemi < 0) return { clauses, operators };
  return {
    clauses: clauses.slice(lastSemi + 1),
    operators: operators.slice(lastSemi + 1)
  };
}

export function unwrapPsPrevOkClause(clause) {
  const m = String(clause || "").trim().match(PS_IF_PREV_OK_BLOCK_RE);
  return m ? m[1].trim() : "";
}

export function getFailFastTrailingClauses(commandText) {
  const { clauses, operators } = splitShellClauses(commandText);
  if (clauses.length === 0) return { clauses: [], operators: [] };
  const segments = [];
  let curClauses = [clauses[0]];
  let curOps = [];
  for (let i = 0; i < operators.length; i++) {
    if (operators[i] === ";") {
      segments.push({ clauses: curClauses, operators: curOps });
      curClauses = [clauses[i + 1]];
      curOps = [];
    } else {
      curOps.push(operators[i]);
      curClauses.push(clauses[i + 1]);
    }
  }
  segments.push({ clauses: curClauses, operators: curOps });

  const collected = [];
  const collectedOps = [];
  let idx = segments.length - 1;
  while (idx >= 0) {
    const seg = segments[idx];
    const singleRaw = seg.clauses.length === 1 ? seg.clauses[0].trim() : "";
    if (singleRaw && PS_FAILFAST_ABORT_RE.test(singleRaw)) {
      idx -= 1;
      continue;
    }
    const unwrappedOk = singleRaw ? unwrapPsPrevOkClause(singleRaw) : "";
    if (unwrappedOk) {
      const inner = getFailFastTrailingClauses(unwrappedOk);
      collected.unshift(...inner.clauses);
      collectedOps.unshift(...inner.operators);
      idx -= 1;
      continue;
    }
    collected.unshift(...seg.clauses);
    collectedOps.unshift(...seg.operators);
    if (idx > 0) {
      const prevSeg = segments[idx - 1];
      const prevSingle = prevSeg.clauses.length === 1 ? prevSeg.clauses[0].trim() : "";
      if (prevSingle && PS_FAILFAST_ABORT_RE.test(prevSingle)) {
        idx -= 1;
        continue;
      }
    }
    break;
  }
  return { clauses: collected, operators: collectedOps };
}

export function isPureSetupClause(clause) {
  const trimmed = String(clause || "").trim();
  if (!trimmed) return false;
  const stages = splitOutsideQuotes(trimmed, isSinglePipe);
  if (stages.length !== 1) return false;
  return PURE_SETUP_CLAUSE_RE.test(trimmed);
}

export function isReadOnlyClause(clause) {
  const trimmed = String(clause || "").trim();
  if (!trimmed) return false;
  const stages = splitOutsideQuotes(trimmed, isSinglePipe);
  if (stages.length === 0) return false;
  const head = normalizeStageCommandHead(stages[0]);
  return READ_ONLY_STAGE_HEAD_RE.test(head);
}

export function isFilterStageHead(stageHead) {
  return Boolean(stageHead && FILTER_STAGE_CMD_RE.test(String(stageHead)));
}

export function clauseHasFilterStage(clause) {
  const trimmed = String(clause || "").trim();
  if (!trimmed) return false;
  const stages = splitOutsideQuotes(trimmed, isSinglePipe);
  for (const rawStage of stages) {
    const cleanedStage = rawStage
      .replace(/\b2>&1\b/g, "")
      .replace(/\b2>(?:\/dev\/null|\$null|nul)\b/gi, "")
      .trim();
    const norm = normalizeStageCommandHead(cleanedStage);
    if (norm && FILTER_STAGE_CMD_RE.test(norm)) return true;
  }
  return false;
}

export function extractFinalPipelineStage(commandText) {
  if (!commandText || typeof commandText !== "string") return "";
  const { clauses } = splitShellClauses(commandText);
  if (clauses.length === 0) return "";
  const lastClause = clauses[clauses.length - 1];
  const stages = splitOutsideQuotes(lastClause, isSinglePipe);
  if (stages.length === 0) return "";
  const cleanedStage = stages[stages.length - 1]
    .replace(/\b2>&1\b/g, "")
    .replace(/\b2>(?:\/dev\/null|\$null|nul)\b/gi, "")
    .trim();
  return normalizeStageCommandHead(cleanedStage);
}

export function isFilterTerminalCommand(commandText) {
  const finalStage = extractFinalPipelineStage(commandText);
  return isFilterStageHead(finalStage);
}

export function isZeroMatchFilterCommand(commandText) {
  if (!commandText || typeof commandText !== "string") return false;
  const { clauses, operators } = splitShellClauses(commandText);
  if (clauses.length === 0) return false;
  if (operators.includes("||")) return false;
  if (operators.includes("&&")) {
    for (let idx = 0; idx < clauses.length - 1; idx++) {
      if (!isPureSetupClause(clauses[idx])) return false;
    }
  }
  const lastClause = clauses[clauses.length - 1];
  const stages = splitOutsideQuotes(lastClause, isSinglePipe);
  if (stages.length === 0) return false;
  const finalStage = normalizeStageCommandHead(
    stages[stages.length - 1]
      .replace(/\b2>&1\b/g, "")
      .replace(/\b2>(?:\/dev\/null|\$null|nul)\b/gi, "")
      .trim()
  );
  return isFilterStageHead(finalStage);
}

function matchesVerifyScriptStage(boundedStage) {
  const tokens = splitShellArgsSimple(boundedStage);
  if (tokens.length === 0) return false;
  if (DART_TOOLS.has(tokens[0].replace(/\.(?:exe|bat|cmd)$/i, "").toLowerCase())) return tokens.includes("test");
  let idx = 0;
  if (VERIFY_SCRIPT_INTERPRETER_RE.test(tokens[0])) {
    idx = 1;
    while (idx < tokens.length) {
      const tok = tokens[idx];
      if (/^-ExecutionPolicy$/i.test(tok)) {
        idx += 2;
      } else if (/^-[a-zA-Z0-9-]+$/.test(tok)) {
        idx += 1;
      } else {
        break;
      }
    }
  }
  if (idx >= tokens.length) return false;
  return VERIFY_SCRIPT_PATH_RE.test(tokens[idx]) ||
    (idx > 0 && /(?:^|[\\/])(?:[^\\/]+\.(?:test|spec)|(?:tests?|specs?)[\\/].+)\.[cm]?[jt]sx?$/i.test(tokens[idx]));
}

export function matchesRealVerifyStage(strippedStage) {
  if (!strippedStage) return false;
  const bounded = String(strippedStage).slice(0, MAX_REAL_VERIFY_STAGE_LEN);
  if (REAL_VERIFY_STAGE_RE.test(bounded)) return true;
  return matchesVerifyScriptStage(bounded);
}

export function isRealVerifyCommand(cmdStr) {
  const { clauses } = splitShellClauses(cmdStr);
  if (clauses.length === 0) return false;
  for (const rawClause of clauses) {
    const unwrapped = unwrapPsPrevOkClause(rawClause);
    const subClauses = unwrapped ? splitShellClauses(unwrapped).clauses : [rawClause];
    for (const clause of subClauses) {
      if (isPureSetupClause(clause) || PS_FAILFAST_ABORT_RE.test(String(clause || "").trim())) {
        continue;
      }
      const stages = splitOutsideQuotes(clause, isSinglePipe);
      for (const rawStage of stages) {
        const head = cleanPipeStageHead(rawStage);
        if (!head) continue;
        const stripped = stripRunnerPrefix(head.replace(XARGS_PREFIX_RE, "").trim());
        if (matchesRealVerifyStage(stripped)) return true;
      }
    }
  }
  return false;
}

export function isConvergingVerifyCommand(cmdStr) {
  const { clauses, operators } = getFailFastTrailingClauses(cmdStr);
  if (clauses.length === 0 || operators.includes("||")) return false;
  for (const clause of clauses) {
    if (isPureSetupClause(clause) || clauseHasFilterStage(clause)) continue;
    const stages = splitOutsideQuotes(clause, isSinglePipe);
    for (const rawStage of stages) {
      const head = cleanPipeStageHead(rawStage);
      if (!head) continue;
      const stripped = stripRunnerPrefix(head.replace(XARGS_PREFIX_RE, "").trim());
      if (matchesRealVerifyStage(stripped)) return true;
    }
  }
  return false;
}

function isSafeDownstreamInspectionStage(stage) {
  const head = cleanPipeStageHead(stage);
  if (!head) return false;
  if (FILTER_STAGE_CMD_RE.test(head)) return false;
  const unwrapped = stripRunnerPrefix(head.replace(XARGS_PREFIX_RE, "").trim());
  if (matchesRealVerifyStage(unwrapped)) return false;
  return SAFE_INSPECTION_PIPE_STAGE_RE.test(head);
}

export function isPureInspectionClause(clause) {
  const trimmed = String(clause || "").trim();
  if (!trimmed || clauseHasFilterStage(trimmed)) return false;
  const stages = splitOutsideQuotes(trimmed, isSinglePipe);
  if (stages.length === 0) return false;
  const head = cleanPipeStageHead(stages[0]);
  if (!PURE_INSPECTION_STAGE_HEAD_RE.test(head)) return false;
  for (let i = 1; i < stages.length; i++) {
    if (!isSafeDownstreamInspectionStage(stages[i])) return false;
  }
  return true;
}

export function isInlineProbeClause(clause) {
  const trimmed = String(clause || "").trim();
  if (!trimmed || clauseHasFilterStage(trimmed)) return false;
  const stages = splitOutsideQuotes(trimmed, isSinglePipe);
  if (stages.length === 0) return false;
  const head = cleanPipeStageHead(stages[0]);
  if (!ADHOC_INLINE_PROBE_STAGE_RE.test(head)) return false;
  for (let i = 1; i < stages.length; i++) {
    if (!isSafeDownstreamInspectionStage(stages[i])) return false;
  }
  return true;
}

export function classifyCheckKind(name = "", cmd = "") {
  const combined = `${name || ""} ${cmd || ""}`.trim();
  if (!combined) return "check";
  if (TEST_RUNNER_CMD_RE.test(cmd || "")) return "test";
  if (
    BUILD_CHECK_KIND_RE.test(combined) &&
    !/\b(?:vitest|jest|pytest|mocha|ava|playwright|cypress|unittest|rspec|phpunit|node\s+--test|npm\s+(?:t|test))\b/i.test(
      combined
    )
  ) {
    return "build";
  }
  if (/\b(?:test|tests|spec|e2e|smoke|unit|integration|vitest|jest|pytest|mocha)\b/i.test(combined)) {
    return "test";
  }
  return "check";
}

export function formatCheckDisplayName(name = "", cmd = "") {
  const cleanName = stripCheckDurationSuffix(name);
  if (cleanName) return truncateUtf8Safe(cleanName, 80);
  const cleanCmd = String(cmd || "").replace(/\s+/g, " ").trim();
  if (cleanCmd) return truncateUtf8Safe(cleanCmd, 80);
  return "check";
}

export function isAdhocInspectionRunCheckBlock(name = "", commandText = "") {
  const cleanCmd = unwrapQuotedWrapperArg(String(commandText || "")).trim();
  if (!cleanCmd) return false;
  const cleanName = stripCheckDurationSuffix(name);
  if (cleanName && REAL_VERIFY_NAME_RE.test(cleanName)) return false;
  if (classifyCheckKind(cleanName, cleanCmd) !== "check") return false;
  if (isRealVerifyCommand(cleanCmd)) return false;
  const { clauses } = splitShellClauses(cleanCmd);
  const nonSetup = clauses.filter((c) => !isPureSetupClause(c));
  if (nonSetup.length === 0) return false;
  if (nonSetup.every((c) => isPureInspectionClause(c))) return true;
  const allInspectionOrProbe = nonSetup.every((c) => isPureInspectionClause(c) || isInlineProbeClause(c));
  if (!allInspectionOrProbe) return false;
  const hasPureInspectionClause = nonSetup.some((c) => isPureInspectionClause(c));
  const hasInspectionName = Boolean(cleanName && ADHOC_INSPECTION_NAME_RE.test(cleanName));
  return hasPureInspectionClause || hasInspectionName;
}

export function isNonConvergingPassCommand(commandText) {
  if (!commandText || typeof commandText !== "string" || !commandText.trim()) return false;
  const { clauses, operators } = getFailFastTrailingClauses(commandText);
  if (clauses.length === 0) return false;
  if (operators.includes("||")) return true;
  const nonSetup = clauses.filter((c) => !isPureSetupClause(c));
  if (nonSetup.length === 0) return true;
  return nonSetup.every((c) => isReadOnlyClause(c) || clauseHasFilterStage(c));
}

// Apply filesystem rules to file paths, never to the pattern or node id.
// The old spelling is only used to authenticate pre-upgrade evidence.
function normalizeCheckTargetToken(raw, legacy) {
  const token = String(raw || "").trim();
  const { base, sub } = legacy ? { base: token, sub: "" } : splitCheckTargetSubSelector(token);
  const file = base.replace(/^["']+|["']+$/g, "").replace(/\\/g, "/")
    .replace(/^\.\/+/, "").replace(/\/+$/, "");
  if (!file || [".", "...", "*", "**"].includes(file)) return "";
  return (legacy || process.platform === "win32" ? file.toLowerCase() : file) + sub;
}

function splitCheckTargetSubSelector(token = "") {
  const s = String(token || "");
  const doubleColonIdx = s.indexOf("::");
  if (doubleColonIdx > 0) {
    return { base: s.slice(0, doubleColonIdx), sub: s.slice(doubleColonIdx) };
  }
  const lineMatch = s.match(/^(.+?[./][^:]+)(:\d+(?::\d+)?)$/);
  if (lineMatch) {
    return { base: lineMatch[1], sub: lineMatch[2] };
  }
  return { base: s, sub: "" };
}

export function extractCheckIdentity(
  kind = "check",
  name = "",
  command = "",
  { missingDetails = false, batchKeys = null, primaryStage: precomputedStage = "", cwdKey = "",
    legacySelection = false, legacyScope = legacySelection } = {}
) {
  const safeKind = kind || classifyCheckKind(name, command);
  if (missingDetails) {
    const cleanBatchKeys = Array.isArray(batchKeys)
      ? Array.from(new Set(batchKeys.map((k) => String(k || "").trim()).filter(Boolean))).sort()
      : [];
    return {
      kind: safeKind,
      tool: "run_checks",
      targets: [],
      pathTargets: [],
      scopeSelectors: [],
      filters: [],
      isBroad: false,
      isMissingSummary: true,
      batchKeys: cleanBatchKeys,
      checkKey: cleanBatchKeys.length > 0 ? `run_checks:missing:${cleanBatchKeys.join(",")}` : "run_checks:missing"
    };
  }
  const cleanCmd = unwrapQuotedWrapperArg(String(command || "")).trim();
  let primaryStage = precomputedStage ? stripRunnerPrefix(normalizeStageCommandHead(precomputedStage)) : "";
  if (!primaryStage && cleanCmd) {
    const { clauses } = getFailFastTrailingClauses(cleanCmd);
    const candidateStages = [];
    for (let idx = clauses.length - 1; idx >= 0; idx--) {
      const clause = clauses[idx];
      if (isPureSetupClause(clause) || isReadOnlyClause(clause)) continue;
      const stages = splitOutsideQuotes(clause, isSinglePipe);
      if (stages.length > 0) {
        const stage0 = stages[0]
          .replace(/\b2>&1\b/g, "")
          .replace(/\b[12]>(?:\/dev\/null|\$null|nul|\S+)\b/gi, "")
          .trim();
        const normalizedStage = stripRunnerPrefix(normalizeStageCommandHead(stage0));
        if (normalizedStage) candidateStages.push(normalizedStage);
      }
    }
    if (candidateStages.length > 0) {
      if (candidateStages.length > 1 && (safeKind === "test" || safeKind === "build")) {
        const matchingKindStage = candidateStages.find((st) => classifyCheckKind("", st) === safeKind);
        primaryStage = matchingKindStage || candidateStages[0];
      } else {
        primaryStage = candidateStages[0];
      }
    }
  }

  let tool = "";
  let pathTargets = [];
  let scopeSelectors = [];
  let filters = [];
  let isBroad = false;

  if (primaryStage) {
    const rawTokens = splitShellArgsSimple(primaryStage);
    const headRaw = (rawTokens[0] || "").replace(/\\/g, "/");
    const head = headRaw.split("/").pop().replace(/\.(?:exe|cmd|bat|ps1|sh)$/i, "").toLowerCase();
    const rest = rawTokens.slice(1);

    const target = value => normalizeCheckTargetToken(value, legacySelection);
    const jestLike = head === "vitest" || head === "jest";
    const packageRunner = ["npm", "pnpm", "yarn", "bun"].includes(head);
    const configRunner = head === "playwright" || head === "pytest";
    // A custom environment is a module name. Only discovery paths use filesystem casing.
    const discovery = (flag, value) => "discovery:" + JSON.stringify([flag, flag === "--environment" ? value : target(value) || value]);
    const collectArgs = (
      argsList,
      {
        filterValueFlags = DEFAULT_FILTER_VALUE_FLAGS,
        selectorValueFlags = DEFAULT_SELECTOR_VALUE_FLAGS,
        narrowingBoolFlags = DEFAULT_NARROWING_BOOL_FLAGS,
        ignoredValueFlags = DEFAULT_IGNORED_VALUE_FLAGS,
        skipSubcommands = new Set(),
        parseFlagsAfterDoubleDash = false,
        positionalAsFilter = false,
        cargoTestMode = false,
        consumeUnknownLongFlagValues = false
      } = {}
    ) => {
      const paths = [];
      const selectors = [];
      const filt = [];
      const filter = (flag, value) => {
        if (legacySelection) {
          const v = target(value);
          if (v) filt.push("filter:" + v);
        } else {
          const option = jestLike && flag === "-t" ? "--testnamepattern" : flag;
          filt.push(JSON.stringify([option, value]));
        }
      };
      let afterDoubleDash = false;
      for (let idx = 0; idx < argsList.length; idx++) {
        const tok = argsList[idx];
        if (!tok) continue;
        if (!afterDoubleDash && tok === "--") {
          afterDoubleDash = true;
          continue;
        }
        if (!afterDoubleDash && idx === 0 && skipSubcommands.has(tok.toLowerCase())) {
          continue;
        }
        const canParseFlag = !afterDoubleDash || parseFlagsAfterDoubleDash;
        if (canParseFlag && tok.startsWith("-")) {
          const eqIdx = tok.indexOf("=");
          const flagName = (eqIdx >= 0 ? tok.slice(0, eqIdx) : tok).toLowerCase();
          const inlineVal = eqIdx >= 0 ? tok.slice(eqIdx + 1) : null;
          if (cargoTestMode) {
            if (flagName === "--test" || flagName === "--bin" || flagName === "--example") {
              const val = inlineVal !== null ? inlineVal : idx + 1 < argsList.length ? argsList[++idx] : "";
              const normVal = target(val);
              if (normVal) selectors.push(`cargo-target:${flagName.slice(2)}:${normVal}`);
              continue;
            }
            if (flagName === "--lib" || flagName === "--doc" || flagName === "--bins" || flagName === "--tests") {
              selectors.push(`cargo-target:${flagName.slice(2)}`);
              continue;
            }
            if (flagName === "-p" || flagName === "--package") {
              const val = inlineVal !== null ? inlineVal : idx + 1 < argsList.length ? argsList[++idx] : "";
              const normVal = target(val);
              if (normVal) selectors.push(`ws:${normVal}`);
              continue;
            }
            if (flagName === "--exact" || flagName === "--ignored") {
              filt.push(`narrow:${flagName}`);
              continue;
            }
          }
          const config = configRunner && (flagName === "-c" || flagName === "--config");
          const environment = flagName === "--environment" && (head === "vitest" || (packageRunner && safeKind === "test"));
          if ((!legacySelection && (jestLike || packageRunner) && DISCOVERY_FLAGS.has(flagName)) ||
              (!legacyScope && (config || environment))) {
            const value = inlineVal ?? argsList[++idx] ?? "";
            selectors.push(discovery((jestLike || configRunner) && flagName === "-c" ? "--config" : flagName, value));
            continue;
          }
          if (flagName === "--shard" || (!legacySelection && flagName === "--test-shard")) {
            const val = inlineVal !== null ? inlineVal : idx + 1 < argsList.length ? argsList[++idx] : "";
            const normVal = target(val);
            if (normVal) filt.push(`shard:${normVal}`);
            continue;
          }
          if (selectorValueFlags.has(flagName)) {
            const val = inlineVal !== null ? inlineVal : idx + 1 < argsList.length ? argsList[++idx] : "";
            const normVal = target(val);
            if (normVal) {
              const prefix = flagName === "-w" || flagName === "--workspace" ? "ws" : "project";
              selectors.push(`${prefix}:${normVal}`);
            }
            continue;
          }
          if (filterValueFlags.has(flagName)) {
            const val = inlineVal !== null ? inlineVal : idx + 1 < argsList.length ? argsList[++idx] : "";
            filter(flagName, val);
            continue;
          }
          if (narrowingBoolFlags.has(flagName)) {
            filt.push(`narrow:${flagName}`);
            continue;
          }
          if (ignoredValueFlags.has(flagName)) {
            if (inlineVal === null && idx + 1 < argsList.length && !argsList[idx + 1].startsWith("-")) {
              idx += 1;
            }
            continue;
          }
          if (
            consumeUnknownLongFlagValues &&
            inlineVal === null &&
            /^--[a-z0-9][a-z0-9_-]*$/i.test(flagName) &&
            !flagName.startsWith("--no-") &&
            !GENERIC_CLI_BOOL_FLAGS.has(flagName) &&
            idx + 1 < argsList.length
          ) {
            const nextTok = argsList[idx + 1];
            if (nextTok && !nextTok.startsWith("-") && !/[\\/.]/.test(nextTok)) {
              idx += 1;
            }
          }
          continue;
        }
        if (positionalAsFilter) filter("", tok);
        else {
          const file = target(tok);
          if (file) paths.push(file);
        }
      }
      return {
        pathTargets: Array.from(new Set(paths)).sort(),
        scopeSelectors: Array.from(new Set(selectors)).sort(),
        filters: Array.from(new Set(filt)).sort()
      };
    };

    if (packageRunner) {
      let idx = 0;
      const wsTargets = [];
      while (idx < rest.length && rest[idx].startsWith("-")) {
        const flag = rest[idx].toLowerCase();
        if (flag === "-w" || flag === "--workspace" || flag === "--filter" || flag === "-f") {
          if (idx + 1 < rest.length) {
            const normWs = target(rest[++idx]);
            if (normWs) wsTargets.push(`ws:${normWs}`);
          }
        } else if (flag.startsWith("--workspace=") || flag.startsWith("--filter=")) {
          const normWs = target(rest[idx].slice(flag.indexOf("=") + 1));
          if (normWs) wsTargets.push(`ws:${normWs}`);
        } else if (!legacySelection && DISCOVERY_FLAGS.has(flag.split("=", 1)[0])) {
          const option = flag.split("=", 1)[0];
          const value = flag.includes("=") ? rest[idx].slice(option.length + 1) : rest[++idx] || "";
          wsTargets.push(discovery("package:" + option, value));
        } else if (flag === "--prefix" || flag === "--cwd" || flag === "--dir" || flag === "-c") {
          if (idx + 1 < rest.length) idx += 1;
        }
        idx += 1;
      }
      let sub = rest[idx] || "";
      let afterSub = rest.slice(idx + 1);
      if (/^run(?:-script)?$/i.test(sub)) {
        sub = afterSub[0] || "";
        afterSub = afterSub.slice(1);
      }
      if (legacyScope) sub = sub.toLowerCase();
      const parsed = collectArgs(afterSub, {
        parseFlagsAfterDoubleDash: true,
        narrowingBoolFlags: new Set([...DEFAULT_NARROWING_BOOL_FLAGS, "-o"]),
        ignoredValueFlags: new Set(Array.from(DEFAULT_IGNORED_VALUE_FLAGS).filter((f) => f !== "-o"))
      });
      pathTargets = parsed.pathTargets;
      filters = parsed.filters;
      if (sub === "t" || sub === "test") {
        tool = "pkg-test";
        scopeSelectors = Array.from(new Set([...wsTargets, ...parsed.scopeSelectors])).sort();
        isBroad = pathTargets.length === 0 && scopeSelectors.length === 0 && filters.length === 0;
      } else if (sub === "build") {
        tool = "pkg-build";
        scopeSelectors = Array.from(new Set([...wsTargets, ...parsed.scopeSelectors])).sort();
        isBroad = pathTargets.length === 0 && scopeSelectors.length === 0 && filters.length === 0;
      } else if (sub) {
        tool = "pkg-script";
        scopeSelectors = Array.from(new Set([`script:${sub}`, ...wsTargets, ...parsed.scopeSelectors])).sort();
        isBroad = false;
      } else {
        tool = head;
        scopeSelectors = Array.from(new Set([...wsTargets, ...parsed.scopeSelectors])).sort();
        isBroad = pathTargets.length === 0 && scopeSelectors.length === 0 && filters.length === 0;
      }
    } else if (head === "node") {
      const hasTestFlag = rest.some((t) => t === "--test");
      if (hasTestFlag) {
        tool = "node-test";
        const parsed = collectArgs(rest, {
          filterValueFlags: new Set(["--test-name-pattern", "--test-skip-pattern"]),
          selectorValueFlags: new Set(),
          narrowingBoolFlags: new Set(["--test-only"]),
          ignoredValueFlags: new Set([
            "--test-reporter",
            "--test-reporter-destination",
            "--test-concurrency",
            "--test-timeout",
            "--import",
            "--loader",
            "--require",
            "-r",
            "--conditions",
            "-c"
          ]),
          parseFlagsAfterDoubleDash: true
        });
        pathTargets = parsed.pathTargets;
        scopeSelectors = parsed.scopeSelectors;
        filters = parsed.filters;
        isBroad = pathTargets.length === 0 && scopeSelectors.length === 0 && filters.length === 0;
      } else {
        tool = "node";
        const parsed = collectArgs(rest, { consumeUnknownLongFlagValues: true });
        pathTargets = parsed.pathTargets;
        scopeSelectors = parsed.scopeSelectors;
        filters = parsed.filters;
        isBroad = pathTargets.length === 0 && scopeSelectors.length === 0 && filters.length === 0;
      }
    } else if (DART_TOOLS.has(head) && rest.includes("test")) {
      tool = head;
      // Dart's default suite is test/, not the whole workspace. Keep unknown
      // selectors opaque and exact, including case and spaces inside quotes.
      if (rest[0] === "test" && !rest.some(arg => arg.startsWith("-") || arg.includes("|"))) {
        pathTargets = rest.length === 1 ? ["test"] :
          rest.slice(1).map(p => p.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, ""));
      } else {
        filters = ["filter:selection-" + sha256Hex(JSON.stringify(rest)).slice(0, 24)];
      }
    } else if (head === "cargo") {
      const sub = (rest[0] || "").toLowerCase();
      tool = sub ? `cargo-${sub}` : "cargo";
      const isCargoTest = sub === "test" || sub === "nextest";
      const parsed = collectArgs(rest.slice(sub ? 1 : 0), {
        parseFlagsAfterDoubleDash: isCargoTest,
        positionalAsFilter: isCargoTest,
        cargoTestMode: isCargoTest
      });
      pathTargets = parsed.pathTargets;
      scopeSelectors = parsed.scopeSelectors;
      filters = parsed.filters;
      isBroad = pathTargets.length === 0 && scopeSelectors.length === 0 && filters.length === 0;
    } else if (head === "go") {
      const sub = (rest[0] || "").toLowerCase();
      tool = sub ? `go-${sub}` : "go";
      const parsed = collectArgs(rest.slice(sub ? 1 : 0), {
        narrowingBoolFlags: new Set([...DEFAULT_NARROWING_BOOL_FLAGS, "-short"])
      });
      pathTargets = parsed.pathTargets;
      scopeSelectors = parsed.scopeSelectors;
      filters = parsed.filters;
      isBroad = pathTargets.length === 0 && scopeSelectors.length === 0 && filters.length === 0;
    } else if (head === "dotnet" || head === "deno") {
      const sub = (rest[0] || "").toLowerCase();
      tool = sub ? `${head}-${sub}` : head;
      const parsed = collectArgs(rest.slice(sub ? 1 : 0), { parseFlagsAfterDoubleDash: true });
      pathTargets = parsed.pathTargets;
      scopeSelectors = parsed.scopeSelectors;
      filters = parsed.filters;
      isBroad = pathTargets.length === 0 && scopeSelectors.length === 0 && filters.length === 0;
    } else if (
      head === "vitest" ||
      head === "jest" ||
      head === "playwright" ||
      head === "cypress" ||
      head === "mocha" ||
      head === "pytest"
    ) {
      tool = head;
      const parsed = collectArgs(rest, {
        skipSubcommands:
          head === "vitest" || head === "playwright" || head === "cypress" ? new Set(["run", "test"]) : new Set(),
        parseFlagsAfterDoubleDash: true,
        narrowingBoolFlags: jestLike ? new Set([...DEFAULT_NARROWING_BOOL_FLAGS, "-o"]) : DEFAULT_NARROWING_BOOL_FLAGS,
        ignoredValueFlags: jestLike
          ? new Set(Array.from(DEFAULT_IGNORED_VALUE_FLAGS).filter((f) => f !== "-o"))
          : DEFAULT_IGNORED_VALUE_FLAGS
      });
      pathTargets = parsed.pathTargets;
      scopeSelectors = parsed.scopeSelectors;
      filters = parsed.filters;
      isBroad = pathTargets.length === 0 && scopeSelectors.length === 0 && filters.length === 0;
    } else if (
      head === "electron-vite" ||
      head === "vite" ||
      head === "next" ||
      head === "nuxt" ||
      head === "turbo" ||
      head === "nx"
    ) {
      const sub = (rest[0] || "").toLowerCase();
      tool = sub ? `${head}-${sub}` : head;
      const parsed = collectArgs(rest.slice(sub ? 1 : 0));
      pathTargets = parsed.pathTargets;
      scopeSelectors = parsed.scopeSelectors;
      filters = parsed.filters;
      isBroad = pathTargets.length === 0 && scopeSelectors.length === 0 && filters.length === 0;
    } else if (head) {
      tool = head;
      const parsed = collectArgs(rest, { consumeUnknownLongFlagValues: true });
      pathTargets = parsed.pathTargets;
      scopeSelectors = parsed.scopeSelectors;
      filters = parsed.filters;
      isBroad = pathTargets.length === 0 && scopeSelectors.length === 0 && filters.length === 0;
    }
  }

  const cleanName = stripCheckDurationSuffix(name).toLowerCase();
  if (!tool) {
    if (cleanName && !GENERIC_CHECK_NAMES.has(cleanName)) {
      tool = "named";
      scopeSelectors = [`name:${cleanName}`];
      isBroad = false;
    } else {
      tool = cleanName || safeKind;
      isBroad = true;
    }
  } else if (
    pathTargets.length === 0 &&
    scopeSelectors.length === 0 &&
    filters.length === 0 &&
    cleanName &&
    !GENERIC_CHECK_NAMES.has(cleanName) &&
    cleanName !== tool
  ) {
    const rawCmdLower = cleanCmd.toLowerCase();
    if (!rawCmdLower || (!rawCmdLower.includes(cleanName) && cleanName.length <= 40)) {
      scopeSelectors = [`name:${cleanName}`];
      isBroad = false;
    }
  }

  const targets = Array.from(new Set([...scopeSelectors, ...pathTargets, ...filters])).sort();
  // Legacy Dart keys treated "test" itself as a target, losing selectors.
  // Distinguish the new scope even when its only directory is named "test".
  const scope = DART_TOOLS.has(tool) ? "suite:" : "";
  // Exact selectors may contain separators, regexes or case-sensitive names.
  // Keep the v1.22.5 key format for unfiltered suites and ordinary file paths.
  const exact = !legacySelection && !scope && (filters.length ||
    scopeSelectors.some(s => s.startsWith("discovery:")) || pathTargets.some(p => /::|[|,]/.test(p)));
  const selection = exact ? "selection:" + sha256Hex(JSON.stringify([scopeSelectors, pathTargets, filters]))
    : scope + (targets.length ? targets.join("|") : "*");
  const checkKey = cwdKey + safeKind + ":" + tool + ":" + selection;
  return {
    kind: safeKind,
    tool,
    targets,
    pathTargets,
    scopeSelectors,
    filters,
    isBroad,
    isMissingSummary: false,
    checkKey
  };
}

function checkTargetCovers(passTarget, failTarget, directory) {
  if (!passTarget || !failTarget) return false;
  if (passTarget === failTarget) return true;
  const passHasPrefix = /^(?:filter|shard|narrow|script|ws|project|name|cargo-target):/.test(passTarget);
  const failHasPrefix = /^(?:filter|shard|narrow|script|ws|project|name|cargo-target):/.test(failTarget);
  if (passHasPrefix || failHasPrefix) return false;
  const passParts = splitCheckTargetSubSelector(passTarget);
  const failParts = splitCheckTargetSubSelector(failTarget);
  if (passParts.sub) {
    if (!failParts.sub) return false;
    if (passParts.sub !== failParts.sub && !failParts.sub.startsWith(`${passParts.sub}::`)) {
      return false;
    }
  }
  const pBase = passParts.base;
  const fBase = failParts.base;
  if (pBase === fBase) return true;
  if (!passParts.sub && fBase.startsWith(pBase + "/") && !fBase.split("/").includes("..")) return true;
  if (directory && path.isAbsolute(pBase) !== path.isAbsolute(fBase)) {
    const [abs, rel] = path.isAbsolute(pBase) ? [pBase, fBase] : [fBase, pBase];
    return abs.endsWith("/" + rel) && checkDirectoryKey(abs.slice(0, -rel.length)) === directory;
  }
  return false;
}

function areCheckToolsCompatibleForBroadPass(passId, failId) {
  if (!passId || !failId) return false;
  if (passId.tool === failId.tool) return true;
  if (passId.kind === "test" && passId.tool === "pkg-test") return JS_TEST_TOOLS.has(failId.tool);
  if (
    passId.kind === "build" &&
    passId.tool === "pkg-build" &&
    (failId.tool === "pkg-build" ||
      failId.tool.endsWith("-build") ||
      failId.tool === "webpack" ||
      failId.tool === "rollup" ||
      failId.tool === "esbuild" ||
      failId.tool === "tsup")
  ) {
    return true;
  }
  return false;
}

export function doesPassResolveFailure(passId, failId) {
  if (!passId || !failId) return false;
  if (failId.isMissingSummary) return false;
  if (passId.kind !== failId.kind) return false;
  if (checkDirectory(passId) !== checkDirectory(failId)) return false;
  if (passId.checkKey === failId.checkKey) return true;
  if (DART_TOOLS.has(failId.tool)) {
    // A suffix or basename can point to a different Dart package.
    return passId.tool === failId.tool && failId.pathTargets.length > 0 &&
      failId.pathTargets.every(file => passId.pathTargets.some(p => p && (p === file || file.startsWith(p + "/"))));
  }
  // A root run need not run nested packages. Check these boundaries before
  // accepting a broad suite or a command that selects only some projects.
  const passSelectors = passId.scopeSelectors || [];
  const failSelectors = failId.scopeSelectors || [];
  if (failSelectors.some(s => /^(?:discovery|ws|project):/.test(s) && !passSelectors.includes(s))) return false;
  if (passId.isBroad) {
    return areCheckToolsCompatibleForBroadPass(passId, failId);
  }
  if (failId.isBroad) {
    return false;
  }
  if (passId.tool !== failId.tool && passId.tool !== "named" && failId.tool !== "named") {
    return false;
  }
  const passFilters = Array.isArray(passId.filters) ? passId.filters : [];
  const failFilters = Array.isArray(failId.filters) ? failId.filters : [];
  if (passFilters.length && (passFilters.length !== failFilters.length || passFilters.some(pf => !failFilters.includes(pf)))) {
    return false;
  }
  if (passSelectors.some((ps) => !failSelectors.includes(ps))) {
    return false;
  }
  if (failSelectors.some((fs) => /^(?:script|name):/.test(fs) && !passSelectors.includes(fs))) {
    return false;
  }
  const passPaths = Array.isArray(passId.pathTargets) ? passId.pathTargets : [];
  const failPaths = Array.isArray(failId.pathTargets) ? failId.pathTargets : [];
  if (passPaths.length > 0) {
    if (failPaths.length === 0) return false;
    if (!failPaths.every((ft) => passPaths.some((pt) => checkTargetCovers(pt, ft, checkDirectory(passId))))) {
      return false;
    }
  }
  if (failPaths.length === 0 && failSelectors.length === 0 && failFilters.length === 0) {
    return false;
  }
  return true;
}

export function extractCompoundPassIdentities(kind = "check", name = "", command = "", cwdKey = "") {
  const identities = compoundIdentities(kind, name, command);
  if (!cwdKey) return identities;
  return identities.map(id => ({ ...id, checkKey: cwdKey + id.checkKey }));
}

function compoundIdentities(kind, name, command) {
  const cleanCmd = unwrapQuotedWrapperArg(String(command || "")).trim();
  if (cleanCmd) {
    const { clauses, operators } = getFailFastTrailingClauses(cleanCmd);
    if (operators.includes("||")) return [];
    const nonSetup = clauses.filter((c) => !isPureSetupClause(c));
    if (nonSetup.length === 0) return [];
    if (nonSetup.every((c) => isReadOnlyClause(c) || clauseHasFilterStage(c))) {
      return [];
    }
    const validClauses = nonSetup.filter((c) => !isReadOnlyClause(c) && !clauseHasFilterStage(c));
    const byKey = new Map();
    if (validClauses.length === 1) {
      const onlyStage = splitOutsideQuotes(validClauses[0], isSinglePipe)[0] || "";
      const stageClean = onlyStage
        .replace(/\b2>&1\b/g, "")
        .replace(/\b[12]>(?:\/dev\/null|\$null|nul|\S+)\b/gi, "")
        .trim();
      const singleId = extractCheckIdentity(kind, name, stageClean || cleanCmd);
      if (singleId && !singleId.isMissingSummary) byKey.set(singleId.checkKey, singleId);
      return Array.from(byKey.values());
    }
    const hasFilteredClause = nonSetup.some((c) => clauseHasFilterStage(c));
    if (!hasFilteredClause) {
      const primary = extractCheckIdentity(kind, name, cleanCmd);
      if (primary && !primary.isMissingSummary) {
        byKey.set(primary.checkKey, primary);
      }
    }
    for (const clause of validClauses) {
      const stages = splitOutsideQuotes(clause, isSinglePipe);
      if (stages.length === 0) continue;
      const stage0 = stages[0]
        .replace(/\b2>&1\b/g, "")
        .replace(/\b[12]>(?:\/dev\/null|\$null|nul|\S+)\b/gi, "")
        .trim();
      if (!stage0) continue;
      const clauseKind = classifyCheckKind("", stage0);
      const clauseId = extractCheckIdentity(clauseKind, "", stage0);
      if (clauseId && !clauseId.isMissingSummary && !byKey.has(clauseId.checkKey)) {
        byKey.set(clauseId.checkKey, clauseId);
      }
    }
    return Array.from(byKey.values());
  }
  const primary = extractCheckIdentity(kind, name, command);
  return primary && !primary.isMissingSummary ? [primary] : [];
}

// Fast resolves commands[i].cwd relative to the batch cwd. Keep only a
// digest of the normalized location in the key, including on the wire.
export function checkDirectory(entry) {
  return entry?.checkKey?.match(/^cwd:(?:[0-9a-f]{32}|unknown):/)?.[0] || "";
}

function checkPath(raw) {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (/^file:\/\//i.test(text)) {
    try { return fileURLToPath(text); } catch {}
  }
  if (/^~(?:[/\\]|$)/.test(text)) return path.join(os.homedir(), text.slice(2));
  return text;
}

export function checkDirectoryKey(raw, base = "") {
  const child = checkPath(raw);
  let dir = path.normalize(path.isAbsolute(child) ? child : path.join(base, child));
  if (dir.length > path.parse(dir).root.length && dir.endsWith(path.sep)) dir = dir.slice(0, -1);
  if (process.platform === "win32") dir = dir.toLowerCase();
  return dir === "." ? "" : "cwd:" + sha256Hex(dir).slice(0, 32) + ":";
}

export function runCheckCommands(raw, baseCwd = "", workspaceCwd = "") {
  if (typeof raw === "string") {
    const text = raw.trim();
    try { raw = text.startsWith("[") ? JSON.parse(text) : [text]; } catch { return []; }
  }
  if (!Array.isArray(raw)) return [];
  const workspace = checkPath(workspaceCwd);
  const requested = checkPath(baseCwd);
  const base = path.isAbsolute(requested) ? requested : path.join(workspace, requested);
  return raw.slice(0, 12).map(c => {
    const name = String(c?.name || "").trim();
    const command = String(typeof c === "string" ? c : c?.command || "").trim();
    const cwdKey = checkDirectoryKey(c?.cwd, base);
    return { name, command, ...(cwdKey ? { cwdKey } : {}) };
  }).filter(c => c.name || c.command);
}

// Fast emits both compact PASS rows and full blocks. Consume an echoed
// multiline command only when its lines match the request. A command may
// itself contain a heading, so this must happen before parsing the next row.
export function parseRunCheckBlocks(normalized, commands) {
  const lines = normalized.split("\n");
  const blocks = [];
  const multiline = commands.flatMap((c, i) => {
    if (!/[\r\n]/.test(c.command)) return [];
    return [{ name: c.name || "check-" + (i + 1), cmd: c.command, lines: c.command.split(/\r\n?|\n/) }];
  }).sort((a, b) => b.lines.length - a.lines.length);
  let current;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const compact = /^- \[PASS[^\]]*\]\s+(.+)$/.exec(line);
    if (compact) {
      let pass;
      for (const spec of multiline) {
        const prefix = spec.name + " (`";
        if (!compact[1].startsWith(prefix) || compact[1].slice(prefix.length) !== spec.lines[0]) continue;
        const last = spec.lines.length - 1;
        const suffix = spec.lines[last] + "`):";
        if (!lines[i + last]?.startsWith(suffix) ||
            !spec.lines.every((s, j) => !j || j === last || lines[i + j] === s)) continue;
        i += last;
        pass = { name: spec.name, cmd: spec.cmd, body: lines[i].slice(suffix.length).trim() };
        break;
      }
      if (!pass) {
        const parts = /^(.+?)(?:\s+\(`(.+?)`\))?:\s*(.*)$/.exec(compact[1]);
        if (parts) pass = { name: stripCheckDurationSuffix(parts[1]), cmd: (parts[2] || "").trim(), body: parts[3].trim() };
      }
      if (pass) {
        blocks.push({ ...pass, kind: "pass", exitCode: 0, rawLine: line });
        current = null;
        continue;
      }
    }
    const heading = /^## \[(PASS|FAIL|TIMEOUT|ERROR|SKIPPED)([^\]]*)\]\s*(.*)$/i.exec(line);
    if (!heading) {
      if (current) current.bodyLines.push(line);
      continue;
    }
    const kind = heading[1].toLowerCase();
    const exit = /exit\s+(\d+)/i.exec(heading[2]);
    const name = stripCheckDurationSuffix(heading[3]);
    let cmd = "";
    if (/^\$\s+/.test(lines[i + 1]?.trim())) {
      cmd = lines[++i].trim().replace(/^\$\s+/, "").trim();
      const echo = multiline.find(c => c.name === name && c.lines[0].trim() === cmd &&
        c.lines.every((s, j) => !j || lines[i + j] === s));
      if (echo) {
        i += echo.lines.length - 1;
        cmd = echo.cmd;
      }
    }
    current = { kind, name, cmd, exitCode: exit ? Number(exit[1]) : kind === "pass" ? 0 : null, rawLine: line, bodyLines: [] };
    blocks.push(current);
  }
  for (const block of blocks) {
    if (block.bodyLines) {
      block.body = block.bodyLines.join("\n").trim();
      delete block.bodyLines;
    }
  }
  return blocks;
}

// An all-green header is evidence for omitted PASS details only when
// it accounts for the exact request. A partial receipt proves its
// individually attributable results, never an unknown batch member.
export function completeRunChecksPass(commands, summary) {
  const header = /^Checks:\s*(\d+)\/(\d+)\s+passed(?:,\s*(\d+)\s+failed)?/i.exec(summary || "");
  return Boolean(header && commands?.length && Number(header[1]) === commands.length &&
    Number(header[2]) === commands.length && !Number(header[3]));
}

// Receipts echo the command, not its directory. Match before assigning
// credit for a pass. Only complete ordered batches can disambiguate two
// identical labels and commands in different directories by position.
export function bindCheckResults(commands, blocks, ordered = false) {
  if (!Array.isArray(blocks)) return [];
  if (!commands?.some(c => c?.cwdKey || /[\r\n]/.test(c?.command))) return blocks;
  return blocks.map((b, index) => {
    if (b.missingDetails) return b;
    const cmd = b.command || b.cmd;
    const named = b.name ? commands.filter((c, i) => (c.name || "check-" + (i + 1)) === b.name) : [];
    // Once a label identifies a request, a clipped or contradictory echo
    // must not borrow the command or directory of another labeled request.
    const candidates = cmd ? (named.length ? named : commands).filter(c => c.command === cmd) : named;
    const dirs = new Set(candidates.map(c => c.cwdKey || ""));
    const position = commands[ordered ? index : b.batchIndex];
    const cwdKey = dirs.size === 1 ? [...dirs][0] :
      candidates.includes(position) ? position.cwdKey || "" : null;
    return { ...b, cwdKey };
  });
}

export function extractBatchCheckIdentities(commands = [], blockResults = [], {
  passing = false, legacySelection = false, legacyScope = legacySelection
} = {}) {
  const byKey = new Map();
  const batchCommands = [];
  const addEntry = (rawName, rawCmd, cwdKey = "") => {
    if (cwdKey === null) return;
    const name = stripCheckDurationSuffix(rawName);
    const command = String(rawCmd || "").trim();
    if (!name && !command) return;
    const kind = classifyCheckKind(name, command);
    // A command listed in a successful batch may itself mask a failure
    // (filters, || true). Apply the same proof rule as a standalone check.
    if (passing) {
      for (const id of extractCompoundPassIdentities(kind, name, command, cwdKey)) byKey.set(id.checkKey, id);
      return;
    }
    const id = extractCheckIdentity(kind, name, command, { cwdKey, legacySelection, legacyScope });
    if (byKey.has(id.checkKey)) return;
    byKey.set(id.checkKey, id);
    if (batchCommands.length < 12) {
      batchCommands.push({
        name: truncateUtf8Safe(name, 60),
        command: truncateUtf8Safe(command, 120)
      });
    }
  };
  const cmdList = typeof commands === "string" ? runCheckCommands(commands) : commands;
  if (Array.isArray(cmdList)) {
    for (const c of cmdList) {
      if (typeof c === "string") addEntry("", c);
      else if (c && typeof c === "object") addEntry(c.name || "", c.command || c.cmd || "", c.cwdKey);
    }
  }
  if (Array.isArray(blockResults)) {
    for (const b of blockResults) {
      if (!b || b.missingDetails) continue;
      addEntry(b.name || "", b.cmd || b.command || "", b.cwdKey);
    }
  }
  const batchKeys = Array.from(byKey.keys()).sort();
  const identities = batchKeys.map((k) => byKey.get(k));
  return { identities, batchKeys, batchCommands };
}

// A diagnostic display is deliberately shorter than its command. Use the
// stored key when the displayed command no longer reproduces its scope.
function coversIdentity(passes, key, identity) {
  if (!identity || (key && identity.checkKey !== key)) {
    return !!key && passes.some(p => p.checkKey === key);
  }
  return passes.some(p => doesPassResolveFailure(p, identity));
}

const isSelectionKey = key => /:selection:[a-f0-9]{64}$/.test(key);
const lossyLegacyKey = key => !isSelectionKey(key) && /:(?:vitest|jest|pkg-[\w-]+):|[:|]filter:/.test(key);

// Keep one opaque file-scope proof for long commands, independent of the
// lossy display. A filtered pass must still match the exact selection.
export function checkFileScope(id) {
  if (!id?.pathTargets?.length) return null;
  return sha256Hex(JSON.stringify([id.kind, id.tool, checkDirectory(id), id.scopeSelectors, id.pathTargets]));
}

export function needsSingleEvidence(failure) {
  const key = failure?.checkKey;
  if (!key || failure.missingDetails || failure._fileScope || failure._identity || !lossyLegacyKey(key)) return false;
  const command = typeof failure.command === "string" ? failure.command : "";
  const size = Buffer.byteLength(command);
  return size >= 509 && size <= 512 && !command.includes("…" + sha256Hex(key).slice(0, 8) + "…");
}

// v1.22.6 still folded script names and omitted some configuration selectors.
// Re-key only a complete command that reproduces a known stored identity.
function legacyIdentity(key, entry, limit) {
  const { command, name } = entry;
  if (!command || Buffer.byteLength(command) >= limit - 3) return null;
  const kind = entry.kind || classifyCheckKind(name, command);
  const cwdKey = checkDirectory({ checkKey: key });
  const current = extractCheckIdentity(kind, name, command, { cwdKey });
  const isOldDart = DART_TOOLS.has(current.tool) && !key.includes(":suite:") &&
    key.startsWith(cwdKey + kind + ":" + current.tool + ":");
  if (isOldDart || current.checkKey === key ||
      extractCheckIdentity(kind, name, command, { cwdKey, legacyScope: true }).checkKey === key ||
      (!isSelectionKey(key) && extractCheckIdentity(kind, name, command, { cwdKey, legacySelection: true }).checkKey === key)) {
    return current;
  }
  return null;
}

// v1.22.5 trimmed the 120-byte preview again when saving the checkpoint.
// Use the same representation for historical lookup and ambiguous batch deduplication.
export function legacyBatchSignature({ batchKeys, batchCommands, batchTotalCount, missingFailureCount }) {
  return JSON.stringify([batchKeys, batchCommands.map(c => [c.name, c.command.trim()]), batchTotalCount, missingFailureCount]);
}

function legacyBatchMembers(key, commands) {
  return (Array.isArray(commands) ? commands : []).map(c => c && legacyIdentity(key, c, 120)).filter(Boolean);
}

export function storedFailureKey(failure, identity) {
  const key = failure.checkKey;
  if (needsSingleEvidence(failure)) return JSON.stringify([key, failure.command]);
  if (!key || key === identity?.checkKey) return key;
  if (failure.missingDetails) {
    // v1.22.6 marked batches scoped before it distinguished script case and
    // configurations. Authenticate each complete member before deduplication.
    if (!failure.batchKeys?.length) return key;
    const proven = failure._batchIdentities;
    if (!proven?.length && needsBatchEvidence(failure)) return legacyBatchSignature(failure);
    const batchKeys = proven?.length ? proven.map(id => id.checkKey) : failure.batchKeys.map(k => {
      const matches = legacyBatchMembers(k, failure.batchCommands);
      return matches.length === 1 ? matches[0].checkKey : k;
    });
    return extractCheckIdentity(failure.kind, "", "", { missingDetails: true, batchKeys }).checkKey;
  }
  return legacyIdentity(key, failure, 512)?.checkKey || key;
}

// v1.22.6 sorted keys separately from command previews. If two directories
// shared a key suffix, one default command cannot account for both copies.
export function needsDirectoryEvidence({ batchKeys, batchCommands }) {
  if (!Array.isArray(batchKeys) || !Array.isArray(batchCommands) || batchKeys.length < 2) return false;
  const suffixes = batchKeys.map(checkKey => checkKey.slice(checkDirectory({ checkKey }).length));
  const repeated = new Set(suffixes.filter((key, i) => suffixes.indexOf(key) !== i));
  if (!repeated.size) return false;
  const unmatched = [];
  for (const c of batchCommands) {
    if (!c?.command) continue;
    const kind = classifyCheckKind(c.name, c.command);
    const key = extractCheckIdentity(kind, c.name, c.command).checkKey;
    const i = suffixes.indexOf(key);
    if (i >= 0) suffixes.splice(i, 1);
    else {
      const prior = extractCheckIdentity(kind, c.name, c.command, { legacyScope: true }).checkKey;
      if (prior !== key) unmatched.push({ prior, clipped: Buffer.byteLength(c.command) >= 117 });
    }
  }
  // A clipped path can only suggest ambiguity. Never use a prefix as proof
  // of a pass: require the complete batch signature from the original receipt.
  return suffixes.some(key => repeated.has(key) &&
    unmatched.some(({ prior, clipped }) => clipped ? key.startsWith(prior) : key === prior));
}

// Older batches omitted discovery flags from their keys. A 120-byte display
// can also end before the flag, so even an exact default key is not proof.
export function needsBatchEvidence(slot) {
  if (slot && needsDirectoryEvidence(slot)) return true;
  if (slot?._scopedBatch || !Array.isArray(slot?.batchKeys) || !Array.isArray(slot.batchCommands) ||
      !slot.batchCommands.some(c => Buffer.byteLength(c?.command || "") >= 117)) return false;
  return slot.batchKeys.some(key => lossyLegacyKey(key) && !key.includes(":suite:") &&
    !slot.batchCommands.some(c => c && legacyIdentity(key, c, 120)));
}

export function hasLegacyChecks(checkpoint, forRetry = false) {
  return [checkpoint?.lastTest, checkpoint?.lastBuild].some(slot =>
    Array.isArray(slot?.unresolvedFailures) && slot.unresolvedFailures.some(item =>
      item?.missingDetails ? forRetry && needsBatchEvidence(item) : needsSingleEvidence(item)));
}

export function doesBatchPassResolveMissingFailure(passBatchIds = [], failSlot = null) {
  if (!failSlot || !Array.isArray(passBatchIds)) return false;
  if (!failSlot._batchIdentities?.length && needsBatchEvidence(failSlot)) return false;
  const passes = passBatchIds.filter(Boolean);
  const ids = failSlot._batchIdentities?.length ? failSlot._batchIdentities :
    extractBatchCheckIdentities(failSlot.batchCommands).identities;
  const byKey = new Map(ids.map(id => [id.checkKey, id]));
  const keys = failSlot._batchIdentities?.length || !failSlot.batchKeys?.length ?
    [...byKey.keys()] : failSlot.batchKeys;
  // A count or a subset of an unknown batch cannot prove that every
  // potentially failing target was rechecked.
  return keys.length > 0 && keys.length >= (failSlot.batchTotalCount || 0) &&
    keys.every(key => {
      const dir = checkDirectory({ checkKey: key });
      const display = dir && byKey.get(key.slice(dir.length));
      const id = display ? { ...display, checkKey: key } : byKey.get(key);
      if (id || failSlot._batchIdentities?.length) return coversIdentity(passes, key, id);
      const prior = legacyBatchMembers(key, failSlot.batchCommands);
      if (prior.length) return prior.length === 1 && coversIdentity(passes, null, prior[0]);
      return coversIdentity(passes, key, null);
    });
}

export function isAdhocProbe(failure, afterSuite = false) {
  const { name, command, kind, missingDetails } = failure;
  if (!name || !command || name === command || missingDetails || kind === "build" || command.length >= 140) return false;
  // A negative test can be a permanent part of a suite. Unknown runners
  // remain unresolved unless this check was explicitly described as a probe.
  const explicit = /(?:^|[\s_.-])(?:probe|expected[-_ ]fail(?:ure)?)(?:$|[\s_.-])|预期失败/i.test(name);
  const validation = afterSuite && /^(?:validate|reject)[-_ ](?:name|arg(?:ument)?s?|input|id)$/i.test(name);
  return (explicit || validation) && !isRealVerifyCommand(command);
}

// Both the SQLite ledger and transcript consume this predicate. The caller
// owns chronology. The identity layer owns the evidence required to resolve.
export function checkResolution(passes, { batch = false } = {}) {
  const suites = passes.filter(p => p.kind === "test" && p.isBroad && TEST_SUITES.has(p.tool));
  let files;
  return failure => {
    if (failure.missingDetails) return batch && doesBatchPassResolveMissingFailure(passes, failure);
    if (failure._fileScope) {
      files ??= new Set(passes.filter(p => !p.filters?.length).map(checkFileScope).filter(Boolean));
      if (files.has(failure._fileScope)) return true;
    }
    const cwdKey = checkDirectory(failure);
    if (suites.some(p => checkDirectory(p) === cwdKey) && isAdhocProbe(failure, true)) return true;
    const identity = failure._identity || extractCheckIdentity(failure.kind, failure.name, failure.command, { cwdKey });
    return coversIdentity(passes, storedFailureKey(failure, identity), identity);
  };
}
