# AI Software Factory (plugin source)

This repository is the source of the `factory` Claude Code plugin. Files under `skills/`, `agents/`,
`hooks/`, `scripts/`, `templates/` and `.claude-plugin/plugin.json` ship to users.

- Any change to shipped files needs a version bump: use the `bump-version` skill before committing.
  A commit hook enforces it against `origin/main`.
- The project must contain no Russian (or other non-English) text.
- Scripts are Node >= 18 with zero dependencies. Run `npm test` and `npm run validate` before committing.
