<script setup lang="ts">
// Mock mode only. Switches the signed-in identity, opens each screen with
// matching data, and stages the studio session into any game phase.

import { computed, ref, watch } from "vue"

import { currentUser, setIdentity } from "@/mocks/auth"
import { getSettings, resetDb, updateSettings } from "@/mocks/db"
import { stageStudio, studioQuestions, type StudioStage } from "@/mocks/engine"
import { MOCK_IMAGES, type MockImageKey } from "@/mocks/images"
import { publishReset } from "@/mocks/realtime"
import { MOCK_IDS, MOCK_INVITE_CODES } from "@/mocks/seed"
import type { QuestionMedia, SessionPhase } from "@/types/domain"

type Role = "host" | "player" | "signed-out"

const settings = ref(getSettings())
const open = ref(settings.value.panelOpen)
watch(open, (panelOpen) => updateSettings({ panelOpen }))

const identities: Array<{ id: string | null; label: string }> = [
  { id: MOCK_IDS.hostUser, label: "Host with quizzes" },
  { id: MOCK_IDS.emptyHostUser, label: "Host, empty library" },
  { id: MOCK_IDS.playerUser, label: "Player “You”" },
  { id: null, label: "Signed out" },
]

const user = currentUser()
const activeIdentity = computed(() => {
  const known = identities.find(
    (identity) => identity.id === (user?.id ?? null),
  )
  if (known) return known.label
  return user?.isAnonymous ? "New anonymous player" : (user?.email ?? "Unknown")
})

const roleUsers: Record<Role, string | null> = {
  host: MOCK_IDS.hostUser,
  player: MOCK_IDS.playerUser,
  "signed-out": null,
}

function go(path: string, as?: Role) {
  if (as) setIdentity(roleUsers[as])
  window.location.assign(path)
}

function switchIdentity(id: string | null) {
  setIdentity(id)
  window.location.reload()
}

const screens: Array<{ label: string; path: string; as?: Role }> = [
  { label: "Landing", path: "/" },
  { label: "Sign in", path: "/auth", as: "signed-out" },
  { label: "Library", path: "/library", as: "host" },
  { label: "Past sessions", path: "/sessions/history", as: "host" },
  { label: "New quiz", path: "/games/new", as: "host" },
  {
    label: "Edit picture quiz",
    path: `/games/${MOCK_IDS.pictureGame}/edit`,
    as: "host",
  },
  {
    label: "Edit empty draft",
    path: `/games/${MOCK_IDS.draftGame}/edit`,
    as: "host",
  },
  {
    label: "Quiz page (ready)",
    path: `/games/${MOCK_IDS.pictureGame}`,
    as: "host",
  },
  {
    label: "Quiz page (live)",
    path: `/games/${MOCK_IDS.studioGame}`,
    as: "host",
  },
  {
    label: "Walkthrough",
    path: `/games/${MOCK_IDS.pictureGame}/walkthrough`,
    as: "host",
  },
  { label: "Join by code", path: "/join" },
  {
    label: "Join open room",
    path: `/join/${MOCK_INVITE_CODES.lobby}`,
    as: "player",
  },
  {
    label: "Lobby (host)",
    path: `/session/${MOCK_IDS.lobbySession}/lobby`,
    as: "host",
  },
  {
    label: "Past results",
    path: `/session/${MOCK_IDS.pastSessions[0]}/results`,
    as: "host",
  },
  {
    label: "Room unavailable",
    path: "/session/00000000-0000-4000-8000-00000000dead/play",
  },
  { label: "Not found", path: "/this-page-does-not-exist" },
]

const phases: Array<{ value: SessionPhase; label: string }> = [
  { value: "lobby", label: "Lobby" },
  { value: "question_active", label: "Question" },
  { value: "answer_transition", label: "Answer lock-in" },
  { value: "answer_reveal", label: "Answer reveal" },
  { value: "round_summary", label: "Round summary" },
  { value: "round_leaderboard", label: "Round leaderboard" },
  { value: "finished", label: "Final results" },
]

function mediaLabel(media: QuestionMedia | null) {
  if (!media) return "none"
  const key = /mock\/images\/(.+)\.svg$/.exec(media.path)?.[1]
  return key && key in MOCK_IMAGES
    ? MOCK_IMAGES[key as MockImageKey].label
    : "upload"
}

const questions = studioQuestions().map((question, index) => ({
  index,
  label: `Q${index + 1} · ${mediaLabel(question.media)} → ${mediaLabel(
    question.reveal_media,
  )} · ${question.prompt}`,
}))

const stage = ref<StudioStage & { role: "host" | "player" }>({
  role: "host",
  phase: "question_active",
  questionIndex: 0,
  answer: "none",
  paused: false,
})

const canPause = computed(() =>
  ["answer_reveal", "round_summary", "round_leaderboard"].includes(
    stage.value.phase,
  ),
)
const usesQuestion = computed(
  () => !["lobby", "finished"].includes(stage.value.phase),
)

function openStudio() {
  const { role, ...rest } = stage.value
  stageStudio({ ...rest, paused: canPause.value && rest.paused })
  const route =
    rest.phase === "lobby"
      ? "lobby"
      : rest.phase === "finished"
        ? "results"
        : "play"
  go(`/session/${MOCK_IDS.studioSession}/${route}`, role)
}

function toggleSetting(key: "longTimers" | "slowNetwork") {
  updateSettings({ [key]: !settings.value[key] })
  settings.value = getSettings()
}

