import { test, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const SCRIPT_DIR = import.meta.dir;
const FIXTURES_DIR = path.join(SCRIPT_DIR, "__fixtures__");
const SCRIPT = path.join(SCRIPT_DIR, "check-plan-doc.ts");

// ---- helpers ----

async function run(args: string[]): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const proc = Bun.spawn(["bun", "run", SCRIPT, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  const exitCode = await proc.exited;
  return { stdout, stderr, exitCode };
}

function parseResult(stdout: string): Record<string, unknown> {
  const line = stdout.split("\n").find(l => l.startsWith("AGENTOS_RESULT "));
  if (!line) throw new Error(`No AGENTOS_RESULT line in stdout:\n${stdout}`);
  return JSON.parse(line.slice("AGENTOS_RESULT ".length));
}

function parseError(stderr: string): Record<string, unknown> {
  const line = stderr.split("\n").find(l => l.startsWith("AGENTOS_ERROR "));
  if (!line) throw new Error(`No AGENTOS_ERROR line in stderr:\n${stderr}`);
  return JSON.parse(line.slice("AGENTOS_ERROR ".length));
}

function countLines(text: string, prefix: string): number {
  return text.split("\n").filter(l => l.startsWith(prefix)).length;
}

// Write a temp file and return its path
function writeTmp(dir: string, filename: string, content: string): string {
  const p = path.join(dir, filename);
  fs.writeFileSync(p, content, "utf8");
  return p;
}

// ---- temp dir management ----
let tmpDir: string;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cpd-test-"));
});
afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ---- base fixtures ----
const taskPassContent = fs.readFileSync(path.join(FIXTURES_DIR, "task-pass.md"), "utf8");
const outcomePassContent = fs.readFileSync(path.join(FIXTURES_DIR, "outcome-pass.md"), "utf8");
const outcomeTracksContent = fs.readFileSync(path.join(FIXTURES_DIR, "outcome-tracks.md"), "utf8");

// ============================================================
// --version
// ============================================================

test("check-plan-doc: --version exits 0 with AGENTOS_RESULT", async () => {
  const { stdout, exitCode } = await run(["--version"]);
  expect(exitCode).toBe(0);
  const result = parseResult(stdout);
  expect(result.script).toBe("start-sprint/check-plan-doc");
  expect(result.version).toBe("1.0.0");
  // Exactly one AGENTOS_RESULT line
  expect(countLines(stdout, "AGENTOS_RESULT ")).toBe(1);
});

// ============================================================
// Happy paths
// ============================================================

test("check-plan-doc: task-mode happy path ok:true", async () => {
  const p = writeTmp(tmpDir, "plan.md", taskPassContent);
  const { stdout, exitCode } = await run(["--plan-doc", p]);
  expect(exitCode).toBe(0);
  const result = parseResult(stdout);
  expect(result.ok).toBe(true);
  expect(result.mode).toBe("task");
  expect(countLines(stdout, "AGENTOS_RESULT ")).toBe(1);
});

test("check-plan-doc: outcome-mode happy path ok:true", async () => {
  const p = writeTmp(tmpDir, "plan.md", outcomePassContent);
  const tp = writeTmp(tmpDir, "tracks.md", outcomeTracksContent);
  const { stdout, exitCode } = await run(["--plan-doc", p, "--tracks-path", tp]);
  expect(exitCode).toBe(0);
  const result = parseResult(stdout);
  expect(result.ok).toBe(true);
  expect(result.mode).toBe("outcome");
  expect(countLines(stdout, "AGENTOS_RESULT ")).toBe(1);
});

// ============================================================
// No exit 1 on any path
// ============================================================

test("check-plan-doc: never exits 1 (missing --plan-doc)", async () => {
  const { exitCode } = await run([]);
  expect(exitCode).not.toBe(1);
  expect(exitCode).toBe(2);
});

test("check-plan-doc: never exits 1 (file not found)", async () => {
  const { exitCode } = await run(["--plan-doc", "/nonexistent/path.md"]);
  expect(exitCode).not.toBe(1);
  expect(exitCode).toBe(3);
});

