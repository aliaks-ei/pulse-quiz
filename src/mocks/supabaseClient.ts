// Mock mode replaces "@/services/supabase" with this module (see
// vite.config.ts), so `npm run dev:mock` runs the whole app with no backend.
// It implements only the part of the supabase-js surface the app calls.

import { createApp } from "vue"

import { mockAuth } from "@/mocks/auth"
import { networkDelay } from "@/mocks/db"
import {
  MockRpcError,
  resolveMediaUrl,
  runFunction,
  runRpc,
  tableRows,
} from "@/mocks/engine"
import { avatarPresetUrl } from "@/mocks/images"
import MockPanel from "@/mocks/MockPanel.vue"
import { MockChannel, removeChannel } from "@/mocks/realtime"

type Row = Record<string, unknown>
type QueryResult = { data: unknown; error: unknown }

async function settle(work: () => unknown | Promise<unknown>) {
  await networkDelay()
  try {
    return { data: await work(), error: null }
  } catch (error) {
    if (!(error instanceof MockRpcError)) console.error("[mock]", error)
    return { data: null, error }
  }
}

class MockQuery implements PromiseLike<QueryResult> {
  private readonly filters: Array<(row: Row) => boolean> = []
  private sort: { column: string; ascending: boolean } | null = null
  private max: number | null = null
  private expectOne = false

  constructor(private readonly table: string) {}

  select() {
    return this
  }

  eq(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value)
    return this
  }

  is(column: string, value: unknown) {
    this.filters.push((row) => (row[column] ?? null) === value)
    return this
  }

  order(column: string, options: { ascending?: boolean } = {}) {
    this.sort = { column, ascending: options.ascending ?? true }
    return this
  }

  limit(count: number) {
    this.max = count
    return this
  }

  single() {
    this.expectOne = true
    return this
  }

  private run() {
    let rows = tableRows(this.table).filter((row) =>
      this.filters.every((filter) => filter(row)),
    )

    if (this.sort) {
      const { column, ascending } = this.sort
      rows = rows.sort((a, b) => {
        const order = String(a[column] ?? "").localeCompare(
          String(b[column] ?? ""),
        )
        return ascending ? order : -order
      })
    }
    if (this.max != null) rows = rows.slice(0, this.max)

    if (!this.expectOne) return rows
    if (rows.length !== 1) {
      throw new MockRpcError(
        "JSON object requested, multiple (or no) rows returned",
        "PGRST116",
      )
    }
    return rows[0]
  }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?:
      | ((value: QueryResult) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ) {
    return settle(() => this.run()).then(onfulfilled, onrejected)
  }
}

export const isSupabaseConfigured = true

export const supabase = {
  auth: mockAuth,

  from(table: string) {
    return new MockQuery(table)
  },

  rpc(name: string, params: Row = {}) {
    return settle(() => runRpc(name, params))
  },

  functions: {
    invoke(name: string, options: { body?: unknown } = {}) {
      return settle(() => runFunction(name, options.body))
    },
  },

  storage: {
    from(bucket: string) {
      return {
        getPublicUrl(path: string) {
          return {
            data: {
              publicUrl:
                bucket === "avatar-presets"
                  ? avatarPresetUrl(path)
                  : resolveMediaUrl(path),
            },
          }
        },
        createSignedUrl(path: string) {
          return settle(() => ({ signedUrl: resolveMediaUrl(path) }))
        },
      }
    },
  },

  channel(name: string) {
    return new MockChannel(name)
  },

  removeChannel,
}

console.info(
  "%c[mock] Pulse Quiz is running on mock data. No request leaves the browser.",
  "color:#7c3aed;font-weight:bold",
)

if (typeof document !== "undefined") {
  const host = document.createElement("div")
  host.id = "pulse-quiz-mock-panel"
  document.body.append(host)
  createApp(MockPanel).mount(host)
}
