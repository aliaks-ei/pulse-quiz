// Stands in for the game socket. Mock mode replaces "@/services/realtime"
// with this module (see vite.config.ts). The mock engine publishes each saved
// change here; a socket whose session changed pushes the viewer's snapshot,
// like the LiveSession Durable Object does. Changes made in another tab arrive
// over a BroadcastChannel, so a TV window and a phone window can play one game.

import { db, reloadDb } from "@/mocks/db"
import { runRpc } from "@/mocks/engine"
import type { SessionSocket, SessionSocketHandlers } from "@/services/realtime"
import type { SessionSnapshot } from "@/types/domain"

export type {
  SessionRealtimeStatus,
  SessionSocket,
  SessionSocketHandlers,
} from "@/services/realtime"

export type ChangeEvent = {
  kind: "postgres_changes"
  table: string
  eventType: "INSERT" | "UPDATE" | "DELETE"
  record: Record<string, unknown>
}

const CONNECT_DELAY_MS = 120
const DELIVERY_DELAY_MS = 40
const PRESENCE_INTERVAL_MS = 20_000

type Listener = (changes: ChangeEvent[]) => void

const listeners = new Set<Listener>()
const crossTab =
  typeof BroadcastChannel === "undefined"
    ? null
    : new BroadcastChannel("pulse-quiz-mock")

function deliverLater(changes: ChangeEvent[]) {
  if (!changes.length) return
  setTimeout(() => {
    for (const listener of listeners) listener(changes)
  }, DELIVERY_DELAY_MS)
}

/** Delivers changes the engine just saved, here and in every other tab. */
export function publish(changes: ChangeEvent[]) {
  if (!changes.length) return
  deliverLater(changes)
  crossTab?.postMessage({ type: "changes", changes })
}

export function publishReset() {
  crossTab?.postMessage({ type: "reset" })
}

crossTab?.addEventListener("message", (event: MessageEvent) => {
  const message = event.data as
    | { type: "changes"; changes: ChangeEvent[] }
    | { type: "reset" }
  reloadDb()
  if (message.type === "reset") {
    window.location.reload()
    return
  }
  deliverLater(message.changes)
})

function touches(change: ChangeEvent, sessionId: string) {
  return change.table === "live_sessions"
    ? change.record.id === sessionId
    : change.record.session_id === sessionId
}

export function connectSessionSocket(
  sessionId: string,
  handlers: SessionSocketHandlers,
): SessionSocket {
  let closed = false
  let connected = false
  let playerId: string | null = null
  let presenceTimer: number | null = null

  function presence(isConnected: boolean) {
    if (!playerId) return
    try {
      runRpc("update_session_presence", {
        p_session_id: sessionId,
        p_player_id: playerId,
        p_is_connected: isConnected,
      })
    } catch {
      // Presence is best effort, as on the Worker.
    }
  }

  function push() {
    if (closed) return
    if (db.sessions.find((session) => session.id === sessionId)?.deleted_at) {
      end()
      return
    }
    let snapshot: SessionSnapshot
    try {
      snapshot = runRpc("get_session_snapshot", {
        p_session_id: sessionId,
      }) as SessionSnapshot
    } catch {
      end()
      return
    }
    playerId = snapshot.currentPlayerId ?? null
    handlers.onSnapshot(JSON.parse(JSON.stringify(snapshot)), Date.now())
  }

  const listener: Listener = (changes) => {
    if (connected && changes.some((change) => touches(change, sessionId))) {
      push()
    }
  }

  function stop() {
    closed = true
    listeners.delete(listener)
    if (presenceTimer !== null) window.clearInterval(presenceTimer)
    presenceTimer = null
  }

  function end() {
    if (closed) return
    stop()
    handlers.onStatusChange?.("disconnected")
    handlers.onEnded()
  }

  handlers.onStatusChange?.("connecting")
  setTimeout(() => {
    if (closed) return
    connected = true
    listeners.add(listener)
    handlers.onStatusChange?.("connected")
    push()
    presence(true)
    presenceTimer = window.setInterval(
      () => presence(true),
      PRESENCE_INTERVAL_MS,
    )
  }, CONNECT_DELAY_MS)

  return {
    requestSnapshot() {
      if (!connected || closed) return false
      push()
      return true
    },
    close() {
      if (closed) return
      presence(false)
      stop()
      handlers.onStatusChange?.("disconnected")
    },
  }
}
