// The mock backend: Supabase RPCs, table reads, Edge Functions and the live
// session phase machine. Rules follow supabase/migrations closely, so the app
// sees the same responses and phase order it sees in production.

import type {
  GameQuestionRow,
  GameStatusRow,
  PastSessionRow,
} from "@/types/dbRows"
import { isAvatarKey, type MediaKind, type SessionPhase } from "@/types/domain"

import { revealedThrough } from "@/lib/liveGame"

import { currentUser } from "@/mocks/auth"
import {
  db,
  getSettings,
  nowIso,
  reloadDb,
  saveDb,
  uuid,
  type MockGame,
  type MockMediaAsset,
  type MockPlayer,
  type MockSession,
  type MockUser,
} from "@/mocks/db"
import { missingImageUrl, mockImageUrl } from "@/mocks/images"
import { publish, type ChangeEvent } from "@/mocks/realtime"
import { MOCK_IDS } from "@/mocks/seed"

type Params = Record<string, unknown>

const LONG_TIMER_MS = 10 * 60 * 1000
const PRESENCE_WINDOW_MS = 20_000
const QUESTION_PREPARATION_MS = 500
const INLINE_UPLOAD_LIMIT_BYTES = 1.5 * 1024 * 1024
const MAX_STORAGE_BYTES = 1024 * 1024 * 1024

export class MockRpcError extends Error {
  readonly details = null
  readonly hint = null

  constructor(
    message: string,
    readonly code = "P0001",
  ) {
    super(message)
    this.name = "PostgrestError"
  }
}

function fail(message: string): never {
  throw new MockRpcError(message)
}

// Changes collect during one call and go out together once it has saved.
let pendingChanges: ChangeEvent[] = []

function emitRow(
  table: string,
  eventType: "INSERT" | "UPDATE" | "DELETE",
  record: object,
) {
  pendingChanges.push({
    kind: "postgres_changes",
    table,
    eventType,
    record: { ...(record as Record<string, unknown>) },
  })
}

/** Runs a write as one transaction: it saves and publishes, or rolls back. */
export function transaction<T>(work: () => T): T {
  try {
    const result = work()
    saveDb()
    publish(pendingChanges)
    return result
  } catch (error) {
    reloadDb()
    throw error
  } finally {
    pendingChanges = []
  }
}

function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T)
}

const iso = (ms: number) => new Date(ms).toISOString()

function timed(ms: number) {
  return getSettings().longTimers ? LONG_TIMER_MS : ms
}

