// Generated pictures for mock mode. Question pictures are test cards: the
// corner triangles, the dashed safe area and the centre ring show at a glance
// whether a layout crops, letterboxes or stretches a picture.

import type { AvatarKey, QuestionMedia } from "@/types/domain"

export interface MockImageSpec {
  width: number
  height: number
  label: string
  hue: number
}

export const MOCK_IMAGES = {
  "16x9": { width: 1920, height: 1080, label: "16:9", hue: 205 },
  "4x3": { width: 1600, height: 1200, label: "4:3", hue: 150 },
  "3x2": { width: 1800, height: 1200, label: "3:2", hue: 30 },
  "21x9": { width: 2560, height: 1080, label: "21:9", hue: 265 },
  "3x1": { width: 3000, height: 1000, label: "3:1 panorama", hue: 185 },
  "1x1": { width: 1080, height: 1080, label: "1:1", hue: 330 },
  "4x5": { width: 1080, height: 1350, label: "4:5", hue: 10 },
  "3x4": { width: 1200, height: 1600, label: "3:4", hue: 95 },
  "2x3": { width: 1200, height: 1800, label: "2:3", hue: 45 },
  "9x16": { width: 1080, height: 1920, label: "9:16", hue: 285 },
  "9x19.5": { width: 1170, height: 2532, label: "phone screenshot", hue: 225 },
  "tiny-4x3": { width: 320, height: 240, label: "tiny 4:3", hue: 0 },
  "huge-3x2": { width: 6000, height: 4000, label: "huge 3:2", hue: 120 },
} satisfies Record<string, MockImageSpec>

export type MockImageKey = keyof typeof MOCK_IMAGES

const IMAGE_PATH_PREFIX = "mock/images/"

export function mockImageMedia(key: MockImageKey): QuestionMedia {
  const spec = MOCK_IMAGES[key]
  return {
    kind: "image",
    path: `${IMAGE_PATH_PREFIX}${key}.svg`,
    width: spec.width,
    height: spec.height,
  }
}

function svgDataUrl(svg: string) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

function round(value: number) {
  return Math.round(value * 10) / 10
}

