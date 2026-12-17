# Pulse Quiz on Cloudflare

The production origin is [pulse-quiz.party](https://pulse-quiz.party/). The Cloudflare Worker serves the Vue build and handles requests under `/api`. See [hosting and deployment](../README.md#hosting) for build commands.

## What moved

- D1 holds accounts, quizzes, room records and results. The import preserved user IDs so existing quizzes stay linked to their owners. Returning hosts sign in with the same Google account.
- Each live room has a `LiveSession` Durable Object. It handles timing, answers and scoring and sends updates over WebSockets.
- R2 stores private uploads. The app requests media URLs from `POST /api/media/urls`. Preset avatars ship with the site.
- Old invite paths redirect to the new origin. A room link still identifies a single live session.

The original import was a one-time copy. Production has received new writes since cutover. Repeating the import or switching to the old database could lose games. Keep the archived data until the migration has been independently verified.

## Production settings

Set `VITE_APP_URL` and `BETTER_AUTH_URL` to `https://pulse-quiz.party`. Register `https://pulse-quiz.party/api/auth/callback/google` with Google and allow `pulse-quiz.party` in Turnstile. Keep staging credentials and storage separate.

## Verify a release

1. Open the homepage and check that [the public preview image](https://pulse-quiz.party/pulse-quiz.jpg) returns a JPEG without a login or redirect to the app shell.
2. Sign in as a returning host and confirm the library loads. Create a separate test quiz with a picture and a timed question.
3. Join from another browser as a guest. Check the invite link, room code, avatar and picture. Refresh in the same browser and confirm the guest can resume.
4. Submit an answer, advance the game and compare the results on both screens. Check that the host can reopen the result from history.

Keep retention jobs in report mode until a full cycle of `retention_runs` has been reviewed.
