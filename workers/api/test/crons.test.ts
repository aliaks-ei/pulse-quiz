import { env } from "cloudflare:test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { fixtureIds } from "../../../scripts/d1-transfer.fixture"
import { reapMedia, runRetention } from "../src/crons"
import {
  CookieJar,
  count,
  fakeExternalServices,
  sessionUser,
  signInAsGuest,
} from "./client"
import { importFixture } from "./seed"

// The fixture arms purge_trashed_games (30 days) and mark_detached_media
// (1 day). Its quiz uses assets/photo.webp; its guest played on 2026-12-14.

const { GAME, GUEST } = fixtureIds
const PHOTO = "assets/photo.webp"
const DAY = 24 * 60 * 60 * 1000
const ARMED = { ...env, RETENTION_MODE: "settings" } as unknown as Env

beforeEach(async () => {
  await importFixture()
  fakeExternalServices()
  await env.DB.prepare(
    `INSERT INTO retention_settings (job_key, is_armed, retain_days, updated_at)
     VALUES ('expire_anonymous_users', 1, 15, '2026-12-01T00:00:00.000Z'),
            ('expire_anonymous_players', 1, 15, '2026-12-01T00:00:00.000Z')`,
  ).run()
})

afterEach(() => {
  vi.restoreAllMocks()
})

const trashQuiz = (daysAgo: number) =>
  env.DB.prepare("UPDATE games SET deleted_at = ?1 WHERE id = ?2")
    .bind(new Date(Date.now() - daysAgo * DAY).toISOString(), GAME)
    .run()

const exists = (table: string, id: string) =>
  count(`SELECT count(*) AS n FROM ${table} WHERE id = ?`, id)

async function lastRun(jobKey: string) {
  return env.DB.prepare(
    `SELECT was_armed, matched_count, sample FROM retention_runs
     WHERE job_key = ?1 ORDER BY ran_at DESC LIMIT 1`,
  )
    .bind(jobKey)
    .first<{ was_armed: number; matched_count: number; sample: string }>()
}

describe("retention jobs", () => {
  it("only reports while RETENTION_MODE is report, even when armed", async () => {
    await trashQuiz(31)

    const reports = await runRetention(env)

    expect(env.RETENTION_MODE).toBe("report")
    expect(reports.every((report) => !report.armed)).toBe(true)
    expect(await exists("games", GAME)).toBe(1)
    expect(await lastRun("purge_trashed_games")).toEqual({
      was_armed: 0,
      matched_count: 1,
      sample: JSON.stringify([GAME]),
    })
  })

  it("purges a quiz trashed past the window and schedules its media", async () => {
    await trashQuiz(31)

    await runRetention(ARMED)

    expect(await exists("games", GAME)).toBe(0)
    expect(
      await count(
        "SELECT count(*) AS n FROM live_sessions WHERE game_id = ?",
        GAME,
      ),
    ).toBe(0)
    expect(
      await count(
        "SELECT count(*) AS n FROM media_assets WHERE object_path = ? AND status = 'scheduled_for_deletion'",
        PHOTO,
      ),
    ).toBe(1)
  })

  it("keeps a quiz trashed within the window", async () => {
    await trashQuiz(29)

    await runRetention(ARMED)

    expect(await exists("games", GAME)).toBe(1)
  })

  it("follows each job's own arming", async () => {
    await trashQuiz(31)
    await env.DB.prepare(
      "UPDATE retention_settings SET is_armed = 0 WHERE job_key = 'purge_trashed_games'",
    ).run()

    await runRetention(ARMED)

    expect(await exists("games", GAME)).toBe(1)
    expect((await lastRun("purge_trashed_games"))?.was_armed).toBe(0)
  })

  it("removes guests whose games ended, and keeps their results", async () => {
    await runRetention(ARMED, new Date("2027-01-15T00:00:00.000Z"))

    expect(await exists('"user"', GUEST)).toBe(0)
    expect(
      await count(
        "SELECT count(*) AS n FROM session_players WHERE auth_user_id IS NULL AND role = 'player'",
      ),
    ).toBe(1)
  })

  it("removes guests who never joined a game after the window", async () => {
    const jar = new CookieJar()
    await signInAsGuest(jar)
    const guest = (await sessionUser(jar))!.id

    await runRetention(ARMED, new Date(Date.now() + 14 * DAY))
    const kept = await exists('"user"', guest)
    await runRetention(ARMED, new Date(Date.now() + 16 * DAY))

    expect(kept).toBe(1)
    expect(await exists('"user"', guest)).toBe(0)
  })

  it("schedules uploads no question uses", async () => {
    await env.DB.prepare(
      `INSERT INTO media_assets (id, owner_id, object_path, status, created_at, updated_at, size_bytes)
       VALUES (?1, ?2, 'assets/unused.png', 'ready', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 10)`,
    )
      .bind(crypto.randomUUID(), fixtureIds.HOST)
      .run()

    await runRetention(ARMED)

    expect(JSON.parse((await lastRun("mark_detached_media"))!.sample)).toEqual([
      "assets/unused.png",
    ])
    expect(
      await count(
        "SELECT count(*) AS n FROM media_assets WHERE status = 'scheduled_for_deletion'",
      ),
    ).toBe(1)
  })
})

describe("media reaper", () => {
  it("deletes scheduled objects from R2, then their rows", async () => {
    await env.QUESTION_MEDIA.put(PHOTO, "bytes")
    await env.DB.prepare(
      `UPDATE media_assets SET status = 'scheduled_for_deletion',
         scheduled_for_deletion_at = '2026-12-16T00:00:00.000Z'
       WHERE object_path = ?1`,
    )
      .bind(PHOTO)
      .run()

    const result = await reapMedia(env)

    expect(result).toEqual({ deleted: 1 })
    expect(await env.QUESTION_MEDIA.get(PHOTO)).toBeNull()
    expect(await count("SELECT count(*) AS n FROM media_assets")).toBe(0)
  })

  it("does nothing on staging", async () => {
    await env.QUESTION_MEDIA.put(PHOTO, "bytes")
    await env.DB.prepare(
      "UPDATE media_assets SET status = 'scheduled_for_deletion' WHERE object_path = ?1",
    )
      .bind(PHOTO)
      .run()

    const result = await reapMedia({ ...env, MEDIA_REAPER: "off" } as Env)

    expect(result).toEqual({ deleted: 0 })
    expect(await env.QUESTION_MEDIA.get(PHOTO)).not.toBeNull()
  })
})
