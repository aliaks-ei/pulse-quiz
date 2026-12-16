import { betterAuth } from "better-auth"
import { anonymous, captcha } from "better-auth/plugins"

// Sign-in for the whole app: Google for hosts, anonymous guests for players.
// Users imported from Supabase keep their ids; see docs/cloudflare-migration.md
// "How accounts are kept" for how a Google sign-in finds them again.

// Guests need a unique email in the `user` table. Imported guests use the same
// domain (scripts/d1-transfer.ts), and .invalid can never receive mail.
export const ANONYMOUS_EMAIL_DOMAIN = "anonymous.invalid"

const DAY_SECONDS = 24 * 60 * 60

function createAuth(env: Env) {
  return betterAuth({
    appName: "Pulse Quiz",
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: env.DB,
    trustedOrigins: [env.BETTER_AUTH_URL],
    advanced: {
      // Imported users have UUID ids; new users get the same format.
      database: { generateId: "uuid" },
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
    },
    session: {
      // Supabase sessions never expired on their own, and a guest's way back
      // into a live game is this cookie. A year, renewed daily while in use.
      expiresIn: 365 * DAY_SECONDS,
      updateAge: DAY_SECONDS,
      // Saves a D1 read per request; a sign-out still ends it at once.
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    account: {
      // Google verifies the address, so the email-only account imported from
      // Supabase is linked to its existing user on the first Google sign-in.
      accountLinking: { enabled: true, trustedProviders: ["google"] },
    },
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        prompt: "select_account",
      },
    },
    plugins: [
      anonymous({
        // A guest who signs in keeps the old user: past games point at it.
        disableDeleteAnonymousUser: true,
        generateRandomEmail: () =>
          `anon-${crypto.randomUUID()}@${ANONYMOUS_EMAIL_DOMAIN}`,
      }),
      // Only the endpoint that mints users without a Google account.
      captcha({
        provider: "cloudflare-turnstile",
        secretKey: env.TURNSTILE_SECRET_KEY,
        endpoints: ["/sign-in/anonymous"],
      }),
    ],
  })
}

export type Auth = ReturnType<typeof createAuth>

// One instance per isolate: building it on every request would spend the
// 10 ms CPU budget of the free plan on setup.
const instances = new WeakMap<Env, Auth>()

export function getAuth(env: Env): Auth {
  let auth = instances.get(env)
  if (!auth) {
    auth = createAuth(env)
    instances.set(env, auth)
  }
  return auth
}
