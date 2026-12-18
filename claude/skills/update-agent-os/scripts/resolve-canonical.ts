#!/usr/bin/env bun
// resolve-canonical.ts
// Write targets:
//   <project-root>/skills-manifest.json (stale gastownhall URL rewrite only)
//   <manifest-output> (fetched canonical manifest JSON; caller-specified temp path)
// Resolves the canonical Agent OS manifest URL, checks for a stale registry URL,
// fetches the manifest, and reads the session-version stamp.

export const SCRIPT_VERSION = "1.0.0";
const SCRIPT_NAME = "update-agent-os/resolve-canonical";

const DEFAULT_CANONICAL_ROOT = "https://raw.githubusercontent.com/designgrappler/agent-os/main";
const STALE_ORG = "gastownhall";
const MANIFEST_FILENAME = "skills-manifest.json";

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
const canonicalRootOverride = getArg("canonical-root");
const manifestOutput = getArg("manifest-output");

if (!manifestOutput) {
  fail(2, "E_USAGE", "--manifest-output is required", "Pass a file path to write the fetched manifest to.");
}

const localManifestPath = path.join(projectRoot, MANIFEST_FILENAME);
const sessionVersionPath = path.join(homeDir, ".claude", ".session-version");

// 1. Read local manifest for canonical-registry override
let registryUrl: string = canonicalRootOverride
  ? `${canonicalRootOverride.replace(/\/$/, "")}/${MANIFEST_FILENAME}`
  : `${DEFAULT_CANONICAL_ROOT}/${MANIFEST_FILENAME}`;

let registryRewritten = false;
let localManifestData: Record<string, unknown> | null = null;

if (fs.existsSync(localManifestPath)) {
  let raw: string;
  try {
    raw = fs.readFileSync(localManifestPath, "utf8");
  } catch {
    // Ignore read errors; use default URL
    raw = "{}";
  }
  try {
    localManifestData = JSON.parse(raw) as Record<string, unknown>;
    const registryField = localManifestData["canonical-registry"];
    if (typeof registryField === "string") {
      // Check for stale gastownhall URL — always rewrite, even when --canonical-root overrides fetch URL
      if (registryField.includes(STALE_ORG)) {
        const newUrl = `https://raw.githubusercontent.com/designgrappler/agent-os/main/${MANIFEST_FILENAME}`;
        localManifestData["canonical-registry"] = newUrl;
        // Also fix key name: installed-version → release-version
        if ("installed-version" in localManifestData && !("release-version" in localManifestData)) {
          localManifestData["release-version"] = localManifestData["installed-version"];
          delete localManifestData["installed-version"];
        }
        try {
          assertNotProtected(localManifestPath);
          fs.writeFileSync(localManifestPath, JSON.stringify(localManifestData, null, 2) + "\n", "utf8");
          registryRewritten = true;
        } catch {
          // Non-fatal; continue with new URL
        }
        // Only override the fetch URL when no --canonical-root was given
        if (!canonicalRootOverride) registryUrl = newUrl;
      } else if (!canonicalRootOverride) {
        registryUrl = registryField;
      }
    }
  } catch {
    // Malformed local manifest; use default URL
  }
}

// 2. Read session-version stamp
let sessionVersion: string | null = null;
if (fs.existsSync(sessionVersionPath)) {
  try {
    sessionVersion = fs.readFileSync(sessionVersionPath, "utf8").trim();
  } catch {
    // Ignore
  }
}

// 3. Fetch canonical manifest
let manifestText: string;
try {
  if (registryUrl.startsWith("file://")) {
    // Local file for tests
    const filePath = registryUrl.replace("file://", "");
    if (!fs.existsSync(filePath)) {
      fail(5, "E_NETWORK", `Manifest not found at ${filePath}`, "Check the canonical-root path.");
    }
    manifestText = fs.readFileSync(filePath, "utf8");
  } else {
    const resp = await fetch(registryUrl, { signal: AbortSignal.timeout(30_000) });
    if (!resp.ok) {
      fail(5, "E_NETWORK", `Cannot reach canonical source at ${registryUrl} (HTTP ${resp.status})`, "Check your network connection and try again.");
    }
    manifestText = await resp.text();
  }
} catch (err) {
  if ((err as { code?: string }).code === "E_NETWORK") throw err;
  fail(5, "E_NETWORK", `Cannot reach the canonical source at ${registryUrl}. Check your network connection and try again.`, "Check your network connection and try again.", { error: String(err) });
}

// 4. Validate manifest JSON
let manifest: Record<string, unknown>;
try {
  manifest = JSON.parse(manifestText) as Record<string, unknown>;
} catch (err) {
  fail(4, "E_PARSE", `Canonical manifest at ${registryUrl} is not valid JSON`, "The canonical source may be temporarily unavailable.", { error: String(err) });
}

const canonicalVersion = (manifest["release-version"] as string | undefined) ?? null;
const versionMatch = sessionVersion !== null && canonicalVersion !== null && sessionVersion === canonicalVersion;

// 5. Write fetched manifest to output path
try {
  const dir = path.dirname(manifestOutput!);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  assertNotProtected(manifestOutput!);
  fs.writeFileSync(manifestOutput!, manifestText, "utf8");
} catch (err) {
  fail(5, "E_EXTERNAL", `Cannot write manifest to ${manifestOutput}`, "Check filesystem permissions.", { error: String(err) });
}

process.stdout.write(
  `AGENTOS_RESULT ${JSON.stringify({
    url: registryUrl,
    manifestWritten: manifestOutput,
    sessionVersion,
    canonicalVersion,
    versionMatch,
    registryRewritten,
  })}\n`
);
process.exit(0);
