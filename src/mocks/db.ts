// The in-memory database behind mock mode. Rows keep the snake_case shape of
// the Supabase tables, so the app's own normalizers run on them unchanged.
// State persists in localStorage, and every tab of the browser shares it.

import type { GameWithQuestionsRow, I18nMapRow } from "@/types/dbRows"
import type { AvatarKey, SessionPhase } from "@/types/domain"

import { coverKeys } from "@/lib/quizCover"
import { createSeed } from "@/mocks/seed"

export interface MockUser {
  id: string
  email: string | null
  isAnonymous: boolean
  createdAt: string
}

export type MockGame = GameWithQuestionsRow & {
  title_i18n: I18nMapRow
  deleted_at: string | null
  /** The builder window that made the latest revision. */
  last_editor_id?: string | null
}

export interface MockSession {
  id: string
  game_id: string
  invite_code: string
  title: string
  created_by: string
  host_player_id: string | null
  phase: SessionPhase
  phase_revision: number
  current_question_index: number
  part_index: number
  part_count: number
  current_part_start_index: number
  current_part_end_index: number
  question_started_at: string | null
  question_ends_at: string | null
  phase_started_at: string | null
  phase_ends_at: string | null
  paused_at: string | null
  pause_remaining_ms: number | null
  finished_at: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
}

export interface MockPlayer {
  id: string
  session_id: string
  auth_user_id: string
  display_name: string
  avatar_key: AvatarKey
  avatar_asset_id: string | null
  role: "host" | "player"
  joined_at: string
  last_seen_at: string
  is_connected: boolean
  score: number
  /** Seeded players stay online without sending presence. */
  is_bot: boolean
}

export interface MockAnswer {
  id: string
  session_id: string
  question_id: string
  player_id: string
  option_id: string
  is_correct: boolean
  awarded_points: number
  part_index: number
  submitted_at: string
}

export interface MockMediaAsset {
  id: string
  owner_id: string
  bucket_id: "question-media" | "player-avatars"
  object_path: string
  status: "ready" | "deleting"
  size_bytes: number
  created_at: string
  /** Small uploads keep their bytes here so they survive a reload. */
  data_url: string | null
}

export interface MockDb {
  version: number
  users: MockUser[]
  games: MockGame[]
  sessions: MockSession[]
  players: MockPlayer[]
  answers: MockAnswer[]
  mediaAssets: MockMediaAsset[]
}

export interface MockSettings {
  /** Question and break timers run ten minutes, so a screen holds still. */
  longTimers: boolean
  /** Every request takes 1.5 s, so loading states stay on screen. */
  slowNetwork: boolean
  panelOpen: boolean
}

const DB_VERSION = 1
const DB_KEY = "pulse-quiz:mock-db"
const SETTINGS_KEY = "pulse-quiz:mock-settings"

const defaultSettings: MockSettings = {
  longTimers: false,
  slowNetwork: false,
  panelOpen: false,
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

// A missing field predates covers. Explicit null means automatic selection.
function assignMissingCovers(database: MockDb) {
  let changed = false
  for (const game of database.games) {
    if (game.cover_key !== undefined) continue
    game.cover_key = coverKeys[Math.floor(Math.random() * coverKeys.length)]
    changed = true
  }
  return changed
}

function loadDb(): MockDb {
  const stored = readJson<MockDb>(DB_KEY)
  const database = stored?.version === DB_VERSION ? stored : createSeed()
  if (assignMissingCovers(database) || database !== stored) {
    localStorage.setItem(DB_KEY, JSON.stringify(database))
  }
  return database
}

export let db: MockDb = loadDb()

export function saveDb() {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(db))
  } catch (error) {
    console.warn("[mock] could not persist the mock database", error)
  }
}

/** Reads the state another tab saved. */
export function reloadDb() {
  db = loadDb()
}

export function resetDb() {
  db = createSeed()
  assignMissingCovers(db)
  saveDb()
}

export function getSettings(): MockSettings {
  return {
    ...defaultSettings,
    ...readJson<Partial<MockSettings>>(SETTINGS_KEY),
  }
}

export function updateSettings(patch: Partial<MockSettings>) {
  localStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify({ ...getSettings(), ...patch }),
  )
}

export function uuid() {
  return crypto.randomUUID()
}

export function nowIso(offsetMs = 0) {
  return new Date(Date.now() + offsetMs).toISOString()
}

export function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

/** Simulated round trip for anything that would cross the network. */
export function networkDelay() {
  return delay(getSettings().slowNetwork ? 1500 : 60 + Math.random() * 90)
}
