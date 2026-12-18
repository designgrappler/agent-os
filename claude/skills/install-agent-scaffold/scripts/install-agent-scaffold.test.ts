import { test, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

const SCRIPT_DIR = import.meta.dir;
const VERIFY_SCRIPT = path.join(SCRIPT_DIR, "verify-install.ts");
const RESOLVE_SCRIPT = path.join(SCRIPT_DIR, "resolve-release-version.ts");
const REGISTER_SCRIPT = path.join(SCRIPT_DIR, "register-project.ts");
const HOOK_SCRIPT = path.join(SCRIPT_DIR, "install-session-hook.ts");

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
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agentos-install-test-"));
  fs.mkdirSync(path.join(tmpDir, ".claude"), { recursive: true });
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ---- verify-install.ts ----

test("verify-install: --version", async () => {
  const { stdout, exitCode } = await run(VERIFY_SCRIPT, ["--version"]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.script).toBe("install-agent-scaffold/verify-install");
  expect(r.version).toBe("1.0.0");
});

test("verify-install: default mode prints CHECK: lines", async () => {
  const { stdout, exitCode } = await run(VERIFY_SCRIPT, ["--project-root", tmpDir, "--home", tmpDir]);
  expect(exitCode).toBe(0);
  expect(stdout).toContain("CHECK:claude_md:");
  expect(stdout).toContain("CHECK:orchestrator:");
  expect(stdout).toContain("CHECK:agents:");
  expect(stdout).toContain("CHECK:manifest:");
});

test("verify-install: preflight with valid install passes", async () => {
  // Set up a minimal valid install
  fs.writeFileSync(path.join(tmpDir, "CLAUDE.md"), "## Orchestrator Behavior\ncontent");
  fs.mkdirSync(path.join(tmpDir, "claude", "skills", "orchestrator"), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, "claude", "skills", "orchestrator", "SKILL.md"), "content");
  fs.mkdirSync(path.join(tmpDir, ".claude", "agents"), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, ".claude", "agents", "backend.md"), "agent");
  fs.writeFileSync(path.join(tmpDir, "skills-manifest.json"), "{}");

  const { stdout, exitCode } = await run(VERIFY_SCRIPT, [
    "--project-root", tmpDir,
    "--home", tmpDir,
    "--preflight",
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.ok).toBe(true);
  expect((r.failed as unknown[]).length).toBe(0);
});

