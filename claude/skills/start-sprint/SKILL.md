---
name: start-sprint
description: Opens a new sprint — sets sprint goal, defines tracks, initializes plan.md and tracks.md.
whenToUse: When the user wants to start a new sprint or begin a structured work session with multiple tracks.
allowed-tools: Bash("${CLAUDE_SKILL_DIR}/scripts/check-plan-doc.ts" *)
---

## Scripts

| Script | Version | Required major |
|---|---|---|
| `check-plan-doc.ts` | 1.0.0 | 1 |

**Before first use, verify scripts are present and at the required major version:**

```bash
[ -x "${CLAUDE_SKILL_DIR}/scripts/check-plan-doc.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/scripts/check-plan-doc.ts" --version || true
```

For each `--version` output, parse the `AGENTOS_RESULT` JSON. If the `version` major does not match the required major in the Scripts table, stop with: "Script version mismatch — run `/update-agent-os` to get the required version."

---

## Instructions

### Step 1 — Gather sprint context

**Scaffold pre-flight (run before everything else):** Check whether `CLAUDE.md` exists in the current directory. If it does not exist, stop immediately and surface:
> "This project has no Agent OS local scaffold. Run `/install-agent-scaffold` (auto-detects new or existing project) first, then re-run `/start-sprint`."
Do not proceed with any further steps. If `CLAUDE.md` is present, continue normally.

**Mode detection (run after scaffold pre-flight, before infrastructure check):**

Resolve the planning mode once and carry it through every subsequent step. Steps with no **Outcome mode:** sub-block behave identically in both modes.

Sources, in order:
1. If a `docs/temp-sprint*-plan.md` plan doc already exists, read its header block (lines before the first `## ` heading). If the header contains the exact string `**Planning mode:** outcome`, the mode is `outcome`.
2. If no plan doc exists, ask once at intake: "Planning mode: `task` (default) or `outcome`?"

Absent, blank, or any other value means `task`. This matches the `docs/context/plan-doc-format.md` marker definition and the exact string `block-mode-violation.sh` greps for.

**Fixes-only sprint rule (Q5, `docs/context/plan-doc-format.md`):** A sprint with zero outcome tracks (Maintenance Lane only, or empty) is not valid in outcome mode for S94. Use `Planning mode: task` for fixes-only sprints. If outcome mode is chosen at intake but no `E<n>` items are defined, switch to task mode and say so in one line. The zero-E maintenance-only branch is deferred to the default-flip sprint.

**Infrastructure check (run first):** In task mode: review the proposed sprint tracks. If any track touches `claude/skills/`, `claude/agents/`, or lifecycle skills (`/start-sprint`, `/close-sprint`, `/clean-context`), run a lightweight system scan before proceeding: check `docs/` root for temp file accumulation, check `docs/archive/plan-docs/` against the 3-sprint window, and surface any structural issues before asking for the sprint goal.

**Outcome mode:** Review the Outcome Statement, DoD, and Constraints for the same trigger signals (`claude/skills/`, `claude/agents/`, lifecycle skills, the word "hook"/"hooks"), since no tracks exist yet. Both the infrastructure check and the research-spike trigger re-scan at derivation (`/plan-sprint` Step 1b.1).

**GitHub issues check (non-blocking):** Resolve the target repo and list open issues:

1. Read `agent-setup.yml` from the project root. If a top-level `github_repo:` key is present, use its value as the repo (e.g. `owner/repo`).
2. If no `github_repo:` key is found, run:
   ```bash
   git remote get-url origin 2>/dev/null
   ```
   Parse the output to extract `owner/repo` — handle both HTTPS (`https://github.com/owner/repo`) and SSH (`git@github.com:owner/repo.git`) formats.
3. If a repo was resolved and `gh` is available, run:
   ```bash
   gh issue list --repo <resolved-repo> --state open 2>/dev/null
   ```
   Format the output as:
   ```
   Open GitHub issues (<resolved-repo>):
     #28  [feedback] ...
     ... (all open issues listed)
   ```
   If no issues are open, print: `No open GitHub issues on <resolved-repo>.`
