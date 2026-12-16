-- D1 schema ported from the Supabase migrations (see docs/cloudflare-migration.md).
--
-- Conventions, so data copied from Postgres and rows written by the Worker
-- compare and sort the same way:
--   * ids are UUID strings; the copy keeps every Postgres id unchanged.
--   * timestamps are ISO 8601 UTC strings with milliseconds, exactly what
--     `Date.prototype.toISOString()` returns ("2026-12-16T11:23:31.123Z").
--     Better Auth writes its own dates in this format on SQLite.
--   * booleans are INTEGER 0/1; JSON is TEXT checked with json_valid().
--   * Postgres enums and ANY(ARRAY[...]) checks become CHECK (... IN (...)).
--
-- D1 always enforces foreign keys. The cycles that Postgres resolved with
-- DEFERRABLE constraints (questions <-> question_options,
-- live_sessions <-> session_players) are DEFERRABLE INITIALLY DEFERRED here,
-- which holds inside one db.batch(). `wrangler d1 execute --file` checks each
-- statement on its own, so the copy inserts the cycle columns as NULL and
-- sets them after every row is in.
-- SQLite cannot defer UNIQUE constraints, so writers that reorder positions
-- must move rows through free positions instead of swapping in one statement.

-- Better Auth core tables, plus `isAnonymous` from the anonymous plugin.
-- Column names are Better Auth's own field names.
CREATE TABLE "user" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL UNIQUE,
  "emailVerified" INTEGER NOT NULL DEFAULT 0,
  "image" TEXT,
  "createdAt" DATE NOT NULL,
  "updatedAt" DATE NOT NULL,
  "isAnonymous" INTEGER DEFAULT 0
);

CREATE TABLE "session" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "expiresAt" DATE NOT NULL,
  "token" TEXT NOT NULL UNIQUE,
  "createdAt" DATE NOT NULL,
  "updatedAt" DATE NOT NULL,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "userId" TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE
);
CREATE INDEX "session_userId_idx" ON "session" ("userId");

CREATE TABLE "account" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "accountId" TEXT NOT NULL,
  "providerId" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "accessToken" TEXT,
  "refreshToken" TEXT,
  "idToken" TEXT,
  "accessTokenExpiresAt" DATE,
  "refreshTokenExpiresAt" DATE,
  "scope" TEXT,
  "password" TEXT,
  "createdAt" DATE NOT NULL,
  "updatedAt" DATE NOT NULL
);
CREATE INDEX "account_userId_idx" ON "account" ("userId");
CREATE UNIQUE INDEX "account_provider_account_key" ON "account" ("providerId", "accountId");

CREATE TABLE "verification" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "identifier" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "expiresAt" DATE NOT NULL,
  "createdAt" DATE NOT NULL,
  "updatedAt" DATE NOT NULL
);
CREATE INDEX "verification_identifier_idx" ON "verification" ("identifier");

-- Plans, quotas and catalogs (Postgres schema `private`).

