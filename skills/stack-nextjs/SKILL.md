---
name: stack-nextjs
description: AI Software Factory stack adapter for Next.js / React / TypeScript projects - conventions for the App Router, route handlers, server and client components, testing with Vitest, and the anti-patterns reviewers check. Loaded by factory agents when .factory/config.json lists the "nextjs" stack.
user-invocable: false
---

# Stack adapter: Next.js + TypeScript

Read the project first: `package.json` (Next.js major version, test runner, lint setup), `tsconfig.json` (path aliases such as `@/`), and whether the code lives in `app/` or `src/app/`. The project's existing patterns win over this list.

## Conventions
- **App Router.** Pages are `app/**/page.tsx`, layouts `layout.tsx`, API endpoints `app/**/route.ts` exporting `GET`, `POST`, ... functions that take a `Request` and return a `Response` (or `NextResponse`).
- **Dynamic params are a Promise** in Next.js 15+ (synchronous access was removed in 16): `export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) { const { id } = await params }`. The same holds for `params` and `searchParams` in pages.
- **Server components by default.** Add `"use client"` only to components that need state, effects, or browser APIs, as low in the tree as possible.
- **Data mutations** via route handlers or server actions (`"use server"`); validate input at that boundary (the project's validator, e.g. zod, if it has one).
- **Secrets** only in server code and non-`NEXT_PUBLIC_` env vars. Anything `NEXT_PUBLIC_*` ships to the browser.
- **Types:** no `any` in new code; export types that callers need; keep `strict` passing.
- **Typecheck on a fresh checkout** needs generated types: run `next typegen` (Next.js 15.5+) before `tsc --noEmit`, or `next build`.

## Tests
- Prefer the project's runner. Default for new projects: **Vitest** (`vitest run` in CI; `CI=1` is set by the gate script so watch mode is off).
- **Route handlers:** import the handler and call it directly: `const res = await GET(new Request("http://localhost/api/health")); expect(res.status).toBe(200); expect(await res.json()).toEqual({...})`. For dynamic routes pass `{ params: Promise.resolve({ id: "1" }) }`.
- **Components:** React Testing Library (`@testing-library/react`) with `jsdom`; query by role and text, not by class names. Async server components are hard to unit-test: test their data functions directly instead.
- Each acceptance criterion maps to at least one test named after it, e.g. `it("AC-2: returns 400 for an invalid email", ...)`.

## Anti-patterns reviewers flag
- Fetching your own route handler from a server component (call the function directly).
- Secrets or tokens in client components or `NEXT_PUBLIC_*`.
- `"use client"` on a whole page or layout to fix one interactive widget.
- Missing auth/authorization checks in route handlers and server actions.
- Unvalidated `request.json()` used directly in a database query.
- `dangerouslySetInnerHTML` with user-controlled content.
- Synchronous access to `params`/`searchParams`, `cookies()` or `headers()` without `await` in Next.js 15+.
- New dependencies for things the platform already does (fetch, URL, crypto.randomUUID).
