---
name: streamline-approvals
description: Scans recent Claude Code transcripts, identifies common read-only tool calls, and writes an optimized single-command allowlist to `~/.claude/settings.json` (global). Extracted-script allow rules go to the current project's `.claude/settings.local.json` (project-local, gitignored), never global.
whenToUse: When permission prompts are slowing down development and you want to pre-approve common read-only tool calls. Run periodically as your usage patterns evolve.
---
# Streamline Approvals
Scans recent Claude Code transcripts, identifies common read-only tool calls, and writes an optimized allowlist of single-command patterns to `~/.claude/settings.json` (global) to reduce permission prompts across all projects. When repeated read-only compound commands are extracted into project scripts, their `Bash(bash scripts/<name>.sh)` allow rules are written to the current project's `.claude/settings.local.json` only, because a relative script rule in global settings would auto-approve any same-named script in any other repository. Focuses exclusively on read-only operations — nothing that writes, deletes, pushes, or installs.

## Profile Argument-Detection (runs before everything else)

If the skill is invoked with an argument, process it here and **exit** — do NOT continue to the transcript scanner.

### `auto` argument
1. Read `~/.claude/settings.json`. If the file does not exist, create it with `{"permissions":{"allow":[]}}`. If `permissions.allow` is missing, create it as an empty array.
2. Use `jq` to append `"Agent"` and `"Task"` to `permissions.allow` if not already present. De-duplicate. Write back atomically (write to a temp file in the same directory, then `mv` — never use `>` redirect).
3. Verify: `jq '.permissions.allow | index("Agent")' ~/.claude/settings.json` must return a non-null index. Same for `"Task"`. Verify all other top-level keys are unchanged.
4. Report: `Applied 'auto' profile. Agent and Task allowlisted in ~/.claude/settings.json. Sprint Coordinator Agent spawns will proceed without per-call prompts.`
5. Exit. Do not run the transcript scanner.

### `gated` argument
1. Read `~/.claude/settings.json`. If the file does not exist or `permissions.allow` is missing or empty, report `Already in 'gated' posture — no Agent allowlist entry present.` and exit zero (idempotent).
2. Use `jq` to remove any element of `permissions.allow` equal to `"Agent"` or `"Task"`. Preserve all other entries. De-duplicate. Write back atomically.
3. Verify: `jq '.permissions.allow | index("Agent")' ~/.claude/settings.json` must return `null`. Same for `"Task"`. Verify other entries are preserved.
4. Report: `Applied 'gated' profile. Agent allowlist entry removed from ~/.claude/settings.json. Sprint Coordinator Agent spawns will now require a per-call permission prompt.`
5. Exit. Do not run the transcript scanner.

### Unknown argument
If the argument is any other non-empty string, surface this error and exit — do NOT run the transcript scanner:
```
Unknown profile: <arg>. Valid profiles: auto, gated. Run /streamline-approvals (no argument) for the transcript scanner.
```

### No argument
Fall through to the transcript scanner (Steps 1–10 below).

---

## Auto-Trigger
Invoke when the user says:
- "reduce permission prompts", "fewer prompts", "stop asking me about permissions"
- "add to allowlist", "update settings allowlist"
- "scan transcripts for permissions"

---

