# AGENTS.md

## Purpose

This repository is a realtime multiplayer trivia app built with Vue 3, TypeScript, Vite, Pinia, Vue Router, Tailwind CSS v4, motion-v and Vitest, served with its API by one Cloudflare Worker (Hono, Better Auth, D1, R2, Durable Objects) in [`workers/api`](workers/api).

Use this file as the default operating guide for agents working in this repo.

## Setup

1. Install dependencies with `npm install` and `npm --prefix workers/api install`.
2. Copy `.env.example` to `.env`.
3. Put the Worker's local secrets in `workers/api/.dev.vars` and apply its D1 migrations with `npm --prefix workers/api run db:migrate:local`.
4. Run the Worker with `npm --prefix workers/api run dev`; `npm run dev` proxies `/api` to it.

## Commands

- `npm run dev`: start the Vite dev server
- `npm run dev:mock`: start the Vite dev server on the in-browser mock backend in [`src/mocks`](src/mocks), with no Worker
- `npm run build`: type-check and build production assets
- `npm run type-check`: run TypeScript checks without emitting files
- `npm run lint`: run ESLint across the repo
- `npm run format`: run Prettier across the repo
- `npm run test`: run the Vitest suite
- `npm run preview`: preview the production build locally

Run `npm run type-check`, `npm run lint`, and `npm run format` after code changes at minimum. Run `npm run test` when touching shared helpers, stores, or other covered logic. Run `npm run build` when touching app wiring, routing, or type-heavy flows.

## Project Layout

- [`src/main.ts`](src/main.ts): app bootstrap
- [`src/router/index.ts`](src/router/index.ts): route definitions
- [`src/views`](src/views): top-level route views
- [`src/components`](src/components): shared UI and layout components
- [`src/components/play`](src/components/play): extracted live-game phase and host-control components used by the play view
- [`src/stores`](src/stores): Pinia stores using the setup-store pattern
- [`src/services`](src/services): the `/api` client, the service calls, and the game socket
- [`src/composables`](src/composables): reusable composition logic
- [`src/lib`](src/lib): shared client helpers, auth bootstrap, local storage helpers, and their Vitest coverage
- [`src/mocks`](src/mocks): mock-mode backend (fake API client and game socket, seed data, test-card pictures, dev panel), swapped in by `vite --mode mock`
- [`src/types/domain.ts`](src/types/domain.ts): shared domain model types
- [`src/types/db-rows.ts`](src/types/db-rows.ts): typed row shapes the API returns, used when normalizing its results
- [`src/assets/main.css`](src/assets/main.css): global theme tokens and shared utility classes
- [`src/lib/liveGame.ts`](src/lib/liveGame.ts): the live game rules, run by the `LiveSession` Durable Object
- [`workers/api`](workers/api): the Worker: routes, Better Auth, the `LiveSession` Durable Object, nightly jobs, D1 migrations and its own Vitest suite
- [`supabase`](supabase): the old Supabase backend, kept until the cutover is done (see [`docs/cloudflare-migration.md`](docs/cloudflare-migration.md))
- [`scripts`](scripts): one-shot maintenance scripts run with a service-role key
- [`workers/media-reaper`](workers/media-reaper): Cloudflare Cron Trigger that deletes R2 objects the retention jobs marked

## Repo Conventions

- Prefer TypeScript-first changes and keep domain types in sync with the API's payload shapes.
- Use the `@/` alias for imports from `src`.
- Follow the existing Pinia setup-store style with `ref`, `computed`, and plain async functions.
- Keep view components thin when possible; push backend access into `src/services` and shared state into `src/stores`.
- Live games run in the `LiveSession` Durable Object, which pushes snapshots over the socket. When changing session lifecycle behavior, review [`src/lib/liveGame.ts`](src/lib/liveGame.ts), [`workers/api/src/liveSession.ts`](workers/api/src/liveSession.ts), [`src/services/gameService.ts`](src/services/gameService.ts) and [`src/services/realtime.ts`](src/services/realtime.ts).
- Tailwind v4 theme tokens and custom utility classes live in [`src/assets/main.css`](src/assets/main.css). Extend that file instead of scattering duplicate color or radius values.
- UI styling in this repo is intentionally bold and motion-aware. Preserve the current visual language instead of flattening it into generic defaults.
- Existing code omits semicolons and uses single quotes. Match the current formatting style.

## Backend Notes

- Make every D1 schema change through a committed migration in [`workers/api/migrations`](workers/api/migrations); never change a database only from the dashboard or `wrangler d1 execute`.
- Retention jobs ship report-only (`RETENTION_MODE = "report"`). Never arm one, or shorten its window, without reading a cycle of `retention_runs` first: both deletions are irreversible.
- Guests (Better Auth anonymous users) are expected and are created only on the routes that need an identity.
- Invite links point to live sessions, not reusable quiz templates.
- Resume behavior is same-browser only and relies on both the auth cookie and local storage.
- Client-side guards are not enough for game integrity. If you change answer submission, session advancement, scoring, or host controls, keep enforcement in the Worker and the Durable Object.
- Treat schema and API changes as application changes, not docs-only edits.
- When a route, snapshot field or phase rule changes, update the mock in [`src/mocks`](src/mocks) to match, so mock mode keeps showing what production shows.

## Testing And Validation

Vitest is set up for shared client-side logic in [`src/lib`](src/lib), and the Worker has its own suite run inside workerd (`npm --prefix workers/api test`). There is still no dedicated e2e setup. Validate changes with:

1. `npm run type-check`
2. `npm run lint`
3. `npm run format`
4. `npm run test` when the changed logic has Vitest coverage or belongs in shared helpers
5. `npm run build` for broader integration confidence
6. `npm --prefix workers/api run type-check` and `npm --prefix workers/api test` when the Worker or `src/lib/liveGame.ts` changes
7. Manual smoke testing of the affected route or multiplayer flow on staging when behavior depends on the Worker or the socket

## Agent Expectations

- Do not start `npm run dev`, `npm run preview`, or another local development server unless the user explicitly requests it. Assume the user manages running server processes for manual UI verification.
- Do not introduce a new framework, state library, or styling system without explicit user approval.
- Avoid broad refactors unless they are required for the task.
- If a change touches the D1 schema or API contracts, call that out clearly in your summary.
- If you cannot fully validate a change because Cloudflare credentials or backend resources are unavailable, say so explicitly.
