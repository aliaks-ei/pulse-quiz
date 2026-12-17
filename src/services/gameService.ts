import { parseCover } from "@/lib/quizCover"
import { normalizeAvatarImage } from "@/lib/avatarUpload"
import { UserFacingError } from "@/lib/userFacingError"
import { detectMediaKind } from "@/lib/mediaKind"
import { defaultAppLocale, type AppLocale } from "@/i18n/locale"
import { readMediaDimensions } from "@/lib/mediaDimensions"
import {
  getCachedMediaUrl,
  resolveMediaUrls,
  type MediaUrlOptions,
} from "@/lib/mediaUrl"
import { apiRequest, isApiError } from "@/services/api"
import type {
  GameQuestionRow,
  GameSectionRow,
  GameWithQuestionsRow,
  GameStatusRow,
  I18nMapRow,
  PastSessionRow,
} from "@/types/dbRows"
import type {
  Game,
  GameSection,
  GameStatusSummary,
  I18nMap,
  InviteSessionSummary,
  JoinSessionPayload,
  LocalizedText,
  PastSessionSummary,
  QuestionMedia,
  SessionSnapshot,
  StartSessionResult,
} from "@/types/domain"
import {
  DEFAULT_ANSWER_REVEAL_SECONDS,
  DEFAULT_QUESTION_POINTS as DEFAULT_POINTS,
  DEFAULT_SECTION_INTERMISSION_SECONDS,
} from "@/types/domain"

export const MAX_QUESTION_MEDIA_BYTES = 25 * 1024 * 1024
const ALLOWED_MEDIA_TYPE_PREFIXES = ["image/", "audio/", "video/"] as const

export type UploadedAvatarAsset = {
  id: string
  objectPath: string
}

function isAllowedQuestionMediaType(file: File) {
  return ALLOWED_MEDIA_TYPE_PREFIXES.some((prefix) =>
    file.type.startsWith(prefix),
  )
}

export type SaveGameInput = Pick<
  Game,
  | "id"
  | "title"
  | "primaryLocale"
  | "titleI18n"
  | "coverKey"
  | "defaultQuestionPoints"
  | "defaultSectionIntermissionSeconds"
  | "defaultAnswerRevealSeconds"
  | "manualQuestionAdvance"
  | "questions"
  | "sections"
>

export interface SavedGame {
  id: string
  revision: number
}

export function validateQuestionMediaFile(file: File) {
  if (!isAllowedQuestionMediaType(file)) {
    throw new UserFacingError(
      "gameBuilderView.mediaFormats",
      "Upload an image, audio, or video file.",
    )
  }

  if (file.size > MAX_QUESTION_MEDIA_BYTES) {
    throw new UserFacingError(
      "gameBuilderView.mediaSizeError",
      "Media files must be 25 MB or smaller.",
    )
  }
}

type UploadedQuestionMedia = {
  assetId: string
  path: string
  kind: QuestionMedia["kind"]
  width?: number
  height?: number
}

function formatMegabytes(bytes: number) {
  return Math.round(bytes / 1024 / 1024)
}

// Turns the upload errors the app explains into translated ones, with the
// quota numbers the message needs.
function uploadError(error: unknown): unknown {
  if (isApiError(error, "storage_quota_reached")) {
    const used = formatMegabytes(Number(error.details.usedBytes) || 0)
    const limit = formatMegabytes(Number(error.details.limitBytes) || 0)
    return new UserFacingError(
      "gameBuilderView.storageQuotaError",
      `Storage quota reached: ${used} MB of ${limit} MB used. Remove some media first.`,
      { used, limit },
    )
  }
  if (isApiError(error, "file_too_large")) {
    return new UserFacingError(
      "gameBuilderView.mediaSizeError",
      "Media files must be 25 MB or smaller.",
    )
  }
  return error
}

// Question media lives in a private bucket, so a row carries a path and the
// playable URL is minted per caller. Paths are gathered per game or per snapshot
// and resolved in one batch, then attached synchronously from the result.
//
// A URL that arrives with the row is never reused: presigned URLs expire after
// two hours, and older rows hold legacy Storage URLs that stop working once the
// bytes leave that bucket. The path is the only durable reference.
function collectMediaPaths(
  medias: Array<QuestionMedia | null | undefined>,
): string[] {
  const paths = new Set<string>()

  for (const media of medias) {
    if (media?.path) paths.add(media.path)
  }

  return [...paths]
}

