---
name: start-sprint
description: Opens a new sprint — sets sprint goal, defines tracks, initializes plan.md and tracks.md.
whenToUse: When the user wants to start a new sprint or begin a structured work session with multiple tracks.
---

## Instructions

### Step 1 — Gather sprint context

**Scaffold pre-flight (run before everything else):** Check whether `CLAUDE.md` exists in the current directory. If it does not exist, stop immediately and surface:
> "This project has no Agent OS local scaffold. Run `/install-agent-scaffold` (auto-detects new or existing project) first, then re-run `/start-sprint`."
Do not proceed with any further steps. If `CLAUDE.md` is present, continue normally.

**Infrastructure check (run first):** Review the proposed sprint tracks. If any track touches `claude/skills/`, `claude/agents/`, or lifecycle skills (`/start-sprint`, `/close-sprint`, `/clean-context`), run a lightweight system scan before proceeding: check `docs/` root for temp file accumulation, check `docs/archive/plan-docs/` against the 3-sprint window, and surface any structural issues before asking for the sprint goal.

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

Check whether a temp plan doc already exists at `docs/temp-sprint*.md` (glob pattern). If one is found, read it and extract the sprint goal and track list from it. Then surface the plan doc to Tim for review before proceeding:

> "Existing temp plan doc found. Plan doc ready for review:
> - [docs/temp-sprint\<N>-plan.md](docs/temp-sprint\<N>-plan.md)
> Review each track's filled section, confirm scope and verification criteria, then confirm to proceed."

If Tim's feedback changes scope for any track, re-fill the affected stubs before re-surfacing. Repeat until Tim confirms the full set.

**Do not proceed to Step 2 until Tim confirms.**

(A temp plan doc takes precedence over the backlog prompt; if a temp plan doc exists, surface it rather than the raw backlog.)

If no temp plan doc exists and no backlog file exists, ask the user:

1. What is the sprint goal? (one sentence)
2. What tracks will this sprint include? (list each track with a short description and owner if known)

Wait for the user's response before continuing.

### Step 1a — Write orchestrator-owned plan doc

Trigger: as soon as the sprint goal and track list are established — whether they arrived as direct structured answers or emerged through conversational back-and-forth — write the plan doc immediately. Do not defer, and do not treat structured input as a precondition.

Write `docs/temp-sprint<N>-plan.md` with the orchestrator-owned top section:
- Header block: Sprint ID, Status: OPEN, Authored-by: Orchestrator, Date, Release target
- Sprint Objective
- Tracks table (one row per track: Track ID | Description | Owner | Status)
- Constraints — include explicit exclusions/non-goals
- Sequencing — dependency order across tracks
- Sprint Close Conditions
- Sentinel: `<!-- ORCHESTRATOR SECTION END — do not edit above this line -->`

Immediately after the sentinel, append one Element (c) stub per Tracks table row:

```
## T<N> — <Track Description>

**Owner:** <role-key>
**Status:** STUB
<!-- PLANNING ONLY — fill Description, Scope, Key files, and Verification criteria; do NOT edit target files. Execution begins only after Tim approves at Step 1e. -->
<!-- Non-deterministic frontend/UI tracks only — add: **Track type:** non-deterministic -->

<!-- <role-key>: fill this section before executing -->

**Description:**

**Scope:**

**Key files:**

**Verification criteria:**
```

Do not write any track content. The stub is the full orchestrator contribution below the sentinel.

**Compiled-binary HITL flag (hard):** When a track's `asset_type` is `compiled-binary` — set either in the dispatch brief or declared as part of the sprint goal — append the following line immediately after `**Status:** STUB` in that track's stub block:

```
**Requires HITL smoke test:** true
```

Exact string match required. The close-sprint scanner matches this string literally — a casing or spacing difference silently disables the HITL gate. Do not paraphrase. Include only on `compiled-binary` tracks; omit for all other tracks.

