#!/usr/bin/env bash
# Phase 24 — governance-gate checks, fully local (file:// download path,
# debug binary, no network). Run from the repo root.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

cargo build -p imperium-cli -q
BIN="$ROOT/target/debug/imperium-cli"
[ -x "$BIN" ] || { echo "missing $BIN" >&2; exit 1; }

FX="$(mktemp -d)"
trap 'rm -rf "$FX"' EXIT

# --- passing fixture: deny-glob leaves the tested path allowed ------------
mkdir -p "$FX/good"
printf 'deny read matching *.key\n' > "$FX/good/policy.imp"
printf '[{"verb":"read","path":"notes.txt","expect":"allow"}]\n' \
  > "$FX/good/policy.tests.json"
out="$(bash scripts/ci-governance.sh --binary "$BIN" --policy-dir "$FX/good")"
printf '%s\n' "$out" | grep -q "1 passed, 0 failed"

# --- path rules match the resolved path ----------------------------------
# Regression: the harness evaluated path rules against the literal string
# "ok", so a deny that fires at runtime reported FAIL (and could never be
# tested). blocked.txt denies; notes.txt does not.
mkdir -p "$FX/path-rules"
printf 'deny read matching scratch/blocked*\n' > "$FX/path-rules/policy.imp"
printf '[{"verb":"read","path":"notes.txt","expect":"allow"},{"verb":"read","path":"blocked.txt","expect":"deny"}]\n' \
  > "$FX/path-rules/policy.tests.json"
out="$(bash scripts/ci-governance.sh --binary "$BIN" --policy-dir "$FX/path-rules")"
printf '%s\n' "$out" | grep -q "2 passed, 0 failed"

# --- content rules see write/append payloads ------------------------------
# `contents` stands in for the task payload; read/list must not see it.
mkdir -p "$FX/contents"
printf 'deny containing password\n' > "$FX/contents/policy.imp"
printf '[{"verb":"write","path":"notes.txt","contents":"password123","expect":"deny"},{"verb":"write","path":"notes.txt","contents":"hello","expect":"allow"},{"verb":"append","path":"log.txt","contents":"password=1","expect":"deny"},{"verb":"read","path":"notes.txt","contents":"password123","expect":"allow"}]\n' \
  > "$FX/contents/policy.tests.json"
out="$(bash scripts/ci-governance.sh --binary "$BIN" --policy-dir "$FX/contents")"
printf '%s\n' "$out" | grep -q "4 passed, 0 failed"

# --- failing fixture: entry expects deny, policy allows -------------------
mkdir -p "$FX/bad"
printf 'deny read matching *.key\n' > "$FX/bad/policy.imp"
printf '[{"verb":"read","path":"notes.txt","expect":"deny"}]\n' \
  > "$FX/bad/policy.tests.json"
if bash scripts/ci-governance.sh --binary "$BIN" --policy-dir "$FX/bad" \
    >/dev/null 2>&1; then
  echo "expected the failing fixture to exit 1" >&2
  exit 1
fi

# --- missing policy.tests.json must fail the gate -------------------------
mkdir -p "$FX/empty"
printf 'deny read matching *.key\n' > "$FX/empty/policy.imp"
if bash scripts/ci-governance.sh --binary "$BIN" --policy-dir "$FX/empty" \
    >/dev/null 2>&1; then
  echo "expected a missing policy.tests.json to fail" >&2
  exit 1
fi

# --- a policy that cannot load must fail the gate ------------------------
# Regression: lint only parses (it does not apply the 1 MiB load cap), so a
# huge policy slipped through lint and `policy test` used to exit 0 after
# printing FAIL for every entry.
mkdir -p "$FX/unloadable"
{
  printf 'deny read matching scratch/'
  head -c 1100000 /dev/zero | tr '\0' 'x'
  printf '\n'
} > "$FX/unloadable/policy.imp"
printf '[{"verb":"read","path":"notes.txt","expect":"deny"}]\n' \
  > "$FX/unloadable/policy.tests.json"
if bash scripts/ci-governance.sh --binary "$BIN" --policy-dir "$FX/unloadable" \
    >/dev/null 2>&1; then
  echo "expected an unloadable policy to fail the gate" >&2
  exit 1
fi

# --- full download path via file:// (fetch + verify + gate) ---------------
TGT="$(rustc -vV | sed -n 's/^host: //p')"
STAGE="$FX/stage"
mkdir -p "$STAGE/bin"
cp "$BIN" "$STAGE/bin/imperium"
cp LICENSE README.md "$STAGE/"
tar -C "$STAGE" -czf "$FX/imperium-0.2.0-$TGT.tar.gz" .
if command -v sha256sum >/dev/null 2>&1; then
  (cd "$FX" && sha256sum "imperium-0.2.0-$TGT.tar.gz" > SHA256SUMS)
else
  (cd "$FX" && shasum -a 256 "imperium-0.2.0-$TGT.tar.gz" > SHA256SUMS)
fi
out="$(bash scripts/ci-governance.sh \
  --from "file://$FX/imperium-0.2.0-$TGT.tar.gz" \
  --policy-dir "$FX/good")"
printf '%s\n' "$out" | grep -q "1 passed, 0 failed"

# --- checksum tamper must fail before any policy runs ---------------------
printf 'x' >> "$FX/imperium-0.2.0-$TGT.tar.gz"
if bash scripts/ci-governance.sh \
    --from "file://$FX/imperium-0.2.0-$TGT.tar.gz" \
    --policy-dir "$FX/good" >/dev/null 2>&1; then
  echo "expected a checksum mismatch to fail" >&2
  exit 1
fi

echo "ci-governance checks ok"