export function withoutMediaUrl(media: QuestionMedia | null | undefined) {
  if (!media) return null

  const stored = { ...media }
  delete stored.publicUrl
  return stored
}

function attachMediaUrl(
  media: QuestionMedia | null,
  urls: Map<string, string>,
) {
  if (!media?.path) return media

  const publicUrl = urls.get(media.path)
  return publicUrl ? { ...media, publicUrl } : withoutMediaUrl(media)
}

async function resolveMedia(
  medias: Array<QuestionMedia | null | undefined>,
  options: MediaUrlOptions = {},
) {
  const paths = collectMediaPaths(medias)
  if (!paths.length) return new Map<string, string>()
  return resolveMediaUrls(paths, options)
}

function normalizeI18nMap(row: I18nMapRow | undefined): I18nMap {
  if (!row) return {}

  const result: I18nMap = {}
  for (const [locale, entry] of Object.entries(row)) {
    const key = locale as keyof I18nMap
    if (!entry) {
      result[key] = null
      continue
    }

    result[key] = {
      text: entry.text,
      sourceHash: entry.source_hash,
    } satisfies LocalizedText
  }

  return result
}

function denormalizeI18nMap(
  map: I18nMap,
): Record<string, { text: string; source_hash: string } | null> {
  const result: Record<string, { text: string; source_hash: string } | null> =
    {}

  for (const [locale, entry] of Object.entries(map)) {
    result[locale] = entry
      ? { text: entry.text, source_hash: entry.sourceHash }
      : null
  }

  return result
}

function normalizeQuestionRecord(
  question: GameQuestionRow,
  urls: Map<string, string>,
) {
  return {
    id: question.id,
    type: "single_choice" as const,
    sectionId: question.section_id,
    position: question.position,
    prompt: question.prompt,
    promptI18n: normalizeI18nMap(question.prompt_i18n),
    durationSeconds: question.duration_seconds,
    points: question.points ?? DEFAULT_POINTS,
    correctOptionId: question.correct_option_id ?? "",
    media: attachMediaUrl(question.media, urls),
    revealMedia: attachMediaUrl(question.reveal_media, urls),
    revealText: question.reveal_text,
    revealTextI18n: normalizeI18nMap(question.reveal_text_i18n),
    options: (question.options ?? []).map((option) => ({
      id: option.id,
      text: option.text,
      textI18n: normalizeI18nMap(option.text_i18n),
    })),
  }
}

function deriveSections(
  questions: Game["questions"],
  rawSections?: GameSectionRow[],
): GameSection[] {
  if (rawSections?.length) {
    const validQuestionIds = new Set(questions.map((question) => question.id))
    return rawSections
      .slice()
      .sort((a, b) => a.position - b.position)
      .map((section, index) => {
        const questionIds =
          section.question_ids ??
          (section.questions ?? [])
            .slice()
            .sort((a, b) => a.position - b.position)
            .map((question) => question.id)

        return {
          id: section.id,
          title: section.title,
          titleI18n: normalizeI18nMap(section.title_i18n),
          position: section.position ?? index,
          questionIds: questionIds.filter((questionId) =>
            validQuestionIds.has(questionId),
          ),
          intermissionMode: section.intermission_mode ?? "inherit",
          intermissionSeconds: section.intermission_seconds ?? null,
        }
      })
  }

  const fallbackQuestions = questions.map((question) => question.id)

  return [
    {
      id: questions[0]?.sectionId ?? `${questions[0]?.id ?? "default"}-section`,
      title: "Section 1",
      titleI18n: {},
      position: 0,
      questionIds: fallbackQuestions,
      intermissionMode: "inherit",
      intermissionSeconds: null,
    },
  ]
}

function normalizeGameRecord(
  row: GameWithQuestionsRow,
  urls: Map<string, string>,
): Game {
  const questions = (row.questions ?? [])
    .slice()
    .sort((a, b) => a.position - b.position)
    .map((question) => normalizeQuestionRecord(question, urls))

  return {
    id: row.id,
    coverKey: parseCover(row.cover_key),
    title: row.title,
    primaryLocale: (row.primary_locale ?? defaultAppLocale) as AppLocale,
    titleI18n: normalizeI18nMap(row.title_i18n),
    ownerId: row.owner_id,
    defaultQuestionPoints: row.default_question_points ?? DEFAULT_POINTS,
    defaultSectionIntermissionSeconds:
      row.default_section_intermission_seconds ??
      DEFAULT_SECTION_INTERMISSION_SECONDS,
    defaultAnswerRevealSeconds:
      row.default_answer_reveal_seconds ?? DEFAULT_ANSWER_REVEAL_SECONDS,
    manualQuestionAdvance: Boolean(row.manual_question_advance),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    revision: row.revision ?? 0,
    questions,
    sections: deriveSections(questions, row.sections),
  }
}

