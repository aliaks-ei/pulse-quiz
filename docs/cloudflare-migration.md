# Move from Supabase to Cloudflare

## Context

On 2026-12-16 a live game (host plus 6 players) stopped at question 4. Supabase
Free runs on Nano compute, which has too little memory, and every heartbeat and
answer locked the same `live_sessions` row. The app is for family games:
several over the holidays, then only now and then. A fixed monthly fee for
months with no games is not acceptable, and Supabase Free pauses a project
after 7 days of low activity.

Goal: run the whole app on the Cloudflare Workers Free plan. It costs $0 when
idle and does not pause. Keep every host account, quiz, media file and past
game.

Decisions made on 2026-12-16:

- One Worker serves the Vue app, the API and the game WebSockets from one
  origin. The old Netlify URL redirects to it.
- Sign-in: Google and guest. Email codes are removed.
- Guest accounts are kept as history only. Guests get a new identity on their
  next visit.
- New libraries: Better Auth (auth) and Hono (Worker router). App data uses
  plain SQL on D1.

## What we move (production, 2026-12-16)

| Data             | Amount                                                                              | Where it goes                                           |
| ---------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Host accounts    | 5, all Gmail. 4 have a Google identity, 1 uses email codes only (3 quizzes)         | D1 `user` + `account`, same ids                         |
| Guest accounts   | 12, own no quizzes                                                                  | D1 `user` with `isAnonymous = 1`, same ids, no sessions |
| Quizzes          | 14 games, 18 sections, 184 questions, 732 options, game versions                    | D1, same ids                                            |
| Media            | 326 `media_assets` rows, about 596 MB, all in R2 bucket `pulse-quiz-question-media` | Stays in R2, same keys                                  |
| Avatar presets   | 6 files, 117 kB in Supabase Storage bucket `avatar-presets`                         | App static assets                                       |
| Past games       | 17 sessions, 27 players, 53 answers, 17 results                                     | D1, same ids                                            |
| Plans and quotas | `private.*` catalogs, plan assignments, usage counters                              | D1                                                      |

The 100 objects in the Supabase `question-media` bucket are old copies of
files that are already in R2. They are not moved.

## How accounts are kept

1. Every `auth.users` row is copied to the Better Auth `user` table with the
   **same UUID**. All references (`games.owner_id`, `media_assets.owner_id`,
   `session_players.auth_user_id`, plan assignments, usage counters) stay
   valid with no remapping.
2. Each Google identity becomes an `account` row: `providerId = 'google'` and
   `accountId` = the Google `sub` from `auth.identities.provider_id`. A Google
   sign-in on the new app then finds the same user.
3. The email-only account signs in with Google once. Better Auth links it to
   the existing user by its verified Gmail address
   (`account.accountLinking.trustedProviders: ['google']`), so it keeps the
   same id and its 3 quizzes.
4. Guests are imported with a placeholder email
   (`anon-<id>@anonymous.invalid`). They exist only so that past games keep
   their players.
5. Everyone signs in once after the switch, because Supabase sessions cannot
   move to a new domain.
6. New users get UUID ids (`advanced.database.generateId`), so old and new
   ids have the same format.

## Target architecture

`workers/api` is one Worker. It follows the `workers/media-reaper` layout: its
own `package.json` and `wrangler.toml`.

- **Static assets:** the Vite `dist/`, with SPA fallback. Only `/api/*` runs
  the Worker first. Security headers move from `netlify.toml` to `_headers`.
- **Hono router** at `/api/*`:
  - `/api/auth/*` goes to Better Auth: D1 binding, the Google provider, the
    anonymous plugin with `disableDeleteAnonymousUser: true` (this matches the
    current behavior), and the captcha plugin with `cloudflare-turnstile` on
    `/sign-in/anonymous`.
  - Library routes replace the library RPCs: `save_game`,
    `list_owned_games_with_status`, `get_owned_game_status`,
    `move_game_to_trash`, `restore_game_from_trash`,
    `set_game_primary_locale`, `list_past_sessions`, `get_my_entitlements`,
    `schedule_media_deletion`.
  - Media routes replace the Edge Functions `media-url`,
    `upload-question-media` and `upload-avatar`. They reuse their logic
    (aws4fetch presigning, `mediaSignature.ts`, `requestBody.ts`).
    `translate-quiz` does not move: the app no longer offers translation.
    Translations already stored in quizzes are kept.
  - Every route checks ownership itself. This replaces RLS.
