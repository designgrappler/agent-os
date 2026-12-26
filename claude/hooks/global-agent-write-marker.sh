#!/usr/bin/env bash
# global-agent-write-marker.sh — sanctioned-skill marker setter for
# global-agent-write-guard.sh (B23 Option D).
#
# Canonical: claude/hooks/global-agent-write-marker.sh
# Installed: ~/.claude/hooks/global-agent-write-marker.sh by update-agent-os
#            Phase 8 (patch-settings.ts --target global --guard-src-dir ...).
# Global hook: intentionally NOT listed in skills-manifest.json hooks[].
#
# Wiring (~/.claude/settings.json):
#   PreToolUse          matcher "Skill"         -> reads tool_input.skill
#                       (`if: "Skill(name)"` does not filter; check in script)
#   UserPromptExpansion matcher "create-agent"  -> reads command_name
#                       (user-typed /skill bypasses PreToolUse entirely)
#
# Writes ${TMPDIR:-/tmp}/agentos-agent-write-marker-<session_id>.json
#   {"skill": "...", "session_id": "...", "timestamp": <epoch>}
# Never blocks: always exits 0 and makes no permission decision.

set -u

# Skills that write ~/.claude/agents/ via the Write tool on the main thread.
# update-agent-os writes via apply.ts (Bash) and install-agent-scaffold only
# reads ~/.claude/agents/, so neither needs the marker (T98.1 cross-cutting notes).
SANCTIONED_SKILLS="create-agent"

PAYLOAD=$(cat)

command -v jq >/dev/null 2>&1 || exit 0

EVENT=$(printf '%s' "$PAYLOAD" | jq -r '.hook_event_name // empty' 2>/dev/null)
case "$EVENT" in
  PreToolUse)          SKILL=$(printf '%s' "$PAYLOAD" | jq -r '.tool_input.skill // empty' 2>/dev/null) ;;
  UserPromptExpansion) SKILL=$(printf '%s' "$PAYLOAD" | jq -r '.command_name // empty' 2>/dev/null) ;;
  *) exit 0 ;;
esac

MATCH=""
for s in $SANCTIONED_SKILLS; do
  [ "$SKILL" = "$s" ] && MATCH=1
done
[ -n "$MATCH" ] || exit 0

SESSION_ID=$(printf '%s' "$PAYLOAD" | jq -r '.session_id // empty' 2>/dev/null)
SAFE_SESSION=$(printf '%s' "$SESSION_ID" | tr -cd 'A-Za-z0-9_-')
[ -n "$SAFE_SESSION" ] || exit 0

MARKER_DIR="${TMPDIR:-/tmp}"
MARKER_FILE="${MARKER_DIR%/}/agentos-agent-write-marker-${SAFE_SESSION}.json"

umask 077
jq -n --arg skill "$SKILL" --arg session_id "$SESSION_ID" --argjson ts "$(date +%s)" \
  '{skill: $skill, session_id: $session_id, timestamp: $ts}' > "$MARKER_FILE" 2>/dev/null || true

exit 0
