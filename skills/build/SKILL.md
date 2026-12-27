---
name: build
description: AI Software Factory stage 3 - implement the approved plan on the task's factory/<slug> git branch with the implementer agent (test-first), then have the test-engineer agent make sure every acceptance criterion has a test. Also fixes red gates after a failed verify. Use for /factory:build, or when /factory:run reaches build.
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/*) Bash(git status*) Bash(git switch *) Bash(git branch*) Bash(git rev-parse*) Bash(git fetch*) Bash(git add .factory/*) Bash(git commit *) Bash(git log*)
---

# Stage 3: Build

`STATE` = `node ${CLAUDE_PLUGIN_ROOT}/scripts/factory-state.mjs`, `GATE` = `node ${CLAUDE_PLUGIN_ROOT}/scripts/factory-gate.mjs`.

## 1. Start
Read `STATE status --json`. Note whether `stages.verify.status` is `failed`: then this is a **fix round**, and `gate-report.json` in the work directory says what is red.
Run `STATE start build`. If it refuses, report the reason and stop:
- spec or plan not approved → point to `/factory:spec` or `/factory:plan`;
- attempt limit reached → the task is blocked. Show the last failing gates from `gate-report.json` and ask the human how to proceed (fix by hand, revise the plan with `/factory:plan`, or raise `verify.maxBuildAttempts` in `.factory/config.json`).

## 2. Branch
Task branch: `branch` from the state.
- Run `git status --porcelain`. Changes inside `.factory/` are expected. If there are other uncommitted changes, ask the user whether to stop so they can commit or stash them; never stash, reset or discard their work yourself.
- **Task branch exists** (a fix round, or a resumed task): `git switch <branch>`. Do not rebase or merge it onto a newer base.
- **New task branch:** get the start point with `STATE base --fetch`. It fetches the base branch from the remote and prints `origin/<base>` (or the local base branch when there is no remote). Read its stderr:
  - a failed fetch: mention it to the user and continue from the last fetched state;
  - local commits not on the remote, or no `.factory/config.json` on the remote: the task branch would miss them. Ask with AskUserQuestion: they push the base branch themselves and you continue (re-run `STATE base --fetch` and check again), or you branch from the local base branch instead (then the start point is the local base branch name), or stop. Never push the base branch yourself.

  Then `git switch --no-track -c <branch> <start point>` and record it with `STATE base --set <start point>`: from now on `STATE base` returns it, so build, review and ship all diff against the same ref. `--no-track` keeps the task branch from tracking the base branch, so a later push can never land on it.
- On the first build (not a fix round): commit the approved spec and plan as the branch's first commit: `git add .factory/work/<slug>/spec.md .factory/work/<slug>/plan.md` and `git commit -m "docs(factory): spec and plan for <slug>"`.

## 3. Implement
Delegate to the `factory:implementer` agent and wait for it. Give it:
- the work directory (`STATE path`), the branch, the plugin root `${CLAUDE_PLUGIN_ROOT}`;
- on a fix round: the failed gate names and their output from `gate-report.json`, and the instruction to fix those failures without changing the plan;
- on the first build: the instruction to implement `plan.md` task by task.

If the implementer reports the plan is impossible, stop: run `STATE fail build --reason "<why>"`, show the user the reason, and suggest revising the plan with `/factory:plan`.

## 4. Tests
On the first build, delegate to the `factory:test-engineer` agent (wait for it) with the work directory, so every `AC-n` has a test. On a fix round, skip this unless the failures were in tests for missing criteria.

## 5. Complete
Confirm the branch has new commits (`git log <base ref>..HEAD --oneline`, where the base ref is the output of `STATE base`). Run `STATE complete build`. Report in two or three lines what was built, then continue with verify (`/factory:verify`); when called from `/factory:run`, return so it continues.
