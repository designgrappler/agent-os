#!/usr/bin/env bash
# canonical: claude/hooks/check-agent-roster-drift.sh
#
# PreToolUse hook (Bash): before a `git commit` that would include
# claude/skills/create-agent/SKILL.md or skills-manifest.json, run
# `bun test create-agent-roster.test.ts`; exit 2 (block) if it fails.
#
# "Would include" is determined from the command itself plus repo state, because
# `git add` in the same command has not run yet at PreToolUse time:
#   1. a target file is already staged;
#   2. the command text names a target file (explicit `git add <file>`,
#      `git commit <pathspec>`);
#   3. `git commit -a/--all/-am...` and a target has unstaged modifications;
#   4. `git add -A/--all/./-u/*` (or a directory covering a target) in the same
#      command and a target is dirty in the working tree.
# The check is cheap (~100ms) and only fails on real drift, so over-triggering
# is harmless; under-triggering is the failure mode this script avoids.
#
# Known limit: commits made outside Claude Code (a human terminal) bypass this
# hook. The test still catches drift on any `bun test` run.
#
# Canonical but no-ops outside the source repo (create-agent-roster.test.ts guard).
# Not in hooks[] and not consumer-distributed.

set -euo pipefail

command -v jq >/dev/null 2>&1 || { echo "check-agent-roster-drift.sh: requires jq — install via: brew install jq" >&2; exit 2; }

INPUT="$(cat)"
CMD="$(printf '%s' "$INPUT" | jq -r '.tool_input.command // empty')"
CWD="$(printf '%s' "$INPUT" | jq -r '.cwd // empty')"
[ -n "$CWD" ] || CWD="${CLAUDE_PROJECT_DIR:-$PWD}"

# True when segment $1 invokes `git [opts] $2`.
has_git_sub() {
  printf '%s' "$1" | grep -Eq "(^|[^[:alnum:]_./-])git[[:space:]]+([^;&|]*[[:space:]])?$2([[:space:]]|\$)"
}

# Fast path: not a git commit.
has_git_sub "$CMD" commit || exit 0

ROOT="$(git -C "$CWD" rev-parse --show-toplevel 2>/dev/null)" || exit 0
[ -f "$ROOT/create-agent-roster.test.ts" ] || exit 0

TARGETS=("claude/skills/create-agent/SKILL.md" "skills-manifest.json")

fire=0
reason=""

# 1. Already staged.
STAGED="$(git -C "$ROOT" diff --cached --name-only 2>/dev/null || true)"
for t in "${TARGETS[@]}"; do
  if printf '%s\n' "$STAGED" | grep -Fxq "$t"; then fire=1; reason="$t is staged"; fi
done

# 2. Command text names a target (explicit add or commit pathspec).
if [ "$fire" -eq 0 ]; then
  for t in "${TARGETS[@]}"; do
    if printf '%s' "$CMD" | grep -Fq "$t"; then fire=1; reason="command names $t"; fi
  done
fi

# Working-tree state for the remaining checks.
PORCELAIN="$(git -C "$ROOT" status --porcelain 2>/dev/null || true)"
dirty() { printf '%s\n' "$PORCELAIN" | cut -c4- | grep -Fxq "$1"; }

# Split on shell separators into segments, one per line.
SEGMENTS="$(printf '%s' "$CMD" | sed -E 's/(&&|\|\||;|\|)/\n/g')"
PREFIX="$(git -C "$CWD" rev-parse --show-prefix 2>/dev/null || true)"

if [ "$fire" -eq 0 ]; then
  while IFS= read -r seg; do
    # 3. git commit -a / --all / -am / -qam ...
    if has_git_sub "$seg" commit; then
      if printf '%s' "$seg" | grep -Eq '(^|[[:space:]])(--all|-[a-zA-Z]*a[a-zA-Z]*)([[:space:]]|$)'; then
        for t in "${TARGETS[@]}"; do
          if dirty "$t"; then fire=1; reason="commit -a with modified $t"; fi
        done
      fi
    fi
    # 4. git add (broad flag/pathspec, or a path/dir/glob covering a target)
    if has_git_sub "$seg" add; then
      args="$(printf '%s' "$seg" | sed -E 's/.*[[:space:]]add([[:space:]]+|$)//')"
      broad=0
      paths=()
      for tok in $args; do
        tok="${tok//\"/}"; tok="${tok//\'/}"
        case "$tok" in
          -A|--all|-u|--update|\*|:/) broad=1 ;;
          -*) ;;
          *) paths+=("$tok") ;;
        esac
      done
      for t in "${TARGETS[@]}"; do
        hit=$broad
        for tok in ${paths[@]+"${paths[@]}"}; do
          norm="${tok#./}"; norm="${norm%/}"
          if [ "$norm" = "." ] || [ -z "$norm" ]; then
            case "$t" in "$PREFIX"*) hit=1 ;; esac
            continue
          fi
          [[ "$tok" == /* ]] || norm="${PREFIX}${norm}"
          case "$t" in "$norm"|"$norm"/*) hit=1 ;; esac
          # shellcheck disable=SC2254
          case "$t" in $norm) hit=1 ;; esac
        done
        if [ "$hit" -eq 1 ] && dirty "$t"; then fire=1; reason="git add covering modified $t"; fi
      done
    fi
  done <<< "$SEGMENTS"
fi

[ "$fire" -eq 1 ] || exit 0

command -v bun >/dev/null 2>&1 || { echo "check-agent-roster-drift.sh: $reason, but bun is not on PATH — cannot run create-agent-roster.test.ts. Install bun or run the test manually before committing." >&2; exit 2; }

if OUT="$(cd "$ROOT" && bun test create-agent-roster.test.ts 2>&1)"; then
  exit 0
fi

cat >&2 <<EOF
Commit blocked: create-agent roster drift ($reason).

claude/skills/create-agent/SKILL.md (Step 2 role list and "<N>-agent" counts)
and skills-manifest.json agents[] are out of sync. Fix whichever file is wrong
so the lists match, re-stage, then retry the commit.

--- bun test create-agent-roster.test.ts ---
$OUT
EOF
exit 2