## Hard Constraints
- **Read-only only.** Never allowlist a command that writes, deletes, renames, pushes, merges, installs, or runs a build/test with side effects. When in doubt, leave it out.
- **No arbitrary code execution.** Never allowlist a wildcard pattern for interpreters (`python3`, `node`, `bun`, `deno`, `ruby`, etc.), shells (`bash`, `sh`, `zsh`, `eval`, `exec`, `ssh`), package runners (`npx`, `bunx`, `uvx`), or task-runner wildcards (`bun run *`, `npm run *`, `make *`). An exact form like `Bash(bun run typecheck)` is fine; `Bash(bun run *)` is not.
- **Merge, never overwrite.** Preserve all existing keys and existing `permissions.allow` entries. De-duplicate. Never reorder unrelated fields.
- **Global settings (single-command patterns only).** Single-command patterns from Steps 3–7 (Bash command patterns, MCP tools, `WebFetch`) are written to `~/.claude/settings.json` — not `.claude/settings.json`, not `.claude/settings.local.json`. Patterns found across multiple projects belong globally; writing per-project leaves prompts unresolved everywhere else. **Never** write a project-relative script entry (`Bash(bash scripts/...)`, `Bash(sh scripts/...)`, `Bash(./scripts/...)`, or any other rule naming a relative path to a project file) to `~/.claude/settings.json`: a `Bash(...)` rule matches command text only, with no cwd restriction, so a global relative rule auto-approves a same-named script in every repository Claude opens.
- **Script permissions are project-local.** Allow rules for extracted scripts (Step 8a) are written only to the current project's `.claude/settings.local.json` (project scope, personal, gitignored, local to this machine — entries do not carry across machines or to teammates). Never to `~/.claude/settings.json`, and never to the committed `.claude/settings.json`. Residual risk accepted: the rule approves the script by name, so the script can be edited after approval (TOCTOU) and the edited content will run without a prompt in this project.
- **One confirmation gate for every permission write.** Every write to any settings file — global patterns, project-local script entries, and legacy-entry migration (Step 6a) — is listed in the Step 9 confirmation gate with its exact target file, and nothing is written before an explicit "yes".
- **Scripts directory scope.** When Step 8a extracts a compound command into a script, write the script to `scripts/<name>.sh` inside the current project's working directory (the per-project repo). Do not write extracted scripts to global paths (`~/.claude/`, `/usr/local/bin/`, etc.). The `scripts/` directory and its contents belong to the project repo, not the global Agent OS install.

---

## Protocol

### Step 1 — Locate transcripts
Session transcripts live at `~/.claude/projects/<sanitized-cwd>/*.jsonl`. Each line is a JSON object. Tool calls appear as `assistant` messages with `message.content[]` entries of `type: "tool_use"`. The `name` field identifies the tool (e.g. `"Bash"`, `"mcp__slack__slack_read_thread"`); for Bash, `input.command` is the shell string.

Scan recent transcripts across the user's full projects dir — not just the current project — so the allowlist reflects actual usage. Cap at the 50 most-recently-modified JSONL files.

### Step 2 — Extract tool-call frequencies
- **Bash calls:** parse `input.command` with the following normalizations before recording:

  1. **Env-var prefixes** — if the command starts with `KEY=value` assignments (e.g. `GH_HOST=github.com gh run list`), strip the prefix to identify the base command, but record the original prefix separately. The base command is used for read-only classification; the prefix is preserved in the generated pattern (e.g. `Bash(GH_HOST=github.com gh *)`).

  2. **`git -C <path> <subcommand>`** — if the command matches `git -C <path> <subcommand> ...`, extract `<subcommand>` as the operative token. Record as `git -C * <subcommand>` for classification. These are NOT auto-allowed by Claude Code even when the subcommand is read-only — they need explicit allowlist entries.

  3. **Compound commands** (`&&`, `||`, `|`, `;`, `for`/`while` loops, subshells) — flag these separately as "compound — cannot allowlist as-is." Do not classify constituent commands here — Step 8a applies the read-only filter to every constituent before any extraction is proposed. Normalize whitespace (collapse all runs of whitespace to a single space, trim leading/trailing whitespace) to produce a canonical form for each compound, then count occurrences of each canonical form across all scanned transcripts. Collect the resulting canonical-form → count map in a separate list for Step 8a and the Step 10 gap report.

  4. **Everything else** — take the leading command token (handling `sudo`, `timeout`). Record the command + first subcommand pair (e.g. `git status`, `gh pr view`, `ls`).

- **MCP calls:** record the full tool name (e.g. `mcp__slack__slack_read_thread`).
- **Built-in tool calls:** record other tool names that aren't Bash or MCP — specifically `WebFetch`.

Count occurrences across all scanned transcripts.

### Step 3 — Filter to read-only (plus workspace management)
Keep commands that don't mutate state, **plus** workspace management operations that are safe to allowlist even though they touch the filesystem. Examples of safe read-only commands: `git status/log/diff/show/branch`, `gh pr view/list/diff`, `gh issue view/list`, `gh run view/list`, `rg`, `grep`, `find`, `bun run typecheck`, `bun run lint`, `docker ps/logs`, `kubectl get/describe`, `ps`, `env`, `printenv`, `WebFetch`, any MCP tool with `read`/`get`/`list`/`search`/`view`/`retrieval` in its name.

