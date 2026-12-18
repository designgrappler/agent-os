#!/usr/bin/env bun
// patch-gitignore.ts
// Write targets:
//   <project-root>/.gitignore (append Agent OS entries if absent; never creates the file)
//   <project-root>/docs/context/connectors.md (symlink to ~/.claude/connectors.md; only when source exists)
// Shared between install-agent-scaffold (Step 4h/4i-b/EP 4h/EP 4g-b) and update-agent-os (Phase 6).

export const SCRIPT_VERSION = "1.0.0";
const SCRIPT_NAME = "update-agent-os/patch-gitignore";

const GITIGNORE_ENTRIES = [".worktrees/", ".claude/settings.local.json", "docs/context/connectors.md"];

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

const gitignorePath = path.join(projectRoot, ".gitignore");
const connectorsSource = path.join(homeDir, ".claude", "connectors.md");
const connectorsSymlink = path.join(projectRoot, "docs", "context", "connectors.md");

const linesAdded: string[] = [];
let gitignoreUpdated = false;
let symlinkCreated = false;
let symlinkAlreadyPresent = false;

// 1. Patch .gitignore (never create; never modify if absent)
if (fs.existsSync(gitignorePath)) {
  let content: string;
  try {
    content = fs.readFileSync(gitignorePath, "utf8");
  } catch (err) {
    fail(5, "E_EXTERNAL", `Cannot read ${gitignorePath}`, "Check file permissions.", { error: String(err) });
  }
  const lines = content!.split("\n");
  const toAdd = GITIGNORE_ENTRIES.filter((entry) => !lines.some((l) => l.trim() === entry));
  if (toAdd.length > 0) {
    const newContent = content! + (content!.endsWith("\n") ? "" : "\n") + toAdd.join("\n") + "\n";
    try {
      assertNotProtected(gitignorePath);
      fs.writeFileSync(gitignorePath, newContent, "utf8");
      linesAdded.push(...toAdd);
      gitignoreUpdated = true;
    } catch (err) {
      fail(5, "E_EXTERNAL", `Cannot write ${gitignorePath}`, "Check filesystem permissions.", { error: String(err) });
    }
  }
}

// 2. Create connectors symlink if source exists
if (fs.existsSync(connectorsSource)) {
  if (fs.existsSync(connectorsSymlink) || (() => {
    try { fs.lstatSync(connectorsSymlink); return true; } catch { return false; }
  })()) {
    symlinkAlreadyPresent = true;
  } else {
    // Create docs/context/ if needed
    const docsContextDir = path.join(projectRoot, "docs", "context");
    try {
      fs.mkdirSync(docsContextDir, { recursive: true });
    } catch (err) {
      fail(5, "E_EXTERNAL", `Cannot create directory ${docsContextDir}`, "Check filesystem permissions.", { error: String(err) });
    }
    try {
      assertNotProtected(connectorsSymlink);
      fs.symlinkSync(connectorsSource, connectorsSymlink);
      symlinkCreated = true;
    } catch (err) {
      fail(5, "E_EXTERNAL", `Cannot create symlink ${connectorsSymlink}`, "Check filesystem permissions.", { error: String(err) });
    }
  }
}

process.stdout.write(
  `AGENTOS_RESULT ${JSON.stringify({
    gitignoreUpdated,
    linesAdded,
    symlinkCreated,
    symlinkAlreadyPresent,
  })}\n`
);
process.exit(0);