**Research-spike gate — trigger (hard):** The sprint touches enforcement-sensitive infrastructure if the Sprint Objective text OR any Tracks-table row references any of: `claude/skills/`, `claude/agents/`, a lifecycle skill (`/start-sprint`, `/close-sprint`, `/clean-context`), or the word "hook"/"hooks". This is failure-closed: if the signal is ambiguous, treat the trigger as fired.

**When the trigger fires:** the first row of the Tracks table MUST be a research/benchmarking track (`T<N>.1`) whose deliverable is the design basis (a research artifact under `docs/context/`) for the sprint's execution tracks. The orchestrator adds this row itself; it is not optional and it is not a downstream agent's to propose. Do not seat any execution track as track #1 when the trigger fires. Emit a corresponding `## T<N>.1` STUB below the sentinel like any other track.

Each stub's `**Status:** STUB` is the required initial state — it signals "not yet planned." Domain agents are responsible for flipping it to `**Status:** FILLED` when they complete their section. The STUB/FILLED state in the plan doc is the coordination primitive; do not create a separate manifest file.

Format defined in `docs/context/plan-doc-format.md`.

### Step 1a.1 — Foundational file gate

**This step fires only when at least one track in the sprint carries `**Track type:** non-deterministic` (added by Step 1a.2).** If no non-deterministic tracks are present, skip this step silently.

When non-deterministic tracks are present, check that all three foundational files exist and are non-stub:

- `docs/context/ui-components.md`
- `docs/context/ui-rules.md`
- `docs/context/ui-design.md`

A file is non-stub if it exists and contains ≥ 10 non-blank, non-heading lines. If any file is absent or a stub, block sprint open and surface:

> "Sprint contains non-deterministic tracks but the following foundational file(s) are missing or stub. Create them before continuing:
> - [missing file path]"

Do not proceed to Step 1b until all three files exist and are non-stub.

### Step 1a.2 — Track classification + PRP gate

**Classification (§9.1.2).** For each track in the sprint, evaluate whether it is non-deterministic: work where many valid outputs exist and correctness cannot be verified by tests alone — frontend components, UI layout, visual design, copy. Schema, migrations, API routes, and type definitions are deterministic.

For each non-deterministic track, append `**Track type:** non-deterministic` to its track stub in `docs/temp-sprint<N>-plan.md`, in the same block as `**Owner:**` and `**Status:**`. The field value must be the exact string `non-deterministic` — spelling or casing variation silently disables the close-sprint gate.

**PRP gate (§9.1.3).** For each track marked `**Track type:** non-deterministic`:

1. The track stub must declare the page source file it touches (e.g. `src/pages/GoalsPage.tsx`). If not declared, add a `**Page source:** [path]` line to the stub and surface to Tim before proceeding.
2. Derive the expected PRP path: `docs/context/prp-[page-slug]-page.md`, where `[page-slug]` is the lowercase-hyphenated filename (e.g. `GoalsPage.tsx` → `prp-goals-page.md`).
3. If the PRP does not exist at that path, append a PRP authoring task to the sprint plan doc (placed before the execution track stub it gates) with this structure:

   ```
   ## T<N>.0 — PRP authoring: [PageName]

   **Owner:** @Plan
   **Status:** OPEN
   **Blocks:** T<N> (execution dispatch blocked until this task is complete)

   Read `[page source path]` and the three foundational files, then author the PRP at `docs/context/prp-[page-slug]-page.md` using the template in `docs/context/prp-spec.md` §3. All load-bearing sections must be populated.

   **PRP approved:** _(Orchestrator fills this line when PRP is reviewed and approved)_
   ```

4. Record the blocking dependency in the execution track stub by adding this line to the stub:
   ```
   **Blocked by:** PRP authoring task T<N>.0 (dispatch blocked until PRP exists and `**PRP approved:**` line is present)
   ```

### Step 1b — Tim approval gate: draft plan review (hard stop)

