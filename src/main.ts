import "./assets/main.css"

import { createPinia } from "pinia"
import { createApp, watch } from "vue"

import App from "./App.vue"
import { currentAppLocale, i18n, translate } from "./i18n"
import { router } from "./router"
import { type PageTitleKey } from "./lib/uiCopy"

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
app.use(i18n)
app.use(router)

function syncDocumentTitle() {
  const titleKey = router.currentRoute.value.meta.titleKey as
    | PageTitleKey
    | undefined
  const title = titleKey ? translate(titleKey) : translate("app.name")
  document.title =
    title === translate("app.name")
      ? translate("app.name")
      : `${title} ${translate("app.titleSeparator")} ${translate("app.name")}`
}

// A deploy replaces the hashed route chunks, so a tab opened before it cannot
// load the next page's code. Load that page fresh instead, at most once a
// minute, so a chunk that is really missing cannot loop.
const CHUNK_RELOAD_KEY = "pulse-quiz:chunk-reload-at"
router.onError((error, to) => {
  const message = error instanceof Error ? error.message : String(error)
  if (!/dynamically imported module|Importing a module script/i.test(message))
    return
  const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? 0)
  if (Date.now() - last < 60_000) return
  sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
  window.location.assign(to.fullPath)
})

// Mount right away: the first route can wait on sign-in, and the shell shows a
// spinner during that wait instead of an empty page.
watch(
  () => [router.currentRoute.value.fullPath, currentAppLocale.value],
  syncDocumentTitle,
  { immediate: true },
)
app.mount("#app")