function hashString(value: string) {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

// ---------------------------------------------------------------------------
// Lookups

function requireUser(): MockUser {
  return currentUser() ?? fail("permission denied: sign in required")
}

function requirePermanentUser(): MockUser {
  const user = currentUser()
  if (!user || user.isAnonymous) fail("Host sign in required")
  return user
}

function findGame(gameId: unknown) {
  return db.games.find((game) => game.id === gameId) ?? null
}

function ownedGame(gameId: unknown, user: MockUser) {
  const game = findGame(gameId)
  if (!game || game.owner_id !== user.id || game.deleted_at) {
    fail("Game not found or not owned by current user")
  }
  return game
}

function gameOf(session: MockSession): MockGame {
  return findGame(session.game_id) ?? fail("Game not found")
}

function orderedQuestions(game: MockGame): GameQuestionRow[] {
  return [...game.questions].sort((a, b) => a.position - b.position)
}

function orderedSections(game: MockGame) {
  return [...(game.sections ?? [])].sort((a, b) => a.position - b.position)
}

interface Partition {
  sectionId: string
  title: string
  partIndex: number
  start: number
  end: number
  partCount: number
  intermissionMode: "inherit" | "timer" | "manual"
  intermissionSeconds: number | null
}

/** Port of build_game_section_partitions: one part per non-empty section. */
function partitions(game: MockGame): Partition[] {
  const counted = orderedSections(game)
    .map((section) => ({
      section,
      count: game.questions.filter((q) => q.section_id === section.id).length,
    }))
    .filter((entry) => entry.count > 0)

  let start = 0
  return counted.map(({ section, count }, partIndex) => {
    const part: Partition = {
      sectionId: section.id,
      title: section.title,
      partIndex,
      start,
      end: start + count - 1,
      partCount: counted.length,
      intermissionMode: section.intermission_mode ?? "inherit",
      intermissionSeconds: section.intermission_seconds ?? null,
    }
    start += count
    return part
  })
}

function partFor(game: MockGame, questionIndex: number) {
  return (
    partitions(game).find(
      (part) => questionIndex >= part.start && questionIndex <= part.end,
    ) ?? null
  )
}

function findSession(sessionId: unknown) {
  return db.sessions.find((session) => session.id === sessionId) ?? null
}

function playersOf(session: MockSession) {
  return db.players.filter((player) => player.session_id === session.id)
}

function byJoined(a: MockPlayer, b: MockPlayer) {
  return a.joined_at.localeCompare(b.joined_at)
}

function viewerPlayer(session: MockSession, user: MockUser) {
  return (
    playersOf(session)
      .filter((player) => player.auth_user_id === user.id)
      .sort(byJoined)[0] ?? null
  )
}

function isSessionHost(session: MockSession, user: MockUser) {
  const host = db.players.find((player) => player.id === session.host_player_id)
  return host?.auth_user_id === user.id
}

function isPlayerConnected(player: MockPlayer) {
  if (player.is_bot) return player.is_connected
  return (
    player.is_connected &&
    Date.parse(player.last_seen_at) >= Date.now() - PRESENCE_WINDOW_MS
  )
}

function avatarAsset(player: MockPlayer) {
  if (!player.avatar_asset_id) return null
  return (
    db.mediaAssets.find(
      (asset) =>
        asset.id === player.avatar_asset_id &&
        asset.bucket_id === "player-avatars" &&
        asset.status === "ready",
    ) ?? null
  )
}

// ---------------------------------------------------------------------------
// Phase machine (begin_* / finish_session / sync_live_session_phase)

const REVISION_COLUMNS = [
  "phase",
  "paused_at",
  "phase_ends_at",
  "current_question_index",
] as const

function updateSession(session: MockSession, patch: Partial<MockSession>) {
  Object.assign(session, patch, { updated_at: nowIso() })
  if (REVISION_COLUMNS.some((column) => column in patch)) {
    session.phase_revision += 1
  }
  emitRow("live_sessions", "UPDATE", session)
}

function beginQuestion(session: MockSession, questionIndex: number) {
  const game = gameOf(session)
  const question = orderedQuestions(game)[questionIndex]
  if (!question) {
    fail(`Question ${questionIndex} is not available for this session`)
  }

  const part = partFor(game, questionIndex)
  const startedAt = Date.now() + QUESTION_PREPARATION_MS
  const endsAt = startedAt + timed(question.duration_seconds * 1000)

  updateSession(session, {
    phase: "question_active",
    current_question_index: questionIndex,
    part_index: part?.partIndex ?? 0,
    part_count: part?.partCount ?? 1,
    current_part_start_index: part?.start ?? 0,
    current_part_end_index: part?.end ?? 0,
    question_started_at: iso(startedAt),
    question_ends_at: iso(endsAt),
    phase_started_at: iso(startedAt),
    phase_ends_at: iso(endsAt),
    paused_at: null,
    pause_remaining_ms: null,
  })

  const media = question.media ? { ...question.media } : null
  delete media?.publicUrl

  pendingChanges.push({
    kind: "broadcast",
    topic: `quiz-question:${session.id}`,
    event: "question",
    payload: {
      sessionId: session.id,
      revision: session.phase_revision,
      startedAt: session.question_started_at,
      endsAt: session.question_ends_at,
      updatedAt: session.updated_at,
      partIndex: session.part_index,
      partCount: session.part_count,
      partStart: session.current_part_start_index,
      partEnd: session.current_part_end_index,
      sectionTitle: part?.title ?? null,
      question: {
        id: question.id,
        sectionId: question.section_id,
        position: question.position,
        prompt: question.prompt,
        promptI18n: question.prompt_i18n ?? {},
        durationSeconds: question.duration_seconds,
        points: question.points,
        media,
        options: question.options.map((option) => ({
          id: option.id,
          text: option.text,
          textI18n: option.text_i18n ?? {},
        })),
      },
    },
  })
}

function beginAnswerTransition(session: MockSession) {
  if (session.phase !== "question_active") return
  const now = Date.now()
  updateSession(session, {
    phase: "answer_transition",
    question_ends_at: iso(now),
    phase_started_at: iso(now),
    phase_ends_at: iso(now + timed(2000)),
    paused_at: null,
    pause_remaining_ms: null,
  })
}

function insertAnswer(
  session: MockSession,
  player: MockPlayer,
  question: GameQuestionRow,
  optionId: string,
  partIndex: number,
) {
  const isCorrect = optionId === question.correct_option_id
  const answer = {
    id: uuid(),
    session_id: session.id,
    question_id: question.id,
    player_id: player.id,
    option_id: optionId,
    is_correct: isCorrect,
    awarded_points: isCorrect ? (question.points ?? 1) : 0,
    part_index: partIndex,
    submitted_at: nowIso(),
  }
  db.answers.push(answer)
  return answer
}

function hasAnswered(player: MockPlayer, question: GameQuestionRow) {
  return db.answers.some(
    (answer) =>
      answer.player_id === player.id && answer.question_id === question.id,
  )
}

/** Seeded players answer when the question closes, about 60% of them right. */
function answerForBots(
  session: MockSession,
  question: GameQuestionRow,
  partIndex: number,
) {
  for (const player of playersOf(session)) {
    if (player.role !== "player" || !player.is_bot || !player.is_connected) {
      continue
    }
    if (hasAnswered(player, question)) continue

    const roll = hashString(`${player.id}:${question.id}`)
    const wrong = question.options.filter(
      (option) => option.id !== question.correct_option_id,
    )
    // Games start only for finished quizzes, so the right answer is set.
    const optionId =
      (roll % 10 < 6 || !wrong.length) && question.correct_option_id
        ? question.correct_option_id
        : wrong[roll % wrong.length].id
    insertAnswer(session, player, question, optionId, partIndex)
  }
}

function awardPoints(session: MockSession, question: GameQuestionRow) {
  for (const answer of db.answers) {
    if (
      answer.session_id !== session.id ||
      answer.question_id !== question.id ||
      !answer.awarded_points
    ) {
      continue
    }
    const player = db.players.find((entry) => entry.id === answer.player_id)
    if (!player) continue
    player.score += answer.awarded_points
    emitRow("session_players", "UPDATE", player)
  }
}

function beginVisibleAnswerReveal(session: MockSession) {
  if (session.phase !== "answer_transition") return
  const game = gameOf(session)
  const question = orderedQuestions(game)[session.current_question_index]
  if (question) {
    answerForBots(session, question, session.part_index)
    awardPoints(session, question)
  }

  const now = Date.now()
  const revealMs = (game.default_answer_reveal_seconds ?? 5) * 1000
  updateSession(session, {
    phase: "answer_reveal",
    question_ends_at: iso(now),
    phase_started_at: iso(now),
    phase_ends_at: game.manual_question_advance
      ? null
      : iso(now + timed(revealMs)),
    paused_at: null,
    pause_remaining_ms: null,
  })
}

function beginRoundSummary(session: MockSession) {
  const now = Date.now()
  updateSession(session, {
    phase: "round_summary",
    question_started_at: null,
    question_ends_at: null,
    phase_started_at: iso(now),
    phase_ends_at: iso(now + timed(4000)),
    paused_at: null,
    pause_remaining_ms: null,
  })
}

function beginRoundLeaderboard(session: MockSession) {
  const game = gameOf(session)
  const fallbackSeconds = game.default_section_intermission_seconds ?? 10
  const next = partitions(game).find(
    (part) => part.partIndex === session.part_index + 1,
  )
  let seconds: number | null = fallbackSeconds
  if (next?.intermissionMode === "manual") seconds = null
  if (next?.intermissionMode === "timer") {
    seconds = next.intermissionSeconds ?? fallbackSeconds
  }

  const now = Date.now()
  updateSession(session, {
    phase: "round_leaderboard",
    question_started_at: null,
    question_ends_at: null,
    phase_started_at: iso(now),
    phase_ends_at: seconds == null ? null : iso(now + timed(seconds * 1000)),
    paused_at: null,
    pause_remaining_ms: null,
  })
}

function finishSession(session: MockSession) {
  const now = nowIso()
  updateSession(session, {
    phase: "finished",
    question_started_at: null,
    question_ends_at: null,
    phase_started_at: now,
    phase_ends_at: null,
    paused_at: null,
    pause_remaining_ms: null,
    finished_at: session.finished_at ?? now,
  })
}

/** The step after a reveal, a summary or a leaderboard. */
function stepForward(session: MockSession) {
  const questionCount = gameOf(session).questions.length
  const isLast = session.current_question_index + 1 >= questionCount

  if (session.phase === "answer_reveal") {
    if (isLast) finishSession(session)
    else if (session.current_question_index >= session.current_part_end_index) {
      beginRoundSummary(session)
    } else beginQuestion(session, session.current_question_index + 1)
    return
  }

  if (session.phase === "round_summary") {
    if (isLast) finishSession(session)
    else beginRoundLeaderboard(session)
    return
  }

  if (session.phase === "round_leaderboard") {
    if (isLast) finishSession(session)
    else beginQuestion(session, session.current_question_index + 1)
  }
}

function syncSession(session: MockSession) {
  for (let step = 0; step < 50; step += 1) {
    if (
      session.phase === "finished" ||
      session.paused_at ||
      !session.phase_ends_at ||
      Date.parse(session.phase_ends_at) > Date.now()
    ) {
      return session
    }

    if (session.phase === "question_active") beginAnswerTransition(session)
    else if (session.phase === "answer_transition") {
      beginVisibleAnswerReveal(session)
    } else stepForward(session)
  }
  return session
}

function isDue(session: MockSession) {
  return (
    session.phase !== "finished" &&
    !session.paused_at &&
    session.phase_ends_at != null &&
    Date.parse(session.phase_ends_at) <= Date.now()
  )
}

/** A read that may have to move an overdue session on first. */
function syncedSession(session: MockSession) {
  if (isDue(session)) transaction(() => syncSession(session))
  return session
}

// ---------------------------------------------------------------------------
// Snapshot (get_session_snapshot, with the role-based redaction)

function canReadSession(session: MockSession, user: MockUser) {
  return (
    !session.deleted_at &&
    (session.created_by === user.id ||
      playersOf(session).some((player) => player.auth_user_id === user.id))
  )
}

function avatarFields(player: MockPlayer) {
  return {
    avatarAssetId: player.avatar_asset_id,
    avatarAssetPath: avatarAsset(player)?.object_path ?? null,
  }
}

function leaderboardOf(session: MockSession) {
  return playersOf(session)
    .filter((player) => player.role === "player")
    .sort((a, b) => b.score - a.score || byJoined(a, b))
    .map((player, index) => ({
      playerId: player.id,
      displayName: player.display_name,
      avatarKey: player.avatar_key,
      ...avatarFields(player),
      score: player.score,
      rank: index + 1,
    }))
}

function roundSummaryOf(session: MockSession) {
  // The current question counts once its answer is shown, as on the server.
  const questions = orderedQuestions(gameOf(session))
  const through = revealedThrough(session, questions.length)
  const revealed = new Set(
    questions.filter((q) => q.position <= through).map((q) => q.id),
  )
  return playersOf(session)
    .filter((player) => player.role === "player")
    .map((player) => ({
      player,
      pointsGained: db.answers
        .filter(
          (answer) =>
            answer.player_id === player.id &&
            answer.session_id === session.id &&
            answer.part_index === session.part_index &&
            revealed.has(answer.question_id),
        )
        .reduce((sum, answer) => sum + answer.awarded_points, 0),
    }))
    .sort(
      (a, b) => b.pointsGained - a.pointsGained || byJoined(a.player, b.player),
    )
    .map(({ player, pointsGained }, index) => ({
      playerId: player.id,
      displayName: player.display_name,
      avatarKey: player.avatar_key,
      ...avatarFields(player),
      pointsGained,
      rank: index + 1,
      totalScore: player.score,
    }))
}

function liveQuestion(
  question: GameQuestionRow,
  fields: {
    correct: boolean
    media: boolean
    reveal: boolean
  },
) {
  return {
    id: question.id,
    sectionId: question.section_id,
    position: question.position,
    prompt: question.prompt,
    promptI18n: question.prompt_i18n ?? {},
    durationSeconds: question.duration_seconds,
    points: question.points,
    correctOptionId: fields.correct ? question.correct_option_id : null,
    media: fields.media ? question.media : null,
    revealMedia: fields.reveal ? question.reveal_media : null,
    revealText: fields.reveal ? question.reveal_text : null,
    revealTextI18n: fields.reveal ? (question.reveal_text_i18n ?? {}) : {},
    options: question.options.map((option) => ({
      id: option.id,
      text: option.text,
      textI18n: option.text_i18n ?? {},
    })),
  }
}

function buildSnapshot(session: MockSession, user: MockUser) {
  const game = gameOf(session)
  const questions = orderedQuestions(game)
  const sections = orderedSections(game)
  const viewer = viewerPlayer(session, user)
  const viewerRole =
    viewer?.role ?? (session.created_by === user.id ? "host" : null)
  const isHost = viewerRole === "host"
  const phase = session.phase
  const question = questions[session.current_question_index] ?? null
  const part =
    partitions(game).find((entry) => entry.partIndex === session.part_index) ??
    null

  let currentQuestion: ReturnType<typeof liveQuestion> | null = null
  if (question && phase === "question_active") {
    currentQuestion = liveQuestion(question, {
      correct: false,
      media: true,
      reveal: false,
    })
  } else if (question && phase === "answer_reveal") {
    currentQuestion = liveQuestion(question, {
      correct: true,
      media: false,
      reveal: isHost,
    })
  } else if (question && phase === "answer_transition" && isHost) {
    currentQuestion = liveQuestion(question, {
      correct: false,
      media: true,
      reveal: true,
    })
  }

  const answer =
    viewer && question
      ? (db.answers.find(
          (entry) =>
            entry.player_id === viewer.id && entry.question_id === question.id,
        ) ?? null)
      : null
  const hideResult =
    phase === "question_active" || phase === "answer_transition"

  return clone({
    session: {
      id: session.id,
      gameId: session.game_id,
      inviteCode: session.invite_code,
      title: session.title,
      hostPlayerId: session.host_player_id,
      phase,
      phaseRevision: session.phase_revision,
      currentQuestionIndex: session.current_question_index,
      questionStartedAt: session.question_started_at,
      questionEndsAt: session.question_ends_at,
      phaseStartedAt: session.phase_started_at,
      phaseEndsAt: session.phase_ends_at,
      partIndex: session.part_index,
      partCount: session.part_count,
      currentPartStartIndex: session.current_part_start_index,
      currentPartEndIndex: session.current_part_end_index,
      currentSectionId: part?.sectionId ?? null,
      currentSectionTitle: part?.title ?? null,
      sectionIndex: session.part_index,
      sectionCount: session.part_count,
      currentSectionStartIndex: session.current_part_start_index,
      currentSectionEndIndex: session.current_part_end_index,
      isPaused: session.paused_at != null,
      pausedAt: session.paused_at,
      finishedAt: session.finished_at,
      createdAt: session.created_at,
      updatedAt: session.updated_at,
    },
    game: {
      id: game.id,
      title: game.title,
      titleI18n: game.title_i18n ?? {},
      primaryLocale: game.primary_locale ?? "en",
      questionCount: questions.length,
      sectionCount: sections.length,
      sections: sections.map((section) => ({
        id: section.id,
        position: section.position,
        title: section.title,
        titleI18n: section.title_i18n ?? {},
        questionIds: questions
          .filter((entry) => entry.section_id === section.id)
          .map((entry) => entry.id),
      })),
    },
    players: playersOf(session)
      .sort(
        (a, b) =>
          (a.role === b.role ? 0 : a.role === "host" ? -1 : 1) ||
          b.score - a.score ||
          byJoined(a, b),
      )
      .map((player) => ({
        id: player.id,
        sessionId: player.session_id,
        displayName: player.display_name,
        avatarKey: player.avatar_key,
        role: player.role,
        joinedAt: player.joined_at,
        lastSeenAt: player.is_bot ? nowIso() : player.last_seen_at,
        isConnected: isPlayerConnected(player),
        score: player.score,
        ...avatarFields(player),
      })),
    leaderboard: leaderboardOf(session),
    roundSummary: roundSummaryOf(session),
    currentQuestion,
    currentPlayerId: viewer?.id ?? null,
    viewerRole,
    submittedOptionId: answer?.option_id ?? null,
    submittedIsCorrect: hideResult ? null : (answer?.is_correct ?? null),
    submittedPoints: hideResult ? null : (answer?.awarded_points ?? null),
  })
}

// ---------------------------------------------------------------------------
// Library, history and quiz editing

function gameStatusRow(game: MockGame): GameStatusRow {
  const active = db.sessions
    .filter(
      (session) => session.game_id === game.id && session.phase !== "finished",
    )
    .sort(
      (a, b) =>
        b.updated_at.localeCompare(a.updated_at) ||
        b.created_at.localeCompare(a.created_at),
    )[0]
  const host = active
    ? db.players.find((player) => player.id === active.host_player_id)
    : null

  return {
    game_id: game.id,
    cover_key: game.cover_key,
    title: game.title,
    updated_at: game.updated_at,
    question_count: game.questions.length,
    active_session_id: active?.id ?? null,
    active_invite_code: active?.invite_code ?? null,
    active_phase: active?.phase ?? null,
    active_player_count: active
      ? playersOf(active).filter((player) => player.role === "player").length
      : 0,
    active_host_connected: host ? isPlayerConnected(host) : false,
    active_session_updated_at: active?.updated_at ?? null,
    is_ready: isGameReady(game),
  }
}

function pastSessionRows(user: MockUser): PastSessionRow[] {
  const ownedGames = new Map(
    db.games
      .filter((game) => game.owner_id === user.id)
      .map((game) => [game.id, game]),
  )
  const activeIds = new Set(
    [...ownedGames.values()]
      .map((game) => gameStatusRow(game).active_session_id)
      .filter(Boolean),
  )
  const finishedAt = (session: MockSession) =>
    session.finished_at ?? session.updated_at

  return db.sessions
    .filter(
      (session) =>
        ownedGames.has(session.game_id) &&
        !session.deleted_at &&
        !activeIds.has(session.id),
    )
    .sort((a, b) => finishedAt(b).localeCompare(finishedAt(a)))
    .map((session) => {
      const game = ownedGames.get(session.game_id)!
      const winner = leaderboardOf(session)[0]
      return {
        session_id: session.id,
        game_id: session.game_id,
        title: session.title,
        primary_locale: game.primary_locale ?? "en",
        title_i18n: game.title_i18n,
        invite_code: session.invite_code,
        phase: session.phase,
        finished_at: finishedAt(session),
        player_count: playersOf(session).filter(
          (player) => player.role === "player",
        ).length,
        winner_name: winner?.displayName ?? null,
        top_score: winner?.score ?? null,
      }
    })
}

interface SavedQuestion {
  id: string
  prompt?: string
  promptI18n?: GameQuestionRow["prompt_i18n"]
  durationSeconds?: number
  points?: number
  correctOptionId?: string | null
  media?: GameQuestionRow["media"]
  revealMedia?: GameQuestionRow["reveal_media"]
  revealText?: string | null
  revealTextI18n?: GameQuestionRow["reveal_text_i18n"]
  options?: Array<{
    id: string
    text?: string
    textI18n?: GameQuestionRow["prompt_i18n"]
  }>
}

interface SavedGame {
  title?: string
  coverKey?: string | null
  primaryLocale?: string
  titleI18n?: MockGame["title_i18n"]
  defaultQuestionPoints?: number
  defaultSectionIntermissionSeconds?: number
  defaultAnswerRevealSeconds?: number
  manualQuestionAdvance?: boolean
  sections?: Array<{
    id: string
    title: string
    titleI18n?: MockGame["title_i18n"]
    intermissionMode?: "inherit" | "timer" | "manual"
    intermissionSeconds?: number | null
    questions?: SavedQuestion[]
  }>
}

function hasLiveGame(game: MockGame) {
  return db.sessions.some(
    (session) => session.game_id === game.id && session.phase !== "finished",
  )
}

/** private.game_is_ready: every question complete, so a game can start. */
function isGameReady(game: MockGame) {
  return (
    game.questions.length > 0 &&
    game.questions.every(
      (question) =>
        question.prompt.trim() !== "" &&
        question.correct_option_id != null &&
        question.options.filter((option) => option.text.trim() !== "")
          .length === 4,
    ) &&
    (game.sections ?? []).every(
      (section) => (section.question_ids ?? []).length > 0,
    )
  )
}

function inRange(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max
}

/** public.save_game: stores the quiz finished or not, and creates it. */
function saveGame(params: Params) {
  const user = requirePermanentUser()
  const gameId = params.p_game_id as string | undefined
  if (!gameId) fail("Game id is required")

  const payload = (params.p_game ?? {}) as SavedGame
  const title = String(payload.title ?? "").trim()
  if (!title) fail("Game title is required")

  const baseRevision = (params.p_base_revision as number | null) ?? null
  const editorId = (params.p_editor_id as string | null) ?? null
  let game = findGame(gameId) ?? null

  if (game) {
    if (game.owner_id !== user.id || game.deleted_at) {
      fail("Game not found or not owned by current user")
    }
    const revision = game.revision ?? 0
    if (
      baseRevision !== null &&
      baseRevision !== revision &&
      (editorId === null || game.last_editor_id !== editorId)
    ) {
      throw new MockRpcError(
        "This quiz was changed in another window.",
        "PT409",
      )
    }
    if (hasLiveGame(game)) {
      fail("This quiz is in a live game. End the game before you save changes.")
    }
  } else if ((baseRevision ?? 0) !== 0) {
    fail("Game not found or not owned by current user")
  }

  const defaultQuestionPoints =
    payload.defaultQuestionPoints ?? game?.default_question_points ?? 1
  const defaultSectionIntermissionSeconds =
    payload.defaultSectionIntermissionSeconds ??
    game?.default_section_intermission_seconds ??
    10
  const defaultAnswerRevealSeconds =
    payload.defaultAnswerRevealSeconds ??
    game?.default_answer_reveal_seconds ??
    5
  if (!inRange(defaultQuestionPoints, 1, 10)) {
    fail("Default question points must be between 1 and 10")
  }
  if (!inRange(defaultSectionIntermissionSeconds, 0, 300)) {
    fail("Default section intermission must be between 0 and 300 seconds")
  }
  if (!inRange(defaultAnswerRevealSeconds, 1, 300)) {
    fail("Default answer reveal must be between 1 and 300 seconds")
  }

  const questions: GameQuestionRow[] = []
  const sections = (payload.sections ?? [])
    // A round with no questions is not stored.
    .filter((section) => section.questions?.length)
    .map((section, index) => {
      if (!section.title?.trim()) fail("Section title is required")
      const questionIds = (section.questions ?? []).map((question) => {
        const options = question.options ?? []
        if (options.length !== 4) {
          fail("Each question must include exactly four options")
        }
        const points = question.points ?? defaultQuestionPoints
        if (!inRange(points, 1, 10)) {
          fail("Question points must be between 1 and 10")
        }
        const duration = question.durationSeconds ?? 20
        if (!inRange(duration, 5, 300)) {
          fail("Question time must be between 5 and 300 seconds")
        }
        const correct = question.correctOptionId || null
        questions.push({
          id: question.id,
          section_id: section.id,
          position: questions.length,
          prompt: (question.prompt ?? "").trim(),
          prompt_i18n: question.promptI18n ?? {},
          duration_seconds: duration,
          points,
          correct_option_id: options.some(({ id }) => id === correct)
            ? correct
            : null,
          media: question.media ?? null,
          reveal_media: question.revealMedia ?? null,
          reveal_text: question.revealText?.trim() || null,
          reveal_text_i18n: question.revealTextI18n ?? {},
          options: options.map((option) => ({
            id: option.id,
            text: (option.text ?? "").trim(),
            text_i18n: option.textI18n ?? {},
          })),
        })
        return question.id
      })

      return {
        id: section.id,
        position: index,
        title: section.title.trim(),
        title_i18n: section.titleI18n ?? {},
        intermission_mode: section.intermissionMode ?? "inherit",
        intermission_seconds:
          section.intermissionMode === "timer"
            ? (section.intermissionSeconds ?? null)
            : null,
        question_ids: questionIds,
      }
    })

  if (!game) {
    game = {
      id: gameId,
      title,
      cover_key: null,
      primary_locale: "en",
      title_i18n: {},
      owner_id: user.id,
      default_question_points: 1,
      default_section_intermission_seconds: 10,
      default_answer_reveal_seconds: 5,
      manual_question_advance: false,
      created_at: nowIso(),
      updated_at: nowIso(),
      revision: 0,
      questions: [],
      sections: [],
      deleted_at: null,
    }
    db.games.push(game)
  }

  Object.assign(game, {
    title,
    primary_locale: payload.primaryLocale || game.primary_locale,
    cover_key:
      payload.coverKey === undefined ? game.cover_key : payload.coverKey,
    title_i18n: payload.titleI18n ?? game.title_i18n,
    default_question_points: defaultQuestionPoints,
    default_section_intermission_seconds: defaultSectionIntermissionSeconds,
    default_answer_reveal_seconds: defaultAnswerRevealSeconds,
    manual_question_advance:
      payload.manualQuestionAdvance ?? game.manual_question_advance,
    questions,
    sections,
    revision: (game.revision ?? 0) + 1,
    last_editor_id: editorId,
    updated_at: nowIso(),
  })

  return { id: game.id, revision: game.revision }
}

/** Pages loaded before autosave send the old shape. */
function upsertGame(params: Params) {
  const result = saveGame({
    p_game_id: params.p_game_id ?? uuid(),
    p_game: {
      ...((params.p_questions ?? {}) as SavedGame),
      title: params.p_title,
    },
  })
  return result.id
}

function generateInviteCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  for (;;) {
    const code = Array.from(
      crypto.getRandomValues(new Uint8Array(8)),
      (byte) => alphabet[byte % 32],
    ).join("")
    if (!db.sessions.some((session) => session.invite_code === code)) {
      return code
    }
  }
}