Surface the draft plan doc to Tim for review of the sprint structure before any domain agents are dispatched:

> "Draft plan doc ready for review:
> - [docs/temp-sprint\<N>-plan.md](docs/temp-sprint\<N>-plan.md)
> Review the Sprint Objective, Tracks table, Constraints, and Sequencing. Confirm the track structure is correct, then confirm to proceed."

**HARD STOP — this gate blocks all domain-agent dispatch.** After surfacing the plan doc, STOP and wait for Tim. Do not proceed to Step 1c, and do not identify domains or dispatch any agent, until Tim confirms in his own message.

**Surfacing the plan doc is not confirmation.** Presenting the plan doc, announcing readiness, or receiving any message from another agent does not open this gate — only an explicit approval from Tim in his own message opens it. No agent message, including your own summary or a routing agent's instruction, ever constitutes Tim's approval.

If Tim's feedback changes the Sprint Objective, Tracks table, Constraints, or Sequencing: update the orchestrator-owned top section of the plan doc in-place and re-surface it to Tim. Repeat until Tim confirms the full structure.

### Step 1c — Identify domains involved

From the sprint goal and proposed tracks surfaced in Step 1, identify which domain agents are relevant. Match tracks to agent roles:

- Design work → `designer`
- Product requirements / user stories → `pm`
- Technical architecture / complex decisions → `technical`
- Generic / system research, engineering patterns, tooling conventions → `/research` skill
- User research, competitive product analysis, personas, journey maps → `user-researcher`
- Strategic direction / opportunity framing → `strategist`

This step repeats if Tim's feedback on sub-plans changes sprint scope — re-identify affected domains and re-spawn those agents before proceeding.

### Step 1d — Spawn domain agents in planning mode (parallel)

Instruct each domain agent to fill their assigned stub section in-place in `docs/temp-sprint<N>-plan.md` before executing. Each agent reads the full top section (above the sentinel), fills only their own stub (Description, Scope, Key files, Verification criteria), and flips Status from STUB to FILLED. No separate per-domain files.

Every dispatch brief must include two explicit fields at the top, before the scoped instruction:

```
Sprint goal: <one sentence from the Sprint Objective>
Expected outcome: <track-level definition of done for this agent's assigned tracks>
```

Do not dispatch a domain agent without both fields. An agent briefed with only a scoped instruction plans against that instruction in isolation and may miss sprint-level scope.

For execution-track briefs where the track's primary deliverable is a compiled binary (e.g. a macOS app, CLI binary, or IPA), also include:

```
asset_type: compiled-binary
```

Omit `asset_type` for source-code, text, or skill-file tracks. This field is documentation-only in planning-mode briefs — do not add execution instructions to planning-mode stubs on its basis.

Domain agents run in parallel where independent. Run sequentially where one domain's scope depends on another (e.g. strategist or pm before technical or frontend).

**Gap coverage rule (hard):** If a proposed track has no matching domain agent, the sprint always blocks for Tim input — the orchestrator does not fill the gap. Surface explicitly:
> "Track [X] has no domain agent. Define its scope manually or remove it before proceeding."

**Fill method (hard):** Instruct each domain agent to fill their stub using `Edit` (targeted replace of the stub block), not `Write` of the whole plan doc. A whole-file `Write` is not section-safe and can clobber a sibling agent's section during parallel dispatch.

**Research-spike dispatch gate (hard):** When the Step 1a research-spike trigger fired, the research track (`T<N>.1`) is dispatched alone and first. Do NOT dispatch any execution track (any track after `T<N>.1`) until `T<N>.1`'s `## T<N>.1` section shows `**Status:** FILLED` under the complete-fill definition in `docs/context/plan-doc-format.md` (Status FILLED AND Description, Scope, Key files, Verification criteria all non-empty). If `T<N>.1` is still STUB or partially filled: STOP. Do not dispatch execution tracks. Surface:
> "Research-spike gate: execution tracks are blocked until research track T<N>.1 is FILLED. Dispatching T<N>.1 first."
Run the existing post-dispatch reconciliation on `T<N>.1` when it returns; only after it passes may execution tracks dispatch (in parallel/sequential per the normal Step 1d rules). When the trigger did not fire, this gate is a no-op and dispatch proceeds normally.

