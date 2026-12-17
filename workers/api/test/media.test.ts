import { env } from "cloudflare:test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { fixtureIds } from "../../../scripts/d1-transfer.fixture"
import {
  call,
  callJson,
  CookieJar,
  count,
  fakeExternalServices,
  sessionUser,
  signedInHost,
  signInAsGuest,
} from "./client"
import { importFixture } from "./seed"

// Media URLs, uploads and avatars against the fixture: the host's quiz uses
// assets/photo.webp, and its one game has finished.

// Response bodies are checked by value; their nested shape is the API's.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- see above
type Json = Record<string, any>

const { HOST, SESSION } = fixtureIds
const OTHER_HOST = { sub: "200000000000000000001", email: "family@gmail.com" }
const PHOTO = "assets/photo.webp"

beforeEach(async () => {
  await importFixture()
  fakeExternalServices()
})

afterEach(() => {
  vi.restoreAllMocks()
})

function png(size = 32) {
  const bytes = new Uint8Array(size)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return bytes
}

// A 64x64 lossless WebP header: RIFF, WEBP, and a VP8L chunk.
function webp() {
  const bytes = new Uint8Array(26)
  const ascii = (offset: number, text: string) =>
    bytes.set(new TextEncoder().encode(text), offset)
  ascii(0, "RIFF")
  bytes.set([18, 0, 0, 0], 4)
  ascii(8, "WEBP")
  ascii(12, "VP8L")
  bytes.set([5, 0, 0, 0], 16)
  bytes.set([0x2f, 63, 192, 15, 0], 20)
  return bytes
}

// A 64x48 baseline JPEG header: SOI, an APP0 segment, then SOF0.
function jpeg() {
  return new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, 0xff, 0xc0, 0x00, 0x11,
    0x08, 0x00, 0x30, 0x00, 0x40, 0x03,
  ])
}

function upload(jar: CookieJar, path: string, bytes: Uint8Array, type: string) {
  return call(path, jar, {
    method: path === "/api/avatars" ? "POST" : "PUT",
    headers: { "content-type": type, "content-length": String(bytes.length) },
    body: bytes,
  })
}

async function guestJar() {
  const jar = new CookieJar()
  await signInAsGuest(jar)
  return { jar, id: (await sessionUser(jar))!.id }
}

async function seat(userId: string, avatarAssetId: string | null = null) {
  await env.DB.prepare(
    `INSERT INTO session_players (id, session_id, auth_user_id, display_name, role, joined_at, last_seen_at, avatar_asset_id)
     VALUES (?1, ?2, ?3, 'Guest', 'player', ?4, ?4, ?5)`,
  )
    .bind(
      crypto.randomUUID(),
      SESSION,
      userId,
      new Date().toISOString(),
      avatarAssetId,
    )
    .run()
}

const reopenGame = () =>
  env.DB.prepare("UPDATE live_sessions SET phase = 'lobby' WHERE id = ?1")
    .bind(SESSION)
    .run()

describe("media URLs", () => {
  it("signs a short-lived R2 URL for the quiz owner", async () => {
    const host = await signedInHost()
    const { status, body } = await callJson<Json>(
      "/api/media/urls",
      host,
      "POST",
      { paths: [PHOTO] },
    )
    const url = new URL(body.urls[PHOTO].url)

    expect(status).toBe(200)
    expect(url.host).toBe(`${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`)
    expect(url.pathname).toBe(`/${env.QUESTION_MEDIA_BUCKET}/${PHOTO}`)
    expect(url.searchParams.get("X-Amz-Expires")).toBe("7200")
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/)
    expect(body.legacy).toEqual([])
  })

  it("refuses another host and unknown paths", async () => {
    const other = await signedInHost(OTHER_HOST)

    const forbidden = await callJson<Json>("/api/media/urls", other, "POST", {
      paths: [PHOTO],
    })
    const unknown = await callJson<Json>("/api/media/urls", other, "POST", {
      paths: ["assets/missing.webp"],
    })

    expect(forbidden.status).toBe(403)
    expect(unknown.status).toBe(404)
  })

  it("lets a player see media only while their game runs", async () => {
    const guest = await guestJar()
    await seat(guest.id)
    const ask = () =>
      callJson("/api/media/urls", guest.jar, "POST", {
        paths: [PHOTO],
        sessionId: SESSION,
      })

    const finished = await ask()
    await reopenGame()
    const running = await ask()

    expect(finished.status).toBe(403)
    expect(running.status).toBe(200)
  })
})

