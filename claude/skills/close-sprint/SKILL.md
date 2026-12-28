---
name: close-sprint
description: Closes the current sprint — verifies all tracks are resolved, runs the build, bumps the version, archives the plan, and resets context files.
whenToUse: When the user wants to close the current sprint after all tracks are complete or explicitly deferred.
---

## Instructions

### Mode detection (run before Step 1)

**Outcome mode:** Resolve the planning mode once, before Step 1, and carry it through every step. Steps with no **Outcome mode:** sub-block behave identically in both modes.

Sources, in order:

1. Read the plan doc `docs/temp-sprint<N>-plan.md` header block (lines before the first `## ` heading). If the header contains the exact string `**Planning mode:** outcome`, the mode is `outcome`.
2. If the plan doc header does not carry the marker, also check the `plan.md` current-sprint block for `**Planning mode:** outcome` as a secondary source.
3. If only one source is present, or the two disagree, stop and ask one question: which mode applies.
4. Absent, blank, or any other value in both sources means `task`, and every later step runs unchanged.

In outcome mode, also read `**Gate commit:**` from `plan.md`. If it is missing, stop — it is required by the QA match in Step 1-O and the version verification in Step 4.

---

### Step 1-O — Evidence and verdict gate (outcome mode only)

This step runs in outcome mode only, before Step 1. The existing Step 1c, Step 1d, and Step 3 gates then run unchanged after it.

#### (a) Evidence Record present

Check that `docs/temp-sprint<N>-evidence.md` exists and holds at least one attempt for each `E<n>` in the plan doc's Definition of Done (DoD).

A missing file or missing items do not stop the close. They make ACHIEVED unavailable: every item without a record counts as not passed.

#### (b) QA match (D11)

Dispatch `qa` (read-only) with the plan doc, the evidence file, the gate commit, and the `tracks.md` `Served by` merges.

QA runs the evidence-match procedure defined in `docs/context/plan-doc-format.md` Element (e5). Cite it, do not restate it. For each `E<n>`, QA confirms: a latest attempt exists, the `DoD item` text matches the plan doc verbatim, `Form` and `Check` match what was pre-registered, `Result` is PASS, and the commit is on `main` at or after the merge of every `Served by` track.

QA returns MATCHED or MISMATCHED **per E item in its own sign-off**. QA never writes the evidence file.

The tree must be clean before dispatch (`block-uncommitted-dispatch.sh`).

An item counts as **passed** only if its latest attempt is PASS **and** QA reports MATCHED. A FAIL or MISMATCHED item counts as not passed. A re-run appends a new attempt (append-only) through the `/start-sprint` Step 8-O Demonstration section. The owner may cancel the close to re-run.

Maintenance-lane tracks are excluded from evidence (D5).

#### (c) Surface for the verdict (owner decision)

Show:

- The per-item table: `E<n>` / latest Result / QA verdict / passed?
- Appetite used/cap (from `plan.md` `**Appetite:**` line)
- Which verdicts are allowed: ACHIEVED only if every item passed; PARTIAL only if at least one passed; ABANDONED always

#### (d) Ask once for

- The verdict
- Form C acceptance: ACCEPTED or REJECTED, with the owner's words captured verbatim
- For PARTIAL, a written explanation (required, D7)
- For ABANDONED, the reason (required)

**Verdict rules:**

- ACHIEVED requires owner ACCEPTED.
- ACCEPTED together with an unpassed item is invalid. Re-ask.
- REJECTED with every item passed means the owner chooses PARTIAL or ABANDONED, or cancels the close.

The verdict is an owner decision and is never auto-selected. QA's MATCHED/MISMATCHED lives only in QA's sign-off. Hold all answers for the Outcome-mode close commit. Nothing is written yet.

#### PARTIAL close record

**Outcome mode:** In the archive doc (Step 5), the `## Outcome Verdict` section holds for PARTIAL:

- `Verdict: PARTIAL`
- the passed `E<n>` list
- the unpassed `E<n>` list
- the written explanation, verbatim
- the owner's Form C words
- the QA sign-off reference
- the version decision (Step 4)

The outcome is not claimed. The backlog consequence is in Step 7b-O. The release follows Step 4 (PARTIAL/ABANDONED rule). Unfinished scope is never auto-carried into the next sprint's plan.

#### ABANDONED close record

