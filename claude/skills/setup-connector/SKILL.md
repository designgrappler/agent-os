---
name: setup-connector
description: Reads a connector config file from docs/context/connectors/<name>.md, validates it is filled in, registers MCP server entries in ~/.claude.json, and updates connectors.md status.
whenToUse: When the user runs /setup-connector <name> to apply a connector config.
allowed-tools: Bash("${CLAUDE_SKILL_DIR}/scripts/parse-connector.ts" *) Bash("${CLAUDE_SKILL_DIR}/scripts/register-mcp.ts" *) Bash("${CLAUDE_SKILL_DIR}/scripts/install-cache-clear-hook.ts" *) Bash("${CLAUDE_SKILL_DIR}/scripts/mark-connector-active.ts" *)
---

# Setup Connector

Reads a filled-in connector config file and registers its MCP servers in `~/.claude.json`.

## Trigger

`/setup-connector <name>` — where `<name>` matches a file in `docs/context/connectors/<name>.md`.

---

## Scripts

| Script | Version | Required major |
|---|---|---|
| `parse-connector.ts` | 1.0.0 | 1 |
| `register-mcp.ts` | 1.0.0 | 1 |
| `install-cache-clear-hook.ts` | 1.0.0 | 1 |
| `mark-connector-active.ts` | 1.0.0 | 1 |

**Before first use, verify scripts are present and at the required major version:**

```bash
[ -x "${CLAUDE_SKILL_DIR}/scripts/parse-connector.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/scripts/parse-connector.ts" --version || true
"${CLAUDE_SKILL_DIR}/scripts/register-mcp.ts" --version || true
"${CLAUDE_SKILL_DIR}/scripts/install-cache-clear-hook.ts" --version || true
"${CLAUDE_SKILL_DIR}/scripts/mark-connector-active.ts" --version || true
```

For each `--version` output, parse the `AGENTOS_RESULT` JSON. If the `version` major does not match the required major in the Scripts table, stop with: "Script version mismatch — run `/update-agent-os` to get the required version."

---

## Coupled-file contract

`setup-connector` and `update-agent-os` are a **coupled pair**:
- `update-agent-os` owns the scripts distribution tier. `setup-connector` scripts ride that path.
- Any change to the scripts listed above MUST be reflected in `update-agent-os/SKILL.md` Hard Constraints and the `scripts` tier in `skills-manifest.json`.
- The protected-path list inside each script mirrors `CLAUDE.md §Hooks`. Any change to the hook protected-path list requires a matching update in every write-capable script's `assertNotProtected` guard. `verify-install.ts`, `parse-connector.ts`, and `register-mcp.ts` make no file writes and are exempt.
- **QA directive:** when either `setup-connector/SKILL.md` or `update-agent-os/SKILL.md` is in a track's scope, the reviewer must open the coupled file and confirm it needs no matching change.

---

## Step 1 — Locate config file

Read `docs/context/connectors/<name>.md`.

If the file does not exist:
> No config file found at `docs/context/connectors/<name>.md`.
> Check `docs/context/connectors/` for available connectors.

Stop.

Set `CONNECTOR_FILE = docs/context/connectors/<name>.md`.
Set `PROJECT_ROOT = "${CLAUDE_PROJECT_DIR:-$(pwd)}"`.

---

## Step 2 — Validate credentials and parse services

Call `parse-connector.ts` to validate that all credential `KEY=` lines are filled in and to extract the services list:

```bash
[ -x "${CLAUDE_SKILL_DIR}/scripts/parse-connector.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/scripts/parse-connector.ts" \
  --connector-path "$CONNECTOR_FILE"
```

Parse the `AGENTOS_RESULT` line from stdout:
- If the script exits non-zero or `AGENTOS_ERROR` appears: show `message` and `hint` from the error JSON and stop.
- If `result.valid === false`: stop with this message, substituting the missing key names:
  > **`<name>` is not configured yet.**
  >
  > Open `docs/context/connectors/<name>.md` and fill in:
  > [list each name in `result.missing`]
  >
  > Not sure what goes there? Ask: "What is [KEY] for the [name] connector?"
- If `result.valid === true`: set `SERVICES = result.services`.

---

## Step 3 — (Included in Step 2)

Service names are returned in `result.services` from Step 2. No separate parsing step needed.

---

## Step 4 — Show plan and confirm

Display what will be written:

```
Ready to configure <name>:

Services:
  [list each service from SERVICES]

This will register [N] MCP server entries in ~/.claude.json.
Existing entries for these servers will be replaced.
[If any service is a Google Workspace service: "A SessionStart hook will also be installed to clear the Google MCP auth cache on each session start."]

Proceed? (yes / no)
```

Wait for confirmation. If no, stop.

---

## Step 5 — Add SessionStart cache-clear hook (Google Workspace only)

If any service in `SERVICES` is a Google Workspace service, install the Google MCP auth-cache-clear SessionStart hook:

```bash
[ -x "${CLAUDE_SKILL_DIR}/scripts/install-cache-clear-hook.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/scripts/install-cache-clear-hook.ts"
```

Parse `AGENTOS_RESULT` from stdout:
- If the script exits non-zero or `AGENTOS_ERROR` appears: show `message` and `hint` and stop.
- If `result.already_present === true`: skip silently.
- If `result.installed === true`: note hook was installed.

---

## Step 6 — Register MCP servers

Register all services from the connector file. The script reads `MCP_CLIENT_SECRET` and `CLIENT_ID` from the connector file; the secret never appears in any Bash command string:

```bash
[ -x "${CLAUDE_SKILL_DIR}/scripts/register-mcp.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/scripts/register-mcp.ts" \
  --connector-path "$CONNECTOR_FILE"
```

The script prints one human log line per service as it registers it (`Registered gmail ... done`), followed by `AGENTOS_RESULT` on completion.

Parse stdout:
- If `AGENTOS_ERROR` appears (exit non-zero): show `message` and `hint`. **Do NOT proceed to Step 7** — a failed registration must not mark the connector active.
  - If `code === "E_PARTIAL"`: note which services in `detail.completed` were registered; do not mark active; ask the user to re-run after fixing the error.
  - Otherwise: stop with the error message.
- If `AGENTOS_RESULT` with `registered` array: set `REGISTERED = result.registered`.

---

## Step 7 — Update connectors.md

Call `mark-connector-active.ts` only after all services registered successfully (REGISTERED is set):

```bash
[ -x "${CLAUDE_SKILL_DIR}/scripts/mark-connector-active.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/scripts/mark-connector-active.ts" \
  --connectors-md "docs/context/connectors.md" \
  --name "<name>" \
  --count "<length of REGISTERED>" \
  --project-root "$PROJECT_ROOT"
```

Parse `AGENTOS_RESULT`:
- If non-zero exit or `AGENTOS_ERROR`: show `message` and `hint`. (Registration already completed; this is advisory.)
- If `result.updated === true`: connector marked active.

---

## Step 8 — Summary

```
## <name> connector configured

Services added:
  ✓ [list each service from REGISTERED]

Next step: authenticate each service.

**Claude Code CLI:** Run `/mcp` and complete the auth flow for each service (e.g. OAuth or API-key entry per connector type).

**VS Code extension:** Open an external terminal and run:
  claude mcp login <server-name>
for each service.

[Google Workspace only: You'll be redirected to Google sign-in once per service. Re-authentication is required each session (the session-start hook clears auth cache on startup).]

Verify with: `claude mcp list`

Config file: docs/context/connectors/<name>.md
MCP registration: ~/.claude.json
```