- **`LiveSession` Durable Object**, one per session (`idFromName(sessionId)`):
  - It holds the live state in its own SQLite: phase, players, answers and
    scores.
  - Players connect with the WebSocket Hibernation API. An open socket means
    the player is present, so `update_session_presence` and the heartbeat
    timer go away.
  - Alarms run the phase timers.
  - It replaces `create_live_session`, `join_or_resume_session`,
    `get_session_snapshot`, `submit_answer`, `host_advance_session_phase`,
    `pause_session_flow`, `resume_session_flow`, `cancel_session`,
    `start_gameplay` and `get_invite_session_summary`.
  - At each question end and at game end, it writes `live_sessions`,
    `session_players`, `answer_submissions` and `session_results` to D1. D1
    keeps the history and the invite-code lookup.
  - The Worker checks the session cookie, then forwards the request to the
    object with the user id.
- **Shared game rules:** move phase transitions, scoring and snapshot building
  into one module. Both the Durable Object and `src/mocks/engine.ts` import
  it, so mock mode and production run the same rules.
- **Cron Triggers** replace pg_cron:
  - The anonymous-player expiry.
  - The retention jobs, which stay **report-only**.
  - The media reaper, which reads D1 instead of Supabase.
- **D1 schema:** hand-written SQL migrations in `workers/api/migrations`,
  applied with `wrangler d1 migrations apply`.
  - uuid and timestamptz become `TEXT` (UUID strings and ISO 8601 UTC).
  - jsonb becomes `TEXT` with JSON.
  - boolean becomes `INTEGER` 0/1.
  - Enums become `TEXT` with a `CHECK`.
  - Foreign keys and the unique and partial indexes are kept.
- **Free-plan limits to respect:**
  - Workers: 100k requests/day and 10 ms CPU per request.
  - D1: 100k rows written/day.
  - Durable Objects: 100k requests/day. Incoming WebSocket messages count 20:1.
  - `save_game` must write only the rows that changed (upsert with a
    `WHERE` on changed columns). An autosave that rewrites every option would
    use the D1 write limit quickly.

## Frontend changes

Done in phase 5; see there.

## Data copy

1. `scripts/export-supabase.ts`:
   - Reads every needed table in `public`, `private` and `auth` (users and
     identities) through a direct Postgres connection.
   - Writes one JSON file per table to `migration-data/`, which is gitignored
     and never committed.
   - Records the row count and a hash for each table.
2. `scripts/import-d1.ts`:
   - Converts the JSON files to SQL inserts in foreign-key order and runs them
     with `wrangler d1 execute --file`.
   - Builds the Better Auth `user` and `account` rows as described in "How
     accounts are kept".
3. `scripts/verify-d1.ts`:
   - Exports D1 again and compares the row count and row hashes of each table
     with the export.
   - Sends a HEAD request to R2 for every `media_assets.object_path`.
   - Any difference fails the run.

Rehearse the copy into a `pulse-quiz-staging` D1 database before the real
copy.

## Phases

