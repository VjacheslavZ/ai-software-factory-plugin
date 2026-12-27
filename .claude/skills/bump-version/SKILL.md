---
name: bump-version
description: Bump the factory plugin version (semver) and write the CHANGELOG entry for shipped changes. Use whenever files the plugin ships (skills/, agents/, hooks/, scripts/, templates/, .claude-plugin/plugin.json) changed and before committing them, when a commit is blocked by the version check, or when the user asks to bump the version or prepare a release.
argument-hint: "[patch|minor|major|X.Y.Z]"
allowed-tools: Bash(node tools/version.mjs *) Bash(git fetch*) Bash(git diff*) Bash(git log*) Bash(git status*) Read Edit
---

# Bump the plugin version

Installed copies of the plugin update only when `version` in `.claude-plugin/plugin.json` changes.
Every change to shipped files must therefore land with a version above the released one.
"Released" is the version on `origin/main`. Several commits can share one release: the version is
computed from the released one, so bumping again before a push never skips numbers.

## Steps

1. Refresh the release ref: `git fetch --quiet origin main` (if it fails, say so and continue with the
   local `origin/main`).
2. Run `node tools/version.mjs check`. If it says ok and nothing needs a bump, report that and stop.
3. Read what changed since the release: `git diff origin/main --stat -- skills agents hooks scripts templates .claude-plugin`
   and `git diff origin/main -- <files>` where the stat is not enough. Also look at untracked files the
   check listed.
4. Pick the level. If `$ARGUMENTS` names one (`patch`, `minor`, `major` or `X.Y.Z`), use it. Otherwise:
   - **major**: a change that breaks existing users: renamed or removed skills or agents, a
     `.factory/config.json` key removed or its meaning changed, a state.json format that old tasks cannot
     read, a guard that now blocks something users relied on.
   - **minor**: new behaviour that keeps existing projects working: a new skill, agent, gate type, config
     option (with a default), stack adapter, or a stage that does more.
   - **patch**: fixes and wording that do not change what a user has to do.
   While the version is `0.x`, breaking changes may go in a minor bump; say so in the entry.
5. Run `node tools/version.mjs bump <level>`. It updates `plugin.json` and creates or renames the
   `## [X.Y.Z] - date` section at the top of `CHANGELOG.md`.
6. Edit that section: replace the `- TODO: describe the change` line with one bullet per user-visible
   change, grouped under `### Added`, `### Changed`, `### Fixed` (and `### Breaking` when there is one),
   skipping empty groups. Write for plugin users: what they will notice and what they must do (for
   example "re-run `/factory:init --force`"). Keep entries already in the section.
7. Run `node tools/version.mjs check` again; it must print ok.
8. Report the old and new version and the entries. Do not commit or push unless the user asked; when
   committing, stage `.claude-plugin/plugin.json` and `CHANGELOG.md` together with the change.

## Notes

- Changes outside the shipped paths (README, tests, examples, evals, tools) need no bump.
- A PreToolUse hook in `.claude/settings.json` denies `git commit` when staged shipped files are not
  covered by a bump. `FACTORY_VERSION_CHECK=off` bypasses it; use that only when the user asks.
- Never lower the version or reuse a released number.
