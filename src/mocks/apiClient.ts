// Mock mode replaces "@/services/api" with this module (see vite.config.ts),
// so `npm run dev:mock` runs the whole app with no backend. It answers the
// Worker's routes from the in-browser mock engine, with the Worker's error
// codes, so the services above it run unchanged.

import { createApp } from "vue"

import { currentUser, mockAuth } from "@/mocks/auth"
import { networkDelay } from "@/mocks/db"
import { MockRpcError, runFunction, runRpc, tableRows } from "@/mocks/engine"
import MockPanel from "@/mocks/MockPanel.vue"
import type { ApiRequestInit } from "@/services/api"
import { ApiError } from "@/services/apiError"

export { ApiError, isApiError } from "@/services/apiError"
export type { ApiRequestInit } from "@/services/api"

type Body = Record<string, unknown>
type Route = {
  method: string
  pattern: RegExp
  handle: (match: string[], body: Body, init: ApiRequestInit) => unknown
}

// The mock engine speaks in Postgres error messages; the Worker in codes.
const ERROR_CODES: Array<[RegExp, number, string]> = [
  [/in a live game/i, 409, "quiz_in_live_game"],
  [/changed in another window/i, 409, "quiz_changed"],
  [/not finished/i, 409, "quiz_not_ready"],
  [/invalid invite code/i, 404, "invite_not_found"],
  [/storage quota/i, 409, "storage_quota_reached"],
  [/not found/i, 404, "not_found"],
  [/sign in|permanent/i, 403, "host_sign_in_required"],
]

function toApiError(error: unknown) {
  if (error instanceof ApiError) return error
  const message = error instanceof Error ? error.message : String(error)
  if (!(error instanceof MockRpcError)) console.error("[mock]", error)
  for (const [pattern, status, code] of ERROR_CODES) {
    if (pattern.test(message)) return new ApiError(status, code, message)
  }
  return new ApiError(400, "bad_request", message)
}

function authUser() {
  const user = currentUser()
  return user
    ? { id: user.id, email: user.email, isAnonymous: user.isAnonymous }
    : null
}

const sessionAction =
  (rpc: string, extra: (body: Body) => Body = () => ({})) =>
  ([, sessionId]: string[], body: Body) => {
    runRpc(rpc, { p_session_id: sessionId, ...extra(body) })
    return undefined
  }

