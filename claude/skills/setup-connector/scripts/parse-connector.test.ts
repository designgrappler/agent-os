import { test, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

const SCRIPT_DIR = import.meta.dir;
const FIXTURES_DIR = path.join(SCRIPT_DIR, "__fixtures__");
const PARSE_SCRIPT = path.join(SCRIPT_DIR, "parse-connector.ts");

async function run(scriptPath: string, args: string[]): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const proc = Bun.spawn(["bun", "run", scriptPath, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  const exitCode = await proc.exited;
  return { stdout, stderr, exitCode };
}

function parseResult(stdout: string): Record<string, unknown> {
  const line = stdout.split("\n").find((l) => l.startsWith("AGENTOS_RESULT "));
  if (!line) throw new Error(`No AGENTOS_RESULT line in stdout: ${stdout}`);
  return JSON.parse(line.slice("AGENTOS_RESULT ".length));
}

function parseError(stderr: string): Record<string, unknown> {
  const line = stderr.split("\n").find((l) => l.startsWith("AGENTOS_ERROR "));
  if (!line) throw new Error(`No AGENTOS_ERROR line in stderr: ${stderr}`);
  return JSON.parse(line.slice("AGENTOS_ERROR ".length));
}

// ---- parse-connector.ts ----

test("parse-connector: --version", async () => {
  const { stdout, exitCode } = await run(PARSE_SCRIPT, ["--version"]);
  expect(exitCode).toBe(0);
  const result = parseResult(stdout);
  expect(result.script).toBe("setup-connector/parse-connector");
  expect(result.version).toBe("1.0.0");
});

test("parse-connector: happy path valid connector", async () => {
  const { stdout, exitCode } = await run(PARSE_SCRIPT, [
    "--connector-path", path.join(FIXTURES_DIR, "valid-connector.md"),
  ]);
  expect(exitCode).toBe(0);
  const result = parseResult(stdout);
  expect(result.valid).toBe(true);
  expect(result.missing).toEqual([]);
  expect((result.services as string[]).sort()).toEqual(["gmail", "google-drive"].sort());
});

test("parse-connector: missing credentials returns domain-negative (exit 0, valid:false)", async () => {
  const { stdout, exitCode } = await run(PARSE_SCRIPT, [
    "--connector-path", path.join(FIXTURES_DIR, "missing-creds-connector.md"),
  ]);
  expect(exitCode).toBe(0);
  const result = parseResult(stdout);
  expect(result.valid).toBe(false);
  expect((result.missing as string[]).length).toBeGreaterThan(0);
});

test("parse-connector: file not found exits 3", async () => {
  const { stderr, exitCode } = await run(PARSE_SCRIPT, [
    "--connector-path", "/nonexistent/path/connector.md",
  ]);
  expect(exitCode).toBe(3);
  const err = parseError(stderr);
  expect(err.code).toBe("E_NOT_FOUND");
});

test("parse-connector: missing --connector-path exits 2", async () => {
  const { stderr, exitCode } = await run(PARSE_SCRIPT, []);
  expect(exitCode).toBe(2);
  const err = parseError(stderr);
  expect(err.code).toBe("E_USAGE");
});

test("parse-connector: secret value does not appear in stdout or stderr", async () => {
  const { stdout, stderr } = await run(PARSE_SCRIPT, [
    "--connector-path", path.join(FIXTURES_DIR, "valid-connector.md"),
  ]);
  expect(stdout).not.toContain("sentinel-secret-value-do-not-log");
  expect(stderr).not.toContain("sentinel-secret-value-do-not-log");
});
