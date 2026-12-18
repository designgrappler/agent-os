#!/usr/bin/env bun
// register-project.ts
// Write targets: ~/.claude/agent-os-projects.json (dedup-append only)
// Appends or skips project registration in the global Agent OS projects registry.

export const SCRIPT_VERSION = "1.0.0";
const SCRIPT_NAME = "install-agent-scaffold/register-project";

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

const homeDir = getArg("home") ?? os.homedir();
const projectRoot = getArg("project-root") ?? process.cwd();

const projectPath = getArg("project-path");
const projectName = getArg("project-name");
const version = getArg("installed-version") ?? "unknown";
const installDate = getArg("install-date") ?? new Date().toISOString().slice(0, 10);
const mode = getArg("mode") ?? "new";

if (!projectPath) fail(2, "E_USAGE", "--project-path is required", "Pass the absolute path to the project directory.");
if (!projectName) fail(2, "E_USAGE", "--project-name is required", "Pass the project name.");

const registryPath = path.join(homeDir, ".claude", "agent-os-projects.json");

type ProjectEntry = {
  path: string;
  name: string;
  installedVersion: string;
  installDate: string;
  mode: string;
};

type Registry = { projects: ProjectEntry[] };

// Load or create registry
let registry: Registry;
if (fs.existsSync(registryPath)) {
  let raw: string;
  try {
    raw = fs.readFileSync(registryPath, "utf8");
  } catch (err) {
    fail(5, "E_EXTERNAL", `Cannot read ${registryPath}`, "Check file permissions.", { error: String(err) });
  }
  try {
    registry = JSON.parse(raw!) as Registry;
    if (!Array.isArray(registry.projects)) registry.projects = [];
  } catch (err) {
    fail(4, "E_PARSE", `${registryPath} is not valid JSON`, "Fix or delete the file and re-run.", { error: String(err) });
  }
} else {
  registry = { projects: [] };
}

// Dedup check by path
const existing = registry.projects.find((p) => p.path === projectPath);
if (existing) {
  process.stdout.write(
    `AGENTOS_RESULT ${JSON.stringify({ registered: false, already_present: true, path: projectPath })}\n`
  );
  process.exit(0);
}

// Append entry
const entry: ProjectEntry = {
  path: projectPath!,
  name: projectName!,
  installedVersion: version,
  installDate,
  mode,
};
registry.projects.push(entry);

// Write back — ensure parent dir exists
const claudeDir = path.join(homeDir, ".claude");
if (!fs.existsSync(claudeDir)) {
  try {
    fs.mkdirSync(claudeDir, { recursive: true });
  } catch (err) {
    fail(5, "E_EXTERNAL", `Cannot create directory ${claudeDir}`, "Check filesystem permissions.", { error: String(err) });
  }
}

assertNotProtected(registryPath);
try {
  fs.writeFileSync(registryPath, JSON.stringify(registry, null, 2) + "\n", "utf8");
} catch (err) {
  fail(5, "E_EXTERNAL", `Cannot write ${registryPath}`, "Check filesystem permissions.", { error: String(err) });
}

process.stdout.write(
  `AGENTOS_RESULT ${JSON.stringify({ registered: true, already_present: false, path: projectPath })}\n`
);
process.exit(0);
