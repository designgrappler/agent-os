---
name: update-agent-os
description: Synchronizes your local `~/.claude/skills/`, `~/.claude/agents/` installation against the canonical Agent OS library.
allowed-tools: Bash("${CLAUDE_SKILL_DIR}/scripts/resolve-canonical.ts" *) Bash("${CLAUDE_SKILL_DIR}/scripts/inventory-diff.ts" *) Bash("${CLAUDE_SKILL_DIR}/scripts/apply.ts" *) Bash("${CLAUDE_SKILL_DIR}/scripts/hash-manifest.ts" *) Bash("${CLAUDE_SKILL_DIR}/scripts/patch-settings.ts" *) Bash("${CLAUDE_SKILL_DIR}/scripts/patch-gitignore.ts" *) Bash("${CLAUDE_SKILL_DIR}/scripts/health-check.ts" *) Bash(chmod +x *) Bash(curl -fsSL * -o *)
---
# Update Agent OS
Synchronizes your local `~/.claude/skills/` and `~/.claude/agents/` installations against the canonical Agent OS library. Reads the canonical manifest from GitHub, diffs your installed skills and agents against the canonical set, surfaces the current release version, and presents a per-row action table for you to approve before anything is changed. Nothing is written, renamed, or removed without your explicit confirmation.

---

## Scripts

| Script | Version | Required major | Owner |
|---|---|---|---|
| `resolve-canonical.ts` | 1.0.0 | 1 | this skill |
| `inventory-diff.ts` | 1.1.0 | 1 | this skill |
| `apply.ts` | 1.0.0 | 1 | this skill |
| `hash-manifest.ts` | 1.0.0 | 1 | this skill |
| `patch-settings.ts` | 1.1.0 | 1 | this skill |
| `patch-gitignore.ts` | 1.0.0 | 1 | this skill |
| `health-check.ts` | 1.0.0 | 1 | this skill |

Before first use in a run, call `--version` for each script and verify the major matches the required major above. On mismatch: "Script version mismatch — run `/update-agent-os` again after bootstrapping (Phase 0)."

---

## Trigger
When the user runs `/update-agent-os`, execute the following phases in order.

---

## Phase 0: Self-Bootstrap

**Runs before Phase 1, unconditionally.**

Check whether each script in the Scripts table above exists at `${CLAUDE_SKILL_DIR}/scripts/<name>.ts`. Use file-existence only — the executable bit is not part of the presence check:

```bash
for script in resolve-canonical inventory-diff apply hash-manifest patch-settings patch-gitignore health-check; do
  [ -f "${CLAUDE_SKILL_DIR}/scripts/${script}.ts" ] && echo "PRESENT:${script}" || echo "MISSING:${script}"
done
```

**If all scripts are PRESENT:**
- Run `chmod +x "${CLAUDE_SKILL_DIR}/scripts/"*.ts` — idempotent; fixes non-executable files without re-downloading.
- Check major version for each using `"${CLAUDE_SKILL_DIR}/scripts/<name>.ts" --version`.
- If all major versions match the Scripts table: proceed to Phase 1 silently.
- If any major version mismatches: proceed to bootstrapping steps below.

**If any script is MISSING or has a wrong major version:**
1. Tell the user: "Bootstrapping update-agent-os scripts — fetching from canonical source."
2. Determine the canonical root URL (from project `skills-manifest.json` `canonical-registry` field, or default `https://raw.githubusercontent.com/designgrappler/agent-os/main`).
3. Create the `scripts/` directory if absent. For each missing or outdated script, download it directly to disk — never use WebFetch (script contents must not enter the conversation):
   ```bash
   curl -fsSL "<canonical-root>/claude/skills/update-agent-os/scripts/<name>.ts" \
     -o "${CLAUDE_SKILL_DIR}/scripts/<name>.ts" \
     && chmod +x "${CLAUDE_SKILL_DIR}/scripts/<name>.ts"
   ```
4. Re-run the version checks. If any still fail, stop with: "Bootstrap failed — could not fetch scripts. Check your network connection and retry."
5. Proceed to Phase 1.

> **Note:** `~/.claude/skills/update-agent-os/scripts/` is a global path, not on the project protected-path list. The `chmod +x` and `curl` calls above do not require WebFetch and keep script contents out of the conversation.

---

## Phase 1: Resolve Canonical Source

**Pre-flight: active session detection (runs before any fetch).**