function createLiveSession(params: Params) {
  const user = requirePermanentUser()
  const game = ownedGame(params.p_game_id, user)
  let session =
    db.sessions
      .filter(
        (entry) => entry.game_id === game.id && entry.phase !== "finished",
      )
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0] ?? null
  const reusedExisting = session != null

  if (session) {
    syncSession(session)
  } else {
    if (!isGameReady(game)) {
      fail(
        "This quiz is not finished. Fill in every question before you start a game.",
      )
    }
    const first = partitions(game)[0]
    const now = nowIso()
    session = {
      id: uuid(),
      game_id: game.id,
      invite_code: generateInviteCode(),
      title: game.title,
      created_by: user.id,
      host_player_id: null,
      phase: "lobby",
      phase_revision: 0,
      current_question_index: 0,
      part_index: 0,
      part_count: first?.partCount ?? 1,
      current_part_start_index: first?.start ?? 0,
      current_part_end_index: first?.end ?? 0,
      question_started_at: null,
      question_ends_at: null,
      phase_started_at: now,
      phase_ends_at: null,
      paused_at: null,
      pause_remaining_ms: null,
      finished_at: null,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    }
    db.sessions.push(session)
    emitRow("live_sessions", "INSERT", session)
  }

  let host = viewerPlayer(session, user)
  if (host) {
    Object.assign(host, {
      role: "host",
      is_connected: true,
      last_seen_at: nowIso(),
    })
    emitRow("session_players", "UPDATE", host)
  } else {
    host = {
      id: uuid(),
      session_id: session.id,
      auth_user_id: user.id,
      display_name: "Host",
      avatar_key: "avatar-01",
      avatar_asset_id: null,
      role: "host",
      joined_at: nowIso(),
      last_seen_at: nowIso(),
      is_connected: true,
      is_bot: false,
      score: 0,
    }
    db.players.push(host)
    emitRow("session_players", "INSERT", host)
  }

  if (session.host_player_id !== host.id) {
    updateSession(session, { host_player_id: host.id })
  }

  return {
    sessionId: session.id,
    inviteCode: session.invite_code,
    reusedExisting,
  }
}