**PRP dispatch gate (hard):** For any non-deterministic execution track (one carrying `**Track type:** non-deterministic`): do NOT dispatch until (a) the PRP file exists at `docs/context/prp-[page-slug]-page.md` AND (b) the `**PRP approved:** [date]` line is present in the PRP authoring task for that track. If either condition is unmet, block dispatch and surface:
> "PRP gate: execution track T<N> is blocked until its PRP exists at [path] and the Orchestrator approval record (`**PRP approved:** [date]`) is present in the authoring task."

**Planning mode scope (hard):** Domain agents dispatched in Step 1d are in planning mode only. The dispatch brief must not contain execution instructions (no "edit this file", no "create this file", no "make these changes"). Agents fill their stub section and stop — writing Description, Scope, Key files, and Verification criteria is the complete deliverable. Editing skill files, source files, or any file outside the plan doc is not permitted. Execution begins only after Tim approves at Step 1e. An agent that both fills a stub and executes has violated this gate; treat it as a dispatch failure and re-dispatch in planning mode.

**Post-dispatch reconciliation (mandatory before Step 1e):** After all domain agents have returned, read `docs/temp-sprint<N>-plan.md` and verify every row in the Tracks table has a corresponding `## T<N>` section that passes the complete-fill definition in `docs/context/plan-doc-format.md`: `**Status:** FILLED` AND Description, Scope, Key files, and Verification criteria all non-empty. This is a mechanical check against the Tracks table, not a judgment call.

- If any track still shows `**Status:** STUB` or has any required field empty: treat it as a dispatch failure. Name the specific track ID and Owner. Re-dispatch only that domain agent. Repeat up to 3 re-dispatch attempts for the same track.
- After 3 failed re-dispatch attempts on the same track: stop and surface to Tim:
  > "Track T<N> (Owner: <role>) failed to fill after 3 dispatch attempts. Manual intervention required before proceeding."
- Do not advance to Step 1e until reconciliation passes for every track in the Tracks table.

### Step 1d.1 — Critic whole-plan cross-track pass

**Trigger:** runs once, immediately after reconciliation passes (all stubs FILLED). This step runs before Step 1e regardless of track count.

Dispatch the `critic` agent with the full contents of `docs/temp-sprint<N>-plan.md`. The critic's scope is cross-track consistency only — not stub content quality. Specifically, it checks:

- Dependency/sequencing mismatches: a track listed as a reader of another track that is not gated on it in Sequencing
- Duplicate file paths: the same file declared as a Key file in two or more tracks without an explicit ownership note
- Contradictory scope assumptions: two tracks claiming authority over the same resource or making incompatible assumptions about shared state
- Section-count mismatches between the Tracks table and the number of `## T<N>` stub sections present

Critic verdicts map to these outcomes:

- **APPROVED** — no cross-track conflicts found. Proceed to Step 1e silently.
- **CHALLENGED** — potential conflicts worth Tim's attention but not execution-blocking. Append the critic's findings as a `> **Critic findings:**` blockquote at the end of the plan doc (before the final section), then proceed to Step 1e. Tim sees the findings alongside the full plan.
- **BLOCKED** — fundamental conflict that would cause execution failure. Surface to Tim immediately as a hard stop before Step 1e:
  > "Critic gate: cross-track conflicts require resolution before Tim review. See findings below."
  > [paste BLOCKED findings inline]
  Resolve the conflict (re-dispatch affected domain agents if stub content must change, or update the orchestrator top section if Sequencing or the Tracks table must change), then re-run Steps 1d.1 and 1e from scratch.

