import { AwsClient } from "aws4fetch"
import { Hono } from "hono"

import { ApiError, badRequest, readJson } from "../http"
import { nowIso } from "../json"
import { getEntitlements } from "../library/read"
import { requireHost, requireUser, type AppEnv } from "../session"
import {
  detectMediaSignature,
  readJpegDimensions,
  readWebpDimensions,
  type MediaKind,
} from "./signature"

// Question media and player avatars, in one R2 bucket. Replaces the
// media-url, upload-question-media and upload-avatar Edge Functions.
//
// Uploads are the raw file as the request body, not multipart: the Worker
// streams it to R2 and never holds a 25 MB file in memory or parses it.

export const AVATAR_BUCKET = "player-avatars"

// Longer than any single game, short enough that a leaked URL expires on its
// own. The client asks again on its next snapshot refresh.
const URL_TTL_SECONDS = 2 * 60 * 60
const MAX_REQUESTED_PATHS = 100
const MAX_PATH_LENGTH = 512
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const MAX_MEDIA_BYTES = 25 * 1024 * 1024
const MAX_MEDIA_DIMENSION = 100_000
// Enough leading bytes for every signature in ./signature.
const SIGNATURE_BYTES = 16

const MAX_AVATAR_BYTES = 1024 * 1024
const MAX_AVATARS_PER_USER = 10
const MAX_AVATAR_DIMENSION = 2048
const MAX_AVATAR_PIXELS = 4_000_000

export const media = new Hono<AppEnv>()

const mediaUnavailable = () =>
  new ApiError(503, "media_unavailable", "Media is unavailable")

const tooLarge = (limit: string) =>
  new ApiError(413, "file_too_large", `File exceeds ${limit}`)

const unsupported = () =>
  new ApiError(400, "unsupported_file_type", "Unsupported file type")

// ------------------------------------------------------------ media URLs

interface AuthorizedPath {
  object_path: string
  bucket_id: string
  authorized: number
}

// public.authorize_media_paths(), plus the storage policy that let players
// see each other's avatars. A path is open to the asset's owner, to the owner
// of a quiz that uses it, to a player in that quiz's running game, and, for
// an avatar, to anyone who played in a game with it.
const AUTHORIZE_PATHS = `
  WITH requested AS (
    SELECT DISTINCT value AS path FROM json_each(?1) WHERE value <> ''
  ),
  asset AS (
    SELECT r.path, m.id, m.owner_id, m.bucket_id
    FROM requested r
    JOIN media_assets m ON m.id = (
      SELECT x.id FROM media_assets x
      WHERE x.object_path = r.path AND x.status <> 'scheduled_for_deletion'
      ORDER BY x.created_at DESC
      LIMIT 1
    )
  )
  SELECT
    a.path AS object_path,
    a.bucket_id,
    (
      a.owner_id = ?2
      OR EXISTS (
        SELECT 1
        FROM questions q
        JOIN games g ON g.id = q.game_id
        WHERE (json_extract(q.media, '$.path') = a.path
               OR json_extract(q.reveal_media, '$.path') = a.path)
          AND (
            g.owner_id = ?2
            OR EXISTS (
              SELECT 1
              FROM live_sessions ls
              JOIN session_players p ON p.session_id = ls.id
              WHERE ls.game_id = g.id
                AND ls.phase <> 'finished'
                AND p.auth_user_id = ?2
                AND (?3 IS NULL OR ls.id = ?3)
            )
          )
      )
      OR (
        a.bucket_id = '${AVATAR_BUCKET}'
        AND EXISTS (
          SELECT 1
          FROM session_players avatar_player
          JOIN session_players viewer
            ON viewer.session_id = avatar_player.session_id
          WHERE avatar_player.avatar_asset_id = a.id
            AND viewer.auth_user_id = ?2
        )
      )
    ) AS authorized
  FROM asset a`

function r2Client(env: Env) {
  if (!env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY) return null
  return new AwsClient({
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    service: "s3",
    region: "auto",
  })
}

function parsePaths(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw badRequest("Expected at least one media path")
  }
  if (value.length > MAX_REQUESTED_PATHS) {
    throw badRequest(`Request at most ${MAX_REQUESTED_PATHS} media paths`)
  }
  for (const path of value) {
    if (
      typeof path !== "string" ||
      path.length === 0 ||
      path.length > MAX_PATH_LENGTH
    ) {
      throw badRequest("Media paths must be non-empty strings")
    }
  }
  return [...new Set(value as string[])]
}