1. Check whether `~/.claude/.session-version` exists.
   - If **absent**: no active session is stamped — proceed normally to step 1 below.
   - If **present**: read its contents as the **stamped version** (e.g. `v2.10.0`).
2. Fetch the canonical version from the remote manifest (or read from local `skills-manifest.json` if already resolved in a prior step) as the **canonical version**.
   - If the canonical version cannot be determined yet at this point, continue to step 1 below and re-run this comparison after step 1 once the canonical version is known.
3. Compare stamped version to canonical version:
   - If they are **identical**: proceed normally — the update would not change the running version.
   - If they **differ**: surface the following message and halt at Phase 5 Apply pending user confirmation:

     > "Active session detected at **<stamped-version>**. Applying canonical **<canonical-version>** will update the skills for the next session. Proceed with update now, or cancel to update at next session start?"

     - If the user replies to proceed: continue through all phases normally.
     - If the user replies to cancel: stop after Phase 4 (do not apply any changes). Print: `Update deferred — skills unchanged. Re-run /update-agent-os at next session start.`

This gate is informational, not a hard block. The user decides.

**Delegate manifest fetch to `resolve-canonical.ts`:**

```bash
[ -x "${CLAUDE_SKILL_DIR}/scripts/resolve-canonical.ts" ] \
  || { echo "Scripts missing — run Phase 0 bootstrap"; exit 1; }
"${CLAUDE_SKILL_DIR}/scripts/resolve-canonical.ts" \
  --project-root "$PROJECT_ROOT" \
  --home "$HOME" \
  --manifest-output "/tmp/agentos-manifest-$$.json"
```

Parse `AGENTOS_RESULT` from stdout. Set `MANIFEST_PATH` to `result.manifestWritten`. On non-zero exit or `AGENTOS_ERROR` with code `E_NETWORK`: stop immediately with:
> "Cannot reach the canonical source at `<URL>`. Check your network connection and try again."

If `result.registryRewritten === true`: print `Stale registry detected: gastownhall/agent-os is retired. Updated skills-manifest.json to designgrappler/agent-os.`

Set `SESSION_VERSION` = `result.sessionVersion`, `CANONICAL_VERSION` = `result.canonicalVersion`.

**Active session comparison** (runs after fetch when `SESSION_VERSION` is non-null):
- Compare `SESSION_VERSION` to `CANONICAL_VERSION`:
   - If they are **identical**: proceed normally.
   - If they **differ**: surface the message below and halt at Phase 5 pending user confirmation:
     > "Active session detected at **<stamped-version>**. Applying canonical **<canonical-version>** will update the skills for the next session. Proceed with update now, or cancel to update at next session start?"
     - If the user replies to proceed: continue through all phases normally.
     - If the user replies to cancel: stop after Phase 4. Print: `Update deferred — skills unchanged. Re-run /update-agent-os at next session start.`


---

## Phase 2: Inventory

**Delegate mechanical inventory to `inventory-diff.ts`:**

```bash
"${CLAUDE_SKILL_DIR}/scripts/inventory-diff.ts" \
  --home "$HOME" \
  --project-root "$PROJECT_ROOT" \
  --manifest "$MANIFEST_PATH" \
  --output "/tmp/agentos-diff-$$.json"
```

Parse `AGENTOS_RESULT`. Set `DIFF_PATH` = `result.outputPath`. On non-zero exit or `AGENTOS_ERROR`: show `message` and `hint`, stop.

The script inventories skills, agents, hooks, and scripts from both installed and canonical sets; creates absent `~/.claude/skills/`, `~/.claude/agents/`, and `.claude/hooks/` directories silently; performs three-way SHA-256 sub-classification for Outdated rows against the hash manifests; detects retired artifacts; and scans CLAUDE.md for markers.

Display neither list yet — the diff output file holds all data for Phase 3 → Phase 4.

---

## Phase 3: Diff

**Read the diff output from `$DIFF_PATH`** (written by Phase 2). The JSON structure:

```json
{
  "rows": [{"type": "skill|agent|hook|script", "name": "...", "status": "New|Outdated|Current|LocalOnly", "subclass": "CleanUpdate|ThreeWayConflict|null", ...}],
  "retired": [{"type": "agent|skill|path", "path": "..."}],
  "claudeMdMarkers": {"legacyFormat": false, "bridgeDoc": false, "teamTableStale": []},
  "invariantWarnings": []
}
```