test("check-plan-doc: never exits 1 (no sentinel)", async () => {
  const p = writeTmp(tmpDir, "plan.md", "# No sentinel here\nSome content.\n");
  const { exitCode } = await run(["--plan-doc", p]);
  expect(exitCode).not.toBe(1);
  expect(exitCode).toBe(4);
});

// ============================================================
// AGENTOS_RESULT stdout shape
// ============================================================

test("check-plan-doc: stdout has exactly one AGENTOS_RESULT line on failure", async () => {
  const content = taskPassContent.replace(
    "| T1.1 | First task | technical | OPEN |",
    "| T1.1 | First task | technical | OPEN |\n| T1.2 | Missing stub | technical | OPEN |"
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const { stdout, exitCode } = await run(["--plan-doc", p]);
  expect(exitCode).toBe(0); // domain failure, not script error
  expect(countLines(stdout, "AGENTOS_RESULT ")).toBe(1);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
});

// ============================================================
// Exit codes 2, 3, 4
// ============================================================

test("check-plan-doc: exit 2 (E_USAGE) — missing --plan-doc", async () => {
  const { stderr, exitCode } = await run([]);
  expect(exitCode).toBe(2);
  const err = parseError(stderr);
  expect(err.code).toBe("E_USAGE");
});

test("check-plan-doc: exit 2 (E_USAGE) — unknown flag", async () => {
  const { stderr, exitCode } = await run(["--plan-doc", "x.md", "--unknown-flag"]);
  expect(exitCode).toBe(2);
  const err = parseError(stderr);
  expect(err.code).toBe("E_USAGE");
});

test("check-plan-doc: exit 3 (E_NOT_FOUND) — plan doc missing", async () => {
  const { stderr, exitCode } = await run(["--plan-doc", "/nonexistent/plan.md"]);
  expect(exitCode).toBe(3);
  const err = parseError(stderr);
  expect(err.code).toBe("E_NOT_FOUND");
});

test("check-plan-doc: exit 4 (E_PARSE) — sentinel missing", async () => {
  const p = writeTmp(tmpDir, "plan.md", "# No sentinel\nSome content without the sentinel marker.\n");
  const { stderr, exitCode } = await run(["--plan-doc", p]);
  expect(exitCode).toBe(4);
  const err = parseError(stderr);
  expect(err.code).toBe("E_PARSE");
});

test("check-plan-doc: exit 4 (E_PARSE) — sentinel duplicated", async () => {
  const sentinel = "<!-- ORCHESTRATOR SECTION END — do not edit above this line -->";
  const p = writeTmp(tmpDir, "plan.md",
    `# Plan\n${sentinel}\n## T1.1 — Task\n\n${sentinel}\n`
  );
  const { stderr, exitCode } = await run(["--plan-doc", p]);
  expect(exitCode).toBe(4);
  const err = parseError(stderr);
  expect(err.code).toBe("E_PARSE");
});

// ============================================================
// C1: track-sections
// ============================================================

test("check-plan-doc C1: fail — extra track in table, no stub", async () => {
  const content = taskPassContent.replace(
    "| T1.1 | First task | technical | OPEN |",
    "| T1.1 | First task | technical | OPEN |\n| T1.2 | Missing stub | technical | OPEN |"
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const { stdout, exitCode } = await run(["--plan-doc", p]);
  expect(exitCode).toBe(0);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "track-sections")).toBe(true);
});

test("check-plan-doc C1: fail — extra stub, not in table", async () => {
  const sentinel = "<!-- ORCHESTRATOR SECTION END — do not edit above this line -->";
  const content = taskPassContent.replace(
    sentinel + "\n\n## T1.1",
    sentinel + "\n\n## T1.9 — Extra stub\n\n**Owner:** technical\n**Status:** FILLED\n\n**Description:**\nExtra.\n\n**Scope:**\n1. Do it.\n\n**Key files:**\n- Edit: `extra.ts`\n\n**Verification criteria:**\n- Done.\n\n## T1.1"
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const { stdout } = await run(["--plan-doc", p]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "track-sections")).toBe(true);
});

