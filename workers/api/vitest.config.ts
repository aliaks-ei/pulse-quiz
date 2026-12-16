import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin"
import { defineConfig } from "vitest/config"

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations")

  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            BETTER_AUTH_URL: "https://quiz.test",
            BETTER_AUTH_SECRET: "test-secret-at-least-32-characters-long",
            GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
            GOOGLE_CLIENT_SECRET: "test-client-secret",
            TURNSTILE_SECRET_KEY: "test-turnstile-secret",
            R2_ACCESS_KEY_ID: "test-r2-access-key",
            R2_SECRET_ACCESS_KEY: "test-r2-secret-key",
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/applyMigrations.ts"],
    },
  }
})
