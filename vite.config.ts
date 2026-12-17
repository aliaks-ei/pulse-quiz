import { fileURLToPath, URL } from "node:url"

import vue from "@vitejs/plugin-vue"
import { configDefaults, defineConfig } from "vitest/config"
import { visualizer } from "rollup-plugin-visualizer"

const shouldAnalyze = process.env.ANALYZE === "true"

// `vite --mode mock` swaps the API client and the game socket for the
// in-browser mock backend in src/mocks, so the UI runs with no network
// services. Otherwise /api goes to the Worker (`wrangler dev` in workers/api).
const srcDir = fileURLToPath(new URL("./src", import.meta.url))

export default defineConfig(({ mode }) => ({
  plugins: [
    vue(),
    ...(shouldAnalyze
      ? [
          visualizer({
            filename: "stats.html",
            template: "treemap",
            gzipSize: true,
            brotliSize: true,
            open: false,
          }),
        ]
      : []),
  ],
  server: {
    port: 5175,
    proxy: {
      "/api": {
        target: process.env.API_PROXY_TARGET ?? "http://localhost:8787",
        ws: true,
      },
    },
  },
  resolve: {
    alias: [
      ...(mode === "mock"
        ? [
            {
              find: /^@\/services\/api$/,
              replacement: `${srcDir}/mocks/apiClient.ts`,
            },
            {
              find: /^@\/services\/realtime$/,
              replacement: `${srcDir}/mocks/realtime.ts`,
            },
          ]
        : []),
      { find: "@", replacement: srcDir },
    ],
  },
  build: {
    target: "es2020",
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (id.includes("motion-v") || id.includes("@motionone"))
              return "motion"
            if (id.includes("qrcode")) return "qrcode"
            if (id.includes("lucide-vue-next")) return "icons"
            if (
              id.includes("/vue/") ||
              id.includes("/vue-router/") ||
              id.includes("/pinia/")
            ) {
              return "vue-core"
            }
            return
          }

          if (
            id.includes("/src/components/game-manage/") ||
            id.includes("/src/components/library/") ||
            id.includes("/src/components/past-sessions/") ||
            id.includes("/src/components/game-builder/") ||
            id.includes("/src/views/GameBuilderView") ||
            id.includes("/src/views/GameManageView") ||
            id.includes("/src/views/LibraryView") ||
            id.includes("/src/views/PastSessionsView") ||
            id.includes("/src/views/WalkthroughView")
          ) {
            return "host-only"
          }
          return
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    // The API Worker runs its own suite inside workerd (workers/api).
    exclude: [...configDefaults.exclude, "workers/api/**"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      exclude: [
        "**/*.test.ts",
        "src/test/**",
        "src/main.ts",
        "src/router/**",
        "src/types/**",
        "src/i18n/**",
        "**/*.d.ts",
        "**/node_modules/**",
        "*.config.ts",
        "src/assets/**",
      ],
    },
  },
}))
