---
name: verify
description: AI Software Factory stage 4 - run every quality gate from .factory/config.json (lint, typecheck, tests, build, terraform fmt/validate/test) deterministically and write gate-report.json. Red gates send the task back to build automatically, up to the attempt limit. Use for /factory:verify, or when /factory:run reaches verify.
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/*)
---

# Stage 4: Verify

`STATE` = `node ${CLAUDE_PLUGIN_ROOT}/scripts/factory-state.mjs`, `GATE` = `node ${CLAUDE_PLUGIN_ROOT}/scripts/factory-gate.mjs`.

No LLM decides whether checks passed: the gate script does.

1. `STATE start verify`. If refused (build not done), report and stop.
2. Run `GATE` (all gates; never `--only` here). Exit 0 = green, 1 = red. It may take minutes.
3. **Green** → `STATE complete verify`. Report the gate line (for example `lint=pass test=pass build=pass`) and move on to review.
4. **Red** → `STATE fail verify --reason "<failed gate names>"`. The output says whether another build attempt is allowed.
   - Allowed: say in one line which gates failed, then run the build skill again (`/factory:build`, a fix round), then this verify skill again. This loop needs no human.
   - Not allowed (limit reached): stop. Show the failing gates with the key lines of output, and tell the user the task is blocked and what their options are (fix by hand and run `/factory:verify`, revise the plan with `/factory:plan`, or raise `verify.maxBuildAttempts`).

Do not edit code in this skill, and never weaken a gate (editing `.factory/config.json`, skipping tests, adding `--passWithNoTests`) to make it pass.
