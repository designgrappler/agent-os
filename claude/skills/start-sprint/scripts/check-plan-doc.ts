#!/usr/bin/env bun
// check-plan-doc.ts
//
// == Contract ==
//
// Invocation:
//   "${CLAUDE_SKILL_DIR}/scripts/check-plan-doc.ts" \
//     --plan-doc <abs-path> \
//     [--tracks-path <abs-path>] \
//     [--owner-marker <name>]
//   "${CLAUDE_SKILL_DIR}/scripts/check-plan-doc.ts" --version
//
// Flags:
//   --plan-doc      Required. Absolute path to the plan doc .md file.
//   --tracks-path   Required in outcome mode; ignored in task mode.
//   --owner-marker  Default: "tim". Marker name checked by C4.
//   --version       Print version JSON and exit 0.
//
// Exit codes:
//   0   Script ran. ok:true = all checks pass; ok:false = at least one failed.
//   2   E_USAGE   Missing --plan-doc, unknown flag, or outcome mode without --tracks-path.
//   3   E_NOT_FOUND  Plan doc or tracks file not found.
//   4   E_PARSE   File unreadable, sentinel missing, or sentinel appears more than once.
//   10  E_INTERNAL  Uncaught exception.
//   The script never exits 1.
//
// Stdout:
//   PRECHECK:FAIL <check-id> <location> — <message>  (one per failure)
//   PRECHECK:WARN <check-id> <location> — <message>  (one per warning)
//   AGENTOS_RESULT {"ok":bool,"mode":"task"|"outcome","failures":[...],"warnings":[...],"checksRun":[...]}
//
// Check IDs (C1–C6 always; O1–O7 only when mode is outcome):
//   C1 track-sections      Track ID set equals stub heading ID set.
//   C2 fill-complete       Every stub has FILLED status and all required fields non-empty.
//   C3 duplicate-key-files No backticked path appears as write target in Key files of 2+ stubs.
//   C4 unresolved-marker   <marker>: lines outside code must be resolved.
//   C5 planning-mode       If Planning mode: present, value must be "outcome" or "task".
//   C6 scratch-block       No scratch tokens inside stubs (outside code).
//   O1 no-top-tracks       No ## Tracks or ## Sequencing heading above sentinel in outcome mode.
//   O2 outcome-fields      Outcome Statement, Outcome Owner, DoD exist above sentinel with content.
//   O3 dod-items           DoD E<n> items have Form A/B + Check; exactly one Form C line.
//   O4 appetite            Appetite is positive int; non-maintenance track count ≤ N.
//   O5 serves-present      Every stub has non-empty valid Serves field.
//   O6 serves-coverage     Every E<n> served by at least one non-DROPPED track.
//   O7 serves-consistency  Stub Serves equals tracks.md entry Serves.
//
// Write targets: none (read-only).
// Cite: docs/context/plan-doc-format.md

import * as fs from "node:fs";

export const SCRIPT_VERSION = "1.0.0";
const SCRIPT_NAME = "start-sprint/check-plan-doc";

// ---- arg parsing ----

const args = Bun.argv.slice(2);

function getArg(name: string): string | undefined {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === `--${name}` && i + 1 < args.length) return args[i + 1];
    if (args[i].startsWith(`--${name}=`)) return args[i].slice(`--${name}=`.length);
  }
  return undefined;
}

function hasFlag(name: string): boolean {
  return args.includes(`--${name}`);
}

// ---- version flag ----

if (hasFlag("version")) {
  process.stdout.write(
    `AGENTOS_RESULT ${JSON.stringify({ script: SCRIPT_NAME, version: SCRIPT_VERSION })}\n`
  );
  process.exit(0);
}

// ---- error helpers ----

function fail(code: string, message: string, hint: string, detail: Record<string, unknown> = {}): never {
  process.stderr.write(
    `AGENTOS_ERROR ${JSON.stringify({
      script: SCRIPT_NAME,
      version: SCRIPT_VERSION,
      code,
      message,
      hint,
      detail,
    })}\n`
  );
  const exitCode = code === "E_USAGE" ? 2 : code === "E_NOT_FOUND" ? 3 : code === "E_PARSE" ? 4 : 10;
  process.exit(exitCode);
}

// ---- uncaught exception guard (never exit 1) ----

