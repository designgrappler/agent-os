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

**Outcome mode:** Review the Outcome Statement, DoD, and Constraints for the same trigger signals (`claude/skills/`, `claude/agents/`, lifecycle skills, the word "hook"/"hooks"), since no tracks exist yet. Both the infrastructure check and the research-spike trigger re-scan at derivation (Step 1b.1).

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

If Tim's feedback changes scope for any track, re-fill the affected stubs before re-surfacing. Repeat until Tim confirms the full set.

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

**Advisory lint (outcome mode):** Flag activity verbs (consult, help, analyze, participate, implement, refactor) and any file, skill, or track name in the Outcome Statement. Advisory only — Tim decides at Step 1b.

**No tracks are asked for at intake in outcome mode.** Tracks are derived after the Step 1b gate (Step 1b.1).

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

**Artifact naming convention (hard):** Every planning artifact for this sprint (plan doc, research spikes, sweep reports, interviews, evidence) must be named `docs/temp-sprint<N>-<descriptor>.md`, where `<descriptor>` is lowercase kebab-case. No other temp-file naming pattern is valid. Name dispatched agents' artifacts by this naming convention in the dispatch brief. A planning artifact with any other name is a dispatch defect: rename it before Step 1b (or before Step 1e for artifacts produced during Step 1d).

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

**Outcome mode — top section:** When mode is `outcome`, write the top section in the outcome-mode format defined in `docs/context/plan-doc-format.md` (Element (a), "Outcome mode — top section"):
- Header block including `**Planning mode:** outcome` directly after Sprint ID, plus Target release as tier intent.
- Outcome Statement, Outcome Owner, Definition of Done (DoD), Appetite, the optional Maintenance Lane, Constraints/non-goals, and Outcome Close Conditions.
- A one-line pointer in place of the Tracks table and Sequencing: `Tracks: live in docs/context/tracks.md (Serves/Depends on/Added per entry)`
- The sentinel.

Add the immutability note: everything above the sentinel is frozen at the Step 1b gate commit, and changes to Outcome Statement, DoD, or Appetite happen only by re-gate. Cite `docs/context/plan-doc-format.md` (Immutability decision, "Outcome mode — gate-commit baseline").

**No stubs are emitted at Step 1a in outcome mode.** Stubs are emitted at derivation (Step 1b.1).

**When the research-spike trigger fires in outcome mode:** record that `T<N>.1` is reserved as the research track. It is emitted as the first stub at derivation (Step 1b.1), counts toward Appetite, and its `Serves:` lists the E items whose design it grounds.

**Steps 1a.1 / 1a.2 (foundational-file, PRP) and the HITL flag are deferred to derivation (Step 1b.1) in outcome mode**, because they are per-track. Their rules are otherwise unchanged.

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

### Step 1a.2.5 — Pre-Critic top-section self-check

**Trigger:** Runs after Steps 1a, 1a.1, and 1a.2 have completed and all stubs are emitted, immediately before dispatching Critic Pass 1 (Step 1a.3). Re-runs in full on the whole top section before each Critic re-dispatch — do not run only on the lines the Critic named.

Work through each item mechanically. Fix any failure in place before proceeding to Step 1a.3. Do not dispatch the Critic until every item passes.

**Track-constraint alignment.** For each track in the Tracks table, identify the files it will need to edit (from the track description and backlog item). If the Constraints exclude a category of files that includes those targets, the Constraint must carve those targets out as explicitly in scope. If the sprint's execution work is the coordination tier (hooks, settings, agents, skills), do not write a blanket coordination-tier exclusion — name only files that are genuinely out of scope for this sprint.

If the sprint has a research track that determines which files execution tracks need, do not write a fixed file exception list. Instead, write the constraint as: "Execution tracks stay within the files the research track identifies; each stub names its Key files; the research artifact is authoritative." Reserve explicit file naming in Constraints only for files that are genuinely untouchable regardless of research outcome (e.g., `CLAUDE.md`, `plan-doc-format.md`). A fixed allowlist written before research runs will conflict with open-ended close conditions and cause repeated Critic CHALLENGED verdicts.

**Lifecycle write scope.** If the Constraints mention `tracks.md`, `plan.md`, `backlog.md`, or any other sprint-lifecycle file in a way that could be read as a ban, add the clarification: "this constraint applies to execution-track Key files only; it does not restrict sprint lifecycle writes." Sprint lifecycle writes are allowlisted per `plan-doc-format.md` Element (e4) and are not in scope for Constraints.