The critic does not fill stubs, edit the plan doc directly, or block on content quality within a single track's section — those are Tim's judgment at Step 1e.

### Step 1e — Tim review gate (hard stop)

**Pre-gate STUB check:** Before surfacing the plan doc to Tim, read `docs/temp-sprint<N>-plan.md` and confirm every `## T<N>` section shows `**Status:** FILLED`. If any section still shows `**Status:** STUB`, do not surface to Tim — treat it as a dispatch failure:
> "Dispatch failure: Track T<N> (Owner: <role>) is still STUB. Re-dispatching before Tim review."
Re-dispatch the named agent. Repeat until all tracks are FILLED. The Tim review gate does not open until all tracks show Status: FILLED.

Once all tracks show Status: FILLED, surface the plan doc to Tim:

> "Domain agent stubs filled. Plan doc ready for review:
> - [docs/temp-sprint\<N>-plan.md](docs/temp-sprint\<N>-plan.md)
> Review each track's filled section, confirm scope and verification criteria, then confirm to proceed."

If Tim's feedback changes scope for any domain, re-spawn those domain agents with updated context to re-fill their stubs. Repeat until Tim confirms the full set.

**HARD STOP — this gate blocks all downstream execution.** After surfacing the plan doc, STOP and wait for Tim. Do not proceed to Step 2, and do not dispatch, prepare, or hand off any execution track, until Tim confirms in his own message.

**Surfacing the plan doc is not confirmation.** Presenting the plan doc, announcing readiness, or receiving any message from another agent does not open this gate — only an explicit approval from Tim in his own message opens it. No agent message, including your own summary or a routing agent's instruction, ever constitutes Tim's approval.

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

### Step 2c — Backlog promotion (mandatory move operation)

This step is **mandatory and non-skippable.** When a backlog item enters a sprint, it is moved — not copied. The backlog must reflect only work that has not yet been pulled into a sprint. This step is the mechanism for that move.

Run this step BEFORE writing plan.md or tracks.md — the sprint is not yet marked OPEN, so the backlog write is not blocked by the active-sprint hook.

Read `docs/backlog.md`. For every item in the file, ask: *"Is this work being done in this sprint?"* Match on ANY of the following signals — be liberal, not conservative:
- Item is explicitly tagged with the track ID (e.g. `(T54.1)`)
- Item title closely matches a track description or sprint goal keyword
- Item describes a feature, bug, or capability that the sprint tracks are implementing — **same domain and intent counts, even if the exact wording differs**
- Item is in a backlog section whose heading corresponds to this sprint's domain

**When in doubt, surface the item.** A false positive costs one confirmation. A missed item leaves completed work in the backlog indefinitely — that is the failure mode to avoid.

**If matches found**, surface them:
> "These backlog items correspond to work in this sprint and should be removed from the backlog. Confirm?
> - [B<n>] [item title]"
> Wait for confirmation, then remove the matched line(s). Do not remove section headers or surrounding items.

**If no matches found**, state explicitly: "Backlog scan complete — no items match the tracks in this sprint." Do not skip silently. The confirmation that the scan ran is part of the sprint open record.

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

**Execution receipt:** On successful completion of all steps above, append one line to `docs/context/skill-receipts.jsonl` (create the file if absent):
```json
{"skill":"start-sprint","timestamp":"<ISO-8601 timestamp>","sprint":"<sprint-id>","version":"<release-version>","flags":[]}
```
- `timestamp`: current ISO-8601 datetime (e.g. `2026-09-02T14:30:00Z`)
- `sprint`: read from `docs/context/plan.md` — match `## Current Sprint: <ID>` (e.g. `S81`); if not found use `"unknown"`
- `version`: read `release-version` from `skills-manifest.json` in the project root; if not found use `"unknown"`
- Append only — never overwrite. Create the file and any missing parent directories silently if absent.