function resetData() {
  if (!window.confirm("Reset all mock data to the seed?")) return
  resetDb()
  publishReset()
  window.location.reload()
}
</script>

<template>
  <div class="mock-panel" :class="{ 'is-open': open }">
    <button
      v-if="!open"
      type="button"
      class="mock-pill"
      title="Mock data controls"
      @click="open = true"
    >
      MOCK
    </button>

    <section v-else class="mock-card" aria-label="Mock data controls">
      <header>
        <strong>Mock data</strong>
        <span class="mock-muted">{{ activeIdentity }}</span>
        <button type="button" class="mock-close" @click="open = false">
          ×
        </button>
      </header>

      <h3>Identity (this tab)</h3>
      <div class="mock-row">
        <button
          v-for="identity in identities"
          :key="identity.label"
          type="button"
          :class="{ active: identity.id === (user?.id ?? null) }"
          @click="switchIdentity(identity.id)"
        >
          {{ identity.label }}
        </button>
      </div>

      <h3>Screens</h3>
      <div class="mock-row">
        <button
          v-for="screen in screens"
          :key="screen.label"
          type="button"
          :title="screen.as ? `Opens as ${screen.as}` : screen.path"
          @click="go(screen.path, screen.as)"
        >
          {{ screen.label }}
          <small v-if="screen.as">{{ screen.as }}</small>
        </button>
      </div>

      <h3>Game studio</h3>
      <div class="mock-grid">
        <label>
          View as
          <select v-model="stage.role">
            <option value="host">Host (TV)</option>
            <option value="player">Player (phone)</option>
          </select>
        </label>
        <label>
          Phase
          <select v-model="stage.phase">
            <option
              v-for="phase in phases"
              :key="phase.value"
              :value="phase.value"
            >
              {{ phase.label }}
            </option>
          </select>
        </label>
        <label class="mock-wide">
          Question · picture → reveal picture
          <select
            v-model.number="stage.questionIndex"
            :disabled="!usesQuestion"
          >
            <option
              v-for="question in questions"
              :key="question.index"
              :value="question.index"
            >
              {{ question.label }}
            </option>
          </select>
        </label>
        <label>
          “You” answered
          <select v-model="stage.answer" :disabled="!usesQuestion">
            <option value="none">Nothing</option>
            <option value="correct">Right</option>
            <option value="wrong">Wrong</option>
          </select>
        </label>
        <label class="mock-check">
          <input v-model="stage.paused" type="checkbox" :disabled="!canPause" />
          Paused
        </label>
      </div>
      <button type="button" class="mock-primary" @click="openStudio">
        Open studio
      </button>

      <h3>Settings</h3>
      <label class="mock-check">
        <input
          type="checkbox"
          :checked="settings.longTimers"
          @change="toggleSetting('longTimers')"
        />
        Long timers (10 min), so a phase holds still
      </label>
      <label class="mock-check">
        <input
          type="checkbox"
          :checked="settings.slowNetwork"
          @change="toggleSetting('slowNetwork')"
        />
        Slow network (1.5 s per request)
      </label>
      <button type="button" class="mock-danger" @click="resetData">
        Reset mock data
      </button>
    </section>
  </div>
</template>

<style scoped>
.mock-panel {
  position: fixed;
  left: 0.75rem;
  bottom: 0.75rem;
  z-index: 2147483000;
  font:
    12px/1.4 system-ui,
    sans-serif;
  color: #f4f4f5;
}

.mock-pill {
  border: 0;
  border-radius: 999px;
  padding: 0.35rem 0.7rem;
  background: #7c3aed;
  color: #fff;
  font-weight: 800;
  letter-spacing: 0.08em;
  opacity: 0.75;
  cursor: pointer;
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.3);
}

.mock-pill:hover {
  opacity: 1;
}

.mock-card {
  width: min(26rem, calc(100vw - 1.5rem));
  max-height: calc(100vh - 1.5rem);
  overflow: auto;
  padding: 0.75rem;
  border-radius: 0.75rem;
  background: rgb(24 24 27 / 0.96);
  box-shadow: 0 12px 40px rgb(0 0 0 / 0.45);
}

header {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
}

.mock-muted {
  color: #a1a1aa;
  flex: 1;
}

h3 {
  margin: 0.75rem 0 0.35rem;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #a78bfa;
}

button {
  border: 1px solid #3f3f46;
  border-radius: 0.4rem;
  padding: 0.25rem 0.5rem;
  background: #27272a;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

button:hover {
  border-color: #a78bfa;
}

button.active {
  background: #7c3aed;
  border-color: #7c3aed;
}

button small {
  margin-left: 0.25rem;
  color: #a1a1aa;
}

.mock-close {
  border: 0;
  background: none;
  font-size: 18px;
  line-height: 1;
}

.mock-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
}

.mock-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.4rem;
  margin-bottom: 0.5rem;
}

.mock-grid label {
  display: grid;
  gap: 0.15rem;
  color: #d4d4d8;
}

.mock-wide {
  grid-column: 1 / -1;
}

select {
  width: 100%;
  border: 1px solid #3f3f46;
  border-radius: 0.4rem;
  padding: 0.25rem;
  background: #18181b;
  color: inherit;
  font: inherit;
}

.mock-check {
  display: flex !important;
  align-items: center;
  gap: 0.4rem;
  margin: 0.2rem 0;
}

.mock-primary {
  width: 100%;
  background: #7c3aed;
  border-color: #7c3aed;
  font-weight: 700;
}

.mock-danger {
  margin-top: 0.5rem;
  border-color: #7f1d1d;
  color: #fca5a5;
}
</style>
