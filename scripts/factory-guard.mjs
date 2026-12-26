#!/usr/bin/env node
// PreToolUse hook on Bash. Denies commands the factory must never run on its own:
// infrastructure changes, cloud deletions, force pushes and PR merges. A human runs
// those themselves (for example with the `!` prefix in the Claude Code prompt).
//
// This is a safety net against mistakes, not a security boundary: a determined
// script can always hide a command. Set FACTORY_GUARD=off to disable it.
//
// Usage as a library: import { check } from "./factory-guard.mjs"; check("terraform apply")
// returns a reason string when the command is blocked, otherwise null.
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { unsafeTfTests } from "./lib.mjs";

const WRAPPERS = new Set(["sudo", "env", "time", "nice", "nohup", "command", "exec", "xargs", "doas"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash"]);
const AWS_OPTS_WITH_VALUE = new Set([
  "--profile", "--region", "--output", "--endpoint-url", "--query", "--cli-read-timeout",
  "--cli-connect-timeout", "--ca-bundle", "--color",
]);

/** Split a shell line into simple-command segments, then into words. Quotes are dropped. */
function segments(command) {
  return command
    .replace(/\\\n/g, " ")
    .replace(/["'`]/g, " ")
    .replace(/\$\(/g, " ; ")
    .split(/&&|\|\||[;|\n()&]/)
    .map((s) => s.trim().split(/\s+/).filter(Boolean))
    .filter((w) => w.length);
}

/** Drop env assignments, wrappers like sudo, and `bash -c` so words[0] is the real program. */
function unwrap(words) {
  let w = words;
  for (;;) {
    while (w.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0])) w = w.slice(1);
    if (w.length && WRAPPERS.has(base(w[0]))) {
      w = w.slice(1);
      while (w.length && w[0].startsWith("-")) w = w.slice(1);
      continue;
    }
    if (w.length > 1 && SHELLS.has(base(w[0]))) {
      const c = w.indexOf("-c");
      if (c !== -1) { w = w.slice(c + 1); continue; }
    }
    return w;
  }
}

const base = (p) => p.split("/").pop();

function checkTerraform(w, cwd) {
  const tool = base(w[0]);
  if (!["terraform", "tofu", "terragrunt"].includes(tool)) return null;
  const args = w.slice(1).filter((a) => !a.startsWith("-"));
  const sub = args[0];
  if (sub === "test" && cwd) {
    const chdir = w.find((a) => a.startsWith("-chdir="));
    const dir = chdir ? resolve(cwd, chdir.slice("-chdir=".length)) : cwd;
    const unsafe = unsafeTfTests(dir);
    if (unsafe.length)
      return `"${tool} test" would apply real infrastructure: ${unsafe.join(", ")} has no mock_provider and not every run uses command = plan`;
  }
  if (["apply", "destroy", "import", "taint", "untaint", "force-unlock"].includes(sub))
    return `"${tool} ${sub}" changes real infrastructure or its state`;
  if (tool === "terragrunt" && sub === "run-all" && ["apply", "destroy"].includes(args[1]))
    return `"terragrunt run-all ${args[1]}" changes real infrastructure`;
  if (sub === "state" && ["rm", "mv", "push", "replace-provider"].includes(args[1]))
    return `"${tool} state ${args[1]}" rewrites Terraform state`;
  if (sub === "workspace" && args[1] === "delete") return `"${tool} workspace delete" removes a workspace`;
  return null;
}

function checkAws(w) {
  if (base(w[0]) !== "aws") return null;
  const positional = [];
  for (let i = 1; i < w.length; i++) {
    const a = w[i];
    if (a.startsWith("--")) {
      if (AWS_OPTS_WITH_VALUE.has(a)) i++;
      continue;
    }
    positional.push(a);
  }
  const [service, sub] = positional;
  if (!service || !sub) return null;
  if (service === "s3" && (sub === "rm" || sub === "rb")) return `"aws s3 ${sub}" deletes S3 data`;
  if (service === "s3" && sub === "sync" && w.includes("--delete")) return '"aws s3 sync --delete" deletes S3 objects';
  if (/^(delete|terminate|deregister|remove|purge|destroy|disable|revoke|detach|stop)/.test(sub))
    return `"aws ${service} ${sub}" deletes or disables AWS resources`;
  return null;
}

function checkGit(w) {
  const tool = base(w[0]);
  if (tool === "git") {
    const args = w.slice(1);
    // Skip git's global options (-C dir, -c k=v) to find the subcommand.
    let i = 0;
    while (i < args.length && args[i].startsWith("-")) i += ["-C", "-c"].includes(args[i]) ? 2 : 1;
    const sub = args[i];
    const rest = args.slice(i + 1);
    if (sub === "push" && rest.some((a) => /^(--force|--force-with-lease|-f|--mirror|--delete|-d)(=.*)?$/.test(a) || /^\+/.test(a) || /^:/.test(a)))
      return "force pushes and remote branch deletions rewrite shared history";
    if (sub === "push" && rest.some((a) => /^(HEAD:)?(refs\/heads\/)?(main|master)$/.test(a)))
      return "the factory pushes only to its own factory/* branch, never to main or master";
    return null;
  }
  if (tool === "gh") {
    const [a, b] = w.slice(1).filter((x) => !x.startsWith("-"));
    if (a === "pr" && b === "merge") return "merging is the human's decision";
    if (a === "repo" && b === "delete") return "deleting a repository";
    if (a === "release" && b === "delete") return "deleting a release";
  }
  return null;
}

/** cwd: directory the command runs in; enables the `terraform test` file check. */
export function check(command, cwd) {
  for (const seg of segments(command)) {
    const w = unwrap(seg);
    if (!w.length) continue;
    const reason = checkTerraform(w, cwd) ?? checkAws(w) ?? checkGit(w);
    if (reason) return reason;
  }
  return null;
}

function main() {
  if ((process.env.FACTORY_GUARD ?? "").toLowerCase() === "off") return;
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    return; // Not our business to break the session on bad input.
  }
  const command = input?.tool_input?.command;
  if (typeof command !== "string") return;
  const reason = check(command, typeof input.cwd === "string" ? input.cwd : process.cwd());
  if (!reason) return;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason:
        `AI Software Factory guard: ${reason}. The factory never does this on its own. ` +
        "Stop and tell the user the exact command so they can review and run it themselves.",
    },
  }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
