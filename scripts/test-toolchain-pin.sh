#!/usr/bin/env bash
# The compiler pin lives in three literals: rust-toolchain.toml (what rustup
# honors) and the `toolchain:` inputs in ci.yaml and release.yaml (the
# dtolnay/rust-toolchain action cannot read the file). This gate fails when
# they disagree, so a bump cannot update one and forget the others.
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

for wf in .github/workflows/ci.yaml .github/workflows/release.yaml; do
  [ -f "$wf" ] || { echo "missing $wf" >&2; exit 1; }

  # The action cannot read rust-toolchain.toml. @stable would install the
  # newest stable and rustup would then override it with the pinned release:
  # two toolchains per run, clippy on the wrong one.
  grep -q 'dtolnay/rust-toolchain@master' "$wf" || {
    echo "$wf: expected dtolnay/rust-toolchain@master" >&2
    exit 1
  }
  if grep -q 'dtolnay/rust-toolchain@stable' "$wf"; then
    echo "$wf: floating @stable defeats the pin; use @master + toolchain:" >&2
    exit 1
  fi

  got="$(sed -n 's/^[[:space:]]*toolchain:[[:space:]]*"\([^"]*\)".*/\1/p' "$wf")"
  count="$(printf '%s\n' "$got" | grep -c . || true)"
  if [ "$count" -ne 1 ]; then
    echo "$wf: expected exactly one toolchain: input, found $count" >&2
    exit 1
  fi
  if [ "$got" != "$channel" ]; then
    echo "$wf: toolchain \"$got\" != channel \"$channel\" in $FILE" >&2
    exit 1
  fi
  echo "$wf: toolchain \"$got\" matches $FILE"
done

echo "toolchain pin checks ok"
