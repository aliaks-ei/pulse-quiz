// Stands in for Supabase Realtime. Channels in this tab get row changes
// straight from the mock engine. Changes made in another tab arrive over a
// BroadcastChannel, so a TV window and a phone window can play one game.

import { reloadDb } from "@/mocks/db"

export type ChangeEvent =
  | {
      kind: "postgres_changes"
      table: string
      eventType: "INSERT" | "UPDATE" | "DELETE"
      record: Record<string, unknown>
    }
  | {
      kind: "broadcast"
      topic: string
      event: string
      payload: unknown
    }

type Binding =
  | {
      type: "postgres_changes"
      event: string
      table: string
      filter: { column: string; value: string } | null
      callback: (payload: unknown) => void
    }
  | {
      type: "broadcast"
      event: string
      callback: (payload: unknown) => void
    }

const SUBSCRIBE_DELAY_MS = 120
const DELIVERY_DELAY_MS = 40
const channels = new Set<MockChannel>()
const crossTab =
  typeof BroadcastChannel === "undefined"
    ? null
    : new BroadcastChannel("pulse-quiz-mock")

function parseFilter(filter: unknown) {
  if (typeof filter !== "string") return null
  const match = /^([a-z_]+)=eq\.(.+)$/.exec(filter)
  return match ? { column: match[1], value: match[2] } : null
}

export class MockChannel {
  readonly bindings: Binding[] = []

  constructor(readonly name: string) {}

  on(
    type: string,
    config: Record<string, unknown>,
    callback: (payload: unknown) => void,
  ) {
    if (type === "postgres_changes") {
      this.bindings.push({
        type,
        event: String(config.event ?? "*"),
        table: String(config.table ?? ""),
        filter: parseFilter(config.filter),
        callback,
      })
    } else if (type === "broadcast") {
      this.bindings.push({
        type,
        event: String(config.event ?? ""),
        callback,
      })
    }
    return this
  }

  subscribe(callback?: (status: string) => void) {
    channels.add(this)
    setTimeout(() => {
      if (channels.has(this)) callback?.("SUBSCRIBED")
    }, SUBSCRIBE_DELAY_MS)
    return this
  }

  unsubscribe() {
    channels.delete(this)
    return Promise.resolve("ok")
  }
}

export function removeChannel(channel: MockChannel) {
  return channel.unsubscribe()
}

function deliver(change: ChangeEvent) {
  for (const channel of channels) {
    for (const binding of channel.bindings) {
      if (change.kind === "broadcast") {
        if (
          binding.type === "broadcast" &&
          channel.name === change.topic &&
          binding.event === change.event
        ) {
          binding.callback({
            type: "broadcast",
            event: change.event,
            payload: change.payload,
          })
        }
        continue
      }

      if (binding.type !== "postgres_changes") continue
      if (binding.table !== change.table) continue
      if (binding.event !== "*" && binding.event !== change.eventType) continue
      if (
        binding.filter &&
        String(change.record[binding.filter.column]) !== binding.filter.value
      ) {
        continue
      }

      binding.callback({
        schema: "public",
        table: change.table,
        commit_timestamp: new Date().toISOString(),
        eventType: change.eventType,
        new: change.eventType === "DELETE" ? {} : change.record,
        old: change.eventType === "DELETE" ? change.record : {},
        errors: null,
      })
    }
  }
}

function deliverLater(changes: ChangeEvent[]) {
  if (!changes.length) return
  setTimeout(() => changes.forEach(deliver), DELIVERY_DELAY_MS)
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
