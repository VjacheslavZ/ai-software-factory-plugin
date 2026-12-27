---
name: review
description: AI Software Factory stage 5 - review the factory branch with parallel code, security and (for Terraform) infra reviewer agents, verify each blocking finding, have the implementer fix them, re-run the gates, and write review.md with a verdict. Use for /factory:review, or when /factory:run reaches review.
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/*) Bash(git diff*) Bash(git log*) Bash(git status*)
---

# Stage 5: Review

`STATE` = `node ${CLAUDE_PLUGIN_ROOT}/scripts/factory-state.mjs`, `GATE` = `node ${CLAUDE_PLUGIN_ROOT}/scripts/factory-gate.mjs`.
Base ref: the output of `STATE base` (for example `origin/main`); always diff against it, not against the local base branch, which may be stale. Fix limit: `review.maxFixIterations` in `.factory/config.json`.

## 1. Start
`STATE start review`; stop with the reason if refused. Make sure you are on the task branch.

## 2. Pick reviewers
`git diff --stat <base ref>...HEAD`. Always run `factory:code-reviewer` and `factory:security-reviewer`. Add `factory:infra-reviewer` when the diff touches `*.tf`, `*.tfvars` or `*.tftest.hcl` files.

## 3. Review (in parallel)
Launch the chosen reviewers in a single message, so they run in parallel, and wait for all of them. Give each: the work directory (`STATE path`), the base ref and the task branch (they diff `<base ref>...HEAD`), and for the infra reviewer whether credentials for `terraform plan` are configured (assume not, unless `.factory/config.json` has a `tf-plan` gate).

## 4. Triage
Merge the findings and drop duplicates. For every `blocking` and `major` finding, check it yourself by reading the code: is the scenario real? Mark false positives "dismissed" with a one-line reason. Do not dismiss a finding just because fixing it is work.

## 5. Fix loop
While confirmed `blocking` or `major` findings remain and fewer than `maxFixIterations` fix rounds were made:
1. Delegate to `factory:implementer` (wait) with the findings verbatim and the instruction to fix them on the task branch and commit.
2. Re-run the reviewers that reported those findings, on the new diff, to confirm the fixes and catch regressions.

## 6. Gates and verdict
Run `GATE` (always, even without fixes: review must end on a fresh gate run). If red, give the implementer the failures and run it again; this counts as a fix round.

Write `review.md` in the work directory from `${CLAUDE_PLUGIN_ROOT}/templates/review.md`: every finding with its severity, reviewer, location and resolution (fixed / dismissed with reason / open), the spec-compliance table, and the number of fix rounds. Replace every `{{...}}`.
- No open blocking or major findings and gates green → last line `Verdict: PASS`, then `STATE complete review`.
- Otherwise → last line `Verdict: CHANGES REQUIRED`. Stop and show the user the open findings. They decide: fix by hand and re-run `/factory:review`, or accept the risk. Only if they explicitly accept, mark those findings "accepted by user" in `review.md`, set `Verdict: PASS` and complete.

`minor` findings never block; list them in `review.md` for the PR reviewer.