const routes: Route[] = [
  // Better Auth
  {
    method: "GET",
    pattern: /^\/auth\/get-session$/,
    handle: () => (authUser() ? { user: authUser() } : null),
  },
  {
    method: "POST",
    pattern: /^\/auth\/sign-in\/anonymous$/,
    handle: async () => {
      await mockAuth.signInAnonymously()
      return { user: authUser() }
    },
  },
  {
    method: "POST",
    pattern: /^\/auth\/sign-in\/social$/,
    handle: async (_, body) => {
      // Signs in as the seeded host and returns to the callback page, the
      // way Google would.
      await mockAuth.signInWithGoogle()
      return { url: String(body.callbackURL ?? "/library"), redirect: true }
    },
  },
  {
    method: "POST",
    pattern: /^\/auth\/sign-out$/,
    handle: async () => {
      await mockAuth.signOut()
      return { success: true }
    },
  },

  // Library
  {
    method: "GET",
    pattern: /^\/games$/,
    handle: () =>
      tableRows("games_with_questions")
        .filter((game) => !game.deleted_at)
        .sort((a, b) =>
          String(b.updated_at).localeCompare(String(a.updated_at)),
        ),
  },
  {
    method: "GET",
    pattern: /^\/games\/status$/,
    handle: (_, __, init) =>
      runRpc("list_owned_games_with_status", {
        p_limit: init.query?.limit,
        p_offset: init.query?.offset,
      }),
  },
  {
    method: "GET",
    pattern: /^\/games\/([^/]+)\/status$/,
    handle: ([, id]) => runRpc("get_owned_game_status", { p_game_id: id }),
  },
  {
    method: "GET",
    pattern: /^\/games\/([^/]+)$/,
    handle: ([, id]) => {
      const game = tableRows("games_with_questions").find(
        (row) => row.id === id && !row.deleted_at,
      )
      if (!game) throw new ApiError(404, "not_found", "Game not found")
      return game
    },
  },
  {
    method: "PUT",
    pattern: /^\/games\/([^/]+)\/primary-locale$/,
    handle: ([, id], body) => {
      runRpc("set_game_primary_locale", {
        p_game_id: id,
        p_locale: body.locale,
      })
      return undefined
    },
  },
  {
    method: "PUT",
    pattern: /^\/games\/([^/]+)$/,
    handle: ([, id], body) =>
      runRpc("save_game", {
        p_game_id: id,
        p_game: body.game,
        p_base_revision: body.baseRevision ?? null,
        p_editor_id: body.editorId ?? null,
      }),
  },
  {
    method: "POST",
    pattern: /^\/games\/([^/]+)\/trash$/,
    handle: ([, id]) => runRpc("move_game_to_trash", { p_game_id: id }),
  },
  {
    method: "POST",
    pattern: /^\/games\/([^/]+)\/restore$/,
    handle: ([, id]) => runRpc("restore_game_from_trash", { p_game_id: id }),
  },
  {
    method: "GET",
    pattern: /^\/past-sessions$/,
    handle: (_, __, init) =>
      runRpc("list_past_sessions", {
        p_limit: init.query?.limit,
        p_offset: init.query?.offset,
      }),
  },
  {
    method: "GET",
    pattern: /^\/me\/entitlements$/,
    handle: () => runRpc("get_my_entitlements"),
  },

  // Media
  {
    method: "POST",
    pattern: /^\/media\/schedule-deletion$/,
    handle: (_, body) => {
      runRpc("schedule_media_deletion", { p_paths: body.paths })
      return { scheduled: (body.paths as unknown[] | undefined)?.length ?? 0 }
    },
  },
  {
    method: "POST",
    pattern: /^\/media\/urls$/,
    handle: (_, body) => runFunction("media-url", body),
  },
  {
    method: "PUT",
    pattern: /^\/media\/upload$/,
    handle: (_, __, init) => {
      const form = new FormData()
      form.append("file", init.body as File)
      if (init.query?.width) form.append("width", String(init.query.width))
      if (init.query?.height) form.append("height", String(init.query.height))
      return runFunction("upload-question-media", form)
    },
  },
  {
    method: "POST",
    pattern: /^\/avatars$/,
    handle: (_, __, init) => {
      const form = new FormData()
      form.append("avatar", init.body as File)
      return runFunction("upload-avatar", form)
    },
  },
  {
    method: "GET",
    pattern: /^\/avatars$/,
    handle: () =>
      tableRows("media_assets")
        .filter(
          (asset) =>
            asset.bucket_id === "player-avatars" && asset.status === "ready",
        )
        .sort((a, b) =>
          String(b.created_at).localeCompare(String(a.created_at)),
        )
        .slice(0, 10)
        .map((asset) => ({ id: asset.id, objectPath: asset.object_path })),
  },

  // Live sessions
  {
    method: "GET",
    pattern: /^\/time$/,
    handle: () => ({ now: Date.now() }),
  },
  {
    method: "POST",
    pattern: /^\/sessions$/,
    handle: (_, body) =>
      runRpc("create_live_session", { p_game_id: body.gameId }),
  },
  {
    method: "GET",
    pattern: /^\/invites\/([^/]+)$/,
    handle: ([, code]) => {
      const summary = runRpc("get_invite_session_summary", {
        p_invite_code: decodeURIComponent(code),
      })
      if (!summary) {
        throw new ApiError(404, "invite_not_found", "Invalid invite code")
      }
      return summary
    },
  },
  {
    method: "POST",
    pattern: /^\/sessions\/join$/,
    handle: (_, body) =>
      runRpc("join_or_resume_session", {
        p_invite_code: body.inviteCode,
        p_display_name: body.displayName,
        p_avatar_key: body.avatarKey,
        p_resume_player_id: body.resumePlayerId ?? null,
        p_avatar_asset_id: body.avatarAssetId ?? null,
      }),
  },
  {
    method: "GET",
    pattern: /^\/sessions\/([^/]+)$/,
    handle: ([, id]) => runRpc("get_session_snapshot", { p_session_id: id }),
  },
  {
    method: "POST",
    pattern: /^\/sessions\/([^/]+)\/start$/,
    handle: sessionAction("start_gameplay"),
  },
  {
    method: "POST",
    pattern: /^\/sessions\/([^/]+)\/advance$/,
    handle: sessionAction("host_advance_session_phase", (body) => ({
      p_expected_phase: body.expectedPhase ?? null,
    })),
  },
  {
    method: "POST",
    pattern: /^\/sessions\/([^/]+)\/pause$/,
    handle: sessionAction("pause_session_flow"),
  },
  {
    method: "POST",
    pattern: /^\/sessions\/([^/]+)\/resume$/,
    handle: sessionAction("resume_session_flow"),
  },
  {
    method: "POST",
    pattern: /^\/sessions\/([^/]+)\/answer$/,
    handle: sessionAction("submit_answer", (body) => ({
      p_question_id: body.questionId,
      p_option_id: body.optionId,
    })),
  },
  {
    method: "POST",
    pattern: /^\/sessions\/([^/]+)\/cancel$/,
    handle: ([, id]) => {
      runRpc("cancel_session", { p_session_id: id })
      return { cancelled: true }
    },
  },
]

export async function apiRequest<T = unknown>(
  path: string,
  init: ApiRequestInit = {},
): Promise<T> {
  await networkDelay()
  const method =
    init.method ?? (init.json !== undefined || init.body ? "POST" : "GET")
  const body = (init.json ?? {}) as Body

  for (const route of routes) {
    if (route.method !== method) continue
    const match = route.pattern.exec(path)
    if (!match) continue
    try {
      // A round trip through JSON, so callers never share engine objects.
      const result = await route.handle(match, body, init)
      return (
        result === undefined ? undefined : JSON.parse(JSON.stringify(result))
      ) as T
    } catch (error) {
      throw toApiError(error)
    }
  }

  throw new ApiError(404, "not_found", `${method} /api${path} is not mocked`)
}

export function liveSocketUrl(sessionId: string) {
  return `mock://sessions/${sessionId}/socket`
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