Workspace management operations to include: `git worktree add/remove/list/prune/move/lock/unlock` — these manage local working trees and are safe to allowlist as `Bash(git worktree *)`.

### Step 4 — Drop auto-allowed commands
These never prompt in Claude Code — skip them:

- **Always auto-allowed (any args):** `cat`, `head`, `tail`, `wc`, `stat`, `ls`, `cd`, `find`, `diff`, `echo`, `printf`, `date`, `which`, `file`, `grep`, `egrep`, `fgrep`, `rg`, `jq`, `sort`, `uniq`, `tree`, `ps`, `du`, `df`, and most other standard read-only Unix utilities.
- **Auto-allowed with zero args only:** `pwd`, `whoami`, `alias`.
- **All git read-only subcommands:** `git status`, `git log`, `git diff`, `git show`, `git blame`, `git branch`, `git tag`, `git remote`, `git ls-files`, `git stash list`, `git reflog`, `git worktree list`, etc.
- **`git worktree add/remove/prune/move/lock/unlock` — NOT auto-allowed.** Even though worktree management is safe to allowlist, only `git worktree list` is auto-allowed. All other `git worktree` subcommands prompt and should be suggested as `Bash(git worktree *)`.
- **`git -C <path> <subcommand>` — NOT auto-allowed.** Even when the subcommand is read-only, Claude Code does not auto-allow `git -C` variants (the `-C` flag shifts the subcommand to the third token position). Do not drop these — let them flow through as allowlist candidates with pattern `Bash(git -C * <subcommand> *)`.
- **All gh read-only subcommands:** `gh pr view/list/diff/checks/status`, `gh issue view/list`, `gh run view/list`, `gh repo view`, `gh release view/list`, `gh auth status`, etc.
- **Docker read-only:** `docker ps`, `docker images`, `docker logs`, `docker inspect`.

**Source of truth:** If you're unsure whether a command is already covered, grep `src/tools/BashTool/readOnlyValidation.ts` (`READONLY_COMMANDS`, `READONLY_NOARGS`, `READONLY_EXACT`, `COMMAND_ALLOWLIST`) and `src/utils/shell/readOnlyCommandValidation.ts` (`GIT_READ_ONLY_COMMANDS`, `GH_READ_ONLY_COMMANDS`, `DOCKER_READ_ONLY_COMMANDS`) in the Claude Code repo. Never guess — check the source.

### Step 5 — Pick the pattern form
Use the narrowest pattern that covers observed usage:
- Many variants of the same Bash command (`git log`, `git log --oneline`, `git log main..HEAD`) → `Bash(git log *)` (space before `*` is required for prefix matching)
- Single exact Bash invocation → `Bash(foo)` with no wildcard
- **Env-var prefixed commands** — preserve the prefix in the pattern. `GH_HOST=github.com gh run list` → `Bash(GH_HOST=github.com gh *)`. Use a wildcard after the base command if multiple variants appear; use an exact form if only one invocation was observed.
- **`git -C` variants** — use `Bash(git -C * <subcommand> *)`. One entry per distinct read-only subcommand observed (e.g. `Bash(git -C * status *)`, `Bash(git -C * log *)`).
- **MCP tools — prefer server-level entries.** If multiple tools from the same server appear (e.g. `mcp__figma__get_file` and `mcp__figma__get_component`), use the server prefix `mcp__figma` — it covers all tools from that server and avoids a growing list of individual entries. Use a specific full tool name only if you want to allow one tool from a server while leaving others unapproved.
- **`WebFetch`** — use the bare tool name verbatim.

### Step 6 — Cross-reference current allowlist
Read `~/.claude/settings.json` and extract the current `permissions.allow` entries. Also resolve the project-local settings file (see **Project-local target** in Step 8a) and, if it exists, read its `permissions.allow` entries — these are used only to cross-reference script rules in Step 8a. For each candidate pattern from Steps 3–5, mark it as one of:
- **Already covered** — an existing allowlist entry already matches it (exact or prefix). Skip entirely — don't re-add or surface.
- **Approved manually** — the pattern appears in transcripts, is not auto-allowed, and is not in the current allowlist. This means the user has been approving it via prompt every time. These are the highest-priority entries to add.
- **New suggestion** — a read-only pattern that appears frequently but hasn't been explicitly encountered as a prompt yet.

