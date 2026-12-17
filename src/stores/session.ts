import { getUserFacingError } from "@/lib/userFacingError"
import { defineStore } from "pinia"
import { computed, ref, watch } from "vue"

import { resolveMediaUrls } from "@/lib/mediaUrl"
import { preloadQuestionMedia } from "@/lib/mediaPreload"
import {
  connectSessionSocket,
  type SessionRealtimeStatus,
  type SessionSocket,
} from "@/services/realtime"
import { gameService, normalizeSnapshot } from "@/services/gameService"
import { usePlayerStore } from "@/stores/player"
import { useServerClockStore } from "@/stores/serverClock"
import type { QuestionMedia, SessionSnapshot } from "@/types/domain"

type PrefetchedSnapshot = {
  sessionId: string
  snapshot: SessionSnapshot
  fetchedAt: number
}

const PREFETCH_TTL_MS = 5000
let prefetchedSnapshot: PrefetchedSnapshot | null = null

export function primeSessionSnapshot(
  sessionId: string,
  snapshot: SessionSnapshot,
) {
  prefetchedSnapshot = { sessionId, snapshot, fetchedAt: Date.now() }
}

function consumePrefetchedSnapshot(sessionId: string): SessionSnapshot | null {
  if (!prefetchedSnapshot || prefetchedSnapshot.sessionId !== sessionId)
    return null
  if (Date.now() - prefetchedSnapshot.fetchedAt > PREFETCH_TTL_MS) {
    prefetchedSnapshot = null
    return null
  }
  const { snapshot } = prefetchedSnapshot
  prefetchedSnapshot = null
  return snapshot
}

