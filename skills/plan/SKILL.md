---
name: plan
description: AI Software Factory stage 2 - turn the approved spec.md into an approved plan.md (ordered tasks, files, tests, acceptance-criteria coverage, infrastructure risks) using the architect agent, then ask the user to approve. Use for /factory:plan, or when /factory:run reaches the plan stage.
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/*)
---

# Stage 2: Plan

`STATE` means `node ${CLAUDE_PLUGIN_ROOT}/scripts/factory-state.mjs`. Write user-facing text in the user's language.

## 1. Route by `STATE status --json` → `stages.plan.status`
- `pending` or `failed` → `STATE start plan`. If it refuses (spec not approved), report why and stop: point to `/factory:spec`.
- `in_progress` → continue (use `stages.plan.feedback` if present).
- `awaiting_approval` → go to step 4.
- `done` → say the plan is approved; next is `/factory:build`. Rework only if the user asks explicitly: `STATE start plan` (resets build and later stages).

## 2. Draft with the architect agent
Delegate to the `factory:architect` agent and wait for it. Give it:
- the work directory (`STATE path`), which holds the approved `spec.md`;
- the template `${CLAUDE_PLUGIN_ROOT}/templates/plan.md`;
- rejection feedback verbatim, if any.

## 3. Check and complete
Read `plan.md`. Check yourself that every `AC-n` from `spec.md` appears in the coverage table with a test; if not, fix the plan or send it back to the architect with the gap. For Terraform changes, check that "Risks and rollback" lists anything replaced or destroyed.
Run `STATE complete plan`; fix and repeat if it refuses.

## 4. Human gate
Show: the approach (2–3 sentences), the numbered task list, the risks (call out any infrastructure replace or destroy explicitly), and the file path. Ask with AskUserQuestion, header "Plan":
- **Approve**: agents implement it and stop at a draft PR.
- **Request changes**: they say what to change.
- **Pause**: come back later with `/factory:run`.

- Approve → `STATE approve plan --by user`. Say that from here the factory works on its own until the draft PR (build, verify, review), and the user will be asked again only before pushing.
- Changes → `STATE reject plan --reason "<their words>"`, back to step 2.
- Pause → stop.

Never approve on the user's behalf.
