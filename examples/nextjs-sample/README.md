# Next.js sample for the AI Software Factory

A minimal Next.js App Router project with one route handler and a Vitest test, used to try the factory end to end.

```bash
npm install
claude --plugin-dir ../..      # load the factory from this checkout
/factory:init
/factory:run "add GET /api/health that returns status ok and process uptime in seconds"
```
