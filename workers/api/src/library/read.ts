import { ApiError, notFound } from "../http"
import { nowIso, parseJson } from "../json"

// Reads for the quiz library. Each returns the row shape its Postgres
// counterpart returned (the games_with_questions view and the list_* RPCs),
// so src/services/gameService.ts keeps its normalizers.

type Row = Record<string, unknown>

const SUPPORTED_LOCALES = ["en", "ru", "be", "pl"] as const

// A host still counts as present for this long after their last heartbeat,
// as in the Postgres status functions. Phase 4 replaces this with the socket.
const HOST_PRESENCE_MS = 20_000

const toBool = (value: unknown) =>
  value === null || value === undefined ? null : Boolean(value)

// ---------------------------------------------------------------- quizzes

export async function loadGames(
  db: D1Database,
  ownerId: string,
  gameId?: string,
): Promise<Row[]> {
  const games = await db
    .prepare(
      `SELECT * FROM games
       WHERE owner_id = ?1 AND deleted_at IS NULL AND (?2 IS NULL OR id = ?2)
       ORDER BY updated_at DESC, created_at DESC`,
    )
    .bind(ownerId, gameId ?? null)
    .all<Row>()
  if (!games.results.length) return []

  const ids = JSON.stringify(games.results.map((game) => game.id))
  const [questions, options, sections] = await db.batch<Row>([
    db
      .prepare(
        `SELECT * FROM questions
         WHERE game_id IN (SELECT value FROM json_each(?1))
         ORDER BY position`,
      )
      .bind(ids),
    db
      .prepare(
        `SELECT o.* FROM question_options o
         JOIN questions q ON q.id = o.question_id
         WHERE q.game_id IN (SELECT value FROM json_each(?1))
         ORDER BY o.position, o.id`,
      )
      .bind(ids),
    db
      .prepare(
        `SELECT * FROM game_sections
         WHERE game_id IN (SELECT value FROM json_each(?1))
         ORDER BY position, id`,
      )
      .bind(ids),
  ])

  const optionsByQuestion = groupBy(options.results, "question_id")
  const questionsByGame = groupBy(questions.results, "game_id")
  const questionsBySection = groupBy(questions.results, "section_id")
  const sectionsByGame = groupBy(sections.results, "game_id")

  return games.results.map((game) => ({
    id: game.id,
    title: game.title,
    title_i18n: parseJson(game.title_i18n),
    primary_locale: game.primary_locale,
    owner_id: game.owner_id,
    created_at: game.created_at,
    updated_at: game.updated_at,
    deleted_at: game.deleted_at,
    default_question_points: game.default_question_points,
    default_section_intermission_seconds:
      game.default_section_intermission_seconds,
    default_answer_reveal_seconds: game.default_answer_reveal_seconds,
    manual_question_advance: Boolean(game.manual_question_advance),
    questions: (questionsByGame.get(game.id) ?? []).map((question) => ({
      id: question.id,
      section_id: question.section_id,
      position: question.position,
      prompt: question.prompt,
      prompt_i18n: parseJson(question.prompt_i18n),
      duration_seconds: question.duration_seconds,
      points: question.points,
      correct_option_id: question.correct_option_id,
      media: parseJson(question.media),
      reveal_media: parseJson(question.reveal_media),
      reveal_text: question.reveal_text,
      reveal_text_i18n: parseJson(question.reveal_text_i18n),
      options: (optionsByQuestion.get(question.id) ?? []).map((option) => ({
        id: option.id,
        text: option.text,
        text_i18n: parseJson(option.text_i18n),
      })),
    })),
    sections: (sectionsByGame.get(game.id) ?? []).map((section) => ({
      id: section.id,
      position: section.position,
      title: section.title,
      title_i18n: parseJson(section.title_i18n),
      intermission_mode: section.intermission_mode,
      intermission_seconds: section.intermission_seconds,
      question_ids: (questionsBySection.get(section.id) ?? []).map(
        (question) => question.id,
      ),
    })),
    cover_key: game.cover_key,
    revision: game.revision,
  }))
}

function groupBy(rows: Row[], key: string) {
  const groups = new Map<unknown, Row[]>()
  for (const row of rows) {
    const group = groups.get(row[key])
    if (group) group.push(row)
    else groups.set(row[key], [row])
  }
  return groups
}

// ------------------------------------------------------- library statuses

// private.game_is_ready(): at least one question, every question complete,
// and no empty round.
const IS_READY = `
  EXISTS (SELECT 1 FROM questions q WHERE q.game_id = g.id)
  AND NOT EXISTS (
    SELECT 1 FROM questions q
    WHERE q.game_id = g.id AND (
      trim(q.prompt) = ''
      OR q.correct_option_id IS NULL
      OR (SELECT count(*) FROM question_options o
          WHERE o.question_id = q.id AND trim(o.text) <> '') <> 4
    )
  )
  AND NOT EXISTS (
    SELECT 1 FROM game_sections s
    WHERE s.game_id = g.id
      AND NOT EXISTS (SELECT 1 FROM questions q WHERE q.section_id = s.id)
  )`

