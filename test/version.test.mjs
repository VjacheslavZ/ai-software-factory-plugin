import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { compareSemver, increment, isShipped, checkRelease, bump, changelogSection } from "../tools/version.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "tools", "version.mjs");

function sh(cwd, cmd, ...args) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", env: { ...process.env, FACTORY_VERSION_CHECK: "" } });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function write(root, path, text) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

// An upstream with a released 0.1.0 and a clone whose origin/main points at it.
function released() {
  const dir = mkdtempSync(join(tmpdir(), "factory-version-"));
  const up = join(dir, "up.git");
  const work = join(dir, "work");
  sh(dir, "git", "init", "-q", "--bare", "-b", "main", up);
  sh(dir, "git", "clone", "-q", up, work);
  for (const [k, v] of [["user.email", "t@example.com"], ["user.name", "t"], ["commit.gpgsign", "false"]]) {
    sh(work, "git", "config", k, v);
  }
  write(work, ".claude-plugin/plugin.json", JSON.stringify({ name: "factory", version: "0.1.0" }, null, 2) + "\n");
  write(work, "skills/a/SKILL.md", "a\n");
  write(work, "README.md", "readme\n");
  sh(work, "git", "add", ".");
  sh(work, "git", "commit", "-q", "-m", "init");
  sh(work, "git", "push", "-q", "origin", "main");
  return work;
}

function hook(root, command) {
  const r = spawnSync("node", [SCRIPT, "hook"], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: root }),
    encoding: "utf8",
    env: { ...process.env, FACTORY_VERSION_CHECK: "" },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
}

test("semver helpers", () => {
  assert.equal(compareSemver("0.2.0", "0.10.0"), -1);
  assert.equal(compareSemver("1.0.0", "1.0.0"), 0);
  assert.equal(increment("0.1.3", "patch"), "0.1.4");
  assert.equal(increment("0.1.3", "minor"), "0.2.0");
  assert.equal(increment("0.1.3", "major"), "1.0.0");
  assert.ok(isShipped("skills/build/SKILL.md"));
  assert.ok(isShipped(".claude-plugin/plugin.json"));
  assert.ok(!isShipped(".claude-plugin/marketplace.json"));
  assert.ok(!isShipped("README.md"));
  assert.ok(!isShipped("tools/version.mjs"));
});

test("check passes without shipped changes and fails on an unbumped shipped change", () => {
  const root = released();
  write(root, "README.md", "more\n");
  assert.equal(checkRelease(root).ok, true);

  write(root, "skills/a/SKILL.md", "changed\n");
  write(root, "agents/new.md", "new\n");
  const res = checkRelease(root);
  assert.equal(res.ok, false);
  assert.deepEqual(res.changed, ["agents/new.md", "skills/a/SKILL.md"]);
  assert.match(res.problems[0], /not bumped/);
});

test("bump writes the version and a changelog section that must be filled in", () => {
  const root = released();
  write(root, "skills/a/SKILL.md", "changed\n");
  const r = bump(root, "minor", { date: "2026-01-02" });
  assert.equal(r.next, "0.2.0");
  assert.equal(JSON.parse(readFileSync(join(root, ".claude-plugin/plugin.json"), "utf8")).version, "0.2.0");
  const log = readFileSync(join(root, "CHANGELOG.md"), "utf8");
  assert.match(log, /^# Changelog/);
  assert.match(log, /## \[0\.2\.0\] - 2026-01-02\n\n- TODO/);
  assert.match(checkRelease(root).problems.join(), /TODO placeholder/);

  writeFileSync(join(root, "CHANGELOG.md"), log.replace("- TODO: describe the change", "### Added\n\n- A thing."));
  assert.equal(checkRelease(root).ok, true);
});

test("bumping again in the same release does not skip numbers and keeps one section", () => {
  const root = released();
  write(root, "skills/a/SKILL.md", "changed\n");
  bump(root, "patch", { date: "2026-01-02" });
  const p = join(root, "CHANGELOG.md");
  writeFileSync(p, readFileSync(p, "utf8").replace("- TODO: describe the change", "- Fix."));

  assert.equal(bump(root, "patch", { date: "2026-01-03" }).next, "0.1.1"); // already covered
  assert.equal(bump(root, "minor", { date: "2026-01-03" }).next, "0.2.0"); // from released 0.1.0
  const log = readFileSync(p, "utf8");
  assert.equal((log.match(/^## \[/gm) || []).length, 1);
  assert.equal(changelogSection(log, "0.2.0").trim(), "- Fix.");
  assert.throws(() => bump(root, "0.1.0"), /not above the released/);
});

test("a new release goes above older changelog sections", () => {
  const root = released();
  write(root, "CHANGELOG.md", "# Changelog\n\nIntro.\n\n## [0.1.0] - 2025-12-01\n\n- First.\n");
  write(root, "scripts/x.mjs", "x\n");
  bump(root, "patch", { date: "2026-01-02" });
  const log = readFileSync(join(root, "CHANGELOG.md"), "utf8");
  assert.ok(log.indexOf("## [0.1.1]") < log.indexOf("## [0.1.0]"));
  assert.ok(log.indexOf("Intro.") < log.indexOf("## [0.1.1]"));
});

test("hook denies a commit of staged shipped changes without a bump", () => {
  const root = released();
  assert.equal(hook(root, "ls -la"), null);

  write(root, "skills/a/SKILL.md", "changed\n");
  write(root, "README.md", "docs\n");
  sh(root, "git", "add", "README.md");
  assert.equal(hook(root, 'git commit -m "docs"'), null); // only README staged

  assert.equal(hook(root, "git commit -am 'all'").permissionDecision, "deny"); // -a takes the skill too
  sh(root, "git", "add", "skills/a/SKILL.md");
  const denied = hook(root, 'git add -A && git commit -m "feat"');
  assert.equal(denied.permissionDecision, "deny");
  assert.match(denied.permissionDecisionReason, /skills\/a\/SKILL\.md/);
  assert.match(denied.permissionDecisionReason, /bump-version/);

  bump(root, "minor", { date: "2026-01-02" });
  const p = join(root, "CHANGELOG.md");
  writeFileSync(p, readFileSync(p, "utf8").replace("- TODO: describe the change", "- Thing."));
  assert.equal(hook(root, 'git commit -m "feat"').permissionDecision, "deny"); // bump not staged yet
  sh(root, "git", "add", ".claude-plugin/plugin.json", "CHANGELOG.md");
  assert.equal(hook(root, 'git commit -m "feat"'), null);
});

test("without a release ref the check only validates the version", () => {
  const dir = mkdtempSync(join(tmpdir(), "factory-version-"));
  sh(dir, "git", "init", "-q", "-b", "main");
  write(dir, ".claude-plugin/plugin.json", '{ "version": "0.1.0" }\n');
  const res = checkRelease(dir);
  assert.equal(res.ok, true);
  assert.match(res.note, /no release ref/);
});