4. If no repo can be resolved from either source, or if `gh` is not installed, print `GitHub issues check skipped — no repo configured.` and continue.
5. If the command fails for any reason: print `GitHub issues check failed — continuing.` and continue.
6. Never block or halt sprint open due to this check.

Run /triage to surface prioritized backlog candidates and open GitHub issues.

**Systemic-drift triage (run right after the backlog check):** Before asking for the sprint goal, scan the backlog items just surfaced and ask: *"Does any open backlog item represent an architectural spec that agents are actively following incorrectly?"* If yes, that item heads the sprint. Distinguish the two cases:
- **Stop-and-fix** — the issue causes active drift on every sprint that runs. It heads the current sprint.
- **Queue** — a missing improvement that does not get worse with time. It stays in the backlog.

**Outcome mode:** Systemic-drift stop-and-fix items are restated as an operator outcome or placed in the Maintenance Lane (D5). They do not silently head the sprint.

Check whether a temp plan doc already exists at `docs/temp-sprint*-plan.md` (glob pattern). If one is found, read it and extract the sprint goal and track list from it. Then surface the plan doc to Tim for review before proceeding:

> "Existing temp plan doc found. Plan doc ready for review:
> - [docs/temp-sprint\<N>-plan.md](docs/temp-sprint\<N>-plan.md)
> Review each track's filled section, confirm scope and verification criteria, then confirm to proceed."

If an existing plan doc is found, delegate to `/plan-sprint` re-entry (see Step 1 complete block below).

**Do not proceed to Step 2 until Tim confirms.**

(A temp plan doc takes precedence over the backlog prompt; if a temp plan doc exists, surface it rather than the raw backlog.)

**Outcome mode — existing plan doc branch:** When an existing plan doc has `**Planning mode:** outcome` in its header, extract the Outcome Statement, Outcome Owner, DoD items, Appetite, Maintenance Lane, and Target release instead of the goal and track list.

In task mode: if no temp plan doc exists and no backlog file exists, ask the user:

1. What is the sprint goal? (one sentence)
2. What tracks will this sprint include? (list each track with a short description and owner if known)

Wait for the user's response before continuing.

**Outcome mode — no plan doc branch:** Replace questions 1–2 with prompts for:
- The Outcome Statement, using the form "*[User] can [do X] when [circumstance], where before [Y].*" Written in the end-user's voice (D1). It must name no file, skill, or track.
- The Outcome Owner (one human).
- Definition of Done (DoD): numbered items `E1.`, `E2.`, …, each tagged `Form: A` or `Form: B` with a pre-registered `Check:` line, plus one `Owner acceptance (Form C)` line (D2).
- Appetite: `<N> outcome tracks` — a track-count cap only, with no calendar ceiling (D10).
- An optional Maintenance Lane cap (D5).
- The Target release tier: MAJOR, MINOR, or PATCH (D3).

**Advisory lint (outcome mode):** Flag activity verbs (consult, help, analyze, participate, implement, refactor) and any file, skill, or track name in the Outcome Statement. Advisory only — Tim decides at (`/plan-sprint` Step 1b).

**No tracks are asked for at intake in outcome mode.** Tracks are derived after the (`/plan-sprint` Step 1b) gate (`/plan-sprint` Step 1b.1).

### Step 1 complete — delegate to `/plan-sprint`

Invoke `/plan-sprint` (Skill tool), carrying the resolved mode and all Step 1 context (sprint goal/track list in task mode, or Outcome Statement/DoD/Appetite in outcome mode, plus infrastructure scan and systemic-drift results). `/plan-sprint` owns Steps 1a–1e and all planning re-entry. Proceed to Step 2 only after `/plan-sprint` returns with Tim's Step 1e approval (or the outcome-mode execution-open check passing).

Fallback: if the Skill tool is unavailable, read and follow `${CLAUDE_SKILL_DIR}/../plan-sprint/SKILL.md` directly. Live-verify the Skill-tool delegation in the S99 three-scenario regression run.

### Step 2 — Determine sprint ID

