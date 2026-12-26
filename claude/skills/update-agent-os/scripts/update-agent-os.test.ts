import { test, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as crypto from "node:crypto";

const SCRIPT_DIR = import.meta.dir;
const PATCH_SETTINGS = path.join(SCRIPT_DIR, "patch-settings.ts");
const PATCH_GITIGNORE = path.join(SCRIPT_DIR, "patch-gitignore.ts");
const RESOLVE_CANONICAL = path.join(SCRIPT_DIR, "resolve-canonical.ts");
const INVENTORY_DIFF = path.join(SCRIPT_DIR, "inventory-diff.ts");
const APPLY = path.join(SCRIPT_DIR, "apply.ts");
const HASH_MANIFEST = path.join(SCRIPT_DIR, "hash-manifest.ts");
const HEALTH_CHECK = path.join(SCRIPT_DIR, "health-check.ts");

async function run(
  scriptPath: string,
  args: string[]
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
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
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agentos-update-test-"));
  fs.mkdirSync(path.join(tmpDir, ".claude"), { recursive: true });
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ============================================================
// patch-settings.ts
// ============================================================

test("patch-settings: --version", async () => {
  const { stdout, exitCode } = await run(PATCH_SETTINGS, ["--version"]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.script).toBe("update-agent-os/patch-settings");
  expect(r.version).toBe("1.1.0");
});

test("patch-settings: --target project --create-if-absent creates settings.json", async () => {
  const { stdout, exitCode } = await run(PATCH_SETTINGS, [
    "--target", "project",
    "--project-root", tmpDir,
    "--home", tmpDir,
    "--create-if-absent",
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.created).toBe(true);
  expect(r.stopHookAdded).toBe(true);
  expect(r.worktreeBaseRefAdded).toBe(true);

  const settings = JSON.parse(fs.readFileSync(path.join(tmpDir, ".claude", "settings.json"), "utf8"));
  expect((settings.worktree as Record<string, unknown>)?.baseRef).toBe("head");
  expect(Array.isArray((settings.hooks as Record<string, unknown>)?.Stop)).toBe(true);
});

test("patch-settings: idempotent second run", async () => {
  const args = ["--target", "project", "--project-root", tmpDir, "--home", tmpDir, "--create-if-absent"];
  await run(PATCH_SETTINGS, args);
  const { stdout: stdout2, exitCode: exitCode2 } = await run(PATCH_SETTINGS, args);
  expect(exitCode2).toBe(0);
  const r2 = parseResult(stdout2);
  expect(r2.stopHookAdded).toBe(false);
  expect(r2.worktreeBaseRefAdded).toBe(false);
  // No duplicate Stop entries
  const settings = JSON.parse(fs.readFileSync(path.join(tmpDir, ".claude", "settings.json"), "utf8"));
  expect(((settings.hooks as Record<string, unknown>)?.Stop as unknown[]).length).toBe(1);
});

test("patch-settings: --no-worktree omits worktree.baseRef", async () => {
  const { stdout, exitCode } = await run(PATCH_SETTINGS, [
    "--target", "project",
    "--project-root", tmpDir,
    "--home", tmpDir,
    "--create-if-absent",
    "--no-worktree",
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.worktreeBaseRefAdded).toBe(false);
  const settings = JSON.parse(fs.readFileSync(path.join(tmpDir, ".claude", "settings.json"), "utf8"));
  expect(settings.worktree).toBeUndefined();
});

test("patch-settings: malformed JSON exits 4, file unchanged", async () => {
  const settingsPath = path.join(tmpDir, ".claude", "settings.json");
  fs.writeFileSync(settingsPath, "{ bad json }", "utf8");
  const contentBefore = fs.readFileSync(settingsPath, "utf8");
  const { exitCode } = await run(PATCH_SETTINGS, [
    "--target", "project",
    "--project-root", tmpDir,
    "--home", tmpDir,
  ]);
  expect(exitCode).toBe(4);
  expect(fs.readFileSync(settingsPath, "utf8")).toBe(contentBefore);
});

test("patch-settings: does not log secret values from settings.json", async () => {
  const settingsPath = path.join(tmpDir, ".claude", "settings.json");
  fs.writeFileSync(settingsPath, JSON.stringify({ ANTHROPIC_AUTH_TOKEN: "super-secret-sentinel-9x" }), "utf8");
  const { stdout, stderr } = await run(PATCH_SETTINGS, [
    "--target", "project",
    "--project-root", tmpDir,
    "--home", tmpDir,
  ]);
  expect(stdout).not.toContain("super-secret-sentinel-9x");
  expect(stderr).not.toContain("super-secret-sentinel-9x");
});

test("patch-settings: --target global adds UserPromptSubmit hook", async () => {
  const { stdout, exitCode } = await run(PATCH_SETTINGS, [
    "--target", "global",
    "--home", tmpDir,
    "--project-root", tmpDir,
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.userPromptSubmitAdded).toBe(true);
  const globalSettings = JSON.parse(
    fs.readFileSync(path.join(tmpDir, ".claude", "settings.json"), "utf8")
  );
  const ups = (globalSettings.hooks as Record<string, unknown>)?.UserPromptSubmit as unknown[];
  expect(Array.isArray(ups)).toBe(true);
  const hasScaffoldCheck = ups.some((group: unknown) => {
    const g = group as Record<string, unknown>;
    const h = g.hooks as unknown[];
    return h?.some((hh: unknown) => {
      const o = hh as Record<string, unknown>;
      return typeof o.command === "string" && o.command.includes("agent-os-scaffold-check");
    });
  });
  expect(hasScaffoldCheck).toBe(true);
});

test("patch-settings: --target global without guard files does not wire agent guard", async () => {
  const { stdout, exitCode } = await run(PATCH_SETTINGS, [
    "--target", "global",
    "--home", tmpDir,
    "--project-root", tmpDir,
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.agentGuardInstalled).toBe(false);
  expect(r.agentGuardPreToolUseAdded).toBe(false);
  const globalSettings = JSON.parse(
    fs.readFileSync(path.join(tmpDir, ".claude", "settings.json"), "utf8")
  );
  expect(globalSettings.hooks.PreToolUse).toBeUndefined();
  expect(globalSettings.hooks.UserPromptExpansion).toBeUndefined();
});

test("patch-settings: --target global --guard-src-dir installs and wires agent guard idempotently", async () => {
  const guardSrcDir = path.resolve(SCRIPT_DIR, "..", "..", "..", "hooks");
  const args = [
    "--target", "global",
    "--home", tmpDir,
    "--project-root", tmpDir,
    "--guard-src-dir", guardSrcDir,
  ];
  const first = await run(PATCH_SETTINGS, args);
  expect(first.exitCode).toBe(0);
  const r1 = parseResult(first.stdout);
  expect(r1.agentGuardCopied).toBe(true);
  expect(r1.agentGuardPreToolUseAdded).toBe(true);
  expect(r1.agentGuardMarkerPreToolUseAdded).toBe(true);
  expect(r1.agentGuardUserPromptExpansionAdded).toBe(true);
  for (const name of ["global-agent-write-guard.sh", "global-agent-write-marker.sh"]) {
    const dest = path.join(tmpDir, ".claude", "hooks", name);
    expect(fs.existsSync(dest)).toBe(true);
    expect(fs.statSync(dest).mode & 0o111).not.toBe(0);
  }
  const s = JSON.parse(fs.readFileSync(path.join(tmpDir, ".claude", "settings.json"), "utf8"));
  const pre = s.hooks.PreToolUse as Array<{ matcher: string; hooks: Array<Record<string, unknown>> }>;
  const guard = pre.find((g) => g.matcher === "Edit|Write");
  expect(guard?.hooks.map((h) => h.if)).toEqual(["Edit(~/.claude/agents/**)", "Write(~/.claude/agents/**)"]);
  expect(pre.some((g) => g.matcher === "Skill")).toBe(true);
  expect(s.hooks.UserPromptExpansion[0].matcher).toBe("create-agent");

  const second = await run(PATCH_SETTINGS, args);
  expect(second.exitCode).toBe(0);
  const r2 = parseResult(second.stdout);
  expect(r2.agentGuardPreToolUseAdded).toBe(false);
  expect(r2.agentGuardMarkerPreToolUseAdded).toBe(false);
  expect(r2.agentGuardUserPromptExpansionAdded).toBe(false);
  const s2 = JSON.parse(fs.readFileSync(path.join(tmpDir, ".claude", "settings.json"), "utf8"));
  expect(s2.hooks.PreToolUse.length).toBe(2);
  expect(s2.hooks.UserPromptExpansion.length).toBe(1);
});

test("patch-settings: --guard-src-dir missing files exits 3", async () => {
  const { stderr, exitCode } = await run(PATCH_SETTINGS, [
    "--target", "global",
    "--home", tmpDir,
    "--project-root", tmpDir,
    "--guard-src-dir", path.join(tmpDir, "nope"),
  ]);
  expect(exitCode).toBe(3);
  expect(parseError(stderr).code).toBe("E_NOT_FOUND");
});

// ============================================================
// patch-gitignore.ts
// ============================================================

test("patch-gitignore: --version", async () => {
  const { stdout, exitCode } = await run(PATCH_GITIGNORE, ["--version"]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.script).toBe("update-agent-os/patch-gitignore");
  expect(r.version).toBe("1.0.0");
});

test("patch-gitignore: adds Agent OS entries to existing .gitignore", async () => {
  fs.writeFileSync(path.join(tmpDir, ".gitignore"), "node_modules/\n", "utf8");
  const { stdout, exitCode } = await run(PATCH_GITIGNORE, [
    "--project-root", tmpDir,
    "--home", tmpDir,
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.gitignoreUpdated).toBe(true);
  expect(r.linesAdded as string[]).toContain(".worktrees/");
  const content = fs.readFileSync(path.join(tmpDir, ".gitignore"), "utf8");
  expect(content).toContain(".worktrees/");
  expect(content).toContain(".claude/settings.local.json");
  expect(content).toContain("docs/context/connectors.md");
});

test("patch-gitignore: idempotent — no double entries", async () => {
  fs.writeFileSync(
    path.join(tmpDir, ".gitignore"),
    ".worktrees/\n.claude/settings.local.json\ndocs/context/connectors.md\n",
    "utf8"
  );
  const { stdout, exitCode } = await run(PATCH_GITIGNORE, [
    "--project-root", tmpDir,
    "--home", tmpDir,
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.gitignoreUpdated).toBe(false);
  expect((r.linesAdded as string[]).length).toBe(0);
});

test("patch-gitignore: does not create .gitignore when absent", async () => {
  const { stdout, exitCode } = await run(PATCH_GITIGNORE, [
    "--project-root", tmpDir,
    "--home", tmpDir,
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.gitignoreUpdated).toBe(false);
  expect(fs.existsSync(path.join(tmpDir, ".gitignore"))).toBe(false);
});

test("patch-gitignore: creates connectors symlink when source exists", async () => {
  const connectorsSource = path.join(tmpDir, ".claude", "connectors.md");
  fs.writeFileSync(connectorsSource, "# Connectors\n", "utf8");
  fs.mkdirSync(path.join(tmpDir, "docs", "context"), { recursive: true });

  const { stdout, exitCode } = await run(PATCH_GITIGNORE, [
    "--project-root", tmpDir,
    "--home", tmpDir,
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.symlinkCreated).toBe(true);
  const symlinkPath = path.join(tmpDir, "docs", "context", "connectors.md");
  expect(fs.lstatSync(symlinkPath).isSymbolicLink()).toBe(true);
});

// ============================================================
// resolve-canonical.ts
// ============================================================

test("resolve-canonical: --version", async () => {
  const { stdout, exitCode } = await run(RESOLVE_CANONICAL, ["--version"]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.script).toBe("update-agent-os/resolve-canonical");
  expect(r.version).toBe("1.0.0");
});

test("resolve-canonical: reads from local file fixture", async () => {
  const fixtureManifest = {
    "release-version": "v1.2.3",
    skills: ["update-agent-os"],
    agents: ["backend"],
    hooks: [],
    scripts: {},
  };
  const fixtureDir = path.join(tmpDir, "fixture");
  fs.mkdirSync(fixtureDir, { recursive: true });
  const fixturePath = path.join(fixtureDir, "skills-manifest.json");
  fs.writeFileSync(fixturePath, JSON.stringify(fixtureManifest), "utf8");

  const outputPath = path.join(tmpDir, "fetched-manifest.json");
  const { stdout, exitCode } = await run(RESOLVE_CANONICAL, [
    "--project-root", tmpDir,
    "--home", tmpDir,
    "--canonical-root", `file://${fixtureDir}`,
    "--manifest-output", outputPath,
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.canonicalVersion).toBe("v1.2.3");
  expect(fs.existsSync(outputPath)).toBe(true);
  const written = JSON.parse(fs.readFileSync(outputPath, "utf8"));
  expect(written["release-version"]).toBe("v1.2.3");
});

test("resolve-canonical: rewrites stale gastownhall URL", async () => {
  const localManifest = {
    "canonical-registry": "https://raw.githubusercontent.com/gastownhall/agent-os/main/skills-manifest.json",
    "release-version": "v0.9.0",
  };
  fs.writeFileSync(path.join(tmpDir, "skills-manifest.json"), JSON.stringify(localManifest), "utf8");

  // Set up fixture at the new URL path
  const fixtureDir = path.join(tmpDir, "new-canonical");
  fs.mkdirSync(fixtureDir, { recursive: true });
  fs.writeFileSync(
    path.join(fixtureDir, "skills-manifest.json"),
    JSON.stringify({ "release-version": "v1.0.0", skills: [], agents: [], hooks: [] }),
    "utf8"
  );
  const outputPath = path.join(tmpDir, "out.json");

  const { stdout, exitCode } = await run(RESOLVE_CANONICAL, [
    "--project-root", tmpDir,
    "--home", tmpDir,
    "--canonical-root", `file://${fixtureDir}`,
    "--manifest-output", outputPath,
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.registryRewritten).toBe(true);
  // Local manifest should have updated canonical-registry
  const updated = JSON.parse(fs.readFileSync(path.join(tmpDir, "skills-manifest.json"), "utf8"));
  expect(updated["canonical-registry"]).not.toContain("gastownhall");
});

test("resolve-canonical: exits 5 on missing fixture file", async () => {
  const outputPath = path.join(tmpDir, "out.json");
  const { exitCode, stderr } = await run(RESOLVE_CANONICAL, [
    "--project-root", tmpDir,
    "--home", tmpDir,
    "--canonical-root", "file:///nonexistent-path-does-not-exist",
    "--manifest-output", outputPath,
  ]);
  expect(exitCode).toBe(5);
  const e = parseError(stderr);
  expect(e.code).toBe("E_NETWORK");
});

test("resolve-canonical: missing --manifest-output exits 2", async () => {
  const { exitCode } = await run(RESOLVE_CANONICAL, [
    "--project-root", tmpDir,
    "--home", tmpDir,
  ]);
  expect(exitCode).toBe(2);
});

// ============================================================
// inventory-diff.ts
// ============================================================

test("inventory-diff: --version", async () => {
  const { stdout, exitCode } = await run(INVENTORY_DIFF, ["--version"]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.script).toBe("update-agent-os/inventory-diff");
  expect(r.version).toBe("1.1.0");
});

test("inventory-diff: identifies new skill when not installed", async () => {
  const manifest = { "release-version": "v1.0.0", skills: ["update-agent-os"], agents: [], hooks: [], scripts: {} };
  const manifestPath = path.join(tmpDir, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest), "utf8");
  const outputPath = path.join(tmpDir, "diff.json");

  const { stdout, exitCode } = await run(INVENTORY_DIFF, [
    "--home", tmpDir,
    "--project-root", tmpDir,
    "--manifest", manifestPath,
    "--output", outputPath,
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.rowCount).toBeGreaterThan(0);

  const diff = JSON.parse(fs.readFileSync(outputPath, "utf8"));
  const updateRow = diff.rows.find((row: { name: string }) => row.name === "update-agent-os");
  expect(updateRow).toBeDefined();
  expect(updateRow.status).toBe("New");
});

test("inventory-diff: identifies current skill when installed", async () => {
  // Install a skill
  const skillDir = path.join(tmpDir, ".claude", "skills", "update-agent-os");
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(path.join(skillDir, "SKILL.md"), "# Update Agent OS\n", "utf8");

  const manifest = { "release-version": "v1.0.0", skills: ["update-agent-os"], agents: [], hooks: [], scripts: {} };
  const manifestPath = path.join(tmpDir, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest), "utf8");
  const outputPath = path.join(tmpDir, "diff.json");

  const { stdout, exitCode } = await run(INVENTORY_DIFF, [
    "--home", tmpDir,
    "--project-root", tmpDir,
    "--manifest", manifestPath,
    "--output", outputPath,
  ]);
  expect(exitCode).toBe(0);
  const diff = JSON.parse(fs.readFileSync(outputPath, "utf8"));
  const updateRow = diff.rows.find((row: { name: string }) => row.name === "update-agent-os");
  expect(updateRow).toBeDefined();
  expect(updateRow.status).toBe("Current");
});

test("inventory-diff: missing --manifest exits 2", async () => {
  const { exitCode } = await run(INVENTORY_DIFF, ["--home", tmpDir, "--project-root", tmpDir, "--output", "/tmp/out.json"]);
  expect(exitCode).toBe(2);
});

test("inventory-diff: malformed manifest exits 4", async () => {
  const manifestPath = path.join(tmpDir, "manifest.json");
  fs.writeFileSync(manifestPath, "not json", "utf8");
  const { exitCode } = await run(INVENTORY_DIFF, [
    "--home", tmpDir,
    "--project-root", tmpDir,
    "--manifest", manifestPath,
    "--output", path.join(tmpDir, "out.json"),
  ]);
  expect(exitCode).toBe(4);
});

// ============================================================
// apply.ts
// ============================================================

test("apply: --version", async () => {
  const { stdout, exitCode } = await run(APPLY, ["--version"]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.script).toBe("update-agent-os/apply");
  expect(r.version).toBe("1.0.0");
});

test("apply: installs a skill from plan", async () => {
  const plan = [
    { type: "skill", name: "my-skill", action: "install", content: "# My Skill\nContent.\n" },
  ];
  const planPath = path.join(tmpDir, "plan.json");
  fs.writeFileSync(planPath, JSON.stringify(plan), "utf8");

  const { stdout, exitCode } = await run(APPLY, [
    "--plan", planPath,
    "--home", tmpDir,
    "--project-root", tmpDir,
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect((r.applied as unknown[]).length).toBe(1);

  const installed = path.join(tmpDir, ".claude", "skills", "my-skill", "SKILL.md");
  expect(fs.existsSync(installed)).toBe(true);
  expect(fs.readFileSync(installed, "utf8")).toBe("# My Skill\nContent.\n");
});

test("apply: removes a skill", async () => {
  const skillDir = path.join(tmpDir, ".claude", "skills", "old-skill");
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(path.join(skillDir, "SKILL.md"), "# Old\n", "utf8");

  const plan = [{ type: "skill", name: "old-skill", action: "remove" }];
  const planPath = path.join(tmpDir, "plan.json");
  fs.writeFileSync(planPath, JSON.stringify(plan), "utf8");

  const { stdout, exitCode } = await run(APPLY, [
    "--plan", planPath,
    "--home", tmpDir,
    "--project-root", tmpDir,
  ]);
  expect(exitCode).toBe(0);
  expect(fs.existsSync(skillDir)).toBe(false);
});

test("apply: installs a hook with executable bit", async () => {
  const plan = [
    { type: "hook", name: "my-hook.sh", action: "install", content: "#!/bin/bash\necho ok\n" },
  ];
  const planPath = path.join(tmpDir, "plan.json");
  fs.writeFileSync(planPath, JSON.stringify(plan), "utf8");

  const { stdout, exitCode } = await run(APPLY, [
    "--plan", planPath,
    "--home", tmpDir,
    "--project-root", tmpDir,
  ]);
  expect(exitCode).toBe(0);
  const hookPath = path.join(tmpDir, ".claude", "hooks", "my-hook.sh");
  expect(fs.existsSync(hookPath)).toBe(true);
  const mode = fs.statSync(hookPath).mode;
  expect(mode & 0o111).toBeGreaterThan(0); // executable bit set
});

test("apply: protected path refuses write via path traversal into docs/tasks.json", async () => {
  // "../../docs/tasks.json" resolves from .claude/hooks to <project-root>/docs/tasks.json (protected)
  const plan = [
    { type: "hook", name: "../../docs/tasks.json", action: "install", content: "attempt to overwrite" },
  ];
  const planPath = path.join(tmpDir, "plan.json");
  fs.writeFileSync(planPath, JSON.stringify(plan), "utf8");

  const { exitCode } = await run(APPLY, [
    "--plan", planPath,
    "--home", tmpDir,
    "--project-root", tmpDir,
  ]);
  expect(exitCode).toBe(3);
});

test("apply: malformed plan exits 4", async () => {
  const planPath = path.join(tmpDir, "plan.json");
  fs.writeFileSync(planPath, "not json", "utf8");
  const { exitCode } = await run(APPLY, [
    "--plan", planPath,
    "--home", tmpDir,
    "--project-root", tmpDir,
  ]);
  expect(exitCode).toBe(4);
});

test("apply: missing --plan exits 2", async () => {
  const { exitCode } = await run(APPLY, ["--home", tmpDir, "--project-root", tmpDir]);
  expect(exitCode).toBe(2);
});

// ============================================================
// hash-manifest.ts
// ============================================================

test("hash-manifest: --version", async () => {
  const { stdout, exitCode } = await run(HASH_MANIFEST, ["--version"]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.script).toBe("update-agent-os/hash-manifest");
  expect(r.version).toBe("1.0.0");
});

test("hash-manifest: creates manifest with correct hashes", async () => {
  const fileA = path.join(tmpDir, "file-a.txt");
  fs.writeFileSync(fileA, "content-a", "utf8");

  const filesList = [{ installedPath: fileA }];
  const filesPath = path.join(tmpDir, "files.json");
  fs.writeFileSync(filesPath, JSON.stringify(filesList), "utf8");

  const manifestPath = path.join(tmpDir, "agent-os-manifest.json");
  const { stdout, exitCode } = await run(HASH_MANIFEST, [
    "--manifest", manifestPath,
    "--files", filesPath,
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.updated).toBe(1);

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  expect(manifest.files[fileA]).toBeDefined();
  expect(typeof manifest.files[fileA]["base-hash"]).toBe("string");
  expect(manifest.files[fileA]["base-hash"].length).toBe(64); // SHA-256 hex
});

test("hash-manifest: upserts without removing existing entries", async () => {
  const fileA = path.join(tmpDir, "file-a.txt");
  const fileB = path.join(tmpDir, "file-b.txt");
  fs.writeFileSync(fileA, "content-a", "utf8");
  fs.writeFileSync(fileB, "content-b", "utf8");

  const manifestPath = path.join(tmpDir, "agent-os-manifest.json");
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ "schema-version": "1", "last-updated": "", files: { [fileA]: { "base-hash": "oldhash", updated: "" } } }),
    "utf8"
  );

  const filesPath = path.join(tmpDir, "files.json");
  fs.writeFileSync(filesPath, JSON.stringify([{ installedPath: fileB }]), "utf8");

  await run(HASH_MANIFEST, ["--manifest", manifestPath, "--files", filesPath]);

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  expect(manifest.files[fileA]).toBeDefined(); // Old entry preserved
  expect(manifest.files[fileB]).toBeDefined(); // New entry added
});

test("hash-manifest: invalid JSON manifest skips gracefully (exit 0)", async () => {
  const manifestPath = path.join(tmpDir, "agent-os-manifest.json");
  fs.writeFileSync(manifestPath, "not json", "utf8");
  const filesPath = path.join(tmpDir, "files.json");
  fs.writeFileSync(filesPath, "[]", "utf8");

  const { stdout, exitCode } = await run(HASH_MANIFEST, [
    "--manifest", manifestPath,
    "--files", filesPath,
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.skipped).toBeTruthy();
});

test("hash-manifest: missing --manifest exits 2", async () => {
  const filesPath = path.join(tmpDir, "files.json");
  fs.writeFileSync(filesPath, "[]", "utf8");
  const { exitCode } = await run(HASH_MANIFEST, ["--files", filesPath]);
  expect(exitCode).toBe(2);
});

// ============================================================
// health-check.ts
// ============================================================

test("health-check: --version", async () => {
  const { stdout, exitCode } = await run(HEALTH_CHECK, ["--version"]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.script).toBe("update-agent-os/health-check");
  expect(r.version).toBe("1.0.0");
});

test("health-check: passes when orchestrator and CLAUDE.md are present", async () => {
  const orchestratorDir = path.join(tmpDir, "claude", "skills", "orchestrator");
  fs.mkdirSync(orchestratorDir, { recursive: true });
  fs.writeFileSync(path.join(orchestratorDir, "SKILL.md"), "# Orchestrator\n", "utf8");
  fs.writeFileSync(path.join(tmpDir, "CLAUDE.md"), "## Orchestrator Behavior\ncontent\n", "utf8");

  const { stdout, exitCode } = await run(HEALTH_CHECK, [
    "--project-root", tmpDir,
    "--home", tmpDir,
    "--canonical-version", "v1.0.0",
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.pass).toBe(true);
  expect(r.orchestratorPresent).toBe(true);
  expect(r.claudeMdHasOrchestratorBehavior).toBe(true);
});

test("health-check: updates release-version when outdated", async () => {
  const manifestPath = path.join(tmpDir, "skills-manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify({ "release-version": "v0.9.0" }), "utf8");

  await run(HEALTH_CHECK, [
    "--project-root", tmpDir,
    "--home", tmpDir,
    "--canonical-version", "v1.0.0",
  ]);
  const updated = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  expect(updated["release-version"]).toBe("v1.0.0");
});

test("health-check: skips absent skills-manifest.json without error", async () => {
  const { stdout, exitCode } = await run(HEALTH_CHECK, [
    "--project-root", tmpDir,
    "--home", tmpDir,
    "--canonical-version", "v1.0.0",
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.releaseVersionStatus).toBe("skipped_absent");
});

test("health-check: skipped_malformed on malformed skills-manifest.json", async () => {
  fs.writeFileSync(path.join(tmpDir, "skills-manifest.json"), "not json", "utf8");

  const { stdout, exitCode } = await run(HEALTH_CHECK, [
    "--project-root", tmpDir,
    "--home", tmpDir,
    "--canonical-version", "v1.0.0",
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.releaseVersionStatus).toBe("skipped_malformed");
});

test("health-check: fails when orchestrator absent", async () => {
  fs.writeFileSync(path.join(tmpDir, "CLAUDE.md"), "## Orchestrator Behavior\n", "utf8");

  const { stdout, exitCode } = await run(HEALTH_CHECK, [
    "--project-root", tmpDir,
    "--home", tmpDir,
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.orchestratorPresent).toBe(false);
  expect(r.pass).toBe(false);
});

// ============================================================
// B1 refusal tests — assertNotProtected exit-3
// ============================================================

test("hash-manifest: protected path exits 3", async () => {
  const filesPath = path.join(tmpDir, "files.json");
  fs.writeFileSync(filesPath, "[]", "utf8");
  // docs/tasks.json is in PROTECTED_PATHS
  fs.mkdirSync(path.join(tmpDir, "docs"), { recursive: true });
  const { exitCode, stderr } = await run(HASH_MANIFEST, [
    "--manifest", path.join(tmpDir, "docs", "tasks.json"),
    "--files", filesPath,
    "--project-root", tmpDir,
  ]);
  expect(exitCode).toBe(3);
  const err = parseError(stderr);
  expect(err.code).toBe("E_PROTECTED_PATH");
});

test("inventory-diff: protected output path exits 3", async () => {
  const manifestPath = path.join(tmpDir, "manifest.json");
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ skills: [], agents: [], hooks: [], scripts: {} }),
    "utf8"
  );
  fs.mkdirSync(path.join(tmpDir, "docs"), { recursive: true });
  const { exitCode, stderr } = await run(INVENTORY_DIFF, [
    "--manifest", manifestPath,
    "--output", path.join(tmpDir, "docs", "tasks.json"),
    "--home", tmpDir,
    "--project-root", tmpDir,
  ]);
  expect(exitCode).toBe(3);
  const err = parseError(stderr);
  expect(err.code).toBe("E_PROTECTED_PATH");
});

test("resolve-canonical: protected manifest-output path exits 3", async () => {
  // Write a local canonical manifest so the file:// fetch succeeds
  const canonicalDir = path.join(tmpDir, "canonical");
  fs.mkdirSync(canonicalDir, { recursive: true });
  fs.writeFileSync(
    path.join(canonicalDir, "skills-manifest.json"),
    JSON.stringify({ "release-version": "v1.0.0", skills: [], agents: [] }),
    "utf8"
  );
  fs.mkdirSync(path.join(tmpDir, "docs"), { recursive: true });
  const { exitCode, stderr } = await run(RESOLVE_CANONICAL, [
    "--canonical-root", `file://${canonicalDir}`,
    "--manifest-output", path.join(tmpDir, "docs", "tasks.json"),
    "--project-root", tmpDir,
    "--home", tmpDir,
  ]);
  expect(exitCode).toBe(3);
  const err = parseError(stderr);
  expect(err.code).toBe("E_PROTECTED_PATH");
});

// ============================================================
// B5 — distribution tier tests
// ============================================================

test("inventory-diff: scripts-tier rows appear for uninstalled scripts (New status)", async () => {
  const manifestPath = path.join(tmpDir, "manifest.json");
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({
      skills: [],
      agents: [],
      hooks: [],
      scripts: {
        "update-agent-os": [
          { path: "scripts/apply.ts", version: "1.0.0" },
        ],
      },
    }),
    "utf8"
  );

  const outputPath = path.join(tmpDir, "diff-out.json");
  const { stdout, exitCode } = await run(INVENTORY_DIFF, [
    "--manifest", manifestPath,
    "--output", outputPath,
    "--home", tmpDir,
    "--project-root", tmpDir,
  ]);
  expect(exitCode).toBe(0);
  const r = parseResult(stdout);
  expect(r.rowCount).toBeGreaterThan(0);

  const diff = JSON.parse(fs.readFileSync(outputPath, "utf8"));
  const scriptRow = diff.rows.find(
    (row: { type: string; name: string; status: string }) =>
      row.type === "script" && row.name === "update-agent-os/scripts/apply.ts"
  );
  expect(scriptRow).toBeDefined();
  expect(scriptRow.status).toBe("New");
});

test("apply: installing a script results in chmod 0755", async () => {
  const plan = [
    {
      type: "script",
      name: "update-agent-os/scripts/my-test-script.ts",
      action: "install",
      content: "#!/usr/bin/env bun\nconsole.log('hello')\n",
      skillName: "update-agent-os",
      relativePath: "scripts/my-test-script.ts",
    },
  ];
  const planPath = path.join(tmpDir, "plan.json");
  fs.writeFileSync(planPath, JSON.stringify(plan), "utf8");

  const { exitCode } = await run(APPLY, [
    "--plan", planPath,
    "--home", tmpDir,
    "--project-root", tmpDir,
  ]);
  expect(exitCode).toBe(0);

  const scriptPath = path.join(tmpDir, ".claude", "skills", "update-agent-os", "scripts", "my-test-script.ts");
  expect(fs.existsSync(scriptPath)).toBe(true);
  const mode = fs.statSync(scriptPath).mode;
  expect(mode & 0o111).toBeGreaterThan(0); // executable bit set (0755)
});

// ============================================================
// B19 (S98 T98.3) — content-hash Outdated detection for skills/agents
// ============================================================

function sha256(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

type HashFixture = {
  type: "skill" | "agent";
  local: string; // installed file content
  manifestHash?: string | null; // undefined → no content-hashes key at all; null → key present, no entry for name
  base?: string; // content whose hash is recorded as base-hash
  baseKeyForm?: "absolute" | "tilde";
};

async function runHashFixture(f: HashFixture): Promise<Record<string, unknown>> {
  const name = f.type === "skill" ? "demo-skill" : "demo-agent";
  const installedPath =
    f.type === "skill"
      ? path.join(tmpDir, ".claude", "skills", name, "SKILL.md")
      : path.join(tmpDir, ".claude", "agents", `${name}.md`);
  fs.mkdirSync(path.dirname(installedPath), { recursive: true });
  fs.writeFileSync(installedPath, f.local, "utf8");

  if (f.base !== undefined) {
    const key =
      f.baseKeyForm === "tilde"
        ? `~/${path.relative(tmpDir, installedPath)}`
        : installedPath;
    fs.writeFileSync(
      path.join(tmpDir, ".claude", "agent-os-manifest.json"),
      JSON.stringify({ "schema-version": "1", "last-updated": "", files: { [key]: { "base-hash": sha256(f.base), updated: "" } } }),
      "utf8"
    );
  }

  const manifest: Record<string, unknown> = {
    "release-version": "v1.0.0",
    skills: f.type === "skill" ? [name] : [],
    agents: f.type === "agent" ? [name] : [],
    hooks: [],
    scripts: {},
  };
  if (f.manifestHash !== undefined) {
    const group = f.type === "skill" ? "skills" : "agents";
    manifest["content-hashes"] = {
      skills: {},
      agents: {},
      ...(f.manifestHash === null ? {} : { [group]: { [name]: f.manifestHash } }),
    };
  }
  const manifestPath = path.join(tmpDir, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest), "utf8");
  const outputPath = path.join(tmpDir, "diff.json");
  const { exitCode, stderr } = await run(INVENTORY_DIFF, [
    "--home", tmpDir,
    "--project-root", tmpDir,
    "--manifest", manifestPath,
    "--output", outputPath,
  ]);
  if (exitCode !== 0) throw new Error(`inventory-diff exit ${exitCode}: ${stderr}`);
  const diff = JSON.parse(fs.readFileSync(outputPath, "utf8"));
  const row = diff.rows.find((r: { type: string; name: string }) => r.type === f.type && r.name === name);
  if (!row) throw new Error(`no ${f.type} row for ${name}`);
  return row;
}

const CANON_V1 = "# Demo\nCanonical v1.\n";
const CANON_V2 = "# Demo\nCanonical v2.\n";
const USER_EDIT = "# Demo\nCanonical v1.\nUser edit.\n";

for (const type of ["skill", "agent"] as const) {
  test(`inventory-diff [${type}]: content hash match → Current`, async () => {
    const row = await runHashFixture({ type, local: CANON_V1, manifestHash: sha256(CANON_V1) });
    expect(row.status).toBe("Current");
    expect(row.subclass).toBeNull();
  });

  test(`inventory-diff [${type}]: hash mismatch, no base entry → Outdated/CleanUpdate`, async () => {
    const row = await runHashFixture({ type, local: CANON_V1, manifestHash: sha256(CANON_V2) });
    expect(row.status).toBe("Outdated");
    expect(row.subclass).toBe("CleanUpdate");
    expect(row.localHash).toBe(sha256(CANON_V1));
  });

  test(`inventory-diff [${type}]: hash mismatch, local == base → Outdated/CleanUpdate`, async () => {
    const row = await runHashFixture({ type, local: CANON_V1, base: CANON_V1, manifestHash: sha256(CANON_V2) });
    expect(row.status).toBe("Outdated");
    expect(row.subclass).toBe("CleanUpdate");
    expect(row.baseHash).toBe(sha256(CANON_V1));
  });

  test(`inventory-diff [${type}]: hash mismatch, local != base, base != manifest → Outdated/ThreeWayConflict`, async () => {
    const row = await runHashFixture({ type, local: USER_EDIT, base: CANON_V1, manifestHash: sha256(CANON_V2) });
    expect(row.status).toBe("Outdated");
    expect(row.subclass).toBe("ThreeWayConflict");
    expect(row.baseHash).toBe(sha256(CANON_V1));
    expect(row.localHash).toBe(sha256(USER_EDIT));
  });

  test(`inventory-diff [${type}]: Step 1e — base == manifest, local edited → Current`, async () => {
    const row = await runHashFixture({ type, local: USER_EDIT, base: CANON_V1, manifestHash: sha256(CANON_V1) });
    expect(row.status).toBe("Current");
    expect(row.subclass).toBeNull();
  });

  test(`inventory-diff [${type}]: tilde-form base-hash key is honoured → ThreeWayConflict`, async () => {
    const row = await runHashFixture({ type, local: USER_EDIT, base: CANON_V1, baseKeyForm: "tilde", manifestHash: sha256(CANON_V2) });
    expect(row.status).toBe("Outdated");
    expect(row.subclass).toBe("ThreeWayConflict");
  });

  test(`inventory-diff [${type}]: Step 1e with tilde-form base key → Current`, async () => {
    const row = await runHashFixture({ type, local: USER_EDIT, base: CANON_V1, baseKeyForm: "tilde", manifestHash: sha256(CANON_V1) });
    expect(row.status).toBe("Current");
  });

  test(`inventory-diff [${type}]: no content-hashes key → Current (backward compat)`, async () => {
    const row = await runHashFixture({ type, local: USER_EDIT });
    expect(row.status).toBe("Current");
    expect(row.subclass).toBeNull();
  });

  test(`inventory-diff [${type}]: content-hashes present but no entry for name → Current`, async () => {
    const row = await runHashFixture({ type, local: USER_EDIT, manifestHash: null });
    expect(row.status).toBe("Current");
    expect(row.subclass).toBeNull();
  });
}

test("apply → inventory-diff round trip: installed bytes hash-equal canonical (no permanent Outdated)", async () => {
  // Guards the T98.1(g) risk: apply.ts writes plan content as a utf8 string; the
  // installed bytes must hash identically to the canonical bytes sha256sum hashes.
  const canonical = "---\nname: demo-skill\n---\n# Demo — unicode ✓\n\nBody.\n";
  const planPath = path.join(tmpDir, "plan.json");
  fs.writeFileSync(planPath, JSON.stringify([{ type: "skill", name: "demo-skill", action: "install", content: canonical }]), "utf8");
  const applied = await run(APPLY, ["--plan", planPath, "--home", tmpDir, "--project-root", tmpDir]);
  expect(applied.exitCode).toBe(0);

  const manifestPath = path.join(tmpDir, "manifest.json");
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ skills: ["demo-skill"], agents: [], hooks: [], scripts: {}, "content-hashes": { skills: { "demo-skill": sha256(canonical) }, agents: {} } }),
    "utf8"
  );
  const outputPath = path.join(tmpDir, "diff.json");
  const { exitCode } = await run(INVENTORY_DIFF, ["--home", tmpDir, "--project-root", tmpDir, "--manifest", manifestPath, "--output", outputPath]);
  expect(exitCode).toBe(0);
  const diff = JSON.parse(fs.readFileSync(outputPath, "utf8"));
  const row = diff.rows.find((r: { type: string; name: string }) => r.type === "skill" && r.name === "demo-skill");
  expect(row.status).toBe("Current");
});