// ============================================================
// C2: fill-complete
// ============================================================

test("check-plan-doc C2: fail — status STUB", async () => {
  const content = taskPassContent.replace("**Status:** FILLED", "**Status:** STUB");
  const p = writeTmp(tmpDir, "plan.md", content);
  const { stdout } = await run(["--plan-doc", p]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "fill-complete")).toBe(true);
});

test("check-plan-doc C2: fail — empty Description", async () => {
  const content = taskPassContent.replace(
    "**Description:**\nDoes something useful for the system.",
    "**Description:**\n\n**Scope:**\n1. Do the first thing."
  );
  // Also remove original Scope to avoid duplicate
  const p = writeTmp(tmpDir, "plan.md", content);
  const { stdout } = await run(["--plan-doc", p]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "fill-complete")).toBe(true);
});

// ============================================================
// C3: duplicate-key-files
// ============================================================

test("check-plan-doc C3: fail — same path in two stubs as write targets", async () => {
  const sentinel = "<!-- ORCHESTRATOR SECTION END — do not edit above this line -->";
  const content = `# Sprint Plan — S3

**Sprint ID:** S3
**Status:** DRAFT

## Sprint Objective
Test duplicate.

## Tracks

| Track ID | Description | Owner | Status |
|---|---|---|---|
| T3.1 | First | technical | OPEN |
| T3.2 | Second | technical | OPEN |

## Sprint Close Conditions
- Done.

${sentinel}

## T3.1 — First track

**Owner:** technical
**Status:** FILLED
<!-- PLANNING ONLY — fill Description, Scope, Key files, and Verification criteria; do NOT edit target files. Execution begins only after Tim approves at Step 1e. -->

**Description:**
Does something.

**Scope:**
1. Do it.

**Key files:**
- Edit: \`src/shared.ts\`

**Verification criteria:**
- Passes.

## T3.2 — Second track

**Owner:** technical
**Status:** FILLED
<!-- PLANNING ONLY — fill Description, Scope, Key files, and Verification criteria; do NOT edit target files. Execution begins only after Tim approves at Step 1e. -->

**Description:**
Does another thing.

**Scope:**
1. Do it.

**Key files:**
- Edit: \`src/shared.ts\`

**Verification criteria:**
- Passes.
`;
  const p = writeTmp(tmpDir, "plan.md", content);
  const { stdout } = await run(["--plan-doc", p]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "duplicate-key-files")).toBe(true);
});

test("check-plan-doc C3: pass — shared Read paths in nested Read-and-cite bullets (label inheritance)", async () => {
  // Stubs with the same path under "Read and cite, do not edit:" parent bullets
  // Children inherit the Read label → no C3 failure
  const sentinel = "<!-- ORCHESTRATOR SECTION END — do not edit above this line -->";
  const content = `# Sprint Plan — S4

**Sprint ID:** S4
**Status:** DRAFT

## Sprint Objective
Test nested reads.

## Tracks

| Track ID | Description | Owner | Status |
|---|---|---|---|
| T4.1 | First | technical | OPEN |
| T4.2 | Second | technical | OPEN |

## Sprint Close Conditions
- Done.

${sentinel}

## T4.1 — First track

**Owner:** technical
**Status:** FILLED
<!-- PLANNING ONLY — fill Description, Scope, Key files, and Verification criteria; do NOT edit target files. Execution begins only after Tim approves at Step 1e. -->

**Description:**
Does something.

**Scope:**
1. Do it.

**Key files:**
- Edit: \`src/file-a.ts\`
- Read and cite, do not edit:
  - \`docs/shared-spec.md\`

**Verification criteria:**
- Passes.

## T4.2 — Second track

**Owner:** technical
**Status:** FILLED
<!-- PLANNING ONLY — fill Description, Scope, Key files, and Verification criteria; do NOT edit target files. Execution begins only after Tim approves at Step 1e. -->

**Description:**
Does another thing.

**Scope:**
1. Do it.

**Key files:**
- Edit: \`src/file-b.ts\`
- Read and cite, do not edit:
  - \`docs/shared-spec.md\`

**Verification criteria:**
- Passes.
`;
  const p = writeTmp(tmpDir, "plan.md", content);
  const { stdout } = await run(["--plan-doc", p]);
  const result = parseResult(stdout);
  // shared path is under Read label → no C3 failure
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "duplicate-key-files")).toBe(false);
});

