#!/usr/bin/env bun
// apply.ts
// Write targets:
//   ~/.claude/skills/<name>/SKILL.md (install/update)
//   ~/.claude/skills/<name>/scripts/<file>.ts (install/update + chmod +x)
//   ~/.claude/agents/<name>.md (install/update)
//   <project-root>/.claude/hooks/<name>.sh (install/update)
//   <project-root>/docs/context/skill-receipts.jsonl (append)
// Applies an approved plan of install/update/remove actions.
// Calls hash-manifest.ts to record SHA-256 hashes after all writes complete.
// Protected paths: applies assertNotProtected for project-relative paths.

export const SCRIPT_VERSION = "1.0.0";
const SCRIPT_NAME = "update-agent-os/apply";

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

// ---- main ----

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as crypto from "node:crypto";

const planPath = getArg("plan");
const homeDir = getArg("home") ?? os.homedir();
const projectRoot = getArg("project-root") ?? process.cwd();
const sprintId = getArg("sprint-id") ?? "unknown";
const canonicalVersion = getArg("canonical-version") ?? "unknown";

if (!planPath) fail(2, "E_USAGE", "--plan is required", "Pass a path to the JSON plan file.");

// ---- load plan ----

type PlanAction = "install" | "update" | "remove";
type PlanType = "skill" | "agent" | "hook" | "script";

interface PlanRow {
  type: PlanType;
  name: string;
  action: PlanAction;
  content?: string;
  // For scripts: path relative to skill dir (e.g. "scripts/foo.ts")
  skillName?: string;
  relativePath?: string;
}

let plan: PlanRow[];
try {
  const raw = fs.readFileSync(planPath!, "utf8");
  plan = JSON.parse(raw) as PlanRow[];
  if (!Array.isArray(plan)) fail(4, "E_PARSE", "Plan must be a JSON array", "Fix the plan file format.");
} catch (err) {
  fail(4, "E_PARSE", `Cannot parse plan at ${planPath}`, "Ensure --plan points to a valid JSON array.", { error: String(err) });
}

// ---- protected path guard ----

function resolveWithAncestors(targetPath: string): string {
  const absPath = path.resolve(targetPath);
  if (fs.existsSync(absPath)) {
    try { return fs.realpathSync(absPath); } catch { return absPath; }
  }
  // Walk up to find the nearest existing ancestor, then rebuild from its realpath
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
  try {
    realRoot = fs.realpathSync(projectRoot);
  } catch {
    realRoot = projectRoot;
  }

  const rel = path.relative(realRoot, realTarget);
  if (rel.startsWith("..")) return; // Not in project root; allow (global paths)

  for (const p of PROTECTED_PATHS) {
    if (rel === p.replace(/\/$/, "") || rel.startsWith(p)) {
      fail(3, "E_PROTECTED_PATH", `Refusing to write to protected path: ${rel}`, "This path is protected by the guard hook. Use Edit/Write tools for protected paths.");
    }
  }
}

// ---- path helpers ----

const globalSkillsDir = path.join(homeDir, ".claude", "skills");
const globalAgentsDir = path.join(homeDir, ".claude", "agents");
const projectHooksDir = path.join(projectRoot, ".claude", "hooks");
const receiptsPath = path.join(projectRoot, "docs", "context", "skill-receipts.jsonl");

function ensureDir(dir: string): void {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    /* ignore */
  }
}

// ---- apply actions ----

interface AppliedRow { type: PlanType; name: string; action: PlanAction; path: string }

const applied: AppliedRow[] = [];
const skipped: AppliedRow[] = [];
const failed: Array<AppliedRow & { error: string }> = [];

