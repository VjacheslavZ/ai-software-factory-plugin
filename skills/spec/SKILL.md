---
name: spec
description: AI Software Factory stage 1 - turn a feature idea into an approved spec.md with numbered acceptance criteria. Asks the user clarifying questions, has the spec-writer agent draft it, then asks the user to approve or request changes. Use for /factory:spec, or when /factory:run reaches the spec stage.
argument-hint: "[\"<idea>\"]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/*)
---

# Stage 1: Spec

Idea from the user: `$ARGUMENTS` (empty = continue the current task).

`STATE` below means `node ${CLAUDE_PLUGIN_ROOT}/scripts/factory-state.mjs`. Write all user-facing text in the user's language.

## 1. Pick the task
- If `.factory/config.json` is missing, stop and suggest `/factory:init`.
- **Idea given:** run `STATE status --json`. If a current task exists and its `stage` is not `done`, ask with AskUserQuestion: continue that task, or start a new one for this idea. For a new one run `STATE new "<idea>" --slug <short-english-kebab-slug>` (3–5 words, it becomes the branch name `factory/<slug>`).
- **No idea:** use the current task. If there is none, ask the user what to build.

## 2. Route by the spec stage status (`STATE status --json` → `stages.spec.status`)
- `pending` or `failed` → run `STATE start spec`, go to step 3.
- `in_progress` → go to step 3 (include `stages.spec.feedback` if any: that is why the last draft was rejected).
- `awaiting_approval` → go to step 6.
- `done` → say the spec is already approved and point to `/factory:plan`. To rework an approved spec, the user must ask explicitly; then `STATE start spec` (this also revokes plan approval) and go to step 3.

## 3. Clarify
Look briefly at the code the idea touches (Glob/Grep, a few files) so your questions are concrete. If the idea leaves real decisions open (scope, behaviour on errors, who may use it, what must not change), ask up to 4 questions in one AskUserQuestion call, each with concrete options. Skip this step when the idea is already precise or this is a rework after rejection with clear feedback.

## 4. Draft with the spec-writer agent
Delegate to the `factory:spec-writer` agent and wait for its result (do not continue until it returns). Give it, in the prompt:
- the idea, the user's answers, and the rejection feedback, verbatim;
- the work directory: output of `STATE path`;
- the template: `${CLAUDE_PLUGIN_ROOT}/templates/spec.md`.

## 5. Check and complete
Read `spec.md` yourself. If its "Open questions" section has real questions, ask the user (AskUserQuestion), then update the spec with the answers yourself.
Run `STATE complete spec`. If it refuses, fix what it names in `spec.md` and run it again.

## 6. Human gate
Show the user: the goal (one sentence), the acceptance criteria list, the non-goals, and the file path so they can read the whole spec. Then ask with AskUserQuestion, header "Spec":
- **Approve**: the plan stage starts from this spec.
- **Request changes**: they describe what to change (or use "Other").
- **Pause**: leave it waiting; they will read the file and come back with `/factory:run`.

Then:
- Approve → `STATE approve spec --by user`. Report that the spec is approved; next is `/factory:plan`.
- Changes → `STATE reject spec --reason "<their words>"`, then go back to step 4 with that feedback. After three rejections in a row, suggest the user edit `spec.md` directly and then approve.
- Pause → stop and tell them how to resume.

Never approve on the user's behalf. Approval only comes from the user's own answer to this question in this session.
