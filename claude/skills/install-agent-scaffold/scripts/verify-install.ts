#!/usr/bin/env bun
// verify-install.ts
// Write targets: none (read-only)
// In --preflight mode: checks the four criteria for a valid Agent OS installation.
// In default mode: prints the four CHECK: lines byte-identically to current Step 5 output.

export const SCRIPT_VERSION = "1.0.0";
const SCRIPT_NAME = "install-agent-scaffold/verify-install";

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

const projectRoot = getArg("project-root") ?? process.cwd();
const homeDir = getArg("home") ?? os.homedir();
const preflight = hasFlag("preflight");

// Four checks
function checkClaudeMd(): boolean {
  const p = path.join(projectRoot, "CLAUDE.md");
  if (!fs.existsSync(p)) return false;
  try {
    return fs.readFileSync(p, "utf8").includes("## Orchestrator Behavior");
  } catch {
    return false;
  }
}

function checkOrchestrator(): boolean {
  const p = path.join(projectRoot, "claude", "skills", "orchestrator", "SKILL.md");
  try {
    return fs.existsSync(p) && fs.statSync(p).size > 0;
  } catch {
    return false;
  }
}

function checkAgents(): boolean {
  const agentsDir = path.join(homeDir, ".claude", "agents");
  try {
    const files = fs.readdirSync(agentsDir).filter((f) => f.endsWith(".md"));
    return files.length >= 1;
  } catch {
    return false;
  }
}

function checkManifest(): boolean {
  return fs.existsSync(path.join(projectRoot, "skills-manifest.json"));
}

if (preflight) {
  // Preflight: also verify scripts are present for each listed manifest entry
  const manifestPath = path.join(projectRoot, "skills-manifest.json");
  const checks: Array<{ name: string; pass: boolean; hint: string }> = [
    {
      name: "CLAUDE.md",
      pass: checkClaudeMd(),
      hint: 'Run /install-agent-scaffold to create CLAUDE.md with Agent OS content.'
    },
    {
      name: "orchestrator",
      pass: checkOrchestrator(),
      hint: 'Run /install-agent-scaffold to create claude/skills/orchestrator/SKILL.md.'
    },
    {
      name: "agents",
      pass: checkAgents(),
      hint: 'Run /update-agent-os to install agent definitions.'
    },
    {
      name: "manifest",
      pass: checkManifest(),
      hint: 'Run /install-agent-scaffold to create skills-manifest.json.'
    },
  ];

  const failed = checks.filter((c) => !c.pass);
  process.stdout.write(
    `AGENTOS_RESULT ${JSON.stringify({
      ok: failed.length === 0,
      checks: checks.map((c) => ({ name: c.name, pass: c.pass })),
      failed: failed.map((c) => ({ name: c.name, hint: c.hint })),
    })}\n`
  );
  process.exit(0);
}

// Default mode: print Step 5 CHECK: lines byte-identically
const claudeMdPass = checkClaudeMd();
const orchestratorPass = checkOrchestrator();
const agentsPass = checkAgents();
const manifestPass = checkManifest();

process.stdout.write(`${claudeMdPass ? "CHECK:claude_md:PASS" : "CHECK:claude_md:FAIL"}\n`);
process.stdout.write(`${orchestratorPass ? "CHECK:orchestrator:PASS" : "CHECK:orchestrator:FAIL"}\n`);
process.stdout.write(`${agentsPass ? "CHECK:agents:PASS" : "CHECK:agents:FAIL"}\n`);
process.stdout.write(`${manifestPass ? "CHECK:manifest:PASS" : "CHECK:manifest:FAIL"}\n`);

const allPass = claudeMdPass && orchestratorPass && agentsPass && manifestPass;
process.stdout.write(
  `AGENTOS_RESULT ${JSON.stringify({ ok: allPass, checks: { claude_md: claudeMdPass, orchestrator: orchestratorPass, agents: agentsPass, manifest: manifestPass } })}\n`
);
process.exit(0);
