#!/usr/bin/env bun
// patch-settings.ts
// Write targets:
//   --target project: <project-root>/.claude/settings.json (worktree.baseRef, Stop hook, permissions template on --create-if-absent)
//   --target global:  ~/.claude/settings.json (hooks.UserPromptSubmit entry for scaffold-check;
//                       hooks.PreToolUse Edit|Write + Skill and hooks.UserPromptExpansion entries
//                       for the global agent write guard, only when both guard files are installed)
//                     ~/.claude/hooks/agent-os-scaffold-check.sh (copy from --hook-src when provided)
//                     ~/.claude/hooks/global-agent-write-{guard,marker}.sh (copy from --guard-src-dir when provided)
// Never logs secret values from settings.json.

export const SCRIPT_VERSION = "1.1.0";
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

// Canonical global agent write guard (B23 Option D, S98 T98.4) for ~/.claude/settings.json.
// Wired only when both files exist in ~/.claude/hooks/ (copied via --guard-src-dir or already present).
const AGENT_GUARD_MARKER = "global-agent-write-guard.sh";
const AGENT_MARKER_SETTER_MARKER = "global-agent-write-marker.sh";
const AGENT_GUARD_FILES = [AGENT_GUARD_MARKER, AGENT_MARKER_SETTER_MARKER];
const AGENT_GUARD_COMMAND = "~/.claude/hooks/global-agent-write-guard.sh";
const AGENT_MARKER_SETTER_COMMAND = "~/.claude/hooks/global-agent-write-marker.sh";
const CANONICAL_AGENT_GUARD_ENTRY = {
  matcher: "Edit|Write",
  hooks: [
    { type: "command", if: "Edit(~/.claude/agents/**)", command: AGENT_GUARD_COMMAND, timeout: 10 },
    { type: "command", if: "Write(~/.claude/agents/**)", command: AGENT_GUARD_COMMAND, timeout: 10 },
  ],
};
// `if: "Skill(name)"` does not filter Skill calls (T98.1(c)); the script checks tool_input.skill.
const CANONICAL_AGENT_MARKER_SKILL_ENTRY = {
  matcher: "Skill",
  hooks: [{ type: "command", command: AGENT_MARKER_SETTER_COMMAND, timeout: 10 }],
};
// User-typed /create-agent bypasses PreToolUse; UserPromptExpansion matcher filters on command name.
const CANONICAL_AGENT_MARKER_EXPANSION_ENTRY = {
  matcher: "create-agent",
  hooks: [{ type: "command", command: AGENT_MARKER_SETTER_COMMAND, timeout: 10 }],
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
const guardSrcDir = getArg("guard-src-dir");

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

  // Copy global agent write guard + marker setter if guardSrcDir provided
  let agentGuardCopied = false;
  if (guardSrcDir) {
    for (const name of AGENT_GUARD_FILES) {
      const src = path.join(guardSrcDir, name);
      if (!fs.existsSync(src)) {
        fail(3, "E_NOT_FOUND", `Agent guard source not found: ${src}`, "Pass the canonical claude/hooks/ directory as --guard-src-dir.");
      }
    }
    try {
      fs.mkdirSync(hooksDir, { recursive: true });
    } catch (err) {
      fail(5, "E_EXTERNAL", `Cannot create directory ${hooksDir}`, "Check filesystem permissions.", { error: String(err) });
    }
    for (const name of AGENT_GUARD_FILES) {
      const dest = path.join(hooksDir, name);
      try {
        fs.copyFileSync(path.join(guardSrcDir, name), dest);
        fs.chmodSync(dest, 0o755);
      } catch (err) {
        fail(5, "E_EXTERNAL", `Cannot copy hook to ${dest}`, "Check filesystem permissions.", { error: String(err) });
      }
    }
    agentGuardCopied = true;
  }

  // Wire the guard only when both installed files exist (never write a dangling command path)
  const agentGuardInstalled = AGENT_GUARD_FILES.every((name) => fs.existsSync(path.join(hooksDir, name)));

  // Patch ~/.claude/settings.json
  const existing = readSettings(globalSettingsPath);
  const created = existing === null;
  const settings: Record<string, unknown> = existing ?? {};

  if (!settings.hooks) settings.hooks = {};
  const hooksObj = settings.hooks as Record<string, unknown>;

  // Patch-if-absent: append the entry to hooks[event] unless a handler command already contains marker
  function addIfAbsent(event: string, marker: string, entry: Record<string, unknown>): boolean {
    const arr = hooksObj[event] as unknown[] | undefined;
    if (arr && hookArrayContainsMarker(arr, marker)) return false;
    if (!arr) hooksObj[event] = [entry];
    else arr.push(entry);
    return true;
  }

  const userPromptSubmitAdded = addIfAbsent("UserPromptSubmit", SCAFFOLD_CHECK_MARKER, CANONICAL_SCAFFOLD_HOOK_ENTRY);

  let agentGuardPreToolUseAdded = false;
  let agentGuardMarkerPreToolUseAdded = false;
  let agentGuardUserPromptExpansionAdded = false;
  if (agentGuardInstalled) {
    agentGuardPreToolUseAdded = addIfAbsent("PreToolUse", AGENT_GUARD_MARKER, CANONICAL_AGENT_GUARD_ENTRY);
    agentGuardMarkerPreToolUseAdded = addIfAbsent("PreToolUse", AGENT_MARKER_SETTER_MARKER, CANONICAL_AGENT_MARKER_SKILL_ENTRY);
    agentGuardUserPromptExpansionAdded = addIfAbsent("UserPromptExpansion", AGENT_MARKER_SETTER_MARKER, CANONICAL_AGENT_MARKER_EXPANSION_ENTRY);
  }

  const changed =
    created ||
    userPromptSubmitAdded ||
    agentGuardPreToolUseAdded ||
    agentGuardMarkerPreToolUseAdded ||
    agentGuardUserPromptExpansionAdded;
  if (changed) writeSettings(globalSettingsPath, settings);

  process.stdout.write(
    `AGENTOS_RESULT ${JSON.stringify({
      target: "global",
      settingsPath: globalSettingsPath,
      hookCopied,
      created,
      userPromptSubmitAdded,
      alreadyPresent: !userPromptSubmitAdded,
      agentGuardCopied,
      agentGuardInstalled,
      agentGuardPreToolUseAdded,
      agentGuardMarkerPreToolUseAdded,
      agentGuardUserPromptExpansionAdded,
    })}\n`
  );
  process.exit(0);
}