test("verify-install: preflight with missing files reports failures", async () => {
  const { stdout, exitCode } = await run(VERIFY_SCRIPT, [
    "--project-root", tmpDir,
    "--home", tmpDir,
    "--preflight",
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.ok).toBe(false);
  expect((r.failed as unknown[]).length).toBeGreaterThan(0);
});

// ---- resolve-release-version.ts ----

test("resolve-release-version: --version", async () => {
  const { stdout, exitCode } = await run(RESOLVE_SCRIPT, ["--version"]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.script).toBe("install-agent-scaffold/resolve-release-version");
  expect(r.version).toBe("1.0.0");
});

test("resolve-release-version: falls back to unknown when offline and no cache", async () => {
  const fixtureRoot = path.join(tmpDir, "canonical");
  // No network access and no local cache — expect "unknown"
  const { stdout, exitCode } = await run(RESOLVE_SCRIPT, [
    "--project-root", tmpDir,
    "--home", tmpDir,
    "--canonical-root", `file:///nonexistent-path-that-does-not-exist/`,
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.releaseVersion).toBe("unknown");
  expect(r.source).toBe("offline-fallback");
});

test("resolve-release-version: reads from local cache when present", async () => {
  const claudeDir = path.join(tmpDir, ".claude");
  fs.mkdirSync(claudeDir, { recursive: true });
  fs.writeFileSync(
    path.join(claudeDir, "skills-manifest.json"),
    JSON.stringify({ "release-version": "v9.9.9" })
  );
  const { stdout, exitCode } = await run(RESOLVE_SCRIPT, [
    "--project-root", tmpDir,
    "--home", tmpDir,
    "--canonical-root", "file:///nonexistent/",
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.releaseVersion).toBe("v9.9.9");
  expect(r.source).toBe("local-cache");
});

test("resolve-release-version: writes to existing skills-manifest.json", async () => {
  const claudeDir = path.join(tmpDir, ".claude");
  fs.mkdirSync(claudeDir, { recursive: true });
  fs.writeFileSync(
    path.join(claudeDir, "skills-manifest.json"),
    JSON.stringify({ "release-version": "v9.9.9" })
  );
  fs.writeFileSync(
    path.join(tmpDir, "skills-manifest.json"),
    JSON.stringify({ "canonical-registry": "https://example.com", "release-version": "old" })
  );
  await run(RESOLVE_SCRIPT, [
    "--project-root", tmpDir,
    "--home", tmpDir,
    "--canonical-root", "file:///nonexistent/",
  ]);
  const manifest = JSON.parse(fs.readFileSync(path.join(tmpDir, "skills-manifest.json"), "utf8"));
  expect(manifest["release-version"]).toBe("v9.9.9");
});

// ---- register-project.ts ----

test("register-project: --version", async () => {
  const { stdout, exitCode } = await run(REGISTER_SCRIPT, ["--version"]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.script).toBe("install-agent-scaffold/register-project");
  expect(r.version).toBe("1.0.0");
});

test("register-project: happy path creates registry entry", async () => {
  const { stdout, exitCode } = await run(REGISTER_SCRIPT, [
    "--home", tmpDir,
    "--project-path", tmpDir,
    "--project-name", "test-project",
    "--installed-version", "v1.0.0",
    "--mode", "new",
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.registered).toBe(true);
  const registry = JSON.parse(fs.readFileSync(path.join(tmpDir, ".claude", "agent-os-projects.json"), "utf8"));
  expect(registry.projects).toHaveLength(1);
  expect(registry.projects[0].path).toBe(tmpDir);
});

test("register-project: idempotent second registration returns already_present", async () => {
  const baseArgs = ["--home", tmpDir, "--project-path", tmpDir, "--project-name", "test", "--installed-version", "v1.0.0", "--mode", "new"];
  await run(REGISTER_SCRIPT, baseArgs);
  const { stdout: stdout2, exitCode: exitCode2 } = await run(REGISTER_SCRIPT, baseArgs);
  expect(exitCode2).toBe(0);
  const r2 = parseResult(stdout2);
  expect(r2.registered).toBe(false);
  expect(r2.already_present).toBe(true);
  // No duplicate entries
  const registry = JSON.parse(fs.readFileSync(path.join(tmpDir, ".claude", "agent-os-projects.json"), "utf8"));
  expect(registry.projects).toHaveLength(1);
});

test("register-project: malformed registry exits 4", async () => {
  const registryPath = path.join(tmpDir, ".claude", "agent-os-projects.json");
  fs.writeFileSync(registryPath, "not json", "utf8");
  const { exitCode } = await run(REGISTER_SCRIPT, [
    "--home", tmpDir,
    "--project-path", tmpDir,
    "--project-name", "test",
  ]);
  expect(exitCode).toBe(4);
});

test("register-project: missing --project-path exits 2", async () => {
  const { exitCode } = await run(REGISTER_SCRIPT, ["--home", tmpDir, "--project-name", "test"]);
  expect(exitCode).toBe(2);
});

// ---- install-session-hook.ts ----

test("install-session-hook: --version", async () => {
  const { stdout, exitCode } = await run(HOOK_SCRIPT, ["--version"]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.script).toBe("install-agent-scaffold/install-session-hook");
  expect(r.version).toBe("1.0.0");
});

test("install-session-hook: happy path adds SessionStart hook", async () => {
  const { stdout, exitCode } = await run(HOOK_SCRIPT, ["--home", tmpDir]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.settings_updated).toBe(true);
  expect(r.already_present).toBe(false);
  const settings = JSON.parse(fs.readFileSync(path.join(tmpDir, ".claude", "settings.json"), "utf8"));
  const ss = settings.hooks?.SessionStart as unknown[];
  const hasHook = ss?.some((g: unknown) => {
    const group = g as Record<string, unknown>;
    const h = group.hooks as unknown[];
    return h?.some((hh: unknown) => {
      const hObj = hh as Record<string, unknown>;
      return typeof hObj.command === "string" && hObj.command.includes("remind-install-agent-os.sh");
    });
  });
  expect(hasHook).toBe(true);
});

test("install-session-hook: idempotent second run reports already_present", async () => {
  await run(HOOK_SCRIPT, ["--home", tmpDir]);
  const { stdout: stdout2, exitCode: exitCode2 } = await run(HOOK_SCRIPT, ["--home", tmpDir]);
  expect(exitCode2).toBe(0);
  const r2 = parseResult(stdout2);
  expect(r2.already_present).toBe(true);
  expect(r2.settings_updated).toBe(false);
});

test("install-session-hook: does not log secrets from settings.json", async () => {
  const settingsPath = path.join(tmpDir, ".claude", "settings.json");
  fs.writeFileSync(settingsPath, JSON.stringify({ ANTHROPIC_AUTH_TOKEN: "secret-sentinel-token" }), "utf8");
  const { stdout, stderr } = await run(HOOK_SCRIPT, ["--home", tmpDir]);
  expect(stdout).not.toContain("secret-sentinel-token");
  expect(stderr).not.toContain("secret-sentinel-token");
});

test("install-session-hook: malformed settings.json exits 4", async () => {
  const settingsPath = path.join(tmpDir, ".claude", "settings.json");
  fs.writeFileSync(settingsPath, "{ bad json }", "utf8");
  const contentBefore = fs.readFileSync(settingsPath, "utf8");
  const { exitCode } = await run(HOOK_SCRIPT, ["--home", tmpDir]);
  expect(exitCode).toBe(4);
  expect(fs.readFileSync(settingsPath, "utf8")).toBe(contentBefore);
});

// ============================================================
// assertNotProtected guard presence tests
// ============================================================

test("install-session-hook: assertNotProtected guard is present in source", () => {
  const src = fs.readFileSync(HOOK_SCRIPT, "utf8");
  expect(src).toContain("assertNotProtected");
  expect(src).toContain("E_PROTECTED_PATH");
  expect(src).toContain("process.on(\"uncaughtException\"");
});

test("register-project: assertNotProtected guard is present in source", () => {
  const src = fs.readFileSync(REGISTER_SCRIPT, "utf8");
  expect(src).toContain("assertNotProtected");
  expect(src).toContain("E_PROTECTED_PATH");
  expect(src).toContain("process.on(\"uncaughtException\"");
});

test("resolve-release-version: assertNotProtected guard is present in source", () => {
  const src = fs.readFileSync(RESOLVE_SCRIPT, "utf8");
  expect(src).toContain("assertNotProtected");
  expect(src).toContain("E_PROTECTED_PATH");
  expect(src).toContain("process.on(\"uncaughtException\"");
});
