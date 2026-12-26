---
name: init
description: Set up the AI Software Factory in the current repository - detect the stack (Next.js/TypeScript, Terraform), write .factory/config.json with the quality-gate commands, and check that the gates are green before any task starts. Use when the user wants to start using the factory in a repo, or when another factory command reports that .factory/config.json is missing.
argument-hint: "[--force]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/*) Bash(git status*) Bash(git rev-parse*) Bash(gh auth status*)
---

# Factory init

Connect this repository to the AI Software Factory. Arguments: `$ARGUMENTS` (`--force` overwrites an existing config).

## Steps

1. **Detect.** Run `node ${CLAUDE_PLUGIN_ROOT}/scripts/factory-init.mjs` (prints a proposal, changes nothing).
   If `.factory/config.json` already exists and `--force` was not given, show the existing config, say so and stop.

2. **Confirm with the user.** Show the detected stacks, every gate command, the base branch, and the notes. Explain briefly what a gate is: a command that must pass before the factory moves on. Ask with AskUserQuestion whether to write it as is or change something first (they can name changes in "Other"). Writing creates `.factory/config.json` and `.factory/.gitignore`, and appends a short section to `CLAUDE.md`.

3. **Write.** Run `node ${CLAUDE_PLUGIN_ROOT}/scripts/factory-init.mjs --write` (add `--force` if it was given). Apply any changes the user asked for by editing `.factory/config.json` afterwards; keep it valid JSON. A gate is a command string, or `{ "run": "...", "requires": "<binary>", "optional": true }`.

4. **Baseline.** Run `node ${CLAUDE_PLUGIN_ROOT}/scripts/factory-gate.mjs --no-write`. The factory assumes the gates are green before a task starts; otherwise every task fails verify on problems it did not cause.
   - Green: say so.
   - Red: show which gates fail and the output. Suggest fixing them first, or marking a gate `"optional": true`, or removing a gate that cannot work here. Do not fix the code yourself unless the user asks.

5. **Prerequisites.** Check and report, without fixing:
   - git repository with at least one commit (`git rev-parse HEAD`);
   - `gh auth status` succeeds (needed only for opening PRs; without it ship does a dry run);
   - for Terraform: `terraform` on PATH; `tflint` and `trivy` are optional extras.

6. **Finish.** Suggest committing `.factory/config.json`, `.factory/.gitignore` and the `CLAUDE.md` change to the base branch before the first task: build branches from the base branch and stops on unrelated uncommitted changes. Do not commit for them unless they ask. Tell the user how to start: `/factory:run "<what to build>"`, and that they approve the spec and the plan, the factory does the rest up to a draft PR, and they merge it.
