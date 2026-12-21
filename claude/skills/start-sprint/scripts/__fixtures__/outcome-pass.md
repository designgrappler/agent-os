# Sprint Plan — S2

**Sprint ID:** S2
**Planning mode:** outcome
**Status:** DRAFT
**Authored-by:** Orchestrator
**Date:** 2026-01-01
**Prior sprint:** S1
**Target release:** MINOR

---

## Outcome Statement

Practitioners can plan sprints around measurable outcomes when using the tool, where before they could only track tasks.

## Outcome Owner

Tim

## Definition of Done (DoD)

E1. Outcome planning mode is functional end-to-end.
Form: A
Check: bun test --filter outcome-planning

E2. The plan-doc pre-check script passes on a valid outcome plan doc.
Form: A
Check: bun run claude/skills/start-sprint/scripts/check-plan-doc.ts --plan-doc docs/temp-sprint-example.md --tracks-path docs/context/tracks.md

Owner acceptance (Form C): Tim accepts the demonstrated evidence

**Appetite:** 1 outcome track

---

## Constraints

No downstream migration required.

## Outcome Close Conditions

- ACHIEVED if E1 and E2 both PASS and owner ACCEPTED.
- PARTIAL if only some E items pass with written explanation.
- ABANDONED if work stops with reason recorded.

<!-- ORCHESTRATOR SECTION END — do not edit above this line -->

## T2.1 — Implement outcome mode

**Owner:** technical
**Serves:** E1, E2
**Status:** FILLED
<!-- PLANNING ONLY — fill Description, Scope, Key files, and Verification criteria; do NOT edit target files. Execution begins after Critic APPROVED (Step 1e dropped in outcome mode unless a protected-path or research-spike trigger fires). -->

**Description:**
Implements the outcome planning mode in the start-sprint skill.

**Scope:**
1. Update the SKILL.md to handle outcome mode.
2. Write tests for the new behavior.

**Key files:**
- Edit: `src/feature.ts`

**Verification criteria:**
- Tests pass with bun test.
- The check script exits 0 with ok:true.