CREATE TABLE plan_definitions (
  plan_key TEXT NOT NULL PRIMARY KEY,
  max_active_rooms_per_account INTEGER CHECK (max_active_rooms_per_account IS NULL OR max_active_rooms_per_account > 0),
  max_players_per_room INTEGER CHECK (max_players_per_room IS NULL OR max_players_per_room > 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  max_storage_bytes INTEGER CHECK (max_storage_bytes IS NULL OR max_storage_bytes > 0)
) STRICT;

CREATE TABLE account_plan_assignments (
  account_id TEXT NOT NULL PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  plan_key TEXT NOT NULL REFERENCES plan_definitions (plan_key),
  assigned_at TEXT NOT NULL,
  expires_at TEXT
) STRICT;
CREATE INDEX account_plan_assignments_plan_key_idx ON account_plan_assignments (plan_key);

CREATE TABLE usage_counters (
  account_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  period_start TEXT NOT NULL,
  counter_key TEXT NOT NULL,
  value INTEGER NOT NULL DEFAULT 0 CHECK (value >= 0),
  PRIMARY KEY (account_id, period_start, counter_key)
) STRICT;

CREATE TABLE question_type_catalog (
  type_key TEXT NOT NULL PRIMARY KEY,
  label TEXT NOT NULL,
  is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE game_mode_catalog (
  mode_key TEXT NOT NULL PRIMARY KEY,
  label TEXT NOT NULL,
  is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
  created_at TEXT NOT NULL
) STRICT;

-- `retain_interval` was a Postgres interval; every value is whole days.
CREATE TABLE retention_settings (
  job_key TEXT NOT NULL PRIMARY KEY,
  is_armed INTEGER NOT NULL DEFAULT 0 CHECK (is_armed IN (0, 1)),
  retain_days INTEGER NOT NULL CHECK (retain_days >= 1),
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE retention_runs (
  id TEXT NOT NULL PRIMARY KEY,
  job_key TEXT NOT NULL REFERENCES retention_settings (job_key) ON DELETE CASCADE,
  ran_at TEXT NOT NULL,
  was_armed INTEGER NOT NULL CHECK (was_armed IN (0, 1)),
  matched_count INTEGER NOT NULL,
  sample TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(sample))
) STRICT;
CREATE INDEX retention_runs_job_key_ran_at_idx ON retention_runs (job_key, ran_at DESC);

CREATE TABLE invite_lookup_attempts (
  user_id TEXT NOT NULL PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  window_started_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE translation_quota_windows (
  user_id TEXT NOT NULL PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  window_started_at TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0 CHECK (requests >= 0),
  updated_at TEXT NOT NULL
) STRICT;

-- Quizzes.

CREATE TABLE games (
  id TEXT NOT NULL PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  default_question_points INTEGER NOT NULL DEFAULT 1 CHECK (default_question_points BETWEEN 1 AND 10),
  default_section_intermission_seconds INTEGER NOT NULL DEFAULT 10 CHECK (default_section_intermission_seconds BETWEEN 0 AND 300),
  primary_locale TEXT NOT NULL DEFAULT 'en' CHECK (primary_locale IN ('en', 'ru', 'be', 'pl')),
  title_i18n TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(title_i18n)),
  default_answer_reveal_seconds INTEGER NOT NULL DEFAULT 5 CHECK (default_answer_reveal_seconds BETWEEN 1 AND 300),
  manual_question_advance INTEGER NOT NULL DEFAULT 0 CHECK (manual_question_advance IN (0, 1)),
  deleted_at TEXT,
  cover_key TEXT CHECK (cover_key IN (
    'globe', 'history', 'music', 'film', 'nature', 'animals', 'science', 'space',
    'food', 'sports', 'books', 'family', 'party', 'pictures', 'travel', 'plants',
    'art', 'cars', 'games', 'weather', 'quiz', 'star', 'cup', 'puzzle'
  )),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  last_editor_id TEXT
) STRICT;
CREATE INDEX games_owner_id_idx ON games (owner_id);
CREATE INDEX games_owner_active_idx ON games (owner_id, updated_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE game_sections (
  id TEXT NOT NULL PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  intermission_mode TEXT NOT NULL DEFAULT 'inherit' CHECK (intermission_mode IN ('inherit', 'timer', 'manual')),
  intermission_seconds INTEGER CHECK (intermission_seconds IS NULL OR intermission_seconds BETWEEN 0 AND 300),
  title_i18n TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(title_i18n))
) STRICT;
CREATE INDEX game_sections_game_id_idx ON game_sections (game_id);
CREATE UNIQUE INDEX game_sections_game_id_position_key ON game_sections (game_id, position);

CREATE TABLE questions (
  id TEXT NOT NULL PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  prompt TEXT NOT NULL,
  duration_seconds INTEGER NOT NULL DEFAULT 20 CHECK (duration_seconds BETWEEN 5 AND 300),
  correct_option_id TEXT,
  media TEXT CHECK (media IS NULL OR json_valid(media)),
  created_at TEXT NOT NULL,
  reveal_media TEXT CHECK (reveal_media IS NULL OR json_valid(reveal_media)),
  reveal_text TEXT,
  section_id TEXT NOT NULL REFERENCES game_sections (id) ON DELETE CASCADE,
  points INTEGER NOT NULL DEFAULT 1 CHECK (points BETWEEN 1 AND 10),
  prompt_i18n TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(prompt_i18n)),
  reveal_text_i18n TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(reveal_text_i18n)),
  FOREIGN KEY (id, correct_option_id) REFERENCES question_options (question_id, id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE INDEX questions_game_id_idx ON questions (game_id);
CREATE UNIQUE INDEX questions_game_id_position_key ON questions (game_id, position);
CREATE INDEX questions_section_id_idx ON questions (section_id);
CREATE INDEX questions_media_path_idx ON questions (json_extract(media, '$.path'));
CREATE INDEX questions_reveal_media_path_idx ON questions (json_extract(reveal_media, '$.path'));

CREATE TABLE question_options (
  id TEXT NOT NULL PRIMARY KEY,
  question_id TEXT NOT NULL REFERENCES questions (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  position INTEGER NOT NULL CHECK (position >= 0),
  text TEXT NOT NULL,
  text_i18n TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(text_i18n))
) STRICT;
CREATE UNIQUE INDEX question_options_question_id_id_key ON question_options (question_id, id);
CREATE UNIQUE INDEX question_options_question_id_position_key ON question_options (question_id, position);

CREATE TABLE game_versions (
  id TEXT NOT NULL PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  state TEXT NOT NULL CHECK (state IN ('draft', 'sealed')),
  game_mode TEXT NOT NULL DEFAULT 'classic',
  content TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(content)),
  sealed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX game_versions_game_id_revision_key ON game_versions (game_id, revision);
CREATE INDEX game_versions_game_id_state_idx ON game_versions (game_id, state, revision DESC);
CREATE UNIQUE INDEX game_versions_one_draft_per_game_idx ON game_versions (game_id) WHERE state = 'draft';

CREATE TABLE media_assets (
  id TEXT NOT NULL PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  bucket_id TEXT NOT NULL DEFAULT 'pulse-quiz-question-media',
  object_path TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'scheduled_for_deletion')),
  scheduled_for_deletion_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0)
) STRICT;
CREATE UNIQUE INDEX media_assets_bucket_id_object_path_key ON media_assets (bucket_id, object_path);
CREATE INDEX media_assets_object_path_idx ON media_assets (object_path);
CREATE INDEX media_assets_owner_status_idx ON media_assets (owner_id, status, created_at DESC);

