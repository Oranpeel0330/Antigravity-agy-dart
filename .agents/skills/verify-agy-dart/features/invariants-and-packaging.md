# Invariants and Packaging (`scripts/*.mjs`)

`agy-dart` enforces packaging isolation, `AI_REVIEW_BRIEF.md` sync, Turn-0 prefix token budgets, and prompt-cache hygiene via deterministic repository scripts.

## Sub-features

- `inv-verify-pkg`: Static import-graph check (`npm run verify:pkg`) proving zero missing runtime modules and zero devtools leaks.
- `inv-brief-check`: Drift guard (`npm run brief:check`) confirming `AI_REVIEW_BRIEF.md` matches current file counts, line counts, and test counts.
- `inv-prefix-budget`: Turn-0 budget and canonical `tools/list` check (`npm run prefix:budget`).
- `inv-cache-audit`: Offline prompt-cache audit (`node scripts/cache-audit.mjs --workspace . --no-live`).

## How to get to it (user POV)

- Run the npm scripts or node commands directly from the `agy-dart` repository root.

## Driving it with Node.js CLI

Preconditions:

- Current working directory is the `agy-dart` repository root (or target worktree).
- Node.js `>= 22.16.0` is available in `PATH`.

- **Verify package graph.** Run `npm run verify:pkg`. Observable result: exit code `0` and stdout reports zero missing runtime modules and zero devtools leaked.
- **Check review brief drift.** Run `npm run brief:check`. Observable result: exit code `0` with zero drift reported.
- **Check Turn-0 prefix budget.** Run `npm run prefix:budget`. Observable result: exit code `0` with Turn-0 tokens within budget and canonical MCP fingerprints verified.
- **Run offline cache audit.** Run `node scripts/cache-audit.mjs --workspace . --no-live`. Observable result: exit code `0` with workspace cache audit summary.
- **Evidence.** Capture stdout, stderr, and exit code `0` for each command into `<evidence-dir>/invariants-check.txt` (or per-command files).

## Gotchas

- `npm run brief:check` will fail if tracked source files or tests were added/modified without updating `AI_REVIEW_BRIEF.md` via `npm run brief:sync`.
- Running `node scripts/cache-audit.mjs` without `--no-live` may probe host directories; always pass `--workspace . --no-live` for isolated repo checks.
