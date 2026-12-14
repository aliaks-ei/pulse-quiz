<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue"
import { useReducedMotion } from "motion-v"

// A one-shot confetti fall over the whole screen. CSS animations only, so it
// stays smooth on a TV stick and an old phone; skipped for reduced motion.
const props = withDefaults(defineProps<{ pieces?: number }>(), {
  pieces: 90,
})

const COLORS = [
  "#1f5fa6",
  "#b04a17",
  "#1e7a52",
  "#6b3fa0",
  "#e9b923",
  "#e8885c",
]
const prefersReducedMotion = useReducedMotion()
const visible = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

const confetti = Array.from({ length: props.pieces }, (_, index) => {
  const random = (seed: number) => {
    const x = Math.sin(index * 12.9898 + seed * 78.233) * 43758.5453
    return x - Math.floor(x)
  }
  return {
    left: `${random(1) * 100}%`,
    delay: `${random(2) * 0.9}s`,
    duration: `${2.4 + random(3) * 1.8}s`,
    drift: `${(random(4) - 0.5) * 28}vw`,
    spin: `${(random(5) > 0.5 ? 1 : -1) * (360 + random(6) * 540)}deg`,
    width: `${0.4 + random(7) * 0.45}rem`,
    height: `${0.7 + random(8) * 0.6}rem`,
    color: COLORS[index % COLORS.length],
    round: random(9) > 0.75,
  }
})

onMounted(() => {
  if (prefersReducedMotion.value) return
  visible.value = true
  timer = setTimeout(() => (visible.value = false), 5200)
})
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <div
    v-if="visible"
    class="pointer-events-none fixed inset-0 z-[60] overflow-hidden"
    aria-hidden="true"
  >
    <span
      v-for="(piece, index) in confetti"
      :key="index"
      class="confetti-piece"
      :style="{
        left: piece.left,
        width: piece.width,
        height: piece.round ? piece.width : piece.height,
        borderRadius: piece.round ? '999px' : '2px',
        background: piece.color,
        animationDelay: piece.delay,
        animationDuration: piece.duration,
        '--drift': piece.drift,
        '--spin': piece.spin,
      }"
    />
  </div>
</template>

<style scoped>
.confetti-piece {
  position: absolute;
  top: -2rem;
  opacity: 0;
  animation-name: confetti-fall;
  animation-timing-function: cubic-bezier(0.25, 0.6, 0.45, 1);
  animation-fill-mode: forwards;
  will-change: transform, opacity;
}

@keyframes confetti-fall {
  0% {
    opacity: 1;
    transform: translate3d(0, 0, 0) rotate(0deg);
  }
  85% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    transform: translate3d(var(--drift), 105vh, 0) rotate(var(--spin));
  }
}
</style>