Apply the following wrapper-layer processing:

**Name-similarity heuristic (retained in wrapper):** For skills/agents with status `LocalOnly` whose name resembles a Removed row (typo, case change), offer a **suggestion only** requiring explicit user confirmation. Never treat heuristic as a confirmed rename.

**CLAUDE.md reference scan (retained in wrapper, fires on rename or removal only):**
If `rows` contains at least one Removed or renamed row: scan `CLAUDE.md` for references to those names and collect `CLAUDE.md reference list` for Phase 4.

**Phase 3 output:** a completed set of rows with the wrapper-layer heuristic suggestions appended, ready for Phase 4 rendering. All other detection (three-way sub-classification, retired artifacts, CLAUDE.md marker scans, invariant warnings) was done by the script.

---

## Phase 4: Present Report

Surface release information first — display release version before the action table.

**Enumerated table (always shown in full):** Display one row for every skill, agent, and hook — not just affected items. This gives a complete picture of installation health before any action is taken. Prefix rows with `[skill]`, `[agent]`, or `[hook]`. CLAUDE.md reference rows (`[claude.md]`) are appended after the main table when present.

Status values:
- **`New`** — present in canonical, not installed locally
- **`Outdated`** — installed locally, differs from canonical, and canonical changed since install. For skills and agents this is detected by comparing the installed file's SHA-256 with the canonical manifest's `content-hashes` map
- **`Current`** — installed locally, matches canonical. A skill or agent the user edited locally whose canonical content has not changed since install (base-hash == canonical content hash) also counts as `Current`, so it is not flagged on every run
- **`Local-only`** — installed locally, not in canonical manifest (kept, no action)

Example table:

```
Skills
| Name                              | Type      | Status       | Proposed action                                       |
|-----------------------------------|-----------|--------------|-------------------------------------------------------|
| check-agent-os                    | skill     | Current      |                                                       |
| onboard-existing-project          | skill     | Retired      | Remove if present — folded into install-agent-scaffold |
| update-agent-os                   | skill     | New          | Install → ~/.claude/skills/update-agent-os/           |
| old-skill                         | skill     | Local-only   | (no action — not in canonical)                        |

Agents
| Name                              | Type      | Status       | Proposed action                                       |
|-----------------------------------|-----------|--------------|-------------------------------------------------------|
| backend                           | agent     | Current      |                                                       |

Hooks
| Name                              | Type      | Status       | Proposed action                                       |
|-----------------------------------|-----------|--------------|-------------------------------------------------------|
| block-orchestrator-execution.sh   | hook      | Outdated     | Update → overwrite .claude/hooks/                     |
| stop-reminder.sh                  | hook      | Current      |                                                       |
```

If the canonical hook set is empty: print `Hooks: none in canonical manifest` and omit the Hooks table entirely.

If there are no New, Outdated, or Removed rows across all three groups, state: "Your installation is up to date — no changes needed." and stop (the enumerated table still appears above this message).

**Safety-control gate for hook rows:** Before presenting any `[hook]` row with Status `Outdated` or `New`, display verbatim:
> `This is a safety-control hook. Review the diff carefully before approving.`

**Safety-control gate for Outdated rows:** Before presenting any `[skill]` or `[agent]` row with Status `Outdated`, display one of the following messages based on the Phase 3 sub-classification:

- **Clean update** (local-hash == base-hash, or no manifest entry): display verbatim:
  > `This file exists locally and will be overwritten. Canonical has changed; your local copy is unmodified from the last recorded install.`

- **Three-way conflict** (local-hash != base-hash): display verbatim:
  > `THREE-WAY CONFLICT — Your local copy has been modified since the last recorded install, AND the canonical version has also changed. You must choose: keep local (skip) or accept canonical (overwrite). Never auto-overwritten.`

For **Three-way conflict** rows: show the two-way diff (local vs canonical) so the user can see what the canonical change contains. Also display: `Note: base-hash recorded at last install = <base-hash>; local-hash now = <local-hash> — confirms local was modified after install.` Present the resolution prompt: `Type "accept" to overwrite with canonical or "keep" to skip this file.`

For **Clean update** rows: show the standard two-way diff (local vs canonical) and the standard per-file confirmation prompt, as today.

In both cases, per-file confirmation is required — Outdated rows (Clean update or Three-way conflict) cannot be included in "Approve all".

