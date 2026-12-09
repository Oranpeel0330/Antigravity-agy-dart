#!/usr/bin/env sh
set -eu
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
OUT_DIR="${1:-$SCRIPT_DIR/dist}"
mkdir -p "$OUT_DIR"
cd "$SCRIPT_DIR"
CGO_ENABLED=0 go test -count=1 ./...
CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o "$OUT_DIR/agy-fast" ./cmd/agy-fast
echo "[agy-fast] Built $OUT_DIR/agy-fast"