async function normalizeGameRecords(
  rows: GameWithQuestionsRow[],
): Promise<Game[]> {
  const urls = await resolveMedia(
    rows.flatMap((row) =>
      (row.questions ?? []).flatMap((question) => [
        question.media,
        question.reveal_media,
      ]),
    ),
  )

  return rows.map((row) => normalizeGameRecord(row, urls))
}

function normalizeGameStatusRecord(row: GameStatusRow): GameStatusSummary {
  return {
    gameId: row.game_id,
    coverKey: parseCover(row.cover_key),
    title: row.title,
    updatedAt: row.updated_at,
    questionCount: row.question_count ?? 0,
    activeSessionId: row.active_session_id ?? null,
    activeInviteCode: row.active_invite_code ?? null,
    activePhase: row.active_phase ?? null,
    activePlayerCount: row.active_player_count ?? 0,
    activeHostConnected: Boolean(row.active_host_connected),
    activeSessionUpdatedAt: row.active_session_updated_at ?? null,
    isReady: row.is_ready ?? (row.question_count ?? 0) > 0,
  }
}

function normalizePastSessionRecord(row: PastSessionRow): PastSessionSummary {
  return {
    sessionId: row.session_id,
    gameId: row.game_id,
    title: row.title,
    primaryLocale: (row.primary_locale ?? defaultAppLocale) as AppLocale,
    titleI18n: normalizeI18nMap(row.title_i18n),
    inviteCode: row.invite_code,
    phase: row.phase,
    finishedAt: row.finished_at,
    playerCount: row.player_count ?? 0,
    winnerName: row.winner_name ?? null,
    topScore: row.top_score ?? null,
  }
}

// Classifies the "invite code is invalid / no longer joinable" failure. The
// service re-throws the API's invite_not_found as a plain Error, and callers
// that reach the API directly see the ApiError itself.
export function isInvalidInviteError(error: unknown): boolean {
  if (error instanceof Error && error.message === "Invalid invite code") {
    return true
  }
  return isApiError(error, "invite_not_found")
}

export function normalizeSnapshot(snapshot: SessionSnapshot): SessionSnapshot {
  const question = snapshot.currentQuestion
  const cached = (media: QuestionMedia | null) => {
    if (!media?.path) return media
    const publicUrl = getCachedMediaUrl(media.path)
    return publicUrl ? { ...media, publicUrl } : withoutMediaUrl(media)
  }
  const currentQuestion = question
    ? {
        ...question,
        media: cached(question.media),
        revealMedia: cached(question.revealMedia),
      }
    : null

  return {
    ...snapshot,
    game: {
      ...snapshot.game,
      questionCount: snapshot.game.questionCount ?? 0,
      sectionCount: snapshot.game.sectionCount ?? snapshot.game.sections.length,
    },
    currentQuestion,
  }
}

const json = (value: unknown) => ({ method: "POST", json: value })