for (const row of plan) {
  try {
    if (row.type === "skill") {
      const skillDir = path.join(globalSkillsDir, row.name);
      const skillMdPath = path.join(skillDir, "SKILL.md");

      if (row.action === "remove") {
        if (fs.existsSync(skillDir)) {
          fs.rmSync(skillDir, { recursive: true, force: true });
          applied.push({ type: "skill", name: row.name, action: "remove", path: skillDir });
        } else {
          skipped.push({ type: "skill", name: row.name, action: "remove", path: skillDir });
        }
      } else if (row.action === "install" || row.action === "update") {
        if (!row.content) {
          failed.push({ type: "skill", name: row.name, action: row.action, path: skillMdPath, error: "content missing" });
          continue;
        }
        ensureDir(skillDir);
        fs.writeFileSync(skillMdPath, row.content, "utf8");
        applied.push({ type: "skill", name: row.name, action: row.action, path: skillMdPath });
      }
    } else if (row.type === "agent") {
      const agentPath = path.join(globalAgentsDir, `${row.name}.md`);

      if (row.action === "remove") {
        if (fs.existsSync(agentPath)) {
          fs.rmSync(agentPath);
          applied.push({ type: "agent", name: row.name, action: "remove", path: agentPath });
        } else {
          skipped.push({ type: "agent", name: row.name, action: "remove", path: agentPath });
        }
      } else if (row.action === "install" || row.action === "update") {
        if (!row.content) {
          failed.push({ type: "agent", name: row.name, action: row.action, path: agentPath, error: "content missing" });
          continue;
        }
        ensureDir(globalAgentsDir);
        fs.writeFileSync(agentPath, row.content, "utf8");
        applied.push({ type: "agent", name: row.name, action: row.action, path: agentPath });
      }
    } else if (row.type === "hook") {
      const hookPath = path.join(projectHooksDir, row.name);
      assertNotProtected(hookPath);

      if (row.action === "remove") {
        if (fs.existsSync(hookPath)) {
          fs.rmSync(hookPath);
          applied.push({ type: "hook", name: row.name, action: "remove", path: hookPath });
        } else {
          skipped.push({ type: "hook", name: row.name, action: "remove", path: hookPath });
        }
      } else if (row.action === "install" || row.action === "update") {
        if (!row.content) {
          failed.push({ type: "hook", name: row.name, action: row.action, path: hookPath, error: "content missing" });
          continue;
        }
        ensureDir(projectHooksDir);
        fs.writeFileSync(hookPath, row.content, "utf8");
        fs.chmodSync(hookPath, 0o755);
        applied.push({ type: "hook", name: row.name, action: row.action, path: hookPath });
      }
    } else if (row.type === "script") {
      const skillName = row.skillName ?? row.name.split("/")[0];
      const relPath = row.relativePath ?? row.name.split("/").slice(1).join("/");
      const scriptPath = path.join(globalSkillsDir, skillName, relPath);

      if (row.action === "remove") {
        if (fs.existsSync(scriptPath)) {
          fs.rmSync(scriptPath);
          applied.push({ type: "script", name: row.name, action: "remove", path: scriptPath });
        } else {
          skipped.push({ type: "script", name: row.name, action: "remove", path: scriptPath });
        }
      } else if (row.action === "install" || row.action === "update") {
        if (!row.content) {
          failed.push({ type: "script", name: row.name, action: row.action, path: scriptPath, error: "content missing" });
          continue;
        }
        ensureDir(path.dirname(scriptPath));
        fs.writeFileSync(scriptPath, row.content, "utf8");
        fs.chmodSync(scriptPath, 0o755);
        applied.push({ type: "script", name: row.name, action: row.action, path: scriptPath });
      }
    }
  } catch (err) {
    if (applied.length > 0) {
      // Partial apply
      process.stdout.write(
        `AGENTOS_RESULT ${JSON.stringify({ applied, skipped, failed: [{ ...row, error: String(err) }] })}\n`
      );
      process.exit(6);
    }
    fail(5, "E_EXTERNAL", `Failed to apply ${row.type} ${row.name}`, "Check filesystem permissions.", { error: String(err) });
  }
}

// ---- hash manifest update (after all writes) ----

if (applied.some((r) => r.action !== "remove")) {
  const globalManifestPath = path.join(homeDir, ".claude", "agent-os-manifest.json");
  const projectManifestPath = path.join(projectRoot, ".claude", "agent-os-manifest.json");

  function loadManifest(p: string): { "schema-version": string; "last-updated": string; files: Record<string, { "base-hash": string; updated: string }> } {
    if (!fs.existsSync(p)) {
      return { "schema-version": "1", "last-updated": "", files: {} };
    }
    try {
      return JSON.parse(fs.readFileSync(p, "utf8"));
    } catch {
      return { "schema-version": "1", "last-updated": "", files: {} };
    }
  }

  const globalManifest = loadManifest(globalManifestPath);
  const projectManifest = loadManifest(projectManifestPath);
  const now = new Date().toISOString();
  let globalUpdated = false;
  let projectUpdated = false;

  for (const row of applied) {
    if (row.action === "remove") continue;
    const hash = (() => {
      try {
        const content = fs.readFileSync(row.path);
        return crypto.createHash("sha256").update(content).digest("hex");
      } catch {
        return null;
      }
    })();
    if (!hash) continue;

    // Determine which manifest: hooks → project, everything else → global
    if (row.type === "hook") {
      projectManifest.files[row.path] = { "base-hash": hash, updated: now };
      projectManifest["last-updated"] = now;
      projectUpdated = true;
    } else {
      globalManifest.files[row.path] = { "base-hash": hash, updated: now };
      globalManifest["last-updated"] = now;
      globalUpdated = true;
    }
  }

  if (globalUpdated) {
    try {
      ensureDir(path.dirname(globalManifestPath));
      fs.writeFileSync(globalManifestPath, JSON.stringify(globalManifest, null, 2) + "\n", "utf8");
    } catch {
      // Non-fatal; skip with advisory
    }
  }

  if (projectUpdated) {
    try {
      ensureDir(path.dirname(projectManifestPath));
      fs.writeFileSync(projectManifestPath, JSON.stringify(projectManifest, null, 2) + "\n", "utf8");
    } catch {
      // Non-fatal; skip with advisory
    }
  }
}

// ---- append execution receipt ----

if (applied.length > 0) {
  const receipt = JSON.stringify({
    skill: "update-agent-os",
    timestamp: new Date().toISOString(),
    sprint: sprintId,
    version: canonicalVersion,
    flags: [],
  });
  try {
    ensureDir(path.dirname(receiptsPath));
    fs.appendFileSync(receiptsPath, receipt + "\n", "utf8");
  } catch {
    // Non-fatal
  }
}

process.stdout.write(
  `AGENTOS_RESULT ${JSON.stringify({ applied, skipped, failed })}\n`
);
process.exit(failed.length > 0 ? 6 : 0);
