#!/usr/bin/env bun
// inventory-diff.ts
// Write targets: --output <path> (temp file; caller-supplied)
// Read-only against installed files. Inventories skills, agents, hooks, and scripts.
// Computes New/Outdated/Current/LocalOnly diff rows with three-way SHA-256 sub-classification.
// Also detects retired artifacts and scans CLAUDE.md for markers.

export const SCRIPT_VERSION = "1.1.0";
const SCRIPT_NAME = "update-agent-os/inventory-diff";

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
    `AGENTOS_RESULT {"script":"${SCRIPT_NAME}","version":"${SCRIPT_VERSION}"}\n`
  );
  process.exit(0);
}

// ---- error helpers ----

function fail(
  exitCode: number,
  code: string,
  message: string,
  hint: string,
  detail: Record<string, unknown> = {}
): never {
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

// ---- protected-path guard ----

const PROTECTED_PATHS = [
  "CLAUDE.md",
  "claude/",
  ".claude/agents/",
  ".claude/skills/",
  "docs/tasks.json",
  "docs/context/product.md",
  "docs/context/CONVENTIONS.md",
  "docs/context/tasks-schema.md",
  "docs/context/temp-architectural-assessment.md",
];

function resolveWithAncestors(targetPath: string): string {
  const absPath = path.resolve(targetPath);
  if (fs.existsSync(absPath)) {
    try { return fs.realpathSync(absPath); } catch { return absPath; }
  }
  const parts: string[] = [];
  let cur = absPath;
  while (cur !== path.dirname(cur)) {
    if (fs.existsSync(cur)) {
      try {
        const realCur = fs.realpathSync(cur);
        return parts.length > 0 ? path.join(realCur, ...parts.slice().reverse()) : realCur;
      } catch {
        return path.join(cur, ...parts.slice().reverse());
      }
    }
    parts.push(path.basename(cur));
    cur = path.dirname(cur);
  }
  return absPath;
}

function assertNotProtected(targetPath: string): void {
  const realTarget = resolveWithAncestors(targetPath);
  let realRoot: string;
  try { realRoot = fs.realpathSync(projectRoot); } catch { realRoot = projectRoot; }
  const rel = path.relative(realRoot, realTarget);
  if (rel.startsWith("..")) return;
  for (const p of PROTECTED_PATHS) {
    if (rel === p.replace(/\/$/, "") || rel.startsWith(p)) {
      fail(3, "E_PROTECTED_PATH", `Refusing to write to protected path: ${rel}`, "This path is protected. Use Edit/Write tools instead.");
    }
  }
}

// ---- main ----

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as crypto from "node:crypto";

const homeDir = getArg("home") ?? os.homedir();
const projectRoot = getArg("project-root") ?? process.cwd();
const manifestPath = getArg("manifest");
const outputPath = getArg("output");

if (!manifestPath) fail(2, "E_USAGE", "--manifest is required", "Pass the path to the fetched canonical manifest JSON.");
if (!outputPath) fail(2, "E_USAGE", "--output is required", "Pass a file path to write the diff rows to.");

// ---- types ----

type DiffStatus = "New" | "Outdated" | "Current" | "LocalOnly";
type DiffSubclass = "CleanUpdate" | "ThreeWayConflict" | null;

interface DiffRow {
  type: "skill" | "agent" | "hook" | "script";
  name: string;
  status: DiffStatus;
  subclass: DiffSubclass;
  baseHash?: string;
  localHash?: string;
  installedPath?: string;
  canonicalContent?: string;
}

interface RetiredArtifact {
  type: "agent" | "skill" | "path";
  path: string;
}

interface DiffOutput {
  rows: DiffRow[];
  retired: RetiredArtifact[];
  claudeMdMarkers: {
    legacyFormat: boolean;
    bridgeDoc: boolean;
    teamTableStale: string[];
  };
  invariantWarnings: string[];
}

// ---- load canonical manifest ----

let manifest: Record<string, unknown>;
try {
  const raw = fs.readFileSync(manifestPath!, "utf8");
  manifest = JSON.parse(raw) as Record<string, unknown>;
} catch (err) {
  fail(4, "E_PARSE", `Cannot parse manifest at ${manifestPath}`, "Ensure --manifest points to a valid fetched manifest.", { error: String(err) });
}

// ---- load hash manifest ----

function loadHashManifest(filePath: string): Record<string, { "base-hash": string }> {
  if (!fs.existsSync(filePath)) return {};
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const data = JSON.parse(raw) as { files?: Record<string, { "base-hash": string }> };
    return data.files ?? {};
  } catch {
    return {}; // Absent or invalid → first-install context
  }
}

