#!/usr/bin/env bun
// hash-manifest.ts
// Write targets: --manifest <path> (agent-os-manifest.json; upsert only, never removes untouched entries)
// Computes SHA-256 hashes for a list of installed files and upserts them into the manifest.
// Standalone — also called by apply.ts inline; exposed here for testing and manual use.

export const SCRIPT_VERSION = "1.0.0";
const SCRIPT_NAME = "update-agent-os/hash-manifest";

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
import * as crypto from "node:crypto";

const projectRoot = getArg("project-root") ?? process.cwd();
const manifestPath = getArg("manifest");
const filesPath = getArg("files");

if (!manifestPath) fail(2, "E_USAGE", "--manifest is required", "Pass the path to the agent-os-manifest.json to update.");
if (!filesPath) fail(2, "E_USAGE", "--files is required", "Pass the path to a JSON array of {installedPath: string} objects.");

// ---- load files list ----

type FileEntry = { installedPath: string };

let files: FileEntry[];
try {
  const raw = fs.readFileSync(filesPath!, "utf8");
  files = JSON.parse(raw) as FileEntry[];
  if (!Array.isArray(files)) fail(4, "E_PARSE", "Files list must be a JSON array", "Fix the files list format.");
} catch (err) {
  fail(4, "E_PARSE", `Cannot parse files list at ${filesPath}`, "Ensure --files points to a valid JSON array.", { error: String(err) });
}

// ---- load existing manifest ----

type ManifestEntry = { "base-hash": string; updated: string };
type Manifest = { "schema-version": string; "last-updated": string; files: Record<string, ManifestEntry> };

let manifest: Manifest;
if (fs.existsSync(manifestPath!)) {
  let raw: string;
  try {
    raw = fs.readFileSync(manifestPath!, "utf8");
  } catch (err) {
    fail(5, "E_EXTERNAL", `Cannot read manifest at ${manifestPath}`, "Check file permissions.", { error: String(err) });
  }
  try {
    manifest = JSON.parse(raw!) as Manifest;
    if (!manifest.files || typeof manifest.files !== "object") manifest.files = {};
  } catch {
    // Invalid JSON — skip with advisory (do not corrupt)
    process.stdout.write(
      `AGENTOS_RESULT ${JSON.stringify({
        updated: 0,
        manifestPath,
        skipped: "manifest is not valid JSON; not modified",
      })}\n`
    );
    process.exit(0);
  }
} else {
  manifest = { "schema-version": "1", "last-updated": "", files: {} };
}

// ---- compute hashes and upsert ----

const now = new Date().toISOString();
let updatedCount = 0;

for (const entry of files) {
  const { installedPath } = entry;
  if (!installedPath) continue;

  if (!fs.existsSync(installedPath)) continue; // Skip missing files

  let hash: string;
  try {
    const content = fs.readFileSync(installedPath);
    hash = crypto.createHash("sha256").update(content).digest("hex");
  } catch {
    continue;
  }

  manifest.files[installedPath] = { "base-hash": hash, updated: now };
  updatedCount++;
}

manifest["last-updated"] = now;

// ---- write back ----

try {
  const dir = path.dirname(manifestPath!);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  assertNotProtected(manifestPath!);
  fs.writeFileSync(manifestPath!, JSON.stringify(manifest, null, 2) + "\n", "utf8");
} catch (err) {
  fail(5, "E_EXTERNAL", `Cannot write manifest to ${manifestPath}`, "Check filesystem permissions.", { error: String(err) });
}

process.stdout.write(
  `AGENTOS_RESULT ${JSON.stringify({ updated: updatedCount, manifestPath })}\n`
);
process.exit(0);