**Outcome mode:** In the archive doc (Step 5), the `## Outcome Verdict` section holds for ABANDONED:

- `Verdict: ABANDONED`
- the reason, verbatim
- the evidence status
- the version decision

All open tracks are DROPPED with `appetite verdict (PARTIAL/ABANDONED)`. No release ships unless Step 4 finds merged distributable changes. The backlog consequence is in Step 7b-O.

---

### Step 1 — Close any completed-but-not-yet-closed tracks

Read `docs/context/tracks.md`. For each track belonging to the current sprint:

- **Work complete, exit record not yet written (OPEN with completed work):** invoke `/track-close <track-id> "<outcome>"` to write the exit record. Do not write the exit record inline — `/track-close` is the sole mechanism for writing DONE exit records.
- **Explicitly deferred:** record a DEFERRED note in the track's exit record manually (deferral is not a DONE close; `/track-close` only writes DONE). If only part of a track's scope was deferred (partial deferral), state which part completed and which part is deferred in the exit record `What happened:` field. Add the deferred part as a new backlog item in Step 8a-1 — do not mark it done. Do not use a track status named PARTIAL; the track status is DEFERRED with a specific reason stating what remains.
- **Still OPEN or BLOCKED with no completed work:** surface the list as a warning and request inline confirmation:

  > **Warning:** The following tracks are not yet resolved: [list]. Closing the sprint now will leave them unresolved. Confirm to proceed, or cancel and resolve them first.

  The owner may confirm-and-proceed in the same turn. Invocation of `/close-sprint` is the owner's authorization — do not require a second invocation.

**Outcome mode:** DROPPED is a terminal non-failure exit status and is never surfaced as "unresolved". For each S\<N\> outcome track that is still OPEN or BLOCKED:

- Assign a `Dropped reason:` from the enumerated set in `docs/context/plan-doc-format.md` Element (e1):
  - `evidence passed without it` — for ACHIEVED verdicts
  - `appetite verdict (PARTIAL/ABANDONED)` — for PARTIAL or ABANDONED verdicts
- Add `What happened:`, recording whether anything merged.
- Tracks whose work merged but which have no exit record get a DONE record in the `/track-close` field shape (`Status: DONE`, `What happened:`, `Next steps:`).

Do not invoke `/track-close` in outcome mode — the orchestrator writes exit records directly using the same field shape (see `claude/skills/track-close/SKILL.md` Trigger Contract for the canonical shape). Hold all records for the Outcome-mode close commit.

The existing "Still OPEN or BLOCKED" warning is task-mode only. Open tracks never block close in outcome mode.

Maintenance-lane tracks keep the task-mode semantics: they close on task completion, and the existing warning applies to unresolved ones. Their records are also held for the Outcome-mode close commit.

### Step 1b — Backlog audit

Backlog reconciliation runs after the close commit — see Step 8a (task mode) or Step 7b-O (outcome mode).

### Step 1c — Non-deterministic sync-record pre-flight

Read the sprint plan doc `docs/temp-sprint<N>-plan.md` (where `<N>` is the current sprint number) and scan for any track stub containing `**Track type:** non-deterministic`.

- **If no track carries `**Track type:** non-deterministic`:** skip silently. Do not mention this step in output. (Keeps the gate non-punishing for deterministic-only sprints and sprints predating the classification mechanism.)
- **If at least one track carries `**Track type:** non-deterministic`:** look for a `## /sync-guidance — S<N>` section in the same plan doc.
  - **Section present:** proceed with the existing pre-flight (continue to Step 3).
  - **Section absent:** block sprint close. Surface this message verbatim and stop — do not proceed to any subsequent step (build, version bump, archival, commit, push):

    > Sprint contains non-deterministic tracks but no `/sync-guidance` completion record found. Run `/sync-guidance` before closing the sprint.

This gate keys on presence of the sync record when the classification field is present; it must not block on absence of the classification field itself. This is a non-overridable hard stop placed before any irreversible action.

### Step 1d — HITL smoke test gate

Read the sprint plan doc `docs/temp-sprint<N>-plan.md` and scan for any track stub containing `**Requires HITL smoke test:** true`.