// ============================================================
// C4: unresolved-marker
// ============================================================

test("check-plan-doc C4: fail — unresolved tim: marker in stub", async () => {
  const content = taskPassContent.replace(
    "Does something useful for the system.",
    "Does something useful for the system.\n\ntim: needs clarification here."
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const { stdout } = await run(["--plan-doc", p]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "unresolved-marker")).toBe(true);
});

test("check-plan-doc C4: pass — backtick-quoted `tim:` not flagged", async () => {
  // Add a line with backtick-quoted `tim:` — should NOT be flagged
  const content = taskPassContent.replace(
    "Does something useful for the system.",
    "Does something useful for the system. Use the `tim:` marker to indicate decisions."
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const { stdout } = await run(["--plan-doc", p]);
  const result = parseResult(stdout);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "unresolved-marker")).toBe(false);
});

test("check-plan-doc C4: pass — resolved tim: marker (starts with **resolved)", async () => {
  const content = taskPassContent.replace(
    "Does something useful for the system.",
    "Does something useful for the system.\n\ntim: **resolved** — yes, do it this way."
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const { stdout } = await run(["--plan-doc", p]);
  const result = parseResult(stdout);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "unresolved-marker")).toBe(false);
});

// ============================================================
// C5: planning-mode
// ============================================================

test("check-plan-doc C5: fail — invalid Planning mode value", async () => {
  const content = taskPassContent.replace(
    "**Sprint ID:** S1\n**Status:**",
    "**Sprint ID:** S1\n**Planning mode:** invalid\n**Status:**"
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const { stdout } = await run(["--plan-doc", p]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "planning-mode")).toBe(true);
});

// ============================================================
// C6: scratch-block
// ============================================================

test("check-plan-doc C6: fail — TODO in stub", async () => {
  const content = taskPassContent.replace(
    "Does something useful for the system.",
    "Does something useful for the system. TODO: finish this."
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const { stdout } = await run(["--plan-doc", p]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "scratch-block")).toBe(true);
});

test("check-plan-doc C6: fail — TBD in stub", async () => {
  const content = taskPassContent.replace(
    "Does something useful for the system.",
    "Does something useful. TBD."
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const { stdout } = await run(["--plan-doc", p]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "scratch-block")).toBe(true);
});

test("check-plan-doc C6: fail — unfilled template token <N> in stub", async () => {
  const content = taskPassContent.replace(
    "Does something useful for the system.",
    "Does something for S<N> sprint docs."
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const { stdout } = await run(["--plan-doc", p]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "scratch-block")).toBe(true);
});

test("check-plan-doc C6: fail — HTML scratch comment in stub", async () => {
  const content = taskPassContent.replace(
    "Does something useful for the system.",
    "Does something useful.\n<!-- scratch: remove before merge -->"
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const { stdout } = await run(["--plan-doc", p]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "scratch-block")).toBe(true);
});

test("check-plan-doc C6: pass — PLANNING ONLY comment not flagged", async () => {
  // The task-pass.md fixture already has the PLANNING ONLY comment
  // Verify it does not produce a scratch-block failure
  const p = writeTmp(tmpDir, "plan.md", taskPassContent);
  const { stdout } = await run(["--plan-doc", p]);
  const result = parseResult(stdout);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "scratch-block")).toBe(false);
});

