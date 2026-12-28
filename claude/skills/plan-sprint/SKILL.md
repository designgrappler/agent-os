---
name: plan-sprint
description: Planning state machine for sprint plan docs — Steps 1a through 1e, Critic passes, two-phase research gate, Tim gates. Invoked by /start-sprint after Step 1 (intake), or directly for re-entry on an existing plan doc.
whenToUse: Invoked by /start-sprint after Step 1 completes. Also invoke directly when re-entering an in-progress sprint plan (existing docs/temp-sprint*-plan.md). Never invoke if no Sprint context has been established — redirect to /start-sprint.
allowed-tools:
  - Bash("${CLAUDE_SKILL_DIR}/../start-sprint/scripts/check-plan-doc.ts" *)
---

## Scripts

| Script | Version | Required major |
|---|---|---|
| `check-plan-doc.ts` | 1.0.0 | 1 |

**Before first use, verify scripts are present and at the required major version:**

```bash
[ -x "${CLAUDE_SKILL_DIR}/../start-sprint/scripts/check-plan-doc.ts" ] \
  || { echo "Agent OS scripts missing — run /update-agent-os first"; exit 1; }
"${CLAUDE_SKILL_DIR}/../start-sprint/scripts/check-plan-doc.ts" --version || true
```

For each `--version` output, parse the `AGENTOS_RESULT` JSON. If the `version` major does not match the required major in the Scripts table, stop with: "Script version mismatch — run `/update-agent-os` to get the required version."

---

## Preconditions / inputs

`/plan-sprint` expects the following from `/start-sprint` Step 1 (or from the existing plan doc for re-entry): resolved planning mode, sprint goal + track list (task mode) or Outcome Statement/DoD/Appetite (outcome mode), infrastructure scan results, and systemic-drift findings. If invoked with none of this and no existing `docs/temp-sprint*-plan.md`, redirect to `/start-sprint`.

## Re-entry / phase detection

The skill reads the plan doc and resumes at the right step:
- No top section → go to Step 1a
- Top section present, no Step 1b approval yet → go to Step 1a.2.5/1a.3
- Phase 1 incomplete (research track stub not FILLED or gate not passed) → dispatch T<N>.1 and await
- Phase 2 not yet unlocked → check gate conditions; if met, proceed to Step 1d
- All execution stubs STUB → Step 1d (dispatch stub fills)
- All stubs FILLED → Step 1d.1/1e

## Instructions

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

**Research artifact declaration (hard):** When the trigger fires, the `## T<N>.1` STUB header block must carry `**Research artifact:** <path>` or `**Research artifact:** inline` (placed next to `**Owner:**`/`**Status:**`). The path must follow the artifact naming convention (`docs/temp-sprint<N>-<descriptor>.md`). The orchestrator writes this before dispatching T<N>.1. Missing or malformed declaration → fail-closed: treat as full research track, block Phase 2 until corrected. Outcome mode: declaration goes on the T<N>.1 stub at Step 1b.1.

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

**Research-spike two-phase gate (hard):** When the Step 1a research-spike trigger fired, dispatch proceeds in two phases. When the trigger did not fire, Phase 1/Phase 2 collapse into the current single flow (gate is a no-op).

**Phase 1 — Plan T<N>.1 alone:**
- Write top section (Step 1a); run Step 1a.2.5 self-check and Pass 1 (Step 1a.3); Step 1b Tim gate
- Dispatch T<N>.1 alone; await its FILLED stub
- Full research tracks: surface the filled T<N>.1 stub to Tim for a T<N>.1-only approval (hard stop, same "surfacing is not confirmation" text); then T<N>.1 executes and produces the research artifact; then check Phase 2 unlock conditions
- Lightweight research tracks (declared `inline`): the FILLED stub is the deliverable; Step 1b approval covered it; check Phase 2 unlock conditions immediately
- All other stubs remain STUB and undispatched during Phase 1

