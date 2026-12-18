#!/usr/bin/env bun
// patch-settings.ts
// Write targets:
//   --target project: <project-root>/.claude/settings.json (worktree.baseRef, Stop hook, permissions template on --create-if-absent)
//   --target global:  ~/.claude/settings.json (hooks.UserPromptSubmit entry for scaffold-check)
//                     ~/.claude/hooks/agent-os-scaffold-check.sh (copy from --hook-src when provided)
// Never logs secret values from settings.json.

export const SCRIPT_VERSION = "1.0.0";
const SCRIPT_NAME = "update-agent-os/patch-settings";

// Canonical Stop hook written to project .claude/settings.json
const STOP_HOOK_MARKER = "session-stamp-stop.sh";
const CANONICAL_STOP_HOOK = {
  hooks: [
    {
      type: "command",
      command: "${CLAUDE_PROJECT_DIR}/.claude/hooks/session-stamp-stop.sh",
      timeout: 5,
    },
  ],
};

// Canonical scaffold-check hook for ~/.claude/settings.json
const SCAFFOLD_CHECK_MARKER = "agent-os-scaffold-check.sh";
const CANONICAL_SCAFFOLD_HOOK_ENTRY = {
  matcher: "",
  hooks: [
    {
      type: "command",
      command: "~/.claude/hooks/agent-os-scaffold-check.sh",
    },
  ],
};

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

const target = getArg("target") ?? "project";
const homeDir = getArg("home") ?? os.homedir();
const projectRoot = getArg("project-root") ?? process.cwd();
const createIfAbsent = hasFlag("create-if-absent");
const noWorktree = hasFlag("no-worktree");
const hookSrc = getArg("hook-src");

if (target !== "project" && target !== "global") {
  fail(2, "E_USAGE", "--target must be 'project' or 'global'", "Pass --target project or --target global.");
}

// ---- helpers ----

function readSettings(filePath: string): Record<string, unknown> | null {
  if (!fs.existsSync(filePath)) return null;
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    fail(5, "E_EXTERNAL", `Cannot read ${filePath}`, "Check file permissions.", { error: String(err) });
  }
  try {
    return JSON.parse(raw!);
  } catch {
    fail(4, "E_PARSE", `${filePath} is not valid JSON`, "Fix or delete the file and re-run.");
  }
}

function writeSettings(filePath: string, settings: Record<string, unknown>): void {
  assertNotProtected(filePath);
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (err) {
      fail(5, "E_EXTERNAL", `Cannot create directory ${dir}`, "Check filesystem permissions.", { error: String(err) });
    }
  }
  try {
    // Never log keys or values — write silently
    fs.writeFileSync(filePath, JSON.stringify(settings, null, 2) + "\n", "utf8");
  } catch (err) {
    fail(5, "E_EXTERNAL", `Cannot write ${filePath}`, "Check filesystem permissions.", { error: String(err) });
  }
}

function hookArrayContainsMarker(arr: unknown[], marker: string): boolean {
  for (const group of arr) {
    const g = group as Record<string, unknown>;
    const hooks = g.hooks as unknown[] | undefined;
    if (!hooks) continue;
    for (const h of hooks) {
      const hObj = h as Record<string, unknown>;
      if (typeof hObj.command === "string" && hObj.command.includes(marker)) return true;
    }
  }
  return false;
}

// ---- project target ----