function joinOrResume(params: Params) {
  const user = requireUser()
  const displayName = String(params.p_display_name ?? "").trim()
  if (!displayName) fail("Display name is required")
  const avatarKey = params.p_avatar_key ?? "avatar-01"
  if (!isAvatarKey(avatarKey)) fail("Avatar selection is invalid")

  const avatarAssetId = (params.p_avatar_asset_id as string | null) ?? null
  if (
    avatarAssetId &&
    !db.mediaAssets.some(
      (asset) =>
        asset.id === avatarAssetId &&
        asset.owner_id === user.id &&
        asset.bucket_id === "player-avatars" &&
        asset.status === "ready",
    )
  ) {
    fail("Avatar upload is unavailable")
  }

  const code = String(params.p_invite_code ?? "")
    .trim()
    .toUpperCase()
  const session = db.sessions.find(
    (entry) => entry.invite_code === code && !entry.deleted_at,
  )
  if (!session) return null
  syncSession(session)

  const existing = viewerPlayer(session, user)
  if (existing) {
    Object.assign(existing, {
      display_name: displayName,
      avatar_key: avatarKey,
      avatar_asset_id: avatarAssetId,
      is_connected: true,
      last_seen_at: nowIso(),
    })
    emitRow("session_players", "UPDATE", existing)
  } else {
    if (session.phase !== "lobby") {
      fail("New players can only join while the lobby is open")
    }
    const player: MockPlayer = {
      id: uuid(),
      session_id: session.id,
      auth_user_id: user.id,
      display_name: displayName,
      avatar_key: avatarKey,
      avatar_asset_id: avatarAssetId,
      role: "player",
      joined_at: nowIso(),
      last_seen_at: nowIso(),
      is_connected: true,
      is_bot: false,
      score: 0,
    }
    db.players.push(player)
    emitRow("session_players", "INSERT", player)
  }

  return buildSnapshot(session, user)
}

