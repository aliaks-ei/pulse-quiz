import { AVATAR_BUCKET } from "./media/routes"

// The nightly jobs: the four retention jobs that ran in pg_cron, then the
// media reaper that ran as its own Worker. Same rules as the Postgres
// functions in the private schema.
//
// A job deletes only when RETENTION_MODE is "settings" and its
// retention_settings row is armed. Otherwise it records what it would have
// deleted in retention_runs and changes nothing.

const SAMPLE_SIZE = 20
const RUN_HISTORY_DAYS = 90
const REAP_LIMIT = 1000
const DAY_MS = 24 * 60 * 60 * 1000

interface Setting {
  job_key: string
  is_armed: number
  retain_days: number
}

export interface JobResult {
  jobKey: string
  armed: boolean
  matched: number
}

interface Job {
  key: string
  // Ids or paths the job would delete, oldest first.
  find(db: D1Database, cutoff: string): Promise<string[]>
  apply(db: D1Database, matched: string[], now: string): D1PreparedStatement[]
}

const list = (values: string[]) => JSON.stringify(values)

async function column(statement: D1PreparedStatement) {
  const { results } = await statement.all<{ value: string }>()
  return results.map((row) => row.value)
}

// An anonymous user's last sign of life: created, updated, or a session.
const ANONYMOUS_LAST_SEEN = `max(
  u."createdAt",
  u."updatedAt",
  coalesce((SELECT max(s."updatedAt") FROM "session" s WHERE s."userId" = u.id), u."createdAt")
)`

// Guests who own nothing a host would miss.
const OWNS_NOTHING = `
  NOT EXISTS (SELECT 1 FROM live_sessions ls WHERE ls.created_by = u.id)
  AND NOT EXISTS (SELECT 1 FROM games g WHERE g.owner_id = u.id)
  AND NOT EXISTS (SELECT 1 FROM media_assets m WHERE m.owner_id = u.id)`

const deleteUsers = (db: D1Database, ids: string[]) => [
  db
    .prepare('DELETE FROM "user" WHERE id IN (SELECT value FROM json_each(?1))')
    .bind(list(ids)),
]

const MEDIA_PATH_OF = (alias: string) => `(
  json_extract(${alias}.media, '$.path') = media_assets.object_path
  OR json_extract(${alias}.reveal_media, '$.path') = media_assets.object_path
)`

export const JOBS: Job[] = [
  {
    // Quizzes in the trash for longer than the window.
    key: "purge_trashed_games",
    find: (db, cutoff) =>
      column(
        db
          .prepare(
            `SELECT id AS value FROM games
             WHERE deleted_at IS NOT NULL AND deleted_at < ?1
             ORDER BY deleted_at`,
          )
          .bind(cutoff),
      ),
    apply: (db, ids, now) => [
      // Their media goes too, unless a quiz that stays uses the same file.
      db
        .prepare(
          `UPDATE media_assets
           SET status = 'scheduled_for_deletion',
               scheduled_for_deletion_at = ?2, updated_at = ?2
           WHERE status <> 'scheduled_for_deletion'
             AND EXISTS (
               SELECT 1 FROM questions q
               WHERE q.game_id IN (SELECT value FROM json_each(?1))
                 AND ${MEDIA_PATH_OF("q")}
             )
             AND NOT EXISTS (
               SELECT 1 FROM questions q
               WHERE q.game_id NOT IN (SELECT value FROM json_each(?1))
                 AND ${MEDIA_PATH_OF("q")}
             )`,
        )
        .bind(list(ids), now),
      // Their games first: a game pins its quiz version (ON DELETE RESTRICT).
      db
        .prepare(
          "DELETE FROM live_sessions WHERE game_id IN (SELECT value FROM json_each(?1))",
        )
        .bind(list(ids)),
      db
        .prepare(
          "DELETE FROM games WHERE id IN (SELECT value FROM json_each(?1))",
        )
        .bind(list(ids)),
    ],
  },
  {
    // Guests who never joined a game.
    key: "expire_anonymous_users",
    find: (db, cutoff) =>
      column(
        db
          .prepare(
            `SELECT u.id AS value FROM "user" u
             WHERE u."isAnonymous" = 1
               AND ${ANONYMOUS_LAST_SEEN} < ?1
               AND NOT EXISTS (
                 SELECT 1 FROM session_players p WHERE p.auth_user_id = u.id
               )
               AND ${OWNS_NOTHING}
             ORDER BY u."createdAt"`,
          )
          .bind(cutoff),
      ),
    apply: deleteUsers,
  },
  {
    // Guests whose games all ended before the window. Their seats stay in
    // the results, without the account.
    key: "expire_anonymous_players",
    find: (db, cutoff) =>
      column(
        db
          .prepare(
            `SELECT u.id AS value FROM "user" u
             WHERE u."isAnonymous" = 1
               AND ${ANONYMOUS_LAST_SEEN} < ?1
               AND EXISTS (
                 SELECT 1 FROM session_players p WHERE p.auth_user_id = u.id
               )
               AND NOT EXISTS (
                 SELECT 1 FROM session_players p
                 JOIN live_sessions ls ON ls.id = p.session_id
                 WHERE p.auth_user_id = u.id
                   AND max(ls.updated_at, p.joined_at, p.last_seen_at) >= ?1
               )
               AND ${OWNS_NOTHING}
             ORDER BY u."createdAt"`,
          )
          .bind(cutoff),
      ),
    apply: deleteUsers,
  },
  {
    // Uploads no question uses, older than the window. Avatars are kept.
    key: "mark_detached_media",
    find: (db, cutoff) =>
      column(
        db
          .prepare(
            `SELECT object_path AS value FROM media_assets
             WHERE bucket_id <> '${AVATAR_BUCKET}'
               AND status <> 'scheduled_for_deletion'
               AND created_at < ?1
               AND NOT EXISTS (SELECT 1 FROM questions q WHERE ${MEDIA_PATH_OF("q")})
             ORDER BY created_at`,
          )
          .bind(cutoff),
      ),
    apply: (db, paths, now) => [
      db
        .prepare(
          `UPDATE media_assets
           SET status = 'scheduled_for_deletion',
               scheduled_for_deletion_at = ?2, updated_at = ?2
           WHERE bucket_id <> '${AVATAR_BUCKET}'
             AND status <> 'scheduled_for_deletion'
             AND object_path IN (SELECT value FROM json_each(?1))`,
        )
        .bind(list(paths), now),
    ],
  },
]