export const useSessionStore = defineStore("session", () => {
  const playerStore = usePlayerStore()
  const snapshot = ref<SessionSnapshot | null>(null)
  const isLoading = ref(false)
  const error = ref<string | null>(null)
  const isSyncing = ref(false)
  const realtimeStatus = ref<SessionRealtimeStatus>("connecting")
  const currentSessionId = ref<string | null>(null)
  let socket: SessionSocket | null = null
  let latestRevision = 0
  let lifecycleGeneration = 0
  let activeRefresh: {
    sessionId: string
    generation: number
    promise: Promise<void>
    pending: boolean
  } | null = null

  function isCurrentLifecycle(sessionId: string, generation: number) {
    return (
      currentSessionId.value === sessionId && lifecycleGeneration === generation
    )
  }

  // Revisions only grow, so an older snapshot that arrives late (an HTTP
  // reply racing a push) is dropped.
  function applySnapshot(nextSnapshot: SessionSnapshot) {
    const revision = nextSnapshot.session.phaseRevision ?? 0
    if (revision < latestRevision) return false
    latestRevision = revision
    snapshot.value = nextSnapshot
    playerStore.syncFromSnapshot(nextSnapshot)
    return true
  }

  async function refreshSession(sessionId = currentSessionId.value) {
    if (!sessionId) return
    const generation = lifecycleGeneration
    if (
      activeRefresh &&
      activeRefresh.sessionId === sessionId &&
      activeRefresh.generation === generation
    ) {
      activeRefresh.pending = true
      return activeRefresh.promise
    }

    const refresh = {
      sessionId,
      generation,
      pending: false,
      promise: Promise.resolve(),
    }
    refresh.promise = (async () => {
      try {
        if (!isCurrentLifecycle(sessionId, generation)) return
        isSyncing.value = true
        error.value = null
        const nextSnapshot = await gameService.getSessionSnapshot(sessionId)
        if (!isCurrentLifecycle(sessionId, generation)) return
        applySnapshot(nextSnapshot)
      } catch (refreshError) {
        if (!isCurrentLifecycle(sessionId, generation)) return
        error.value = getUserFacingError(
          refreshError,
          "storeErrors.sessionRefresh",
        )
        throw refreshError
      } finally {
        if (isCurrentLifecycle(sessionId, generation)) {
          isSyncing.value = false
        }
      }
    })()
    activeRefresh = refresh

    try {
      await refresh.promise
    } finally {
      if (activeRefresh === refresh) activeRefresh = null
    }

    if (refresh.pending && isCurrentLifecycle(sessionId, generation)) {
      await refreshSession(sessionId)
    }
  }

  // With the socket up, the object pushes the answer; HTTP is the fallback.
  async function resyncSession() {
    if (socket?.requestSnapshot()) return
    await refreshSession()
  }

  // The object pushes the change before it answers the request, so a live
  // socket has already delivered it.
  async function syncAfterAction() {
    if (realtimeStatus.value === "connected") return
    await refreshSession()
  }

  function cleanupSessionBindings() {
    latestRevision = 0
    const current = socket
    socket = null
    current?.close()
    realtimeStatus.value = "disconnected"
  }

  function teardown(sessionIdToRelease = currentSessionId.value) {
    if (
      sessionIdToRelease &&
      currentSessionId.value &&
      sessionIdToRelease !== currentSessionId.value
    ) {
      return
    }
    lifecycleGeneration += 1
    cleanupSessionBindings()
    useServerClockStore().stop()

    currentSessionId.value = null
    snapshot.value = null
    isLoading.value = false
    isSyncing.value = false
    error.value = null
  }

  async function loadSession(sessionId: string) {
    if (
      currentSessionId.value === sessionId &&
      snapshot.value?.session.id === sessionId &&
      socket
    ) {
      return
    }

    const generation = ++lifecycleGeneration
    cleanupSessionBindings()
    isLoading.value = true
    error.value = null
    realtimeStatus.value = "connecting"
    useServerClockStore().start()

    try {
      currentSessionId.value = sessionId
      const nextSnapshot =
        consumePrefetchedSnapshot(sessionId) ??
        (await gameService.getSessionSnapshot(sessionId))
      if (!isCurrentLifecycle(sessionId, generation)) return
      latestRevision = 0
      applySnapshot(nextSnapshot)

      const active = () => isCurrentLifecycle(sessionId, generation)
      socket = connectSessionSocket(sessionId, {
        onSnapshot: (pushed) => {
          if (!active()) return
          if (applySnapshot(normalizeSnapshot(pushed))) error.value = null
        },
        onEnded: () => {
          if (!active()) return
          // The host ended the game. The last fetch reports it the same way
          // the page reports any session that is gone.
          void refreshSession(sessionId).catch(() => {
            // The view already surfaces refresh errors.
          })
        },
        onStatusChange: (status) => {
          if (active()) realtimeStatus.value = status
        },
      })
    } catch (loadError) {
      if (!isCurrentLifecycle(sessionId, generation)) return
      error.value = getUserFacingError(loadError, "storeErrors.sessionLoad")
      throw loadError
    } finally {
      if (isCurrentLifecycle(sessionId, generation)) {
        isLoading.value = false
      }
    }
  }

  const session = computed(() => snapshot.value?.session ?? null)
  const game = computed(() => snapshot.value?.game ?? null)
  const players = computed(() => snapshot.value?.players ?? [])
  const leaderboard = computed(() => snapshot.value?.leaderboard ?? [])
  const roundSummary = computed(() => snapshot.value?.roundSummary ?? [])
  const currentQuestion = computed(
    () => snapshot.value?.currentQuestion ?? null,
  )
  // Publish text and controls synchronously. Signing and warming a picture
  // must never hold up a phase or attach an old URL to another question.
  watch(currentQuestion, async (question) => {
    const sessionId = currentSessionId.value
    if (!question || !sessionId) return
    const media = [question.media, question.revealMedia].filter(
      (item): item is QuestionMedia => !!item?.path && !item.publicUrl,
    )
    if (!media.length) return
    const urls = await resolveMediaUrls(
      media.map((item) => item.path),
      { sessionId },
    )
    if (currentQuestion.value !== question) return
    for (const item of media) {
      item.publicUrl = urls.get(item.path)
      if (item === question.media && item.kind === "image")
        void preloadQuestionMedia(item)
    }
  })
  const viewerRole = computed(() => snapshot.value?.viewerRole ?? null)
  const currentPlayer = computed(
    () =>
      snapshot.value?.players.find(
        (player) => player.id === snapshot.value?.currentPlayerId,
      ) ?? null,
  )

  return {
    snapshot,
    session,
    game,
    players,
    leaderboard,
    roundSummary,
    currentQuestion,
    viewerRole,
    currentPlayer,
    isLoading,
    isSyncing,
    error,
    realtimeStatus,
    loadSession,
    refreshSession,
    resyncSession,
    syncAfterAction,
    teardown,
  }
})