function hostSession(params: Params, action: string) {
  const user = requireUser()
  const session = findSession(params.p_session_id) ?? fail("Session not found")
  syncSession(session)
  if (!isSessionHost(session, user)) fail(`Only the host can ${action}`)
  return session
}

function hostAdvance(params: Params) {
  requirePermanentUser()
  const session = hostSession(params, "advance the game")
  const expected = params.p_expected_phase as SessionPhase | null
  if (expected && session.phase !== expected) return
  if (session.phase === "finished" || session.phase === "answer_transition") {
    return
  }

  if (session.paused_at) {
    updateSession(session, { paused_at: null, pause_remaining_ms: null })
    syncSession(session)
  }

  if (session.phase === "question_active") beginAnswerTransition(session)
  else stepForward(session)
}

function pauseFlow(params: Params) {
  const session = hostSession(params, "pause this session")
  if (
    !["answer_reveal", "round_summary", "round_leaderboard"].includes(
      session.phase,
    )
  ) {
    fail("This phase cannot be paused")
  }
  if (session.paused_at) return

  const endsAt = session.phase_ends_at
    ? Date.parse(session.phase_ends_at)
    : Date.now()
  updateSession(session, {
    paused_at: nowIso(),
    pause_remaining_ms: Math.max(0, endsAt - Date.now()),
    phase_ends_at: null,
  })
}