-- Live games. During a game the LiveSession Durable Object owns this state;
-- these rows are its history and the invite-code lookup.

CREATE TABLE live_sessions (
  id TEXT NOT NULL PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  invite_code TEXT NOT NULL UNIQUE CHECK (length(invite_code) BETWEEN 6 AND 16 AND invite_code NOT GLOB '*[^A-Z0-9]*'),
  host_player_id TEXT REFERENCES session_players (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  phase TEXT NOT NULL DEFAULT 'lobby' CHECK (phase IN (
    'lobby', 'question_active', 'question_closed', 'results', 'finished',
    'answer_reveal', 'round_summary', 'round_leaderboard', 'answer_transition'
  )),
  current_question_index INTEGER NOT NULL DEFAULT 0 CHECK (current_question_index >= 0),
  question_started_at TEXT,
  question_ends_at TEXT,
  created_by TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  part_index INTEGER NOT NULL DEFAULT 0,
  part_count INTEGER NOT NULL DEFAULT 1,
  phase_started_at TEXT NOT NULL,
  phase_ends_at TEXT,
  paused_at TEXT,
  pause_remaining_ms INTEGER CHECK (pause_remaining_ms IS NULL OR pause_remaining_ms >= 0),
  current_part_start_index INTEGER NOT NULL DEFAULT 0,
  current_part_end_index INTEGER NOT NULL DEFAULT 0,
  finished_at TEXT,
  game_version_id TEXT REFERENCES game_versions (id) ON DELETE RESTRICT,
  deleted_at TEXT,
  phase_revision INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX live_sessions_created_by_idx ON live_sessions (created_by);
CREATE INDEX live_sessions_game_id_idx ON live_sessions (game_id);
CREATE INDEX live_sessions_game_version_id_idx ON live_sessions (game_version_id);
CREATE INDEX live_sessions_host_player_id_idx ON live_sessions (host_player_id);
CREATE UNIQUE INDEX live_sessions_one_active_per_game_idx ON live_sessions (game_id) WHERE phase <> 'finished';

CREATE TABLE session_players (
  id TEXT NOT NULL PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES live_sessions (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  auth_user_id TEXT REFERENCES "user" ("id") ON DELETE SET NULL,
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 32),
  role TEXT NOT NULL CHECK (role IN ('host', 'player')),
  is_connected INTEGER NOT NULL DEFAULT 1 CHECK (is_connected IN (0, 1)),
  joined_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0 CHECK (score >= 0),
  avatar_key TEXT NOT NULL DEFAULT 'avatar-01' CHECK (avatar_key IN (
    'avatar-01', 'avatar-02', 'avatar-03', 'avatar-04', 'avatar-05', 'avatar-06'
  )),
  avatar_asset_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL
) STRICT;
CREATE INDEX session_players_auth_user_id_idx ON session_players (auth_user_id);
CREATE INDEX session_players_avatar_asset_id_idx ON session_players (avatar_asset_id) WHERE avatar_asset_id IS NOT NULL;
CREATE UNIQUE INDEX session_players_session_id_auth_user_id_key ON session_players (session_id, auth_user_id);
CREATE INDEX session_players_session_id_score_joined_at_idx ON session_players (session_id, score DESC, joined_at);

CREATE TABLE answer_submissions (
  id TEXT NOT NULL PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES live_sessions (id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES questions (id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES session_players (id) ON DELETE CASCADE,
  option_id TEXT REFERENCES question_options (id) ON DELETE SET NULL,
  submitted_at TEXT NOT NULL,
  is_correct INTEGER NOT NULL DEFAULT 0 CHECK (is_correct IN (0, 1)),
  awarded_points INTEGER NOT NULL DEFAULT 0 CHECK (awarded_points >= 0),
  part_index INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX answer_submissions_session_id_question_id_player_id_key ON answer_submissions (session_id, question_id, player_id);
CREATE INDEX answer_submissions_option_id_idx ON answer_submissions (option_id);
CREATE INDEX answer_submissions_player_id_idx ON answer_submissions (player_id);
CREATE INDEX answer_submissions_question_id_idx ON answer_submissions (question_id);
CREATE INDEX answer_submissions_session_part_idx ON answer_submissions (session_id, part_index);

CREATE TABLE session_results (
  id TEXT NOT NULL PRIMARY KEY,
  session_id TEXT NOT NULL UNIQUE REFERENCES live_sessions (id) ON DELETE CASCADE,
  leaderboard TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(leaderboard)),
  created_at TEXT NOT NULL
) STRICT;
