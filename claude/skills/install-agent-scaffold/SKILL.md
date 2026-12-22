---
name: install-agent-scaffold
description: Bootstraps a new project with the Agent OS structure, or onboards an existing project into Agent OS. Mode is detected at Step 1: existing-project path runs when CLAUDE.md contains Agent OS content, or when existing-code signals are detected and the user confirms the project is not a distribution repo; new-project path runs otherwise.
allowed-tools: Bash("${CLAUDE_SKILL_DIR}/scripts/verify-install.ts" *) Bash("${CLAUDE_SKILL_DIR}/scripts/resolve-release-version.ts" *) Bash("${CLAUDE_SKILL_DIR}/scripts/register-project.ts" *) Bash("${CLAUDE_SKILL_DIR}/scripts/install-session-hook.ts" *) Bash("${CLAUDE_SKILL_DIR}/../update-agent-os/scripts/patch-settings.ts" *) Bash("${CLAUDE_SKILL_DIR}/../update-agent-os/scripts/patch-gitignore.ts" *)
---
# Install Agent Scaffold
Handles both new-project bootstrapping and existing-project onboarding in a single skill. Mode is detected at Step 1 based on whether the project has an existing Agent OS initialization or existing-code signals. Each mode path is fully self-contained.

---

## Scripts

| Script | Version | Required major | Owner |
|---|---|---|---|
| `verify-install.ts` | 1.0.0 | 1 | this skill |
| `resolve-release-version.ts` | 1.0.0 | 1 | this skill |
| `register-project.ts` | 1.0.0 | 1 | this skill |
| `install-session-hook.ts` | 1.0.0 | 1 | this skill |
| `patch-settings.ts` | 1.0.0 | 1 | `update-agent-os` |
| `patch-gitignore.ts` | 1.0.0 | 1 | `update-agent-os` |

**Shared scripts** (owned by `update-agent-os`) are called via the cross-skill path:
```
"${CLAUDE_SKILL_DIR}/../update-agent-os/scripts/patch-settings.ts"
```
If missing: "Agent OS scripts missing — run `/update-agent-os` first."

**Before first use, check scripts are present:**
```bash
[ -x "${CLAUDE_SKILL_DIR}/scripts/verify-install.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
```
For each script, run `--version` and verify the major matches the required major in the table above. On mismatch: "Script version mismatch — run `/update-agent-os`."

---

## Coupled-file contract

`install-agent-scaffold` (both modes) and `update-agent-os` (update path) govern the same distributed system from two directions. They are a **coupled pair**:

- Any change that adds, removes, or renames a **canonical** field in the `.claude/settings.json` template (section 4g above), or adds/removes a scaffold-generated canonical file, MUST be reflected in `update-agent-os/SKILL.md` so the install and update paths stay in sync — and vice versa.
- **Scripts distribution tier**: `update-agent-os` installs the `scripts` manifest tier; `install-agent-scaffold` verifies it via `verify-install.ts --preflight`. Any script added, removed, or renamed in `skills-manifest.json "scripts"` must be reflected in both skills.
- **Shared scripts ownership**: `update-agent-os` owns `patch-settings.ts` and `patch-gitignore.ts`. This skill calls them via the cross-skill path (`${CLAUDE_SKILL_DIR}/../update-agent-os/scripts/`). If a filesystem permission gap prevents the cross-skill path from resolving (tracked as a backlog item), both skills carry byte-identical copies under a parity test.
- **Protected-path guard**: the `assertNotProtected` list in every script mirrors `CLAUDE.md §Hooks`. Any change to the protected-path list requires the same change in every script.
- **Hash manifest files** (`~/.claude/agent-os-manifest.json` for global skills/agents; `.claude/agent-os-manifest.json` for project hooks) are written exclusively by `update-agent-os` Phase 5. This scaffold does not write to the manifest directly — global skills and agents are installed by `/update-agent-os`, which records the base hash at that time. This note satisfies the coupled-file contract acknowledgement that both files reference the manifest write targets.
- **QA directive:** when either `install-agent-scaffold/SKILL.md` or `update-agent-os/SKILL.md` is in a track's scope, the reviewer must open the coupled file and confirm it needs no matching change. Changing one without a recorded decision on the other is a review failure.

---

## Mode Detection

At **Step 1**, detection is automatic:
- **CLAUDE.md with `## Orchestrator Behavior`** (`INITIALIZED`) → jump to the **Existing Project Path** section below.
- **Existing-code signals detected and user confirms not a distribution repo** → jump to the **Existing Project Path** section below.
- **No signals** → continue with the **New Project Path** (Steps 0–7).

---

# New Project Path

## Step 0 — Choose Project Folder

Runs before ALL pre-flight checks, git detection, and file creation.

**If `agent-setup.yml` already exists in the current folder**, setup is mid-flight — do not re-prompt. Read `project_root:` from it, set `PROJECT_ROOT` to that value, and skip to Step 1.

Otherwise, ask the user:

> **Where would you like to set up your project?** Enter a folder path, or press Enter to use the current folder. Example: `~/Projects/my-project`
>
> **VS Code users:** if you opened your target folder in VS Code before running this skill, just press Enter — that folder is already the working directory.

Resolve the answer into `PROJECT_ROOT` (always an absolute path) and `FOLDER_CREATED`:

- **Empty / Enter pressed:** run `pwd`; set `PROJECT_ROOT` to its output, `FOLDER_CREATED=false`.
- **A path is provided:** expand a leading `~` to `$HOME`, resolve to absolute, then check whether it exists and is empty/non-empty/missing:
  - **Missing** → confirm: "`[TARGET]` doesn't exist. Create it and install there? (yes/no)". On **yes**: `mkdir -p "$TARGET"`, set `PROJECT_ROOT="$TARGET"`, `FOLDER_CREATED=true`. On **no**: stop.
  - **Exists, non-empty** → warn: "`[TARGET]` already exists and is not empty — installing here mixes Agent OS files with existing content. Continue? (yes/no)". On **yes**: `PROJECT_ROOT="$TARGET"`, `FOLDER_CREATED=false`. On **no**: stop.
  - **Exists, empty** → `PROJECT_ROOT="$TARGET"`, `FOLDER_CREATED=false`.