function resumeFlow(params: Params) {
  const session = hostSession(params, "resume this session")
  if (!session.paused_at) return
  updateSession(session, {
    paused_at: null,
    phase_ends_at: iso(Date.now() + (session.pause_remaining_ms ?? 0)),
    pause_remaining_ms: null,
  })
}

function submitAnswer(params: Params) {
  const user = requireUser()
  const session = findSession(params.p_session_id) ?? fail("Session not found")
  syncSession(session)

  const closed = () => fail("This question is no longer accepting answers")
  if (
    session.phase !== "question_active" ||
    !session.question_started_at ||
    !session.question_ends_at ||
    Date.now() < Date.parse(session.question_started_at) ||
    Date.now() > Date.parse(session.question_ends_at)
  ) {
    closed()
  }

  const player = viewerPlayer(session, user)
  if (!player) fail("Player is not part of this session")
  if (player.role !== "player") fail("The host cannot submit answers")

  const question = orderedQuestions(gameOf(session))[
    session.current_question_index
  ]
  if (!question || question.id !== params.p_question_id) {
    fail("Question is not active for this session")
  }
  const optionId = String(params.p_option_id)
  if (!question.options.some((option) => option.id === optionId)) {
    fail("Selected option does not belong to the active question")
  }
  if (hasAnswered(player, question)) return

  const answer = insertAnswer(
    session,
    player,
    question,
    optionId,
    session.part_index,
  )
  emitRow("answer_submissions", "INSERT", answer)
  Object.assign(player, { is_connected: true, last_seen_at: nowIso() })

  const roster = playersOf(session).filter((entry) => entry.role === "player")
  if (roster.every((entry) => hasAnswered(entry, question))) {
    beginAnswerTransition(session)
  }
}

function updatePresence(params: Params) {
  const user = currentUser()
  const session = findSession(params.p_session_id)
  if (!user || !session) return null

  const player =
    playersOf(session).find(
      (entry) =>
        entry.id === params.p_player_id && entry.auth_user_id === user.id,
    ) ?? viewerPlayer(session, user)
  if (!player) return null

  const isConnected = params.p_is_connected !== false
  const changed = player.is_connected !== isConnected
  Object.assign(player, { is_connected: isConnected, last_seen_at: nowIso() })
  if (changed) emitRow("session_players", "UPDATE", player)
  return player.id
}

function storageUsed(user: MockUser) {
  return db.mediaAssets
    .filter(
      (asset) =>
        asset.owner_id === user.id &&
        asset.bucket_id === "question-media" &&
        asset.status === "ready",
    )
    .reduce((sum, asset) => sum + asset.size_bytes, 0)
}

