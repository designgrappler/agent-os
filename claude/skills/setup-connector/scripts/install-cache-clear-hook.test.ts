import { test, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

const SCRIPT_DIR = import.meta.dir;
const FIXTURES_DIR = path.join(SCRIPT_DIR, "__fixtures__");
const INSTALL_HOOK_SCRIPT = path.join(SCRIPT_DIR, "install-cache-clear-hook.ts");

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

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agentos-install-hook-test-"));
  fs.mkdirSync(path.join(tmpDir, ".claude"), { recursive: true });
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ---- install-cache-clear-hook.ts ----

test("install-cache-clear-hook: --version", async () => {
  const { stdout, exitCode } = await run(INSTALL_HOOK_SCRIPT, ["--version"]);
  expect(exitCode).toBe(0);
  const result = parseResult(stdout);
  expect(result.script).toBe("setup-connector/install-cache-clear-hook");
  expect(result.version).toBe("1.0.0");
});

test("install-cache-clear-hook: happy path installs hook when absent", async () => {
  const { stdout, exitCode } = await run(INSTALL_HOOK_SCRIPT, ["--home", tmpDir]);
  expect(exitCode).toBe(0);
  const result = parseResult(stdout);
  expect(result.installed).toBe(true);
  expect(result.already_present).toBe(false);

  const settingsPath = path.join(tmpDir, ".claude", "settings.json");
  expect(fs.existsSync(settingsPath)).toBe(true);
  const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  expect(settings.hooks?.SessionStart).toBeDefined();
  const sessionStart = settings.hooks.SessionStart as unknown[];
  const hasHook = sessionStart.some((g: unknown) => {
    const group = g as Record<string, unknown>;
    const hooks = group.hooks as unknown[];
    return hooks?.some((h: unknown) => {
      const hObj = h as Record<string, unknown>;
      return typeof hObj.command === "string" && hObj.command.includes("mcp-needs-auth-cache.json");
    });
  });
  expect(hasHook).toBe(true);
});

test("install-cache-clear-hook: idempotent second run reports already_present", async () => {
  await run(INSTALL_HOOK_SCRIPT, ["--home", tmpDir]);
  const { stdout: stdout2, exitCode: exitCode2 } = await run(INSTALL_HOOK_SCRIPT, ["--home", tmpDir]);
  expect(exitCode2).toBe(0);
  const result2 = parseResult(stdout2);
  expect(result2.installed).toBe(false);
  expect(result2.already_present).toBe(true);
});

test("install-cache-clear-hook: idempotent second run does not add duplicate hook", async () => {
  await run(INSTALL_HOOK_SCRIPT, ["--home", tmpDir]);
  await run(INSTALL_HOOK_SCRIPT, ["--home", tmpDir]);
  const settingsPath = path.join(tmpDir, ".claude", "settings.json");
  const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  const sessionStart = settings.hooks.SessionStart as unknown[];
  let count = 0;
  for (const g of sessionStart) {
    const group = g as Record<string, unknown>;
    const hooks = group.hooks as unknown[];
    for (const h of hooks) {
      const hObj = h as Record<string, unknown>;
      if (typeof hObj.command === "string" && hObj.command.includes("mcp-needs-auth-cache.json")) {
        count++;
      }
    }
  }
  expect(count).toBe(1);
});

test("install-cache-clear-hook: malformed settings.json exits 4", async () => {
  const settingsPath = path.join(tmpDir, ".claude", "settings.json");
  fs.writeFileSync(settingsPath, "{ not valid json }", "utf8");
  const contentBefore = fs.readFileSync(settingsPath, "utf8");
  const { exitCode, stderr } = await run(INSTALL_HOOK_SCRIPT, ["--home", tmpDir]);
  expect(exitCode).toBe(4);
  // File must remain byte-identical after failure
  const contentAfter = fs.readFileSync(settingsPath, "utf8");
  expect(contentAfter).toBe(contentBefore);
});

test("install-cache-clear-hook: does not log secret values from existing settings", async () => {
  const settingsPath = path.join(tmpDir, ".claude", "settings.json");
  const settings = { ANTHROPIC_AUTH_TOKEN: "super-secret-api-key-sentinel", hooks: {} };
  fs.writeFileSync(settingsPath, JSON.stringify(settings), "utf8");
  const { stdout, stderr } = await run(INSTALL_HOOK_SCRIPT, ["--home", tmpDir]);
  expect(stdout).not.toContain("super-secret-api-key-sentinel");
  expect(stderr).not.toContain("super-secret-api-key-sentinel");
});

// ============================================================
// assertNotProtected guard presence test
// ============================================================

test("install-cache-clear-hook: assertNotProtected guard is present in source", () => {
  const src = fs.readFileSync(INSTALL_HOOK_SCRIPT, "utf8");
  expect(src).toContain("assertNotProtected");
  expect(src).toContain("E_PROTECTED_PATH");
  expect(src).toContain("process.on(\"uncaughtException\"");
});
