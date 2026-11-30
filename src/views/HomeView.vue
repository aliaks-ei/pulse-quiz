<script setup lang="ts">
import { computed } from "vue"
import { ArrowRight, Monitor, Smartphone } from "lucide-vue-next"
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
    <div class="mx-auto max-w-[54rem]">
      <h1 class="hero-title font-extrabold text-foreground">
        {{ t("homeView.title") }}
      </h1>
      <p
        class="mt-3 max-w-[34rem] text-[1.15rem] text-[color:var(--text-body)]"
      >
        {{ t("homeView.body") }}
      </p>

      <div class="mt-8 grid gap-4 md:grid-cols-2 md:gap-6">
        <section class="panel grid grid-rows-[auto_auto_1fr_auto] gap-3">
          <span
            class="grid size-16 place-items-center rounded-[1rem] bg-secondary text-primary"
            aria-hidden="true"
          >
            <Smartphone class="size-9" stroke-width="1.8" />
          </span>
          <h2 class="mt-1 text-[1.4rem] font-extrabold text-foreground">
            {{ t("homeView.playTitle") }}
          </h2>
          <p>{{ t("homeView.playBody") }}</p>
          <Button to="/join" size="lg" block class="mt-2">
            {{ t("homeView.playCta") }}
            <ArrowRight class="size-5" aria-hidden="true" />
          </Button>
        </section>

        <section class="panel grid grid-rows-[auto_auto_1fr_auto] gap-3">
          <span
            class="grid size-16 place-items-center rounded-[1rem] bg-secondary text-primary"
            aria-hidden="true"
          >
            <Monitor class="size-9" stroke-width="1.8" />
          </span>
          <h2 class="mt-1 text-[1.4rem] font-extrabold text-foreground">
            {{ t("homeView.hostTitle") }}
          </h2>
          <p>{{ t("homeView.hostBody") }}</p>
          <Button
            :to="hostCta.to"
            size="lg"
            variant="secondary"
            block
            class="mt-2"
          >
            {{ hostCta.label }}
          </Button>
        </section>
      </div>

      <section class="mt-10">
        <h2 class="text-[1.4rem] font-extrabold text-foreground">
          {{ t("homeView.howTitle") }}
        </h2>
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
      </section>
    </div>
  </PageShell>
</template>
