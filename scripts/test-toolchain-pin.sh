#!/usr/bin/env bash
# The compiler pin has one source of truth: rust-toolchain.toml. rustup reads
# it, so CI and a local machine install the same release. This gate fails when
# a workflow bypasses the file or names a version of its own — which is what
# dtolnay/rust-toolchain forces, since the action cannot read the file.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

FILE="rust-toolchain.toml"
[ -f "$FILE" ] || { echo "missing $FILE" >&2; exit 1; }

channel="$(sed -n 's/^channel[[:space:]]*=[[:space:]]*"\([^"]*\)".*/\1/p' "$FILE")"
[ -n "$channel" ] || { echo "no channel = \"...\" in $FILE" >&2; exit 1; }
case "$channel" in
  stable | beta | nightly)
    echo "$FILE pins the floating '$channel' channel; pin an exact release" >&2
    exit 1
    ;;
esac

# The workflows no longer pass `components: clippy`, so the file must. CI runs
# cargo clippy on every gate.
grep -q '"clippy"' "$FILE" || {
  echo "$FILE must list \"clippy\" in components (CI runs cargo clippy)" >&2
  exit 1
}

for wf in .github/workflows/ci.yaml .github/workflows/release.yaml; do
  [ -f "$wf" ] || { echo "missing $wf" >&2; exit 1; }

  grep -q 'rustup toolchain install' "$wf" || {
    echo "$wf: expected 'rustup toolchain install' so rustup reads $FILE" >&2
    exit 1
  }

  if grep -q 'dtolnay/rust-toolchain' "$wf"; then
    echo "$wf: dtolnay/rust-toolchain cannot read $FILE; install with rustup" >&2
    exit 1
  fi

  if grep -Eq '^[[:space:]]*toolchain:[[:space:]]*"?[0-9]+\.[0-9]' "$wf"; then
    echo "$wf: hardcoded toolchain: input; the version belongs in $FILE only" >&2
    exit 1
  fi

  # RUSTUP_TOOLCHAIN outranks the toolchain file, so it would silently win.
  if grep -q 'RUSTUP_TOOLCHAIN' "$wf"; then
    echo "$wf: RUSTUP_TOOLCHAIN overrides $FILE" >&2
    exit 1
  fi

  echo "$wf: installs the toolchain from $FILE"
done

echo "toolchain pin checks ok (channel $channel)"