Read `docs/context/plan.md` if it exists. Find the highest sprint number currently referenced (look for `## Current Sprint: S<N>` or `## Completed Sprint: S<N>`). The new sprint ID is that number plus one. If no prior sprint is found, start at S1.

### Step 2b — Prior-sprint open-PR pre-check (warn-only)

Before opening the new sprint, check whether any pull requests from the prior sprint
are still open against `feature/*` branches. This is a **warning only** — it never
blocks sprint open, and it degrades silently when GitHub CLI is unavailable.

1. If `gh` is not installed, skip this step entirely — no output:
   ```bash
   command -v gh >/dev/null 2>&1 || :   # skip silently when gh absent
   ```

2. Otherwise, query open feature-branch PRs (stderr suppressed so an
   unauthenticated `gh`, a repo with no GitHub remote, or any other failure
   produces no output):
   ```bash
   gh pr list --state open \
     --json number,title,headRefName,url \
     --limit 100 \
     --jq '.[] | select(.headRefName | startswith("feature/")) | "  #\(.number)  \(.headRefName)  —  \(.title)  (\(.url))"' \
     2>/dev/null
   ```

3. If the command produced no output (no matching PRs, gh not authenticated,
   no GitHub remote, or any error) — emit nothing and continue to Step 3.

4. If the command produced one or more lines, print this warning, then continue
   to Step 3 (the sprint still opens — this does not block):
   ```
   These PRs from the prior sprint are still open — merge or close them before opening the new sprint:

   <captured lines>
   ```

### Step 2c — Backlog promotion (skipped — removal deferred to close)

In task mode: do not read, remove, or modify `docs/backlog.md`. Items pulled into the sprint stay in the backlog until `/close-sprint` Step 8a removes them after the close commit, matched by B-item ID from the archived plan doc's track stubs. Emit exactly:

> "Backlog promotion skipped — backlog items are reconciled at /close-sprint Step 8a after the close commit."

**Outcome mode:** Skip this step entirely. Emit exactly:

> "Backlog promotion skipped — outcome mode; backlog moves happen at /close-sprint after demonstration (D8)."

Do not read or move backlog items in outcome mode.

### Step 3 — Write `docs/context/plan.md`

Create or overwrite the Current Sprint section at the top of `docs/context/plan.md`:

```markdown
## Current Sprint: S<N> — <sprint goal>

### Sprint Goals:
- [ ] <Track ID> — <description> — <owner or TBD>

---
*Last updated: <today's date>*
```

If the file already contains completed sprint entries (lines matching `## Completed Sprint: S<N> ✓`), preserve them below the new current sprint section.

If `docs/` does not exist, create it silently before writing.

**Outcome mode:** Complete the current-sprint block started at (`/plan-sprint` Step 1b). The block was opened at (`/plan-sprint` Step 1b) (gate commit, Planning mode, Gate commit SHA). Add the remaining fields:

```markdown
## Current Sprint: S<N> — <Outcome Statement>
**Planning mode:** outcome
**Gate commit:** <sha>
**Evidence:** 0 of <m> passed
**Appetite:** <k> of <N> outcome tracks used
- [ ] <Track ID> — <description> — <owner>
```

Where `<m>` is the count of `E<n>` items in the DoD, `<N>` is the Appetite cap, and `<k>` is the initial track count (from `tracks.md`).

The plan.md write is a direct allowlisted Edit on the main thread (T94.1 path allowlist). No worktree or `ops` agent is used. `ops` has `isolation: worktree` in its frontmatter and cannot act as a non-worktree writer.

### Step 4 — Write `docs/context/tracks.md`

**Determine collaboration mode (read once).** Read `agent-setup.yml` from the project root and take the top-level `mode:` value (trim whitespace, strip inline `#` comments). Defaulting — never error: file absent, key absent, blank, `single-user`, or any unrecognized value → treat as **`single-user`**; only the exact value `multi-user` → **`multi-user`**. This is the T47.2 Canonical Read Contract.

Add one entry per track to `docs/context/tracks.md`. Each entry follows this shape:

```markdown
## Track <ID>: <Task Name>
- **Owner:** <OWNER_VALUE>
- **Status:** OPEN
- **Sprint:** S<N>
- **Opened:** <today's date>
- **Exit Record**
  - **Status:**
  - **What happened:**
  - **Next steps:**
```

Resolve `<OWNER_VALUE>` by mode:
- **`single-user` (default):** emit exactly `<agent name, or null if unclaimed>` — i.e. **identical to the prior behavior**; write `null` when unclaimed. Do **not** prompt. (This is byte-for-byte the pre-T47.3 line.)
- **`multi-user`:** before writing each track entry, prompt the user: `Owner for Track <ID> — GitHub handle, or leave blank to claim later:`. If a handle is given, use it verbatim as `<OWNER_VALUE>`. If the user leaves it blank, use `null` (claim-later is valid).

If the file already has entries from a prior sprint, append the new entries below them.

**Outcome mode:** The derived entries were written to `docs/context/tracks.md` at derivation (`/plan-sprint` Step 1b.1) in the Element (e1) shape from `docs/context/plan-doc-format.md`. Step 4 verifies that all entries are present in that shape (`Serves:`, `Depends on:`, `Added:`). No additional writes are needed unless entries are missing.

### Step 5 — Confirm

Output a short confirmation when all steps complete.

**The "Sprint plan:" line must use markdown link syntax — `[path](path)` — not plain text.**

```
Sprint S<N> open.

Goal: <sprint goal>
Tracks: <count> track(s) added to docs/context/tracks.md
Plan: docs/context/plan.md updated
Sprint plan: [docs/temp-sprint<N>-plan.md](docs/temp-sprint<N>-plan.md)

Next step: review the tracks, then dispatch work.
```

Format defined in `docs/context/plan-doc-format.md`.

**Outcome mode:** The Step 5 confirmation shows the Outcome, Appetite used/cap, the gate SHA, and the plan-doc link in markdown link syntax:

```
Sprint S<N> open.

Outcome: <Outcome Statement>
Appetite: <k> of <N> outcome tracks used
Gate commit: <sha>
Plan: [docs/temp-sprint<N>-plan.md](docs/temp-sprint<N>-plan.md)

Next step: review and dispatch tracks.
```

**Execution receipt:** On successful completion of all steps above, append one line to `docs/context/skill-receipts.jsonl` (create the file if absent):
```json
{"skill":"start-sprint","timestamp":"<ISO-8601 timestamp>","sprint":"<sprint-id>","version":"<release-version>","flags":[]}
```
- `timestamp`: current ISO-8601 datetime (e.g. `2026-09-02T14:30:00Z`)
- `sprint`: read from `docs/context/plan.md` — match `## Current Sprint: <ID>` (e.g. `S81`); if not found use `"unknown"`
- `version`: read `release-version` from `skills-manifest.json` in the project root; if not found use `"unknown"`
- Append only — never overwrite. Create the file and any missing parent directories silently if absent.

**Receipt caveat (outcome mode):** `docs/context/skill-receipts.jsonl` is not on the T94.1 path allowlist. It uses the same append mechanism task mode uses today, where Signal 1 is already active at Step 5. If this mechanism is blocked (Edit/Write call that the guard blocks), it is a pre-existing task-mode gap. Do not widen the allowlist in this skill.

---

### Mid-sprint track change (outcome mode)

This section applies in outcome mode only, after sprint open (Step 5 complete).

**Trigger:** an `E<n>` cannot pass without new work that the current track set does not cover.

#### D6 authority check (mechanical)

All four conditions must pass for an autonomous add:

1. The count of all S\<N\> outcome tracks ever in `tracks.md`, DROPPED included, plus 1 is at or below the Appetite cap.
2. `Serves:` names an existing `E<n>`.
3. No protected-path match: the new track's Key files and Scope must not touch `CLAUDE.md`, `claude/**`, `.claude/agents/**`, `.claude/skills/**`, `docs/tasks.json`, `docs/context/{product,CONVENTIONS,tasks-schema,temp-architectural-assessment}.md`.
4. The research-spike trigger does not fire on the new track text.

