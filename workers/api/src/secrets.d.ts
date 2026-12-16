// Secrets are set with `wrangler secret put`, so `wrangler types` cannot see
// them. The full list is in wrangler.toml. Both Env declarations get them:
// the global one used by src/, and Cloudflare.Env used by cloudflare:test.
interface Env {
  BETTER_AUTH_SECRET: string
  GOOGLE_CLIENT_ID: string
  GOOGLE_CLIENT_SECRET: string
  TURNSTILE_SECRET_KEY: string
  R2_ACCESS_KEY_ID?: string
  R2_SECRET_ACCESS_KEY?: string
}

declare namespace Cloudflare {
  interface Env {
    BETTER_AUTH_SECRET: string
    GOOGLE_CLIENT_ID: string
    GOOGLE_CLIENT_SECRET: string
    TURNSTILE_SECRET_KEY: string
    R2_ACCESS_KEY_ID?: string
    R2_SECRET_ACCESS_KEY?: string
  }
}
