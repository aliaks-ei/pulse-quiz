import { liveSocketUrl } from "@/services/api"
import type { SessionSnapshot } from "@/types/domain"

// One WebSocket per viewer to the session's LiveSession Durable Object. The
// object pushes this viewer's whole snapshot after every change, so the
// client never merges rows. Presence is the socket itself: the object marks a
// player connected while a socket is open and pings arrive.

export type SessionRealtimeStatus = "connecting" | "connected" | "disconnected"

export type SessionSocketHandlers = {
  onSnapshot: (snapshot: SessionSnapshot, serverTime: number) => void
  /** The game was ended or deleted. The socket will not reconnect. */
  onEnded: () => void
  onStatusChange?: (status: SessionRealtimeStatus) => void
}

export type SessionSocket = {
  /** Asks the object for a fresh snapshot. False when the socket is down. */
  requestSnapshot: () => boolean
  close: () => void
}

// The object answers "ping" without waking up, and drops a socket that sends
// nothing for 60 s, so 20 s leaves room for two lost pings.
const PING_INTERVAL_MS = 20_000
const RECONNECT_BASE_MS = 500
const RECONNECT_MAX_MS = 8_000
// Codes the object closes with when the viewer may not be here.
const FINAL_CLOSE_CODES = new Set([4003, 4004])

type ServerMessage =
  | { type: "snapshot"; serverTime: number; snapshot: SessionSnapshot }
  | { type: "ended" }

function parseMessage(data: unknown): ServerMessage | null {
  if (typeof data !== "string" || data === "pong") return null
  try {
    const message = JSON.parse(data) as Partial<ServerMessage>
    if (message.type === "ended") return { type: "ended" }
    if (message.type === "snapshot" && message.snapshot) {
      return message as ServerMessage
    }
  } catch {
    // Not ours.
  }
  return null
}

export function connectSessionSocket(
  sessionId: string,
  handlers: SessionSocketHandlers,
): SessionSocket {
  let socket: WebSocket | null = null
  let pingTimer: number | null = null
  let reconnectTimer: number | null = null
  let attempt = 0
  let closed = false

  const setStatus = (status: SessionRealtimeStatus) =>
    handlers.onStatusChange?.(status)

  function stopPing() {
    if (pingTimer !== null) window.clearInterval(pingTimer)
    pingTimer = null
  }

  function scheduleReconnect() {
    if (closed || reconnectTimer !== null) return
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** attempt, RECONNECT_MAX_MS)
    attempt += 1
    reconnectTimer = window.setTimeout(
      () => {
        reconnectTimer = null
        open()
      },
      delay * (0.75 + Math.random() * 0.5),
    )
  }

  function finish() {
    if (closed) return
    close()
    handlers.onEnded()
  }

  function open() {
    if (closed) return
    setStatus("connecting")
    const ws = new WebSocket(liveSocketUrl(sessionId))
    socket = ws

    ws.addEventListener("open", () => {
      if (socket !== ws) return
      attempt = 0
      setStatus("connected")
      stopPing()
      pingTimer = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send("ping")
      }, PING_INTERVAL_MS)
    })

    ws.addEventListener("message", (event) => {
      if (socket !== ws) return
      const message = parseMessage(event.data)
      if (!message) return
      if (message.type === "ended") {
        finish()
        return
      }
      handlers.onSnapshot(message.snapshot, message.serverTime)
    })

    ws.addEventListener("close", (event) => {
      if (socket !== ws) return
      socket = null
      stopPing()
      if (closed) return
      if (FINAL_CLOSE_CODES.has(event.code)) {
        finish()
        return
      }
      setStatus("disconnected")
      scheduleReconnect()
    })
  }

  // A phone that sleeps or drops Wi-Fi loses its socket without a close
  // event. Coming back reconnects at once instead of waiting out the backoff.
  function revive() {
    if (closed) return
    if (document.visibilityState === "hidden") return
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send("snapshot")
      return
    }
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer)
    reconnectTimer = null
    attempt = 0
    if (!socket) open()
  }

  function close() {
    if (closed) return
    closed = true
    stopPing()
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer)
    reconnectTimer = null
    document.removeEventListener("visibilitychange", revive)
    window.removeEventListener("online", revive)
    const ws = socket
    socket = null
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close(1000, "Left")
    setStatus("disconnected")
  }

  document.addEventListener("visibilitychange", revive)
  window.addEventListener("online", revive)
  open()

  return {
    requestSnapshot() {
      if (!socket || socket.readyState !== WebSocket.OPEN) return false
      socket.send("snapshot")
      return true
    },
    close,
  }
}
