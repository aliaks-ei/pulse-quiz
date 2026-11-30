<script setup lang="ts">
import { onClickOutside, useEventListener } from "@vueuse/core"
import { ChevronDown, Globe } from "lucide-vue-next"
import { computed, nextTick, ref, watch } from "vue"

import { currentAppLocale, setAppLocale } from "@/i18n"
import {
  getAppLocaleOption,
  appLocaleOptions,
  type AppLocale,
} from "@/i18n/locale"

// `inverted` is accepted for older callers; every screen is light now.
// `compact` shows "EN" next to the globe on narrow phone bars.
defineProps<{
  inverted?: boolean
  compact?: boolean
}>()

const isOpen = ref(false)
const rootRef = ref<HTMLElement | null>(null)
const menuRef = ref<HTMLElement | null>(null)
const menuStyle = ref<Record<string, string>>({})

const activeLocale = computed(() => currentAppLocale.value)
const activeOption = computed(() => getAppLocaleOption(activeLocale.value))

function toggleOpen() {
  isOpen.value = !isOpen.value
}

function closeMenu() {
  isOpen.value = false
}

function selectLocale(locale: AppLocale) {
  setAppLocale(locale)
  closeMenu()
}

function handleWindowKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") closeMenu()
}

function syncMenuPosition() {
  if (!rootRef.value) return

  const rect = rootRef.value.getBoundingClientRect()
  const menuWidth = Math.max(rect.width, 168)
  const menuHeight = menuRef.value?.offsetHeight ?? 0
  const gap = 10
  const viewportPadding = 12
  let top = rect.bottom + gap

  if (menuHeight && top + menuHeight > window.innerHeight - viewportPadding) {
    top = Math.max(viewportPadding, rect.top - menuHeight - gap)
  }

  const left = Math.max(
    viewportPadding,
    Math.min(
      rect.right - menuWidth,
      window.innerWidth - menuWidth - viewportPadding,
    ),
  )

  menuStyle.value = {
    top: `${top}px`,
    left: `${left}px`,
    minWidth: `${menuWidth}px`,
  }
}

function handleViewportChange() {
  if (!isOpen.value) return
  syncMenuPosition()
}

onClickOutside(rootRef, closeMenu, { ignore: [menuRef] })
useEventListener("keydown", handleWindowKeydown)
useEventListener("resize", handleViewportChange)
useEventListener("scroll", handleViewportChange, true)

watch(isOpen, async (open) => {
  if (!open) return
  await nextTick()
  syncMenuPosition()
})
</script>

<template>
  <div ref="rootRef" class="relative">
    <button
      type="button"
      class="inline-flex min-h-11 items-center gap-2 rounded-[0.65rem] border-2 border-field bg-white px-3 text-base font-bold text-foreground transition hover:bg-secondary"
      aria-haspopup="menu"
      :aria-expanded="isOpen"
      :aria-label="$t('locale.switcher.ariaLabel')"
      @click="toggleOpen"
    >
      <Globe class="size-5" aria-hidden="true" />
      <span>{{
        compact ? activeOption.shortLabel : activeOption.nativeLabel
      }}</span>
      <ChevronDown
        class="size-4 transition"
        :class="isOpen ? 'rotate-180' : ''"
      />
    </button>

    <Teleport to="body">
      <div
        v-if="isOpen"
        ref="menuRef"
        class="fixed z-[130] rounded-[0.85rem] border-2 border-warm-border bg-white p-2 text-foreground shadow-[0_14px_36px_rgba(36,24,18,0.16)]"
        :style="menuStyle"
        role="menu"
      >
        <button
          v-for="option in appLocaleOptions"
          :key="option.code"
          type="button"
          class="flex min-h-12 w-full items-center justify-between gap-4 rounded-[0.6rem] px-3 text-left text-base font-bold transition"
          :class="
            option.code === activeLocale
              ? 'bg-secondary text-primary'
              : 'text-foreground hover:bg-muted'
          "
          role="menuitemradio"
          :aria-checked="option.code === activeLocale"
          @click="selectLocale(option.code)"
        >
          <span>{{ option.nativeLabel }}</span>
        </button>
      </div>
    </Teleport>
  </div>
</template>