**CLAUDE.md reference rows** — appended after the main table when the diff produced rename or removal rows. These are informational only; see Phase 3 CLAUDE.md reference scan.

**Approval tiers:**
- **New rows** (no local file exists) — eligible for "Approve all". No overwrite risk.
- **Outdated rows** (local file differs from canonical) — require individual per-file confirmation. Cannot be included in "Approve all".
- **Hook rows** — require individual per-hook confirmation (unchanged).
- **`[claude.md]` rows** — explicitly excluded from all approval tiers. These are informational only. Never include `[claude.md]` rows in New, Outdated, or Hook tier prompts. Display them in the table for visibility, but do not ask for approval — no action will be taken on them.

Ask: "Approve all NEW actions (no overwrite risk), a subset, or decline? Outdated rows each require individual confirmation — they will be listed separately."

Wait for the user's response before proceeding to Phase 5.

---

## Phase 5: Apply

**Delegate mechanical apply to `apply.ts`:**

After the user approves actions, build the plan JSON — a flat array where each row is one approved action:

```json
[
  {"type": "skill",  "name": "<skill-name>",         "action": "install|update|remove", "content": "<canonical SKILL.md text>"},
  {"type": "agent",  "name": "<agent-name>",          "action": "install|update|remove", "content": "<canonical agent.md text>"},
  {"type": "hook",   "name": "<hook-file.sh>",         "action": "install|update|remove", "content": "<canonical hook text>"},
  {"type": "script", "name": "<skill>/<file>.ts",      "action": "install|update|remove", "content": "<script text>",
                     "skillName": "<skill>", "relativePath": "scripts/<file>.ts"}
]
```

For install/update rows set `content` to the canonical file text. For remove rows omit `content`. Rename actions are expressed as a remove + install pair.

Write the plan to `/tmp/agentos-plan-$$.json`, then:

```bash
"${CLAUDE_SKILL_DIR}/scripts/apply.ts" \
  --plan "/tmp/agentos-plan-$$.json" \
  --home "$HOME" \
  --project-root "$PROJECT_ROOT" \
  --sprint-id "$SPRINT_ID" \
  --canonical-version "$CANONICAL_VERSION"
```

Parse `AGENTOS_RESULT`. On exit 6 (partial apply): report what succeeded and what failed; show the `failed` array entries. On any other non-zero exit: show `AGENTOS_ERROR.message` and `hint`, stop.

The script handles all filesystem writes — skill directory creation, agent files, hook files (chmod +x), script files (chmod +x), hash-manifest upsert after all writes, and execution receipt append.

**CLAUDE.md reference updates (wrapper-retained):** After the script completes: for each user-approved `[claude.md]` row from the Phase 3 rename reference scan, apply the edit to `CLAUDE.md` using the Edit tool. Print: `updated CLAUDE.md line <N>: <old-ref> → <new-ref>`. Never act on `[claude.md]` legacy format or bridge-doc rows — these are informational only.

**Hook settings.json advisory (wrapper-retained):** If any hook row was applied, print: `note: verify .claude/settings.json PreToolUse wiring references .claude/hooks/<E>`

Never apply an action the user did not explicitly approve.

---

## Phase 6: Connectors symlink

**Condition:** Runs automatically on every update run (unconditional — not gated on actions applied).

**Delegate to `patch-gitignore.ts`:**

```bash
"${CLAUDE_SKILL_DIR}/scripts/patch-gitignore.ts" \
  --home "$HOME" \
  --project-root "$PROJECT_ROOT"
```

Parse `AGENTOS_RESULT`. On non-zero exit: show `AGENTOS_ERROR.message` and `hint`; continue (non-fatal).

Print status based on result:
- `result.symlinkCreated === true` → `connectors symlink   created → docs/context/connectors.md`
- `result.symlinkAlreadyPresent === true` → `connectors symlink   already present`
- Neither (source absent) → `Phase 6 skipped — ~/.claude/connectors.md not found.`
- `result.gitignoreUpdated === true` → `gitignore   updated — added: <result.linesAdded.join(", ")>`

---

## Phase 7: Canonical settings.json patch-if-absent

**Condition:** Runs automatically after Phase 5 whenever at least one action was applied.

**Delegate to `patch-settings.ts --target project`:**