// One live game per quiz at most (live_sessions_one_active_per_game_idx), so
// a plain join finds it.
const STATUS_COLUMNS = `
  g.id AS game_id,
  g.title,
  g.updated_at,
  (SELECT count(*) FROM questions q WHERE q.game_id = g.id) AS question_count,
  ls.id AS active_session_id,
  ls.invite_code AS active_invite_code,
  ls.phase AS active_phase,
  CASE WHEN ls.id IS NULL THEN 0 ELSE (
    SELECT count(*) FROM session_players sp
    WHERE sp.session_id = ls.id AND sp.role = 'player'
  ) END AS active_player_count,
  (SELECT hp.is_connected = 1 AND hp.last_seen_at >= ?1
   FROM session_players hp WHERE hp.id = ls.host_player_id
  ) AS active_host_connected,
  ls.updated_at AS active_session_updated_at,
  g.cover_key,
  (${IS_READY}) AS is_ready`

const STATUS_FROM = `
  FROM games g
  LEFT JOIN live_sessions ls ON ls.game_id = g.id AND ls.phase <> 'finished'`

function normalizeStatus(row: Row): Row {
  return {
    ...row,
    active_host_connected: toBool(row.active_host_connected),
    is_ready: Boolean(row.is_ready),
  }
}

const presenceCutoff = () =>
  new Date(Date.now() - HOST_PRESENCE_MS).toISOString()

export async function listGameStatuses(
  db: D1Database,
  ownerId: string,
  page: { limit: number; offset: number },
): Promise<Row[]> {
  const { results } = await db
    .prepare(
      `SELECT ${STATUS_COLUMNS} ${STATUS_FROM}
       WHERE g.owner_id = ?2 AND g.deleted_at IS NULL
       ORDER BY g.updated_at DESC, g.created_at DESC
       LIMIT ?3 OFFSET ?4`,
    )
    .bind(presenceCutoff(), ownerId, page.limit, page.offset)
    .all<Row>()
  return results.map(normalizeStatus)
}

// Trashed quizzes too: the library shows the status of one it just restored.
export async function getGameStatus(
  db: D1Database,
  ownerId: string,
  gameId: string,
): Promise<Row | null> {
  const row = await db
    .prepare(
      `SELECT ${STATUS_COLUMNS} ${STATUS_FROM}
       WHERE g.owner_id = ?2 AND g.id = ?3`,
    )
    .bind(presenceCutoff(), ownerId, gameId)
    .first<Row>()
  return row ? normalizeStatus(row) : null
}

// ------------------------------------------------------------ past games

// Finished games the host ran. A game still running is on the library card
// instead (at most one per quiz, so "not finished" is "the active one").
export async function listPastSessions(
  db: D1Database,
  ownerId: string,
  page: { limit: number; offset: number },
): Promise<Row[]> {
  const { results } = await db
    .prepare(
      `SELECT
         ls.id AS session_id,
         ls.game_id,
         ls.title,
         g.primary_locale,
         g.title_i18n,
         ls.invite_code,
         ls.phase,
         coalesce(ls.finished_at, ls.updated_at) AS finished_at,
         (SELECT count(*) FROM session_players sp
          WHERE sp.session_id = ls.id AND sp.role = 'player') AS player_count,
         winner.display_name AS winner_name,
         winner.score AS top_score
       FROM live_sessions ls
       JOIN games g ON g.id = ls.game_id
       LEFT JOIN session_players winner ON winner.id = (
         SELECT sp.id FROM session_players sp
         WHERE sp.session_id = ls.id AND sp.role = 'player'
         ORDER BY sp.score DESC, sp.joined_at ASC
         LIMIT 1
       )
       WHERE g.owner_id = ?1
         AND ls.deleted_at IS NULL
         AND ls.phase = 'finished'
       ORDER BY coalesce(ls.finished_at, ls.updated_at) DESC, ls.created_at DESC
       LIMIT ?2 OFFSET ?3`,
    )
    .bind(ownerId, page.limit, page.offset)
    .all<Row>()
  return results.map((row) => ({
    ...row,
    title_i18n: parseJson(row.title_i18n),
  }))
}

// ------------------------------------------------------- plan and storage

