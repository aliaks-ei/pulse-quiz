<script setup lang="ts">
import {
  Earth,
  Landmark,
  Music,
  Clapperboard,
  MountainSnow,
  Cat,
  Atom,
  Orbit,
  ChefHat,
  Volleyball,
  BookOpen,
  House,
  PartyPopper,
  Image,
  Plane,
  Flower2,
  Palette,
  Car,
  Dices,
  CloudSun,
  CircleHelp,
  Star,
  Trophy,
  Puzzle,
} from "lucide-vue-next"
import { coverKeys, type CoverKey } from "@/lib/quizCover"
defineProps<{ cover: CoverKey }>()
const icons = {
  globe: Earth,
  history: Landmark,
  music: Music,
  film: Clapperboard,
  nature: MountainSnow,
  animals: Cat,
  science: Atom,
  space: Orbit,
  food: ChefHat,
  sports: Volleyball,
  books: BookOpen,
  family: House,
  party: PartyPopper,
  pictures: Image,
  travel: Plane,
  plants: Flower2,
  art: Palette,
  cars: Car,
  games: Dices,
  weather: CloudSun,
  quiz: CircleHelp,
  star: Star,
  cup: Trophy,
  puzzle: Puzzle,
}
const palettes = [
  "bg-[#dcecfb] text-answer-a",
  "bg-[#fce6d5] text-primary",
  "bg-[#ebe0fb] text-answer-d",
  "bg-[#d8f1e7] text-answer-c",
]
</script>
<template>
  <span
    aria-hidden="true"
    class="relative grid aspect-square shrink-0 place-items-center overflow-hidden rounded-[20%]"
    :class="palettes[coverKeys.indexOf(cover) % palettes.length]"
  >
    <svg class="absolute inset-0 size-full" viewBox="0 0 100 100">
      <circle cx="47" cy="51" r="34" fill="white" opacity=".62" />
      <path
        d="M81 6l4 10 10 4-10 4-4 10-4-10-10-4 10-4zM15 66l3 7 7 3-7 3-3 7-3-7-7-3 7-3z"
        fill="#ec9820"
      />
    </svg>
    <component
      :is="icons[cover]"
      class="relative size-[57%] -rotate-6"
      :stroke-width="2.3"
    />
  </span>
</template>
