---
name: run
description: Run the AI Software Factory pipeline end to end for a feature idea - spec (human approves), plan (human approves), build, verify, review, draft PR (human merges) - or resume the current task where it stopped. Use when the user asks the factory to build, implement or ship something, or says /factory:run.
when_to_use: Examples - "build feature X with the factory", "run the factory on: add rate limiting to /api/login", "continue the factory task", "resume the factory task".
argument-hint: "[\"<idea>\"]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/*)
---

# Factory run

Idea: `$ARGUMENTS` (empty = resume the current task).

`STATE` = `node ${CLAUDE_PLUGIN_ROOT}/scripts/factory-state.mjs`.

You are the orchestrator. Each stage has its own skill, which does the work and enforces its rules; you invoke them in order with the Skill tool and decide what comes next from the state, never from memory.

## Before the loop
- If `.factory/config.json` does not exist, invoke `factory:init` first, then continue.
- Idea given → invoke `factory:spec` with the idea as its argument (it creates the task, or asks whether to continue an unfinished one).
- No idea → `STATE status`. If there is no task, ask the user what to build.

## Loop
Repeat:
1. Run `STATE status --json`. Look at `stage` and `stages[stage].status`.
2. Act:

| stage | status | action |
|---|---|---|
| spec / plan | any but `done` | invoke `factory:spec` / `factory:plan` (they ask the human to approve) |
| build | any | invoke `factory:build` |
| verify | `failed` | invoke `factory:build` (a fix round), then continue |
| verify | other | invoke `factory:verify` |
| review | any | invoke `factory:review` |
| ship | any | invoke `factory:ship` |
| `done` | – | report and stop |

3. Stop the loop when:
   - the stage and status did not change after invoking its skill (the human paused, declined, or the task is blocked);
   - a skill reported it is blocked or needs a human decision;
   - `stage` is `done`.

Between stages, tell the user in one short line where the pipeline is (for example "Spec approved → planning"). Do not repeat what the stage skills already showed.

## At the end
Show `STATE status`. If the task is done, give the PR link (or the dry-run note). If it stopped early, say exactly why and the one command that resumes it: `/factory:run`.

## Rules
- Never approve a spec or plan for the user, never merge, never run `terraform apply`. The guard hook blocks the dangerous commands; do not look for ways around it.
- Never edit `state.json` by hand. Every transition goes through `STATE`.