const globalHashManifestPath = path.join(homeDir, ".claude", "agent-os-manifest.json");
const projectHashManifestPath = path.join(projectRoot, ".claude", "agent-os-manifest.json");
const globalHashes = loadHashManifest(globalHashManifestPath);
const projectHashes = loadHashManifest(projectHashManifestPath);

// ---- SHA-256 helper ----

function sha256File(filePath: string): string | null {
  try {
    const content = fs.readFileSync(filePath);
    return crypto.createHash("sha256").update(content).digest("hex");
  } catch {
    return null;
  }
}

function sha256Content(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

// ---- three-way sub-classification ----

// Hash-manifest keys on disk come in two forms: absolute (written by apply.ts /
// hash-manifest.ts) and tilde-form "~/.claude/..." (written by older installers).
// Try the absolute key first, then the "~/"-prefixed key relative to homeDir.
function lookupBaseEntry(
  installedPath: string,
  hashManifest: Record<string, { "base-hash": string }>
): { "base-hash": string } | undefined {
  const absEntry = hashManifest[installedPath];
  if (absEntry) return absEntry;
  const relFromHome = path.relative(homeDir, installedPath);
  if (relFromHome && !relFromHome.startsWith("..") && !path.isAbsolute(relFromHome)) {
    const tildeKey = `~/${relFromHome.split(path.sep).join("/")}`;
    return hashManifest[tildeKey];
  }
  return undefined;
}

function subclassify(
  installedPath: string,
  canonicalContent: string,
  hashManifest: Record<string, { "base-hash": string }>
): { subclass: DiffSubclass; baseHash?: string; localHash?: string } {
  const entry = lookupBaseEntry(installedPath, hashManifest);
  const localHash = sha256File(installedPath);
  if (!entry || !localHash) return { subclass: "CleanUpdate", localHash: localHash ?? undefined };
  const baseHash = entry["base-hash"];
  const subclass: DiffSubclass = localHash === baseHash ? "CleanUpdate" : "ThreeWayConflict";
  return { subclass, baseHash, localHash };
}

// ---- extract canonical sets ----

const canonicalSkills: string[] = Array.isArray(manifest.skills)
  ? (manifest.skills as string[])
  : [];
const canonicalAgents: string[] = Array.isArray(manifest.agents)
  ? (manifest.agents as string[])
  : [];
const canonicalHooks: string[] = Array.isArray(manifest.hooks)
  ? (manifest.hooks as string[])
  : [];
const canonicalScripts = (manifest.scripts ?? {}) as Record<string, Array<{ path: string; version: string }>>;

// Per-file content hashes (SHA-256 of SKILL.md / <agent>.md), injected into the
// distributed manifest by .github/workflows/distribute.yml. Absent in older
// canonical manifests and in the private-repo manifest → backward-compatible Current.
function readHashMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === "string" && v.length > 0) out[k] = v;
  }
  return out;
}
const contentHashes = (manifest["content-hashes"] ?? {}) as Record<string, unknown>;
const skillContentHashes = readHashMap(contentHashes?.skills);
const agentContentHashes = readHashMap(contentHashes?.agents);

// Two-hash classification for installed skill/agent rows.
//   content hash (canonical manifest) → Current vs Outdated
//   base-hash (agent-os-manifest.json) → CleanUpdate vs ThreeWayConflict
// Step 1e rule (S98): if canonical is unchanged since install (base == manifest
// hash) but the user edited locally (local != base), emit Current — only flag
// Outdated when canonical itself changed (base != manifest hash).
function classifyByContentHash(
  type: "skill" | "agent",
  name: string,
  installedPath: string,
  manifestHash: string | undefined,
  hashManifest: Record<string, { "base-hash": string }>
): DiffRow {
  if (!manifestHash) {
    return { type, name, status: "Current", subclass: null, installedPath };
  }
  const localHash = sha256File(installedPath);
  if (localHash === manifestHash) {
    return { type, name, status: "Current", subclass: null, installedPath };
  }
  const base = lookupBaseEntry(installedPath, hashManifest);
  if (base && base["base-hash"] === manifestHash) {
    // Canonical unchanged since install; local divergence is a user edit.
    return { type, name, status: "Current", subclass: null, installedPath };
  }
  const { subclass, baseHash, localHash: lh } = subclassify(installedPath, "", hashManifest);
  return { type, name, status: "Outdated", subclass, baseHash, localHash: lh, installedPath };
}

