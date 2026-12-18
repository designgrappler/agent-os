import { test, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

const SCRIPT_DIR = import.meta.dir;
const FIXTURES_DIR = path.join(SCRIPT_DIR, "__fixtures__");
const MARK_SCRIPT = path.join(SCRIPT_DIR, "mark-connector-active.ts");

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
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agentos-mark-active-test-"));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function makeConnectorsMd(name: string): string {
  return path.join(tmpDir, "connectors.md");
}

function writeConnectorsMd(name: string): string {
  const p = path.join(tmpDir, "connectors.md");
  fs.writeFileSync(p, `# Connectors\n\n## ${name}\n- **Type:** google-workspace\n- **Status:** pending\n- **Notes:** not yet\n`, "utf8");
  return p;
}

// ---- mark-connector-active.ts ----

test("mark-connector-active: --version", async () => {
  const { stdout, exitCode } = await run(MARK_SCRIPT, ["--version"]);
  expect(exitCode).toBe(0);
  const result = parseResult(stdout);
  expect(result.script).toBe("setup-connector/mark-connector-active");
  expect(result.version).toBe("1.0.0");
});

test("mark-connector-active: happy path updates status and notes", async () => {
  const mdPath = writeConnectorsMd("my-connector");
  const { stdout, exitCode } = await run(MARK_SCRIPT, [
    "--connectors-md", mdPath,
    "--name", "my-connector",
    "--count", "2",
    "--project-root", tmpDir,
  ]);
  expect(exitCode).toBe(0);
  const result = parseResult(stdout);
  expect(result.updated).toBe(true);
  const content = fs.readFileSync(mdPath, "utf8");
  expect(content).toContain("**Status:** active");
  expect(content).toContain("2 services");
});

test("mark-connector-active: connector not found exits 3", async () => {
  const mdPath = writeConnectorsMd("other-connector");
  const contentBefore = fs.readFileSync(mdPath, "utf8");
  const { stderr, exitCode } = await run(MARK_SCRIPT, [
    "--connectors-md", mdPath,
    "--name", "nonexistent",
    "--count", "1",
    "--project-root", tmpDir,
  ]);
  expect(exitCode).toBe(3);
  const err = parseError(stderr);
  expect(err.code).toBe("E_NOT_FOUND");
  // File unchanged on failure
  expect(fs.readFileSync(mdPath, "utf8")).toBe(contentBefore);
});

test("mark-connector-active: file not found exits 3", async () => {
  const { exitCode, stderr } = await run(MARK_SCRIPT, [
    "--connectors-md", path.join(tmpDir, "nonexistent.md"),
    "--name", "test",
    "--count", "1",
    "--project-root", tmpDir,
  ]);
  expect(exitCode).toBe(3);
  const err = parseError(stderr);
  expect(err.code).toBe("E_NOT_FOUND");
});

test("mark-connector-active: protected-path CLAUDE.md exits 3", async () => {
  const projectRoot = tmpDir;
  const claudeMd = path.join(projectRoot, "CLAUDE.md");
  fs.writeFileSync(claudeMd, "protected", "utf8");
  const { exitCode, stderr } = await run(MARK_SCRIPT, [
    "--connectors-md", claudeMd,
    "--name", "x",
    "--count", "1",
    "--project-root", projectRoot,
  ]);
  expect(exitCode).toBe(3);
  const err = parseError(stderr);
  expect(err.code).toBe("E_PROTECTED_PATH");
});

test("mark-connector-active: forced failure leaves file byte-identical", async () => {
  const mdPath = writeConnectorsMd("other-connector");
  const contentBefore = fs.readFileSync(mdPath, "utf8");
  await run(MARK_SCRIPT, [
    "--connectors-md", mdPath,
    "--name", "nonexistent-connector",
    "--count", "1",
    "--project-root", tmpDir,
  ]);
  expect(fs.readFileSync(mdPath, "utf8")).toBe(contentBefore);
});

test("mark-connector-active: missing required args exits 2", async () => {
  const { exitCode } = await run(MARK_SCRIPT, []);
  expect(exitCode).toBe(2);
});
