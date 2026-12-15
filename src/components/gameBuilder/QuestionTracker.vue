<script setup lang="ts">
import { Check, ChevronDown, CircleAlert, ArrowRight } from "lucide-vue-next"
import { computed, ref, watch, watchPostEffect } from "vue"
import { useResizeObserver } from "@vueuse/core"
import { useI18n } from "vue-i18n"
import type { QuizQuestion } from "@/types/domain"

const props = defineProps<{
  questions: Pick<QuizQuestion, "id" | "prompt">[]
  activeId: string
  skippedId?: string
  missing: Set<string>
}>()
defineEmits<{ select: [id: string, target: string] }>()
const { t } = useI18n()
const expanded = ref(false)
const grid = ref<HTMLElement>()
const items = computed(() =>
  props.questions.map(({ id, prompt }, index) => ({
    id,
    number: index + 1,
    prompt: prompt || t("gameBuilderView.untitledQuestion"),
    missing: props.missing.has(id),
  })),
)
const pending = computed(() => items.value.filter((item) => item.missing))
watch(
  () => pending.value.length,
  (count) => {
    if (!count) expanded.value = false
  },
)

// Reveal the current number without moving the editor or stealing focus.
function revealCurrent() {
  const box = grid.value
  const index = props.questions.findIndex((q) => q.id === props.activeId)
  const button = box?.children[index] as HTMLElement | undefined
  if (!box || !button) return
  const top = button.offsetTop - 4
  const bottom = top + button.offsetHeight + 8
  if (top < box.scrollTop) box.scrollTop = top
  else if (bottom > box.scrollTop + box.clientHeight)
    box.scrollTop = bottom - box.clientHeight
}
watchPostEffect(revealCurrent)
useResizeObserver(grid, revealCurrent)
</script>

<template>
  <nav
    class="min-w-0 rounded-lg border-2 border-warm-border bg-card px-3 py-2 sm:px-4"
    :aria-label="t('gameBuilderView.answerProgress')"
  >
    <div class="flex flex-wrap items-center justify-between gap-x-4 font-bold">
      <span class="flex items-center gap-2 py-1" role="status">
        <Check
          v-if="!pending.length"
          class="size-5 text-success"
          aria-hidden="true"
        />
        {{
          t("gameBuilderView.markedCount", {
            count: items.length - pending.length,
            total: items.length,
          })
        }}
      </span>
      <button
        v-if="pending.length"
        type="button"
        class="flex min-h-11 items-center gap-2 rounded-md text-left text-warning-text hover:underline"
        :aria-expanded="expanded"
        aria-controls="missing-answers"
        @click="expanded = !expanded"
      >
        <CircleAlert class="size-5 shrink-0" aria-hidden="true" />
        {{ t("gameBuilderView.missingCount", pending.length) }}
        <ChevronDown
          class="size-5 shrink-0"
          :class="{ 'rotate-180': expanded }"
          aria-hidden="true"
        />
      </button>
    </div>
    <div ref="grid" class="numbers">
      <button
        v-for="item in items"
        :key="item.id"
        type="button"
        class="segment flex items-center justify-center gap-1 rounded-md font-bold tabular-nums"
        :class="[
          item.missing
            ? 'bg-warning-surface text-warning-text'
            : 'text-success-text hover:bg-success-surface',
          { 'question-reminder': item.missing && item.id === skippedId },
        ]"
        :aria-current="item.id === activeId ? 'step' : undefined"
        :title="item.prompt"
        :aria-label="
          [
            t('gameBuilderView.questionOf', {
              current: item.number,
              total: items.length,
            }),
            item.prompt,
            item.missing
              ? t('gameBuilderView.noCorrect')
              : t('gameBuilderView.marked'),
          ].join(', ')
        "
        @click="
          $emit(
            'select',
            item.id,
            item.missing ? 'correct-answer' : 'question-heading',
          )
        "
      >
        {{ item.number
        }}<span v-if="item.missing" class="font-extrabold" aria-hidden="true"
          >!</span
        >
      </button>
    </div>
    <div
      v-show="expanded"
      id="missing-answers"
      class="mt-2 max-h-56 overflow-y-auto"
    >
      <button
        v-for="item in pending"
        :key="item.id"
        type="button"
        class="flex min-h-12 w-full items-center gap-3 border-t border-warm-border-soft px-1 text-left font-bold hover:bg-muted focus-visible:-outline-offset-3"
        @click="$emit('select', item.id, 'correct-answer')"
      >
        <span
          class="grid size-8 shrink-0 place-items-center rounded-md bg-warning-surface text-warning-text"
          >{{ item.number }}</span
        >
        <span class="truncate">{{ item.prompt }}</span>
        <span class="ml-auto hidden shrink-0 text-primary sm:block">{{
          t("gameBuilderView.pickAnswer")
        }}</span>
        <ArrowRight class="size-5 shrink-0 text-primary" aria-hidden="true" />
      </button>
    </div>
  </nav>
</template>

<style scoped>
.numbers {
  position: relative;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(44px, 1fr));
  gap: 4px;
  padding: 4px;
  max-height: 124px;
  overflow-y: auto;
}
@media (min-width: 64rem) {
  .numbers {
    max-height: 148px;
  }
}
.segment {
  position: relative;
  height: 44px;
  padding-bottom: 6px;
}
.segment::after {
  content: "";
  position: absolute;
  inset: auto 2px 3px;
  height: 6px;
  border-radius: 6px;
  background: var(--color-success);
}
.segment.bg-warning-surface::after {
  background: #d98b22;
}
.numbers [aria-current] {
  outline: 2px solid var(--color-primary);
  outline-offset: 0;
}
.numbers button:focus-visible {
  outline: 3px solid var(--color-ring);
  outline-offset: 0;
}
</style>