// Reads run outside a transaction; writes run inside one.
const reads: Record<string, (params: Params) => unknown> = {
  get_server_time: () => Date.now(),

  list_owned_games_with_status: (params) => {
    const user = requirePermanentUser()
    const offset = Number(params.p_offset ?? 0)
    return db.games
      .filter((game) => game.owner_id === user.id && !game.deleted_at)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .slice(offset, offset + Number(params.p_limit ?? 50))
      .map(gameStatusRow)
  },

  get_owned_game_status: (params) => {
    const user = requirePermanentUser()
    const game = findGame(params.p_game_id)
    return game && game.owner_id === user.id ? [gameStatusRow(game)] : []
  },

  list_past_sessions: (params) => {
    const user = requirePermanentUser()
    const offset = Number(params.p_offset ?? 0)
    return pastSessionRows(user).slice(
      offset,
      offset + Number(params.p_limit ?? 25),
    )
  },

  get_my_entitlements: () => {
    const user = requireUser()
    return {
      planKey: "free",
      maxActiveRoomsPerAccount: 3,
      maxPlayersPerRoom: 50,
      maxStorageBytes: MAX_STORAGE_BYTES,
      usedStorageBytes: storageUsed(user),
    }
  },

  get_invite_session_summary: (params) => {
    requireUser()
    const code = String(params.p_invite_code ?? "")
      .trim()
      .toUpperCase()
    const session = db.sessions.find(
      (entry) => entry.invite_code === code && !entry.deleted_at,
    )
    if (!session) return null
    syncedSession(session)
    return {
      sessionId: session.id,
      title: session.title,
      inviteCode: session.invite_code,
      phase: session.phase,
      isJoinable: session.phase === "lobby",
      createdAt: session.created_at,
      updatedAt: session.updated_at,
    }
  },

  get_session_snapshot: (params) => {
    const user = requireUser()
    const session =
      findSession(params.p_session_id) ?? fail("Session not found")
    if (!canReadSession(session, user)) {
      fail("Session not found or access denied")
    }
    syncedSession(session)
    return buildSnapshot(session, user)
  },
}

const writes: Record<string, (params: Params) => unknown> = {
  save_game: saveGame,
  upsert_game_with_questions: upsertGame,

  set_game_answer_reveal_settings: (params) => {
    const game = ownedGame(params.p_game_id, requirePermanentUser())
    game.default_answer_reveal_seconds = Number(params.p_seconds)
    game.manual_question_advance = Boolean(params.p_manual_question_advance)
  },

  set_game_primary_locale: (params) => {
    const game = ownedGame(params.p_game_id, requirePermanentUser())
    game.primary_locale = String(params.p_locale)
  },

  move_game_to_trash: (params) => {
    const game = ownedGame(params.p_game_id, requirePermanentUser())
    game.deleted_at = nowIso()
    return { trashed: true }
  },

  restore_game_from_trash: (params) => {
    const user = requirePermanentUser()
    const game = findGame(params.p_game_id)
    if (!game || game.owner_id !== user.id || !game.deleted_at) {
      fail("Trashed game not found or not owned by current user")
    }
    game.deleted_at = null
    return { restored: true }
  },

  cancel_session: (params) => {
    const user = requirePermanentUser()
    const session = findSession(params.p_session_id)
    if (!session || findGame(session.game_id)?.owner_id !== user.id) {
      fail("Session not found or not owned by current user")
    }
    if (session.phase !== "finished") finishSession(session)
    session.deleted_at = session.deleted_at ?? nowIso()
    return true
  },

  schedule_media_deletion: (params) => {
    const user = requirePermanentUser()
    const paths = new Set((params.p_paths as string[] | undefined) ?? [])
    for (const asset of db.mediaAssets) {
      if (asset.owner_id === user.id && paths.has(asset.object_path)) {
        asset.status = "deleting"
      }
    }
  },

  create_live_session: createLiveSession,
  join_or_resume_session: joinOrResume,

  start_gameplay: (params) => {
    const session = hostSession(params, "start gameplay")
    if (session.phase !== "lobby") fail("This session has already started")
    if (!gameOf(session).questions.length) {
      fail("A session cannot start without at least one question")
    }
    beginQuestion(session, 0)
  },

  host_advance_session_phase: hostAdvance,
  pause_session_flow: pauseFlow,
  resume_session_flow: resumeFlow,
  submit_answer: submitAnswer,
  update_session_presence: updatePresence,
}

export function runRpc(name: string, params: Params = {}) {
  const read = reads[name]
  if (read) return read(params)

  const write = writes[name]
  if (write) return transaction(() => write(params))

  fail(`Could not find the function public.${name} in the mock backend`)
}

// ---------------------------------------------------------------------------
// Table reads (RLS: a user only ever sees their own rows)

export function tableRows(table: string): Array<Record<string, unknown>> {
  const user = currentUser()
  if (!user) return []

  let rows: object[] | null = null
  if (table === "games_with_questions") {
    rows = db.games.filter((game) => game.owner_id === user.id)
  }
  if (table === "media_assets") {
    rows = db.mediaAssets
      .filter((asset) => asset.owner_id === user.id)
      .map((asset) => ({ ...asset, data_url: undefined }))
  }
  if (rows) return clone(rows) as Array<Record<string, unknown>>

  throw new MockRpcError(`relation "public.${table}" is not mocked`, "42P01")
}

// ---------------------------------------------------------------------------
// Media and Edge Functions

// Large uploads live only for this page load. Small ones persist as data URLs.
const objectUrls = new Map<string, string>()

export function resolveMediaUrl(path: string) {
  return (
    objectUrls.get(path) ??
    db.mediaAssets.find((asset) => asset.object_path === path)?.data_url ??
    mockImageUrl(path) ??
    missingImageUrl(path)
  )
}

