import type { ExportData } from "./d1-transfer"

// A small export shaped like the real one: Postgres timestamps with
// microseconds, jsonb as objects, the live_sessions <-> session_players and
// questions <-> question_options cycles, and text that needs escaping.

const HOST = "00000000-0000-4000-8000-000000000001"
const EMAIL_ONLY = "00000000-0000-4000-8000-000000000002"
const GUEST = "00000000-0000-4000-8000-000000000003"
const GAME = "10000000-0000-4000-8000-000000000001"
const SECTION = "20000000-0000-4000-8000-000000000001"
const QUESTION = "30000000-0000-4000-8000-000000000001"
const OPTION_A = "40000000-0000-4000-8000-000000000001"
const OPTION_B = "40000000-0000-4000-8000-000000000002"
const VERSION = "50000000-0000-4000-8000-000000000001"
const ASSET = "60000000-0000-4000-8000-000000000001"
const SESSION = "70000000-0000-4000-8000-000000000001"
const HOST_PLAYER = "80000000-0000-4000-8000-000000000001"
const GUEST_PLAYER = "80000000-0000-4000-8000-000000000002"
const T = "2026-12-14T10:00:00.123456+00:00"

export const fixtureIds = { HOST, EMAIL_ONLY, GUEST, GAME, QUESTION, SESSION }

