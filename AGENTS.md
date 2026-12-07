# agy-dart Repository Guide

## Architecture
- Zero-dependency Node.js ESM (`>=22`, `node:sqlite`) Antigravity plugin uniting `fast/` (`agy-dart_fast` MCP), `context/` (`agy-dart_context` MCP + SQLite FTS5), `hooks/` (5 lifecycle hooks), `sidecars/dashboard/` (live Aux Pane UI + Stall Watchdog + `popout-island-win.ps1` WPF fallback + `popout-island-mac.js` AppKit/WKWebView Dynamic Island), and `native/island-win/` (C++20 `/MT` software Direct2D Windows island shipped as a standalone Release `.exe`).

## Directory Boundaries
- `rules/AGENTS.md`: End-user always-on prefix (strict `prefix:budget`); **never** mix repo dev notes here.
- `skills/agy-dart/`: On-demand plugin skill. Never add `agents/` (`#1890` 4x quota trap).
- `scripts/`: Installer, `prefix-budget.mjs`, `verify-package-graph.mjs`, `gen-review-brief.mjs`, `cache-audit.mjs`.
- `docs/`: Local-only Git archive (`.gitignore`d, never packed); historical docs live in `docs/archive/` (skip unless tracing past versions).
- `tests/`: Automated suites (`node --test`); always use temp dirs + `port 0`, never mutate `~/.gemini/` or `~/.agy-dart/`.

## Hard Constraints
- Read [AI_REVIEW_BRIEF.md](./AI_REVIEW_BRIEF.md) for the 8 non-negotiable invariants (zero runtime deps, MIT clean-room, `<= 8.8 KB` UTF-8 MCP inline cap, 0B stderr stdio, Turn-0 prefix budget, zero mid-turn hook prefix pollution, fail-open + 0-SQLite fast path, SSRF/ReDoS/CSRF/XSS boundaries).
- MCP schema sync: whenever adding, removing, or changing MCP tools or input parameters, update `context/lib/mcp-rich-schemas.js` (`TOOL_ANNOTATIONS`, `RICH_TOOL_OVERRIDES`, and `RAW_CONTEXT_TOOL_DEFINITIONS` when applicable) so `tests/v1.21.4-glama-tdqs-hardening.test.mjs` keeps 100% parameter description coverage and compact-profile budget invariants.
- Packaging isolation: `package.json#files` uses an explicit root `.md` whitelist so this dev `AGENTS.md`, `native/`, `tests/`, and `docs/` never enter `agy-dart-*.tgz`.
- UI and native text strictly use `'Source Han Sans CN', sans-serif`.

## Verification
```powershell
npm test
npm run verify:pkg
npm run brief:check
npm run prefix:budget
node scripts/cache-audit.mjs --workspace . --no-live
```
Release pre-check from `e:\work`: `node scripts/release-pipeline.mjs check agy-dart --stage pre --allow-dirty`.