export const gameService = {
  async listGames() {
    const rows = await apiRequest<GameWithQuestionsRow[]>("/games")
    return normalizeGameRecords(rows)
  },

  async getGame(gameId: string) {
    const row = await apiRequest<GameWithQuestionsRow>(
      `/games/${encodeURIComponent(gameId)}`,
    )
    const [game] = await normalizeGameRecords([row])
    return game
  },

  async listOwnedGameStatuses(
    options: { limit?: number; offset?: number } = {},
  ): Promise<GameStatusSummary[]> {
    const rows = await apiRequest<GameStatusRow[]>("/games/status", {
      query: { limit: options.limit ?? 50, offset: options.offset ?? 0 },
    })
    return rows.map(normalizeGameStatusRecord)
  },

  async getGameStatus(gameId: string) {
    const rows = await apiRequest<GameStatusRow[]>(
      `/games/${encodeURIComponent(gameId)}/status`,
    )
    return rows[0] ? normalizeGameStatusRecord(rows[0]) : null
  },

  async listPastSessions(options: { limit?: number; offset?: number } = {}) {
    const rows = await apiRequest<PastSessionRow[]>("/past-sessions", {
      query: { limit: options.limit ?? 25, offset: options.offset ?? 0 },
    })
    return rows.map(normalizePastSessionRecord)
  },

  // Saves the whole quiz, finished or not, and creates it on the first call.
  // The builder chooses the id, so a retried first save cannot make two quizzes.
  async saveGame(
    game: SaveGameInput,
    options: { baseRevision?: number | null; editorId?: string | null } = {},
  ): Promise<SavedGame> {
    const questionsById = new Map(
      game.questions.map((question) => [question.id, question]),
    )
    const sections = game.sections.map((section, sectionIndex) => ({
      id: section.id,
      title: section.title,
      titleI18n: denormalizeI18nMap(section.titleI18n),
      position: sectionIndex,
      intermissionMode: section.intermissionMode,
      intermissionSeconds:
        section.intermissionMode === "timer"
          ? section.intermissionSeconds
          : null,
      questions: section.questionIds
        .map((questionId) => questionsById.get(questionId))
        .filter((question) => question != null)
        .map((question) => ({
          ...question,
          sectionId: section.id,
          // The URL is minted per viewer and expires; only the path is stored.
          media: withoutMediaUrl(question.media),
          revealMedia: withoutMediaUrl(question.revealMedia),
          promptI18n: denormalizeI18nMap(question.promptI18n),
          revealTextI18n: denormalizeI18nMap(question.revealTextI18n),
          options: question.options.map((option) => ({
            ...option,
            textI18n: denormalizeI18nMap(option.textI18n),
          })),
        })),
    }))

    try {
      const saved = await apiRequest<{ id: string; revision: number }>(
        `/games/${encodeURIComponent(game.id)}`,
        {
          method: "PUT",
          json: {
            game: {
              title: game.title,
              coverKey: game.coverKey ?? null,
              primaryLocale: game.primaryLocale,
              titleI18n: denormalizeI18nMap(game.titleI18n),
              defaultQuestionPoints: game.defaultQuestionPoints,
              defaultSectionIntermissionSeconds:
                game.defaultSectionIntermissionSeconds,
              defaultAnswerRevealSeconds: game.defaultAnswerRevealSeconds,
              manualQuestionAdvance: game.manualQuestionAdvance,
              sections,
            },
            baseRevision: options.baseRevision ?? null,
            editorId: options.editorId ?? null,
          },
        },
      )
      return { id: saved.id, revision: saved.revision }
    } catch (error) {
      if (isApiError(error, "quiz_in_live_game")) {
        throw new UserFacingError(
          "gameBuilderView.liveGameSaveError",
          error.message,
        )
      }
      if (isApiError(error, "quiz_changed")) {
        throw new UserFacingError(
          "gameBuilderView.conflictError",
          error.message,
        )
      }
      throw error
    }
  },

  async setGamePrimaryLocale(gameId: string, locale: AppLocale) {
    await apiRequest(`/games/${encodeURIComponent(gameId)}/primary-locale`, {
      method: "PUT",
      json: { locale },
    })
  },

  async deleteGame(gameId: string) {
    return apiRequest<{ trashed: boolean }>(
      `/games/${encodeURIComponent(gameId)}/trash`,
      json({}),
    )
  },

  async restoreGame(gameId: string) {
    return apiRequest<{ restored: boolean }>(
      `/games/${encodeURIComponent(gameId)}/restore`,
      json({}),
    )
  },

  async getMyEntitlements() {
    return apiRequest<{
      planKey: string
      maxActiveRoomsPerAccount: number | null
      maxPlayersPerRoom: number | null
      maxStorageBytes: number | null
      usedStorageBytes: number
    }>("/me/entitlements")
  },

  async cancelSession(sessionId: string) {
    await apiRequest(
      `/sessions/${encodeURIComponent(sessionId)}/cancel`,
      json({}),
    )
  },

  async uploadQuestionMedia(file: File) {
    validateQuestionMediaFile(file)

    const kind = detectMediaKind(file)
    const dimensions = await readMediaDimensions(file, { kind })

    let asset: Partial<UploadedQuestionMedia> | undefined
    try {
      asset = await apiRequest<Partial<UploadedQuestionMedia>>(
        "/media/upload",
        { method: "PUT", body: file, query: { ...dimensions } },
      )
    } catch (error) {
      throw uploadError(error)
    }

    if (!asset?.path || !asset.kind) {
      throw new Error("Media upload returned an invalid response.")
    }

    // The bucket is private, so a playable URL has to be minted rather than
    // derived. Resolving here keeps the builder preview working immediately.
    const urls = await resolveMediaUrls([asset.path])

    return {
      kind: asset.kind,
      path: asset.path,
      ...(urls.get(asset.path) ? { publicUrl: urls.get(asset.path) } : {}),
      ...(dimensions ?? {}),
    } satisfies QuestionMedia
  },

  async deleteUploadedMedia(paths: string[]) {
    if (!paths.length) return

    // The browser cannot reach R2. Marking the asset frees the account's quota
    // now and hands the object itself to the reaper.
    await apiRequest("/media/schedule-deletion", json({ paths }))
  },

  async uploadPlayerAvatar(file: File): Promise<UploadedAvatarAsset> {
    const normalizedFile = await normalizeAvatarImage(file)
    const asset = await apiRequest<Partial<UploadedAvatarAsset>>("/avatars", {
      method: "POST",
      body: normalizedFile,
    })

    if (!asset?.id || !asset.objectPath) {
      throw new Error("Avatar upload returned an invalid response.")
    }

    return { id: asset.id, objectPath: asset.objectPath }
  },

  async listPlayerAvatars(): Promise<UploadedAvatarAsset[]> {
    return apiRequest<UploadedAvatarAsset[]>("/avatars")
  },

  async startSession(gameId: string) {
    try {
      return await apiRequest<StartSessionResult>("/sessions", json({ gameId }))
    } catch (error) {
      if (isApiError(error, "quiz_not_ready")) {
        throw new UserFacingError("gameManageView.notReadyError", error.message)
      }
      throw error
    }
  },

  async getInviteSessionSummary(inviteCode: string) {
    try {
      return await apiRequest<InviteSessionSummary>(
        `/invites/${encodeURIComponent(inviteCode.trim())}`,
      )
    } catch (error) {
      if (isApiError(error, "invite_not_found")) {
        throw new Error("Invalid invite code")
      }
      throw error
    }
  },

  async joinSession(payload: JoinSessionPayload) {
    try {
      const snapshot = await apiRequest<SessionSnapshot>(
        "/sessions/join",
        json({
          inviteCode: payload.inviteCode,
          displayName: payload.displayName,
          avatarKey: payload.avatarKey,
          resumePlayerId: payload.resumePlayerId ?? null,
          avatarAssetId: payload.avatarAssetId ?? null,
        }),
      )
      return normalizeSnapshot(snapshot)
    } catch (error) {
      if (isApiError(error, "invite_not_found")) {
        throw new Error("Invalid invite code")
      }
      throw error
    }
  },

  async getServerTime() {
    const { now } = await apiRequest<{ now: number }>("/time")
    return Number(now)
  },

  async getSessionSnapshot(sessionId: string) {
    const snapshot = await apiRequest<SessionSnapshot>(
      `/sessions/${encodeURIComponent(sessionId)}`,
    )
    return normalizeSnapshot(snapshot)
  },

  async startGameplay(sessionId: string) {
    await apiRequest(
      `/sessions/${encodeURIComponent(sessionId)}/start`,
      json({}),
    )
  },

  async hostAdvanceSessionPhase(sessionId: string, expectedPhase?: string) {
    await apiRequest(
      `/sessions/${encodeURIComponent(sessionId)}/advance`,
      json({ expectedPhase: expectedPhase ?? null }),
    )
  },

  async pauseSessionFlow(sessionId: string) {
    await apiRequest(
      `/sessions/${encodeURIComponent(sessionId)}/pause`,
      json({}),
    )
  },

  async resumeSessionFlow(sessionId: string) {
    await apiRequest(
      `/sessions/${encodeURIComponent(sessionId)}/resume`,
      json({}),
    )
  },

  async submitAnswer(sessionId: string, questionId: string, optionId: string) {
    await apiRequest(
      `/sessions/${encodeURIComponent(sessionId)}/answer`,
      json({ questionId, optionId }),
    )
  },
}
