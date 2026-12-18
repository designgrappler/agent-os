#!/usr/bin/env bun
// resolve-release-version.ts
// Write targets: skills-manifest.json (release-version field only, never created if absent)
// Implements the registry → local cache → "unknown" fallback chain.
// Writes the resolved version to skills-manifest.json if present.

export const SCRIPT_VERSION = "1.0.0";
const SCRIPT_NAME = "install-agent-scaffold/resolve-release-version";

const DEFAULT_REGISTRY = "https://raw.githubusercontent.com/designgrappler/agent-os/main/skills-manifest.json";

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
// Allow test override for the canonical registry URL
const canonicalRoot = getArg("canonical-root");

const manifestPath = path.join(projectRoot, "skills-manifest.json");

// Determine registry URL from project manifest or default
let registryUrl = DEFAULT_REGISTRY;
if (fs.existsSync(manifestPath)) {
  try {
    const m = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (typeof m["canonical-registry"] === "string") {
      registryUrl = m["canonical-registry"];
    }
  } catch {
    // ignore parse errors — will use default
  }
}

if (canonicalRoot) {
  // Test override: construct URL from canonical root
  registryUrl = canonicalRoot.endsWith("/")
    ? `${canonicalRoot}skills-manifest.json`
    : `${canonicalRoot}/skills-manifest.json`;
}

// Fallback chain: registry → local cache → "unknown"
let releaseVersion = "unknown";
let source = "offline-fallback";

// 1. Try registry
try {
  const resp = await fetch(registryUrl, { signal: AbortSignal.timeout(30_000) });
  if (resp.ok) {
    const data = await resp.json() as Record<string, unknown>;
    if (typeof data["release-version"] === "string") {
      releaseVersion = data["release-version"];
      source = "registry";
    }
  }
} catch {
  // fall through to local cache
}

if (releaseVersion === "unknown") {
  // 2. Try local cache
  const localCache = path.join(homeDir, ".claude", "skills-manifest.json");
  if (fs.existsSync(localCache)) {
    try {
      const data = JSON.parse(fs.readFileSync(localCache, "utf8")) as Record<string, unknown>;
      if (typeof data["release-version"] === "string") {
        releaseVersion = data["release-version"];
        source = "local-cache";
      }
    } catch {
      // fall through to unknown
    }
  }
}

// Write to project skills-manifest.json if it exists (never create)
if (fs.existsSync(manifestPath)) {
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch {
    // malformed — skip write, report
    process.stdout.write(
      `AGENTOS_RESULT ${JSON.stringify({ releaseVersion, source, written: false, reason: "malformed-json" })}\n`
    );
    process.exit(0);
  }
  assertNotProtected(manifestPath);
  manifest["release-version"] = releaseVersion;
  try {
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  } catch (err) {
    fail(5, "E_EXTERNAL", `Cannot write ${manifestPath}`, "Check filesystem permissions.", { error: String(err) });
  }
  process.stdout.write(
    `AGENTOS_RESULT ${JSON.stringify({ releaseVersion, source, written: true })}\n`
  );
} else {
  process.stdout.write(
    `AGENTOS_RESULT ${JSON.stringify({ releaseVersion, source, written: false, reason: "manifest-absent" })}\n`
  );
}

process.exit(0);
