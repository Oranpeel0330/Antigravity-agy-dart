# `native/agy-fast` — Cross-Platform Go Data-Plane Engine

Pure Go standard library (zero third-party Go modules, MIT clean-room) resident search & slice engine designed to lift the three physical JS/V8 ceilings of `fast/wsindex`:

1. **Cold Call 1 (0 subprocesses)**: Parallel goroutine walk + search (`ColdSearch`) avoids spawning `rg` (`~24 ms` on `agy-dart`).
2. **`> 48 MiB` repositories & low RSS**: Pass-1 metadata sizing selects `full` mode (`<= 48 MiB`, configurable via `AGY_FAST_FULL_BUDGET_MIB`) or automatic `trigram-only` mode (`> 48 MiB`), intersecting sorted `uint32` trigram postings in RAM (~10 MB Heap on 7,000 files / 54.4 MB) and reading only verified candidate files from disk (`< 1 ms` p50).
3. **Cross-platform (Windows, Linux, macOS)**: Single binary with deterministic LRU 4-workspace pool, synchronous write invalidation (`invalidate` — callers must forward writes to keep postings fresh), disk-snapshot persistence (`SaveSnapshot`/`LoadSnapshot`), symlink-safe slice boundary enforcement, and NDJSON JSON-RPC 2.0 stdio server (`0 B` stderr).

## Build & Test

```powershell
# Windows
pwsh -NoProfile -File native/agy-fast/build.ps1

# Linux / macOS
sh native/agy-fast/build.sh
```

The compiled binary is written to `native/agy-fast/dist/` (gitignored and excluded from npm `.tgz`).
Optional JS client bridge: `fast/go-fast-client.mjs` (`GoFastClient`, `resolveGoFastBinary`).
