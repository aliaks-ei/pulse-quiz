import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock(
  "@/services/api",
  async () => (await import("@/test/mock-api")).apiModule,
)

import { connectSessionSocket } from "@/services/realtime"
import { makeSnapshot } from "@/test/factories"

class FakeSocket extends EventTarget {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static all: FakeSocket[] = []

  readyState = FakeSocket.CONNECTING
  sent: string[] = []
  closedWith: number | null = null

  constructor(readonly url: string) {
    super()
    FakeSocket.all.push(this)
  }

  send(data: string) {
    this.sent.push(data)
  }

  close(code = 1000) {
    this.closedWith = code
    this.readyState = FakeSocket.CLOSED
  }

  open() {
    this.readyState = FakeSocket.OPEN
    this.dispatchEvent(new Event("open"))
  }

  receive(data: unknown) {
    this.dispatchEvent(
      new MessageEvent("message", {
        data: typeof data === "string" ? data : JSON.stringify(data),
      }),
    )
  }

  drop(code = 1006) {
    this.readyState = FakeSocket.CLOSED
    this.dispatchEvent(new CloseEvent("close", { code }))
  }
}

const latest = () => FakeSocket.all.at(-1)!

function handlers() {
  return { onSnapshot: vi.fn(), onEnded: vi.fn(), onStatusChange: vi.fn() }
}

beforeEach(() => {
  FakeSocket.all = []
  vi.useFakeTimers()
  vi.stubGlobal("WebSocket", FakeSocket)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("connectSessionSocket", () => {
  it("opens the session's socket and reports it connected", () => {
    const h = handlers()
    connectSessionSocket("s-1", h)

    expect(latest().url).toBe("ws://localhost/api/sessions/s-1/socket")
    expect(h.onStatusChange).toHaveBeenLastCalledWith("connecting")
    latest().open()
    expect(h.onStatusChange).toHaveBeenLastCalledWith("connected")
  })

  it("hands each pushed snapshot to the store", () => {
    const h = handlers()
    connectSessionSocket("s-1", h)
    latest().open()
    const snapshot = makeSnapshot()

    latest().receive({ type: "snapshot", serverTime: 42, snapshot })
    latest().receive("pong")
    latest().receive("not json")

    expect(h.onSnapshot).toHaveBeenCalledTimes(1)
    expect(h.onSnapshot).toHaveBeenCalledWith(snapshot, 42)
  })

  it("pings every 20 seconds so the object keeps the viewer connected", () => {
    connectSessionSocket("s-1", handlers())
    latest().open()

    vi.advanceTimersByTime(40_000)

    expect(latest().sent).toEqual(["ping", "ping"])
  })

  it("asks for a snapshot only while open", () => {
    const socket = connectSessionSocket("s-1", handlers())
    expect(socket.requestSnapshot()).toBe(false)

    latest().open()
    expect(socket.requestSnapshot()).toBe(true)
    expect(latest().sent).toEqual(["snapshot"])
  })

  it("reconnects with backoff after the connection drops", () => {
    const h = handlers()
    connectSessionSocket("s-1", h)
    latest().open()

    latest().drop()
    expect(h.onStatusChange).toHaveBeenLastCalledWith("disconnected")
    expect(FakeSocket.all).toHaveLength(1)

    vi.advanceTimersByTime(1_000)
    expect(FakeSocket.all).toHaveLength(2)
  })

  it("stops for good when the game ends", () => {
    const h = handlers()
    connectSessionSocket("s-1", h)
    latest().open()

    latest().receive({ type: "ended" })
    latest().drop(4004)
    vi.advanceTimersByTime(60_000)

    expect(h.onEnded).toHaveBeenCalledTimes(1)
    expect(FakeSocket.all).toHaveLength(1)
  })

  it("treats a 4004 close as the end of the game", () => {
    const h = handlers()
    connectSessionSocket("s-1", h)
    latest().open()

    latest().drop(4004)
    vi.advanceTimersByTime(60_000)

    expect(h.onEnded).toHaveBeenCalledTimes(1)
    expect(FakeSocket.all).toHaveLength(1)
  })

  it("closes cleanly and never reconnects after close", () => {
    const socket = connectSessionSocket("s-1", handlers())
    const first = latest()
    first.open()

    socket.close()
    vi.advanceTimersByTime(60_000)

    expect(first.closedWith).toBe(1000)
    expect(FakeSocket.all).toHaveLength(1)
  })
})