process.on("uncaughtException", (err) => {
  process.stderr.write(
    `AGENTOS_ERROR ${JSON.stringify({
      script: SCRIPT_NAME,
      version: SCRIPT_VERSION,
      code: "E_INTERNAL",
      message: `Unexpected internal error: ${err instanceof Error ? err.message : String(err)}`,
      hint: "This is a bug in the script. Report it.",
      detail: { stack: err instanceof Error ? err.stack : undefined },
    })}\n`
  );
  process.exit(10);
});

// ---- validate args ----

const planDocPath = getArg("plan-doc");
const tracksArg = getArg("tracks-path");
const ownerMarker = getArg("owner-marker") ?? "tim";

if (!planDocPath) {
  fail("E_USAGE", "--plan-doc is required", "Pass the absolute path to the plan doc .md file.");
}

const knownArgs = new Set(["plan-doc", "tracks-path", "owner-marker", "version"]);
for (const arg of args) {
  if (arg.startsWith("--")) {
    const name = arg.slice(2).split("=")[0];
    if (!knownArgs.has(name)) {
      fail("E_USAGE", `Unknown flag: --${name}`, "Known flags: --plan-doc, --tracks-path, --owner-marker, --version");
    }
  }
}

// ---- read plan doc ----

if (!fs.existsSync(planDocPath)) {
  fail("E_NOT_FOUND", `Plan doc not found: ${planDocPath}`, "Verify the path to the plan doc.");
}

let planDocContent: string;
try {
  planDocContent = fs.readFileSync(planDocPath, "utf8");
} catch (err) {
  fail("E_PARSE", `Cannot read plan doc: ${planDocPath}`, "Check file permissions.", { error: String(err) });
}

planDocContent = planDocContent.replace(/\r\n/g, "\n");
const planLines = planDocContent.split("\n");

// ---- sentinel ----

const SENTINEL = "<!-- ORCHESTRATOR SECTION END — do not edit above this line -->";

const sentinelIndices: number[] = [];
for (let i = 0; i < planLines.length; i++) {
  if (planLines[i].trim() === SENTINEL) sentinelIndices.push(i);
}

if (sentinelIndices.length === 0) {
  fail("E_PARSE", "Sentinel line not found in plan doc", "The plan doc must contain the sentinel comment exactly once.");
}
if (sentinelIndices.length > 1) {
  fail("E_PARSE", `Sentinel appears ${sentinelIndices.length} times in plan doc`, "The sentinel must appear exactly once.");
}

const sentinelIdx = sentinelIndices[0];
const topLines = planLines.slice(0, sentinelIdx);
const stubSectionLines = planLines.slice(sentinelIdx + 1);

// ---- mode detection (header block = lines before first ## heading) ----

const firstH2Idx = topLines.findIndex(l => l.startsWith("## "));
const headerEnd = firstH2Idx >= 0 ? firstH2Idx : topLines.length;
const headerBlock = topLines.slice(0, headerEnd);

let detectedModeValue: string | undefined;
for (const line of headerBlock) {
  const m = line.match(/^\*\*Planning mode:\*\*\s+(\S+)/);
  if (m) {
    detectedModeValue = m[1];
    break;
  }
}

const mode: "task" | "outcome" =
  detectedModeValue === "outcome" ? "outcome" : "task";
const modeIsInvalid =
  detectedModeValue !== undefined &&
  detectedModeValue !== "outcome" &&
  detectedModeValue !== "task";

// ---- sprint ID ----

let sprintId: string | undefined;
for (const line of topLines) {
  const m = line.match(/^\*\*Sprint ID:\*\*\s+(S\d+)/);
  if (m) { sprintId = m[1]; break; }
}

// ---- tracks file (outcome mode) ----

let tracksContent: string | undefined;
if (mode === "outcome") {
  if (!tracksArg) {
    fail("E_USAGE", "--tracks-path is required in outcome mode", "Pass the path to tracks.md when Planning mode: outcome.");
  }
  if (!fs.existsSync(tracksArg)) {
    fail("E_NOT_FOUND", `Tracks file not found: ${tracksArg}`, "Verify the path to tracks.md.");
  }
  try {
    tracksContent = fs.readFileSync(tracksArg, "utf8").replace(/\r\n/g, "\n");
  } catch (err) {
    fail("E_PARSE", `Cannot read tracks file: ${tracksArg}`, "Check file permissions.", { error: String(err) });
  }
}

// ---- code stripping ----

