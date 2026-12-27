---
name: ship
description: AI Software Factory stage 6 - commit the task's spec, plan and review, push the factory/<slug> branch and open a draft pull request whose description comes from the spec, plan, gate report and review. Never merges. Falls back to a dry run (PR text written locally) without a remote or gh. Use for /factory:ship, or when /factory:run reaches ship.
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/*) Bash(git status*) Bash(git add .factory/*) Bash(git commit *) Bash(git remote*) Bash(git rev-parse*) Bash(git log*) Bash(gh auth status*) Bash(gh pr view*) Bash(gh pr list*)
---

# Stage 6: Ship

`STATE` = `node ${CLAUDE_PLUGIN_ROOT}/scripts/factory-state.mjs`. Settings: `ship` in `.factory/config.json` (`baseBranch`, `remote`, `draftPR`, `confirmBeforePush`).

The factory never merges. A human reviews and merges the PR.

## 1. Start
`STATE start ship`; stop with the reason if refused. Make sure you are on the task branch (`branch` in the state) and the working tree has nothing uncommitted outside `.factory/`. The base ref for any diff or log is `STATE base` (for example `origin/main`); the PR itself targets the branch name `ship.baseBranch`.

## 2. PR description
Write `pr-body.md` in the work directory from `${CLAUDE_PLUGIN_ROOT}/templates/pr-body.md`, using `spec.md`, `plan.md`, `gate-report.json`, `review.md` and the approvals in the state. Replace every `{{...}}`. For Terraform changes, fill "Infrastructure impact" with the resources added/changed/destroyed and the exact command a human runs to apply. Keep it short and in the language the repository's existing PRs use (default English).

PR title: a conventional-commit line from the spec's goal, for example `feat(api): add /api/health endpoint`.

## 3. Commit the audit trail
`git add .factory/work/<slug>/` and commit with `docs(factory): review and PR notes for <slug>` if anything changed. (`gate-report.json` and `current` are git-ignored by `.factory/.gitignore`.)

## 4. Dry run or real PR
Use a **dry run** when `git remote get-url <remote>` fails or `gh auth status` fails: then `STATE complete ship --dry-run`, and tell the user where `pr-body.md` is, that the branch is ready locally, and the commands they would run to publish it.

Otherwise:
1. If `confirmBeforePush` is true, ask with AskUserQuestion: "Push branch `<branch>` to `<remote>` and open a draft PR against `<base>`?" (options: Push and open the PR / Not now). On "Not now", stop: the stage stays in progress and `/factory:ship` resumes it.
2. `git push -u <remote> <branch>`.
3. Unless a PR for this branch already exists (`gh pr list --head <branch>`), run `gh pr create --draft --base <base> --head <branch> --title "<title>" --body-file <work dir>/pr-body.md` (omit `--draft` if `draftPR` is false). Take the URL from its output.
4. `STATE complete ship --pr <url>`.

## 5. Report
Give the user the PR link, the gate summary, the number of review findings fixed, and anything left for the human (open minor findings, infrastructure apply command). Remind them that merging is theirs.