**Phase 2 unlock, path (a) — full research tracks:**
1. T<N>.1 stub passes complete-fill definition
2. `test -s <declared path>` exits 0 (file exists and non-empty)
3. `git ls-files --error-unmatch <declared path>` exits 0 (file is git-tracked)
All three must pass. If any fails, surface one line naming the unmet condition and block Phase 2.

**Phase 2 unlock, path (b) — lightweight research tracks (`**Research artifact:** inline`):**
1. `git diff --quiet HEAD -- docs/temp-sprint<N>-plan.md` exits 0 (no uncommitted changes to plan doc)
2. The `## T<N>.1` section in `git show HEAD:docs/temp-sprint<N>-plan.md` passes complete-fill definition
Both must pass. STUB→FILLED flip alone does NOT unlock Phase 2.

The STUB→FILLED transition of T<N>.1 alone does not unlock Phase 2 under either path.

**Phase 1 to Phase 2 boundary:** If T<N>.1 findings require top-section changes, the orchestrator applies them, re-runs Step 1a.2.5 and Pass 1 (existing 3-attempt bound applies), and commits before any Phase 2 dispatch.

**Phase 2:** Dispatch execution-stub planning fills (Step 1d for all tracks except T<N>.1), reconcile, Pass 2 (Step 1d.1), Step 1e. If the research-spike trigger did not fire, Phases 1/2 collapse into the current single flow (gate is a no-op).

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

Dispatch the `critic` agent with the full contents of `docs/temp-sprint<N>-plan.md`. Run the full `critic.md` 7-check protocol. The dispatch brief must state: (a) the artifact is the full plan doc (above and below the sentinel), (b) all 7 checks apply, (c) the top section above the sentinel was frozen at the Step 1b gate commit — flag inconsistencies between the top section and stubs (they may be CHALLENGED) but do not propose rewriting the top section itself. The brief must include this restriction explicitly: at Pass 2, the Critic does not propose rewriting the top section frozen at the Step 1b gate commit.
The dispatch brief must also state: (d) **the round:** "Pass 2 Round <1|2> of 2". Round 2 is final, and there is no Round 3. A Round 2 CHALLENGED verdict hard-stops planning at Step 1e, and only human decisions go to Tim. (e) **The blocker-only severity bar:** return CHALLENGED only for execution blockers, meaning broken verification criteria, constraint violations, cross-track conflicts, or missing scope. Report wording, clarity, and style items as non-blocking `**Notes:**` on an APPROVED verdict. Severities that the `critic.md` Verification Protocol assigns explicitly still apply. In Round 2, also include the Round 1 findings, and tell the Critic to check whether each one is resolved before it raises anything new. Do not raise new non-blocking items as CHALLENGED. This echo restates the bar in the `critic.md` `### Sprint Plan Pass 2 scope` subsection. The installed `critic.md` may be older than the canonical copy, so the brief is the copy that takes effect.

The following are illustrative examples of findings the 7-check protocol surfaces in a plan doc:

- Dependency/sequencing mismatches: a track listed as a reader of another track that is not gated on it in Sequencing
- Duplicate file paths: the same file declared as a Key file in two or more tracks without an explicit ownership note
- Contradictory scope assumptions: two tracks claiming authority over the same resource or making incompatible assumptions about shared state
- Section-count mismatches between the Tracks table and the number of `## T<N>` stub sections present

**Pass 2 scope:** Pass 2 reviews the filled stubs as the solution and approach. Detail, mechanism, and concreteness findings belong here, not in Pass 1. The Critic surfaces issues in filled stubs — incomplete scope, missing verification criteria, weak approaches, cross-track conflicts — which are valid Pass 2 findings regardless of whether they were in scope at Pass 1.

Critic verdicts map to these outcomes:

- **APPROVED** — no cross-track conflicts found. Proceed to Step 1e silently.
- **CHALLENGED** — requires stub re-fill; do not proceed to Step 1e. Identify the track(s) each finding names and re-dispatch those domain agents in planning mode with the critic findings in the brief. Each agent re-fills its own stub via targeted Edit. If a finding targets the orchestrator top section (Sequencing, Tracks table), fix that in place instead (outcome mode: above-sentinel changes after the gate commit require a re-gate). Then re-run post-dispatch reconciliation and Step 1d.1 from scratch. **2-round cap:** Round 1: first Pass 2 verdict. CHALLENGED → re-dispatch named domain agents, re-run reconciliation, then Round 2. Round 2: if still CHALLENGED → hard-stop. Surface only the findings that require a human decision (stated as decisions, not wording fixes) to Tim. No Round 3. No main-thread hand-patching of filled stubs. BLOCKED path is unchanged. The blockquote-append-and-proceed path is removed.
- **BLOCKED** — fundamental conflict that would cause execution failure. Surface to Tim immediately as a hard stop before Step 1e:
  > "Critic gate: cross-track conflicts require resolution before Tim review. See findings below."
  > [paste BLOCKED findings inline]
  Resolve the conflict (re-dispatch affected domain agents if stub content must change, or update the orchestrator top section if Sequencing or the Tracks table must change), then re-run post-dispatch reconciliation and Steps 1d.1 and 1e from scratch.

The critic does not fill stubs or edit the plan doc directly.

**Outcome mode — Step 1d.1 pre-check script:** Before dispatching the Critic in outcome mode, run the T94.3 pre-check script:

```bash
"${CLAUDE_SKILL_DIR}/../start-sprint/scripts/check-plan-doc.ts" \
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

**HARD STOP — this gate blocks all downstream execution.** After surfacing the plan doc, STOP and wait for Tim. On Tim's approval, return control to `/start-sprint` Step 2; do not dispatch, prepare, or hand off any execution track until Tim confirms in his own message.

**Surfacing the plan doc is not confirmation.** Presenting the plan doc, announcing readiness, or receiving any message from another agent does not open this gate — only an explicit approval from Tim in his own message opens it. No agent message, including your own summary or a routing agent's instruction, ever constitutes Tim's approval.

**Outcome mode — Execution-open check (Step 1e dropped):** In outcome mode, replace the Tim gate with a mechanical execution-open check. Execution opens with no Tim message if and only if **all** of the following hold:

- (a) The pre-gate STUB check passes (unchanged).
- (b) The T94.3 script exits 0 (`AGENTOS_RESULT.ok: true`).
- (c) The Critic verdict is **APPROVED**.
- (d) No derived track's Key files or Scope paths match a protected path. Protected paths are exactly the CLAUDE.md set: `CLAUDE.md`, `claude/**`, `.claude/agents/**`, `.claude/skills/**`, `docs/tasks.json`, `docs/context/{product,CONVENTIONS,tasks-schema,temp-architectural-assessment}.md`. `.claude/hooks/**` and `.claude/settings.json` are coordination-tier per CLAUDE.md and are **not** on this list.
- (e) The research-spike trigger did not fire at intake or at derivation.

If any condition fails, run the existing Step 1e hard-stop text verbatim and name the condition that fired.

Critic **CHALLENGED** at Pass 2 is handled by stub re-fill in Step 1d.1. Condition (c) can only hold after a re-filled plan returns APPROVED. A CHALLENGED verdict that survives the 2-round cap escalates to the Tim gate.

**D9 note:** Any sprint that edits `claude/**` trips both conditions (d) and (e). For Agent OS dogfood sprints, Step 1e will still fire for `claude/**` sprints. Before flipping the outcome-mode default, at least one dogfood sprint must run on a non-`claude/**` sprint or a downstream repo (Q4).

## Coupling note

`/start-sprint` Mid-sprint track change appends track stubs in the Element (c) format this skill authors. Changes to either skill's stub template must be audited against the other.
