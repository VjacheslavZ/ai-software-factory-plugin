#!/usr/bin/env node
// Detects the repository's stacks and proposes .factory/config.json.
//   factory-init.mjs            print the detected config (changes nothing)
//   factory-init.mjs --write    write .factory/config.json, .factory/.gitignore and a CLAUDE.md block
//   --force                     overwrite an existing config.json
import { existsSync, readFileSync, readdirSync, writeFileSync, appendFileSync, mkdirSync } from "node:fs";
import { join, relative } from "node:path";
import { execFileSync } from "node:child_process";
import { FactoryError, parseArgs, findRoot, readJson, writeJson, DEFAULT_CONFIG } from "./lib.mjs";

const SKIP_DIRS = new Set(["node_modules", ".git", ".terraform", ".next", "dist", "build", "out", ".factory", "coverage", "vendor"]);

function walk(dir, depth, onFile) {
  if (depth < 0) return;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && !e.name.startsWith(".")) walk(join(dir, e.name), depth - 1, onFile);
    } else onFile(join(dir, e.name));
  }
}

function packageManager(dir) {
  if (existsSync(join(dir, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(dir, "yarn.lock"))) return "yarn";
  if (existsSync(join(dir, "bun.lockb")) || existsSync(join(dir, "bun.lock"))) return "bun";
  return "npm";
}

function detectNode(root) {
  const pkgPath = join(root, "package.json");
  if (!existsSync(pkgPath)) return null;
  const pkg = readJson(pkgPath);
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const scripts = pkg.scripts ?? {};
  const pm = packageManager(root);
  const run = (s) => (pm === "npm" ? `npm run ${s}` : `${pm} run ${s}`);
  const gates = {};
  if (scripts.lint) gates.lint = run("lint");
  if (scripts.typecheck) gates.typecheck = run("typecheck");
  else if (deps.typescript || existsSync(join(root, "tsconfig.json"))) {
    const exec = pm === "npm" ? "npx" : `${pm} exec`;
    // Next.js generates next-env.d.ts and route types; a fresh checkout has neither.
    gates.typecheck = deps.next ? `${exec} next typegen && ${exec} tsc --noEmit` : `${exec} tsc --noEmit`;
  }
  if (scripts.test && !/no test specified/.test(scripts.test)) gates.test = run("test");
  if (scripts.build) gates.build = run("build");
  return { stack: deps.next ? "nextjs" : "node", gates, notes: scripts.test ? [] : ["No test script in package.json: add one (vitest is a good default) so verify can run tests."] };
}

function detectTerraform(root) {
  const dirs = new Set();
  walk(root, 5, (f) => { if (f.endsWith(".tf")) dirs.add(relative(root, join(f, "..")) || "."); });
  if (!dirs.size) return null;
  // Validate root modules: directories with .tf files that are not inside a modules/ tree.
  const roots = [...dirs].filter((d) => !d.split("/").includes("modules")).sort();
  const targets = roots.length ? roots : [...dirs].sort();
  const init = (d) => `terraform -chdir=${d} init -backend=false -input=false >/dev/null`;
  const validate = targets.map((d) => `${init(d)} && terraform -chdir=${d} validate -no-color`).join(" && ");
  // terraform test only with mocked providers or plan-only runs; factory-gate refuses anything else.
  const tfTest = targets.map((d) => `${init(d)} && terraform -chdir=${d} test -no-color`).join(" && ");
  return {
    stack: "terraform",
    gates: {
      "tf-fmt": "terraform fmt -check -recursive -diff",
      "tf-validate": validate,
      "tf-test": tfTest,
      tflint: { run: "tflint --init >/dev/null && tflint --recursive", requires: "tflint", optional: true },
      "tf-security": { run: "trivy config --exit-code 1 --severity HIGH,CRITICAL .", requires: "trivy", optional: true },
    },
    notes: [
      `Terraform root modules: ${targets.join(", ")}`,
      "terraform plan is off by default: it needs cloud credentials. Add a \"tf-plan\" gate if CI has them.",
      "tf-test runs *.tftest.hcl files; each must use mock_provider or command = plan, or the gate refuses to run.",
    ],
  };
}

function git(root, ...a) {
  try {
    return execFileSync("git", a, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

/** The branch PRs target: origin's default branch, else main/master if present, else the current branch. */
function baseBranch(root) {
  const remoteHead = git(root, "rev-parse", "--abbrev-ref", "origin/HEAD");
  if (remoteHead.startsWith("origin/")) return remoteHead.slice("origin/".length);
  for (const b of ["main", "master"]) if (git(root, "rev-parse", "--verify", "--quiet", `refs/heads/${b}`)) return b;
  return git(root, "branch", "--show-current") || "main";
}

const CLAUDE_MD_BLOCK = `
<!-- factory:start -->
## AI Software Factory

This repository uses the AI Software Factory plugin. Feature work goes through a gated pipeline:
\`/factory:run "<idea>"\` → spec (human approves) → plan (human approves) → build → verify → review → draft PR (human merges).

- Config and gate commands: \`.factory/config.json\`. Task artifacts: \`.factory/work/<task>/\`.
- Never run \`terraform apply/destroy\`, cloud delete commands, force pushes or \`gh pr merge\`: a human does that.
<!-- factory:end -->
`;

function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = findRoot(args.root);
  const found = [detectNode(root), detectTerraform(root)].filter(Boolean);
  const config = {
    stacks: found.map((f) => f.stack),
    gates: Object.assign({}, ...found.map((f) => f.gates)),
    verify: DEFAULT_CONFIG.verify,
    review: DEFAULT_CONFIG.review,
    ship: { ...DEFAULT_CONFIG.ship, baseBranch: baseBranch(root) },
  };
  const isRepo = git(root, "rev-parse", "--is-inside-work-tree") === "true";
  const notes = found.flatMap((f) => f.notes);
  if (!isRepo) notes.push("Not a git repository: build needs git (run git init and make a first commit).");
  if (!found.length) notes.push("No known stack detected (looked for package.json and *.tf). Fill in \"gates\" by hand.");

  if (!args.write) {
    console.log(JSON.stringify({ root, config, notes }, null, 2));
    return 0;
  }

  const cfgPath = join(root, ".factory", "config.json");
  if (existsSync(cfgPath) && !args.force) throw new FactoryError(`${cfgPath} already exists. Pass --force to overwrite.`);
  writeJson(cfgPath, config);

  const gi = join(root, ".factory", ".gitignore");
  if (!existsSync(gi)) writeFileSync(gi, "# Local pointer and run outputs; specs, plans and reviews are committed as an audit trail.\ncurrent\ngate-report.json\nwork/*/gate-report.json\n");

  const claudeMd = join(root, "CLAUDE.md");
  let claudeMdChanged = false;
  if (!existsSync(claudeMd) || !readFileSync(claudeMd, "utf8").includes("<!-- factory:start -->")) {
    appendFileSync(claudeMd, CLAUDE_MD_BLOCK);
    claudeMdChanged = true;
  }
  mkdirSync(join(root, ".factory", "work"), { recursive: true });
  console.log(JSON.stringify({ wrote: cfgPath, claudeMd: claudeMdChanged ? claudeMd : "unchanged", config, notes }, null, 2));
  return 0;
}

try {
  process.exitCode = main();
} catch (e) {
  if (e instanceof FactoryError) { console.error(`factory-init: ${e.message}`); process.exitCode = e.code; }
  else throw e;
}