export function testCardSvg({
  width: w,
  height: h,
  label,
  hue,
}: MockImageSpec) {
  const m = Math.min(w, h)
  const corner = round(m * 0.14)
  const line = round(Math.max(1, m * 0.004))
  const border = round(Math.max(2, m * 0.012))
  const inset = { x: round(w * 0.1), y: round(h * 0.1) }
  const grid: string[] = []

  for (let step = 1; step < 10; step += 1) {
    const x = round((w * step) / 10)
    const y = round((h * step) / 10)
    grid.push(`<line x1="${x}" y1="0" x2="${x}" y2="${h}"/>`)
    grid.push(`<line x1="0" y1="${y}" x2="${w}" y2="${y}"/>`)
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="hsl(${hue}, 70%, 52%)"/>
<stop offset="1" stop-color="hsl(${(hue + 50) % 360}, 75%, 26%)"/>
</linearGradient></defs>
<rect width="${w}" height="${h}" fill="url(#g)"/>
<g stroke="#fff" stroke-opacity="0.18" stroke-width="${line}">${grid.join("")}</g>
<rect x="${inset.x}" y="${inset.y}" width="${round(w - inset.x * 2)}" height="${round(h - inset.y * 2)}" fill="none" stroke="#fff" stroke-opacity="0.55" stroke-width="${line * 2}" stroke-dasharray="${line * 8} ${line * 6}"/>
<path d="M0 0H${corner}L0 ${corner}Z" fill="#ff4d4d"/>
<path d="M${w} 0V${corner}L${round(w - corner)} 0Z" fill="#ffd24d"/>
<path d="M${w} ${h}H${round(w - corner)}L${w} ${round(h - corner)}Z" fill="#4dff88"/>
<path d="M0 ${h}V${round(h - corner)}L${corner} ${h}Z" fill="#4db8ff"/>
<rect x="${border / 2}" y="${border / 2}" width="${w - border}" height="${h - border}" fill="none" stroke="#fff" stroke-width="${border}"/>
<circle cx="${w / 2}" cy="${h / 2}" r="${round(m * 0.34)}" fill="#fff" fill-opacity="0.12" stroke="#fff" stroke-opacity="0.7" stroke-width="${line * 2}"/>
<g fill="#fff" font-family="system-ui, sans-serif" text-anchor="middle">
<text x="${w / 2}" y="${round(h / 2 + m * 0.02)}" font-size="${round(m * 0.15)}" font-weight="800">${label}</text>
<text x="${w / 2}" y="${round(h / 2 + m * 0.13)}" font-size="${round(m * 0.065)}" font-weight="600" fill-opacity="0.85">${w} × ${h}</text>
</g>
</svg>`
}

const imageUrlCache = new Map<string, string>()

/** The test card for a seeded picture path, or null for any other path. */
export function mockImageUrl(path: string): string | null {
  if (!path.startsWith(IMAGE_PATH_PREFIX)) return null

  const key = path.slice(IMAGE_PATH_PREFIX.length).replace(/\.svg$/, "")
  if (!(key in MOCK_IMAGES)) return null

  const cached = imageUrlCache.get(key)
  if (cached) return cached

  const url = svgDataUrl(testCardSvg(MOCK_IMAGES[key as MockImageKey]))
  imageUrlCache.set(key, url)
  return url
}

/** A grey card for a path the mock cannot resolve, so a broken path shows. */
export function missingImageUrl(path: string) {
  const safePath = path.replace(/[<>&"]/g, "_")
  return svgDataUrl(
    testCardSvg({
      width: 1200,
      height: 900,
      label: "missing",
      hue: 220,
    }).replace("1200 × 900", safePath),
  )
}

const avatarFaces: Record<AvatarKey, { emoji: string; hue: number }> = {
  "avatar-01": { emoji: "🤖", hue: 210 },
  "avatar-02": { emoji: "🍄", hue: 0 },
  "avatar-03": { emoji: "🦊", hue: 28 },
  "avatar-04": { emoji: "🦉", hue: 140 },
  "avatar-05": { emoji: "🐱", hue: 265 },
  "avatar-06": { emoji: "🐙", hue: 320 },
}

const presetPathKeys: Record<string, AvatarKey> = {
  "v1/robot.webp": "avatar-01",
  "v1/mushroom.webp": "avatar-02",
  "v1/fox.webp": "avatar-03",
  "v1/owl.webp": "avatar-04",
  "v1/astronaut-cat.webp": "avatar-05",
  "v1/octopus.webp": "avatar-06",
}

export function avatarPresetUrl(path: string) {
  const face = avatarFaces[presetPathKeys[path] ?? "avatar-01"]
  return svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
<rect width="256" height="256" fill="hsl(${face.hue}, 70%, 82%)"/>
<circle cx="128" cy="150" r="96" fill="hsl(${face.hue}, 65%, 64%)"/>
<text x="128" y="170" font-size="120" text-anchor="middle">${face.emoji}</text>
</svg>`)
}

/** A portrait that stands in for a photo a player uploaded as an avatar. */
export function uploadedAvatarUrl(initials: string, hue: number) {
  return svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="hsl(${hue}, 60%, 70%)"/>
<stop offset="1" stop-color="hsl(${(hue + 40) % 360}, 60%, 35%)"/>
</linearGradient></defs>
<rect width="512" height="512" fill="url(#a)"/>
<circle cx="256" cy="200" r="110" fill="#f5d0b5"/>
<path d="M56 512c20-140 110-200 200-200s180 60 200 200Z" fill="#2b2b3a"/>
<text x="256" y="230" font-family="system-ui, sans-serif" font-size="90" font-weight="800" text-anchor="middle" fill="#2b2b3a">${initials}</text>
</svg>`)
}
