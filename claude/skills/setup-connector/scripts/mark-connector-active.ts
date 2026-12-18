#!/usr/bin/env bun
// mark-connector-active.ts
// Write targets: docs/context/connectors.md (or --connectors-md path)
// Updates the ## <name> section status to active and sets N services note.
// Never writes if the connector section is not found.

export const SCRIPT_VERSION = "1.0.0";
const SCRIPT_NAME = "setup-connector/mark-connector-active";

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

// ---- assertNotProtected ----

import * as path from "node:path";
import * as fs from "node:fs";

function assertNotProtected(targetPath: string, projectRoot: string): void {
  const resolved = path.resolve(projectRoot, targetPath);
  let realPath: string;
  try {
    realPath = fs.realpathSync(resolved);
  } catch {
    realPath = resolved;
  }
  let resolvedRoot: string;
  try {
    resolvedRoot = fs.realpathSync(projectRoot);
  } catch {
    resolvedRoot = projectRoot;
  }
  const rel = path.relative(resolvedRoot, realPath);

  const isProtected =
    rel === "CLAUDE.md" ||
    rel === "claude" ||
    rel.startsWith("claude" + path.sep) ||
    rel.startsWith("claude/") ||
    rel.startsWith(".claude" + path.sep + "agents" + path.sep) ||
    rel.startsWith(".claude/agents/") ||
    rel.startsWith(".claude" + path.sep + "skills" + path.sep) ||
    rel.startsWith(".claude/skills/") ||
    rel === "docs/tasks.json" ||
    rel === path.join("docs", "tasks.json") ||
    [
      "docs/context/product.md",
      "docs/context/CONVENTIONS.md",
      "docs/context/tasks-schema.md",
      "docs/context/temp-architectural-assessment.md",
    ].some((p) => rel === p || rel === p.replace(/\//g, path.sep));

  if (isProtected) {
    fail(3, "E_PROTECTED_PATH",
      `Refusing to write protected path: ${rel}`,
      "This path is managed by Agent OS configuration guards. No write was made.",
      { resolved: realPath }
    );
  }
}

// ---- main ----

const connectorsMdArg = getArg("connectors-md");
const name = getArg("name");
const countArg = getArg("count");
const projectRoot = getArg("project-root") ?? process.cwd();

if (!connectorsMdArg) fail(2, "E_USAGE", "--connectors-md is required", "Pass the path to connectors.md.");
if (!name) fail(2, "E_USAGE", "--name is required", "Pass the connector name (the ## heading in connectors.md).");
if (!countArg) fail(2, "E_USAGE", "--count is required", "Pass the number of registered services.");

const count = parseInt(countArg!, 10);
if (isNaN(count) || count < 0) fail(2, "E_USAGE", "--count must be a non-negative integer", "Pass the number of registered services.");

assertNotProtected(connectorsMdArg!, projectRoot);

if (!fs.existsSync(connectorsMdArg!)) {
  fail(3, "E_NOT_FOUND", `connectors.md not found: ${connectorsMdArg}`, "Create the file or check the path.");
}

let content: string;
try {
  content = fs.readFileSync(connectorsMdArg!, "utf8");
} catch (err) {
  fail(4, "E_PARSE", `Cannot read ${connectorsMdArg}`, "Check file permissions.", { error: String(err) });
}

// Find the ## <name> section
const sectionRegex = new RegExp(`(##\\s+${escapeRegex(name!)}\\b[\\s\\S]*?)(?=\\n##\\s|\\s*$)`);
const match = content.match(sectionRegex);
if (!match) {
  fail(3, "E_NOT_FOUND",
    `Connector section "## ${name}" not found in ${connectorsMdArg}`,
    "Verify the connector name and that the section exists in connectors.md."
  );
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Update Status and Notes lines within the section
let section = match[1];
section = section.replace(
  /(\*\*Status:\*\*)\s*.*/,
  `$1 active`
);
section = section.replace(
  /(\*\*Notes:\*\*)\s*.*/,
  `$1 ${count} service${count === 1 ? "" : "s"} configured — authenticate with /mcp`
);

// If Status line not found, fail before writing
if (!section.includes("**Status:** active")) {
  fail(4, "E_PARSE", `Could not update Status field in connector section "## ${name}"`,
    "Verify the connector file has a '- **Status:**' line under the section heading.",
    { section: section.slice(0, 200) }
  );
}

const newContent = content.replace(sectionRegex, section);

try {
  fs.writeFileSync(connectorsMdArg!, newContent, "utf8");
} catch (err) {
  fail(5, "E_EXTERNAL", `Cannot write ${connectorsMdArg}`, "Check filesystem permissions.", { error: String(err) });
}

process.stdout.write(
  `AGENTOS_RESULT ${JSON.stringify({ updated: true, name, count })}\n`
);
process.exit(0);