function readAsDataUrl(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

async function storeUpload(
  file: File,
  bucket: MockMediaAsset["bucket_id"],
  owner: MockUser,
) {
  const safeName = file.name.replace(/[^\w.-]+/g, "-")
  const path = `mock/uploads/${uuid()}/${safeName}`
  const inline = file.size <= INLINE_UPLOAD_LIMIT_BYTES
  const dataUrl = inline ? await readAsDataUrl(file) : null
  if (!inline) objectUrls.set(path, URL.createObjectURL(file))

  const asset: MockMediaAsset = {
    id: uuid(),
    owner_id: owner.id,
    bucket_id: bucket,
    object_path: path,
    status: "ready",
    size_bytes: file.size,
    created_at: nowIso(),
    data_url: dataUrl,
  }
  transaction(() => db.mediaAssets.push(asset))
  return asset
}

function mediaKindOf(file: File): MediaKind {
  if (file.type.startsWith("video/")) return "video"
  if (file.type.startsWith("audio/")) return "audio"
  return "image"
}

const functions: Record<string, (body: unknown) => Promise<unknown>> = {
  "media-url": async (body) => {
    const { paths = [] } = (body ?? {}) as { paths?: string[] }
    const expiresAt = Math.floor(Date.now() / 1000) + 2 * 60 * 60
    return {
      urls: Object.fromEntries(
        paths.map((path) => [path, { url: resolveMediaUrl(path), expiresAt }]),
      ),
    }
  },

  "upload-question-media": async (body) => {
    const user = requirePermanentUser()
    const form = body as FormData
    const file = form.get("file")
    if (!(file instanceof File)) fail("No file in the upload")
    if (storageUsed(user) + file.size > MAX_STORAGE_BYTES) {
      fail("Storage quota reached")
    }

    const asset = await storeUpload(file, "question-media", user)
    const width = Number(form.get("width")) || undefined
    const height = Number(form.get("height")) || undefined
    return {
      assetId: asset.id,
      path: asset.object_path,
      kind: mediaKindOf(file),
      ...(width && height ? { width, height } : {}),
    }
  },

  "upload-avatar": async (body) => {
    const user = requireUser()
    const file = (body as FormData).get("avatar")
    if (!(file instanceof File)) fail("No avatar in the upload")
    const asset = await storeUpload(file, "player-avatars", user)
    return { id: asset.id, objectPath: asset.object_path }
  },
}

export async function runFunction(name: string, body: unknown) {
  const handler =
    functions[name] ?? (() => fail(`Edge Function ${name} is not mocked`))
  return handler(body)
}

// ---------------------------------------------------------------------------
// Studio staging, used by the mock panel

export interface StudioStage {
  phase: SessionPhase
  questionIndex: number
  /** What the seeded "You" player answered on the current question. */
  answer: "none" | "correct" | "wrong"
  paused: boolean
}

export function studioQuestions() {
  const game = findGame(MOCK_IDS.studioGame)
  return game ? orderedQuestions(game) : []
}

export function stageStudio(stage: StudioStage) {
  transaction(() => {
    const session =
      findSession(MOCK_IDS.studioSession) ?? fail("Studio session is missing")
    const game = gameOf(session)
    const questions = orderedQuestions(game)
    const lastIndex = questions.length - 1
    const you = playersOf(session).find(
      (player) => player.auth_user_id === MOCK_IDS.playerUser,
    )

    let index = Math.min(Math.max(stage.questionIndex, 0), lastIndex)
    if (
      stage.phase === "round_summary" ||
      stage.phase === "round_leaderboard"
    ) {
      index = partFor(game, index)?.end ?? index
    }
    if (stage.phase === "finished") index = lastIndex
    if (stage.phase === "lobby") index = 0

    db.answers = db.answers.filter((answer) => answer.session_id !== session.id)
    for (const player of playersOf(session)) player.score = 0

    const pickFor = (
      question: GameQuestionRow,
      choice: StudioStage["answer"],
    ) =>
      choice === "correct"
        ? question.correct_option_id
        : choice === "wrong"
          ? question.options.find(
              (option) => option.id !== question.correct_option_id,
            )?.id
          : undefined

    // Earlier questions are played out, so scores and summaries have data.
    // The current question is scored too once its answer is revealed.
    const isOpen =
      stage.phase === "question_active" || stage.phase === "answer_transition"
    const playedThrough =
      stage.phase === "lobby" ? -1 : isOpen ? index - 1 : index
    const lastAnswered = stage.phase === "lobby" ? -1 : index

    for (let position = 0; position <= lastAnswered; position += 1) {
      const question = questions[position]
      const partIndex = partFor(game, position)?.partIndex ?? 0
      const choice =
        position === index
          ? stage.answer
          : position % 3 === 2
            ? "wrong"
            : "correct"
      const optionId = you ? pickFor(question, choice) : undefined
      if (you && optionId) {
        insertAnswer(session, you, question, optionId, partIndex)
      }
      if (position <= playedThrough) {
        answerForBots(session, question, partIndex)
      }
    }

    for (const answer of db.answers) {
      if (answer.session_id !== session.id) continue
      const position = questions.findIndex((q) => q.id === answer.question_id)
      if (position > playedThrough) continue
      const player = db.players.find((entry) => entry.id === answer.player_id)
      if (player) player.score += answer.awarded_points
    }
    for (const player of playersOf(session)) {
      emitRow("session_players", "UPDATE", player)
    }

    const part = partFor(game, index) ?? partitions(game)[0]
    const now = Date.now()
    updateSession(session, {
      current_question_index: index,
      part_index: part?.partIndex ?? 0,
      part_count: part?.partCount ?? 1,
      current_part_start_index: part?.start ?? 0,
      current_part_end_index: part?.end ?? 0,
      finished_at: null,
      paused_at: null,
      pause_remaining_ms: null,
    })

    if (stage.phase === "lobby") {
      updateSession(session, {
        phase: "lobby",
        question_started_at: null,
        question_ends_at: null,
        phase_started_at: iso(now),
        phase_ends_at: null,
      })
      return
    }

    if (stage.phase === "finished") {
      finishSession(session)
      return
    }

    beginQuestion(session, index)
    if (stage.phase === "question_active") return

    beginAnswerTransition(session)
    if (stage.phase === "answer_transition") return

    // The reveal's own scoring already ran above, so set the phase directly.
    const revealMs = (game.default_answer_reveal_seconds ?? 5) * 1000
    updateSession(session, {
      phase: "answer_reveal",
      phase_started_at: iso(now),
      phase_ends_at: game.manual_question_advance
        ? null
        : iso(now + timed(revealMs)),
    })

    if (stage.phase === "round_summary") beginRoundSummary(session)
    if (stage.phase === "round_leaderboard") beginRoundLeaderboard(session)

    if (stage.paused) {
      const endsAt = session.phase_ends_at
        ? Date.parse(session.phase_ends_at)
        : now
      updateSession(session, {
        paused_at: iso(now),
        pause_remaining_ms: Math.max(0, endsAt - now),
        phase_ends_at: null,
      })
    }
  })
}