// Renames for invariant check
const renames: Array<{ from: string; to: string }> = Array.isArray(manifest.renames)
  ? (manifest.renames as Array<{ from: string; to: string }>)
  : [];
const renamedFromNames = new Set(renames.map((r) => r.from));

const rows: DiffRow[] = [];
const retired: RetiredArtifact[] = [];
const invariantWarnings: string[] = [];

// ---- skills diff ----

const skillsDir = path.join(homeDir, ".claude", "skills");
if (!fs.existsSync(skillsDir)) {
  try { fs.mkdirSync(skillsDir, { recursive: true }); } catch { /* ignore */ }
}

const installedSkills: string[] = [];
if (fs.existsSync(skillsDir)) {
  for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const skillMdPath = path.join(skillsDir, entry.name, "SKILL.md");
      if (fs.existsSync(skillMdPath)) installedSkills.push(entry.name);
    }
  }
}

// New skills
for (const name of canonicalSkills) {
  if (renamedFromNames.has(name)) {
    invariantWarnings.push(`Manifest invariant warning: ${name} appears in both skills[] and renames[].from. Treating as canonical (no action).`);
    continue;
  }
  if (!installedSkills.includes(name)) {
    rows.push({ type: "skill", name, status: "New", subclass: null });
  } else {
    const installedPath = path.join(skillsDir, name, "SKILL.md");
    rows.push(classifyByContentHash("skill", name, installedPath, skillContentHashes[name], globalHashes));
  }
}

// LocalOnly/Removed skills
for (const name of installedSkills) {
  if (!canonicalSkills.includes(name) && !renamedFromNames.has(name)) {
    rows.push({ type: "skill", name, status: "LocalOnly", subclass: null });
  }
}

// ---- agents diff ----

const agentsDir = path.join(homeDir, ".claude", "agents");
if (!fs.existsSync(agentsDir)) {
  try { fs.mkdirSync(agentsDir, { recursive: true }); } catch { /* ignore */ }
}

const installedAgents: string[] = [];
if (fs.existsSync(agentsDir)) {
  for (const entry of fs.readdirSync(agentsDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".md")) {
      installedAgents.push(entry.name.slice(0, -3));
    }
  }
}

for (const name of canonicalAgents) {
  if (!installedAgents.includes(name)) {
    rows.push({ type: "agent", name, status: "New", subclass: null });
  } else {
    const installedPath = path.join(agentsDir, `${name}.md`);
    rows.push(classifyByContentHash("agent", name, installedPath, agentContentHashes[name], globalHashes));
  }
}

for (const name of installedAgents) {
  if (!canonicalAgents.includes(name)) {
    rows.push({ type: "agent", name, status: "LocalOnly", subclass: null });
  }
}

// ---- hooks diff ----

const hooksDir = path.join(projectRoot, ".claude", "hooks");
if (!fs.existsSync(hooksDir)) {
  try { fs.mkdirSync(hooksDir, { recursive: true }); } catch { /* ignore */ }
}

if (canonicalHooks.length > 0) {
  const installedHooks: string[] = [];
  if (fs.existsSync(hooksDir)) {
    for (const entry of fs.readdirSync(hooksDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".sh")) {
        installedHooks.push(entry.name);
      }
    }
  }
  for (const hookName of canonicalHooks) {
    if (!installedHooks.includes(hookName)) {
      rows.push({ type: "hook", name: hookName, status: "New", subclass: null });
    } else {
      const installedPath = path.join(hooksDir, hookName);
      rows.push({ type: "hook", name: hookName, status: "Current", subclass: null, installedPath });
    }
  }
  for (const hookName of installedHooks) {
    if (!canonicalHooks.includes(hookName)) {
      rows.push({ type: "hook", name: hookName, status: "LocalOnly", subclass: null });
    }
  }
}

// ---- scripts diff ----

for (const [skillName, scriptEntries] of Object.entries(canonicalScripts)) {
  for (const entry of scriptEntries) {
    const installedPath = path.join(skillsDir, skillName, entry.path);
    if (!fs.existsSync(installedPath)) {
      rows.push({ type: "script", name: `${skillName}/${entry.path}`, status: "New", subclass: null });
    } else {
      const { subclass, baseHash, localHash } = subclassify(installedPath, "", globalHashes);
      rows.push({
        type: "script",
        name: `${skillName}/${entry.path}`,
        status: "Current",
        subclass,
        baseHash,
        localHash,
        installedPath,
      });
    }
  }
}

// ---- retired artifact detection ----

