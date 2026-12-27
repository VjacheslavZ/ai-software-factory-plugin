# Changelog

All notable changes to the factory plugin. Versions follow semver; installed copies update only when `version` in `.claude-plugin/plugin.json` changes.

## [0.2.0] - 2026-12-27

### Added

- `factory-state.mjs base`: prints the ref a task branches from and is reviewed against. `--fetch` runs
  `git fetch <remote> <baseBranch>` first; `--set REF` records the start point per task.
- Warnings when local `main` has commits that are not on `origin/main`, or when `origin/main` has no
  `.factory/config.json` yet.

### Changed

- `/factory:build` fetches the remote and creates the task branch from `origin/main` (fresh base, no
  upstream tracking) instead of the local `main`. If the remote is behind, it asks whether to push the
  base first, branch from the local base, or stop.
- `/factory:review`, `/factory:ship` and the code and infra reviewers diff against the recorded base ref.
  Tasks started on 0.1.0 keep working: without a recorded ref the base is computed as before.

## [0.1.0] - 2026-12-26

- First release: gated pipeline (spec, plan, build, verify, review, ship), `run` orchestrator,
  Next.js and Terraform stack adapters, command guard hook and session status hook.