**Path existence.** For every file path named in the Constraints, verify the path exists on disk. If a path does not exist, remove it or correct it before dispatching the Critic.

**Research-gated close conditions.** For each track that is gated on a research spike (T\<N\>.1 or similar): its close condition must not pre-commit to a specific implementation direction. Close conditions for research-gated tracks must reference the research track for direction (e.g., "direction/mechanism established by T\<N\>.1 research"). A close condition that specifies the outcome before the research runs (e.g., "both copies exit 2", "wired via `/update-agent-os`") violates this rule.

**Source fidelity of close conditions.** For each execution track, compare its close condition against the backlog item it implements. Every required outcome stated in the backlog item must appear explicitly in the close condition — do not substitute a vague label for a specific behavior. If the backlog item defines a rule by its content (e.g., "whenever a Constraint defers an item for a stated reason, flag any included item that builds on the same deferred surface"), the close condition must include that definition, not just reference the rule by label (e.g., "includes the deferral-consistency rule" is insufficient without the definition).

**Header completeness.** Verify the header block includes `**Prior sprint:** S<N-1>` per `plan-doc-format.md` Element (a). If missing, add it.

**No task-mode backlog removal in top section.** In task mode, the Constraints and Sprint Close Conditions must not describe removing backlog items. Removal happens at `/close-sprint` Step 8a, not in the top section. Remove any such description.

**On Critic re-run:** fix every finding from the Critic verdict, then re-run this entire self-check on the whole top section before re-dispatching. Do not dispatch the Critic after fixing only the named finding without re-checking the rest.

**After the third Critic Pass 1 verdict:** surface the doc exactly as it was reviewed at the third attempt, with findings pasted inline per the escape hatch. Do not edit the top section after the third verdict and present the modified text as if it were the reviewed version.

### Step 1a.3 — Critic Pass 1: top-section spec fidelity (pre-Step 1b)

**Trigger:** Runs once after Step 1a (and Step 1a.1/1a.2 when they apply) has written the orchestrator-owned top section, and before Step 1b surfaces anything to Tim. Re-runs every time the top section is edited in response to Tim's Step 1b feedback, before the doc is re-surfaced.

**Dispatch:** the `critic` agent, given (a) the orchestrator-owned top section (everything above the sentinel), (b) `docs/context/plan-doc-format.md` as the plan doc spec reference, and (c) any governing source artifacts the sprint draws from — specifically the referenced backlog items and/or design doc that the Outcome Statement and DoD were derived from. Including (c) allows Check 6 (Source Integrity & Spec Fidelity) to verify that no requirements were dropped or silently transformed when translating source material into the Outcome Statement and DoD criteria. Scope is limited to critic.md checks 1 (Constraint Alignment), 2 (Premise Check), 4 (Gap Analysis), 5 (Internal Consistency), 6 (Source Integrity & Spec Fidelity) and 7 (Proportionality & Workaround Smell). Check 3 (Assumption Audit) does not run at Pass 1. The brief must state this restriction explicitly, because critic.md otherwise runs all 7 checks.

**Critic reporting standards (include in brief):** Each finding must cite the specific section or line it relies on. The Critic names the problem and the text that creates it; it does not write the fix or prescribe an implementation. Close conditions and stub scope must state outcomes, not mechanisms; a close condition that pre-commits to a specific implementation approach (e.g., "both copies exit 2", "wired via `/update-agent-os`") before research or Tim has chosen a direction is CHALLENGED. Pass 1 scope: a finding is valid only if the top section contradicts itself, drops or changes a backlog outcome, leaves ownership of an open question unstated, or commits to an implementation before research or Tim has chosen one. Empty stubs, missing stub detail, and questions assigned to the research track or to a stub are not valid Pass 1 findings.

**Verdicts:**
- **APPROVED** — proceed to Step 1b.
- **BLOCKED or CHALLENGED** — correct the top section in place, then re-run Pass 1 from scratch. Step 1b does not fire while either verdict stands.

**Planner correction rule (Pass 1):** When correcting the top section after a CHALLENGED or BLOCKED verdict, fix guidance only: contradictions, dropped or changed backlog outcomes, missing owners, and pre-committed mechanisms. Do not copy a mechanism, schema, storage choice, or solution implied by a Critic finding into the top section. If a finding can only be settled by choosing an implementation, leave that choice to the research track or the stub, and name that owner.

