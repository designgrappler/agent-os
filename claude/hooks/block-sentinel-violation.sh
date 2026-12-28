#!/usr/bin/env bash
# claude/hooks/block-sentinel-violation.sh
#
# PreToolUse hook: blocks a main-thread Edit/Write to docs/temp-sprint*-plan.md
# when the write would change or remove FILLED stub sections below the plan-doc
# sentinel, or add a new FILLED line there.
#
# S98 failure mode this addresses: in Pass 2 re-dispatch, the orchestrator
# hand-patched domain agents' FILLED stubs on the main thread instead of
# sending them back to their owners. This hook makes re-dispatching the owning
# agent the only viable path.
#
# Option (b) semantics: section-scoped. The hook extracts the full text of
# every FILLED section below the sentinel in both the old and the new content,
# trims trailing blank/separator lines, and compares byte-for-byte. Any change
# to that set — a modified section, a removed section, a reordered section, or
# a newly added FILLED line — triggers a block.
#
# Identity model: agent_id present → subagent → allow (checked before any
# file read or path logic). The dual-condition worktree check used in
# block-mode-violation.sh is NOT used here. That check is specific to Sprint
# mode's isolation protocol. For this guard, all subagents (worktree or not)
# are always allowed, and the main thread is always evaluated — matching the
# block-orchestrator-execution.sh model exactly. The plan doc is NOT a
# protected path; this hook is content-scoped, not path-scoped.
#
# Known limits:
# (i)  Sessions started with --agent carry agent_id on their main thread;
#      those main threads are not blocked by this hook.
# (ii) Bash-route writes (sed -i, cat >, ws.host.exec) and MultiEdit (not a
#      documented matchable tool name) are not inspected.
# (iii) The region above the sentinel is QA's job, not this hook's.
#
# Coexistence: runs in parallel with block-mode-violation.sh under the same
# PreToolUse Edit|Write matcher block. block-mode-violation.sh allowlists
# docs/temp-sprint*-plan.md, so the two cannot conflict; a deny from either
# still blocks. The if-scoped registration (Edit/Write targeting plan docs
# only) means this hook fires only on plan-doc writes.

set -euo pipefail

# --- Dependency check (fail-closed, matching block-orchestrator-execution.sh) ---
command -v jq >/dev/null 2>&1 || {
    echo "block-sentinel-violation.sh: requires jq — install via: brew install jq" >&2
    exit 2
}
command -v awk >/dev/null 2>&1 || {
    echo "block-sentinel-violation.sh: requires awk — available as part of base macOS or install via brew" >&2
    exit 2
}

# --- Read all stdin ---
INPUT="$(cat)"

# Subagent check: agent_id present → allow.
# Runs before any file read or path logic, matching block-orchestrator-execution.sh.
# The dual-condition worktree check from block-mode-violation.sh is intentionally
# NOT used: this guard applies agent_id-only semantics uniformly.
AGENT_ID="$(printf '%s' "$INPUT" | jq -r '.agent_id // empty')"
if [ -n "$AGENT_ID" ]; then
    exit 0
fi

# --- Tool filter ---
TOOL_NAME="$(printf '%s' "$INPUT" | jq -r '.tool_name // empty')"
if [ "$TOOL_NAME" != "Edit" ] && [ "$TOOL_NAME" != "Write" ]; then
    exit 0
fi

# --- Path guard (defense in depth) ---
# FILE_PATH is taken directly from tool_input.file_path, which is absolute and
# worktree-correct. Never rebuild from $CLAUDE_PROJECT_DIR.
FILE_PATH="$(printf '%s' "$INPUT" | jq -r '.tool_input.file_path // ""')"

# Reject non-normalized paths (copied from block-mode-violation.sh)
case "$FILE_PATH" in
    */./*|*/../*|*/.|*/..) exit 0 ;;
esac

# Must match */docs/temp-sprint*-plan.md, with parent directory exactly */docs.
# Two-level case pattern keeps docs/archive/** out of scope.
PATH_MATCH=false
case "$FILE_PATH" in
    */docs/temp-sprint*-plan.md)
        case "${FILE_PATH%/*}" in
            */docs) PATH_MATCH=true ;;
        esac
        ;;
esac
[ "$PATH_MATCH" = true ] || exit 0

# --- File existence ---
# A missing file covers initial plan-doc creation by Write.
# An Edit to a missing file would fail in the tool anyway.
[ -f "$FILE_PATH" ] || exit 0

# --- Setup ---
SENTINEL='<!-- ORCHESTRATOR SECTION END — do not edit above this line -->'

TMP_NEW=$(mktemp)
TMP_OLD_FILLED=$(mktemp)
TMP_NEW_FILLED=$(mktemp)
trap 'rm -f "$TMP_NEW" "$TMP_OLD_FILLED" "$TMP_NEW_FILLED"' EXIT

