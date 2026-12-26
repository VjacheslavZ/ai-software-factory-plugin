---
name: status
description: Show where the current AI Software Factory task is in the pipeline (spec, plan, build, verify, review, ship), what is waiting for the human, and the next step. Also lists all factory tasks and switches between them. Use when the user asks about factory progress or which task is active.
argument-hint: "[list | use <slug>]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/*)
---

# Factory status

Arguments: `$ARGUMENTS`

- No arguments: run `node ${CLAUDE_PLUGIN_ROOT}/scripts/factory-state.mjs status` and show the output as is, in a code block. Then add one sentence on what to do next, in the user's language.
- `list`: run `node ${CLAUDE_PLUGIN_ROOT}/scripts/factory-state.mjs list` (`*` marks the current task).
- `use <slug>`: run `node ${CLAUDE_PLUGIN_ROOT}/scripts/factory-state.mjs use <slug>`, then show its status.

If the script says there is no active task, suggest `/factory:run "<idea>"`. If `.factory/` does not exist, suggest `/factory:init`.