```bash
"${CLAUDE_SKILL_DIR}/scripts/patch-settings.ts" \
  --target project \
  --home "$HOME" \
  --project-root "$PROJECT_ROOT"
```

Parse `AGENTOS_RESULT`. On non-zero exit: show `AGENTOS_ERROR.message` and `hint`; continue (non-fatal).

Print status block based on result:
```
Canonical settings.json patch-if-absent:
  worktree.baseRef   added ("head")  |  already present (unchanged)  [from result.worktreeBaseRefAdded]
  hooks.Stop         added           |  already present (unchanged)  [from result.stopHookAdded]
```

If `result.skipped` is set: print `Phase 7 skipped — <result.skipped>`.

The script patches **only absent** canonical fields (`worktree.baseRef`, standard `Stop` hook). It never overwrites an existing value and never touches user-owned fields (`permissions`, allow/deny lists, `mcpServers`, custom hooks).

---

## Phase 8: Global scaffold-check hook

**Condition:** Runs unconditionally on every update run.

> Note: `agent-os-scaffold-check.sh` is intentionally **not** listed in `skills-manifest.json` `hooks[]`. That array enumerates project-scoped hooks installed to `.claude/hooks/`; scaffold-check is a global hook installed to `~/.claude/hooks/` by this phase alone. Its absence from `hooks[]` is correct — do not add it there.

**Delegate to `patch-settings.ts --target global`:**

```bash
"${CLAUDE_SKILL_DIR}/scripts/patch-settings.ts" \
  --target global \
  --home "$HOME" \
  --project-root "$PROJECT_ROOT" \
  --hook-src "${CANONICAL_SOURCE}/claude/hooks/agent-os-scaffold-check.sh" \
  --guard-src-dir "${CANONICAL_SOURCE}/claude/hooks"
```

Where `CANONICAL_SOURCE` is the local checkout path of the canonical source (resolved from `MANIFEST_PATH`). If the hook source file cannot be located, omit `--hook-src` and let the script skip the hook copy (the `UserPromptSubmit` patch still runs). If `global-agent-write-guard.sh` or `global-agent-write-marker.sh` cannot be located under `${CANONICAL_SOURCE}/claude/hooks`, omit `--guard-src-dir`; the script then wires the guard only if both files are already installed in `~/.claude/hooks/` (it never writes a dangling command path).

> Note: `global-agent-write-guard.sh` and `global-agent-write-marker.sh` (B23 global agent write guard, S98 T98.4) are global hooks like scaffold-check and are likewise intentionally **not** listed in `skills-manifest.json` `hooks[]`. The guard blocks main-thread Edit/Write to `~/.claude/agents/**` unless the marker setter has recorded a sanctioned-skill invocation (`create-agent`) in the same session; subagent calls (`agent_id` present) pass through.

Parse `AGENTOS_RESULT`. On non-zero exit: show `AGENTOS_ERROR.message` and `hint`; continue (non-fatal).

Print status block based on result:
```
Phase 8: Global scaffold-check hook
  hook installed         ~/.claude/hooks/agent-os-scaffold-check.sh   |  hook copy skipped (no --hook-src)
  UserPromptSubmit       added  |  already present (unchanged)  |  skipped — settings.json absent or invalid
  agent write guard      installed + wired  |  already present (unchanged)  |  skipped — guard files not installed
                         [from result.agentGuardCopied / agentGuardInstalled / agentGuardPreToolUseAdded /
                          agentGuardMarkerPreToolUseAdded / agentGuardUserPromptExpansionAdded]
```

The script: creates `~/.claude/hooks/` if absent, copies and chmods the hook when `--hook-src` is provided, copies and chmods both agent-guard hooks when `--guard-src-dir` is provided, reads `~/.claude/settings.json`, and patches `hooks.UserPromptSubmit`, and (only when both guard files are installed) the guard's `hooks.PreToolUse` (`Edit|Write` with `if` `Edit(~/.claude/agents/**)` / `Write(~/.claude/agents/**)`, and `Skill`) and `hooks.UserPromptExpansion` (`create-agent`) entries, each only when absent. It never logs secret values from the settings file.

