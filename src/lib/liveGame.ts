// The live game rules: a port of the Postgres phase machine (begin_*,
// finish_session, sync_live_session_phase), the session RPCs and
// get_session_snapshot. The LiveSession Durable Object in workers/api runs
// games with it. Every function works on plain rows in memory, so the caller
// decides how they are stored.
//
// This file has no imports: the Worker compiles it without the app's `@/`
// alias. src/lib/liveGame.test.ts checks that the snapshot still matches
// SessionSnapshot in src/types/domain.ts.

export type LivePhase =
  | "lobby"
  | "question_active"
  | "answer_transition"
  | "answer_reveal"
  | "round_summary"
  | "round_leaderboard"
  | "finished"

export type LiveLocale = "en" | "ru" | "be" | "pl"
export type LiveAvatarKey = (typeof AVATAR_KEYS)[number]

type I18nMap = Record<string, { text: string; source_hash: string } | null>
type Media = {
  kind: "image" | "video" | "audio"
  path: string
  publicUrl?: string
  width?: number
  height?: number
}

export interface LiveQuestion {
  id: string
  section_id: string
  position: number
  prompt: string
  prompt_i18n?: I18nMap | null
  duration_seconds: number
  points: number
  correct_option_id: string | null
  media: Media | null
  reveal_media: Media | null
  reveal_text: string | null
  reveal_text_i18n?: I18nMap | null
  options: Array<{ id: string; text: string; text_i18n?: I18nMap | null }>
}

export interface LiveSection {
  id: string
  position: number
  title: string
  title_i18n?: I18nMap | null
  intermission_mode?: "inherit" | "timer" | "manual" | null
  intermission_seconds?: number | null
}

export interface LiveGame {
  id: string
  owner_id: string
  title: string
  title_i18n?: I18nMap | null
  primary_locale?: LiveLocale | null
  default_answer_reveal_seconds?: number | null
  default_section_intermission_seconds?: number | null
  manual_question_advance?: boolean | null
  questions: LiveQuestion[]
  sections?: LiveSection[]
}

/** The live_sessions row, column for column. */
export interface LiveSessionRow {
  id: string
  game_id: string
  title: string
  invite_code: string
  host_player_id: string | null
  phase: LivePhase
  phase_revision: number
  current_question_index: number
  part_index: number
  part_count: number
  current_part_start_index: number
  current_part_end_index: number
  question_started_at: string | null
  question_ends_at: string | null
  phase_started_at: string
  phase_ends_at: string | null
  paused_at: string | null
  pause_remaining_ms: number | null
  finished_at: string | null
  deleted_at: string | null
  created_by: string
  created_at: string
  updated_at: string
}

export interface LivePlayer {
  id: string
  session_id: string
  auth_user_id: string | null
  display_name: string
  role: "host" | "player"
  is_connected: boolean
  joined_at: string
  last_seen_at: string
  score: number
  avatar_key: LiveAvatarKey
  avatar_asset_id: string | null
  /** object_path of the ready avatar asset, resolved when the player joins. */
  avatar_asset_path: string | null
}

export interface LiveAnswer {
  id: string
  session_id: string
  question_id: string
  player_id: string
  option_id: string
  submitted_at: string
  is_correct: boolean
  awarded_points: number
  part_index: number
}

export interface LiveState {
  session: LiveSessionRow
  game: LiveGame
  players: LivePlayer[]
  answers: LiveAnswer[]
}

export interface LiveViewer {
  id: string
  isAnonymous: boolean
}

export interface LiveClock {
  now: number
  /** Stretches every timer. The mock backend's "long timers" setting uses it. */
  timed?: (ms: number) => number
}

export const LIVE_TIMING = {
  questionPreparationMs: 500,
  answerTransitionMs: 2000,
  roundSummaryMs: 4000,
  defaultRevealSeconds: 5,
  defaultIntermissionSeconds: 10,
} as const

export const AVATAR_KEYS = [
  "avatar-01",
  "avatar-02",
  "avatar-03",
  "avatar-04",
  "avatar-05",
  "avatar-06",
] as const

export const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
export const MAX_DISPLAY_NAME_LENGTH = 32

export class LiveGameError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = "LiveGameError"
  }
}

const iso = (ms: number) => new Date(ms).toISOString()
const timed = (clock: LiveClock, ms: number) => clock.timed?.(ms) ?? ms

// ---------------------------------------------------------------- lookups

export function orderedQuestions(game: LiveGame) {
  return [...game.questions].sort((a, b) => a.position - b.position)
}

