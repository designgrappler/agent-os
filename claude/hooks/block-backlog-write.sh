#!/usr/bin/env bash
# .claude/hooks/block-backlog-write.sh
#
# PreToolUse hook: requires explicit owner approval for any Edit/Write call
# targeting docs/backlog.md, from any caller — main thread or subagent.
#
# Two-hook split (both registered in .claude/settings.json):
#   block-backlog-during-sprint.sh  Hard block (exit 2) while a sprint is open
#                                   (a '## Current Sprint:' line exists in
#                                   docs/context/plan.md). Its deny takes
#                                   precedence over the ask returned here.
#   block-backlog-write.sh (this)   Owner-approval prompt otherwise. Returns a
#                                   PreToolUse permissionDecision of "ask" on
#                                   stdout and exits 0, so the owner sees an
#                                   approval prompt instead of the write being
#                                   silently allowed or hard-blocked.
#
# docs/backlog.md is user-owned. It may only be modified by:
#   - /start-sprint  (removes promoted items)
#   - /close-sprint  (Step 8a / 7b-O, after the sprint marker is removed)
#   - Direct user instruction (explicit approval at the tool prompt)
#
# This hook is intentionally NOT sprint-aware; that is the job of
# block-backlog-during-sprint.sh. Fails open if jq is absent (exit 1,
# non-blocking).

set -euo pipefail

command -v jq >/dev/null 2>&1 || { echo "[hook] requires jq — install via: brew install jq" >&2; exit 1; }

# Drain stdin; the decision does not depend on the payload.
cat >/dev/null

cat <<'EOF'
{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"docs/backlog.md is user-owned; writes require explicit owner approval (/close-sprint Step 8a / 7b-O or direct instruction)."}}
EOF

exit 0