> **Decision (T78.1b, S78):** `~/.claude/hooks/` is an authorized write target for this skill. The scaffold-check hook was the first authorized file there. The "Do NOT modify `~/.claude/hooks/`" constraint below carries an explicit exception for this file.
>
> **Decision (T98.4, S98 — pending Tim approval):** second exception — `global-agent-write-guard.sh` and `global-agent-write-marker.sh` are also authorized `~/.claude/hooks/` writes for this phase (enumerated write #9), with their `~/.claude/settings.json` wiring as enumerated write #11.

---

## Phase 9: Summary

```
Refresh complete: N installed, N renamed, N removed, N updated, N skipped.
Skills: <counts>. Agents: <counts>. Hooks: <counts>. CLAUDE.md: <N> reference(s) updated.

Agent OS updated. These changes apply globally — all projects on this machine now use the latest agents and skills.
```

**Post-apply commit advisory (fires when at least one file was changed):**

If any file was written, overwritten, renamed, or removed during Phase 5, surface:

```
Post-apply: N file(s) changed. Commit these changes now?

  git add -A
  git commit -m "chore: update-agent-os — sync to v<canonical-version>"

Reply `yes` to run this automatically, or run it manually.
```

If the user replies `yes`: run both git commands and print the resulting commit SHA.
If no files were changed during Phase 5: skip this block silently.

---

## Phase 10: Post-Update Health Check

Runs automatically after Phase 5 whenever at least one action was applied.

**Delegate to `health-check.ts`:**

```bash
"${CLAUDE_SKILL_DIR}/scripts/health-check.ts" \
  --project-root "$PROJECT_ROOT" \
  --home "$HOME" \
  --canonical-version "$CANONICAL_VERSION"
```

Parse `AGENTOS_RESULT`. On non-zero exit: show `AGENTOS_ERROR.message` and `hint`; continue (non-fatal).

Print result based on `result.pass`:
```
Post-update health check: PASS
```
Or if `result.pass === false`:
```
Post-update health check: FAIL — [specific check that failed]
```

Failed checks are identified by: `result.orchestratorPresent === false` → orchestrator skill missing; `result.claudeMdHasOrchestratorBehavior === false` → CLAUDE.md missing `## Orchestrator Behavior`.

The script also updates `skills-manifest.json` `release-version` field if it differs from `--canonical-version`. Print the `releaseVersionStatus` message:
- `updated` → `skills-manifest.json release-version updated → <CANONICAL_VERSION>`
- `already_current` → `skills-manifest.json release-version already current — no write`
- `skipped_absent` → `skills-manifest.json not found — skipping (install path owns first creation)`
- `skipped_malformed` → `skills-manifest.json is malformed JSON — skipping release-version stamp. Run /install-agent-scaffold or fix manually.`

A FAIL here does not block the summary — it is advisory, prompting the user to run `/check-agent-os` for full diagnosis.

---

## Phase 11: CLAUDE.md Stale Reference Patch

**Condition:** Runs unconditionally on every update run (cheap read-only scan — no diff required).

Search `CLAUDE.md` for every `renames[].from` name. For each hit, show the line and proposed replacement. Apply only user-approved patches.

If `CLAUDE.md` is absent: print `No CLAUDE.md in working directory — skipping stale-reference scan.`

---

## Coupled-file contract

`update-agent-os` (update path) and `install-agent-scaffold` (install path) govern the same distributed system from two directions. They are a **coupled pair**:

- Any change to how this skill treats a **canonical** field or file MUST be reflected in `install-agent-scaffold/SKILL.md`, and vice versa, so install and update stay in sync.
- **Settings.json note:** this skill **patches canonical fields into `.claude/settings.json` only when they are absent** (`worktree.baseRef`, the standard `Stop` hook — see the patch-if-absent step) and **never overwrites user-owned fields** (`permissions`, allow/deny lists, `mcpServers`, custom hooks). The canonical tier is supplied once by `install-agent-scaffold`; this skill only adds a missing canonical default. Do not extend this skill to write or overwrite any user-owned field without an approved safety review.
- **Scripts tier:** `patch-settings.ts` and `patch-gitignore.ts` are shared with `install-agent-scaffold` (owned by this skill, called cross-skill from `install-agent-scaffold`). Any change to their CLI interface (flag names, result fields, exit codes) requires updating both SKILL.md files. Version the script and bump the required-major in both Scripts tables when the interface changes in a breaking way.
- **Scripts distribution:** `skills-manifest.json` `scripts` entries for all four first-batch skills are authoritative for the update/install path. Any script added to or removed from a skill's `scripts/` directory MUST have a matching entry added or removed in `skills-manifest.json`.
- **Protected-path guard:** the `assertNotProtected` list in every write-capable script mirrors `CLAUDE.md §Hooks`. Any change to the protected-path list requires the same change in every script. Every write-capable script carries both the guard function and a corresponding exit-3 or presence test in its test suite.
- **QA directive:** when either `update-agent-os/SKILL.md` or `install-agent-scaffold/SKILL.md` is in a track's scope, the reviewer must open the coupled file and confirm it needs no matching change. Changing one without a recorded decision on the other is a review failure.

---

## Hard Constraints

- **Write targets are enumerated.** This skill writes only to:
  1. `~/.claude/skills/<name>/SKILL.md`
  2. `~/.claude/skills/<name>/scripts/<file>.ts` — scripts distribution tier; chmod +x applied after write
  3. `~/.claude/agents/<name>.md`
  4. `docs/context/connectors.md` — Phase 6 symlink only; never created as a regular file
  5. `.claude/hooks/<name>.sh` (confirm-required per-hook)
  6. `CLAUDE.md` — reference updates only (Phase 5 and Phase 11, user-approved)
  7. `.claude/settings.json` — Phase 7 patch-if-absent of canonical fields only (`worktree.baseRef`, standard `Stop` hook); never overwrites an existing value, never touches user-owned fields.
  8. `~/.claude/hooks/agent-os-scaffold-check.sh` — Phase 8 only; **exception to the general `~/.claude/hooks/` prohibition.** First of two authorized global hook writes. Decision recorded in T78.1b (S78).
  9. `~/.claude/hooks/global-agent-write-guard.sh` and `~/.claude/hooks/global-agent-write-marker.sh` — Phase 8 only, when `--guard-src-dir` is passed; **second exception to the general `~/.claude/hooks/` prohibition** (B23 global agent write guard). Decision recorded in T98.4 (S98), pending Tim approval.
  10. `~/.claude/settings.json` `hooks.UserPromptSubmit` — Phase 8 patch-if-absent only; adds the scaffold-check hook entry when absent; never overwrites if present.
  11. `~/.claude/settings.json` `hooks.PreToolUse` (`Edit|Write` guard entry, `Skill` marker entry) and `hooks.UserPromptExpansion` (`create-agent` marker entry) — Phase 8 patch-if-absent only, and only when both write #9 files are installed; never overwrites or removes existing entries.
  12. `~/.claude/agent-os-manifest.json` — global hash-manifest for skills, agents, and scripts; written/updated by Phase 5 after all writes complete; upsert only (never removes entries for files not touched this run); created if absent.
  13. `.claude/agent-os-manifest.json` — project hash-manifest for hooks; written/updated by Phase 5 after all writes complete; upsert only; created if absent.
  14. `skills-manifest.json` (project root) — `release-version` field only; written/updated by Phase 10 check-and-write (if version differs from canonical); **never created if absent** (install path owns first creation); never modifies any other field.
- **Never overwrite user-owned `.claude/settings.json` fields** (`permissions`, allow/deny lists, `mcpServers`, custom hooks). The only permitted `.claude/settings.json` writes are Phase 7 patch-if-absent of canonical fields (`worktree.baseRef`, standard `Stop` hook). The only permitted `~/.claude/settings.json` writes are Phase 8 patch-if-absent of `hooks.UserPromptSubmit` and of the agent-guard `hooks.PreToolUse` / `hooks.UserPromptExpansion` entries (write #11). Never write any path not in the enumerated list above.
- **Never delete a file the user has not explicitly approved for removal.**
- **`CLAUDE.md` is never written by this skill** except for approved rename-reference patches (Phase 5 and Phase 11). The legacy-format `[claude.md]` row is informational only — it never triggers a write, overwrite, or modification of `CLAUDE.md`.
- **CLAUDE.md team table reconciliation rows require explicit user approval before edit. Never auto-update the team table.**
- **Phase 3 Diff must prefer the manifest's `renames` array** over any name-similarity heuristic. Heuristic is suggestion-only.
- **Compatibility window:** never treat a missing-but-defaultable frontmatter field as a hard error.
- **CLAUDE.md scan is conditional:** fires only when diff contains at least one rename or removal.
- **Phase 11 is unconditional:** runs on every update run, regardless of whether the diff produced changes.
- **Absent directories are created silently.** No user message. No prompt. Error only if creation fails.
- **Manifest cross-array invariant:** if a name appears in both `renames[].from` and the canonical `skills` or `agents` array, canonical membership is authoritative — never propose rename or removal. Surface a one-line diagnostic.

---

## Verification Checklist (Internal — Run Before Reporting Complete)
- [ ] Canonical source (GitHub) resolved before any prompt was shown; clear error surfaced if unreachable
- [ ] Stale registry check ran; `gastownhall` URL detected and rewritten to `designgrappler` if present
- [ ] `~/.claude/skills/` and `~/.claude/agents/` existence checked; absent directories created silently
- [ ] Release version read from manifest and surfaced before action table
- [ ] Phase 3 Diff run for skills and agents
- [ ] Cross-array invariant guard applied before each `renames` lookup
- [ ] Manifest invariant violations surfaced as diagnostics
- [ ] Compatibility-window check applied; missing-but-defaultable fields surfaced as drift, not errors
- [ ] CLAUDE.md scanned only when diff contains at least one rename or removal
- [ ] CLAUDE.md legacy format check ran (always fires); if `## Initialization Loop` or `AGENTIC.md` reference found, `[claude.md]` informational row added to table
- [ ] CLAUDE.md bridge-doc convention check ran (always fires); if `handoff-t`, `docs/context/handoff`, or `Handoff Bridge` markers found, `[claude.md]` informational row added to table; row NOT included in any approval tier; no action taken in Phase 5
- [ ] `[claude.md]` legacy format row NOT included in any approval tier; no action taken on it in Phase 5
- [ ] Retired-artifacts canonical diff executed: ~/.claude/agents/ and .claude/agents/ diffed against canonical agents[] array; .claude/skills/ diffed against canonical skills[] array (excluding renames[].from); path-structure artifacts checked via explicit bash; all RETIRED: lines surfaced in diff table
- [ ] Phase 4 enumerated table shown — all skills, agents, and hooks listed (not just affected rows); status values are New / Outdated / Current / Local-only
- [ ] If canonical hook set is empty, "Hooks: none in canonical manifest" printed; Hooks table omitted
- [ ] User confirmed before any file was modified
- [ ] Outdated rows were NOT covered by "Approve all" — each required individual confirmation
- [ ] Diff shown for each Outdated row before the user confirmed
- [ ] Phase 9 summary printed with per-type counts
- [ ] Phase 11 ran (unconditionally); CLAUDE.md checked against every renames[].from
- [ ] Phase 6 ran; connectors symlink created if ~/.claude/connectors.md present and docs/context/connectors.md absent; skipped silently otherwise
- [ ] Hooks phase: per-hook explicit confirmation required for each Outdated/New hook; no blanket "approve all" for hooks
- [ ] Hooks phase: no hook with Removed-from-canonical status auto-removed; default was Keep
- [ ] Hooks phase: no user-owned `.claude/settings.json` field (`permissions`, `mcpServers`, custom hooks) overwritten; any settings.json write was Phase 7 canonical patch-if-absent only
- [ ] CLAUDE.md team table reconciliation ran when CLAUDE.md present; stale agent names surfaced as [claude.md] rows; user approval required before edit
- [ ] Post-apply commit advisory shown when at least one file was changed; git commands surfaced or executed on user approval
- [ ] Phase 3 three-way detection ran for every Outdated row; manifest read from the correct install tier (global `~/.claude/agent-os-manifest.json` for skills/agents; project `.claude/agent-os-manifest.json` for hooks)
- [ ] Three-way conflict rows surfaced with the conflict message, base-hash/local-hash disclosure, and explicit choose-side resolution prompt ("accept" or "keep"); not blind-overwritten
- [ ] Clean update rows (local-hash == base-hash, or no manifest entry) proceeded with standard per-file Outdated confirmation flow
- [ ] Absent manifest treated as first-install context; no error raised; all Outdated rows on that run treated as Clean update
- [ ] Phase 5 hash manifest written only after all writes complete (not per-file); not written if Phase 5 produced no writes
- [ ] Manifest entries use the installed file path as key; hash is SHA-256 computed from the written file immediately after write
- [ ] Manifest upsert preserves existing entries for files not touched this run; invalid JSON manifest skipped with advisory message
- [ ] Phase 10 `release-version` stamp: updated when version differed, no-op when already current, skipped cleanly when `skills-manifest.json` was absent or contained malformed JSON