function orderedSections(game: LiveGame) {
  return [...(game.sections ?? [])].sort(
    (a, b) => a.position - b.position || a.id.localeCompare(b.id),
  )
}

export interface LivePart {
  sectionId: string
  title: string
  partIndex: number
  start: number
  end: number
  partCount: number
  intermissionMode: "inherit" | "timer" | "manual"
  intermissionSeconds: number | null
}

/** build_game_section_partitions: one part per section that has questions. */
export function partitions(game: LiveGame): LivePart[] {
  const counted = orderedSections(game)
    .map((section) => ({
      section,
      count: game.questions.filter((q) => q.section_id === section.id).length,
    }))
    .filter((entry) => entry.count > 0)

  let start = 0
  return counted.map(({ section, count }, partIndex) => {
    const part: LivePart = {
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

export function partFor(game: LiveGame, questionIndex: number) {
  return (
    partitions(game).find(
      (part) => questionIndex >= part.start && questionIndex <= part.end,
    ) ?? null
  )
}

const byJoined = (a: LivePlayer, b: LivePlayer) =>
  a.joined_at.localeCompare(b.joined_at)

/** The viewer's own row: their earliest, as the RPCs pick it. */
export function viewerPlayer(state: LiveState, userId: string) {
  return (
    state.players
      .filter((player) => player.auth_user_id === userId)
      .sort(byJoined)[0] ?? null
  )
}

export function isSessionHost(state: LiveState, userId: string) {
  const host = state.players.find(
    (player) => player.id === state.session.host_player_id,
  )
  return !!host && host.auth_user_id === userId
}

export function canReadSession(state: LiveState, userId: string) {
  return (
    !state.session.deleted_at &&
    (state.session.created_by === userId ||
      state.players.some((player) => player.auth_user_id === userId))
  )
}

function currentQuestion(state: LiveState) {
  return (
    orderedQuestions(state.game)[state.session.current_question_index] ?? null
  )
}

function hasAnswered(state: LiveState, playerId: string, questionId: string) {
  return state.answers.some(
    (answer) =>
      answer.player_id === playerId && answer.question_id === questionId,
  )
}

// ---------------------------------------------------------- phase machine

// live_sessions bumps phase_revision when one of these changes.
const REVISION_COLUMNS = [
  "phase",
  "paused_at",
  "phase_ends_at",
  "current_question_index",
] as const

function update(
  state: LiveState,
  clock: LiveClock,
  patch: Partial<LiveSessionRow>,
) {
  const session = state.session
  const bumps = REVISION_COLUMNS.some(
    (column) => column in patch && patch[column] !== session[column],
  )
  Object.assign(session, patch, { updated_at: iso(clock.now) })
  if (bumps) session.phase_revision += 1
}

export function newSession(input: {
  id: string
  game: LiveGame
  inviteCode: string
  createdBy: string
  now: number
}): LiveSessionRow {
  const first = partitions(input.game)[0]
  const now = iso(input.now)
  return {
    id: input.id,
    game_id: input.game.id,
    title: input.game.title,
    invite_code: input.inviteCode,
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
    deleted_at: null,
    created_by: input.createdBy,
    created_at: now,
    updated_at: now,
  }
}

export function beginQuestion(
  state: LiveState,
  questionIndex: number,
  clock: LiveClock,
) {
  const question = orderedQuestions(state.game)[questionIndex]
  if (!question) {
    throw new LiveGameError(
      409,
      "question_unavailable",
      `Question ${questionIndex} is not available for this session`,
    )
  }
  const part = partFor(state.game, questionIndex)
  const startedAt = clock.now + LIVE_TIMING.questionPreparationMs
  const endsAt = startedAt + timed(clock, question.duration_seconds * 1000)
  update(state, clock, {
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
}

export function beginAnswerTransition(state: LiveState, clock: LiveClock) {
  if (state.session.phase !== "question_active") return
  update(state, clock, {
    phase: "answer_transition",
    question_ends_at: iso(clock.now),
    phase_started_at: iso(clock.now),
    phase_ends_at: iso(
      clock.now + timed(clock, LIVE_TIMING.answerTransitionMs),
    ),
    paused_at: null,
    pause_remaining_ms: null,
  })
}

/** Shows the answer and adds the question's points, exactly once. */
export function beginVisibleAnswerReveal(state: LiveState, clock: LiveClock) {
  if (state.session.phase !== "answer_transition") return
  const question = currentQuestion(state)
  if (question) {
    for (const answer of state.answers) {
      if (answer.question_id !== question.id || !answer.awarded_points) {
        continue
      }
      const player = state.players.find((p) => p.id === answer.player_id)
      if (player) player.score += answer.awarded_points
    }
  }

  const revealSeconds =
    state.game.default_answer_reveal_seconds ?? LIVE_TIMING.defaultRevealSeconds
  update(state, clock, {
    phase: "answer_reveal",
    question_ends_at: iso(clock.now),
    phase_started_at: iso(clock.now),
    phase_ends_at: state.game.manual_question_advance
      ? null
      : iso(clock.now + timed(clock, revealSeconds * 1000)),
    paused_at: null,
    pause_remaining_ms: null,
  })
}

export function beginRoundSummary(state: LiveState, clock: LiveClock) {
  update(state, clock, {
    phase: "round_summary",
    question_started_at: null,
    question_ends_at: null,
    phase_started_at: iso(clock.now),
    phase_ends_at: iso(clock.now + timed(clock, LIVE_TIMING.roundSummaryMs)),
    paused_at: null,
    pause_remaining_ms: null,
  })
}

/** The pause before the next round follows that round's intermission. */
export function beginRoundLeaderboard(state: LiveState, clock: LiveClock) {
  const fallback =
    state.game.default_section_intermission_seconds ??
    LIVE_TIMING.defaultIntermissionSeconds
  const next = partitions(state.game).find(
    (part) => part.partIndex === state.session.part_index + 1,
  )
  let seconds: number | null = fallback
  if (next?.intermissionMode === "manual") seconds = null
  if (next?.intermissionMode === "timer") {
    seconds = next.intermissionSeconds ?? fallback
  }

  update(state, clock, {
    phase: "round_leaderboard",
    question_started_at: null,
    question_ends_at: null,
    phase_started_at: iso(clock.now),
    phase_ends_at:
      seconds === null ? null : iso(clock.now + timed(clock, seconds * 1000)),
    paused_at: null,
    pause_remaining_ms: null,
  })
}

export function finishSession(state: LiveState, clock: LiveClock) {
  const now = iso(clock.now)
  update(state, clock, {
    phase: "finished",
    question_started_at: null,
    question_ends_at: null,
    phase_started_at: now,
    phase_ends_at: null,
    paused_at: null,
    pause_remaining_ms: null,
    finished_at: state.session.finished_at ?? now,
  })
}

/** The step after a reveal, a round summary or a leaderboard. */
function stepForward(state: LiveState, clock: LiveClock) {
  const session = state.session
  const isLast =
    session.current_question_index + 1 >= state.game.questions.length

  if (session.phase === "answer_reveal") {
    if (isLast) finishSession(state, clock)
    else if (session.current_question_index >= session.current_part_end_index) {
      beginRoundSummary(state, clock)
    } else beginQuestion(state, session.current_question_index + 1, clock)
  } else if (session.phase === "round_summary") {
    if (isLast) finishSession(state, clock)
    else beginRoundLeaderboard(state, clock)
  } else if (session.phase === "round_leaderboard") {
    if (isLast) finishSession(state, clock)
    else beginQuestion(state, session.current_question_index + 1, clock)
  }
}

/** When the current phase ends on its own, or null if it waits. */
export function phaseDeadline(session: LiveSessionRow) {
  if (session.phase === "finished" || session.paused_at) return null
  return session.phase_ends_at ? Date.parse(session.phase_ends_at) : null
}

/** sync_live_session_phase: runs every phase that is due. */
export function syncPhase(state: LiveState, clock: LiveClock) {
  // Each due phase moves the session on, so a game ends within its own
  // number of phases. The bound only guards against a bad row.
  for (let step = 0; step < 4 * state.game.questions.length + 4; step += 1) {
    const deadline = phaseDeadline(state.session)
    if (deadline === null || deadline > clock.now) return
    if (state.session.phase === "question_active") {
      beginAnswerTransition(state, clock)
    } else if (state.session.phase === "answer_transition") {
      beginVisibleAnswerReveal(state, clock)
    } else stepForward(state, clock)
  }
}

// ------------------------------------------------------------ host actions

function requireHost(state: LiveState, viewer: LiveViewer, message: string) {
  if (!isSessionHost(state, viewer.id)) {
    throw new LiveGameError(403, "host_only", message)
  }
}

export function startGameplay(
  state: LiveState,
  viewer: LiveViewer,
  clock: LiveClock,
) {
  syncPhase(state, clock)
  requireHost(state, viewer, "Only the host can start gameplay")
  if (state.session.phase !== "lobby") {
    throw new LiveGameError(
      409,
      "already_started",
      "This session has already started",
    )
  }
  if (!state.game.questions.length) {
    throw new LiveGameError(
      409,
      "no_questions",
      "A session cannot start without at least one question",
    )
  }
  beginQuestion(state, 0, clock)
}

export function hostAdvance(
  state: LiveState,
  viewer: LiveViewer,
  expectedPhase: LivePhase | null,
  clock: LiveClock,
) {
  if (viewer.isAnonymous) {
    throw new LiveGameError(
      403,
      "host_sign_in_required",
      "Host sign in required",
    )
  }
  syncPhase(state, clock)
  requireHost(state, viewer, "Only the host can advance the game")

  const phase = state.session.phase
  if (expectedPhase && phase !== expectedPhase) return
  if (phase === "finished" || phase === "answer_transition") return

  if (state.session.paused_at) {
    update(state, clock, { paused_at: null, pause_remaining_ms: null })
    syncPhase(state, clock)
  }

  if (state.session.phase === "question_active") {
    beginAnswerTransition(state, clock)
  } else stepForward(state, clock)
}

const PAUSABLE: LivePhase[] = [
  "answer_reveal",
  "round_summary",
  "round_leaderboard",
]

export function pauseFlow(
  state: LiveState,
  viewer: LiveViewer,
  clock: LiveClock,
) {
  syncPhase(state, clock)
  requireHost(state, viewer, "Only the host can pause this session")
  if (!PAUSABLE.includes(state.session.phase)) {
    throw new LiveGameError(409, "cannot_pause", "This phase cannot be paused")
  }
  if (state.session.paused_at) return

  const endsAt = state.session.phase_ends_at
    ? Date.parse(state.session.phase_ends_at)
    : clock.now
  update(state, clock, {
    paused_at: iso(clock.now),
    pause_remaining_ms: Math.max(0, Math.floor(endsAt - clock.now)),
    phase_ends_at: null,
  })
}

export function resumeFlow(
  state: LiveState,
  viewer: LiveViewer,
  clock: LiveClock,
) {
  syncPhase(state, clock)
  requireHost(state, viewer, "Only the host can resume this session")
  if (!state.session.paused_at) return
  update(state, clock, {
    paused_at: null,
    phase_ends_at: iso(clock.now + (state.session.pause_remaining_ms ?? 0)),
    pause_remaining_ms: null,
  })
}

/** cancel_session: ends the game and hides it from everyone. */
export function cancelSession(
  state: LiveState,
  viewer: LiveViewer,
  clock: LiveClock,
) {
  if (viewer.isAnonymous || state.game.owner_id !== viewer.id) {
    throw new LiveGameError(
      404,
      "session_not_found",
      "Session not found or not owned by current user",
    )
  }
  if (state.session.phase !== "finished") finishSession(state, clock)
  if (!state.session.deleted_at) {
    update(state, clock, { deleted_at: iso(clock.now) })
  }
}

/** create_live_session's host row: the owner always hosts their own game. */
export function ensureHost(
  state: LiveState,
  userId: string,
  clock: LiveClock,
  newId: () => string,
) {
  const now = iso(clock.now)
  let host = state.players.find((player) => player.auth_user_id === userId)
  const created = !host
  if (host) {
    Object.assign(host, { role: "host", is_connected: true, last_seen_at: now })
  } else {
    host = {
      id: newId(),
      session_id: state.session.id,
      auth_user_id: userId,
      display_name: "Host",
      role: "host",
      is_connected: true,
      joined_at: now,
      last_seen_at: now,
      score: 0,
      avatar_key: "avatar-01",
      avatar_asset_id: null,
      avatar_asset_path: null,
    }
    state.players.push(host)
  }
  if (state.session.host_player_id !== host.id) {
    update(state, clock, { host_player_id: host.id })
  }
  return { player: host, created }
}

// --------------------------------------------------------- player actions

export interface JoinInput {
  displayName: string
  avatarKey?: string | null
  /** Checked by the caller: the viewer's own ready avatar upload. */
  avatarAssetId?: string | null
  avatarAssetPath?: string | null
  resumePlayerId?: string | null
}

export function normalizeJoin(input: JoinInput) {
  const displayName = input.displayName.trim()
  if (!displayName) {
    throw new LiveGameError(400, "invalid_name", "Display name is required")
  }
  if (displayName.length > MAX_DISPLAY_NAME_LENGTH) {
    throw new LiveGameError(400, "invalid_name", "Display name is too long")
  }
  const avatarKey = (input.avatarKey?.trim() || "avatar-01") as LiveAvatarKey
  if (!AVATAR_KEYS.includes(avatarKey)) {
    throw new LiveGameError(
      400,
      "invalid_avatar",
      "Avatar selection is invalid",
    )
  }
  return { displayName, avatarKey }
}

/** join_or_resume_session after the invite code has found the session. */
export function joinPlayer(
  state: LiveState,
  viewer: LiveViewer,
  input: JoinInput,
  clock: LiveClock,
  newId: () => string,
) {
  const { displayName, avatarKey } = normalizeJoin(input)
  syncPhase(state, clock)

  const now = iso(clock.now)
  const fields = {
    display_name: displayName,
    avatar_key: avatarKey,
    avatar_asset_id: input.avatarAssetId ?? null,
    avatar_asset_path: input.avatarAssetId
      ? (input.avatarAssetPath ?? null)
      : null,
    is_connected: true,
    last_seen_at: now,
  }

  const existing =
    state.players.find(
      (player) =>
        player.id === input.resumePlayerId && player.auth_user_id === viewer.id,
    ) ??
    state.players.find((player) => player.auth_user_id === viewer.id) ??
    null
  if (existing) {
    Object.assign(existing, fields)
    return { player: existing, created: false }
  }

  if (state.session.phase !== "lobby") {
    throw new LiveGameError(
      409,
      "lobby_closed",
      "New players can only join while the lobby is open",
    )
  }
  // Always a player. Only ensureHost makes a host, so a room that lost its
  // host row is reclaimed by its owner, not by the next joiner.
  const player: LivePlayer = {
    id: newId(),
    session_id: state.session.id,
    auth_user_id: viewer.id,
    role: "player",
    joined_at: now,
    score: 0,
    ...fields,
  }
  state.players.push(player)
  return { player, created: true }
}

export interface AnswerInput {
  questionId: string
  optionId: string
}

/**
 * submit_answer. Returns the new answer, or null when a retry finds the first
 * one already stored. The points wait for beginVisibleAnswerReveal.
 */
export function submitAnswer(
  state: LiveState,
  viewer: LiveViewer,
  input: AnswerInput,
  clock: LiveClock,
  newId: () => string,
) {
  syncPhase(state, clock)
  const session = state.session
  const closed = () =>
    new LiveGameError(
      409,
      "answers_closed",
      "This question is no longer accepting answers",
    )

  // syncPhase has already closed a question whose time is up. Postgres also
  // took a client timestamp, but its own sync made that check unreachable.
  if (
    session.phase !== "question_active" ||
    !session.question_started_at ||
    clock.now < Date.parse(session.question_started_at)
  ) {
    throw closed()
  }

  const player = viewerPlayer(state, viewer.id)
  if (!player) {
    throw new LiveGameError(
      403,
      "not_a_player",
      "Player is not part of this session",
    )
  }
  if (player.role !== "player") {
    throw new LiveGameError(
      403,
      "host_cannot_answer",
      "The host cannot submit answers",
    )
  }

  const question = currentQuestion(state)
  if (!question || question.id !== input.questionId) {
    throw new LiveGameError(
      409,
      "question_not_active",
      "Question is not active for this session",
    )
  }
  if (!question.options.some((option) => option.id === input.optionId)) {
    throw new LiveGameError(
      400,
      "invalid_option",
      "Selected option does not belong to the active question",
    )
  }
  if (hasAnswered(state, player.id, question.id)) return null

  const isCorrect = question.correct_option_id === input.optionId
  const answer: LiveAnswer = {
    id: newId(),
    session_id: session.id,
    question_id: question.id,
    player_id: player.id,
    option_id: input.optionId,
    submitted_at: iso(clock.now),
    is_correct: isCorrect,
    awarded_points: isCorrect ? question.points : 0,
    part_index: session.part_index,
  }
  state.answers.push(answer)
  player.last_seen_at = iso(clock.now)

  const roster = state.players.filter((entry) => entry.role === "player")
  if (roster.every((entry) => hasAnswered(state, entry.id, question.id))) {
    beginAnswerTransition(state, clock)
  }
  return answer
}

// ---------------------------------------------------------------- snapshot

function avatarFields(player: LivePlayer) {
  return {
    avatarAssetId: player.avatar_asset_id,
    avatarAssetPath: player.avatar_asset_path,
  }
}

/** build_session_leaderboard. */
export function leaderboard(state: LiveState) {
  return state.players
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

/**
 * The last question position whose answer has been shown: -1 in the lobby,
 * every question once the game is over.
 */
export function revealedThrough(
  session: Pick<LiveSessionRow, "phase" | "current_question_index">,
  questionCount: number,
) {
  const { phase, current_question_index: index } = session
  if (phase === "lobby") return -1
  if (phase === "finished") return questionCount - 1
  return phase === "question_active" || phase === "answer_transition"
    ? index - 1
    : index
}

/**
 * Points gained in the current round. Unlike Postgres, it leaves out the
 * current question until its answer is shown, so the summary cannot tell
 * players early who answered right.
 */
export function roundSummary(state: LiveState) {
  const through = revealedThrough(state.session, state.game.questions.length)
  const revealed = new Set(
    state.game.questions
      .filter((question) => question.position <= through)
      .map((question) => question.id),
  )
  return state.players
    .filter((player) => player.role === "player")
    .map((player) => ({
      player,
      pointsGained: state.answers
        .filter(
          (answer) =>
            answer.player_id === player.id &&
            answer.part_index === state.session.part_index &&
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
  question: LiveQuestion,
  fields: { correct: boolean; media: boolean; reveal: boolean },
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

/**
 * get_session_snapshot for one viewer. The correct answer appears only in
 * answer_reveal, and reveal material only for the host.
 */
export function buildSnapshot(
  state: LiveState,
  userId: string,
  isConnected: (player: LivePlayer) => boolean,
) {
  const { session, game } = state
  const questions = orderedQuestions(game)
  const sections = orderedSections(game)
  const viewer = viewerPlayer(state, userId)
  const viewerRole =
    viewer?.role ?? (session.created_by === userId ? "host" : null)
  const isHost = viewerRole === "host"
  const phase = session.phase
  const question = questions[session.current_question_index] ?? null
  const part =
    partitions(game).find((entry) => entry.partIndex === session.part_index) ??
    null

  let current: ReturnType<typeof liveQuestion> | null = null
  if (question && phase === "question_active") {
    current = liveQuestion(question, {
      correct: false,
      media: true,
      reveal: false,
    })
  } else if (question && phase === "answer_reveal") {
    current = liveQuestion(question, {
      correct: true,
      media: false,
      reveal: isHost,
    })
  } else if (question && phase === "answer_transition" && isHost) {
    current = liveQuestion(question, {
      correct: false,
      media: true,
      reveal: true,
    })
  }

  const answer =
    viewer && question
      ? (state.answers.find(
          (entry) =>
            entry.player_id === viewer.id && entry.question_id === question.id,
        ) ?? null)
      : null
  const hideResult =
    phase === "question_active" || phase === "answer_transition"

  return {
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
      isPaused: session.paused_at !== null,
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
        intermissionMode: section.intermission_mode ?? "inherit",
        intermissionSeconds: section.intermission_seconds ?? null,
        questionIds: questions
          .filter((entry) => entry.section_id === section.id)
          .map((entry) => entry.id),
      })),
    },
    players: [...state.players]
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
        lastSeenAt: player.last_seen_at,
        isConnected: isConnected(player),
        score: player.score,
        ...avatarFields(player),
      })),
    leaderboard: leaderboard(state),
    roundSummary: roundSummary(state),
    currentQuestion: current,
    currentPlayerId: viewer?.id ?? null,
    viewerRole,
    submittedOptionId: answer?.option_id ?? null,
    submittedIsCorrect: hideResult ? null : (answer?.is_correct ?? null),
    submittedPoints: hideResult ? null : (answer?.awarded_points ?? null),
  }
}

export type LiveSnapshot = ReturnType<typeof buildSnapshot>

/** generate_invite_code: 8 characters, no bias (256 is a multiple of 32). */
export function generateInviteCode(
  random: (bytes: Uint8Array) => Uint8Array = (bytes) =>
    crypto.getRandomValues(bytes),
) {
  return Array.from(
    random(new Uint8Array(8)),
    (byte) => INVITE_ALPHABET[byte % 32],
  ).join("")
}

export function inviteSummary(session: LiveSessionRow) {
  return {
    sessionId: session.id,
    title: session.title,
    inviteCode: session.invite_code,
    phase: session.phase,
    isJoinable: session.phase === "lobby",
    createdAt: session.created_at,
    updatedAt: session.updated_at,
  }
}