- **If absent:** skip silently. Do not mention this step in output. (Keeps the gate non-punishing for sprints without compiled-binary tracks.)
- **If present:** surface the following blocking checklist item and halt. This is an owner-confirmable halt — do not proceed to Step 3 (build) until the owner explicitly confirms the item is complete:

  > **HITL smoke test required:**
  > - [ ] Owner has installed and visually verified the build
  >
  > Confirm the above item is complete to proceed with sprint close.

  The owner may confirm-and-proceed in the same turn. Do not require a second `/close-sprint` invocation.

### Step 3 — Run build

Run `bun run build`. If it fails, surface the error and stop. Do not continue until the build passes.

### Step 4 — Bump version in `skills-manifest.json` (agent-os only)

**If the `claude/skills/` directory does not exist in the project root, skip this step silently — this project consumes agent-os but is not the agent-os repo. Do NOT mention this step, its evaluation, or its skip in any output or narration.**

In task mode: Read `skills-manifest.json` and determine the appropriate version bump:
- **Patch** — bug fixes, copy corrections, non-behavioral edits only
- **Minor** — new skills, new agents, or new features added this sprint
- **Major** — breaking changes that require manual user action

See `docs/context/versioning-policy.md` for the canonical definition of each tier and examples.

Increment `"release-version"` accordingly (e.g. `"v0.20.0"` → `"v0.20.1"` for patch, `"v0.21.0"` for minor). Write the updated value back to `skills-manifest.json`.

**Outcome mode:** Compute merged changes and determine the version tier from the policy, as follows.

Compute **merged changes** with:

```bash
git diff --name-only <gate commit>..HEAD -- claude/ skills-manifest.json
```

This covers the distributable surface that `/update-agent-os` ships.

- **ACHIEVED:**
  - Walk the `docs/context/versioning-policy.md` decision procedure (first match wins) over the merged changes.
  - Compare the result to the plan doc `**Target release:**` intent.
  - If they match, bump at that tier.
  - If they differ, the **policy result wins** — a bump decided by judgment instead of by the policy doc is a policy gap. Record `Target release: <intent> → <actual> — <one-line reason>` for the archive doc and Step 11 summary.
- **PARTIAL or ABANDONED:**
  - If the merged-change list is empty, skip the version bump entirely. Step 9 then runs `git push` only, with no `gh release`. Record `Release: none — no merged distributable changes`.
  - If it is non-empty, compute the tier from the policy over the merged changes only (the tier may be lower than the intent) and release normally. Record the intent→actual line.

Note: `versioning-policy.md` says "At `close-sprint` Step 3", but the bump is at Step 4. Do not edit the policy (S94 constraint).

Hold the tier result and intent→actual line for the Outcome-mode close commit. The manifest write executes inside that commit.

### Step 5 — Plan doc archival (rolling window)

In task mode: **Plan doc archival (rolling window):** Move `docs/temp-sprint<N>-plan.md` to `docs/archive/plan-docs/S<N>.md`. Then check `docs/archive/plan-docs/` — delete any entries older than the 3-sprint window (keep current sprint + 2 prior). Git history retains all older content.

After moving the plan doc, stage the deletion so it does not appear as an uncommitted change:
```bash
git rm docs/temp-sprint<N>-plan.md
```

Then scan for any other `docs/temp-<sprint-scoped>-*.md` files whose name contains the sprint number (e.g. `docs/temp-s<N>-*.md`). For each found, run:
```bash
git rm <file>
```
Log each additional file removed. This catches spike docs, test results, editorial notes, and other sprint-scoped temp artifacts.

If `docs/archive/plan-docs/` does not exist, create it silently before moving.

**Outcome mode:** Archival happens inside the Outcome-mode close commit (see below). The items below define the content; the commit block sets the execution order.

**(i)** `git mv docs/temp-sprint<N>-evidence.md docs/archive/plan-docs/S<N>-evidence.md`. This runs **before** the generic temp-file `git rm` scan, so `/clean-context` cannot sweep the evidence file.

**(ii)** Append the `## Owner acceptance (Form C)` block to the archived evidence file, in the shape defined in `docs/context/plan-doc-format.md` Element (e3), with the owner's words verbatim. The file stays append-only.

**(iii)** `git mv docs/temp-sprint<N>-plan.md docs/archive/plan-docs/S<N>.md`. Verify the archived plan doc header still contains `**Planning mode:** outcome`. Then append, below the copied content:

- `## Outcome Verdict` — the full verdict record as defined in the PARTIAL or ABANDONED close records above, or for ACHIEVED: `Verdict: ACHIEVED`, evidence status, owner's Form C words, QA sign-off reference, version line.
- `## Track Record` — a verbatim copy of the S\<N\> `tracks.md` entries including the new exit records, so `Serves:`, `Added:`, and `Dropped reason:` survive the step 7 reset.
- `## What changed` — the list of merged changes from Step 4, which Step 9 release notes need.

The archive copy is not the live plan doc; §6.1 immutability is not violated. Content above the original sentinel stays byte-identical.

**(iv)** Run the generic temp-file scan and `git rm` (task-mode Step 5 scan). This runs after the evidence `git mv` in (i).

**(v)** Rolling window: when an old `S<k>.md` is deleted during window enforcement, also delete its `S<k>-evidence.md` companion.

### Step 6 — Archive the sprint plan

In task mode: Read `docs/context/plan.md` and locate the `## Current Sprint: S<N>` section. Copy its full content (all headings, goals, and notes under it) to `docs/archive/plan-docs/S<N>.md` if the file does not already exist from Step 5.

**Outcome mode:** Capture the `plan.md` current-sprint block content on the main thread **before** any write (required for the archive's `## Track Record` and for Step 11). The block was written by `/plan-sprint` Step 1b and `/start-sprint` Step 3 and carries: `**Planning mode:** outcome`, `**Gate commit:**`, `**Evidence:**`, `**Appetite:**`, and the track checklist. This capture happens at the start of the Outcome-mode close commit, before the `plan.md` reset overwrites it.

### Step 7 — Reset context files

In task mode: **`docs/context/plan.md`:** Replace the current sprint section with a single archived pointer line:

```markdown
## Completed Sprint: S<N> ✓ — see docs/archive/plan-docs/S<N>.md
```

Preserve all prior completed sprint pointer lines below it.

**`docs/context/tracks.md`:** Replace all track entries for the closed sprint with the same single pointer line:

```markdown
## Completed Sprint: S<N> ✓ — see docs/archive/plan-docs/S<N>.md
```

Preserve any tracks from other sprints.

**Outcome mode:** The `tracks.md` exit records and the `plan.md` reset are written inside the Outcome-mode close commit (see below), in the required signal-clearing order. The pointer text above is unchanged from the task-mode format.

### Step 8 — Commit sprint close

In task mode: Stage and commit the version bump, archive file, and context reset:

```bash
git add docs/archive/plan-docs/S<N>.md docs/context/plan.md docs/context/tracks.md
# If skills-manifest.json was updated in Step 4, stage it too:
# git add skills-manifest.json
git commit -m "chore(S<N>): sprint close — <new-version>, archive plan, reset context"
```

**Outcome mode:** See Outcome-mode close commit below.

### Step 8a — Backlog reconciliation (task mode)

This step runs after the Step 8 close commit, because `block-backlog-during-sprint.sh` blocks all backlog reads/writes/edits while `## Current Sprint:` is in `plan.md`. The Step 7 reset removed that marker, so `docs/backlog.md` is now accessible. `/track-close` and `/start-sprint` Step 2c do not touch the backlog; this is the only task-mode removal path.

**Matching rule:** Read the archived plan doc `docs/archive/plan-docs/S<N>.md`. Scan only the track stub sections — each runs from a `## T<N>` heading to the next `## T` heading or EOF, below the `<!-- ORCHESTRATOR SECTION END -->` sentinel. Match B-item IDs with the regex `\bB[0-9]+(\([0-9]+\))?\b`.
- IDs found only above the sentinel (Constraints, Sequencing, Close Conditions) are never proposed.
- IDs that appear only on lines beginning `Out of scope` or containing `deferred` are listed with default action **keep**.
- If the archived plan doc has no readable track stubs, fall back to the Tracks table Description column.
- No title or fuzzy matching.

Re-read `docs/backlog.md` immediately before the write. Skip IDs already absent. Surface one confirmation listing each candidate with its proposed action (remove / keep):

> "These backlog items correspond to tracks closed in S\<N\>. Confirm removal?
> - [B\<n\>] [item title] — remove"

After confirmation, make the main-thread edit (remove only the matched item lines, not section headers or neighbours) and commit `chore(S<N>): backlog reconciliation`. With no candidates, skip silently.

**Outcome mode:** skip; Step 7b-O handles backlog moves.

### Step 8a-1 — Close-time obligations (task mode and outcome mode)

After the Step 8 close commit (task mode) or the Outcome-mode close commit (outcome mode), read the archived plan doc `docs/archive/plan-docs/S<N>.md`. Locate the `## Close-time obligations (Step 8a)` section, if present. For each item in that section, present it to Tim for confirmation:

> "Close-time obligation from S\<N\>: [item]. Apply?"

After Tim's confirmation, make the stated change. Step 8a-1 obligations are **additions and corrections only** — they never remove backlog items. Commit confirmed changes separately as `chore(S<N>): close-time obligations`. If the section is absent, skip silently.

---

### Outcome-mode close commit (outcome mode only)

After Steps 1-O, 1c, 1d, and 3 pass, the orchestrator makes every close write directly on the main thread, with no worktree and no merge.

- A "non-worktree `ops` agent" is not a valid writer: `claude/agents/ops.md` sets `isolation: worktree` in frontmatter, so its writes land on a branch. That is the merge path the T94.1 allowlist removed.
- If delegation is preferred, use a non-worktree agent such as `technical`. Its brief holds every held decision: the verdict record, Form C words, exit records, the version tier, and the archive appendices.

First, capture the `plan.md` current-sprint block content (for Step 6 and the archive).

In one commit, `chore(S<N>): sprint close — <verdict> — <version|no release>, archive plan + evidence, reset context`, perform these writes in this order:

1. Write the Step 1-O `tracks.md` exit records (direct Edit, allowlisted by T94.1). This clears Signal 1 (`block-mode-violation.sh`).
2. Write the Step 7 `plan.md` reset to pointer-only (direct Edit, allowlisted, unchanged pointer text from Step 7). This clears Signal 2. All remaining writes are unblocked after this.
3. `git mv docs/temp-sprint<N>-evidence.md docs/archive/plan-docs/S<N>-evidence.md` (Bash).
4. `git mv docs/temp-sprint<N>-plan.md docs/archive/plan-docs/S<N>.md` (Bash).
5. Append the `## Outcome Verdict`, `## Track Record`, and `## What changed` sections to the archived plan doc (Step 5-iii, Edit). The `## Track Record` is copied verbatim from `tracks.md` at this point — after exit records (write 1) so DONE/DROPPED statuses are present, but before the pointer collapse (write 6) so full entry text is still there. The file is under `docs/archive/`, and no hook restricts it once the two signals clear.
6. Write the Step 7 `tracks.md` reset to pointer-only (direct Edit, allowlisted, unchanged pointer text from Step 7). This is the second `tracks.md` write: the first wrote exit records, this one replaces all S\<N\> entries with the single pointer line, completing the context reset for `tracks.md`.
7. Append the Form C acceptance block to the archived evidence file (Step 5-ii, Edit).
8. Run the generic temp-file scan and `git rm` (Step 5-iv).
9. Run the Step 4 manifest bump, if any (write `skills-manifest.json`).

After this commit, run Step 7b-O (D8 backlog moves), Step 8b, Step 9, Step 10b, Step 11 + receipt, and Step 12.

**Write path:** `docs/context/tracks.md` and `docs/context/plan.md` are on the T94.1 path allowlist and are writable while a sprint is active. `docs/archive/**` and `skills-manifest.json` become writable once Signal 2 clears (write 2 above). D8 backlog access in Step 7b-O happens only after this commit, because `block-backlog-during-sprint.sh` blocks all backlog reads/writes/edits while `## Current Sprint:` is in `plan.md`. It has no worktree exemption and reads the main checkout's `plan.md` directly.

---

### Step 7b-O — D8 backlog moves (outcome mode only)

This step runs after the Outcome-mode close commit, because `block-backlog-during-sprint.sh` blocks all backlog access until `## Current Sprint:` is gone from `plan.md`. It is the reverse of `/start-sprint` Step 2c, which is skipped in outcome mode.

Candidate items are backlog items whose ID or title is cited in the archived plan doc (Outcome Statement, Constraints, `Serves:` justifications) or in the evidence file.

Surface one confirmation listing each candidate with a proposed action:

- **ACHIEVED:** remove items the passed evidence fully resolves. Items that only informed the outcome stay, with ` (partially addressed S<N>)` appended.
- **PARTIAL:** remove only items fully resolved by passed E items. All other candidates stay, with the sprint reference. Append one re-shaped candidate entry: unpassed `E<n>` text + explanation + `(from S<N> PARTIAL)`. Re-read `docs/backlog.md` immediately before the write.
- **ABANDONED:** remove nothing. Annotate candidates with ` (S<N> abandoned — <reason>)`.

After confirmation, make the main-thread edit and commit `chore(S<N>): outcome backlog moves (D8)`. Both signals are clear, so `backlog.md` is writable.

With no candidates, skip silently.

Cross-track gap: `/start-sprint` outcome intake does not record which backlog items fed the outcome, so matching is heuristic. Conservative default: owner confirmation per item. Recording `Source items:` at intake is follow-up backlog work for a future sprint.

### Step 8b — Merged worktree sweep

After the sprint close commit, sweep merged worktrees:

1. For each directory under `.claude/worktrees/`:
   - Get the branch: `git -C <repo-root> -C <path> branch --show-current`
   - Check if merged: `git -C <repo-root> branch --merged main | grep <branch>`
   - If merged: `git -C <repo-root> worktree remove <path>` and log `removed worktree: <path> (branch: <branch>)`
   - If not merged or branch state ambiguous: log `skipped: <path> (not merged)` — do not remove
2. Delete all merged `worktree-agent-*` branches: `git -C <repo-root> branch --merged main | grep worktree-agent- | xargs git -C <repo-root> branch -d`
3. Log total removed count.

Note: use `git -C <repo-root>` form for all git commands in this step, where `<repo-root>` is the project root directory. This avoids the shell loop git-not-in-PATH issue that affects subshell environments.

### Step 9 — Create GitHub release and push (agent-os only)

**If the `claude/skills/` directory does not exist in the project root, skip the release creation: run `git push` only and continue — this project consumes agent-os but is not the agent-os repo. Do NOT mention this step, its evaluation, or its skip in any output or narration.**

Before creating the release, derive the release notes from the sprint archive doc at `docs/archive/plan-docs/S<N>.md`. Use the "What changed" section (or equivalent) as the release body. Do not use a fallback string — if the archive doc is missing or has no substantive content, stop and ask the user for release notes before proceeding.

Derive the GitHub repo from the git remote — do not hardcode it:

```bash
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)

gh release create <new-version> \
  --repo "$REPO" \
  --title "<new-version>" \
  --notes "<release notes from archive doc>"

git push
git fetch origin <new-version>
```

Note: `gh release create` pushes the tag to the remote. `git fetch origin <new-version>` syncs it locally. Do not run `git push origin <new-version>` — the tag already exists on the remote after `gh release create`.

**Outcome mode:** In PARTIAL or ABANDONED with no merged distributable changes (Step 4 recorded `Release: none`), run `git push` only — do not create a `gh release`. The GitHub release line is omitted from Step 11.

### Step 10b — Pre-close checklist

Verify every item before writing the sprint close record. For each unchecked item, surface it as a warning with an explicit one-line confirm-to-override; the owner may confirm-and-proceed in the same turn. The Step 3 build gate is the only non-overridable hard stop — all other items may be overridden by the owner with an explicit confirm.

In task mode:
- [ ] All tracks have exit records (MERGED, NO-OP, or DEFERRED with reason)
- [ ] Build passes (`bun run build` clean) — **non-overridable; enforced in Step 3**
- [ ] (agent-os only) GitHub issues addressed this sprint are closed on the public mirror — skip if `claude/skills/` does not exist in the project root; do NOT mention this item, its evaluation, or its skip in any output or narration when the skip condition fires
- [ ] No new tools, trackers, or third-party dependencies introduced outside an approved track
- [ ] QA APPROVED on all tracks
- [ ] HITL smoke test: Owner has installed and visually verified the build — include this item only if `**Requires HITL smoke test:** true` was set in any track stub; skip silently otherwise (Step 1d is the enforcing gate; this item records the outcome)

**Outcome mode:** Replace the task-mode "All tracks have exit records" and "QA APPROVED on all tracks" items with the following. The build gate stays non-overridable. Overriding an evidence item in outcome mode means downgrading the verdict (PARTIAL or ABANDONED), never claiming ACHIEVED.

- [ ] All outcome tracks DONE or DROPPED with reason (exit records written in Outcome-mode close commit)
- [ ] Evidence Record present and QA-matched to pre-registered evidence (Step 1-O)
- [ ] Outcome owner acceptance recorded (Step 1-O Form C)
- [ ] Verdict recorded (PARTIAL explanation present if PARTIAL; ABANDONED reason present if ABANDONED)
- [ ] Build passes (`bun run build` clean) — **non-overridable; enforced in Step 3**
- [ ] (agent-os only) GitHub issues addressed this sprint are closed on the public mirror — skip if `claude/skills/` does not exist in the project root; do NOT mention this item, its evaluation, or its skip in any output or narration when the skip condition fires
- [ ] No new tools, trackers, or third-party dependencies introduced outside an approved track
- [ ] HITL smoke test: Owner has installed and visually verified the build — include only if `**Requires HITL smoke test:** true` was set in any track stub; skip silently otherwise

### Step 11 — Sprint Close Summary

Output a Sprint Close Summary. For each conditional section, when the condition is false omit it entirely with no mention of its absence.

**Always include:**
- Sprint header: `Sprint S<N> closed · <YYYY-MM-DD>`
- Track outcomes (one line per track, sourced from exit records written in Step 1): `T<N>.<X> — <track title> — MERGED | NO-OP | DEFERRED · QA: APPROVED | SKIPPED | N/A`
- Build status: `Build: bun run build — PASS`
- Notes / Deferrals: any deferred tracks, out-of-scope items flagged, or new backlog entries created; write `None.` if empty
- Archive pointer: `Archive: docs/archive/plan-docs/S<N>.md`

**Agent-os only — include these lines when `claude/skills/` exists in the project root; omit them entirely otherwise with no mention of their absence:**
- Version: `Version bumped to: <new-version>`
- Issues closed: `Issues closed: #<N> — <issue title>` (one line per issue)
- GitHub release: `GitHub release: https://github.com/<repo>/releases/tag/<new-version>`

**Execution receipt:** On successful completion of all steps above, append one line to `docs/context/skill-receipts.jsonl` (create the file if absent):
```json
{"skill":"close-sprint","timestamp":"<ISO-8601 timestamp>","sprint":"<sprint-id>","version":"<release-version>","flags":[]}
```
- `timestamp`: current ISO-8601 datetime (e.g. `2026-09-02T14:30:00Z`)
- `sprint`: read from `docs/context/plan.md` — match `## Current Sprint: <ID>` or the sprint just closed (e.g. `S81`); if not found use `"unknown"`
- `version`: read `release-version` from `skills-manifest.json` in the project root (the post-bump value from Step 4); if not found use `"unknown"`
- Append only — never overwrite. Create the file and any missing parent directories silently if absent.

**Outcome mode:** Lead the summary with the verdict lines, in this order, before the existing lines:

```
Sprint S<N> closed · <date>
Outcome: <ACHIEVED|PARTIAL|ABANDONED> — <Outcome Statement>
Evidence: <k> of <m> passed · QA: <MATCHED count>/<m> · Owner: ACCEPTED|REJECTED
Evidence record: docs/archive/plan-docs/S<N>-evidence.md
```

For PARTIAL, add: `Explanation: <verbatim explanation>`
For ABANDONED, add: `Reason: <verbatim reason>`
Add the D3 line from Step 4: `Release: <tier/no release> (<intent> → <actual> — <reason>, if they differ)`

Then the existing lines as secondary content. Track lines use `MERGED | NO-OP | DROPPED (<reason>)`, with maintenance tracks marked `[maintenance]`. For no-release closes, the GitHub release line is omitted.

The receipt in outcome mode uses `"flags":["outcome:<VERDICT>"]` (e.g. `"flags":["outcome:ACHIEVED"]`). The receipt append runs post-reset, so the main thread is allowed to write it.

### Step 12 — Run /clean-context

After the Sprint Close Summary is output, invoke `/clean-context`. This sweeps bridge files, merged worktrees, merged branches, and scratchpads automatically as the final act of sprint close.

`/clean-context` runs its own safety check (uncommitted work, dirty worktrees) and will bail with a warning if anything is unresolved — surface any bail messages to the user.

## QA Smoke Checklist

Use this template as the required output format for Bandit's smoke checklist. Checkbox-only format — no prose, no narrative.

```
## QA Smoke Checklist

**Pre-flight**
- [ ] All tracks in the Tracks table show Status: DONE in tracks.md
- [ ] `bun run build` passes clean
- [ ] No uncommitted changes in the project root

**Per-track** (one section per track)
- [ ] T<N>: [brief description] — sign-off present and complete

**Carry-forward flags**
- [ ] [Any items requiring attention in the next sprint]
- [ ] HITL smoke test: Owner has installed and visually verified the build [include if **Requires HITL smoke test:** true is set]

**Sign-off**
- [ ] QA verdict: APPROVED / BLOCKED
```

**Outcome mode — QA Smoke Checklist:** Use this template instead when `**Planning mode:** outcome` is detected:

```
## QA Smoke Checklist (outcome mode)

**Pre-flight**
- [ ] Evidence Record exists: docs/temp-sprint<N>-evidence.md (or archived)
- [ ] Evidence: QA MATCHED per E<n> (run the Element (e5) procedure from docs/context/plan-doc-format.md)
- [ ] `bun run build` passes clean
- [ ] No uncommitted changes in the project root

**Per E item** (one section per DoD item)
- [ ] E<n>: [DoD item text] — latest attempt PASS, Form/Check match pre-registered, commit on main after Served-by track merges

**Per outcome track** (one section per track)
- [ ] T<N>.<X>: [track title] — sign-off present and exit record written (DONE | DROPPED with reason)

**Carry-forward flags**
- [ ] [Any items requiring attention in the next sprint]

**Sign-off**
- [ ] QA verdict: APPROVED / BLOCKED
```

## Verification Checklist (Internal — Run Before Reporting Complete)

- All tracks for the closed sprint have DONE or DEFERRED exit records before Step 3 ran.
- `bun run build` passed.
- `skills-manifest.json` version bumped to the correct next version (agent-os only — skip if `claude/skills/` directory does not exist in the project root).
- Sprint plan doc archived to `docs/archive/plan-docs/S<N>.md`.
- `docs/context/plan.md` current sprint block collapsed to a single pointer line.
- `docs/context/tracks.md` sprint block collapsed to a single pointer line.
- Sprint close commit created with the correct message format.
- Task-mode backlog reconciliation (Step 8a) ran after the Step 8 close commit; no backlog read/edit occurred before it; owner confirmed each removal; committed separately as `chore(S<N>): backlog reconciliation`.
- Merged worktrees swept (Step 8b): merged ones removed, non-merged ones logged.
- GitHub release created; `git push` and `git fetch origin <new-version>` ran without error.
- Sprint Close Summary output (Step 11) before `/clean-context` ran.
- `/clean-context` invoked as final step (Step 12) and completed without bail (or bail message surfaced to user if it fired).

**Outcome mode — additional verification items:**
- Mode detected from plan doc header or `plan.md` block; `**Gate commit:**` read from `plan.md`.
- Step 1-O ran: Evidence Record checked, QA match dispatched, verdict and Form C words captured from owner.
- Verdict is ACHIEVED, PARTIAL, or ABANDONED — owner-decided, never auto-selected.
- ACHIEVED: every E item latest attempt PASS and QA MATCHED. PARTIAL: written explanation present. ABANDONED: reason present.
- Open outcome tracks assigned DROPPED with enumerated reason from `docs/context/plan-doc-format.md` Element (e1). `/track-close` not invoked for outcome tracks.
- D3 tier computed from `git diff --name-only <gate commit>..HEAD -- claude/ skills-manifest.json`. Intent vs. policy result compared for ACHIEVED; PARTIAL/ABANDONED use the merged-change test. intent→actual line recorded if they differ.
- Evidence file archived with `git mv` to `docs/archive/plan-docs/S<N>-evidence.md` before the generic temp `git rm` scan and before Step 12 `/clean-context`.
- Form C acceptance block appended to archived evidence file.
- Archive plan doc contains `## Outcome Verdict`, `## Track Record`, and `## What changed` sections.
- Outcome-mode close commit write order: `tracks.md` exit records (Signal 1 clears), then `plan.md` reset (Signal 2 clears), then git mv evidence, git mv plan doc, archive appends (Track Record copied from full tracks.md at this point), then `tracks.md` pointer collapse, Form C append, temp scan, manifest bump.
- D8 backlog moves (Step 7b-O) ran after the close commit, not before.
- Sprint Close Summary leads with verdict line and evidence link.
- Receipt `"flags"` field includes `"outcome:<VERDICT>"`.
