#!/usr/bin/env bun
// parse-connector.ts
// Write targets: none (read-only)
// Reads a connector file, validates KEY= credentials are non-empty,
// and parses the services list.

export const SCRIPT_VERSION = "1.0.0";
const SCRIPT_NAME = "setup-connector/parse-connector";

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

function fail(code: string, message: string, hint: string, detail: Record<string, unknown> = {}): never {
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
  process.exit(code === "E_USAGE" ? 2 : code === "E_NOT_FOUND" ? 3 : code === "E_PARSE" ? 4 : 10);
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

const connectorPath = getArg("connector-path");
if (!connectorPath) {
  fail("E_USAGE", "--connector-path is required", "Pass the absolute path to the connector .md file.");
}

import * as fs from "node:fs";

if (!fs.existsSync(connectorPath)) {
  fail("E_NOT_FOUND", `Connector file not found: ${connectorPath}`, "Verify the path with /setup-connector <name>.");
}

let content: string;
try {
  content = fs.readFileSync(connectorPath, "utf8");
} catch (err) {
  fail("E_PARSE", `Cannot read connector file: ${connectorPath}`, "Check file permissions.", { error: String(err) });
}

// Parse Credentials section: lines matching KEY=value under ## Credentials
const credLines: string[] = [];
const missing: string[] = [];

const credSectionMatch = content.match(/##\s+Credentials\s*\n([\s\S]*?)(?:\n##\s|\s*$)/);
if (credSectionMatch) {
  const credBlock = credSectionMatch[1];
  for (const line of credBlock.split("\n")) {
    const kv = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)/);
    if (kv) {
      const key = kv[1];
      const value = kv[2].trim();
      credLines.push(key);
      if (!value) missing.push(key);
    }
  }
}

// Parse Services section: lines matching "- service-name" under ## Services
const services: string[] = [];
const svcSectionMatch = content.match(/##\s+Services\s*\n([\s\S]*?)(?:\n##\s|\s*$)/);
if (svcSectionMatch) {
  const svcBlock = svcSectionMatch[1];
  for (const line of svcBlock.split("\n")) {
    const svc = line.match(/^-\s+(\S+)/);
    if (svc && !svc[1].startsWith("#") && !svc[1].startsWith("//")) {
      services.push(svc[1]);
    }
  }
}

if (missing.length > 0) {
  process.stdout.write(
    `AGENTOS_RESULT ${JSON.stringify({ valid: false, missing, services })}\n`
  );
} else {
  process.stdout.write(
    `AGENTOS_RESULT ${JSON.stringify({ valid: true, missing: [], services })}\n`
  );
}
process.exit(0);