if (target === "project") {
  const settingsPath = path.join(projectRoot, ".claude", "settings.json");

  let settings: Record<string, unknown>;
  const existing = readSettings(settingsPath);

  if (existing === null) {
    if (!createIfAbsent) {
      // File absent, no --create-if-absent → skip gracefully
      process.stdout.write(
        `AGENTOS_RESULT ${JSON.stringify({
          target: "project",
          settingsPath,
          created: false,
          worktreeBaseRefAdded: false,
          stopHookAdded: false,
          skipped: "settings.json absent and --create-if-absent not set",
        })}\n`
      );
      process.exit(0);
    }
    // Create new settings with canonical tier + permissions template
    settings = {
      permissions: {
        allow: [],
        deny: [],
      },
    };
  } else {
    settings = existing;
  }

  let worktreeBaseRefAdded = false;
  let stopHookAdded = false;

  // Patch worktree.baseRef if absent (unless --no-worktree)
  if (!noWorktree) {
    const worktree = settings.worktree as Record<string, unknown> | undefined;
    if (!worktree) {
      settings.worktree = { baseRef: "head" };
      worktreeBaseRefAdded = true;
    } else if (worktree.baseRef === undefined) {
      worktree.baseRef = "head";
      worktreeBaseRefAdded = true;
    }
  }

  // Patch standard Stop hook if absent
  if (!settings.hooks) settings.hooks = {};
  const hooksObj = settings.hooks as Record<string, unknown>;
  const stopArr = hooksObj.Stop as unknown[] | undefined;

  if (!stopArr || stopArr.length === 0) {
    hooksObj.Stop = [CANONICAL_STOP_HOOK];
    stopHookAdded = true;
  } else if (!hookArrayContainsMarker(stopArr, STOP_HOOK_MARKER)) {
    // Stop array exists but doesn't have canonical hook — do not append (do not risk duplicates)
    // Per contract: "If `hooks.Stop` already exists (any entry), do nothing"
  }

  const created = existing === null;
  if (created || worktreeBaseRefAdded || stopHookAdded) {
    writeSettings(settingsPath, settings);
  }

  process.stdout.write(
    `AGENTOS_RESULT ${JSON.stringify({
      target: "project",
      settingsPath,
      created,
      worktreeBaseRefAdded,
      stopHookAdded,
    })}\n`
  );
  process.exit(0);
}

// ---- global target ----

if (target === "global") {
  const globalSettingsPath = path.join(homeDir, ".claude", "settings.json");
  const hooksDir = path.join(homeDir, ".claude", "hooks");

  let hookCopied = false;

  // Copy scaffold-check hook if hookSrc provided
  if (hookSrc) {
    if (!fs.existsSync(hookSrc)) {
      fail(3, "E_NOT_FOUND", `Hook source not found: ${hookSrc}`, "Pass the correct path to claude/hooks/agent-os-scaffold-check.sh.");
    }
    try {
      fs.mkdirSync(hooksDir, { recursive: true });
    } catch (err) {
      fail(5, "E_EXTERNAL", `Cannot create directory ${hooksDir}`, "Check filesystem permissions.", { error: String(err) });
    }
    const hookDest = path.join(hooksDir, "agent-os-scaffold-check.sh");
    try {
      fs.copyFileSync(hookSrc, hookDest);
      fs.chmodSync(hookDest, 0o755);
      hookCopied = true;
    } catch (err) {
      fail(5, "E_EXTERNAL", `Cannot copy hook to ${hookDest}`, "Check filesystem permissions.", { error: String(err) });
    }
  }

  // Patch ~/.claude/settings.json
  const existing = readSettings(globalSettingsPath);
  if (existing === null) {
    // Create with the hook entry
    const settings: Record<string, unknown> = {
      hooks: {
        UserPromptSubmit: [CANONICAL_SCAFFOLD_HOOK_ENTRY],
      },
    };
    writeSettings(globalSettingsPath, settings);
    process.stdout.write(
      `AGENTOS_RESULT ${JSON.stringify({
        target: "global",
        settingsPath: globalSettingsPath,
        hookCopied,
        created: true,
        userPromptSubmitAdded: true,
      })}\n`
    );
    process.exit(0);
  }

  const settings = existing;
  let userPromptSubmitAdded = false;

  if (!settings.hooks) settings.hooks = {};
  const hooksObj = settings.hooks as Record<string, unknown>;
  const upsArr = hooksObj.UserPromptSubmit as unknown[] | undefined;

  if (!upsArr || !hookArrayContainsMarker(upsArr, SCAFFOLD_CHECK_MARKER)) {
    if (!upsArr) {
      hooksObj.UserPromptSubmit = [CANONICAL_SCAFFOLD_HOOK_ENTRY];
    } else {
      (upsArr as unknown[]).push(CANONICAL_SCAFFOLD_HOOK_ENTRY);
    }
    userPromptSubmitAdded = true;
    writeSettings(globalSettingsPath, settings);
  }

  process.stdout.write(
    `AGENTOS_RESULT ${JSON.stringify({
      target: "global",
      settingsPath: globalSettingsPath,
      hookCopied,
      created: false,
      userPromptSubmitAdded,
      alreadyPresent: !userPromptSubmitAdded,
    })}\n`
  );
  process.exit(0);
}