### Step 6a — Legacy global script entries (one-time migration)
Earlier versions of this skill wrote extracted-script rules to global settings. Check for them on every run:

1. From the `~/.claude/settings.json` `permissions.allow` entries read in Step 6, select every entry whose `Bash(...)` content names a project-relative script path — it starts with `bash scripts/`, `sh scripts/`, `./scripts/`, or `scripts/`. Known entries left by earlier runs: `Bash(bash scripts/check-git-state.sh)` and `Bash(bash scripts/worktree-add.sh)`. Example filter:
   ```
   jq -r '.permissions.allow[]? | select(test("^Bash\\((bash |sh )?(\\./)?scripts/"))' ~/.claude/settings.json
   ```
2. If none are found, skip this step silently.
3. If any are found, list them and explain the risk before asking anything:
   ```
   LEGACY GLOBAL SCRIPT ENTRIES in ~/.claude/settings.json:
     1. Bash(bash scripts/check-git-state.sh)   [script exists in this project: yes]
     2. Bash(bash scripts/worktree-add.sh)      [script exists in this project: no]

   Risk: a Bash(...) rule matches command text only, with no cwd restriction. These entries
   auto-approve ANY file at scripts/<name>.sh in ANY repository Claude opens, including
   repositories you did not write.
   ```