export async function getEntitlements(db: D1Database, accountId: string) {
  const [plan, usage] = await db.batch<Row>([
    db
      .prepare(
        `SELECT plan_key, max_active_rooms_per_account, max_players_per_room,
                max_storage_bytes
         FROM plan_definitions
         WHERE is_active = 1 AND plan_key = coalesce((
           SELECT plan_key FROM account_plan_assignments
           WHERE account_id = ?1 AND (expires_at IS NULL OR expires_at > ?2)
         ), 'free')`,
      )
      .bind(accountId, nowIso()),
    db
      .prepare(
        `SELECT coalesce(sum(size_bytes), 0) AS used
         FROM media_assets
         WHERE owner_id = ?1 AND status <> 'scheduled_for_deletion'`,
      )
      .bind(accountId),
  ])

  const definition = plan.results[0]
  if (!definition) return {}
  return {
    planKey: definition.plan_key,
    maxActiveRoomsPerAccount: definition.max_active_rooms_per_account,
    maxPlayersPerRoom: definition.max_players_per_room,
    maxStorageBytes: definition.max_storage_bytes,
    usedStorageBytes: Number(usage.results[0]?.used ?? 0),
  }
}

// --------------------------------------------------------------- writes

export async function moveGameToTrash(
  db: D1Database,
  ownerId: string,
  gameId: string,
) {
  const now = nowIso()
  const result = await db
    .prepare(
      `UPDATE games SET deleted_at = ?1, updated_at = ?1
       WHERE id = ?2 AND owner_id = ?3 AND deleted_at IS NULL`,
    )
    .bind(now, gameId, ownerId)
    .run()
  if (!result.meta.changes) {
    throw notFound("Game not found or not owned by current user")
  }
  return { trashed: true }
}

export async function restoreGameFromTrash(
  db: D1Database,
  ownerId: string,
  gameId: string,
) {
  const result = await db
    .prepare(
      `UPDATE games SET deleted_at = NULL, updated_at = ?1
       WHERE id = ?2 AND owner_id = ?3 AND deleted_at IS NOT NULL`,
    )
    .bind(nowIso(), gameId, ownerId)
    .run()
  if (!result.meta.changes) {
    throw notFound("Trashed game not found or not owned by current user")
  }
  return { restored: true }
}

export function isSupportedLocale(
  value: unknown,
): value is (typeof SUPPORTED_LOCALES)[number] {
  return SUPPORTED_LOCALES.includes(value as never)
}

// The primary language changes only while nothing is translated: every
// translation map is keyed relative to it.
export async function setGamePrimaryLocale(
  db: D1Database,
  ownerId: string,
  gameId: string,
  locale: unknown,
) {
  if (!isSupportedLocale(locale)) {
    throw new ApiError(
      400,
      "unsupported_locale",
      `Unsupported locale: ${String(locale)}`,
    )
  }

  const game = await db
    .prepare(
      `SELECT owner_id,
         (title_i18n <> '{}'
          OR EXISTS (SELECT 1 FROM game_sections s
                     WHERE s.game_id = g.id AND s.title_i18n <> '{}')
          OR EXISTS (SELECT 1 FROM questions q
                     WHERE q.game_id = g.id
                       AND (q.prompt_i18n <> '{}' OR q.reveal_text_i18n <> '{}'))
          OR EXISTS (SELECT 1 FROM question_options o
                     JOIN questions q ON q.id = o.question_id
                     WHERE q.game_id = g.id AND o.text_i18n <> '{}')
         ) AS has_translations
       FROM games g WHERE id = ?1`,
    )
    .bind(gameId)
    .first<{ owner_id: string; has_translations: number }>()

  if (!game || game.owner_id !== ownerId) throw notFound("Game not found")
  if (game.has_translations) {
    throw new ApiError(
      409,
      "translations_present",
      "Clear all translations before changing the primary language",
    )
  }

  await db
    .prepare(
      `UPDATE games SET primary_locale = ?1, updated_at = ?2 WHERE id = ?3`,
    )
    .bind(locale, nowIso(), gameId)
    .run()
}

// Frees the host's quota now and leaves the object to the media reaper. A
// path still used by any question is kept.
export async function scheduleMediaDeletion(
  db: D1Database,
  ownerId: string,
  paths: string[],
): Promise<number> {
  const now = nowIso()
  const result = await db
    .prepare(
      `UPDATE media_assets
       SET status = 'scheduled_for_deletion',
           scheduled_for_deletion_at = ?1,
           updated_at = ?1
       WHERE owner_id = ?2
         AND object_path IN (SELECT value FROM json_each(?3))
         AND status <> 'scheduled_for_deletion'
         AND NOT EXISTS (
           SELECT 1 FROM questions q
           WHERE json_extract(q.media, '$.path') = media_assets.object_path
              OR json_extract(q.reveal_media, '$.path') = media_assets.object_path
         )`,
    )
    .bind(now, ownerId, JSON.stringify(paths))
    .run()
  return result.meta.changes ?? 0
}