// Global agents
if (fs.existsSync(agentsDir)) {
  for (const entry of fs.readdirSync(agentsDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".md")) {
      const agentName = entry.name.slice(0, -3);
      if (!canonicalAgents.includes(agentName)) {
        retired.push({ type: "agent", path: path.join(agentsDir, entry.name) });
      }
    }
  }
}

// Project-local agents
const projectAgentsDir = path.join(projectRoot, ".claude", "agents");
if (fs.existsSync(projectAgentsDir)) {
  for (const entry of fs.readdirSync(projectAgentsDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".md")) {
      const agentName = entry.name.slice(0, -3);
      if (!canonicalAgents.includes(agentName)) {
        retired.push({ type: "agent", path: path.join(projectAgentsDir, entry.name) });
      }
    }
  }
}

// Project-local skills
const projectSkillsDir = path.join(projectRoot, ".claude", "skills");
if (fs.existsSync(projectSkillsDir)) {
  for (const entry of fs.readdirSync(projectSkillsDir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const skillMdPath = path.join(projectSkillsDir, entry.name, "SKILL.md");
      if (fs.existsSync(skillMdPath)) {
        if (!canonicalSkills.includes(entry.name) && !renamedFromNames.has(entry.name)) {
          retired.push({ type: "skill", path: path.join(projectSkillsDir, entry.name) + "/" });
        }
      }
    }
  }
}

// Path-structure artifact checks
const agentic = path.join(projectRoot, "AGENTIC.md");
const reportTrack = path.join(projectRoot, "claude", "skills", "report-track-status");
if (fs.existsSync(agentic)) retired.push({ type: "path", path: "AGENTIC.md" });
if (fs.existsSync(reportTrack)) retired.push({ type: "path", path: "claude/skills/report-track-status/" });

// ---- CLAUDE.md marker scans ----

const claudeMdMarkers = { legacyFormat: false, bridgeDoc: false, teamTableStale: [] as string[] };
const claudeMdPath = path.join(projectRoot, "CLAUDE.md");

if (fs.existsSync(claudeMdPath)) {
  let claudeMdContent: string;
  try {
    claudeMdContent = fs.readFileSync(claudeMdPath, "utf8");
  } catch {
    claudeMdContent = "";
  }

  claudeMdMarkers.legacyFormat =
    claudeMdContent.includes("## Initialization Loop") || claudeMdContent.includes("AGENTIC.md");

  claudeMdMarkers.bridgeDoc =
    claudeMdContent.includes("handoff-t") ||
    claudeMdContent.includes("docs/context/handoff") ||
    claudeMdContent.includes("Handoff Bridge");

  // Team table stale agent check: look for table rows with agent names not in canonical
  const tableRows = claudeMdContent.match(/\|[^|]+\|[^|]+\|/g) ?? [];
  for (const row of tableRows) {
    const cells = row.split("|").map((c) => c.trim()).filter(Boolean);
    for (const cell of cells) {
      // Check if cell looks like an agent name and is not in canonical
      const lower = cell.toLowerCase().replace(/[^a-z0-9-]/g, "");
      if (lower && !canonicalAgents.includes(lower) && lower.length > 3 && !["role", "function", "agent", "type"].includes(lower)) {
        // Don't add noise — only flag if it looks like it could be an agent name
        // (Simple heuristic: appears in the Team table area)
        if (claudeMdContent.includes("## Team") && claudeMdContent.includes(cell)) {
          // Skip generic words
          const genericWords = new Set(["tim", "owner", "orchestrator", "specialist", "taskagent", "qa", "task", "agent", "vision", "approval", "routes", "tasks", "triage", "decisions", "domain", "expert", "complex", "executes", "scoped", "work", "readonly", "quality", "gate"]);
          if (!genericWords.has(lower)) {
            claudeMdMarkers.teamTableStale.push(cell);
          }
        }
      }
    }
  }
  // Deduplicate
  claudeMdMarkers.teamTableStale = [...new Set(claudeMdMarkers.teamTableStale)];
}

// ---- write output ----

const output: DiffOutput = {
  rows,
  retired,
  claudeMdMarkers,
  invariantWarnings,
};

try {
  const dir = path.dirname(outputPath!);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  assertNotProtected(outputPath!);
  fs.writeFileSync(outputPath!, JSON.stringify(output, null, 2) + "\n", "utf8");
} catch (err) {
  fail(5, "E_EXTERNAL", `Cannot write output to ${outputPath}`, "Check filesystem permissions.", { error: String(err) });
}

process.stdout.write(
  `AGENTOS_RESULT ${JSON.stringify({
    rowCount: rows.length,
    retiredCount: retired.length,
    outputPath,
  })}\n`
);
process.exit(0);
