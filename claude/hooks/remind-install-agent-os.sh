#!/usr/bin/env bash
# SessionStart hook: non-interactive Agent OS install/registration reminder.
# ALWAYS exits 0 — never blocks a session.
# Note: CLAUDE_PROJECT_DIR is the worktree path in --worktree sessions,
# which can yield a spurious "not registered" notice; harmless (notice only).
REGISTRY="$HOME/.claude/agent-os-projects.json"

# Opt-out: distribution repos carry a .agentosignore marker — stay silent.
if [ -f "$CLAUDE_PROJECT_DIR/.agentosignore" ]; then
  exit 0
fi

if [ ! -f "$CLAUDE_PROJECT_DIR/CLAUDE.md" ]; then
  echo "Agent OS notice: CLAUDE.md not found in this project — run /install-agent-scaffold to set up Agent OS."
  exit 0
fi

[ -f "$REGISTRY" ] || exit 0

if ! python3 -I -c "import json,sys,os; d=json.load(open(os.environ['HOME']+'/.claude/agent-os-projects.json')); sys.exit(0 if any(p.get('path')==os.environ.get('CLAUDE_PROJECT_DIR') for p in d.get('projects',[])) else 1)" 2>/dev/null; then
  echo "Agent OS notice: This project is not in the Agent OS registry — run /install-agent-scaffold to register it."
fi
exit 0
