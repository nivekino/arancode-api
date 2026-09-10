#!/usr/bin/env bash
# init.sh — Wrapper bash del verificador del harness de arancode-api (git-bash / CI).
# Equivale a `pnpm run harness:verify`. Úsalo: ./init.sh
set -e
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec node "$DIR/scripts/harness/verify.mjs"