0. **Setup.**
   - You: on the Google OAuth client, add the redirect URI
     `https://<app>/api/auth/callback/google` (the same client ID and secret
     as Supabase uses). Add the new hostname to the Turnstile widget.
   - Me: create the D1 databases and the Worker skeleton (Hono, assets, D1,
     R2, the Durable Object binding and the crons). Set the secrets
     (`BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
     `TURNSTILE_SECRET`, R2 keys) with
     `wrangler secret put`.
1. **D1 schema and data copy.** Write the schema, the export, import and
   verify scripts, and rehearse into staging.
2. **Auth.** Better Auth on the Worker (`workers/api/src/auth.ts`), tested
   against D1 with the imported users: a Google sign-in finds each account by
   its Google subject, the email-only account links by its Gmail, and a guest
   who signs in keeps the old guest user. The frontend auth store moves in
   phase 5 with the other services, because the app cannot run half on
   Supabase and half on the Worker. Staging runs at
   `https://pulse-quiz-staging.aliaks-ei.workers.dev`.
3. **Library API.**
   - 3a (done): `workers/api/src/library/` serves the quiz list and status,
     loading a quiz, autosave, trash and restore, the primary language, past
     games, the plan and storage use, and media scheduled for deletion. Each
     route returns the row shape of the RPC or view it replaces, and checks
     ownership itself in place of RLS. Errors are
     `{ error: { code, message } }`; `quiz_changed` replaces `PT409`.
     Autosave writes only the rows that changed, in one D1 batch, because the
     free plan allows 100k row writes a day. On staging each route uses 1 to
     3 ms of CPU, against the 10 ms limit.
   - 3b (done): `src/media/routes.ts` signs R2 URLs (2 hours) and takes
     uploads as the raw file body, streamed to R2, with the quota check and
     the reservation in one statement. Avatars go to `avatars/<id>.webp` (or `.jpg`) in
     the same bucket, with `bucket_id = 'player-avatars'` on their rows.
     `src/crons.ts` runs the four retention jobs and the media reaper at
     03:10 UTC.
   - The retention jobs only report until `RETENTION_MODE` in
     `wrangler.toml` is `"settings"`. Read a cycle of `retention_runs` first.
     After that they obey `retention_settings.is_armed`. In production,
     `expire_anonymous_users`, `mark_detached_media` and `purge_trashed_games`
     are armed. `MEDIA_REAPER` is `"off"` on staging, because staging shares
     the production bucket. Remove the old `pulse-quiz-media-reaper` Worker
     in phase 8.
   - Secrets: `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` sign media URLs.
4. **Live games (done).**
   - `src/lib/liveGame.ts` holds the game rules: a port of the Postgres phase
     machine, the session RPCs and the snapshot with its redaction. It has no
     imports, so the Worker compiles it too. The mock imports
     `revealedThrough`.
   - `workers/api/src/liveSession.ts` is the `LiveSession` object. It keeps
     the game in its own storage, sends each viewer their snapshot over the
     socket after every change, and ends timed phases with an alarm. Clients
     send `ping` every 20 seconds; the runtime answers `pong` without waking
     the object, and a socket that stops pinging stops counting as connected.
     A session copied from Supabase loads from D1 the first time.
   - It writes back to D1 in order: the session row at every phase change,
     player rows when they join, score or connect, the answers once each
     question is revealed, and `session_results` at the end.
   - Routes (`workers/api/src/live/routes.ts`): `POST /api/sessions`,
     `GET /api/invites/:code` (12 lookups a minute), `POST /api/sessions/join`,
     `GET /api/sessions/:id`, `GET /api/sessions/:id/socket`,
     `POST /api/sessions/:id/{start,advance,pause,resume,answer,cancel}`,
     `GET /api/time`.
   - Two rule changes from Postgres. The round summary leaves out the current
     question until its answer is shown, because Postgres showed players early
     who answered right; the mock has the same fix. `submit_answer` takes no
     client timestamp: Postgres's own phase sync closed the question first,
     so that check never ran.
   - The library shows the host as connected while their socket is open, in
     place of the 20-second heartbeat window.
   - On staging, a three-question game ran on its timers alone. Every phase
     arrived within 0.1 s of its deadline, each snapshot was under 3 KB, and
     D1 had the finished session and its results.
5. **Frontend switch and mock mode (done).**
   - `src/services/api.ts` calls `/api` with the session cookie and turns
     `{ error: { code, message } }` into an `ApiError`; services map the codes
     the app explains (`quiz_changed`, `quiz_in_live_game`, `quiz_not_ready`,
     `invite_not_found`, `storage_quota_reached`, `file_too_large`) to
     `UserFacingError`. `gameService` kept its public methods;
     `updateSessionPresence` is gone, because the socket is the presence.
   - The auth store calls Better Auth's endpoints with `fetch`
     (`get-session`, `sign-in/anonymous` with the Turnstile token in
     `x-captcha-response`, `sign-in/social`, `sign-out`), so the app has no
     Better Auth client dependency. The email-code screens and copy are gone.
   - `src/services/realtime.ts` opens one socket per viewer, pings every 20 s,
     reconnects with backoff, and reconnects at once when the tab comes back
     or the network returns. Close code 4004 or `{ type: "ended" }` stops it.
     The session store applies each pushed snapshot when its revision is not
     older than the one it holds. It no longer merges rows, sends heartbeats,
     or listens for a question broadcast. After an action it fetches only
     while the socket is down: the object pushes the change before it
     answers the request. At a deadline it waits 1.5 s for the push, then
     asks once over the socket; with the socket down it polls over HTTP.
   - Media URLs come only from `POST /api/media/urls`; the legacy Supabase
     fallback is gone. Uploaded avatars resolve through the same route.
     The six presets are static files in `public/avatars`.
   - Mock mode aliases `@/services/api` to `src/mocks/apiClient.ts`, which
     answers the Worker's routes from the existing mock engine with the
     Worker's error codes, and `@/services/realtime` to a mock socket that
     pushes snapshots when the engine saves. The engine still has its own
     copy of the phase rules; moving it onto `src/lib/liveGame.ts` is left
     for later.
   - Static files get the security headers from `public/_headers`, without
     the Supabase origins.
   - `@supabase/supabase-js` is a dev dependency until phase 8: the
     migration scripts still use it. `db.yml` keeps testing `supabase/` until
     it is removed, because Supabase stays the rollback until then; the
     Worker suite already runs in `quality.yml`.
   - Found on staging and fixed:
     - Better Auth sends its errors bare (`{ code, message }`), so
       `api.ts` reads both shapes.
     - A deploy replaces the hashed route chunks, and a tab opened before it
       could not load the next page. `src/main.ts` loads that page fresh,
       at most once a minute.
     - iPhone Safari cannot encode WebP from a canvas and returned a PNG,
       which the avatar check refused (Supabase did the same). The app now
       falls back to JPEG, and `POST /api/avatars` takes `image/jpeg` too,
       stored as `avatars/<id>.jpg`.
   - Tested on staging with a phone as a guest: Turnstile, joining, the
     lobby, two games to the results, a JPEG avatar, a question picture,
     ending a game and trashing the quiz. If Turnstile cannot finish in
     20 s, the join page stays blank, as it did on Supabase.
6. **Staging rehearsal.** Copy production data to staging again. Each host
   signs in with Google and checks their quiz list. Play one full game on 3 or
   more devices, including a reload in the middle of the game and a pause and
   resume.
   - Done on 2026-12-17: a fresh export (14 quizzes, 196 questions, 317
     media files) imported into staging with `--reset`, and `migrate:verify`
     reported no differences. A 12-question, 2-round quiz with pictures was
     played on an iPhone, Chrome and Firefox to the final scores, with a pause
     and resume.
   - `--reset` empties Better Auth's `session` table, but the 5-minute cookie
     cache keeps a host looking signed in until the cache runs out. Sign in
     again after a reset. Production starts empty, so the cutover is not
     affected.
   - Fixed: a paused game had no Continue button (`canPause` needed an end
     time, which a pause clears; Supabase did the same). After the last
     question of a round or of the game, players now read that the TV shows
     the scores, not the next question. The join pages no longer wait for the
     Turnstile check before they open: `/join` and `/join/:code` mint the
     guest in the background, and the pages wait for it before their first
     API call.
   - Staging D1 has the plan's quiz counts per host (6, 3, 3, 1, 1). Four
     hosts have a Google `account` row; the email-only host has a verified
     Gmail and links on its first Google sign-in.
   - A phone reloaded in the middle of questions 3 and 4 came back to the
     same question, answered, and kept its score.
   - Question pictures: the snapshot arrives about 460 ms before the question
     opens; signing takes about 130 ms and the R2 download about 300 ms, so
     the picture is on screen just before the question opens. A first
     picture can be later while the browser opens its first R2 connection.
   - Still to do: the other hosts sign in with Google on staging and check
     their quiz lists.
7. **Cutover** to `https://pulse-quiz.party`, a domain in this Cloudflare
   account. The production Worker answers only there (`workers_dev = false`),
   and `BETTER_AUTH_URL` is that origin. The old Netlify site,
   `hb-trivia-quiz.netlify.app`, becomes a 301 redirect for every path
   (`netlify.toml`), so old bookmarks and `/join/<code>` links keep working.

   Before the day, once (both done on 2026-12-17):
   - Google Cloud, the OAuth client staging uses: add the JavaScript origin
     `https://pulse-quiz.party` and the redirect URI
     `https://pulse-quiz.party/api/auth/callback/google`.
   - Turnstile, the same widget: add the hostname `pulse-quiz.party`.

   On the day, at a time when no game is running and nobody edits a quiz
   (anything written to Supabase after the export is not copied):
   1. `npm --prefix workers/api run db:migrate:production` (done on
      2026-12-17: the schema is in place and the tables are empty).
   2. `npm run migrate:export`, then `npm run migrate:import --
migration-data/<stamp> --env production`, then `npm run migrate:verify
-- migration-data/<stamp> --env production`. Production D1 is empty, so
      no `--reset`.
   3. Build with `VITE_APP_URL=https://pulse-quiz.party` and the Turnstile site
      key, then `npm --prefix workers/api run deploy`. The first deploy creates
      the Worker and attaches the domain.
   4. Production secrets: `BETTER_AUTH_SECRET` (new, random),
      `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `TURNSTILE_SECRET_KEY`,
      `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`.
   5. Smoke test on `https://pulse-quiz.party`: sign in with Google, see the
      quiz list and its pictures, play one short game with a phone as a guest.
   6. Merge the branch into `main`. Netlify builds the redirect-only
      `netlify.toml` and starts sending the old URL to the new one.

   The maintenance notice of the first plan is skipped: the family plays
   occasionally, and the window is a few minutes.

   For the rollback, before step 6 there is nothing to undo; after it, revert
   the merge so Netlify serves the old app on Supabase again. Supabase is
   still intact, but data written on Cloudflare after the switch would need a
   manual copy back.

   Done on 2026-12-17. Export `2026-12-17T10-16-16.603Z` verified on all 21
   tables and 317 R2 objects. On `pulse-quiz.party`, Google sign-in found the
   existing host, a phone joined as a guest through Turnstile, and a
   three-question game with a picture finished and was saved. Set every
   secret from a file or the prompt: a value piped into `wrangler secret put`
   was stored empty once and broke Google sign-in with a 500.

8. **Decommission after 30 days.**
   - Download a final `pg_dump` and keep it outside the repo.
   - Leave the Supabase project paused. Do not delete it until the Cloudflare
     app has run a few games.
   - Remove `supabase/` and the Edge Functions from the repo.

Phases 2, 3 and 4 depend on phase 1. They all add routes to the same Worker
entry, so do them one after another, or each in its own branch with a fixed
router file layout.

## Verification

- Every phase: run `npm run type-check`, `npm run lint`, `npm run format`,
  `npm run test` and `npm run build`. Also run the Worker tests with
  `@cloudflare/vitest-plugin`. These replace the SQL invariants in
  `supabase/tests`: ownership checks, answer integrity, scoring and phase
  timing.
- Data: `scripts/verify-d1.ts` must report no differences, and all R2 keys
  must be present.
- Accounts: on staging, each of the 5 host accounts signs in with Google and
  sees the same number of quizzes as in Supabase (3, 1, 1, 6, 3). Media in
  each quiz loads.
- Game: a full game on 3 or more devices on staging, then the first family
  game on production.
- Mock mode: `npm run dev:mock` plays a full game with the shared rules
  module.
