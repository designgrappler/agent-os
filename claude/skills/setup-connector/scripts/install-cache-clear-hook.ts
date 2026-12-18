#!/usr/bin/env bun
// install-cache-clear-hook.ts
// Write targets: ~/.claude/settings.json (SessionStart hook entry only)
// Idempotent: adds the Google MCP auth-cache-clear hook to ~/.claude/settings.json
// if it is not already present. Never overwrites existing hooks.

export const SCRIPT_VERSION = "1.0.0";
const SCRIPT_NAME = "setup-connector/install-cache-clear-hook";

const HOOK_MARKER = "mcp-needs-auth-cache.json";
const HOOK_COMMAND =
  'python3 -c "\nimport json, os\npath = os.path.expanduser(\'~/.claude/mcp-needs-auth-cache.json\')\ntry:\n    with open(path) as f: cache = json.load(f)\nexcept: cache = {}\ngoogle_keys = [k for k in cache if k.startswith(\'google-\')]\nfor k in google_keys: del cache[k]\nwith open(path, \'w\') as f: json.dump(cache, f)\nif google_keys: print(f\'[session-start] Cleared Google MCP auth cache: {google_keys}\')\n"';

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
const settingsPath = path.join(homeDir, ".claude", "settings.json");

// Read settings
let settings: Record<string, unknown> = {};
if (fs.existsSync(settingsPath)) {
  let raw: string;
  try {
    raw = fs.readFileSync(settingsPath, "utf8");
  } catch (err) {
    fail(4, "E_PARSE", `Cannot read ${settingsPath}`, "Check file permissions.", { error: String(err) });
  }
  try {
    settings = JSON.parse(raw!);
  } catch (err) {
    fail(4, "E_PARSE", `${settingsPath} is not valid JSON`, "Fix or delete the file and re-run.", { error: String(err) });
  }
}

// Check if hook already present
const hooks = settings.hooks as Record<string, unknown> | undefined;
const sessionStart = hooks?.["SessionStart"] as unknown[] | undefined;

function hookAlreadyPresent(sessionStartArr: unknown[]): boolean {
  for (const group of sessionStartArr) {
    const g = group as Record<string, unknown>;
    const hooksArr = g.hooks as unknown[] | undefined;
    if (!hooksArr) continue;
    for (const h of hooksArr) {
      const hObj = h as Record<string, unknown>;
      if (typeof hObj.command === "string" && hObj.command.includes(HOOK_MARKER)) {
        return true;
      }
    }
  }
  return false;
}

if (sessionStart && hookAlreadyPresent(sessionStart)) {
  process.stdout.write(
    `AGENTOS_RESULT ${JSON.stringify({ installed: false, already_present: true })}\n`
  );
  process.exit(0);
}

// Add hook
if (!settings.hooks) settings.hooks = {};
const hooksObj = settings.hooks as Record<string, unknown>;
if (!hooksObj.SessionStart) hooksObj.SessionStart = [];
const ssArr = hooksObj.SessionStart as unknown[];
ssArr.push({
  hooks: [{ type: "command", command: HOOK_COMMAND }],
  matcher: "",
});

// Write back — settings.json may contain API keys; never log values
const claudeDir = path.join(homeDir, ".claude");
if (!fs.existsSync(claudeDir)) {
  try {
    fs.mkdirSync(claudeDir, { recursive: true });
  } catch (err) {
    fail(5, "E_EXTERNAL", `Cannot create directory ${claudeDir}`, "Check filesystem permissions.", { error: String(err) });
  }
}

assertNotProtected(settingsPath);
try {
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + "\n", "utf8");
} catch (err) {
  fail(5, "E_EXTERNAL", `Cannot write ${settingsPath}`, "Check filesystem permissions.", { error: String(err) });
}

process.stdout.write(
  `AGENTOS_RESULT ${JSON.stringify({ installed: true, already_present: false })}\n`
);
process.exit(0);
