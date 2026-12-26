#!/bin/bash
# Minimal Next.js repo already connected to the factory (no node_modules needed for spec/plan stages).
set -euo pipefail
mkdir -p app/api/time .factory/work
cat > package.json <<'J'
{ "name": "eval-app", "private": true, "scripts": { "test": "vitest run", "build": "next build" },
  "dependencies": { "next": "^16.5.3", "react": "^19.3.1", "react-dom": "^19.3.1" },
  "devDependencies": { "typescript": "^7.1.2", "vitest": "^5.1.2" } }
J
printf 'export function GET() {\n  return Response.json({ now: new Date().toISOString() });\n}\n' > app/api/time/route.ts
cat > .factory/config.json <<'J'
{ "stacks": ["nextjs"], "gates": { "test": "npm test", "build": "npm run build" },
  "ship": { "baseBranch": "main" } }
J
git init -q -b main && git add -A && git -c user.email=eval@example.com -c user.name=eval commit -qm init