# --- FILLED-section extractor ---
# Given a file, extracts the full text of every FILLED section below the first
# sentinel occurrence, with trailing blank/separator lines trimmed.
# No sentinel present → empty output.
# A section is FILLED if it contains an unfenced line matching exactly:
#   **Status:** FILLED (with optional trailing whitespace)
# Lines inside code fences (``` or ~~~) are excluded from status detection
# and from section-heading detection.
EXTRACTOR='
BEGIN { past_sentinel = 0; in_fence = 0; n = 0; cur_is_filled = 0 }
{
    sub(/\r$/, "")
    if (!past_sentinel) {
        if ($0 == s) { past_sentinel = 1 }
        next
    }
    if ($0 ~ /^```/ || $0 ~ /^~~~/) { in_fence = !in_fence }
    if (!in_fence && $0 ~ /^## /) {
        if (n > 0 && cur_is_filled) { flush_filled() }
        n = 0; cur_is_filled = 0
    }
    buf[n] = $0; n++
    if (!in_fence && $0 ~ /^\*\*Status:\*\* FILLED[[:space:]]*$/) { cur_is_filled = 1 }
}
END { if (n > 0 && cur_is_filled) { flush_filled() } }
function flush_filled(    i, last) {
    last = n - 1
    while (last >= 0 && (buf[last] == "" || buf[last] == "---")) { last-- }
    for (i = 0; i <= last; i++) { print buf[i] }
}
'

# --- Run extractor on OLD file ---
awk -v s="$SENTINEL" "$EXTRACTOR" "$FILE_PATH" > "$TMP_OLD_FILLED"

# --- Check if OLD file has sentinel ---
HAS_SENTINEL=false
if grep -qF "$SENTINEL" "$FILE_PATH" 2>/dev/null; then
    HAS_SENTINEL=true
fi

# --- Build NEW content ---
if [ "$TOOL_NAME" = "Write" ]; then
    printf '%s' "$INPUT" | jq -j '.tool_input.content // ""' > "$TMP_NEW"
else
    # Edit: apply the edit to reconstruct what the new file content would be.
    OLD_STR="$(printf '%s' "$INPUT" | jq -r '.tool_input.old_string // ""')"
    if [ -z "$OLD_STR" ]; then
        exit 0
    fi

    # Check if old_string is found verbatim in the file.
    # ($c|split($o)|length) == 1 means old_string was not found.
    FOUND="$(printf '%s' "$INPUT" | jq -j --rawfile c "$FILE_PATH" \
        '(.tool_input.old_string // "") as $o |
         if ($c | split($o) | length) > 1 then "yes" else "no" end')"

    if [ "$FOUND" = "no" ]; then
        # old_string not found verbatim.
        # This is stricter than fail-open: block if OLD has FILLED sections.
        # (A not-found Edit fails in the tool anyway in the normal case, so
        # blocking costs nothing. If the tool normalizes before matching, a
        # fail-open here would be a bypass path.)
        if [ -s "$TMP_OLD_FILLED" ]; then
            cat >&2 <<'EOF'
block-sentinel-violation.sh: Edit blocked — could not verify safety.
EOF
            printf 'Tool:  %s\nPath:  %s\n\n' "$TOOL_NAME" "$FILE_PATH" >&2
            cat >&2 <<'EOF'
The edit's old_string was not found verbatim in the file, and the file
contains FILLED sections below the sentinel. The edit could not be verified
as safe against the sentinel enforcement policy.

Re-dispatch the owning domain agent to revise its own section.
Main-thread writes may only append STUB blocks, edit STUB sections,
or change content above the sentinel.
EOF
            exit 2
        fi
        exit 0
    fi

    # Build new content by applying the edit
    printf '%s' "$INPUT" | jq -j --rawfile c "$FILE_PATH" '
        (.tool_input.old_string // "") as $o |
        (.tool_input.new_string // "") as $n |
        if (.tool_input.replace_all // false) then
            ($c | split($o) | join($n))
        else
            ($c | split($o)) as $p | $p[0] + $n + ($p[1:] | join($o))
        end
    ' > "$TMP_NEW"
fi

# --- OLD no sentinel → allow ---
# No sentinel means the hook has no region to protect yet.
# T99.1 edge case 1: left to QA's gate commit diff.
if [ "$HAS_SENTINEL" = false ]; then
    exit 0
fi

# --- Run extractor on NEW content ---
awk -v s="$SENTINEL" "$EXTRACTOR" "$TMP_NEW" > "$TMP_NEW_FILLED"

# --- Compare FILLED sections byte-for-byte ---
if cmp -s "$TMP_OLD_FILLED" "$TMP_NEW_FILLED"; then
    exit 0
fi

# --- Block: build diagnostic message ---
# Best-effort: list the FILLED section headings from OLD and NEW so the caller
# can identify which section to re-dispatch.
OLD_HEADINGS="$(grep '^## ' "$TMP_OLD_FILLED" 2>/dev/null || echo '  (none)')"
NEW_HEADINGS="$(grep '^## ' "$TMP_NEW_FILLED" 2>/dev/null || echo '  (none)')"

cat >&2 <<EOF
block-sentinel-violation.sh: Edit/Write blocked — sentinel violation.

Tool:  $TOOL_NAME
Path:  $FILE_PATH

A main-thread write would change, remove, or add FILLED stub sections below
the plan-doc sentinel.

FILLED section headings in original:
$OLD_HEADINGS

FILLED section headings in result:
$NEW_HEADINGS

Remediation: Re-dispatch the owning domain agent to revise its own section.
Main-thread writes may only append STUB blocks, edit STUB sections,
or change content above the sentinel.
EOF

exit 2