test("check-plan-doc C6: warn — leftover fill comment produces warning, ok:true", async () => {
  const content = taskPassContent.replace(
    "<!-- PLANNING ONLY — fill Description, Scope, Key files, and Verification criteria; do NOT edit target files. Execution begins only after Tim approves at Step 1e. -->",
    "<!-- PLANNING ONLY — fill Description, Scope, Key files, and Verification criteria; do NOT edit target files. Execution begins only after Tim approves at Step 1e. -->\n\n<!-- technical: fill this section after some prerequisite is DONE -->"
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const { stdout } = await run(["--plan-doc", p]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(true); // warnings don't set ok:false
  const warnings = result.warnings as Array<{ check: string }>;
  expect(warnings.some(w => w.check === "scratch-block")).toBe(true);
  expect(countLines(stdout, "PRECHECK:WARN")).toBeGreaterThan(0);
});

// ============================================================
// O1: no-top-tracks
// ============================================================

test("check-plan-doc O1: fail — ## Tracks heading above sentinel in outcome mode", async () => {
  const content = outcomePassContent.replace(
    "## Constraints",
    "## Tracks\n\nTracks are listed here.\n\n## Constraints"
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const tp = writeTmp(tmpDir, "tracks.md", outcomeTracksContent);
  const { stdout } = await run(["--plan-doc", p, "--tracks-path", tp]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "no-top-tracks")).toBe(true);
});

// ============================================================
// O2: outcome-fields
// ============================================================

test("check-plan-doc O2: fail — missing Outcome Statement", async () => {
  const content = outcomePassContent.replace(
    "## Outcome Statement\n\nPractitioners can plan sprints around measurable outcomes when using the tool, where before they could only track tasks.",
    ""
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const tp = writeTmp(tmpDir, "tracks.md", outcomeTracksContent);
  const { stdout } = await run(["--plan-doc", p, "--tracks-path", tp]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "outcome-fields")).toBe(true);
});

test("check-plan-doc O2: fail — missing Outcome Owner", async () => {
  const content = outcomePassContent.replace(
    "## Outcome Owner\n\nTim",
    ""
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const tp = writeTmp(tmpDir, "tracks.md", outcomeTracksContent);
  const { stdout } = await run(["--plan-doc", p, "--tracks-path", tp]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "outcome-fields")).toBe(true);
});

// ============================================================
// O3: dod-items
// ============================================================

test("check-plan-doc O3: fail — E item missing Form", async () => {
  const content = outcomePassContent.replace(
    "E1. Outcome planning mode is functional end-to-end.\nForm: A\nCheck: bun test --filter outcome-planning",
    "E1. Outcome planning mode is functional end-to-end.\nCheck: bun test --filter outcome-planning"
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const tp = writeTmp(tmpDir, "tracks.md", outcomeTracksContent);
  const { stdout } = await run(["--plan-doc", p, "--tracks-path", tp]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "dod-items")).toBe(true);
});

test("check-plan-doc O3: fail — missing Form C line", async () => {
  const content = outcomePassContent.replace(
    "Owner acceptance (Form C): Tim accepts the demonstrated evidence",
    ""
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const tp = writeTmp(tmpDir, "tracks.md", outcomeTracksContent);
  const { stdout } = await run(["--plan-doc", p, "--tracks-path", tp]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "dod-items")).toBe(true);
});

// ============================================================
// O4: appetite
// ============================================================

test("check-plan-doc O4: fail — track count exceeds appetite", async () => {
  // Appetite is 1, but tracks.md will have 2 tracks
  const twoTracksContent = outcomeTracksContent +
    "\n## Track T2.2: Second outcome track\n- **Owner:** technical\n- **Status:** OPEN\n- **Sprint:** S2\n- **Opened:** 2026-01-01\n- **Serves:** E1\n- **Depends on:** none\n- **Added:** mid-sprint\n";
  const p = writeTmp(tmpDir, "plan.md", outcomePassContent);
  const tp = writeTmp(tmpDir, "tracks.md", twoTracksContent);
  const { stdout } = await run(["--plan-doc", p, "--tracks-path", tp]);
  const result = parseResult(stdout);
  // Track count 2 > Appetite 1 → O4 fails
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "appetite")).toBe(true);
});

// ============================================================
// O5: serves-present
// ============================================================