// Players are guests, so any signed-in user may ask; the SQL decides.
media.post("/media/urls", requireUser, async (c) => {
  const body = (await readJson(c.req.raw)) as {
    paths?: unknown
    sessionId?: unknown
  }
  const paths = parsePaths(body.paths)
  const sessionId = body.sessionId ?? null
  if (
    sessionId !== null &&
    (typeof sessionId !== "string" || !UUID.test(sessionId))
  ) {
    throw badRequest("Session id must be a uuid")
  }

  const { results } = await c.env.DB.prepare(AUTHORIZE_PATHS)
    .bind(JSON.stringify(paths), c.get("user").id, sessionId)
    .all<AuthorizedPath>()

  if (results.length !== paths.length) {
    throw new ApiError(404, "unknown_asset", "Unknown asset")
  }
  if (results.some((row) => !row.authorized)) {
    throw new ApiError(403, "media_forbidden", "Not authorized for this media")
  }

  const r2 = r2Client(c.env)
  if (!r2) throw mediaUnavailable()

  const bucket = c.env.QUESTION_MEDIA_BUCKET
  const expiresAt = Math.floor(Date.now() / 1000) + URL_TTL_SECONDS
  const urls: Record<string, { url: string; expiresAt: number }> = {}
  for (const row of results) {
    const objectUrl = new URL(
      `https://${c.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${bucket}/${row.object_path}`,
    )
    objectUrl.searchParams.set("X-Amz-Expires", String(URL_TTL_SECONDS))
    const signed = await r2.sign(objectUrl.toString(), {
      method: "GET",
      aws: { signQuery: true },
    })
    urls[row.object_path] = { url: signed.url, expiresAt }
  }

  // `legacy` stays in the response for the app's normalizer: every asset is
  // in R2 now, so it is always empty.
  return c.json({ urls, legacy: [] })
})

// --------------------------------------------------------------- uploads

function declaredKind(type: string): MediaKind | null {
  if (type.startsWith("image/")) return "image"
  if (type.startsWith("audio/")) return "audio"
  if (type.startsWith("video/")) return "video"
  return null
}

function dimension(value: string | undefined) {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 && parsed <= MAX_MEDIA_DIMENSION
    ? parsed
    : null
}

function contentLength(request: Request, limit: number, label: string) {
  const length = Number(request.headers.get("content-length"))
  if (!request.body || !Number.isInteger(length) || length <= 0) {
    throw new ApiError(411, "length_required", "Send the file with its size")
  }
  if (length > limit) throw tooLarge(label)
  return length
}

// Reads the first bytes of the body and gives back a stream of the whole
// body: the bytes already read, then the rest.
async function peek(body: ReadableStream<Uint8Array>, count: number) {
  const reader = body.getReader()
  const head: Uint8Array[] = []
  let read = 0
  while (read < count) {
    const { done, value } = await reader.read()
    if (done) break
    head.push(value)
    read += value.byteLength
  }

  const bytes = new Uint8Array(read)
  let offset = 0
  for (const chunk of head) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }

  const whole = new ReadableStream<Uint8Array>({
    start(controller) {
      if (bytes.byteLength) controller.enqueue(bytes)
    },
    async pull(controller) {
      const { done, value } = await reader.read()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    cancel(reason) {
      return reader.cancel(reason)
    },
  })

  return { head: bytes, whole }
}

// The quota check and the reservation are one statement, so two uploads at
// once cannot both fit in the last free megabytes. The row stays `pending`
// until the bytes are in R2.
const RESERVE = `
  INSERT INTO media_assets
    (id, owner_id, bucket_id, object_path, status, size_bytes, created_at, updated_at)
  SELECT ?1, ?2, ?3, ?4, 'pending', ?5, ?6, ?6
  WHERE (
    SELECT max_storage_bytes FROM plan_definitions
    WHERE is_active = 1 AND plan_key = coalesce((
      SELECT plan_key FROM account_plan_assignments
      WHERE account_id = ?2 AND (expires_at IS NULL OR expires_at > ?6)
    ), 'free')
  ) IS NULL OR (
    SELECT coalesce(sum(size_bytes), 0) FROM media_assets
    WHERE owner_id = ?2 AND status <> 'scheduled_for_deletion'
  ) + ?5 <= (
    SELECT max_storage_bytes FROM plan_definitions
    WHERE is_active = 1 AND plan_key = coalesce((
      SELECT plan_key FROM account_plan_assignments
      WHERE account_id = ?2 AND (expires_at IS NULL OR expires_at > ?6)
    ), 'free')
  )`

media.put("/media/upload", requireUser, requireHost, async (c) => {
  const request = c.req.raw
  const size = contentLength(request, MAX_MEDIA_BYTES, "25 MB")
  const type = request.headers.get("content-type") ?? ""
  const kind = declaredKind(type)
  if (!kind) throw unsupported()

  const { head, whole } = await peek(request.body!, SIGNATURE_BYTES)
  const signature = detectMediaSignature(head)
  if (!signature || signature.kind !== kind) {
    await whole.cancel()
    throw unsupported()
  }

  const userId = c.get("user").id
  const assetId = crypto.randomUUID()
  const objectPath = `assets/${assetId}.${signature.extension}`
  const reserved = await c.env.DB.prepare(RESERVE)
    .bind(
      assetId,
      userId,
      c.env.QUESTION_MEDIA_BUCKET,
      objectPath,
      size,
      nowIso(),
    )
    .run()
  if (!reserved.meta.changes) {
    await whole.cancel()
    const usage = await getEntitlements(c.env.DB, userId)
    throw new ApiError(409, "storage_quota_reached", "Storage quota reached", {
      usedBytes: usage.usedStorageBytes,
      limitBytes: usage.maxStorageBytes,
    })
  }

  // FixedLengthStream lets R2 take a stream of a size known in advance, and
  // fails the upload if the body is not the size it claimed.
  const sized = new FixedLengthStream(size)
  const piped = whole.pipeTo(sized.writable)
  try {
    await c.env.QUESTION_MEDIA.put(objectPath, sized.readable, {
      httpMetadata: {
        contentType: type,
        cacheControl: "public, max-age=31536000, immutable",
      },
    })
    await piped
  } catch {
    await c.env.QUESTION_MEDIA.delete(objectPath).catch(() => undefined)
    await c.env.DB.prepare("DELETE FROM media_assets WHERE id = ?1")
      .bind(assetId)
      .run()
    throw new ApiError(400, "upload_failed", "Could not store this media file")
  }

  await c.env.DB.prepare(
    "UPDATE media_assets SET status = 'ready', updated_at = ?1 WHERE id = ?2",
  )
    .bind(nowIso(), assetId)
    .run()

  const width = dimension(c.req.query("width"))
  const height = dimension(c.req.query("height"))
  return c.json({
    assetId,
    path: objectPath,
    kind: signature.kind,
    ...(width && height ? { width, height } : {}),
  })
})

