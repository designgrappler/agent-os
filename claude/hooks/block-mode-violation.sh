#!/usr/bin/env bash
# .claude/hooks/block-mode-violation.sh
#
# PreToolUse hook: blocks Edit/Write tool calls while a sprint is active,
# except for a short allowlist of coordination-tier sprint-state files.
#
# Sprint-active detection (two-signal OR):
#   1. Any track in docs/context/tracks.md has "**Status:** OPEN"
#   2. docs/context/plan.md contains a "## Current Sprint:" line AND a
#      docs/temp-sprint*-plan.md plan doc declares "**Planning mode:** outcome"
#      at the start of a line in its header block (the lines before the first
#      "## " heading). Signal 2 catches outcome-model sprints where all tracks
#      are DROPPED/DONE but the sprint is still open awaiting demonstration.
#      Task-mode sprints never trip Signal 2, even when the plan-doc body
#      mentions the marker.
#
# Behavior:
#   - Reads PreToolUse stdin JSON.
#   - If tool_name is not Edit or Write, allow (exit 0).
#   - If tool_input.file_path is on the path allowlist (below), allow (exit 0).
#   - If neither signal fires, allow (no sprint state to enforce against).
#   - If either signal fires, block via exit code 2 with a remediation message.
#
# Path allowlist (path-scoped exemption, S94 T94.1):
#   - Edit/Write to these files is always allowed, in every planning mode:
#       */docs/context/tracks.md
#       */docs/context/plan.md
#       */docs/temp-sprint*-evidence.md
#       */docs/temp-sprint*-plan.md
#   - These are coordination-tier files that the orchestrator writes directly
#     (CLAUDE.md). Outcome-mode open-time, mid-sprint, demonstration, and
#     close-time writes depend on this exemption.
#   - Plan-doc immutability above the sentinel is enforced by the QA diff
#     against the Step 1b gate commit, not by this hook.
#   - Paths containing "." or ".." segments are never allowlisted, and the
#     temp-sprint* wildcards must not span a directory (the file must sit
#     directly in a docs/ directory).
#
# Worktree exemption (dual-condition):
#   - Execution agents dispatched with `isolation: worktree` run in a checkout
#     under <repo>/.claude/worktrees/, but CLAUDE_PROJECT_DIR still points at
#     the main checkout, so this hook would read the main checkout's OPEN
#     tracks and block the very Edit/Write the agent was dispatched to do.
#   - The call is allowed (exit 0) only when BOTH are true:
#       1. the hook-input `cwd` (fallback: $PWD) contains the path segment
#          `/.claude/worktrees/` -- the call originates in a worktree, and
#       2. `agent_id` is present in the hook input JSON -- the call comes from
#          a dispatched subagent, not the main thread.
#   - Both are required. The agent_id check closes the loophole where the main
#     thread cd's into a worktree to dodge the guard. Subagents that are NOT in
#     a worktree (agent_id present, cwd elsewhere) remain blocked by design.
#   - The segment match is exact: `.claude/worktrees-foo/` does not match.
#   - Security note: the independent block-orchestrator-execution.sh
#     (protected-path guard, also agent_id-based) still applies to the same call.
#
# Coexistence:
#   - Runs alongside .claude/hooks/block-orchestrator-execution.sh under
#     the same PreToolUse matcher block (matcher: Edit|Write). Both fire
#     in parallel per Claude Code hooks contract (2026-06-20 verification).
#     Each hook enforces an independent rule; deny from either blocks.
#     The allowlist here does not weaken that hook: protected paths stay
#     protected by it.
#
# Notes:
#   - Path matching in this script is limited to the allowlist above. The
#     blocking policy itself is sprint-state-based, not path-based.
#   - Requires `jq` (for stdin JSON parsing), grep and awk (for state file checks).

set -euo pipefail

command -v jq >/dev/null 2>&1 || { echo "[hook] requires jq — install via: brew install jq" >&2; exit 1; }

# Read all stdin
INPUT="$(cat)"

# Extract tool_name. Default empty so the comparison below is deterministic.
TOOL_NAME="$(printf '%s' "$INPUT" | jq -r '.tool_name // empty')"

# Only enforce on Edit or Write. All other tools pass through.
if [ "$TOOL_NAME" != "Edit" ] && [ "$TOOL_NAME" != "Write" ]; then
  exit 0
fi

# Extract the target path early: the allowlist below needs it before the
# worktree exemption and the sprint-active check.
FILE_PATH="$(printf '%s' "$INPUT" | jq -r '.tool_input.file_path // "unknown"')"