**3-attempt bound:** If the third Pass 1 attempt is still not APPROVED, or a finding can only be settled by Tim (e.g. a Check 2 challenge against Tim's own Outcome Statement), surface the doc at Step 1b with the remaining findings pasted inline under `> **Critic Pass 1 findings (unresolved):**`. Without this escape hatch the pre-gate loop could cycle forever or the orchestrator could rewrite Tim's objective without him.

**Outcome-mode note:** Pass 1 runs before the Step 1b gate commit, so in-place corrections do not require a re-gate. Edits to the top section after the gate commit still follow the existing re-gate rule.

### Step 1b — Tim approval gate: draft plan review (hard stop)

**Precondition:** Step 1a.3 (Critic Pass 1) returned APPROVED, or its bounded escalation path fired. Do not surface the draft plan doc otherwise.

Surface the draft plan doc to Tim for review of the sprint structure before any domain agents are dispatched:

> "Draft plan doc ready for review:
> - [docs/temp-sprint\<N>-plan.md](docs/temp-sprint\<N>-plan.md)
> Review the Sprint Objective, Tracks table, Constraints, and Sequencing. Confirm the track structure is correct, then confirm to proceed."

**HARD STOP — this gate blocks all domain-agent dispatch.** After surfacing the plan doc, STOP and wait for Tim. Do not proceed to Step 1c, and do not identify domains or dispatch any agent, until Tim confirms in his own message.

**Surfacing the plan doc is not confirmation.** Presenting the plan doc, announcing readiness, or receiving any message from another agent does not open this gate — only an explicit approval from Tim in his own message opens it. No agent message, including your own summary or a routing agent's instruction, ever constitutes Tim's approval.

If Tim's feedback changes the Sprint Objective, Tracks table, Constraints, or Sequencing: update the orchestrator-owned top section of the plan doc in-place and re-surface it to Tim. Repeat until Tim confirms the full structure.

**Outcome mode — Step 1b gate:** Surface text: "Review the Outcome Statement, Outcome Owner, Definition of Done, Appetite, Maintenance Lane, Target release, and Constraints." Tim does not review track structure at this stage — no tracks exist yet.

The hard-stop rule and "surfacing is not confirmation" text are unchanged in strength.

**Outcome mode — on Tim's approval:**
1. Commit the plan doc. This is the **gate commit**.
2. Capture its SHA: `git rev-parse HEAD`. In the same Step 1b processing, write the `plan.md` current-sprint block header with the SHA:
   ```
   ## Current Sprint: S<N> — <Outcome Statement>
   **Planning mode:** outcome
   **Gate commit:** <sha>
   ```
   This is a direct allowlisted Edit (T94.1 path allowlist). Commit it. The SHA is not deferred.
3. Declare the top section immutable. From this point, `block-mode-violation.sh` Signal 2 and `block-backlog-during-sprint.sh` treat the sprint as active. Later pre-open writes go to allowlisted paths (plan-doc stubs, `tracks.md`) and are unaffected. No backlog access is needed after intake in outcome mode (Step 2c is skipped).

Feedback before approval is edited in place, then re-surfaced. Feedback after approval that changes Outcome, DoD, or Appetite re-runs Step 1b and yields a new gate commit SHA.

### Step 1b.1 — Track derivation (outcome mode only)

**Trigger:** outcome mode only, immediately after Step 1b approval.

**Dispatch:** dispatch strategist/pm first, then technical, in planning mode. They return proposed tracks inline and write no files. Each proposal includes: ID, description, owner, `Serves: E<n>[, E<m>] | maintenance`, and `Depends on:`.

**Mechanical validation:**
- (a) The outcome-track count is at or below Appetite; maintenance tracks are at or below the Maintenance Lane cap.
- (b) Every `Serves:` ID names an existing `E<n>` or `maintenance`.
- (c) Every `E<n>` is served by at least one track.

If (a) fails, surface to Tim as a re-gate or trim decision. If (b) or (c) fails, re-dispatch derivation.

**Emit stubs:** Emit one stub per derived track below the sentinel using the outcome-mode Element (c) template from `docs/context/plan-doc-format.md`:
- A `**Serves:**` line under `**Owner:**`.
- The outcome-mode PLANNING ONLY comment.

Run the research-spike trigger again on the derived track text, along with the HITL flag and Steps 1a.1 / 1a.2.

**Write to `docs/context/tracks.md`:** Write derived entries directly to `docs/context/tracks.md` in the Element (e1) shape from `docs/context/plan-doc-format.md` (`Sprint: S<N>`, `Serves:`, `Depends on:`, `Added: at-open — authorized-by: owner`). This is a direct allowlisted Edit, made after the Step 1b `plan.md` write (write order: `plan.md` first, then `tracks.md`). These entries feed the T94.3 script's `--tracks-path` and the Critic brief.

Abort path: if Step 1e later hard-stops and Tim does not open the sprint, set these entries to DROPPED (`Dropped reason: appetite verdict (ABANDONED)`). Do not leave OPEN rows behind.

**Commit** the stubs and the `tracks.md` entries before the next dispatch (required by `block-uncommitted-dispatch.sh`).

No Tim gate at derivation.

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

**Outcome mode — brief fields:** In outcome mode, dispatch briefs carry:
- `Sprint goal:` — the Outcome Statement verbatim.
- `Expected outcome:` — which `E<n>` this track makes pass and how.
- `Serves:` — the `E<n>` or `maintenance` value from the derived stub.

The planning-mode scope text and stub comment use the outcome-mode variant: "Execution begins after Critic APPROVED (Step 1e dropped in outcome mode unless a protected-path or research-spike trigger fires)."

**Outcome mode — post-dispatch reconciliation:** Check against the derived stubs (from `tracks.md`) instead of a Tracks table. A fill is complete when:
- `Serves:` is non-empty and valid (every ID names an existing `E<n>` or `maintenance`).
- The Description opens with the justification sentence (how this track makes the `Serves:` item(s) pass).
- If an agent reports "does not serve E<n>", the orchestrator drops or reroutes that track before reconciliation passes.

### Step 1d.1 — Critic Pass 2: whole-plan pass

**Trigger:** runs once, immediately after reconciliation passes (all stubs FILLED). This step runs before Step 1e regardless of track count.

Dispatch the `critic` agent with the full contents of `docs/temp-sprint<N>-plan.md`. Run the full `critic.md` 7-check protocol. The dispatch brief must state: (a) the artifact is the full plan doc (above and below the sentinel), (b) all 7 checks apply, (c) the top section above the sentinel was frozen at the Step 1b gate commit — flag inconsistencies between the top section and stubs (they may be CHALLENGED) but do not propose rewriting the top section itself. The brief must include this restriction explicitly: at Pass 2, the Critic does not propose rewriting the top section frozen at the Step 1b gate commit. The following are illustrative examples of findings the 7-check protocol surfaces in a plan doc:

- Dependency/sequencing mismatches: a track listed as a reader of another track that is not gated on it in Sequencing
- Duplicate file paths: the same file declared as a Key file in two or more tracks without an explicit ownership note
- Contradictory scope assumptions: two tracks claiming authority over the same resource or making incompatible assumptions about shared state
- Section-count mismatches between the Tracks table and the number of `## T<N>` stub sections present

**Pass 2 scope:** Pass 2 reviews the filled stubs as the solution and approach. Detail, mechanism, and concreteness findings belong here, not in Pass 1. The Critic surfaces issues in filled stubs — incomplete scope, missing verification criteria, weak approaches, cross-track conflicts — which are valid Pass 2 findings regardless of whether they were in scope at Pass 1.

Critic verdicts map to these outcomes:

- **APPROVED** — no cross-track conflicts found. Proceed to Step 1e silently.
- **CHALLENGED** — requires stub re-fill; do not proceed to Step 1e. Identify the track(s) each finding names and re-dispatch those domain agents in planning mode with the critic findings in the brief. Each agent re-fills its own stub via targeted Edit. If a finding targets the orchestrator top section (Sequencing, Tracks table), fix that in place instead (outcome mode: above-sentinel changes after the gate commit require a re-gate). Then re-run post-dispatch reconciliation and Step 1d.1 from scratch. Bound: 3 Pass 2 cycles. If CHALLENGED persists after the third, surface the findings to Tim inline at Step 1e as a hard stop. The blockquote-append-and-proceed path is removed. When escalating remaining CHALLENGED findings to Tim after the 3-cycle bound, bring only the findings that require a human decision, stated as decisions. Do not turn wording fixes into a decision list.
- **BLOCKED** — fundamental conflict that would cause execution failure. Surface to Tim immediately as a hard stop before Step 1e:
  > "Critic gate: cross-track conflicts require resolution before Tim review. See findings below."
  > [paste BLOCKED findings inline]
  Resolve the conflict (re-dispatch affected domain agents if stub content must change, or update the orchestrator top section if Sequencing or the Tracks table must change), then re-run post-dispatch reconciliation and Steps 1d.1 and 1e from scratch.

The critic does not fill stubs or edit the plan doc directly.

**Outcome mode — Step 1d.1 pre-check script:** Before dispatching the Critic in outcome mode, run the T94.3 pre-check script:

```bash
"${CLAUDE_SKILL_DIR}/scripts/check-plan-doc.ts" \
  --plan-doc <abs path to docs/temp-sprint<N>-plan.md> \
  --tracks-path <abs path to docs/context/tracks.md>
```

CLI contract is in the script header (`claude/skills/start-sprint/scripts/check-plan-doc.ts`). The `--tracks-path` flag is required in outcome mode (C1, O4, O7 read the track entries). It always points at `docs/context/tracks.md`.

Branch on `AGENTOS_RESULT.ok`:
- `ok:true` — continue to the Critic.
- `ok:false` — each `PRECHECK:FAIL <check-id> T<id>` line is a reconciliation failure for that track. These go through the existing 3-attempt re-dispatch rule. A `top`-located failure means the orchestrator must fix the `tracks.md` entries or the derivation. Above-sentinel failures after the gate mean a re-gate.
- `PRECHECK:WARN` lines are surfaced but do not block.
- Exit 2 or higher is a stop. Surface the `AGENTOS_ERROR` and do not treat it as a check failure.

In task mode, Step 1d.1 does not call the check-plan-doc.ts pre-check script.

**Outcome mode — Critic brief additions:** The Critic brief in outcome mode:
- Removes the script-covered bullets (section-count mismatch, duplicate Key files).
- Adds the `Serves:` coverage check (a gap is CHALLENGED, per design §5).
- Adds the derived list with `Depends on:`, which replaces the Sequencing section for the sequencing-mismatch check.
- Adds a section-count check against the derived list from `tracks.md`.

Do not edit `claude/agents/critic.md`. These additions go in the brief, inside this skill.

Decision note: wiring the pre-check script is outcome-mode only. Task mode keeps its current Critic checklist and does not call the script. Enabling it for task mode (the original B1 intent) is a one-line follow-up for a later sprint.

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

**Outcome mode — Execution-open check (Step 1e dropped):** In outcome mode, replace the Tim gate with a mechanical execution-open check. Execution opens with no Tim message if and only if **all** of the following hold:

- (a) The pre-gate STUB check passes (unchanged).
- (b) The T94.3 script exits 0 (`AGENTOS_RESULT.ok: true`).
- (c) The Critic verdict is **APPROVED**.
- (d) No derived track's Key files or Scope paths match a protected path. Protected paths are exactly the CLAUDE.md set: `CLAUDE.md`, `claude/**`, `.claude/agents/**`, `.claude/skills/**`, `docs/tasks.json`, `docs/context/{product,CONVENTIONS,tasks-schema,temp-architectural-assessment}.md`. `.claude/hooks/**` and `.claude/settings.json` are coordination-tier per CLAUDE.md and are **not** on this list.
- (e) The research-spike trigger did not fire at intake or at derivation.

If any condition fails, run the existing Step 1e hard-stop text verbatim and name the condition that fired.

Critic **CHALLENGED** at Pass 2 is handled by stub re-fill in Step 1d.1. Condition (c) can only hold after a re-filled plan returns APPROVED. A CHALLENGED verdict that survives the 3-cycle bound escalates to the Tim gate.

**D9 note:** Any sprint that edits `claude/**` trips both conditions (d) and (e). For Agent OS dogfood sprints, Step 1e will still fire for `claude/**` sprints. Before flipping the outcome-mode default, at least one dogfood sprint must run on a non-`claude/**` sprint or a downstream repo (Q4).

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

**Outcome mode:** Complete the current-sprint block started at Step 1b. The block was opened at Step 1b (gate commit, Planning mode, Gate commit SHA). Add the remaining fields:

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

**Outcome mode:** The derived entries were written to `docs/context/tracks.md` at derivation (Step 1b.1) in the Element (e1) shape from `docs/context/plan-doc-format.md`. Step 4 verifies that all entries are present in that shape (`Serves:`, `Depends on:`, `Added:`). No additional writes are needed unless entries are missing.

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