describe("question media upload", () => {
  it("streams the file to R2 and records it", async () => {
    const host = await signedInHost()
    const bytes = png()

    const response = await upload(
      host,
      "/api/media/upload?width=640&height=480",
      bytes,
      "image/png",
    )
    const body = (await response.json()) as Json
    const stored = await env.QUESTION_MEDIA.get(body.path)
    const row = await env.DB.prepare(
      "SELECT owner_id, status, size_bytes FROM media_assets WHERE id = ?1",
    )
      .bind(body.assetId)
      .first()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ kind: "image", width: 640, height: 480 })
    expect(body.path).toMatch(/^assets\/[0-9a-f-]{36}\.png$/)
    expect(new Uint8Array(await stored!.arrayBuffer())).toEqual(bytes)
    expect(stored!.httpMetadata?.contentType).toBe("image/png")
    expect(row).toEqual({ owner_id: HOST, status: "ready", size_bytes: 32 })
  })

  it("refuses a file whose bytes do not match its type", async () => {
    const host = await signedInHost()

    const response = await upload(host, "/api/media/upload", png(), "video/mp4")

    expect(response.status).toBe(400)
    expect(await count("SELECT count(*) AS n FROM media_assets")).toBe(1)
  })

  it("refuses a file over 25 MB before reading it", async () => {
    const host = await signedInHost()

    const response = await call("/api/media/upload", host, {
      method: "PUT",
      headers: {
        "content-type": "image/png",
        "content-length": String(25 * 1024 * 1024 + 1),
      },
      body: png(),
    })

    expect(response.status).toBe(413)
  })

  it("refuses an upload past the storage quota", async () => {
    const host = await signedInHost()
    await env.DB.prepare(
      "UPDATE plan_definitions SET max_storage_bytes = 123460 WHERE plan_key = 'free'",
    ).run()

    const response = await upload(host, "/api/media/upload", png(), "image/png")
    const body = (await response.json()) as Json

    expect(response.status).toBe(409)
    expect(body.error).toMatchObject({
      code: "storage_quota_reached",
      usedBytes: 123456,
      limitBytes: 123460,
    })
  })

  it("is for hosts only", async () => {
    const guest = await guestJar()

    const response = await upload(
      guest.jar,
      "/api/media/upload",
      png(),
      "image/png",
    )

    expect(response.status).toBe(403)
  })
})

describe("avatars", () => {
  it("lets a guest upload an avatar that the game's players can see", async () => {
    const guest = await guestJar()
    const host = await signedInHost()
    const stranger = await signedInHost(OTHER_HOST)

    const response = await upload(
      guest.jar,
      "/api/avatars",
      webp(),
      "image/webp",
    )
    const avatar = (await response.json()) as Json
    await seat(guest.id, avatar.id)
    const listed = await callJson<Json[]>("/api/avatars", guest.jar)
    const ask = (jar: CookieJar) =>
      callJson("/api/media/urls", jar, "POST", { paths: [avatar.objectPath] })

    expect(response.status).toBe(200)
    expect(avatar.objectPath).toBe(`avatars/${avatar.id}.webp`)
    expect(listed.body).toEqual([avatar])
    expect((await ask(guest.jar)).status).toBe(200)
    expect((await ask(host)).status).toBe(200)
    expect((await ask(stranger)).status).toBe(403)
  })

  it("takes a JPEG avatar from a browser that cannot encode WebP", async () => {
    const guest = await guestJar()

    const response = await upload(
      guest.jar,
      "/api/avatars",
      jpeg(),
      "image/jpeg",
    )
    const avatar = (await response.json()) as Json

    expect(response.status).toBe(200)
    expect(avatar.objectPath).toBe(`avatars/${avatar.id}.jpg`)
    expect(
      (await env.QUESTION_MEDIA.head(avatar.objectPath))?.httpMetadata,
    ).toMatchObject({ contentType: "image/jpeg" })
  })

  it("refuses an image that is not what it claims to be", async () => {
    const guest = await guestJar()

    const response = await upload(
      guest.jar,
      "/api/avatars",
      png(),
      "image/webp",
    )

    expect(response.status).toBe(400)
  })

  it("keeps at most 10 avatars per player", async () => {
    const guest = await guestJar()
    for (let index = 0; index < 10; index += 1) {
      expect(
        (await upload(guest.jar, "/api/avatars", webp(), "image/webp")).status,
      ).toBe(200)
    }

    const response = await upload(
      guest.jar,
      "/api/avatars",
      webp(),
      "image/webp",
    )

    expect(response.status).toBe(409)
  })
})
