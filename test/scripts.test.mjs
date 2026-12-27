// Run: node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "../scripts/factory-guard.mjs";
import { slugify } from "../scripts/lib.mjs";

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts");

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), "factory-test-"));
  mkdirSync(join(dir, ".factory"));
  return dir;
}

function run(dir, script, ...args) {
  const r = spawnSync("node", [join(SCRIPTS, script), ...args, "--root", dir], { encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const state = (dir, ...a) => run(dir, "factory-state.mjs", ...a);
const json = (dir) => JSON.parse(state(dir, "status", "--json").out);

const SPEC = "# Spec\n\n## Acceptance criteria\n\n- AC-1: GET /api/health returns 200\n";
const PLAN = "# Plan\n\n## Tasks\n\n1. Add the route\n";

function writeWork(dir, file, text) {
  writeFileSync(join(state(dir, "path").out.trim(), file), text);
}

function configure(dir, gates) {
  writeFileSync(join(dir, ".factory", "config.json"), JSON.stringify({ gates, verify: { maxBuildAttempts: 2 } }));
}

// ---------------- state machine ----------------

test("new task starts at spec and becomes current", () => {
  const dir = sandbox();
  const r = state(dir, "new", "Add a health-check endpoint");
  assert.equal(r.code, 0, r.err);
  const s = json(dir);
  assert.equal(s.slug, "add-a-health-check-endpoint");
  assert.equal(s.branch, "factory/add-a-health-check-endpoint");
  assert.equal(s.stage, "spec");
});

test("build cannot start without spec and plan approval", () => {
  const dir = sandbox();
  state(dir, "new", "x");
  assert.equal(state(dir, "start", "build").code, 1);
  assert.equal(state(dir, "start", "plan").code, 1);

  state(dir, "start", "spec");
  writeWork(dir, "spec.md", SPEC);
  assert.equal(state(dir, "complete", "spec").code, 0);
  const blocked = state(dir, "start", "plan");
  assert.equal(blocked.code, 1);
  assert.match(blocked.err, /waiting for human approval/);

  assert.equal(state(dir, "approve", "spec", "--by", "alice").code, 0);
  state(dir, "start", "plan");
  writeWork(dir, "plan.md", PLAN);
  state(dir, "complete", "plan");
  assert.equal(state(dir, "start", "build").code, 1, "plan not approved yet");
  state(dir, "approve", "plan");
  assert.equal(state(dir, "start", "build").code, 0);
  assert.equal(json(dir).stages.spec.approvedBy, "alice");
});

test("spec completion is refused for template placeholders or missing criteria", () => {
  const dir = sandbox();
  state(dir, "new", "x");
  state(dir, "start", "spec");
  writeWork(dir, "spec.md", "# Spec\n{{goal}}\n## Acceptance criteria\n- AC-1: x\n");
  assert.match(state(dir, "complete", "spec").err, /placeholders/);
  writeWork(dir, "spec.md", "# Spec\nno criteria here\n");
  assert.match(state(dir, "complete", "spec").err, /Acceptance criteria/);
});

test("reject sends spec back with feedback; restarting spec revokes plan approval", () => {
  const dir = sandbox();
  state(dir, "new", "x");
  state(dir, "start", "spec");
  writeWork(dir, "spec.md", SPEC);
  state(dir, "complete", "spec");
  assert.equal(state(dir, "reject", "spec", "--reason", "add rate limiting").code, 0);
  let s = json(dir);
  assert.equal(s.stages.spec.status, "in_progress");
  assert.equal(s.stages.spec.feedback[0].reason, "add rate limiting");

  state(dir, "complete", "spec");
  state(dir, "approve", "spec");
  state(dir, "start", "plan");
  writeWork(dir, "plan.md", PLAN);
  state(dir, "complete", "plan");
  state(dir, "approve", "plan");
  state(dir, "start", "spec");
  s = json(dir);
  assert.equal(s.stages.plan.status, "pending");
  assert.equal(s.stages.plan.approvedAt, undefined);
});

function toBuild(dir) {
  state(dir, "new", "x");
  state(dir, "start", "spec");
  writeWork(dir, "spec.md", SPEC);
  state(dir, "complete", "spec");
  state(dir, "approve", "spec");
  state(dir, "start", "plan");
  writeWork(dir, "plan.md", PLAN);
  state(dir, "complete", "plan");
  state(dir, "approve", "plan");
  state(dir, "start", "build");
  state(dir, "complete", "build");
}

test("verify needs a fresh green gate report; red gates loop back to build up to the limit", () => {
  const dir = sandbox();
  configure(dir, { ok: "true", bad: "echo boom; exit 3" });
  toBuild(dir);
  state(dir, "start", "verify");
  const g = run(dir, "factory-gate.mjs");
  assert.equal(g.code, 1);
  assert.match(g.out, /GATES RED/);
  assert.match(g.out, /boom/);
  assert.match(state(dir, "complete", "verify").err, /red/);
  assert.equal(state(dir, "fail", "verify", "--reason", "bad").code, 0);

  assert.equal(state(dir, "start", "build").code, 0, "attempt 2 of 2");
  state(dir, "complete", "build");
  state(dir, "start", "verify");
  state(dir, "fail", "verify");
  const blocked = state(dir, "start", "build");
  assert.equal(blocked.code, 1);
  assert.match(blocked.err, /blocked/);
});

test("green gates complete verify; partial runs do not count", () => {
  const dir = sandbox();
  configure(dir, { a: "true", b: "true", tool: { run: "nope-xyz", requires: "nope-xyz", optional: true } });
  toBuild(dir);
  state(dir, "start", "verify");
  assert.equal(run(dir, "factory-gate.mjs", "--only", "a").code, 0);
  assert.match(state(dir, "complete", "verify").err, /partial/);
  const g = run(dir, "factory-gate.mjs");
  assert.equal(g.code, 0, g.err);
  assert.match(g.out, /tool=skipped/);
  assert.equal(state(dir, "complete", "verify").code, 0);
  assert.equal(json(dir).stage, "review");
});

test("review needs Verdict: PASS; ship needs a PR url or dry run", () => {
  const dir = sandbox();
  configure(dir, { a: "true" });
  toBuild(dir);
  state(dir, "start", "verify");
  run(dir, "factory-gate.mjs");
  state(dir, "complete", "verify");
  state(dir, "start", "review");
  writeWork(dir, "review.md", "# Review\nAll fixed.\n\nVerdict: PASS\n");
  assert.match(state(dir, "complete", "review").err, /gate run made after review started/);
  run(dir, "factory-gate.mjs");
  writeWork(dir, "review.md", "# Review\n- [blocking] SQL injection\n\nVerdict: CHANGES REQUIRED\n");
  assert.equal(state(dir, "complete", "review").code, 1);
  writeWork(dir, "review.md", "# Review\nAll fixed.\n\n**Verdict:** PASS\n");
  assert.equal(state(dir, "complete", "review").code, 0);
  state(dir, "start", "ship");
  assert.equal(state(dir, "complete", "ship").code, 1);
  assert.equal(state(dir, "complete", "ship", "--pr", "https://github.com/o/r/pull/1").code, 0);
  const s = json(dir);
  assert.equal(s.stage, "done");
  assert.match(s.next, /pull\/1/);
});

test("gate refuses to run with no gates configured", () => {
  const dir = sandbox();
  configure(dir, {});
  assert.equal(run(dir, "factory-gate.mjs").code, 2);
});

test("session-context prints context only for an unfinished task", () => {
  const dir = sandbox();
  assert.equal(state(dir, "session-context").out, "");
  state(dir, "new", "x");
  const out = JSON.parse(state(dir, "session-context").out);
  assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");
  assert.match(out.hookSpecificOutput.additionalContext, /factory:run/);
});

// ---------------- base ref ----------------

test("base prefers the fetched remote branch over a stale local one", () => {
  const g = (cwd, ...a) => {
    const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const upstream = mkdtempSync(join(tmpdir(), "factory-up-"));
  g(upstream, "init", "-q", "-b", "main");
  g(upstream, "commit", "-q", "--allow-empty", "-m", "one");

  const dir = mkdtempSync(join(tmpdir(), "factory-clone-"));
  g(dir, "clone", "-q", upstream, ".");
  mkdirSync(join(dir, ".factory"));
  writeFileSync(join(dir, ".factory", "config.json"), JSON.stringify({ gates: { a: "true" } }));

  // No fetch yet: origin/main exists from the clone, but the config was never pushed.
  let r = state(dir, "base");
  assert.equal(r.out.trim(), "origin/main");
  assert.match(r.err, /has no \.factory\/config\.json/);

  // Config committed locally but not pushed: both warnings.
  g(dir, "add", ".factory/config.json");
  g(dir, "commit", "-q", "-m", "factory config");
  r = state(dir, "base");
  assert.match(r.err, /local main has 1 commit\(s\) not on origin\/main/);

  // Pushed: no warnings.
  g(dir, "push", "-q", "origin", "main:refs/heads/config-only");
  g(upstream, "merge", "-q", "--ff-only", "config-only");
  g(dir, "fetch", "-q");
  assert.equal(state(dir, "base").err, "");

  // Upstream moves on; --fetch picks it up while local main stays behind.
  g(upstream, "commit", "-q", "--allow-empty", "-m", "two");
  assert.equal(state(dir, "base", "--fetch").out.trim(), "origin/main");
  assert.equal(g(dir, "rev-parse", "origin/main"), g(upstream, "rev-parse", "HEAD"));
  assert.notEqual(g(dir, "rev-parse", "main"), g(upstream, "rev-parse", "HEAD"));

  // A ref recorded for the task wins over the computed one; --fetch ignores it.
  state(dir, "new", "x");
  assert.equal(state(dir, "base", "--set", "nope").code, 1);
  assert.equal(state(dir, "base", "--set", "main").out.trim(), "main");
  assert.equal(state(dir, "base").out.trim(), "main");
  assert.equal(state(dir, "base", "--fetch").out.trim(), "origin/main");

  // Without a remote it falls back to the local branch; an unknown base is refused.
  writeFileSync(join(dir, ".factory", "current"), "");
  g(dir, "remote", "remove", "origin");
  assert.equal(state(dir, "base", "--fetch").out.trim(), "main");
  writeFileSync(join(dir, ".factory", "config.json"), JSON.stringify({ ship: { baseBranch: "develop" } }));
  assert.equal(state(dir, "base").code, 1);
});

// ---------------- init ----------------

test("init detects Next.js and Terraform and writes config, gitignore and CLAUDE.md once", () => {
  const dir = mkdtempSync(join(tmpdir(), "factory-init-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({
    scripts: { lint: "next lint", test: "vitest", build: "next build" },
    dependencies: { next: "15" }, devDependencies: { typescript: "5" },
  }));
  writeFileSync(join(dir, "pnpm-lock.yaml"), "");
  mkdirSync(join(dir, "infra", "modules", "bucket"), { recursive: true });
  writeFileSync(join(dir, "infra", "main.tf"), "");
  writeFileSync(join(dir, "infra", "modules", "bucket", "main.tf"), "");

  const r = run(dir, "factory-init.mjs", "--write");
  assert.equal(r.code, 0, r.err);
  const cfg = JSON.parse(readFileSync(join(dir, ".factory", "config.json"), "utf8"));
  assert.deepEqual(cfg.stacks, ["nextjs", "terraform"]);
  assert.equal(cfg.gates.lint, "pnpm run lint");
  assert.equal(cfg.gates.typecheck, "pnpm exec next typegen && pnpm exec tsc --noEmit");
  assert.match(cfg.gates["tf-validate"], /-chdir=infra /);
  assert.doesNotMatch(cfg.gates["tf-validate"], /modules/);
  assert.ok(existsSync(join(dir, ".factory", ".gitignore")));
  assert.equal(run(dir, "factory-init.mjs", "--write").code, 1, "refuses to overwrite");
  run(dir, "factory-init.mjs", "--write", "--force");
  const md = readFileSync(join(dir, "CLAUDE.md"), "utf8");
  assert.equal(md.split("<!-- factory:start -->").length, 2, "block added once");
});

// ---------------- guard ----------------

const BLOCKED = [
  "terraform apply",
  "terraform -chdir=infra apply -auto-approve",
  "cd infra && terraform destroy",
  "TF_LOG=debug terraform apply tfplan",
  "terraform state rm aws_s3_bucket.b",
  "tofu apply",
  "terragrunt run-all apply",
  "bash -c 'terraform apply'",
  "sudo terraform import aws_s3_bucket.b b",
  "aws s3 rm s3://bucket --recursive",
  "aws --profile prod s3 rb s3://bucket",
  "aws ec2 terminate-instances --instance-ids i-1",
  "aws rds delete-db-instance --db-instance-identifier db",
  "aws s3 sync . s3://b --delete",
  "git push --force origin factory/x",
  "git push -f",
  "git push origin +factory/x",
  "git push origin main",
  "git -C repo push --force-with-lease",
  "gh pr merge 12 --squash",
  "echo ok; gh pr merge",
];

const ALLOWED = [
  "terraform plan -out tfplan",
  "terraform -chdir=infra validate",
  "terraform fmt -check -recursive",
  "terraform init -backend=false",
  "terraform show -json tfplan | jq .",
  "aws s3 ls s3://my-delete-bucket",
  "aws sts get-caller-identity",
  "aws ec2 describe-instances",
  "git push -u origin factory/add-health",
  "git status && git diff",
  "gh pr create --draft --title x --body-file b.md",
  "gh pr view 12",
  "npm test 2>&1 | tail -n 20",
  "grep -r 'terraform apply' docs/",
];

for (const c of BLOCKED) test(`guard blocks: ${c}`, () => assert.ok(check(c), c));
for (const c of ALLOWED) test(`guard allows: ${c}`, () => assert.equal(check(c), null, c));

test("guard hook emits a deny decision for blocked commands and nothing otherwise", () => {
  const hook = (command, env = {}) => spawnSync("node", [join(SCRIPTS, "factory-guard.mjs")], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }),
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  const deny = hook("terraform apply");
  assert.equal(deny.status, 0);
  assert.equal(JSON.parse(deny.stdout).hookSpecificOutput.permissionDecision, "deny");
  assert.equal(hook("terraform plan").stdout, "");
  assert.equal(hook("terraform apply", { FACTORY_GUARD: "off" }).stdout, "");
});

// ---------------- terraform test safety ----------------

test("terraform test files are safe only with mock_provider or plan-only runs", async () => {
  const { isSafeTfTest } = await import("../scripts/lib.mjs");
  assert.ok(isSafeTfTest('mock_provider "aws" {}\nrun "a" {\n}\n'));
  assert.ok(isSafeTfTest('run "a" {\n  command = plan\n}\nrun "b" {\n  command = plan\n}\n'));
  assert.ok(!isSafeTfTest('run "a" {\n  command = plan\n}\nrun "b" {\n}\n'));
  assert.ok(!isSafeTfTest('# mock_provider "aws" {}\nrun "a" {\n}\n'), "commented-out mock does not count");
});

test("gate and guard refuse terraform test that would apply for real", () => {
  const dir = sandbox();
  mkdirSync(join(dir, "infra", "tests"), { recursive: true });
  writeFileSync(join(dir, "infra", "tests", "real.tftest.hcl"), 'run "creates" {\n}\n');
  configure(dir, { "tf-test": "terraform -chdir=infra test" });
  const g = run(dir, "factory-gate.mjs", "--no-write");
  assert.equal(g.code, 1);
  assert.match(g.out, /refused to run/);
  assert.match(check("terraform -chdir=infra test", dir) ?? "", /would apply real infrastructure/);

  writeFileSync(join(dir, "infra", "tests", "real.tftest.hcl"), 'mock_provider "aws" {}\nrun "creates" {\n}\n');
  assert.equal(check("terraform -chdir=infra test", dir), null);
});

test("slugify strips accents and stays git-safe", () => {
  assert.equal(slugify("Add S3 bucket with versioning!"), "add-s3-bucket-with-versioning");
  assert.equal(slugify("Crème brûlée café"), "creme-brulee-cafe");
  assert.equal(slugify("!!!"), "task");
});