`PROJECT_ROOT` is the root for every subsequent step. Every bash block in subsequent steps must begin with `cd "$PROJECT_ROOT"`. Every Write/Edit must target an absolute path under `$PROJECT_ROOT`.

---

## Step 1: Pre-flight

**Working directory check (runs before anything else).** Run:

```bash
pwd
```

Validate the result. Stop immediately if cwd matches any of these:
- `/`
- `/Users` or `/home`
- The user's home directory exactly (matches `$HOME`)

If cwd is on that list:
> **Install location looks wrong.**
>
> Agent OS is about to install into `[cwd]`, which is not a project folder.
>
> To fix: open a specific project folder in VS Code (File → Open Folder), then re-run `/install-agent-scaffold`. Or tell me the path you want to install into and I'll use that instead.

Stop. Do not proceed until the user either opens a project folder or confirms a target path.

If cwd is NOT on the blocklist, proceed.

**Dist-repo gate (runs after the working-directory check, before git detection and routing).** A distribution repo is one cloned or installed by end users rather than developed with Agent OS. It is designated by an explicit `.agentosignore` marker file at the repo root. Check:

```bash
[ -f "$PROJECT_ROOT/.agentosignore" ] && echo "DIST_REPO"
```

If output contains `DIST_REPO` → stop with this message and do nothing else:
> This repo is marked as a distribution repo (`.agentosignore`). Agent OS scaffolding was not installed. Delete `.agentosignore` and re-run to override.

Write no files. Do not create `CLAUDE.md`, `AgentOS-Setup.md`, `agent-setup.yml` or `docs/context/`. Do not write an entry to `~/.claude/agent-os-projects.json` (Step 7a and Existing Project Path Phase 6 are never reached). This gate covers both the New Project Path and the Existing Project Path, because both are reached only through Step 1, and it also covers the mid-flight `agent-setup.yml` re-entry. Do not add content-based heuristics for detecting dist repos; the marker file is the only signal.

**Bun gate (runs after the dist-repo gate, before git detection and routing).** Check that `bun` is installed:

```bash
command -v bun >/dev/null 2>&1 && bun --version || echo "BUN_MISSING"
```

