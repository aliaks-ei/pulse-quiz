<script setup lang="ts">
import { useEventListener, useResizeObserver } from "@vueuse/core"
import { ChevronDown } from "lucide-vue-next"
import { computed, nextTick, onMounted, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import { useRoute, useRouter } from "vue-router"

import AppLogo from "@/components/layout/AppLogo.vue"
import MobileNavMenu from "@/components/layout/MobileNavMenu.vue"
import PageShell from "@/components/layout/PageShell.vue"
import LanguageSwitcher from "@/components/ui/LanguageSwitcher.vue"
import Spinner from "@/components/ui/Spinner.vue"
import { cn } from "@/lib/utils"
import { isSupabaseConfigured } from "@/services/supabase"
import { useAuthStore } from "@/stores/auth"

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const isSessionRoute = computed(() => route.path.startsWith("/session/"))
// The app mounts before the first route resolves, so hide the bar until we
// know whether this page wants it.
const isRouteResolved = computed(() => route.matched.length > 0)
const showTopChrome = computed(
  () =>
    isRouteResolved.value &&
    !isSessionRoute.value &&
    route.meta.hideTopChrome !== true,
)
// Guards can wait on sign-in for a few seconds; show that instead of a blank page.
// Fast page changes keep the old page; only a wait longer than 250 ms shows it.
const isNavigating = ref(!isRouteResolved.value)
let navigationTimer: ReturnType<typeof setTimeout> | undefined
function endNavigation() {
  clearTimeout(navigationTimer)
  isNavigating.value = false
}
router.beforeEach(() => {
  clearTimeout(navigationTimer)
  navigationTimer = setTimeout(() => (isNavigating.value = true), 250)
})
router.afterEach(endNavigation)
router.onError(endNavigation)
router.isReady().then(endNavigation, endNavigation)
// Every <details data-menu> dropdown closes on outside click, Escape, or navigation.
function closeMenus(target?: EventTarget | null) {
  document
    .querySelectorAll<HTMLDetailsElement>("details[data-menu][open]")
    .forEach((menu) => {
      if (!(target instanceof Node && menu.contains(target))) menu.open = false
    })
}
useEventListener(document, "pointerdown", (event) => closeMenus(event.target))
useEventListener(document, "keydown", (event) => {
  if (event.key === "Escape") closeMenus()
})
watch(
  () => route.fullPath,
  () => closeMenus(),
)
// Players joining a game never need the host links.
const isPlayerRoute = computed(() => route.path.startsWith("/join"))
const showHostNav = computed(
  () => !isPlayerRoute.value && authStore.isHostAuthenticated,
)
const showSignIn = computed(
  () =>
    !isPlayerRoute.value &&
    !authStore.isHostAuthenticated &&
    !route.path.startsWith("/auth"),
)
const isSigningOut = ref(false)
const topChrome = ref<HTMLElement | null>(null)
const topChromeHeight = ref(0)
const { t } = useI18n()

// The builder is reached from "My quizzes", so that tab stays highlighted there.
const isLibraryActive = computed(
  () => route.path === "/library" || route.path.startsWith("/games/"),
)
const isSessionsActive = computed(() =>
  route.path.startsWith("/sessions/history"),
)

function navLinkClasses(active = false) {
  return cn(
    "inline-flex min-h-11 items-center whitespace-nowrap rounded-[0.65rem] px-3 text-base font-bold transition",
    active ? "bg-secondary text-primary" : "text-foreground hover:bg-secondary",
  )
}

function mobileNavLinkClasses(active = false) {
  return cn(navLinkClasses(active), "min-h-13 w-full text-lg")
}

function syncTopChromeHeight() {
  topChromeHeight.value = topChrome.value?.offsetHeight ?? 0
}

onMounted(() => {
  syncTopChromeHeight()
})

useResizeObserver(topChrome, syncTopChromeHeight)
useEventListener("resize", syncTopChromeHeight)

watch(showTopChrome, async () => {
  await nextTick()
  syncTopChromeHeight()
})

async function signOut() {
  isSigningOut.value = true

  try {
    await authStore.signOut()
    await router.push("/")
  } finally {
    isSigningOut.value = false
  }
}

function signOutFromMenu(close: () => void) {
  close()
  signOut()
}
</script>

<template>
  <div class="relative min-h-screen">
    <div
      v-show="showTopChrome"
      ref="topChrome"
      class="fixed inset-x-0 top-0 z-50"
    >
      <div
        v-if="!isSupabaseConfigured"
        class="border-b-2 border-[#e8c98f] bg-warning-surface px-5 py-3 text-center text-base text-warning-text"
      >
        {{ t("shell.previewOnly") }}
      </div>

      <header class="border-b-2 border-warm-border bg-white">
        <PageShell class="py-2.5">
          <div class="flex items-center justify-between gap-3">
            <RouterLink to="/" class="shrink-0 rounded-[0.65rem]">
              <AppLogo
                :class="
                  showHostNav
                    ? 'max-md:[&>span:last-child]:sr-only'
                    : 'max-[365px]:[&>span:last-child]:sr-only'
                "
              />
            </RouterLink>

            <nav
              class="hidden min-w-0 flex-wrap items-center justify-end gap-1.5 md:flex"
              :aria-label="t('nav.menu')"
            >
              <LanguageSwitcher />
              <template v-if="showHostNav">
                <RouterLink
                  to="/library"
                  :class="navLinkClasses(isLibraryActive)"
                  :aria-current="isLibraryActive ? 'page' : undefined"
                >
                  {{ t("nav.myQuizzes") }}
                </RouterLink>
                <details data-menu class="group relative">
                  <summary
                    :class="
                      cn(
                        navLinkClasses(isSessionsActive),
                        'cursor-pointer list-none gap-1.5 [&::-webkit-details-marker]:hidden',
                      )
                    "
                  >
                    {{ t("shell.hostAccount") }}
                    <ChevronDown
                      class="size-4 transition group-open:rotate-180"
                      aria-hidden="true"
                    />
                  </summary>
                  <div
                    class="absolute right-0 z-[60] mt-2 grid w-72 gap-1 rounded-[0.85rem] border-2 border-warm-border bg-white p-2 shadow-[0_14px_36px_rgba(36,24,18,0.16)]"
                  >
                    <p
                      class="truncate px-3 py-2 text-[color:var(--text-muted)]"
                    >
                      {{ authStore.userEmail }}
                    </p>
                    <RouterLink
                      to="/sessions/history"
                      :class="mobileNavLinkClasses(isSessionsActive)"
                    >
                      {{ t("nav.pastRooms") }}
                    </RouterLink>
                    <button
                      type="button"
                      :class="mobileNavLinkClasses()"
                      :disabled="isSigningOut"
                      @click="signOut"
                    >
                      {{
                        isSigningOut
                          ? t("shell.signingOut")
                          : t("shell.signOut")
                      }}
                    </button>
                  </div>
                </details>
              </template>
              <RouterLink
                v-else-if="showSignIn"
                :to="{ path: '/auth', query: { next: '/library' } }"
                :class="navLinkClasses()"
              >
                {{ t("nav.hostSignIn") }}
              </RouterLink>
            </nav>

            <div class="flex shrink-0 items-center gap-2 md:hidden">
              <LanguageSwitcher compact />
              <MobileNavMenu
                v-if="showHostNav"
                :open-label="t('nav.openMenu')"
                :close-label="t('nav.closeMenu')"
                :title-label="t('nav.menu')"
              >
                <template #default="{ close }">
                  <nav class="flex min-w-0 flex-col items-stretch gap-2">
                    <RouterLink
                      to="/library"
                      :class="mobileNavLinkClasses(isLibraryActive)"
                    >
                      {{ t("nav.myQuizzes") }}
                    </RouterLink>
                    <RouterLink
                      to="/sessions/history"
                      :class="mobileNavLinkClasses(isSessionsActive)"
                    >
                      {{ t("nav.pastRooms") }}
                    </RouterLink>
                    <div class="mt-3 border-t-2 border-warm-border pt-4">
                      <p class="truncate text-[color:var(--text-muted)]">
                        {{ authStore.userEmail ?? t("shell.hostAccount") }}
                      </p>
                      <button
                        type="button"
                        :class="mobileNavLinkClasses()"
                        :disabled="isSigningOut"
                        @click="signOutFromMenu(close)"
                      >
                        {{
                          isSigningOut
                            ? t("shell.signingOut")
                            : t("shell.signOut")
                        }}
                      </button>
                    </div>
                  </nav>
                </template>
              </MobileNavMenu>
            </div>
          </div>
        </PageShell>
      </header>
    </div>

    <main
      class="relative w-full pt-[var(--app-header-height)]"
      :style="{
        '--app-header-height': showTopChrome ? `${topChromeHeight}px` : '0px',
      }"
    >
      <div
        v-if="isNavigating"
        class="grid min-h-[50svh] place-items-center text-primary"
      >
        <Spinner size="lg" :label="t('common.loading')" />
      </div>
      <div
        v-show="!isNavigating"
        :class="
          route.meta.fullViewport === true || isSessionRoute
            ? ''
            : 'py-6 md:py-10'
        "
      >
        <slot />
      </div>
    </main>
  </div>
</template>