export function fixtureExport(): ExportData {
  return {
    exportedAt: "2026-12-16T12:00:00.000Z",
    authUsers: [
      {
        id: HOST,
        email: "Host@Gmail.com",
        is_anonymous: false,
        email_confirmed_at: "2026-08-17T07:52:30.479Z",
        raw_user_meta_data: {
          full_name: "Quiz Host",
          avatar_url: "https://example.test/a.png",
        },
        created_at: "2026-08-17T07:52:30.479Z",
        updated_at: "2026-12-16T14:59:29.102Z",
      },
      {
        id: EMAIL_ONLY,
        email: "family@gmail.com",
        is_anonymous: false,
        email_confirmed_at: "2026-09-01T10:00:00.000Z",
        raw_user_meta_data: {},
        created_at: "2026-09-01T10:00:00.000Z",
        updated_at: null,
      },
      {
        id: GUEST,
        email: null,
        is_anonymous: true,
        email_confirmed_at: null,
        raw_user_meta_data: null,
        created_at: "2026-12-14T09:59:00.000Z",
        updated_at: "2026-12-14T09:59:00.000Z",
      },
    ],
    authIdentities: [
      {
        id: "90000000-0000-4000-8000-000000000001",
        user_id: HOST,
        provider: "google",
        provider_id: "109876543210987654321",
        created_at: "2026-08-17T07:52:30.479Z",
        updated_at: "2026-12-16T14:59:29.102Z",
      },
      {
        id: "90000000-0000-4000-8000-000000000002",
        user_id: EMAIL_ONLY,
        provider: "email",
        provider_id: EMAIL_ONLY,
        created_at: "2026-09-01T10:00:00.000Z",
        updated_at: null,
      },
    ],
    tables: {
      "private.plan_definitions": [
        {
          plan_key: "free",
          max_active_rooms_per_account: 1,
          max_players_per_room: 10,
          is_active: true,
          created_at: T,
          max_storage_bytes: 524288000,
        },
      ],
      "private.question_type_catalog": [
        {
          type_key: "single_choice",
          label: "Single choice",
          is_enabled: true,
          created_at: T,
        },
      ],
      "private.game_mode_catalog": [
        {
          mode_key: "classic",
          label: "Classic quiz",
          is_enabled: true,
          created_at: T,
        },
      ],
      "private.retention_settings": [
        {
          job_key: "purge_trashed_games",
          is_armed: true,
          retain_interval: "30 days",
          updated_at: T,
        },
        {
          job_key: "mark_detached_media",
          is_armed: true,
          retain_interval: "1 day",
          updated_at: T,
        },
      ],
      "private.retention_runs": [
        {
          id: "a0000000-0000-4000-8000-000000000001",
          job_key: "purge_trashed_games",
          ran_at: T,
          was_armed: true,
          matched_count: 0,
          sample: [],
        },
      ],
      "private.account_plan_assignments": [],
      "private.usage_counters": [
        {
          account_id: HOST,
          period_start: "2026-12-01",
          counter_key: "rooms",
          value: 3,
        },
      ],
      "private.invite_lookup_attempts": [
        { user_id: GUEST, window_started_at: T, attempts: 1, updated_at: T },
      ],
      "private.translation_quota_windows": [],
      "public.games": [
        {
          id: GAME,
          owner_id: HOST,
          title: "Expansion X-mas quiz",
          created_at: T,
          updated_at: T,
          default_question_points: 1,
          default_section_intermission_seconds: 10,
          primary_locale: "ru",
          title_i18n: { ru: "Рождественский квиз", en: "Expansion X-mas quiz" },
          default_answer_reveal_seconds: 5,
          manual_question_advance: true,
          deleted_at: null,
          cover_key: "party",
          revision: 7,
          last_editor_id: HOST,
        },
      ],
      "public.game_sections": [
        {
          id: SECTION,
          game_id: GAME,
          position: 0,
          title: "Round 1",
          created_at: T,
          updated_at: T,
          intermission_mode: "inherit",
          intermission_seconds: null,
          title_i18n: {},
        },
      ],
      "public.questions": [
        {
          id: QUESTION,
          game_id: GAME,
          position: 0,
          prompt: "Who's on the\nphoto?",
          duration_seconds: 20,
          correct_option_id: OPTION_B,
          media: {
            path: "assets/photo.webp",
            kind: "image",
            width: 800,
            height: 600,
          },
          created_at: T,
          reveal_media: null,
          reveal_text: "It's 'Grandpa'",
          section_id: SECTION,
          points: 2,
          prompt_i18n: {},
          reveal_text_i18n: {},
        },
      ],
      "public.question_options": [
        {
          id: OPTION_A,
          question_id: QUESTION,
          position: 0,
          text: "Grandma",
          text_i18n: {},
        },
        {
          id: OPTION_B,
          question_id: QUESTION,
          position: 1,
          text: "Grandpa",
          text_i18n: {},
        },
      ],
      "public.game_versions": [
        {
          id: VERSION,
          game_id: GAME,
          revision: 7,
          state: "sealed",
          game_mode: "classic",
          content: {
            questions: [{ id: QUESTION, options: [OPTION_A, OPTION_B] }],
          },
          sealed_at: T,
          created_at: T,
          updated_at: T,
        },
      ],
      "public.media_assets": [
        {
          id: ASSET,
          owner_id: HOST,
          bucket_id: "pulse-quiz-question-media",
          object_path: "assets/photo.webp",
          status: "ready",
          scheduled_for_deletion_at: null,
          created_at: T,
          updated_at: T,
          size_bytes: 123456,
        },
      ],
      "public.live_sessions": [
        {
          id: SESSION,
          game_id: GAME,
          title: "Expansion X-mas quiz",
          invite_code: "ABC123",
          host_player_id: HOST_PLAYER,
          phase: "finished",
          current_question_index: 0,
          question_started_at: T,
          question_ends_at: T,
          created_by: HOST,
          created_at: T,
          updated_at: T,
          part_index: 0,
          part_count: 1,
          phase_started_at: T,
          phase_ends_at: null,
          paused_at: null,
          pause_remaining_ms: null,
          current_part_start_index: 0,
          current_part_end_index: 0,
          finished_at: T,
          game_version_id: VERSION,
          deleted_at: null,
          phase_revision: 12,
        },
      ],
      "public.session_players": [
        {
          id: HOST_PLAYER,
          session_id: SESSION,
          auth_user_id: HOST,
          display_name: "Host",
          role: "host",
          is_connected: false,
          joined_at: T,
          last_seen_at: T,
          score: 0,
          avatar_key: "avatar-01",
          avatar_asset_id: null,
        },
        {
          id: GUEST_PLAYER,
          session_id: SESSION,
          auth_user_id: GUEST,
          display_name: "Babushka",
          role: "player",
          is_connected: false,
          joined_at: T,
          last_seen_at: T,
          score: 2,
          avatar_key: "avatar-03",
          avatar_asset_id: null,
        },
      ],
      "public.answer_submissions": [
        {
          id: "b0000000-0000-4000-8000-000000000001",
          session_id: SESSION,
          question_id: QUESTION,
          player_id: GUEST_PLAYER,
          option_id: OPTION_B,
          submitted_at: T,
          is_correct: true,
          awarded_points: 2,
          part_index: 0,
        },
      ],
      "public.session_results": [
        {
          id: "c0000000-0000-4000-8000-000000000001",
          session_id: SESSION,
          leaderboard: [{ player_id: GUEST_PLAYER, score: 2, rank: 1 }],
          created_at: T,
        },
      ],
    },
  }
}
