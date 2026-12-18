#!/usr/bin/env bun
// health-check.ts
// Write targets: <project-root>/skills-manifest.json (release-version field only; never creates the file)
// Checks and optionally updates the release-version stamp in skills-manifest.json,
// verifies the orchestrator skill is present, and checks CLAUDE.md for ## Orchestrator Behavior.

export const SCRIPT_VERSION = "1.0.0";
const SCRIPT_NAME = "update-agent-os/health-check";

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

const projectRoot = getArg("project-root") ?? process.cwd();
const homeDir = getArg("home") ?? os.homedir();
const canonicalVersion = getArg("canonical-version") ?? "unknown";

const manifestPath = path.join(projectRoot, "skills-manifest.json");
const orchestratorPath = path.join(projectRoot, "claude", "skills", "orchestrator", "SKILL.md");
const claudeMdPath = path.join(projectRoot, "CLAUDE.md");

type ReleaseVersionStatus =
  | "updated"
  | "already_current"
  | "skipped_absent"
  | "skipped_malformed";

let releaseVersionStatus: ReleaseVersionStatus = "skipped_absent";

// 1. Release-version stamp check-and-write
if (fs.existsSync(manifestPath)) {
  let raw: string;
  try {
    raw = fs.readFileSync(manifestPath, "utf8");
  } catch (err) {
    fail(5, "E_EXTERNAL", `Cannot read ${manifestPath}`, "Check file permissions.", { error: String(err) });
  }

  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(raw!) as Record<string, unknown>;
  } catch {
    releaseVersionStatus = "skipped_malformed";
    manifest = {};
  }

  if (releaseVersionStatus !== "skipped_malformed") {
    const currentVersion = manifest["release-version"];
    if (canonicalVersion !== "unknown" && currentVersion !== canonicalVersion) {
      manifest["release-version"] = canonicalVersion;
      try {
        assertNotProtected(manifestPath);
        fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
        releaseVersionStatus = "updated";
      } catch (err) {
        fail(5, "E_EXTERNAL", `Cannot write ${manifestPath}`, "Check filesystem permissions.", { error: String(err) });
      }
    } else {
      releaseVersionStatus = "already_current";
    }
  }
}

// 2. Orchestrator skill presence
const orchestratorPresent = fs.existsSync(orchestratorPath);

// 3. CLAUDE.md has ## Orchestrator Behavior
let claudeMdHasOrchestratorBehavior = false;
if (fs.existsSync(claudeMdPath)) {
  try {
    const content = fs.readFileSync(claudeMdPath, "utf8");
    claudeMdHasOrchestratorBehavior = content.includes("## Orchestrator Behavior");
  } catch {
    // ignore
  }
}

const pass = orchestratorPresent && claudeMdHasOrchestratorBehavior;

process.stdout.write(
  `AGENTOS_RESULT ${JSON.stringify({
    releaseVersionStatus,
    orchestratorPresent,
    claudeMdHasOrchestratorBehavior,
    pass,
  })}\n`
);
process.exit(0);
