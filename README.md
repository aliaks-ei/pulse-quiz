# Pulse Quiz

[![Pulse Quiz — questions on the TV, answers on your phones](public/pulse-quiz.jpg)](https://pulse-quiz.party/)

**[Host a quiz night](https://pulse-quiz.party/)** · [Join a game](https://pulse-quiz.party/join)

Put the questions on a shared screen. Friends and family can follow your invite link or enter a room code and play as guests on their phones.

Build a picture round from your own photos, trim a video to the clue you want, or write a quick round of trivia. Set a timer or move on when everyone is ready.

## See the game

Select a screenshot to open it at full size. These screens use sample players and quizzes. The room code is for demonstration only.

[![TV preview of a World Capitals question with four answer choices](docs/images/tv.jpg)](docs/images/tv.jpg)

| Join from a phone                                                                         | See the final scores                                                             |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [![Lobby with a QR code and eight players](docs/images/lobby.jpg)](docs/images/lobby.jpg) | [![World Capitals scoreboard](docs/images/results.jpg)](docs/images/results.jpg) |

## Try a picture round

Click the illustration to preview it at full size. Pick an answer before opening the reveal.

[![Picture round asking what the fox is holding](docs/images/question.jpg)](docs/images/question.jpg)

<details>
<summary>Reveal the answer</summary>

[![B — the fox is holding a magnifying glass](docs/images/answer.jpg)](docs/images/answer.jpg)

</details>

## Architecture

One Worker serves the built app as static assets and everything under `/api`. The browser owns rendering and local interaction. The Worker is the source of truth for sign-in, scoring, authorization and game timing: each live game runs in its own `LiveSession` Durable Object, which pushes every viewer a snapshot over one WebSocket.

```text
Vue browser ── /api (Hono) ── Better Auth (Google + guests) ── D1
     │                    └── library, media URLs, uploads ── R2
     └── WebSocket /api/sessions/:id/socket ── LiveSession Durable Object ── D1
```

The game rules live in [`src/lib/liveGame.ts`](src/lib/liveGame.ts), shared by the Durable Object and the client tests.

## Prerequisites

- Node.js 22
- npm
- A Cloudflare account (Workers Free is enough) for staging or production

## Local setup

1. Install dependencies, for the app and the Worker:

   ```bash
   npm install
   npm --prefix workers/api install
   ```

2. Copy the environment template:

   ```bash
   cp .env.example .env
   ```

   | Variable                  | Purpose                                           |
   | ------------------------- | ------------------------------------------------- |
   | `VITE_APP_URL`            | App origin, defaulting to `http://localhost:5175` |
   | `VITE_TURNSTILE_SITE_KEY` | Cloudflare Turnstile sitekey, blank to skip       |

   Turnstile guards the one endpoint that creates users: guest sign-in. The template ships Cloudflare's "always passes" test sitekey. For a deployment, create a Turnstile widget for the Worker's hostname, put its sitekey in `VITE_TURNSTILE_SITE_KEY` at build time and its secret in the Worker's `TURNSTILE_SECRET_KEY`.

   Guests are only created on the routes that need one: `/join`, `/join/:inviteCode`, and the live session routes. The landing page, the auth pages and 404s adopt an existing session but never create one, so a crawler hitting `/` costs nothing.

3. Set the Worker's local secrets in `workers/api/.dev.vars` (`BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `TURNSTILE_SECRET_KEY`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`), apply the D1 migrations, and start it:

   ```bash
   cd workers/api
   npm run db:migrate:local
   npm run dev
   ```

4. Serve the frontend. Vite proxies `/api` and the game socket to `wrangler dev` on port 8787:

   ```bash
   npm run dev
   ```

## Mock mode

`npm run dev:mock` runs the whole app on mock data, with no Worker, no `.env` and no network. Vite's `mock` mode replaces `@/services/api` and `@/services/realtime` with the versions in [`src/mocks`](src/mocks): they answer every API route, auth call and game socket the app uses, and follow the game rules the Worker enforces. Production builds never include it.

- **Data.** A host with quizzes in each library state (live, room open, ready, empty draft, trashed), past sessions, players with long names and an uploaded photo, and quizzes in English with Russian, Polish and Belarusian translations.
- **Pictures.** "Picture Perfect" and "Aspect Ratio Studio" hold one question per common shape: 16:9, 4:3, 3:2, 21:9, 3:1, 1:1, 4:5, 3:4, 2:3, 9:16, a phone screenshot, a tiny 320×240 picture and a huge 6000×4000 one. Each reveal picture has a different shape from its question picture. Every picture is a test card: the coloured corners, the dashed safe area and the centre ring show whether a layout crops, letterboxes or stretches it.
- **Panel.** The **MOCK** button in the bottom-left corner switches who is signed in for that tab, opens each screen as the right user, and stages the studio game into any phase for the host or a player. "Long timers" holds a phase for 10 minutes; "Slow network" keeps loading states on screen.
- **Several tabs.** Data is shared by all tabs and kept across reloads, and the identity is per tab. Open the studio as the host in one window and as a player in another to play one game across both.
- **Uploads.** Uploaded pictures stay in the browser. Files up to 1.5 MB survive a reload; larger ones last until the page reloads.

"Reset mock data" in the panel goes back to the seed. `src/mocks/mockBackend.test.ts` runs the real `gameService` against the mock, so an API change the mock does not follow fails `npm run test`.

## Avatars

The six avatar presets ship with the app under [`public/avatars`](public/avatars).

An uploaded avatar goes through `POST /api/avatars`, which accepts a browser-normalized WebP of 1 MB or less, checks its file signature and dimensions, and stores it in R2 under `avatars/`. Only people in the same live session can get a URL for it.

## Question media

Question media lives in the private `pulse-quiz-question-media` R2 bucket. `PUT /api/media/upload` is the only writer: it checks the file signature against the declared type, enforces the 25 MB per-file limit, and refuses the upload when the account is over its storage quota (`plan_definitions.max_storage_bytes`, 500 MB on the free plan).

`POST /api/media/urls` is the only reader. It presigns objects for two hours after confirming the caller owns the quiz or plays in one of its unfinished games. [`src/lib/mediaUrl.ts`](src/lib/mediaUrl.ts) batches the requests and caches each URL until shortly before it expires.

Media a question no longer uses is not deleted from the browser. `POST /api/media/schedule-deletion` marks the asset `scheduled_for_deletion`, which frees the quota at once and leaves the object to the nightly reaper.

## Nightly jobs and retention

The Worker's cron trigger (03:10 UTC) runs the retention jobs, then the media reaper. Each job reads its window and its arming switch from the `retention_settings` table:

| Job                        | Takes                                                             | Window  |
| -------------------------- | ----------------------------------------------------------------- | ------- |
| `purge_trashed_games`      | Quizzes trashed and never restored, with their media marked first | 30 days |
| `expire_anonymous_users`   | Guest accounts with no player row, no quiz and no asset           | 15 days |
| `expire_anonymous_players` | Guest accounts whose games all ended; their seats stay in results | 15 days |
| `mark_detached_media`      | Assets no question references, marked for the reaper              | 1 day   |

`RETENTION_MODE = "report"` in `workers/api/wrangler.toml` runs every job as a dry run: it writes what it matched to `retention_runs` and deletes nothing. Read a cycle first, then switch the mode to `"settings"` and arm one job:

```bash
cd workers/api
npx wrangler d1 execute DB --remote --command \
  "SELECT job_key, ran_at, matched_count, sample FROM retention_runs ORDER BY ran_at DESC LIMIT 20"
```

Both deletions are irreversible. A quiz or game deleted from the app stays recoverable until its job takes it: clear its `deleted_at`.

## Hosting

Production runs at [pulse-quiz.party](https://pulse-quiz.party/), staging at `pulse-quiz-staging.aliaks-ei.workers.dev`. `cd workers/api && npm run deploy` (or `deploy:staging`) uploads the Worker together with the `dist/` build, so run `npm run build` first. Static files get their headers from [`public/_headers`](public/_headers): a Content Security Policy, `frame-ancestors 'none'` with a matching `X-Frame-Options`, HSTS, `Referrer-Policy`, `Permissions-Policy` and `X-Content-Type-Options`. The policy allows two third-party origins: `*.r2.cloudflarestorage.com` for presigned media and `challenges.cloudflare.com` for the Turnstile script and its widget iframe.

Turnstile is the part that fails quietly: drop `challenges.cloudflare.com` from `script-src` or `frame-src` and every guest sign-in breaks in production, while local development, where the captcha is optional, stays green.

## Verification

```bash
npm run type-check
npm run lint
npx prettier . --check
npm run test
npm run build
npm --prefix workers/api run type-check
npm --prefix workers/api test
```

## Production checklist

- Apply D1 migrations and deploy to staging before production.
- Add the Worker's hostname to the Google OAuth client's redirect URIs and to the Turnstile widget.
- Enable GitHub branch protection, Dependabot, secret scanning, push protection and code scanning before opening the repository publicly.
- Read one cycle of `retention_runs` before arming a retention job.
- Run a two-browser host/player smoke test after each change to the game rules or the socket.

## Contributing and security

Please do not report vulnerabilities in public issues. See [SECURITY.md](SECURITY.md) for the disclosure process and [CONTRIBUTING.md](CONTRIBUTING.md) for local contribution guidance.

## License

This project is licensed under the [MIT License](LICENSE).