If output contains `BUN_MISSING`:
> Agent OS requires `bun` (https://bun.sh). Install with `curl -fsSL https://bun.sh/install | bash` or `brew install oven-sh/bun/bun`, then re-run `/install-agent-scaffold`. No files were written.

Stop. Write no files. This gate cannot itself be a bun script.

**Git detection (always run first).** Check whether the current folder is inside a git repository:

```bash
git rev-parse --git-dir 2>/dev/null
```

- **If the command succeeds (exit 0):** set `GIT_PRESENT=true`. Proceed normally.
- **If the command fails (non-zero exit):** set `GIT_PRESENT=false`. Continue installation with the following adjustments active throughout:
  - In Step 4a (`CLAUDE.md`): omit the `## Worktree Protocol` section and `## Sprint Workflow` section. In their place, emit:
    ```
    > **Note:** No git repo detected — sprint workflow and worktree isolation are unavailable in this session. Run `git init` to activate the full Agent OS feature set on next session start. No reinstall needed — all `.claude/` files remain valid.
    ```
  - In Step 4g (`.claude/settings.json`): omit the `worktree.baseRef` field from the generated JSON.
  - In Step 4h (`.gitignore` additions): skip this step — no git repo means no `.gitignore` to update.
  - In Step 6 (Confirm output): add a notice line: `**Git repo:** Not detected — sprint workflow and worktree isolation unavailable. Run \`git init\` to enable the full feature set on next session start.`

Run these checks in order — stop at the first match:

```bash
[ -f CLAUDE.md ] && grep -q "## Orchestrator Behavior" CLAUDE.md && echo "INITIALIZED"
[ -f AgentOS-Setup.md ] && echo "SETUP_EXISTS"
[ -f agent-setup.yml ]  && echo "YML_EXISTS"
```

- If output contains `INITIALIZED` → **route to the Existing Project Path** section below. Do not continue with the new-project steps.
- If output contains neither `SETUP_EXISTS` nor `YML_EXISTS` (not mid-flight), run the **existing-code signal probe** before routing to the New Project Path:
  ```bash
  ls src app lib 2>/dev/null | head -1
  [ -f README.md ] && echo "HAS_README"
  ls package.json pyproject.toml Cargo.toml 2>/dev/null | head -1
  git log --oneline -1 2>/dev/null
  ```
  If any command produces output (any signal fires) → before routing, ask once: "Is this a distribution repo, one cloned or installed by end users rather than developed with Agent OS? (yes/no)".
  - **yes** → write `$PROJECT_ROOT/.agentosignore` containing one line: `# Agent OS: this is a distribution repo. Agent OS scaffolding and reminders are disabled here. Delete this file to re-enable.` Then stop with the dist-repo gate message above. Write nothing else; do not register the project.
  - **no** → **route to the Existing Project Path** section below. The EP Phase 2 Conflict Check remains the overwrite gate.
  If no signals fire → go to Step 2 (blank new project). Do not ask the designation question for a blank repo.
- If output contains `SETUP_EXISTS` but not `YML_EXISTS` → go to Step 2b.
- If output contains both `SETUP_EXISTS` and `YML_EXISTS` → go to Step 3.

---

## Step 2: Drop Setup Files

Write `AgentOS-Setup.md` to the project root (content below). Also write `agent-setup.yml` to the project root (content below). Then stop and tell the user:

> **Step 1 of 2 complete — setup files created.**
>
> Fill in your project details:
> - **`AgentOS-Setup.md`** — your project name, tech stack, and optional doc migration
> - **`agent-setup.yml`** — your model tier and provider (edit the values, comments explain the options)
>
> When you're done filling in both files, run `/install-agent-scaffold` again. Step 2 will generate: `CLAUDE.md`, agent definitions, `docs/context/` files, and `skills-manifest.json`.

`AgentOS-Setup.md` content:
```markdown
# Agent OS Setup

Fill in the fields below, then run `/install-agent-scaffold` in Claude Code.
This file will be deleted automatically when setup is complete.

---

## Project

**Project name:** 
**Short description:** 

---

## Define Your Tech Stack

Defaults are pre-selected. Replace any value you want to change. Leave blank to skip optional fields.

**Runtime:** Node.js <!-- alternatives: Bun · Python · Go · Deno -->
**Framework:** Express <!-- alternatives: Hono · FastAPI (Python) · Gin (Go) · Koa -->
**Database:** PostgreSQL via Supabase <!-- alternatives: PlanetScale · MongoDB · SQLite · leave blank if none -->
**Frontend framework:** React + Vite <!-- alternatives: Next.js · SvelteKit · Nuxt · Remix · leave blank if none -->
**Styling:** Tailwind CSS <!-- alternatives: CSS Modules · Styled Components · Sass · leave blank if none -->
**Build command:** npm run build <!-- alternatives: bun run build · python -m build -->
**Type check command:** <!-- e.g. bunx tsc --noEmit · mypy · leave blank if none -->
**Linter:** ESLint + Prettier <!-- alternatives: Biome · Ruff (Python) · leave blank if none -->

---

## Existing docs to migrate *(optional)*

Update the paths below to match your actual files. Delete rows that don't apply.

| Current file | Maps to |
|---|---|
| README.md | docs/context/product.md |
| [roadmap, backlog, or requirements doc] | docs/context/plan.md |
| [design spec or product brief] | docs/context/product.md |
| [sprint notes or task list] | docs/context/tracks.md |

---

## Tools / Connectors (optional)

List any MCP servers or external tools you use. Leave blank to add later.

> Entries here are written to `~/.claude/connectors.md` (global — shared across all your projects) and symlinked into this project at `docs/context/connectors.md`.
> If `~/.claude/connectors.md` already exists, it will not be overwritten — add new entries to it manually after setup.

| Name | Type | Command | Purpose | Notes |
|------|------|---------|---------|-------|
|      |      |         |         |       |
```

`agent-setup.yml` content:
```yaml
# Agent OS — Install Configuration
# Fill in values below, then re-run /install-agent-scaffold

# model_tier: tier of model to use for this agent
# Options: fast | balanced | powerful
# fast = lightweight/mechanical tasks, balanced = default, powerful = reasoning-heavy tasks
model_tier: balanced

# provider: AI provider for this agent (optional — omit or leave blank for default Anthropic/Claude)
# Options: anthropic (default) | google | openai | other
# If "other", replace with your provider's identifier string
provider: anthropic

# project root: absolute path where this project is installed (recorded at install time)
project_root: "$PROJECT_ROOT"
```

Stop here. Do not generate any other files.

---

## Step 2b: Missing agent-setup.yml (edge case)

Reached only when `AgentOS-Setup.md` exists but `agent-setup.yml` does not.

Write the following content to `agent-setup.yml` at the project root:

```yaml
# Agent OS — Install Configuration
# Fill in values below, then re-run /install-agent-scaffold

# model_tier: tier of model to use for this agent
# Options: fast | balanced | powerful
# fast = lightweight/mechanical tasks, balanced = default, powerful = reasoning-heavy tasks
model_tier: balanced

# provider: AI provider for this agent (optional — omit or leave blank for default Anthropic/Claude)
# Options: anthropic (default) | google | openai | other
# If "other", replace with your provider's identifier string
provider: anthropic

# project root: absolute path where this project is installed (recorded at install time)
project_root: "$PROJECT_ROOT"
```

Then stop and tell the user:

> **`agent-setup.yml` created.** Confirm the `model_tier` and `provider` values look right, then re-run `/install-agent-scaffold`.

---

## Step 3: Parse AgentOS-Setup.md and agent-setup.yml

Read `AgentOS-Setup.md`. Extract values as follows.

**Project fields** — read `**Project name:**` and `**Short description:**`, take the value after the colon.

**Tech stack fields** — for each `**Field:** value <!-- comment -->` line, take the text between `:` and `<!--` (trim whitespace). If blank, the field is not configured.

**Docs migration** — for each row in the migration table where the "Current file" cell is not a placeholder (not blank, not bracketed), record `{from: "path", to: "docs/context/X.md"}`.

**Extracted values:**
- `NAME` = Project name
- `DESCRIPTION` = Short description
- `RUNTIME`, `FRAMEWORK`, `DATABASE`, `FRONTEND`, `STYLING`, `BUILD_CMD`, `TYPECHECK_CMD`, `LINTER`
- `MIGRATIONS` = list of confirmed doc migration pairs

**Validation** — stop and list what's missing if any of these are blank:
- `NAME`, `DESCRIPTION`, `BUILD_CMD`

Read `agent-setup.yml`. Extract provider and tier as follows.

**`model_tier`** — read the `model_tier:` value (trim whitespace, strip inline comments).
- Valid values: `fast`, `balanced`, `powerful`.
- If missing or not one of the three valid values → stop and tell the user: "Fill in `agent-setup.yml`: `model_tier` must be `fast`, `balanced`, or `powerful`."

**`provider`** — read the `provider:` value (trim whitespace, strip inline comments).
- If the field is absent, blank, or the value is `anthropic` → treat as default; set `PROVIDER` = `anthropic`.
- Any other non-empty value → set `PROVIDER` = that value.

**Map `model_tier` to agent frontmatter alias:**
- `fast` → `haiku`
- `balanced` → `sonnet`
- `powerful` → `opus`

Store the resolved alias as `MODEL_ALIAS`.

If all required values are present → proceed to Step 3b.

---

## Step 3b: Pre-Generation Roster Validation

Run this step using the values extracted in Step 3 (`NAME`, `DESCRIPTION`, `RUNTIME`, `FRONTEND`, `DATABASE`, `BUILD_CMD`). This step fires after parsing and before any file is written.

Evaluate each check below. A check triggers when its condition is true.

**Check 1 — Frontend specialist missing for UI project**
Condition: `DESCRIPTION` contains any of `web app`, `SaaS`, `website`, `frontend`, `UI`, `dashboard`, `interface`, `portal` (case-insensitive) AND `FRONTEND` is blank.
Flag: "Web/UI project description but no frontend framework configured — a frontend specialist may have nothing to own."

**Check 2 — Database specialist missing for data-heavy project**
Condition: `DESCRIPTION` contains any of `API`, `data pipeline`, `database`, `backend`, `data store`, `persistence`, `storage` (case-insensitive) AND `DATABASE` is blank.
Flag: "Data/API project description but no database configured — a database specialist may have nothing to own."

**Check 3 — Lean roster for single-responsibility repo**
Condition: `FRONTEND` is blank AND `DATABASE` is blank AND `DESCRIPTION` contains any of `tool`, `CLI`, `library`, `protocol`, `utility`, `script`, `plugin` (case-insensitive).
Flag: "Single-responsibility repo detected (no frontend, no database). The full specialist roster will be installed but specialists may have limited scope — confirm the lean setup is intentional."

**Check 4 — Runtime / build command mismatch**
Condition: (`RUNTIME` contains `Python` AND `BUILD_CMD` contains `npm`, `npx`, or `node`) OR (`RUNTIME` contains `Node`, `Bun`, `JavaScript`, or `TypeScript` AND `BUILD_CMD` contains `python` or `pip`).
Flag: "Runtime is `[RUNTIME]` but build command is `[BUILD_CMD]` — this combination looks unusual."

**If one or more checks triggered:**

Surface all triggered flags as a bulleted list, then ask:

> **Roster check — [count] item(s) to confirm:**
>
> - [triggered flag 1]
> - [triggered flag 2 if applicable]
>
> These role/stack combinations look unusual — confirm they're intentional or amend the roster before generation proceeds. Reply `confirm` to proceed as-is, or update `AgentOS-Setup.md` and re-run `/install-agent-scaffold`.

Stop. Do not proceed to Step 4 until the user replies `confirm` or re-runs the skill with an amended setup file.

**If no checks triggered:** proceed to Step 4 silently — no output, no prompt.

---

## Step 4: Generate Files

Create all files below. Before writing each file, run `[ -f <path> ] && echo "EXISTS"`. If output is `EXISTS`, show the diff between the existing file and the new content and ask: merge, replace, or skip.

> **Note:** `task.md` is NOT created during scaffold. It is created by the orchestrator at session start when ephemeral mode is detected. Scaffold creates `product.md` for new project initialization only.

---

### Model and provider guidance (read before generating any agent)

Every generated agent file uses the `MODEL_ALIAS` resolved in Step 3. Emit `model: <MODEL_ALIAS>` in all agent frontmatter.

Only emit `provider: <PROVIDER>` when `PROVIDER` is not `anthropic`. Omit the `provider:` field entirely for the default Anthropic setup — this keeps existing installs clean.

Examples:
- `model_tier: balanced` + `provider: anthropic` → emit `model: sonnet` only (no `provider:` line)
- `model_tier: powerful` + `provider: google` → emit `model: opus` and `provider: google`

Default tier-to-role mapping (override with `MODEL_ALIAS` from `agent-setup.yml`):

| Role | Default Tier |
|---|---|
| Technical Architect | `opus` — heavy reasoning, plan synthesis |
| Orchestrator / Specialist / QA | `sonnet` — standard execution |
| Lightweight / fast tasks | `haiku` — quick lookups, reformatting |

When `agent-setup.yml` specifies a tier, use `MODEL_ALIAS` for all generated agents (overrides the default role-based tiers above).

---

### 4a. `CLAUDE.md`

```markdown
# [NAME] — Claude Code Configuration

## Team

| Role | Function |
|---|---|
| **Tim** | Owner — vision and approval |
| **Orchestrator** | Routes tasks, triage decisions |
| **Specialist** | Domain expert for complex tasks |
| **Task Agent** | Executes scoped work |
| **QA** | Read-only quality gate |

Agents are defined in `.claude/agents/`.

---

## Orchestrator Behavior

Orchestrator behavior is defined in `claude/skills/orchestrator/SKILL.md` — loaded at session start.

---

## Sprint Workflow

Sprint workflow: invoke `/start-sprint` to enter sprint mode.

---

## Tech Stack

- **Runtime:** [RUNTIME]
- **Framework:** [FRAMEWORK]
- **Database:** [DATABASE or "none configured"]
- **Frontend:** [FRONTEND or "none configured"]
- **Styling:** [STYLING or "none configured"]
- **Build Command:** `[BUILD_CMD]`
- **Type Check:** [TYPECHECK_CMD or "none configured"]
- **Linter:** [LINTER or "none configured"]

---

## Worktree Protocol

Worktree isolation is automatic via agent frontmatter (`isolation: worktree`) and `.claude/settings.json` (`worktree.baseRef: "head"`). No manual git commands needed.

---

## Hooks

Stop hook: prints hygiene reminder at session end.
```

---

### 4b. `claude/skills/orchestrator/SKILL.md`

Copy from the canonical source at `claude/skills/orchestrator/SKILL.md`. This is a verbatim copy — do not modify its content.

---

### 4c. `.claude/agents/` — Global prerequisite check

Before writing any other project files, verify that the global Agent OS layer is installed:

Run:

```bash
ls ~/.claude/agents/*.md 2>/dev/null | head -1
```

- **If output is empty:** stop immediately and surface:
  > "Global Agent OS layer not found at `~/.claude/agents/`. Run `/update-agent-os` to install the canonical agent set before scaffolding a project."
  Do not proceed to 4d or any subsequent step.
- **If output shows a file:** continue to 4d. No agent files are copied to `.claude/agents/` — canonical agents live in `~/.claude/agents/` and are available globally.

---

### 4d. `docs/context/plan.md`

If a migration source was confirmed for `plan.md`, copy that file and prepend:
```
<!-- Migrated from [original path] — review and update stale content. -->
```
Otherwise create:

```markdown
# [NAME] — Active Plan

## Current Sprint: Initial Setup

- [ ] Review CLAUDE.md and confirm the team configuration looks right.
- [ ] Open your first sprint with `/start-sprint`.

---

*Last updated: [TODAY'S DATE]*
```

---

### 4e. `docs/context/tracks.md`

```markdown
# Active Tracks

No active tracks. Add tracks as work begins.

---

*Last updated: [TODAY'S DATE]*
```

---

### 4e-b. `docs/backlog.md`

Always write (new project has no prior backlog):

```markdown
# Backlog

## Open

<!-- Add pending items here. -->

## Deferred

<!-- Items postponed for a future sprint. -->

## Closed

<!-- Completed or cancelled items. -->

---

*Last updated: [TODAY'S DATE]*
```

---

### 4f. `skills-manifest.json`

Create `skills-manifest.json` at the project root pointing to the canonical registry. Determine `RELEASE_VERSION` using `resolve-release-version.ts`:

```bash
[ -x "${CLAUDE_SKILL_DIR}/scripts/resolve-release-version.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/scripts/resolve-release-version.ts" \
  --project-root "$PROJECT_ROOT"
```

Parse `AGENTOS_RESULT` from stdout. On non-zero exit or `AGENTOS_ERROR`: show `message` and `hint`, stop. On success, `result.releaseVersion` is `RELEASE_VERSION` and `result.source` is the resolution path (registry / local-cache / offline-fallback).

If `skills-manifest.json` does not yet exist at `$PROJECT_ROOT`, create it now:

```json
{
  "canonical-registry": "https://raw.githubusercontent.com/designgrappler/agent-os/main/skills-manifest.json",
  "release-version": "<RELEASE_VERSION>"
}
```

The script writes `release-version` into the existing manifest if it already exists; it never creates the file on its own. When creating for the first time, Write the file with the structure above using RELEASE_VERSION from the script result.

---

### 4g. `.claude/settings.json`

Delegate to `patch-settings.ts` (owned by `update-agent-os`) via the cross-skill path:

```bash
[ -x "${CLAUDE_SKILL_DIR}/../update-agent-os/scripts/patch-settings.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/../update-agent-os/scripts/patch-settings.ts" \
  --target project \
  --project-root "$PROJECT_ROOT" \
  --create-if-absent
```

Pass `--no-worktree` when `GIT_PRESENT=false` to omit the `worktree.baseRef` field. Parse `AGENTOS_RESULT` from stdout. On non-zero exit or `AGENTOS_ERROR`: show `message` and `hint`, stop.

The canonical tier written by this script:
- **`worktree.baseRef`**: `"head"` (omitted when `--no-worktree` is passed)
- **Standard `Stop` hook**: the hygiene-reminder hook block
- **`permissions` template** (only on `--create-if-absent` when no file exists)

**Settings.json tiers (canonical vs project-specific).** The `.claude/settings.json` this step writes contains two tiers of fields:

- **Canonical tier** — part of the distributed Agent OS system, identical across installs: `worktree.baseRef` and the standard `Stop` hook (both written by the script). `operatingMode`, when present, is canonical but is managed by `/streamline-approvals`, not by this scaffold.
- **Project-specific tier** — owned by the user, never overwritten by any Agent OS skill: `permissions` (allow/deny lists), user-added custom hooks, and any `mcpServers` entries.

This scaffold supplies the canonical tier once, at install. `/update-agent-os` patches a **canonical** field into an existing `.claude/settings.json` only when that field is **absent** — it never overwrites a canonical field that is already present, and it never touches a project-specific field. The project-specific tier is always the user's to own.

---

### 4h. `.gitignore` additions

Delegate to `patch-gitignore.ts` (owned by `update-agent-os`) via the cross-skill path:

```bash
[ -x "${CLAUDE_SKILL_DIR}/../update-agent-os/scripts/patch-gitignore.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/../update-agent-os/scripts/patch-gitignore.ts" \
  --project-root "$PROJECT_ROOT"
```

Parse `AGENTOS_RESULT` from stdout. On non-zero exit or `AGENTOS_ERROR`: show `message` and `hint`, stop. The script adds `.worktrees/`, `.claude/settings.local.json`, and `docs/context/connectors.md` if absent. It never creates a `.gitignore` file; if `.gitignore` does not exist and `GIT_PRESENT=false`, skip this step.

---

### 4i. `~/.claude/connectors.md`

Check whether the connectors table in `AgentOS-Setup.md` has any filled rows (rows where the `Name` cell is not blank):

- **If rows are filled:** create `~/.claude/connectors.md` with the following structure, using the entries from the filled table rows. Set `Status` to `active` for each entry. Before writing, run `[ -f ~/.claude/connectors.md ] && echo "EXISTS"`. If output is `EXISTS`, skip silently and log: `~/.claude/connectors.md already exists — skipped.`

  ```markdown
  # Connectors

  ## [name from table]
  - **Type:** [type]
  - **Command:** [command from table, or blank]
  - **Purpose:** [purpose]
  - **Status:** active
  - **Notes:** [notes or blank]
  ```

- **If table is empty or all rows blank:** skip silently. Do not create the file.

---

### 4i-b. Connectors symlink

After writing (or skipping) `~/.claude/connectors.md`:

1. Create a symlink for in-project access:
   ```bash
   ln -sf ~/.claude/connectors.md docs/context/connectors.md
   ```
   Run `[ -L docs/context/connectors.md ] && echo "EXISTS"`. If output is `EXISTS`, skip silently.
2. Run `grep -q "docs/context/connectors.md" .gitignore 2>/dev/null && echo "HAVE_CONNECTORS"`. If output is absent, append:
   ```
   docs/context/connectors.md
   ```

---

### 4j. Delete setup files

After all files are created successfully, delete both `AgentOS-Setup.md` and `agent-setup.yml`.

---

## Step 5: Verify Installation

Delegate to `verify-install.ts` to run the four checks:

```bash
[ -x "${CLAUDE_SKILL_DIR}/scripts/verify-install.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/scripts/verify-install.ts" \
  --project-root "$PROJECT_ROOT" \
  --home "$HOME"
```

The script prints the four `CHECK:` lines byte-identically to the existing format, followed by `AGENTOS_RESULT`. Parse stdout:
- Lines matching `CHECK:*:PASS` or `CHECK:*:FAIL` are surfaced verbatim.
- If any FAIL lines appear: surface the specific check that failed. Do not print the Step 6 confirmation until all four lines contain `PASS`.

---

## Step 6: Confirm

```
## Agent OS Installed

**Project:** [NAME]
**Files created:** [count]
**Project folder:** $PROJECT_ROOT[  ← created new folder (first-time install)]

**Next steps:**
1. Review CLAUDE.md — confirm tech stack is correct.
2. Open your first sprint with `/start-sprint`.
3. Run `[BUILD_CMD]` to confirm the build environment is clean.

**Activate skills:** Close and reopen your IDE window — installed skills load on session start.
```

---

## Step 7 — Register project

**7a — Write registry entry**

Delegate to `register-project.ts`:

```bash
[ -x "${CLAUDE_SKILL_DIR}/scripts/register-project.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/scripts/register-project.ts" \
  --home "$HOME" \
  --project-path "$PROJECT_ROOT" \
  --project-name "<project-name>" \
  --installed-version "<version from skills-manifest.json>" \
  --install-date "$(date +%Y-%m-%d)" \
  --mode "new"
```

Parse `AGENTOS_RESULT` from stdout. On non-zero exit or `AGENTOS_ERROR`: show `message` and `hint`, stop. If `result.already_present === true`: skip silently (project already registered).

**7b — Install global SessionStart hook (idempotent)**

Delegate to `install-session-hook.ts`:

```bash
[ -x "${CLAUDE_SKILL_DIR}/scripts/install-session-hook.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/scripts/install-session-hook.ts" \
  --home "$HOME" \
  --hook-src "${CLAUDE_SKILL_DIR}/../../hooks/remind-install-agent-os.sh"
```

Parse `AGENTOS_RESULT` from stdout. On non-zero exit or `AGENTOS_ERROR`: show `message` and `hint`, stop. If `result.already_present === true`: skip silently.

---

---

# Existing Project Path

Reached when Step 1 detects `INITIALIZED`, or when Step 1's existing-code probe fires and the user confirms the project is not a distribution repo. This path onboards a project that already has files and history into Agent OS, without overwriting anything without explicit approval.

## EP Phase 0: Git Detection

Before any discovery, check whether the current folder is inside a git repository:

```bash
git rev-parse --git-dir 2>/dev/null
```

- **If the command succeeds (exit 0):** set `GIT_PRESENT=true` and proceed to EP Phase 1 normally.
- **If the command fails (non-zero exit):** set `GIT_PRESENT=false`. Continue with the following adjustments active for the rest of this skill run:
  - In EP Phase 4 (`CLAUDE.md` generation): omit the `## Worktree Protocol` section and the `## Sprint Workflow` section. Replace them with a single note block:
    ```
    > **Git not detected** — Agent OS works best with version control. A git repo unlocks sprint workflow and safe parallel agents (worktree isolation). Run `git init` when you're ready — no reinstall needed.
    ```
  - In EP Phase 4 (`.claude/settings.json` generation): omit the `worktree.baseRef` field.
  - In EP Phase 4g (`.gitignore` additions): skip this step entirely — there is no `.gitignore` to update without a git repo.
  - In EP Phase 5 (Adoption Summary): add a notice line: `**Git not detected** — Agent OS works best with version control. A git repo unlocks sprint workflow and safe parallel agents (worktree isolation). Run \`git init\` when you're ready — no reinstall needed.`

---

## EP Phase 1: Discovery (Run Silently — No Questions Yet)

Read the following files and paths. Do not ask any questions. Extract as much as possible to pre-fill.

| File / Path | Extract |
|---|---|
| `README.md` | Project name, description, tech stack hints |
| `package.json` / `pyproject.toml` / `Cargo.toml` | Name, dependencies → infer stack |
| `src/` / `app/` / `lib/` structure | Frontend framework, language |
| `api/` / `server.ts` / `routes/` | Backend runtime/framework |
| `supabase/` / `prisma/` / `db/` | Database |
| `.env.example` | Services and integrations in use |
| `docs/` or `context/` | Any existing planning or context docs |
| `CLAUDE.md` | Existing Claude Code configuration |
| `.claude/agents/` | Existing agent definitions |
| `.claude/settings.json` | Existing hooks |
| `.gitignore` | Worktree path convention in place |

**Product vision candidates sweep.** After reading the table above, scan for: `README.md`, `north-star.md`, `vision.md`, `PRODUCT.md`, `docs/product.md`, `docs/vision.md`, `docs/north-star.md`. For each that contains meaningful product prose, capture its path into `PRODUCT_CANDIDATES`. If none exist, set `PRODUCT_CANDIDATES` to empty.

**Optional design context files.** Also check for `DESIGN.md` and `PRODUCT.md` in the project root. If absent, note them as optional files the user can author later — `DESIGN.md` for brand tokens and project-specific design anti-patterns, `PRODUCT.md` for product principles and persona definitions — to give the Designer agent project-specific context beyond the defaults.

Assemble a Discovery Report internally — do not display it yet.

---

## EP Phase 2: Conflict Check

Before asking any questions, evaluate:

1. **Already initialized?** If `CLAUDE.md` exists and contains Agent OS content → warn: "This project already has Agent OS initialized. Do you want to re-initialize, or just add missing pieces?"
2. **Partial setup?** If some files exist but others are missing (e.g., no `.claude/agents/`) → note which files will be created vs. which already exist.
3. **Existing docs to migrate?** If `docs/` or a `context/` folder exists → identify files that could serve as `plan.md`, `tracks.md`, or `product.md` and propose the mapping.

---

## EP Phase 3: Focused Interview

**Rule: Only ask about what is genuinely missing or ambiguous.** For each value below, if it was found in an existing file, mark it CONFIRMED — do not ask again.

Present confirmed values as a silent summary block first:

> **Already established (no changes needed):**
> - Project name: [value from CLAUDE.md or README]
> - Tech stack: [value from CLAUDE.md]
> - Build command: [value from CLAUDE.md or package.json]

Then present **only the gaps** as a numbered list. **Wait for all answers before creating any files.**

> **What I still need from you:**
>
> [Only include items that were not found. If all are found, skip this block and proceed to EP Phase 4.]
>
> - **One-sentence description** — *(Only if not found in README)*
> - **Product vision** — If `docs/context/product.md` already exists and is non-empty, mark CONFIRMED and skip. Otherwise: if `PRODUCT_CANDIDATES` is non-empty, list them numbered and ask: "Fill in `product.md` now? Pick a candidate number to synthesize, or type your own 2–3 sentence description. Or type 'skip' to leave the placeholder." If `PRODUCT_CANDIDATES` is empty, ask: "Fill in `product.md` now? Type a 2–3 sentence description of what this product is and who it serves, or type 'skip'."
>
> **Existing docs** (if found and not yet mapped): list docs found and propose how they map to `docs/context/`. Confirm or reject each mapping. *(Skip if docs/context/ already has plan.md, tracks.md, product.md.)*
>
> - **Connectors (optional)** — Check whether `~/.claude/connectors.md` exists:
>   - **If it exists:** mark CONFIRMED and skip — do not ask about connectors.
>   - **If it does not exist:** ask: "Do you use any external tools (web search, image generation, docs)? I can add them to your connectors registry at `~/.claude/connectors.md`. Type a comma-separated list of tool names, or 'skip' to add later."
>     - If the user provides names: create `~/.claude/connectors.md` with one section per name (Type and Purpose left blank for the user to fill in, Status: active):
>       ```markdown
>       ## [connector-name]
>       - **Type:**
>       - **Command:**
>       - **Purpose:**
>       - **Status:** active
>       - **Notes:**
>       ```
>     - If the user types 'skip' or leaves blank: skip silently.

---

## EP Phase 4: Generate Files

After all answers are confirmed, create or update the following. For each file:
- **Does not exist** → create it.
- **Already exists** → show what would change and ask: merge, replace, or skip.

### EP 4a. `CLAUDE.md` (root)

Use the lean bootstrap template from the New Project Path Step 4a. Include tech stack section with confirmed values. No `[PLACEHOLDER]` may remain.

**When `CLAUDE.md` already exists:** after confirming the merge/replace/skip decision, run the **Skill-reference drift check** sub-flow below before writing any changes.

#### Skill-reference drift check

1. **Full-file scan.** Collect every skill reference from `CLAUDE.md` (auto-trigger rows, inline `/skill-name` mentions, path literals).

2. **Resolve each reference.** Check whether `~/.claude/skills/<name>/SKILL.md` exists for each collected skill name. Skills present in `~/.claude/skills/` but absent from the canonical Agent OS repo are NOT flagged.

3. **Report.** If no unresolvable references: state "All skill references resolve — no drift detected." and proceed.

   If unresolvable references found:
   ```
   Skill-reference drift detected in CLAUDE.md:
   | Skill name   | Line | Context                       |
   |--------------|------|-------------------------------|
   | old-skill    | 42   | `| User says ... | /old-skill` |
   ```

4. **Per-reference targeted patches.** For each unresolvable reference, offer a specific fix. Present each patch individually — confirm or decline before moving to the next.

5. **Apply.** Apply only confirmed patches. All other content preserved verbatim.

### EP 4b. `claude/skills/orchestrator/SKILL.md`

If this file does not exist in the project, create it by copying from the canonical source. If it already exists and is current, skip silently.

### EP 4c. `.claude/agents/` — Role agent files

Fetch the following agent files and write them to `.claude/agents/` if not already present:

- `android.md`
- `backend.md`
- `critic.md`
- `database.md`
- `designer.md`
- `frontend.md`
- `ios.md`
- `marketing.md`
- `mobile.md`
- `ops.md`
- `pm.md`
- `qa.md`
- `strategist.md`
- `technical.md`
- `user-researcher.md`
- `writer.md`

**Fetch strategy — for each file, in order:**

1. **GitHub (primary):** fetch from `https://raw.githubusercontent.com/designgrappler/agent-os/main/claude/agents/<name>.md`
2. **Local cache (fallback):** if the GitHub fetch fails (network unavailable, non-200 response), read from `~/.claude/agents/<name>.md`
3. **Failure:** if both sources fail, surface a clear error:
   > `Could not fetch <name>.md from GitHub or ~/.claude/agents/. Check your network connection or run /update-agent-os to populate the local cache.`
   Do not silently skip.

For each file that already exists locally, show the diff and ask: replace, or skip.

Write each successfully fetched file to `.claude/agents/<name>.md`. Create the directory if it does not exist.

### EP 4d. `docs/context/plan.md`

If the user approved a doc migration, copy the source file and prepend:
```
<!-- Migrated from [original path] — review and update stale content. -->
```
Otherwise create the standard blank template.

### EP 4e. `docs/context/tracks.md`

Initialize with:

```markdown
## Track 0 — Project adoption

**Status:** DONE — adopted into Agent OS ([TODAY'S DATE])

**Goal:** Onboard existing project into Agent OS.

**Files:**
- `CLAUDE.md` (new or updated)
- `docs/context/plan.md` (new)
- `docs/context/tracks.md` (new)
- `docs/context/product.md` (new)
- `.claude/agents/` (populated)
- `.claude/settings.json` (new or updated)
```

### EP 4e-b. `docs/backlog.md`

Skip if the file already exists. Otherwise create:

```markdown
# Backlog

## Open

<!-- Add pending items here. -->

## Deferred

<!-- Items postponed for a future sprint. -->

## Closed

<!-- Completed or cancelled items. -->

---

*Last updated: [TODAY'S DATE]*
```

### EP 4f. `docs/context/product.md`

Apply exactly one of the following branches:

1. **Already exists and is non-empty** — Leave untouched.

2. **Does not exist** — Create the skeleton first, then apply the user's EP Phase 3 response:

   Skeleton:
   ```markdown
   # Product Context

   <!-- TODO: fill in product context — what is this product, who does it serve, why now? -->

   ## Vision
   [To be filled in.]

   ## Current Focus
   [To be filled in.]

   ---

   *Last updated: [TODAY'S DATE]*
   ```

   - **User picked a candidate file** → Synthesize a 2–3 sentence summary, overwrite the skeleton placeholders, prepend `<!-- Synthesized from [candidate path] — review and refine. -->`. End-state: `created (filled)`.
   - **User typed a description** → Overwrite the skeleton placeholders with the user's text verbatim. End-state: `created (filled)`.
   - **User deferred ('skip')** → Leave skeleton in place. End-state: `created (skeleton — needs fill)`.

### EP 4g. `.claude/settings.json`

Delegate to `patch-settings.ts` (owned by `update-agent-os`) via the cross-skill path:

```bash
[ -x "${CLAUDE_SKILL_DIR}/../update-agent-os/scripts/patch-settings.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/../update-agent-os/scripts/patch-settings.ts" \
  --target project \
  --project-root "$PROJECT_ROOT" \
  --create-if-absent
```

Pass `--no-worktree` when `GIT_PRESENT=false`. Parse `AGENTOS_RESULT` from stdout. On non-zero exit or `AGENTOS_ERROR`: show `message` and `hint`, stop.

**Canonical field patch (when `GIT_PRESENT=true`):** After merge or create, `worktree.baseRef` is added automatically by the script if absent.

### EP 4g-b. Connectors symlink

1. Create symlink: `ln -sf ~/.claude/connectors.md docs/context/connectors.md` — skip if already exists.
2. Add `docs/context/connectors.md` to `.gitignore` if not already present — delegate to `patch-gitignore.ts`:

```bash
[ -x "${CLAUDE_SKILL_DIR}/../update-agent-os/scripts/patch-gitignore.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/../update-agent-os/scripts/patch-gitignore.ts" \
  --project-root "$PROJECT_ROOT"
```

### EP 4h. `.gitignore` additions

Delegate to `patch-gitignore.ts` (owned by `update-agent-os`):

```bash
[ -x "${CLAUDE_SKILL_DIR}/../update-agent-os/scripts/patch-gitignore.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/../update-agent-os/scripts/patch-gitignore.ts" \
  --project-root "$PROJECT_ROOT"
```

Parse `AGENTOS_RESULT` from stdout. Skip if `GIT_PRESENT=false`.

---

## EP Phase 5: Adoption Summary

```
## Project Adoption Complete

**Project:** [PROJECT NAME]
**Files created:** [list]
**Files updated:** [list, or "None"]
**Skipped (no changes needed):** [list]
**docs/context/product.md end-state:** [created (filled) | created (skeleton — needs fill) | already existed (untouched)]

**Existing docs migrated:**
[list of original path → docs/context/X.md, or "None"]

**Next steps:**
1. Review CLAUDE.md — confirm the tech stack and configuration are correct.
2. Update docs/context/plan.md with your current sprint objective.
3. Review any migrated docs and remove stale content.
4. Add your tools: if you skipped connectors, add entries manually to `~/.claude/connectors.md`. *(only include this line if connectors.md was not created during onboarding)*
5. Run `/start-sprint` to open your first sprint.

**Verification:** Run [BUILD COMMAND] to confirm the build is clean before starting work.

**Activate skills:** Close and reopen your IDE window — installed skills load on session start.
```

---

## EP Phase 6 — Register project

**EP 6a — Write registry entry**

Delegate to `register-project.ts`:

```bash
[ -x "${CLAUDE_SKILL_DIR}/scripts/register-project.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/scripts/register-project.ts" \
  --home "$HOME" \
  --project-path "$PROJECT_ROOT" \
  --project-name "<project-name>" \
  --installed-version "<version from skills-manifest.json>" \
  --install-date "$(date +%Y-%m-%d)" \
  --mode "existing"
```

Parse `AGENTOS_RESULT` from stdout. On non-zero exit or `AGENTOS_ERROR`: show `message` and `hint`, stop. If `result.already_present === true`: skip silently (project already registered).

**EP 6b — Install global SessionStart hook (idempotent)**

Delegate to `install-session-hook.ts`:

```bash
[ -x "${CLAUDE_SKILL_DIR}/scripts/install-session-hook.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/scripts/install-session-hook.ts" \
  --home "$HOME" \
  --hook-src "${CLAUDE_SKILL_DIR}/../../hooks/remind-install-agent-os.sh"
```

Parse `AGENTOS_RESULT` from stdout. On non-zero exit or `AGENTOS_ERROR`: show `message` and `hint`, stop. If `result.already_present === true`: skip silently.

---

## Verification Checklist (Internal — Run Before Reporting Complete) [Existing Path]

- [ ] Discovery phase ran before any questions were asked
- [ ] No existing file was replaced without explicit user approval
- [ ] No `[PLACEHOLDER]` values remain in any generated file
- [ ] Migrated docs include the `<!-- Migrated from -->` header
- [ ] `.claude/settings.json` merge preserved any pre-existing hooks
- [ ] If CLAUDE.md was preserved, every skill reference resolved or was offered a targeted patch
- [ ] EP Phase 4f produced a `docs/context/product.md` in one of three valid end-states
- [ ] EP Phase 5 Adoption Summary labels the `docs/context/product.md` end-state explicitly
- [ ] If connectors.md was not created, step 4 of the Adoption Summary includes the add-tools prompt