function stripCodeFromLine(line: string): string {
  // Strip multi-backtick spans (2+) first so single backticks inside them are handled
  let s = line.replace(/(`{2,})(.*?)\1/g, (m) => " ".repeat(m.length));
  // Then strip single-backtick spans
  s = s.replace(/`[^`\n]+`/g, (m) => " ".repeat(m.length));
  return s;
}

function stripCode(text: string): string {
  const lines = text.split("\n");
  let inFence = false;
  let fenceStr = "";
  const result = lines.map(line => {
    if (!inFence) {
      const fenceMatch = line.match(/^(`{3,})/);
      if (fenceMatch) {
        inFence = true;
        fenceStr = fenceMatch[1];
        return " ".repeat(line.length);
      }
      return stripCodeFromLine(line);
    } else {
      if (line.trimStart().startsWith(fenceStr)) {
        inFence = false;
        fenceStr = "";
      }
      return " ".repeat(line.length);
    }
  });
  return result.join("\n");
}

// ---- parse stubs ----

interface Stub {
  id: string;
  startLineGlobal: number; // 1-based index in planLines
  contentLines: string[];  // raw lines from the stub heading onward
  status: string;
}

const stubs: Stub[] = [];
{
  let current: Stub | null = null;
  for (let i = 0; i < stubSectionLines.length; i++) {
    const line = stubSectionLines[i];
    const globalLine = sentinelIdx + 1 + i + 1; // 1-based
    const m = line.match(/^## (T\d+\.\d+) — /);
    if (m) {
      if (current) stubs.push(current);
      current = { id: m[1], startLineGlobal: globalLine, contentLines: [line], status: "" };
    } else if (current) {
      current.contentLines.push(line);
    }
  }
  if (current) stubs.push(current);
}

for (const stub of stubs) {
  for (const line of stub.contentLines) {
    const m = line.match(/^\*\*Status:\*\*\s+(.+)$/);
    if (m) { stub.status = m[1].trim(); break; }
  }
}

// ---- output tracking ----

interface Finding {
  check: string;
  location: string;
  message: string;
}

const failures: Finding[] = [];
const warnings: Finding[] = [];
const checksRun: string[] = [];

function emitFail(check: string, location: string, message: string): void {
  process.stdout.write(`PRECHECK:FAIL ${check} ${location} — ${message}\n`);
  failures.push({ check, location, message });
}

function emitWarn(check: string, location: string, message: string): void {
  process.stdout.write(`PRECHECK:WARN ${check} ${location} — ${message}\n`);
  warnings.push({ check, location, message });
}

// ========== HELPERS ==========

// Extract lines from the **Key files:** section of a stub
function extractKeyFilesLines(lines: string[]): string[] {
  let inKF = false;
  const result: string[] = [];
  for (const line of lines) {
    if (/^\*\*Key files:\*\*/.test(line)) { inKF = true; continue; }
    if (inKF) {
      if (/^\*\*[A-Za-z]/.test(line) || /^## /.test(line)) break;
      if (/^\s*-/.test(line)) result.push(line);
    }
  }
  return result;
}

// From Key files lines, extract backtick-wrapped file paths that are write targets
// (not under a Read-prefixed label, not shared-annotated, with label inheritance)
function extractWritePaths(keyFilesLines: string[]): string[] {
  const paths: string[] = [];
  const labelStack: Array<{ indent: number; label: string }> = [];

  for (const line of keyFilesLines) {
    const indentMatch = line.match(/^(\s*)-\s*([\s\S]*)/);
    if (!indentMatch) continue;
    const indent = indentMatch[1].length;
    const content = indentMatch[2];

    // Pop stack entries at same or deeper indentation
    while (labelStack.length > 0 && labelStack[labelStack.length - 1].indent >= indent) {
      labelStack.pop();
    }

    // Determine own label: text before first ':' that appears before first backtick
    let ownLabel = "";
    const firstBt = content.indexOf("`");
    const firstColon = content.indexOf(":");
    if (firstColon > 0 && (firstBt < 0 || firstColon < firstBt)) {
      ownLabel = content.slice(0, firstColon).trim();
    }

    if (ownLabel) labelStack.push({ indent, label: ownLabel });

    const effectiveLabel = ownLabel || (labelStack.length > 0 ? labelStack[labelStack.length - 1].label : "");

    // Skip Read targets
    if (effectiveLabel.toLowerCase().startsWith("read")) continue;

    // Skip lines with (shared with T<x>) annotation
    if (/\(shared with T[\d.]+\)/.test(content)) continue;

    // Extract backtick-wrapped paths
    const matches = content.match(/`([^`]+)`/g) ?? [];
    for (const m of matches) {
      paths.push(m.slice(1, -1));
    }
  }

  return paths;
}

// Parse track IDs from tracks.md filtered by sprintId (outcome mode C1)
function getTrackIdsFromTracksFile(content: string, sid: string | undefined): string[] {
  if (!sid) return [];
  const lines = content.split("\n");
  const ids: string[] = [];
  let curId: string | undefined;
  let curLines: string[] = [];

  function flush() {
    if (!curId) return;
    const hasMatch = curLines.some(l => {
      const m = l.match(/\*\*Sprint:\*\*\s+(\S+)/);
      return m && m[1] === sid;
    });
    if (hasMatch) ids.push(curId);
  }

  for (const line of lines) {
    const hm = line.match(/^## Track (T[\d.]+):/);
    if (hm) {
      flush();
      curId = hm[1];
      curLines = [line];
    } else if (curId) {
      if (/^## /.test(line)) {
        flush();
        curId = undefined;
        curLines = [];
      } else {
        curLines.push(line);
      }
    }
  }
  flush();
  return ids;
}

interface TrackEntry {
  id: string;
  serves: string[];
  isDropped: boolean;
  isMaintenanceOnly: boolean;
}

// Parse sprint track entries from tracks.md
function parseSprintTracks(content: string, sid: string | undefined): TrackEntry[] {
  if (!sid) return [];
  const lines = content.split("\n");
  const tracks: TrackEntry[] = [];
  let curId: string | undefined;
  let curLines: string[] = [];

  function flush() {
    if (!curId) return;
    const sprintLine = curLines.find(l => /\*\*Sprint:\*\*/.test(l));
    if (!sprintLine) return;
    const sm = sprintLine.match(/\*\*Sprint:\*\*\s+(\S+)/);
    if (!sm || sm[1] !== sid) return;

    const servesLine = curLines.find(l => /\*\*Serves:\*\*/.test(l));
    let serves: string[] = [];
    if (servesLine) {
      const val = servesLine.replace(/^.*\*\*Serves:\*\*\s*/, "").trim();
      serves = val.split(",").map(t => t.trim()).filter(Boolean);
    }

    let isDropped = false;
    for (const l of curLines) {
      if (/\*\*Status:\*\*\s+DROPPED/.test(l)) { isDropped = true; break; }
    }

    const isMaintenanceOnly = serves.length > 0 && serves.every(s => s === "maintenance");
    tracks.push({ id: curId, serves, isDropped, isMaintenanceOnly });
  }

  for (const line of lines) {
    const hm = line.match(/^## Track (T[\d.]+):/);
    if (hm) {
      flush();
      curId = hm[1];
      curLines = [line];
    } else if (curId) {
      if (/^## /.test(line)) {
        flush();
        curId = undefined;
        curLines = [];
      } else {
        curLines.push(line);
      }
    }
  }
  flush();
  return tracks;
}

interface DoDItem {
  id: string;
  form: string;
  check: string;
}

interface DoDResult {
  found: boolean;
  items: DoDItem[];
  formCCount: number;
}

// Parse Definition of Done items from topLines
function parseDoDItems(lines: string[]): DoDResult {
  const dodIdx = lines.findIndex(l =>
    /^## (Definition of Done|Evidence of Outcome)/i.test(l) ||
    /^\*\*(Definition of Done|Evidence of Outcome)/i.test(l.trim())
  );
  if (dodIdx < 0) return { found: false, items: [], formCCount: 0 };

  const items: DoDItem[] = [];
  let formCCount = 0;
  let cur: { id: string; form: string; check: string } | null = null;

  function flushItem() {
    if (cur) { items.push({ ...cur }); cur = null; }
  }

  for (let i = dodIdx + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (/^## /.test(line)) break;
    // Stop at non-DoD ** field (like **Appetite:**)
    if (/^\*\*[A-Z]/.test(line) && !/^\*\*(Definition of Done|Evidence of Outcome)/.test(line)) break;

    const eMatch = line.match(/^(E\d+)\.\s/);
    if (eMatch) { flushItem(); cur = { id: eMatch[1], form: "", check: "" }; continue; }

    if (/^Form:\s+(A|B)/i.test(line) && cur) {
      const fm = line.match(/^Form:\s+(A|B)/i);
      if (fm) cur.form = fm[1].toUpperCase();
      continue;
    }

    if (/^Check:\s+/i.test(line) && cur) {
      const cm = line.match(/^Check:\s+(.+)/i);
      if (cm) cur.check = cm[1].trim();
      continue;
    }

    if (/^Owner acceptance \(Form C\)/i.test(line)) {
      formCCount++;
      flushItem();
      continue;
    }
  }
  flushItem();
  return { found: true, items, formCCount };
}

function getDoDIds(lines: string[]): Set<string> {
  return new Set(parseDoDItems(lines).items.map(i => i.id));
}

interface AppetiteResult {
  found: boolean;
  n: number;
  raw: string;
  maintenanceCap?: number;
  maintenanceRaw?: string;
}

function parseAppetite(lines: string[]): AppetiteResult {
  for (const line of lines) {
    const m = line.match(/\*\*Appetite:\*\*\s+(\d+)\s+outcome\s+tracks?/i);
    if (m) {
      const n = parseInt(m[1], 10);
      let maintenanceCap: number | undefined;
      let maintenanceRaw: string | undefined;
      // Check same line for Maintenance Lane cap (unlikely but possible)
      const ml = line.match(/at most\s+(\d+)\s+tracks/i);
      if (ml) { maintenanceCap = parseInt(ml[1], 10); maintenanceRaw = ml[1]; }
      return { found: true, n, raw: m[1], maintenanceCap, maintenanceRaw };
    }
  }
  // Also check standalone line like "1 outcome track"
  for (const line of lines) {
    const m = line.match(/^(\d+)\s+outcome\s+tracks?\s*$/i);
    if (m) return { found: true, n: parseInt(m[1], 10), raw: m[1] };
  }

  // Look for Maintenance Lane cap separately
  let maintenanceCap: number | undefined;
  let maintenanceRaw: string | undefined;
  for (const line of lines) {
    const ml = line.match(/\*\*Maintenance Lane[^:]*:\*\*.*at most\s+(\d+)\s+tracks/i);
    if (ml) { maintenanceCap = parseInt(ml[1], 10); maintenanceRaw = ml[1]; break; }
  }

  return { found: false, n: 0, raw: "", maintenanceCap, maintenanceRaw };
}

// Check if a stub field has non-empty content
function hasFieldContent(lines: string[], fieldIdx: number): boolean {
  for (let i = fieldIdx + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    if (/^\*\*[A-Za-z]/.test(l.trim())) return false;
    if (/^## /.test(l.trim())) return false;
    return true;
  }
  return false;
}

// ========== C5: planning-mode (run first; O-checks depend on valid mode) ==========

checksRun.push("C5");
if (modeIsInvalid) {
  emitFail("planning-mode", "top", `Invalid Planning mode value: "${detectedModeValue}". Must be "outcome" or "task".`);
}

// ========== C1: track-sections ==========

checksRun.push("C1");
{
  const stubIds = stubs.map(s => s.id);

  // Report duplicate stub IDs
  const stubIdCount = new Map<string, number>();
  for (const id of stubIds) stubIdCount.set(id, (stubIdCount.get(id) ?? 0) + 1);
  for (const [id, count] of stubIdCount) {
    if (count > 1) emitFail("track-sections", id, `Stub ID ${id} appears ${count} times in plan doc`);
  }

  let tableIds: string[] = [];

  if (mode === "task") {
    // Find ## Tracks heading and extract table IDs from first column
    const tracksIdx = topLines.findIndex(l => /^## Tracks\s*$/.test(l));
    if (tracksIdx >= 0) {
      let headerSeen = false;
      let sepSeen = false;
      for (let i = tracksIdx + 1; i < topLines.length; i++) {
        const l = topLines[i];
        if (!l.trim().startsWith("|")) {
          if (l.trim().startsWith("## ")) break; // next heading ends the table
          continue; // skip blank lines and non-table content
        }
        // Separator row
        if (l.includes("---")) {
          if (!headerSeen) { headerSeen = true; continue; }
          sepSeen = true;
          continue;
        }
        if (!headerSeen) { headerSeen = true; continue; }
        if (!sepSeen) { sepSeen = true; continue; }
        // Data row
        const cols = l.split("|").filter((_, ci, arr) => ci > 0 && ci < arr.length - 1);
        if (cols.length > 0) {
          const id = cols[0].trim();
          if (/^T\d+\.\d+$/.test(id)) tableIds.push(id);
        }
      }
    }
  } else {
    // Outcome mode: IDs from tracks.md filtered by sprint
    tableIds = getTrackIdsFromTracksFile(tracksContent!, sprintId);
  }

  const stubIdSet = new Set(stubIds);
  const tableIdSet = new Set(tableIds);

  for (const id of tableIdSet) {
    if (!stubIdSet.has(id)) {
      emitFail("track-sections", id, `Track ${id} has an entry in the table/tracks.md but no stub in plan doc`);
    }
  }
  for (const id of stubIdSet) {
    if (!tableIdSet.has(id)) {
      emitFail("track-sections", id, `Stub ${id} exists in plan doc but has no entry in the table/tracks.md`);
    }
  }
}

// ========== C2: fill-complete ==========

checksRun.push("C2");
{
  const requiredFields = ["Description", "Scope", "Key files", "Verification criteria"];

  for (const stub of stubs) {
    if (stub.status !== "FILLED") {
      emitFail("fill-complete", stub.id, `Status is "${stub.status || "(missing)"}", expected "FILLED"`);
    }

    const lines = stub.contentLines;
    for (const field of requiredFields) {
      const pattern = new RegExp(`^\\*\\*${field}:\\*\\*`, "i");
      const fi = lines.findIndex(l => pattern.test(l.trim()));
      if (fi < 0) {
        emitFail("fill-complete", stub.id, `Missing required field: **${field}:**`);
        continue;
      }
      if (!hasFieldContent(lines, fi)) {
        emitFail("fill-complete", stub.id, `Field **${field}:** has no content`);
      }
    }
  }
}

// ========== C3: duplicate-key-files ==========

checksRun.push("C3");
{
  const pathToStubs = new Map<string, string[]>();

  for (const stub of stubs) {
    const kfLines = extractKeyFilesLines(stub.contentLines);
    const writePaths = extractWritePaths(kfLines);
    for (const p of writePaths) {
      const list = pathToStubs.get(p) ?? [];
      list.push(stub.id);
      pathToStubs.set(p, list);
    }
  }

  for (const [p, ids] of pathToStubs) {
    const uniq = [...new Set(ids)];
    if (uniq.length > 1) {
      emitFail("duplicate-key-files", uniq[0], `Path \`${p}\` appears as write target in stubs: ${uniq.join(", ")}`);
    }
  }
}

// ========== C4: unresolved-marker ==========

checksRun.push("C4");
{
  const stripped = stripCode(planDocContent).split("\n");
  const markerRe = new RegExp(`\\b${ownerMarker}:`);

  for (let i = 0; i < stripped.length; i++) {
    const line = stripped[i];
    if (!markerRe.test(line)) continue;

    // Find marker position in stripped line
    const markerMatch = line.match(new RegExp(`\\b${ownerMarker}:`));
    if (!markerMatch || markerMatch.index === undefined) continue;
    const afterColon = line.slice(markerMatch.index + ownerMarker.length + 1).trim();

    if (afterColon.toLowerCase().startsWith("**resolved")) continue;

    // Check next non-blank line starts with //
    let next = i + 1;
    while (next < stripped.length && stripped[next].trim() === "") next++;
    if (next < stripped.length && stripped[next].trimStart().startsWith("//")) continue;

    emitFail("unresolved-marker", `L${i + 1}`, `Unresolved ${ownerMarker}: marker: ${planLines[i].trim().slice(0, 80)}`);
  }
}

// ========== C6: scratch-block ==========

checksRun.push("C6");
{
  const scratchWords = [/\bTODO\b/, /\bTBD\b/, /\bFIXME\b/, /\bXXX\b/];
  const scratchCommentRe = /<!--\s*(scratch|draft|notes|wip)/i;
  const templateTokens = ["<Track Description>", "<role-key>", "<precondition>", "<N>"];
  const planningOnlyRe = /<!--\s*PLANNING ONLY/;
  const criticFindingsRe = /^>\s*\*\*Critic findings/;
  const fillCommentRe = /<!--\s*[\w-]+:\s*fill this section after/i;

  for (const stub of stubs) {
    const lines = stub.contentLines;
    const stubText = lines.join("\n");
    const stripped = stripCode(stubText).split("\n");
    let inCriticBlock = false;

    for (let i = 0; i < lines.length; i++) {
      const origLine = lines[i];
      const strLine = stripped[i] ?? "";
      const lineNum = stub.startLineGlobal + i;

      // Handle Critic findings blockquote exclusion
      if (criticFindingsRe.test(origLine)) { inCriticBlock = true; }
      if (inCriticBlock) {
        if (!origLine.startsWith(">")) { inCriticBlock = false; }
        else { continue; }
      }

      // Skip PLANNING ONLY comment
      if (planningOnlyRe.test(origLine)) continue;

      // Fill comment — warn only
      if (fillCommentRe.test(origLine)) {
        emitWarn("scratch-block", stub.id, `Leftover fill comment at L${lineNum}: ${origLine.trim().slice(0, 80)}`);
        continue;
      }

      // Scratch word tokens (uppercase only)
      for (const re of scratchWords) {
        if (re.test(strLine)) {
          emitFail("scratch-block", stub.id, `Scratch token at L${lineNum}: ${origLine.trim().slice(0, 80)}`);
        }
      }

      // HTML scratch comment
      if (scratchCommentRe.test(strLine)) {
        emitFail("scratch-block", stub.id, `HTML scratch comment at L${lineNum}: ${origLine.trim().slice(0, 60)}`);
      }

      // Unfilled template tokens
      for (const tok of templateTokens) {
        if (strLine.includes(tok)) {
          emitFail("scratch-block", stub.id, `Unfilled template token ${tok} at L${lineNum}`);
        }
      }
    }
  }
}

// ========== OUTCOME CHECKS (mode === "outcome" && !modeIsInvalid) ==========

if (mode === "outcome" && !modeIsInvalid) {
  const sprintTracks = parseSprintTracks(tracksContent!, sprintId);

  // ---- O1: no-top-tracks ----
  checksRun.push("O1");
  {
    const hasTracksH = topLines.some(l => /^## Tracks\s*$/.test(l));
    const hasSeqH = topLines.some(l => /^## Sequencing\s*$/.test(l));
    if (hasTracksH) emitFail("no-top-tracks", "top", "## Tracks section found above sentinel in outcome mode");
    if (hasSeqH) emitFail("no-top-tracks", "top", "## Sequencing section found above sentinel in outcome mode");
  }

  // ---- O2: outcome-fields ----
  checksRun.push("O2");
  {
    const topText = topLines.join("\n");

    function checkField(
      name: string,
      headingRe: RegExp,
      inlineRe: RegExp
    ): void {
      const hIdx = topLines.findIndex(l => headingRe.test(l));
      const inlineMatch = topLines.find(l => inlineRe.test(l));

      if (hIdx < 0 && !inlineMatch) {
        emitFail("outcome-fields", "top", `Missing ${name} above sentinel`);
        return;
      }

      const idx = hIdx >= 0 ? hIdx : topLines.findIndex(l => inlineRe.test(l));
      if (!hasFieldContent(topLines, idx)) {
        // For inline fields like **Outcome Owner:** Tim, check if value is on same line
        const sameLine = topLines[idx]?.match(inlineRe)?.[0];
        const inlineVal = topLines[idx]?.replace(inlineRe, "").trim();
        if (!inlineVal) {
          emitFail("outcome-fields", "top", `${name} is empty`);
        }
      }
    }

    checkField(
      "Outcome Statement",
      /^## Outcome Statement/,
      /^\*\*Outcome Statement:\*\*/
    );
    checkField(
      "Outcome Owner",
      /^## Outcome Owner/,
      /^\*\*Outcome Owner:\*\*/
    );

    // DoD: check for heading or bold field
    const dodIdx = topLines.findIndex(l =>
      /^## (Definition of Done|Evidence of Outcome)/i.test(l) ||
      /^\*\*(Definition of Done|Evidence of Outcome)/i.test(l.trim())
    );
    if (dodIdx < 0) {
      emitFail("outcome-fields", "top", "Missing Definition of Done (DoD) above sentinel");
    } else if (!hasFieldContent(topLines, dodIdx)) {
      emitFail("outcome-fields", "top", "Definition of Done (DoD) is empty");
    }
  }

  // ---- O3: dod-items ----
  checksRun.push("O3");
  {
    const dod = parseDoDItems(topLines);
    if (!dod.found) {
      emitFail("dod-items", "top", "Definition of Done section not found");
    } else {
      if (dod.items.length === 0) {
        emitFail("dod-items", "top", "Definition of Done has no E<n> items");
      }

      const seenIds = new Set<string>();
      for (const item of dod.items) {
        if (seenIds.has(item.id)) {
          emitFail("dod-items", "top", `Duplicate DoD item ID: ${item.id}`);
        }
        seenIds.add(item.id);
        if (!item.form) {
          emitFail("dod-items", "top", `DoD item ${item.id} missing Form: A or Form: B`);
        }
        if (!item.check) {
          emitFail("dod-items", "top", `DoD item ${item.id} missing Check: line`);
        }
      }

      if (dod.formCCount === 0) {
        emitFail("dod-items", "top", "DoD missing \"Owner acceptance (Form C)\" line");
      } else if (dod.formCCount > 1) {
        emitFail("dod-items", "top", `DoD has ${dod.formCCount} "Owner acceptance (Form C)" lines; expected exactly 1`);
      }
    }
  }

  // ---- O4: appetite ----
  checksRun.push("O4");
  {
    const app = parseAppetite(topLines);
    if (!app.found) {
      emitFail("appetite", "top", "Appetite field not found above sentinel");
    } else if (app.n <= 0) {
      emitFail("appetite", "top", `Appetite must be a positive integer (got "${app.raw}")`);
    } else {
      const outcomeTracks = sprintTracks.filter(t => !t.isMaintenanceOnly);
      if (outcomeTracks.length > app.n) {
        emitFail("appetite", "top", `Outcome track count (${outcomeTracks.length}) exceeds Appetite (${app.n})`);
      }
    }

    if (app.maintenanceCap !== undefined) {
      if (app.maintenanceCap <= 0) {
        emitFail("appetite", "top", `Maintenance Lane cap must be a positive integer (got "${app.maintenanceRaw}")`);
      } else {
        const maintTracks = sprintTracks.filter(t => t.isMaintenanceOnly);
        if (maintTracks.length > app.maintenanceCap) {
          emitFail("appetite", "top", `Maintenance track count (${maintTracks.length}) exceeds cap (${app.maintenanceCap})`);
        }
      }
    }
  }

  // ---- O5: serves-present ----
  checksRun.push("O5");
  {
    const dodIds = getDoDIds(topLines);

    for (const stub of stubs) {
      const servesLine = stub.contentLines.find(l => /^\*\*Serves:\*\*/.test(l.trim()));
      if (!servesLine) {
        emitFail("serves-present", stub.id, `Stub ${stub.id} missing **Serves:** line`);
        continue;
      }
      const servesVal = servesLine.replace(/^.*\*\*Serves:\*\*\s*/, "").trim();
      if (!servesVal) {
        emitFail("serves-present", stub.id, `Stub ${stub.id} has empty **Serves:** field`);
        continue;
      }
      const tokens = servesVal.split(",").map(t => t.trim());
      for (const tok of tokens) {
        if (tok === "maintenance") continue;
        if (/^E\d+$/.test(tok)) {
          if (!dodIds.has(tok)) {
            emitFail("serves-present", stub.id, `Stub ${stub.id} Serves token "${tok}" not found in DoD`);
          }
        } else {
          emitFail("serves-present", stub.id, `Stub ${stub.id} Serves token "${tok}" is not a valid E<n> or "maintenance"`);
        }
      }
    }
  }

  // ---- O6: serves-coverage ----
  checksRun.push("O6");
  {
    const dodIds = getDoDIds(topLines);
    for (const eId of dodIds) {
      const serving = sprintTracks.filter(t => !t.isDropped && t.serves.includes(eId));
      if (serving.length === 0) {
        emitFail("serves-coverage", "top", `DoD item ${eId} is not served by any non-DROPPED track`);
      }
    }
  }

  // ---- O7: serves-consistency ----
  checksRun.push("O7");
  {
    for (const stub of stubs) {
      const servesLine = stub.contentLines.find(l => /^\*\*Serves:\*\*/.test(l.trim()));
      const stubServes = (servesLine
        ? servesLine.replace(/^.*\*\*Serves:\*\*\s*/, "").trim().split(",").map(t => t.trim()).filter(Boolean)
        : []
      ).sort();

      const track = sprintTracks.find(t => t.id === stub.id);
      if (!track) continue; // covered by C1

      const trackServes = [...track.serves].sort();
      if (JSON.stringify(stubServes) !== JSON.stringify(trackServes)) {
        emitFail("serves-consistency", stub.id,
          `Stub Serves [${stubServes.join(", ")}] ≠ tracks.md Serves [${trackServes.join(", ")}]`
        );
      }
    }
  }
}

// ========== FINAL OUTPUT ==========

const result = {
  ok: failures.length === 0,
  mode,
  failures,
  warnings,
  checksRun,
};

process.stdout.write(`AGENTOS_RESULT ${JSON.stringify(result)}\n`);
process.exit(0);
