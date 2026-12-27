# AI Software Factory

A Claude Code plugin that takes every task through the same pipeline:

```
idea → spec ──(human approves)──► plan ──(human approves)──► build → verify → review → draft PR ──(human merges)
                                                               ▲        │
                                                               └─ red gates (up to N attempts)
```

The factory is reusable: install it in any repository, and plug in your stack through an adapter. Adapters ship for **Next.js/TypeScript** and **Terraform/AWS**.

## Installation

```text
/plugin marketplace add VjacheslavZ/ai-software-factory-plugin
/plugin install factory@ai-software-factory
```

To work on the factory itself without installing it:

```bash
claude --plugin-dir /path/to/ai-software-factory-plugin
```

Requirements: Node.js ≥ 18 and git. Opening PRs needs `gh` with `gh auth login` done; without it, ship does a dry run. Terraform projects need `terraform` ≥ 1.7; `tflint` and `trivy` are used when installed.

## Usage

```text
/factory:init                       # once per repository: stack, gates, baseline check
/factory:run "add GET /api/health with uptime"
/factory:status                     # where the task is and what comes next
```

`/factory:run` moves through the stages and stops only for human decisions:

| Stage | Who works | Output | Human decision |
|---|---|---|---|
| `spec` | `spec-writer` agent | `spec.md` with acceptance criteria AC-n | **approve / request changes / pause** |
| `plan` | `architect` agent | `plan.md`: tasks, files, tests, risks | **approve / request changes / pause** |
| `build` | `implementer` + `test-engineer` | commits on branch `factory/<slug>` | – |
| `verify` | `factory-gate.mjs` script | `gate-report.json` | – (red gates send the task back to build) |
| `review` | `code-` / `security-` / `infra-reviewer` in parallel | `review.md` with a verdict | only if blocking findings could not be fixed |
| `ship` | – | branch push and draft PR | **confirm the push**, then **merge** |

Each stage can also run on its own: `/factory:spec`, `/factory:plan`, `/factory:build`, `/factory:verify`, `/factory:review`, `/factory:ship`. After a pause, `/factory:run` resumes where the task stopped.

## What the factory adds to your repository

```
.factory/
├── config.json            # stacks and gate commands (created by /factory:init)
├── .gitignore             # current, gate-report.json
├── current                # the active task
└── work/<slug>/
    ├── state.json         # stages, approvals, attempts, history
    ├── spec.md  plan.md  review.md  pr-body.md
    └── gate-report.json
```

`spec.md`, `plan.md` and `review.md` are committed to the task branch, so the reasoning behind each change stays in history.

### `.factory/config.json`

```json
{
  "stacks": ["nextjs", "terraform"],
  "gates": {
    "typecheck": "npm run typecheck",
    "test": "npm test",
    "build": "npm run build",
    "tf-fmt": "terraform fmt -check -recursive -diff",
    "tflint": { "run": "tflint --recursive", "requires": "tflint", "optional": true }
  },
  "verify": { "maxBuildAttempts": 3, "gateTimeoutSec": 900 },
  "review": { "maxFixIterations": 2 },
  "ship":   { "baseBranch": "main", "remote": "origin", "draftPR": true, "confirmBeforePush": true }
}
```

A gate is a command string or an object `{ run, requires, optional, timeoutSec, cwd }`. Gates run in order. When the binary named in `requires` is missing, a required gate fails and an optional one is skipped. A failing optional gate is reported as a warning, not a failure.

## How it works

- **Code enforces the rules, not prompts.** Every transition goes through `scripts/factory-state.mjs`. It refuses to start plan before the spec is approved, to start build without both approvals, to complete verify on a stale or partial gate report, and to complete review without a fresh gate run and `Verdict: PASS`. Restarting a stage resets every later stage, approvals included.
- **Gates are deterministic.** `scripts/factory-gate.mjs` runs the configured commands and writes the report. No model decides whether the tests passed.
- **Guard.** A `PreToolUse` hook (`scripts/factory-guard.mjs`) blocks `terraform apply/destroy/import/state rm`, deleting `aws` commands, force pushes, pushes to `main/master`, and `gh pr merge`. It also blocks `terraform test` when any `*.tftest.hcl` could run a real `apply` (no `mock_provider`, and not every `run` uses `command = plan`); the gate script checks the same. The guard is a safety net against mistakes, not a security boundary. A human runs these commands themselves, for example with the `!` prefix in the prompt. To disable it: `FACTORY_GUARD=off`.
- **Fresh base.** A new task branch starts from the freshly fetched `origin/<baseBranch>` (`factory-state.mjs base --fetch`), not from a possibly stale local branch, and every diff in build, review and ship uses that same ref. Without a remote, the local base branch is used.
- **Least privilege.** The architect and reviewers never change code. The implementer commits only to the task branch and never pushes.
- **SessionStart.** When a repository has an unfinished task, a new session gets its status as context.

## Adding a stack

1. Create `skills/stack-<name>/SKILL.md` with conventions, how to write tests, and anti-patterns for reviewers (see `skills/stack-terraform` as an example).
2. Teach `scripts/factory-init.mjs` to detect the stack and propose gates (a `detect<Name>` function).
3. Agents pick the adapter up on their own: they read `config.stacks` and invoke `factory:stack-<name>`.

## Development

```bash
npm test                                          # script unit tests (node:test, no dependencies)
claude plugin validate .                          # plugin structure
claude plugin eval . --scaffold --no-publish      # behavioural eval cases (uses tokens)
```

`examples/nextjs-sample` and `examples/terraform-sample` are sandboxes for end-to-end runs; each has its own README.

## Layout

```
.claude-plugin/   plugin.json, marketplace.json
skills/           init, spec, plan, build, verify, review, ship, run, status, stack-nextjs, stack-terraform
agents/           spec-writer, architect, implementer, test-engineer, code-reviewer, security-reviewer, infra-reviewer
hooks/            hooks.json (guard + SessionStart)
scripts/          factory-state, factory-gate, factory-guard, factory-init, lib
templates/        spec.md, plan.md, review.md, pr-body.md
evals/            claude plugin eval cases
examples/         nextjs-sample, terraform-sample
test/             script unit tests
```
