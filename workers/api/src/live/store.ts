import { loadGames } from "../library/read"
import type {
  LiveAnswer,
  LiveGame,
  LivePlayer,
  LiveSessionRow,
  LiveState,
} from "../../../../src/lib/liveGame"
import { leaderboard } from "../../../../src/lib/liveGame"

// D1 keeps the history of each game: the LiveSession object writes its rows
// back as the game runs, and loads them when it has no state of its own (a
// game copied from Supabase).

type Row = Record<string, unknown>

export async function loadLiveGame(
  db: D1Database,
  gameId: string,
): Promise<LiveGame | null> {
  const owner = await db
    .prepare("SELECT owner_id FROM games WHERE id = ?1")
    .bind(gameId)
    .first<{ owner_id: string }>()
  if (!owner) return null
  const [game] = await loadGames(db, owner.owner_id, gameId)
  return (game as unknown as LiveGame | undefined) ?? null
}

const SESSION_COLUMNS = [
  "id",
  "game_id",
  "title",
  "invite_code",
  "host_player_id",
  "phase",
  "phase_revision",
  "current_question_index",
  "part_index",
  "part_count",
  "current_part_start_index",
  "current_part_end_index",
  "question_started_at",
  "question_ends_at",
  "phase_started_at",
  "phase_ends_at",
  "paused_at",
  "pause_remaining_ms",
  "finished_at",
  "deleted_at",
  "created_by",
  "created_at",
  "updated_at",
] as const satisfies ReadonlyArray<keyof LiveSessionRow>

export async function loadLiveState(
  db: D1Database,
  sessionId: string,
): Promise<LiveState | null> {
  const [sessions, players, answers] = await db.batch<Row>([
    db
      .prepare(
        `SELECT ${SESSION_COLUMNS.join(", ")} FROM live_sessions WHERE id = ?1`,
      )
      .bind(sessionId),
    db
      .prepare(
        `SELECT sp.*, m.object_path AS avatar_asset_path
         FROM session_players sp
         LEFT JOIN media_assets m
           ON m.id = sp.avatar_asset_id
          AND m.bucket_id = 'player-avatars'
          AND m.status = 'ready'
         WHERE sp.session_id = ?1`,
      )
      .bind(sessionId),
    db
      .prepare("SELECT * FROM answer_submissions WHERE session_id = ?1")
      .bind(sessionId),
  ])
  const session = sessions.results[0] as unknown as LiveSessionRow | undefined
  if (!session) return null
  const game = await loadLiveGame(db, session.game_id)
  if (!game) return null

  return {
    session,
    game,
    players: players.results.map((row) => ({
      id: String(row.id),
      session_id: String(row.session_id),
      auth_user_id: (row.auth_user_id as string | null) ?? null,
      display_name: String(row.display_name),
      role: row.role as LivePlayer["role"],
      is_connected: Boolean(row.is_connected),
      joined_at: String(row.joined_at),
      last_seen_at: String(row.last_seen_at),
      score: Number(row.score),
      avatar_key: row.avatar_key as LivePlayer["avatar_key"],
      avatar_asset_id: (row.avatar_asset_id as string | null) ?? null,
      avatar_asset_path: (row.avatar_asset_path as string | null) ?? null,
    })),
    answers: answers.results
      .filter((row) => row.option_id !== null)
      .map((row) => ({
        id: String(row.id),
        session_id: String(row.session_id),
        question_id: String(row.question_id),
        player_id: String(row.player_id),
        option_id: String(row.option_id),
        submitted_at: String(row.submitted_at),
        is_correct: Boolean(row.is_correct),
        awarded_points: Number(row.awarded_points),
        part_index: Number(row.part_index),
      })),
  }
}

export function upsertSession(db: D1Database, session: LiveSessionRow) {
  const columns = SESSION_COLUMNS.join(", ")
  const values = SESSION_COLUMNS.map((_, index) => `?${index + 1}`).join(", ")
  const updates = SESSION_COLUMNS.filter((column) => column !== "id")
    .map((column) => `${column} = excluded.${column}`)
    .join(", ")
  return db
    .prepare(
      `INSERT INTO live_sessions (${columns}) VALUES (${values})
       ON CONFLICT (id) DO UPDATE SET ${updates}`,
    )
    .bind(...SESSION_COLUMNS.map((column) => session[column]))
}

export function upsertPlayer(db: D1Database, player: LivePlayer) {
  return db
    .prepare(
      `INSERT INTO session_players (
         id, session_id, auth_user_id, display_name, role, is_connected,
         joined_at, last_seen_at, score, avatar_key, avatar_asset_id
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
       ON CONFLICT (id) DO UPDATE SET
         display_name = excluded.display_name,
         role = excluded.role,
         is_connected = excluded.is_connected,
         last_seen_at = excluded.last_seen_at,
         score = excluded.score,
         avatar_key = excluded.avatar_key,
         avatar_asset_id = excluded.avatar_asset_id`,
    )
    .bind(
      player.id,
      player.session_id,
      player.auth_user_id,
      player.display_name,
      player.role,
      player.is_connected ? 1 : 0,
      player.joined_at,
      player.last_seen_at,
      player.score,
      player.avatar_key,
      player.avatar_asset_id,
    )
}

export function insertAnswer(db: D1Database, answer: LiveAnswer) {
  return db
    .prepare(
      `INSERT INTO answer_submissions (
         id, session_id, question_id, player_id, option_id, submitted_at,
         is_correct, awarded_points, part_index
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
       ON CONFLICT DO NOTHING`,
    )
    .bind(
      answer.id,
      answer.session_id,
      answer.question_id,
      answer.player_id,
      answer.option_id,
      answer.submitted_at,
      answer.is_correct ? 1 : 0,
      answer.awarded_points,
      answer.part_index,
    )
}

/** finish_session's session_results row: the final leaderboard. */
export function upsertResults(db: D1Database, state: LiveState) {
  return db
    .prepare(
      `INSERT INTO session_results (id, session_id, leaderboard, created_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (session_id) DO UPDATE SET leaderboard = excluded.leaderboard`,
    )
    .bind(
      crypto.randomUUID(),
      state.session.id,
      JSON.stringify(leaderboard(state)),
      state.session.updated_at,
    )
}
