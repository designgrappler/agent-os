#!/usr/bin/env bun
// register-mcp.ts
// Write targets: ~/.claude.json (via claude mcp add-json CLI, never directly)
// Resolves service entries from the internal service map, reads MCP_CLIENT_SECRET
// from the connector file (never from env, never logged), and registers each
// service via `claude mcp add-json --scope user`. Stops on first failure.

export const SCRIPT_VERSION = "1.0.0";
const SCRIPT_NAME = "setup-connector/register-mcp";

// ---- service map (copy of SKILL.md Step 5 prose) ----

const SERVICE_MAP: Record<string, { serverName: string; url: string }> = {
  gmail: { serverName: "gmail", url: "https://gmailmcp.googleapis.com/mcp/v1" },
  "google-drive": { serverName: "google-drive", url: "https://drivemcp.googleapis.com/mcp/v1" },
  "google-docs": { serverName: "google-docs", url: "https://docsmcp.googleapis.com/mcp/v1" },
  "google-sheets": { serverName: "google-sheets", url: "https://sheetsmcp.googleapis.com/mcp/v1" },
  "google-slides": { serverName: "google-slides", url: "https://slidesmcp.googleapis.com/mcp/v1" },
  "google-calendar": { serverName: "google-calendar", url: "https://calendarmcp.googleapis.com/mcp/v1" },
  "google-chat": { serverName: "google-chat", url: "https://chatmcp.googleapis.com/mcp/v1" },
  "google-people": { serverName: "google-people", url: "https://people.googleapis.com/mcp/v1" },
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

// ---- main ----

import * as fs from "node:fs";

const connectorPath = getArg("connector-path");
if (!connectorPath) {
  fail(2, "E_USAGE", "--connector-path is required", "Pass the absolute path to the connector .md file.");
}

const claudeBin = getArg("claude-bin") ?? "claude";

if (!fs.existsSync(connectorPath)) {
  fail(3, "E_NOT_FOUND", `Connector file not found: ${connectorPath}`, "Verify the path with /setup-connector <name>.");
}

let content: string;
try {
  content = fs.readFileSync(connectorPath, "utf8");
} catch (err) {
  fail(4, "E_PARSE", `Cannot read connector file: ${connectorPath}`, "Check file permissions.", { error: String(err) });
}

// Parse services list
const services: string[] = [];
const svcSectionMatch = content.match(/##\s+Services\s*\n([\s\S]*?)(?:\n##\s|\s*$)/);
if (svcSectionMatch) {
  for (const line of svcSectionMatch[1].split("\n")) {
    const svc = line.match(/^-\s+(\S+)/);
    if (svc && !svc[1].startsWith("#")) services.push(svc[1]);
  }
}
if (services.length === 0) {
  fail(2, "E_USAGE", "No services found in connector file", "Add at least one service under the ## Services section.");
}

// Read credential values — never log them
const credMap: Record<string, string> = {};
const credSectionMatch = content.match(/##\s+Credentials\s*\n([\s\S]*?)(?:\n##\s|\s*$)/);
if (credSectionMatch) {
  for (const line of credSectionMatch[1].split("\n")) {
    const kv = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)/);
    if (kv) credMap[kv[1]] = kv[2].trim();
  }
}

const clientSecret = credMap["MCP_CLIENT_SECRET"];
const clientId = credMap["CLIENT_ID"] ?? credMap["MCP_CLIENT_ID"] ?? "";

if (!clientSecret) {
  fail(2, "E_USAGE", "MCP_CLIENT_SECRET is missing or empty in connector file", "Fill in the credentials section of the connector file and re-run.");
}

// Register each service — secret passes through env only
const completed: string[] = [];

for (const svcName of services) {
  const entry = SERVICE_MAP[svcName];
  if (!entry) {
    if (completed.length > 0) {
      fail(6, "E_PARTIAL", `Unknown service: ${svcName}`, `Supported services: ${Object.keys(SERVICE_MAP).join(", ")}`, { completed });
    }
    fail(5, "E_EXTERNAL", `Unknown service: ${svcName}`, `Supported services: ${Object.keys(SERVICE_MAP).join(", ")}`);
  }

  const entryJson = JSON.stringify({
    type: "http",
    url: entry.url,
    oauth: { clientId, callbackPort: 8080 },
  });

  const proc = Bun.spawnSync([claudeBin, "mcp", "add-json", entry.serverName, entryJson, "--scope", "user"], {
    env: { ...process.env, MCP_CLIENT_SECRET: clientSecret },
    stdout: "pipe",
    stderr: "pipe",
  });

  if (proc.exitCode !== 0) {
    const errText = proc.stderr ? new TextDecoder().decode(proc.stderr) : "";
    if (completed.length > 0) {
      fail(6, "E_PARTIAL", `Registration failed for service: ${svcName}`, "Check claude CLI output above. Already-registered services are not rolled back.", {
        completed,
        failed: svcName,
        // Strip any secret from error text before logging
        cliError: errText.replaceAll(clientSecret, "[REDACTED]"),
      });
    }
    fail(5, "E_EXTERNAL", `Registration failed for service: ${svcName}`, "Check claude CLI output. Verify MCP_CLIENT_SECRET is correct.", {
      failed: svcName,
      cliError: errText.replaceAll(clientSecret, "[REDACTED]"),
    });
  }

  completed.push(entry.serverName);
  process.stdout.write(`Registered ${entry.serverName} ... done\n`);
}

process.stdout.write(
  `AGENTOS_RESULT ${JSON.stringify({ registered: completed })}\n`
);
process.exit(0);
