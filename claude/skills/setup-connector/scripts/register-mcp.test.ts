import { test, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

const SCRIPT_DIR = import.meta.dir;
const FIXTURES_DIR = path.join(SCRIPT_DIR, "__fixtures__");
const REGISTER_SCRIPT = path.join(SCRIPT_DIR, "register-mcp.ts");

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

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agentos-register-mcp-test-"));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// A stub claude binary that always exits 0 and prints its args
function makeStubClaude(exitCode: number, stdoutMsg: string): string {
  const stubPath = path.join(tmpDir, "claude-stub");
  fs.writeFileSync(stubPath,
    `#!/usr/bin/env bash\necho "${stdoutMsg}"\nexit ${exitCode}\n`,
    { mode: 0o755 }
  );
  return stubPath;
}

// ---- register-mcp.ts ----

test("register-mcp: --version", async () => {
  const { stdout, exitCode } = await run(REGISTER_SCRIPT, ["--version"]);
  expect(exitCode).toBe(0);
  const result = parseResult(stdout);
  expect(result.script).toBe("setup-connector/register-mcp");
  expect(result.version).toBe("1.0.0");
});

test("register-mcp: happy path with stub claude succeeds", async () => {
  const stub = makeStubClaude(0, "");
  const { stdout, exitCode } = await run(REGISTER_SCRIPT, [
    "--connector-path", path.join(FIXTURES_DIR, "valid-connector.md"),
    "--claude-bin", stub,
  ]);
  expect(exitCode).toBe(0);
  const result = parseResult(stdout);
  expect(Array.isArray(result.registered)).toBe(true);
  expect((result.registered as string[]).length).toBeGreaterThan(0);
});

test("register-mcp: connector file not found exits 3", async () => {
  const { exitCode, stderr } = await run(REGISTER_SCRIPT, [
    "--connector-path", "/nonexistent/connector.md",
    "--claude-bin", "echo",
  ]);
  expect(exitCode).toBe(3);
  const err = parseError(stderr);
  expect(err.code).toBe("E_NOT_FOUND");
});

test("register-mcp: missing --connector-path exits 2", async () => {
  const { exitCode } = await run(REGISTER_SCRIPT, ["--claude-bin", "echo"]);
  expect(exitCode).toBe(2);
});

test("register-mcp: failed registration with stub exits 5 (no prior successes)", async () => {
  const stub = makeStubClaude(1, "");
  const { exitCode, stderr } = await run(REGISTER_SCRIPT, [
    "--connector-path", path.join(FIXTURES_DIR, "valid-connector.md"),
    "--claude-bin", stub,
  ]);
  expect(exitCode).toBe(5);
  const err = parseError(stderr);
  expect(err.code).toBe("E_EXTERNAL");
});

test("register-mcp: secret does not appear in stdout or stderr", async () => {
  const stub = makeStubClaude(0, "");
  const { stdout, stderr } = await run(REGISTER_SCRIPT, [
    "--connector-path", path.join(FIXTURES_DIR, "valid-connector.md"),
    "--claude-bin", stub,
  ]);
  expect(stdout).not.toContain("sentinel-secret-value-do-not-log");
  expect(stderr).not.toContain("sentinel-secret-value-do-not-log");
});

test("register-mcp: missing credentials exits 2", async () => {
  const stub = makeStubClaude(0, "");
  const { exitCode, stderr } = await run(REGISTER_SCRIPT, [
    "--connector-path", path.join(FIXTURES_DIR, "missing-creds-connector.md"),
    "--claude-bin", stub,
  ]);
  expect(exitCode).toBe(2);
});
