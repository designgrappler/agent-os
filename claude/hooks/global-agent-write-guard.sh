#!/usr/bin/env bash
# global-agent-write-guard.sh — B23 Option D: marker-gated hard block on
# main-thread Edit/Write to the global agents directory (~/.claude/agents/).
#
# Canonical: claude/hooks/global-agent-write-guard.sh
# Installed: ~/.claude/hooks/global-agent-write-guard.sh by update-agent-os
#            Phase 8 (patch-settings.ts --target global --guard-src-dir ...).
# Global hook: intentionally NOT listed in skills-manifest.json hooks[]
# (that array is project-scoped hooks only; same pattern as
# agent-os-scaffold-check.sh).
#
# Wiring (~/.claude/settings.json, PreToolUse, matcher "Edit|Write"):
#   handler if: "Edit(~/.claude/agents/**)"  and  "Write(~/.claude/agents/**)"
#
# Decision model (exit 0 / exit 2 only; no "ask", no "allow" JSON):
#   agent_id present (subagent)                       -> exit 0 (fall through)
#   file_path not under $HOME/.claude/agents/         -> exit 0 (defense in depth)
#   main thread + valid sanctioned-skill marker       -> exit 0 (normal permission
#                                                        flow + classifier still apply)
#   main thread, marker absent/stale/other session    -> exit 2 (block)
#
# Marker: written by global-agent-write-marker.sh on PreToolUse(Skill) and
# UserPromptExpansion for sanctioned skills. Path:
#   ${TMPDIR:-/tmp}/agentos-agent-write-marker-<session_id>.json
# Valid when: same session_id, skill non-empty, age < TTL.
# TTL default 1800s (create-agent interviews the user before writing);
# override with AGENTOS_AGENT_MARKER_TTL (seconds).
#
# jq missing: fail open (exit 0) with a stderr notice — preserves pre-guard
# behavior rather than blocking subagents and sanctioned flows.

set -u

PAYLOAD=$(cat)

if ! command -v jq >/dev/null 2>&1; then
  echo "global-agent-write-guard: jq not found; guard inactive (fail-open)." >&2
  exit 0
fi

AGENT_ID=$(printf '%s' "$PAYLOAD" | jq -r '.agent_id // empty' 2>/dev/null)
FILE_PATH=$(printf '%s' "$PAYLOAD" | jq -r '.tool_input.file_path // empty' 2>/dev/null)
SESSION_ID=$(printf '%s' "$PAYLOAD" | jq -r '.session_id // empty' 2>/dev/null)

# 1. Subagents pass through.
if [ -n "$AGENT_ID" ]; then
  exit 0
fi

# 2. Defense in depth: only guard paths under $HOME/.claude/agents/.
#    Paths containing ./.. segments are treated as in-scope (fail closed),
#    since the hook only fires after the `if` anchor already matched.
HOME_AGENTS="${HOME}/.claude/agents/"
case "$FILE_PATH" in
  "$HOME_AGENTS"*) ;;
  */../*|*/./*) ;;
  *) exit 0 ;;
esac

# 3. Sanctioned-skill marker check.
TTL="${AGENTOS_AGENT_MARKER_TTL:-1800}"
case "$TTL" in ''|*[!0-9]*) TTL=1800 ;; esac

SAFE_SESSION=$(printf '%s' "$SESSION_ID" | tr -cd 'A-Za-z0-9_-')
if [ -n "$SAFE_SESSION" ]; then
  MARKER_FILE="${TMPDIR:-/tmp}"
  MARKER_FILE="${MARKER_FILE%/}/agentos-agent-write-marker-${SAFE_SESSION}.json"
  if [ -f "$MARKER_FILE" ]; then
    M_SESSION=$(jq -r '.session_id // empty' "$MARKER_FILE" 2>/dev/null)
    M_SKILL=$(jq -r '.skill // empty' "$MARKER_FILE" 2>/dev/null)
    M_TS=$(jq -r '.timestamp // 0' "$MARKER_FILE" 2>/dev/null)
    case "$M_TS" in ''|*[!0-9]*) M_TS=0 ;; esac
    NOW=$(date +%s)
    AGE=$((NOW - M_TS))
    if [ "$M_SESSION" = "$SESSION_ID" ] && [ -n "$M_SKILL" ] && [ "$AGE" -ge 0 ] && [ "$AGE" -lt "$TTL" ]; then
      exit 0
    fi
  fi
fi

echo "Blocked by global-agent-write-guard: main-thread Edit/Write to ~/.claude/agents/ requires a sanctioned skill invocation in this session (create-agent). Use /create-agent, delegate to a subagent, or use /update-agent-os for canonical agents. Target: ${FILE_PATH}" >&2
exit 2