export async function runRetention(env: Env, at = new Date()) {
  const db = env.DB
  const deletes = String(env.RETENTION_MODE) === "settings"
  const { results: settings } = await db
    .prepare("SELECT job_key, is_armed, retain_days FROM retention_settings")
    .all<Setting>()
  const settingOf = new Map(settings.map((row) => [row.job_key, row]))
  const now = at.toISOString()
  const reports: JobResult[] = []

  for (const job of JOBS) {
    const setting = settingOf.get(job.key)
    if (!setting) continue

    const cutoff = new Date(at.getTime() - setting.retain_days * DAY_MS)
    const matched = await job.find(db, cutoff.toISOString())
    const armed = deletes && setting.is_armed === 1

    await db.batch([
      ...(armed && matched.length ? job.apply(db, matched, now) : []),
      db
        .prepare(
          `INSERT INTO retention_runs (id, job_key, ran_at, was_armed, matched_count, sample)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
        )
        .bind(
          crypto.randomUUID(),
          job.key,
          now,
          armed ? 1 : 0,
          matched.length,
          list(matched.slice(0, SAMPLE_SIZE)),
        ),
      db
        .prepare(
          "DELETE FROM retention_runs WHERE job_key = ?1 AND ran_at < ?2",
        )
        .bind(
          job.key,
          new Date(at.getTime() - RUN_HISTORY_DAYS * DAY_MS).toISOString(),
        ),
    ])
    reports.push({ jobKey: job.key, armed, matched: matched.length })
  }

  return reports
}

// Deletes the bytes of assets marked scheduled_for_deletion, then their rows.
// Object first, row second: a failed row delete leaves the row marked, and
// the next run deletes an object that is already gone, which R2 accepts. The
// reverse order would leak the object.
export async function reapMedia(env: Env) {
  if (String(env.MEDIA_REAPER) !== "on") return { deleted: 0 }

  const { results } = await env.DB.prepare(
    `SELECT id, object_path FROM media_assets
     WHERE status = 'scheduled_for_deletion'
       AND bucket_id IN (?1, '${AVATAR_BUCKET}')
     ORDER BY scheduled_for_deletion_at
     LIMIT ${REAP_LIMIT}`,
  )
    .bind(env.QUESTION_MEDIA_BUCKET)
    .all<{ id: string; object_path: string }>()
  if (!results.length) return { deleted: 0 }

  await env.QUESTION_MEDIA.delete(results.map((row) => row.object_path))
  await env.DB.prepare(
    "DELETE FROM media_assets WHERE id IN (SELECT value FROM json_each(?1))",
  )
    .bind(list(results.map((row) => row.id)))
    .run()
  return { deleted: results.length }
}

export async function runNightly(env: Env) {
  const retention = await runRetention(env)
  const reaped = await reapMedia(env)
  console.log(JSON.stringify({ retention, reaped }))
}
