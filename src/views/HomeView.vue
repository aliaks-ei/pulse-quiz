<script setup lang="ts">
import { computed } from "vue"
import { ChevronRight, ChevronDown } from "lucide-vue-next"
import { useI18n } from "vue-i18n"

import PageShell from "@/components/layout/PageShell.vue"
import Button from "@/components/ui/Button.vue"
import { useAuthStore } from "@/stores/auth"

const authStore = useAuthStore()
const { t } = useI18n()

const hostCta = computed(() =>
  authStore.isHostAuthenticated
    ? { to: "/library", label: t("homeView.hostCtaSignedIn") }
    : {
        to: { path: "/auth", query: { next: "/games/new" } },
        label: t("homeView.hostCta"),
      },
)
</script>

<template>
  <PageShell>
    <div class="mx-auto max-w-[25rem] text-center">
      <svg
        aria-hidden="true"
        viewBox="0 0 330 185"
        class="mx-auto w-full max-w-[18rem] max-h-[26svh]"
      >
        <ellipse cx="166" cy="163" rx="112" ry="10" fill="#f3e5d3" />
        <g stroke="var(--color-background)" stroke-width="5">
          <rect
            x="56"
            y="43"
            width="86"
            height="112"
            rx="15"
            transform="rotate(-19 99 100)"
            class="fill-answer-a"
          />
          <rect
            x="121"
            y="15"
            width="86"
            height="112"
            rx="15"
            class="fill-primary"
          />
          <rect
            x="186"
            y="43"
            width="86"
            height="112"
            rx="15"
            transform="rotate(19 229 100)"
            class="fill-answer-c"
          />
        </g>
        <path
          fill="white"
          d="M92 68l12 18 21-4-13 18 10 20-21-7-16 14 1-22-19-11 21-5z"
        />
        <path
          stroke="white"
          stroke-width="10"
          stroke-linecap="round"
          stroke-linejoin="round"
          fill="none"
          d="M148 55c0-23 34-21 32 0-1 12-17 11-17 25m0 18v1m45-4 12 20 34-30"
        />
        <path
          fill="#edaa25"
          d="M43 16l5 13 13 5-13 5-5 13-5-13-13-5 13-5zM286 80l4 10 10 4-10 4-4 10-4-10-10-4 10-4z"
        />
        <path
          class="stroke-primary"
          stroke-width="6"
          stroke-linecap="round"
          d="M265 31l9-13m4 26 16-4M25 101l-11-7"
        />
      </svg>
      <h1 class="hero-title mt-2 font-extrabold text-foreground">
        {{ t("homeView.title") }}
      </h1>
      <p class="mx-auto mt-2 mb-5 max-w-[21rem]">{{ t("homeView.body") }}</p>
      <div class="grid gap-3">
        <Button
          to="/join"
          size="lg"
          block
          class="shadow-[0_3px_var(--color-primary-hover)]"
          >{{ t("homeView.playCta")
          }}<ChevronRight class="size-5 shrink-0" aria-hidden="true"
        /></Button>
        <Button :to="hostCta.to" size="lg" block variant="secondary">{{
          hostCta.label
        }}</Button>
      </div>
      <details class="group mt-4">
        <summary
          class="link-button mx-auto flex min-h-12 cursor-pointer list-none items-center justify-center gap-2 [&::-webkit-details-marker]:hidden"
        >
          {{ t("homeView.howTitle")
          }}<ChevronDown
            class="size-5 group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <div class="text-left">
          <ol class="steps mt-4 lg:grid-cols-3">
            <li>
              <div>
                <h3 class="text-lg font-extrabold text-foreground">
                  {{ t("homeView.step1Title") }}
                </h3>
                <p class="mt-1">{{ t("homeView.step1Body") }}</p>
              </div>
            </li>
            <li>
              <div>
                <h3 class="text-lg font-extrabold text-foreground">
                  {{ t("homeView.step2Title") }}
                </h3>
                <p class="mt-1">{{ t("homeView.step2Body") }}</p>
              </div>
            </li>
            <li>
              <div>
                <h3 class="text-lg font-extrabold text-foreground">
                  {{ t("homeView.step3Title") }}
                </h3>
                <p class="mt-1">{{ t("homeView.step3Body") }}</p>
              </div>
            </li>
          </ol>
        </div>
      </details>
    </div>
  </PageShell>
</template>