test("check-plan-doc O5: fail — stub missing Serves line", async () => {
  const content = outcomePassContent.replace(
    "**Owner:** technical\n**Serves:** E1, E2\n**Status:** FILLED",
    "**Owner:** technical\n**Status:** FILLED"
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const tp = writeTmp(tmpDir, "tracks.md", outcomeTracksContent);
  const { stdout } = await run(["--plan-doc", p, "--tracks-path", tp]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "serves-present")).toBe(true);
});

test("check-plan-doc O5: fail — Serves token not in DoD", async () => {
  const content = outcomePassContent.replace(
    "**Serves:** E1, E2",
    "**Serves:** E1, E99"
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const tp = writeTmp(tmpDir, "tracks.md", outcomeTracksContent);
  const { stdout } = await run(["--plan-doc", p, "--tracks-path", tp]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "serves-present")).toBe(true);
});

// ============================================================
// O6: serves-coverage
// ============================================================

test("check-plan-doc O6: fail — E item not served by any track", async () => {
  // Add E3 to DoD but no track serves it
  const content = outcomePassContent.replace(
    "Owner acceptance (Form C): Tim accepts the demonstrated evidence",
    "E3. Additional evidence item.\nForm: A\nCheck: echo ok\n\nOwner acceptance (Form C): Tim accepts the demonstrated evidence"
  );
  const p = writeTmp(tmpDir, "plan.md", content);
  const tp = writeTmp(tmpDir, "tracks.md", outcomeTracksContent);
  const { stdout } = await run(["--plan-doc", p, "--tracks-path", tp]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "serves-coverage")).toBe(true);
});

// ============================================================
// O7: serves-consistency
// ============================================================

test("check-plan-doc O7: fail — stub Serves does not match tracks.md Serves", async () => {
  // Stub says E1, E2 but tracks.md says E1 only
  const mismatchedTracks = outcomeTracksContent.replace(
    "- **Serves:** E1, E2",
    "- **Serves:** E1"
  );
  const p = writeTmp(tmpDir, "plan.md", outcomePassContent);
  const tp = writeTmp(tmpDir, "tracks.md", mismatchedTracks);
  const { stdout } = await run(["--plan-doc", p, "--tracks-path", tp]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "serves-consistency")).toBe(true);
});

// ============================================================
// Outcome mode: exit 2 when --tracks-path missing
// ============================================================

test("check-plan-doc: exit 2 (E_USAGE) — outcome mode without --tracks-path", async () => {
  const p = writeTmp(tmpDir, "plan.md", outcomePassContent);
  const { stderr, exitCode } = await run(["--plan-doc", p]);
  expect(exitCode).toBe(2);
  const err = parseError(stderr);
  expect(err.code).toBe("E_USAGE");
});

// ============================================================
// AGENTOS_ERROR has code, message, hint
// ============================================================

test("check-plan-doc: AGENTOS_ERROR line has code, message, hint", async () => {
  const { stderr, exitCode } = await run([]);
  expect(exitCode).toBe(2);
  const err = parseError(stderr);
  expect(typeof err.code).toBe("string");
  expect(typeof err.message).toBe("string");
  expect(typeof err.hint).toBe("string");
  expect(countLines(stderr, "AGENTOS_ERROR ")).toBe(1);
});

// ============================================================
// C1 outcome mode — IDs from tracks.md
// ============================================================

test("check-plan-doc C1 (outcome mode): fail — stub not in tracks.md", async () => {
  // Plan has T2.1 stub, tracks.md only has T2.2
  const wrongTracks = outcomeTracksContent.replace(
    "## Track T2.1:",
    "## Track T2.2:"
  );
  const p = writeTmp(tmpDir, "plan.md", outcomePassContent);
  const tp = writeTmp(tmpDir, "tracks.md", wrongTracks);
  const { stdout } = await run(["--plan-doc", p, "--tracks-path", tp]);
  const result = parseResult(stdout);
  expect(result.ok).toBe(false);
  const failures = result.failures as Array<{ check: string }>;
  expect(failures.some(f => f.check === "track-sections")).toBe(true);
});