// --------------------------------------------------------------- avatars

// Players upload their own photo, so guests may. The count check and the
// insert are one statement, like the storage quota above.
const RESERVE_AVATAR = `
  INSERT INTO media_assets
    (id, owner_id, bucket_id, object_path, status, size_bytes, created_at, updated_at)
  SELECT ?1, ?2, '${AVATAR_BUCKET}', ?3, 'pending', 0, ?4, ?4
  WHERE (
    SELECT count(*) FROM media_assets
    WHERE owner_id = ?2 AND bucket_id = '${AVATAR_BUCKET}'
      AND status <> 'scheduled_for_deletion'
  ) < ${MAX_AVATARS_PER_USER}`

// Safari cannot encode WebP from a canvas, so iPhones send JPEG instead.
const AVATAR_TYPES = {
  "image/webp": { extension: "webp", readDimensions: readWebpDimensions },
  "image/jpeg": { extension: "jpg", readDimensions: readJpegDimensions },
} as const

type AvatarType = keyof typeof AVATAR_TYPES

function isAvatarType(type: string | null): type is AvatarType {
  return type !== null && Object.hasOwn(AVATAR_TYPES, type)
}

function hasSafeDimensions(bytes: Uint8Array, type: AvatarType) {
  const size = AVATAR_TYPES[type].readDimensions(bytes)
  return (
    size !== null &&
    size.width > 0 &&
    size.height > 0 &&
    size.width <= MAX_AVATAR_DIMENSION &&
    size.height <= MAX_AVATAR_DIMENSION &&
    size.width * size.height <= MAX_AVATAR_PIXELS
  )
}

media.post("/avatars", requireUser, async (c) => {
  const request = c.req.raw
  contentLength(request, MAX_AVATAR_BYTES, "1 MB")
  const type = request.headers.get("content-type")
  if (!isAvatarType(type)) {
    throw new ApiError(
      400,
      "invalid_avatar",
      "Avatar must be a WebP or JPEG image of 1 MB or less",
    )
  }

  const bytes = new Uint8Array(await request.arrayBuffer())
  if (bytes.byteLength > MAX_AVATAR_BYTES) throw tooLarge("1 MB")
  if (!hasSafeDimensions(bytes, type)) {
    throw new ApiError(
      400,
      "invalid_avatar",
      "Avatar file contents are invalid",
    )
  }

  const id = crypto.randomUUID()
  const objectPath = `avatars/${id}.${AVATAR_TYPES[type].extension}`
  const reserved = await c.env.DB.prepare(RESERVE_AVATAR)
    .bind(id, c.get("user").id, objectPath, nowIso())
    .run()
  if (!reserved.meta.changes) {
    throw new ApiError(
      409,
      "avatar_limit_reached",
      `You can keep up to ${MAX_AVATARS_PER_USER} avatars`,
    )
  }

  try {
    await c.env.QUESTION_MEDIA.put(objectPath, bytes, {
      httpMetadata: {
        contentType: type,
        cacheControl: "public, max-age=31536000, immutable",
      },
    })
  } catch {
    await c.env.DB.prepare("DELETE FROM media_assets WHERE id = ?1")
      .bind(id)
      .run()
    throw new ApiError(503, "upload_failed", "Could not store this avatar")
  }

  await c.env.DB.prepare(
    "UPDATE media_assets SET status = 'ready', updated_at = ?1 WHERE id = ?2",
  )
    .bind(nowIso(), id)
    .run()

  return c.json({ id, objectPath })
})

media.get("/avatars", requireUser, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, object_path FROM media_assets
     WHERE owner_id = ?1 AND bucket_id = '${AVATAR_BUCKET}' AND status = 'ready'
     ORDER BY created_at DESC
     LIMIT ${MAX_AVATARS_PER_USER}`,
  )
    .bind(c.get("user").id)
    .all<{ id: string; object_path: string }>()
  return c.json(
    results.map((row) => ({ id: row.id, objectPath: row.object_path })),
  )
})