4. For each entry, offer: **remove** (delete it from `~/.claude/settings.json`), **move** (delete it from `~/.claude/settings.json` and add the same rule to this project's `.claude/settings.local.json`), or **keep** (leave it unchanged; it is listed again on the next run). Offer **move** only when the script exists in this project and its contents pass the Step 8a read-only filter; otherwise offer only remove or keep. The user may answer per entry or with one batch answer (e.g. "remove all", "move 1, remove 2"). Do not assume a default answer.
5. When showing a **move** option, add this note: TOCTOU risk accepted — the rule approves the script by name, so the script can be edited after approval and the edited content will run without a prompt in this project.
6. Record the decisions only — **write nothing in this step.** Step 9 lists the decisions in its confirmation gate and applies them there. Never remove or move an entry silently or without an explicit answer.

### Step 7 — Prioritize
1. **Approved manually** entries first (sorted by count descending) — these directly eliminate recurring prompts.
2. **New suggestions** second (sorted by count descending). Drop anything with fewer than ~3 occurrences. Cap the combined list at ~20 entries.

### Step 8 — Present to user
Show the prioritized list as a markdown table before writing anything, with a tier label:

| # | Pattern | Count | Tier | Notes |
|---|---------|-------|------|-------|
| 1 | `Bash(npx tsc --noEmit)` | 34 | Approved manually | TS type-check |
| 2 | `mcp__figma` | 18 | Approved manually | Figma reads |
| 3 | `Bash(curl -s *)` | 12 | New suggestion | API reads |

### Step 8a — Compound Script Extraction (proposal only — runs before the Step 9 gate)
Using the canonical-form → count map built in Step 2, sort the compound commands into tiers. This step proposes scripts and collects the user's choices. It writes **no** files and **no** permissions; every write happens in Step 9, after its single confirmation gate.

**Read-only filter (applies before any proposal):** Split each compound on `&&`, `||`, `|`, and `;` into its constituent commands. Every constituent must pass Steps 3–4 (read-only, or auto-allowed read-only) **and** the "No arbitrary code execution" hard constraint. Send the compound to the CANNOT ALLOWLIST bucket — never propose it for extraction — if any of the following holds:
- a constituent writes, deletes, renames, moves, pushes, merges, commits, stages, installs, or runs a build/test with side effects (e.g. `git add . && git status` fails because of `git add`);
- a constituent invokes an interpreter, shell, `eval`/`exec`, `ssh`, a package runner, or a task runner (e.g. `python3 -c ...`, `bash -c ...`, `npx ...`, `make ...`);
- the compound redirects output to a file (`>`, `>>`, `tee`), other than `/dev/null` or a file-descriptor duplication such as `2>&1`;
- the compound contains constructs that cannot be classified one constituent at a time: `for`/`while` loops, subshells `( ... )`, command substitution `$( ... )` or backticks, heredocs, or `xargs` running anything not read-only.

When in doubt, leave it out.

**Tier A — extraction candidates (3 or more occurrences, and every constituent passed the read-only filter):**

For each such canonical form:
1. Propose a descriptive script name under `scripts/` that captures the command's purpose (e.g. `scripts/check-status.sh`, `scripts/verify-build.sh`).
2. Show the proposed script contents — a minimal shell script wrapping the compound exactly as observed (canonical form) — together with the exact allow rule and its target file. Example:
   ```
   Proposed: scripts/check-status.sh
   #!/usr/bin/env bash
   set -euo pipefail
   git remote -v && GH_HOST=github.com gh auth status 2>&1 | head -10

   Allow rule:  Bash(bash scripts/check-status.sh)
   Target file: <project-root>/.claude/settings.local.json  (project-local, gitignored; NOT ~/.claude/settings.json)
   ```
3. Ask the user to **approve**, **decline**, or **rename** each proposed script individually. Wait for the user's response before continuing.
4. For each approved script, add two items to the Step 9 write plan: the script file `scripts/<name>.sh` (in the current project's working directory), and the rule `Bash(bash scripts/<name>.sh)` targeting the project-local settings file. Leave the rule out if Step 6 found it already in the project-local file.
5. Declined scripts are skipped entirely — move them to the "CANNOT ALLOWLIST" bucket in the Step 10 gap report.
6. Renamed scripts use the user-supplied name in place of the proposed name; otherwise the process is identical.

**Tier B — low-frequency compounds (fewer than 3 occurrences):**

Do not propose script extraction for these. Continue to report them as un-allowlistable in the Step 10 gap report under the "CANNOT ALLOWLIST" bucket.

**Project-local target:** Resolve the project-local settings file once and use the same path in Steps 6, 6a, 8a, and 9:
- Inside a git repository, use the main checkout root. In a worktree this is the main checkout, not the worktree, which is where Claude Code itself reads and writes the local file: `dirname "$(git rev-parse --path-format=absolute --git-common-dir)"`. The target is `<root>/.claude/settings.local.json`.
- Outside a git repository, use `.claude/settings.local.json` in the current working directory.
- `.claude/settings.local.json` is personal and local to this machine; its entries do not carry across machines or to teammates. Claude Code keeps the file out of git when Claude Code itself creates it, but a file this skill creates is not ignored automatically. Before writing, run `git -C <root> check-ignore -q .claude/settings.local.json`. If the file is not ignored, add the line `.claude/settings.local.json` to `<root>/.gitignore` as part of the Step 9 write plan, listed in the gate.
- If the file is tracked by git (`git -C <root> ls-files --error-unmatch .claude/settings.local.json` succeeds), do not write script rules to it: it would be committed and shared, and its allow rules would then wait for workspace trust. Drop those rules from the write plan and report them in Step 10.

### Step 9 — Confirm, then write
**Confirmation gate:** Before writing anything, show the complete write plan with the exact target file for each item, then ask once:
```
Write plan:
  ~/.claude/settings.json
    + [N] single-command patterns (Step 8 table)
    - [K] legacy script entries removed (Step 6a): Bash(bash scripts/worktree-add.sh), ...
  <project-root>/.claude/settings.local.json   (project-local, gitignored, this machine only)
    + [M] script rules (Step 8a): Bash(bash scripts/check-status.sh), ...
    + [J] legacy script entries moved from global (Step 6a): Bash(bash scripts/check-git-state.sh), ...
  <project-root>/.gitignore
    + .claude/settings.local.json   (only if not already ignored)
  scripts/check-status.sh   (new file, chmod +x)

Proceed? (yes / no)
```
Leave out any line with nothing to write. If the plan is empty, skip the gate and go to Step 10. Wait for explicit "yes" before writing. If no, write nothing and stop.

After "yes", apply in this order:
1. **Scripts.** For each approved script: create `scripts/` in the current project if it is missing (`mkdir -p scripts`), write `scripts/<name>.sh`, and make it executable (`chmod +x scripts/<name>.sh`).
2. **Project-local settings** (`<project-root>/.claude/settings.local.json`). If `.claude/` or the file does not exist, create it with `{"permissions":{"allow":[]}}`. Merge, never overwrite: use `jq` to append the script rules and any moved legacy entries to `permissions.allow`. Preserve all existing keys and entries; de-duplicate; don't touch `permissions.deny`, `permissions.ask`, or any other field. Write atomically (write to a temp file in the same directory, then `mv` — never use `>` onto the target). Add the `.gitignore` line if the plan includes it.
3. **Global settings** (`~/.claude/settings.json`). Create the file if it doesn't exist. Append the single-command patterns to `permissions.allow`, and remove only the legacy entries the user chose to remove or move in Step 6a. Preserve all other keys and entries; de-duplicate; don't touch `permissions.deny`, `permissions.ask`, or any other field. Write atomically.
4. **Verify.** For each settings file written, compare `jq -S` output before and after: the only differences must be the planned additions and removals. Then run the Step 6a filter on `~/.claude/settings.json` and confirm it returns only the entries the user chose to **keep**.

### Step 10 — Report back
Tell the user: what was added (count + examples, and the file each went to), what was already in the allowlist, which legacy entries were removed, moved, or kept (Step 6a), and what was skipped and why (e.g. "dropped `rm` and `git push` — not read-only; dropped `cat`/`ls`/`git status` — already auto-allowed").

**Known gaps — commands that cannot be allowlisted:**

If compound commands were detected in Step 2, report them here:

```
EXTRACTED TO SCRIPTS (read-only compound commands, 3+ occurrences — proposed in Step 8a, written in Step 9):
  - `git remote -v && GH_HOST=github.com gh auth status 2>&1 | head -10`
    → scripts/check-status.sh  (Bash(bash scripts/check-status.sh) added to <project-root>/.claude/settings.local.json — this project and this machine only)

CANNOT ALLOWLIST (compound commands: not read-only, fewer than 3 occurrences, or declined in Step 8a):
  These commands triggered prompts but cannot be safely pattern-matched:
  - `ls ~/.claude/skills/ && cat CLAUDE.md | grep skill`   (fewer than 3 occurrences)
  - `git add . && git status`                              (not read-only: git add)

  Fix (read-only compounds only): extract into a named script and allowlist the script
  in this project's .claude/settings.local.json — never in ~/.claude/settings.json.
  Example:
    scripts/check-skills.sh  →  Bash(bash scripts/check-skills.sh)  in <project-root>/.claude/settings.local.json

  Compound constructs (&&, ||, |, ;, for/while loops) always prompt
  regardless of whether the constituent commands are safe.
```

---

## Named Profiles

Two predefined presets map the old `operatingMode` labels to approval-frequency configurations. Run `/streamline-approvals` and invoke a profile name to batch-apply the preset.

### `auto` profile

Adds Agent-tool spawn to the approval allowlist — equivalent to the auto-approve mode posture. With this profile active, the Sprint Coordinator's Agent tool calls proceed without a per-spawn permission prompt.

**To apply:** Run `/streamline-approvals auto`

Effect: adds `Agent` (or the equivalent Agent-tool pattern) to `~/.claude/settings.json` `permissions.allow`. The Sprint Coordinator can spawn Specialists inline without per-call prompts.

### `gated` profile

The default posture — no pre-approved Agent spawns. The Claude Code permission prompt fires on each Agent tool call. Equivalent to the post-T23.A.1 gated-approve mode behavior.

**To apply:** Run `/streamline-approvals gated`

Effect: removes any Agent-tool spawn entry from `~/.claude/settings.json` `permissions.allow` (if present). Every Sprint Coordinator Agent spawn requires an inline approve/deny decision from the Conductor.

### When to use which

| Profile | Use when |
|---------|----------|
| `auto` | You've established trust in the pipeline; want hands-off sprint execution |
| `gated` | You want per-spawn approval; high-stakes sprints; onboarding a new Specialist |

The profile shorthand (`gated`/`auto`) maps to the mode labels (`gated-approve`/`auto-approve`) — `gated` selects `gated-approve` mode, `auto` selects `auto-approve` mode.
