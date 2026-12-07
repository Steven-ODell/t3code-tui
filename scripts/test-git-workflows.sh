#!/usr/bin/env bash
# Opt-in POSIX real-server branch rig. All data is disposable; never uses daily T3.
set -euo pipefail
export T3T_SANDBOX_PORT=3776
source "$(dirname "$0")/sandbox.sh"
export T3T_SANDBOX_DIR
T3T_SANDBOX_DIR=$(mktemp -d /tmp/t3t-git-rig.XXXXXX)
job=t3t-git-branches
trap 'sandbox_stop "$T3T_SANDBOX_DIR" "$job"' EXIT
t3=$(sandbox_install)
sandbox_seed "$T3T_SANDBOX_DIR" "$t3"
sandbox_start "$T3T_SANDBOX_DIR" "$t3" "$job" 5m
# Explicit source-control scopes are required by the pinned server; no daily token involved.
HOME="$T3T_SANDBOX_DIR" "$t3" auth session issue --base-dir "$T3T_SANDBOX_DIR/.t3" --token-only \
  --scope orchestration:read --scope orchestration:operate \
  --scope source-control:write --label t3t-git-rig > "$T3T_SANDBOX_DIR/token"
T3T_GIT_LIVE=1 bun test src/client/git-workflows.test.tsx