If all four pass, the add is authorized by the orchestrator (D6). If any fails, surface one Tim question. If the failure is condition 1 (Appetite), Tim chooses: PARTIAL, ABANDONED, or a re-gate with a new Appetite.

**`operatingMode` requirement:** Autonomous dispatch requires `operatingMode: auto-approve`. Under `gated-approve`, `block-manual-agent-spawn.sh` blocks the dispatch — fall back to the Tim gate.

#### Logging

The orchestrator writes on the main thread (or a non-worktree agent — never `ops`, which has `isolation: worktree` in its frontmatter):

1. Append the `tracks.md` entry with `Added: mid-sprint — authorized-by: orchestrator (D6) — reason: <E item>` (allowlisted direct Edit).
2. Append the stub below the sentinel in `docs/temp-sprint<N>-plan.md` using the outcome-mode Element (c) template (allowlisted direct Edit).
3. Commit directly on main. No worktree or merge needed.

The tree must be clean before the next dispatch (`block-uncommitted-dispatch.sh`).

#### Planning-mode fill

Dispatch the owner in planning mode. The fill writes only the plan-doc stub, which is allowlisted. No per-call `isolation` is needed for it.

#### Checks on the new track only

Run reconciliation, the T94.3 script (outcome mode call with `--tracks-path docs/context/tracks.md`), and a Critic pass scoped to the new track against existing Key files and `Depends on:`.

#### Execution dispatch

Follows after checks pass. Surface the add at the next Tim touchpoint.

#### DROPPED tracks

Follow the same write path with a `Dropped reason:` from the enumerated set in `docs/context/plan-doc-format.md` Element (e1). A DROPPED track still counts toward Appetite.

Cite `docs/context/plan-doc-format.md` Element (e1) for the `tracks.md` entry shape.

---

### Step 8-O — Demonstration (outcome mode only)

**Trigger:** owner-initiated, once every outcome track is DONE or DROPPED, and before `/close-sprint` is invoked.

**Runner:** the orchestrator dispatches `technical` in execution mode. `technical` has no `isolation` in its frontmatter, so its writes land on main directly. Do not use `ops` — its `isolation: worktree` frontmatter would put the evidence on a branch, reintroducing the ceremony the T94.1 allowlist removed.

The brief carries:
- The plan doc path.
- The evidence file path: `docs/temp-sprint<N>-evidence.md`.
- The `E<n>` list with its pre-registered `Form:` and `Check:` lines, copied verbatim from the DoD.

**Form B items:** the agent runs the exact scenario steps pre-registered in `Check:`. It writes raw tool output verbatim to `docs/temp-sprint<N>-evidence.md` in the Element (e3) record shape from `docs/context/plan-doc-format.md`, appending a new `## E<n> — attempt <k>` record. No LLM summarization.

**Form A items:** the agent runs the exact `Check:` command and pipes through `tee`:

```bash
<check-command> 2>&1 | tee -a docs/temp-sprint<N>-evidence.md
```

The record header and opening fence are written first; the closing fence and `**Result:**` line are written after. The captured output is never retyped or summarized.

**Write contract:** Each Edit to the evidence file is a direct allowlisted write (T94.1 path allowlist). The file stays append-only — a re-run appends a new attempt, never overwrites. The agent commits the evidence file on main. The `**Run by / date / commit:**` line records the main SHA that the check ran against.

**Timing:** The demonstration runs before `/close-sprint`. `/close-sprint` reads the evidence file; it never runs checks itself.

**After the run:**
1. Surface the evidence file path to Tim as a markdown link: `[docs/temp-sprint<N>-evidence.md](docs/temp-sprint<N>-evidence.md)`.
2. Update `plan.md` `**Evidence:** <k> of <m> passed` with a direct allowlisted Edit on the main thread.

## Coupling note

This skill's Mid-sprint track change appends track stubs in the Element (c) format `/plan-sprint` authors. Changes to either skill's stub template must be audited against the other.