# Path allowlist: coordination-tier sprint-state files the orchestrator writes
# directly (CLAUDE.md). Outcome-mode open-time, mid-sprint, demonstration, and
# close-time writes depend on this exemption. Plan-doc immutability above the
# sentinel is enforced by the QA diff against the Step 1b gate commit, not by
# this hook. Non-normalized paths ("." / ".." segments) are never allowlisted,
# and the temp-sprint* wildcards must not span a directory.
ALLOWLIST_ELIGIBLE=true
case "$FILE_PATH" in
  */./*|*/../*|*/.|*/..) ALLOWLIST_ELIGIBLE=false ;;
esac
if [ "$ALLOWLIST_ELIGIBLE" = true ]; then
  case "$FILE_PATH" in
    */docs/context/tracks.md|*/docs/context/plan.md)
      exit 0
      ;;
    */docs/temp-sprint*-evidence.md|*/docs/temp-sprint*-plan.md)
      case "${FILE_PATH%/*}" in
        */docs) exit 0 ;;
      esac
      ;;
  esac
fi

# Worktree exemption: allow dispatched subagents operating inside an isolated
# worktree. Both conditions are required (see header). The hook-input `cwd`
# is the documented contract and is primary; $PWD is only a fallback.
HOOK_CWD="$(printf '%s' "$INPUT" | jq -r '.cwd // empty')"
HOOK_CWD="${HOOK_CWD:-$PWD}"
HOOK_AGENT_ID="$(printf '%s' "$INPUT" | jq -r '.agent_id // empty')"
case "$HOOK_CWD" in
  */.claude/worktrees/*)
    if [ -n "$HOOK_AGENT_ID" ]; then
      exit 0
    fi
    ;;
esac

# Resolve state file paths. CLAUDE_PROJECT_DIR is provided by the Claude
# Code runtime to hooks; fall back to the current working directory if
# unset (defensive — hooks should always have it set, but no reason to
# crash if not).
PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$PWD}"
TRACKS_FILE="$PROJECT_DIR/docs/context/tracks.md"
PLAN_FILE="$PROJECT_DIR/docs/context/plan.md"

# Two-signal OR: sprint is active if either signal fires.
#   Signal 1: any track has Status: OPEN (task-bucket and outcome mode)
#   Signal 2: plan.md has a Current Sprint line AND an outcome-mode sprint plan
#             doc exists (catches outcome-mode sprints where all tracks are
#             DROPPED/DONE but the sprint is still open awaiting demonstration).
#             Scoped to outcome mode only — task-bucket close must be able to
#             edit plan.md and tracks.md on the main thread after all tracks
#             reach a terminal status, so Signal 2 must not fire for them.
#             The marker must start a line in the plan doc's header block
#             (before the first "## " heading), so a task-mode plan doc whose
#             body mentions the marker does not trip it.
SPRINT_ACTIVE=false

if [ -f "$TRACKS_FILE" ] && grep -q '\*\*Status:\*\* OPEN' "$TRACKS_FILE" 2>/dev/null; then
  SPRINT_ACTIVE=true
fi

if [ "$SPRINT_ACTIVE" = false ] && [ -f "$PLAN_FILE" ] && grep -q '^## Current Sprint:' "$PLAN_FILE" 2>/dev/null; then
  # Only activate for outcome-mode sprints (task-bucket close is unaffected).
  # An outcome-mode sprint has a plan doc whose header block contains a line
  # starting with "**Planning mode:** outcome".
  for PLAN_DOC in "$PROJECT_DIR"/docs/temp-sprint*-plan.md; do
    [ -f "$PLAN_DOC" ] || continue
    if awk '/^## /{exit} /^\*\*Planning mode:\*\* outcome/{found=1; exit} END{exit !found}' "$PLAN_DOC" 2>/dev/null; then
      SPRINT_ACTIVE=true
      break
    fi
  done
fi

if [ "$SPRINT_ACTIVE" = false ]; then
  exit 0
fi

# Sprint active → deny.
cat >&2 <<EOF
Edit/Write blocked by tool-layer hook: sprint is active.

Tool:  $TOOL_NAME
Path:  $FILE_PATH

The sprint guard forbids main-thread file modifications while a sprint is open.
A sprint is considered active when tracks.md has any "**Status:** OPEN" track
OR plan.md has a "## Current Sprint:" line and the sprint plan doc header
declares "**Planning mode:** outcome" (covers outcome-model sprints where all
tracks are DROPPED but the sprint is still open awaiting demonstration).

Always allowed, even while a sprint is active (coordination-tier files):
  - docs/context/tracks.md
  - docs/context/plan.md
  - docs/temp-sprint*-evidence.md
  - docs/temp-sprint*-plan.md

To unblock:
  - Close the sprint with /close-sprint, OR
  - Update open tracks to a terminal status (DONE, DROPPED, BLOCKED, or
    CANCELLED) in docs/context/tracks.md AND ensure plan.md no longer has
    a Current Sprint line, OR
  - Dispatch an isolated worktree agent to make the changes.

See docs/context/tracks.md and docs/context/plan.md for current sprint state.
EOF

exit 2
