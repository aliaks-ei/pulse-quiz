-- Game integrity and data safety.
--
-- 1. Saving a quiz updated nothing in place: it deleted every question and
--    inserted it again, and answer_submissions.question_id cascades, so each
--    save erased the quiz's whole answer history. Questions, sections and
--    options are now updated by id, and only the ones the host removed are
--    deleted. A quiz with an unfinished game cannot be saved at all, because a
--    live game reads the quiz's current questions.
-- 2. Any participant could read every submission in their session, with the
--    chosen option and whether it was right, while the question was open.
--    Players now read only their own rows.
-- 3. The browser roles held INSERT, UPDATE, DELETE and TRUNCATE on every table
--    and the games policy was FOR ALL, so a host's token could hard-delete a
--    quiz past the trash. Browser writes now go through RPCs only. Deleting a
--    game from history is a soft delete.
-- 5. Direct media_assets writes let a host zero size_bytes to pass the storage
--    quota, or add a row for someone else's object path. Only the Edge
--    Functions (service role) write that table now.
-- 6. game_versions was captured for every game and never read. The edit lock
--    in (1) keeps a live game's questions stable, so capture stops. Existing
--    rows are kept.
-- 8. Points reached session_players.score the moment an answer was submitted,
--    and that update streams to every player, so a correct answer showed
--    before the reveal. Points are now added when the answer is revealed.
--
-- Also: a joiner can no longer become host, and a wrong invite code counts
-- against the invite quota. It used to raise, which rolled the count back.
--
-- Apply while no game is running: a game already past a submission would add
-- those points a second time at its reveal.

-- 3. Browser writes ------------------------------------------------------------

revoke insert, update, delete, truncate, references, trigger
  on all tables in schema public from anon, authenticated;

alter default privileges for role postgres in schema public
  revoke insert, update, delete, truncate, references, trigger
  on tables from anon, authenticated;

drop policy "game owners can manage games" on public.games;

create policy "game owners can read games" on public.games
  for select to authenticated
  using (
    (select auth.uid()) = owner_id
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) is false
  );

drop policy "media_assets_can_be_created_by_the_owner" on public.media_assets;
drop policy "media_assets_can_be_updated_by_the_owner" on public.media_assets;

-- Never granted to a browser role, and a hard delete is what this migration
-- removes. The retention job keeps its own copy of the deletion.
drop function public.delete_game_cascade(uuid);

-- 2. Own submissions only --------------------------------------------------------

drop policy "session participants can read submissions" on public.answer_submissions;

create policy "players can read their own submissions" on public.answer_submissions
  for select to authenticated
  using (
    exists (
      select 1
      from public.session_players player
      where player.id = answer_submissions.player_id
        and player.auth_user_id = (select auth.uid())
    )
  );

-- 6. No more version capture -----------------------------------------------------

drop trigger trg_live_sessions_assign_version on public.live_sessions;
drop function private.assign_live_session_version();
drop function private.capture_game_version(uuid);

-- 3. Soft-deleted sessions -------------------------------------------------------
--
-- Restore one with: update public.live_sessions set deleted_at = null where id = ...;

alter table public.live_sessions add column deleted_at timestamptz;

create or replace function public.cancel_session(p_session_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.live_sessions%rowtype;
begin
  perform public.require_permanent_user();

  select ls.*
  into v_session
  from public.live_sessions ls
  join public.games g on g.id = ls.game_id
  where ls.id = p_session_id
    and g.owner_id = (select auth.uid());

  if v_session.id is null then
    raise exception 'Session not found or not owned by current user';
  end if;

  -- An open room ends first, so its players leave the lobby and the room
  -- stops counting against the active-room limit.
  if v_session.phase <> 'finished' then
    perform public.finish_session(v_session.id);
  end if;

  update public.live_sessions
  set deleted_at = coalesce(deleted_at, now())
  where id = v_session.id;

  return true;
end;
$$;

create or replace function public.can_read_session(p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.live_sessions ls
    where ls.id = p_session_id
      and ls.deleted_at is null
      and (
        ls.created_by = (select auth.uid())
        or exists (
          select 1
          from public.session_players sp
          where sp.session_id = ls.id
            and sp.auth_user_id = (select auth.uid())
        )
      )
  );
$$;

create or replace function public.list_past_sessions(
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (
  session_id uuid,
  game_id uuid,
  title text,
  primary_locale text,
  title_i18n jsonb,
  invite_code text,
  phase public.session_phase,
  finished_at timestamptz,
  player_count integer,
  winner_name text,
  top_score integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_limit integer := greatest(coalesce(p_limit, 25), 1);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  perform public.require_permanent_user();

  return query
  with active_per_game as (
    select distinct on (ls.game_id) ls.id as active_session_id
    from public.live_sessions ls
    join public.games g on g.id = ls.game_id
    where g.owner_id = (select auth.uid())
      and ls.phase <> 'finished'
    order by ls.game_id, ls.updated_at desc, ls.created_at desc
  )
  select
    ls.id as session_id,
    ls.game_id,
    ls.title,
    g.primary_locale,
    g.title_i18n,
    ls.invite_code,
    ls.phase,
    coalesce(ls.finished_at, ls.updated_at) as finished_at,
    (
      select count(*)::integer
      from public.session_players sp
      where sp.session_id = ls.id
        and sp.role = 'player'
    ) as player_count,
    winner.display_name as winner_name,
    winner.score as top_score
  from public.live_sessions ls
  join public.games g on g.id = ls.game_id
  left join lateral (
    select sp.display_name, sp.score
    from public.session_players sp
    where sp.session_id = ls.id
      and sp.role = 'player'
    order by sp.score desc, sp.joined_at asc
    limit 1
  ) winner on true
  where g.owner_id = (select auth.uid())
    and ls.deleted_at is null
    and ls.id not in (select apg.active_session_id from active_per_game apg)
  order by coalesce(ls.finished_at, ls.updated_at) desc, ls.created_at desc
  limit v_limit
  offset v_offset;
end;
$$;

-- Minor: invite lookups ------------------------------------------------------------
--
-- An unknown code returns null instead of raising. A raise rolls back the
-- whole call, the quota increment with it, so wrong guesses were never
-- counted. The browser turns null into the same "Invalid invite code" error.

create or replace function public.get_invite_session_summary(p_invite_code text)
returns jsonb
language plpgsql
security definer
set search_path = private, public, pg_temp
as $$
declare
  v_session public.live_sessions%rowtype;
begin
  perform private.consume_invite_lookup_quota();

  select *
  into v_session
  from public.live_sessions ls
  where ls.invite_code = upper(btrim(p_invite_code))
    and ls.deleted_at is null;

  if v_session.id is null then
    return null;
  end if;

  v_session := public.sync_live_session_phase(v_session.id);

  return jsonb_build_object(
    'sessionId', v_session.id,
    'title', v_session.title,
    'inviteCode', v_session.invite_code,
    'phase', v_session.phase,
    'isJoinable', v_session.phase = 'lobby',
    'createdAt', v_session.created_at,
    'updatedAt', v_session.updated_at
  );
end;
$$;

create or replace function public.join_or_resume_session(
  p_invite_code text,
  p_display_name text,
  p_avatar_key text default 'avatar-01',
  p_resume_player_id uuid default null,
  p_avatar_asset_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.live_sessions%rowtype;
  v_player public.session_players%rowtype;
  v_display_name text;
  v_avatar_key text;
  v_avatar_asset_id uuid;
begin
  v_display_name := btrim(p_display_name);
  v_avatar_key := coalesce(nullif(btrim(p_avatar_key), ''), 'avatar-01');

  if coalesce(char_length(v_display_name), 0) = 0 then
    raise exception 'Display name is required';
  end if;

  if v_avatar_key not in (
    'avatar-01', 'avatar-02', 'avatar-03',
    'avatar-04', 'avatar-05', 'avatar-06'
  ) then
    raise exception 'Avatar selection is invalid';
  end if;

  if p_avatar_asset_id is not null then
    select asset.id
    into v_avatar_asset_id
    from public.media_assets asset
    where asset.id = p_avatar_asset_id
      and asset.owner_id = (select auth.uid())
      and asset.bucket_id = 'player-avatars'
      and asset.status = 'ready';

    if v_avatar_asset_id is null then
      raise exception 'Avatar upload is unavailable';
    end if;
  end if;

  select *
  into v_session
  from public.live_sessions ls
  where ls.invite_code = upper(btrim(p_invite_code))
    and ls.deleted_at is null;

  if v_session.id is null then
    perform private.consume_invite_lookup_quota();
    return null;
  end if;

  v_session := public.sync_live_session_phase(v_session.id);

  if p_resume_player_id is not null then
    update public.session_players
    set
      display_name = v_display_name,
      avatar_key = v_avatar_key,
      avatar_asset_id = v_avatar_asset_id,
      is_connected = true,
      last_seen_at = now()
    where id = p_resume_player_id
      and session_id = v_session.id
      and auth_user_id = (select auth.uid())
    returning * into v_player;
  end if;

  if v_player.id is null then
    update public.session_players
    set
      display_name = v_display_name,
      avatar_key = v_avatar_key,
      avatar_asset_id = v_avatar_asset_id,
      is_connected = true,
      last_seen_at = now()
    where session_id = v_session.id
      and auth_user_id = (select auth.uid())
    returning * into v_player;
  end if;

  if v_player.id is null and v_session.phase <> 'lobby' then
    raise exception 'New players can only join while the lobby is open';
  end if;

  -- Always a player. Only create_live_session makes a host, so a room that
  -- lost its host row is reclaimed by its owner, not by the next joiner.
  if v_player.id is null then
    insert into public.session_players (
      session_id,
      auth_user_id,
      display_name,
      avatar_key,
      avatar_asset_id,
      role
    )
    values (
      v_session.id,
      (select auth.uid()),
      v_display_name,
      v_avatar_key,
      v_avatar_asset_id,
      'player'
    )
    returning * into v_player;
  end if;

  return public.get_session_snapshot(v_session.id, v_player.id);
end;
$$;

-- 8. Points at the reveal -----------------------------------------------------------

create or replace function public.begin_visible_answer_reveal(p_session_id uuid)
returns public.live_sessions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.live_sessions%rowtype;
  v_started_at timestamptz := now();
  v_reveal_seconds integer;
  v_manual_question_advance boolean;
begin
  select
    coalesce(g.default_answer_reveal_seconds, 5),
    coalesce(g.manual_question_advance, false)
  into v_reveal_seconds, v_manual_question_advance
  from public.live_sessions ls
  join public.games g on g.id = ls.game_id
  where ls.id = p_session_id;

  -- Guarded on the phase so the points below are added exactly once.
  update public.live_sessions
  set
    phase = 'answer_reveal',
    question_ends_at = v_started_at,
    phase_started_at = v_started_at,
    phase_ends_at = case
      when coalesce(v_manual_question_advance, false) then null
      else v_started_at + make_interval(secs => coalesce(v_reveal_seconds, 5))
    end,
    paused_at = null,
    pause_remaining_ms = null
  where id = p_session_id
    and phase = 'answer_transition'
  returning * into v_session;

  if v_session.id is null then
    select * into v_session from public.live_sessions where id = p_session_id;

    if v_session.id is null then
      raise exception 'Session not found';
    end if;

    return v_session;
  end if;

  update public.session_players player
  set score = player.score + answer.awarded_points
  from public.answer_submissions answer
  join public.questions question on question.id = answer.question_id
  where answer.session_id = p_session_id
    and answer.player_id = player.id
    and answer.awarded_points > 0
    and question.game_id = v_session.game_id
    and question.position = v_session.current_question_index;

  return v_session;
end;
$$;

create or replace function public.submit_answer(
  p_session_id uuid,
  p_question_id uuid,
  p_option_id uuid,
  p_client_submitted_at_ms bigint default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.live_sessions%rowtype;
  v_player public.session_players%rowtype;
  v_question public.questions%rowtype;
  v_submission_id uuid;
  v_points integer := 0;
  v_correct boolean := false;
  v_player_count integer;
  v_answer_count integer;
  v_server_ms bigint;
  v_skew_ms bigint;
  v_effective_ms bigint;
  v_deadline_ms bigint;
  c_skew_tolerance_ms constant bigint := 200;
begin
  v_session := public.sync_live_session_phase(p_session_id);

  if v_session.phase <> 'question_active'
    or v_session.question_ends_at is null then
    raise exception 'This question is no longer accepting answers';
  end if;

  v_server_ms := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_deadline_ms := (extract(epoch from v_session.question_ends_at) * 1000)::bigint;

  if p_client_submitted_at_ms is null then
    v_effective_ms := v_server_ms;
  else
    v_skew_ms := abs(v_server_ms - p_client_submitted_at_ms);
    if v_skew_ms > c_skew_tolerance_ms then
      v_effective_ms := v_server_ms;
    else
      v_effective_ms := least(v_server_ms, p_client_submitted_at_ms);
    end if;
  end if;

  if v_effective_ms > v_deadline_ms then
    raise exception 'This question is no longer accepting answers';
  end if;

  select *
  into v_player
  from public.session_players sp
  where sp.session_id = p_session_id
    and sp.auth_user_id = (select auth.uid())
  order by sp.joined_at asc
  limit 1;

  if v_player.id is null then
    raise exception 'Player is not part of this session';
  end if;

  if v_player.role <> 'player' then
    raise exception 'The host cannot submit answers';
  end if;

  select *
  into v_question
  from public.questions q
  where q.id = p_question_id
    and q.game_id = v_session.game_id
    and q.position = v_session.current_question_index;

  if v_question.id is null then
    raise exception 'Question is not active for this session';
  end if;

  if not exists (
    select 1
    from public.question_options qo
    where qo.id = p_option_id
      and qo.question_id = p_question_id
  ) then
    raise exception 'Selected option does not belong to the active question';
  end if;

  if v_question.correct_option_id = p_option_id then
    v_correct := true;
    v_points := v_question.points;
  end if;

  insert into public.answer_submissions (
    session_id,
    question_id,
    player_id,
    option_id,
    is_correct,
    awarded_points,
    part_index
  )
  values (
    p_session_id,
    p_question_id,
    v_player.id,
    p_option_id,
    v_correct,
    v_points,
    v_session.part_index
  )
  on conflict (session_id, question_id, player_id) do nothing
  returning id into v_submission_id;

  if v_submission_id is null then
    -- A retry after a transient failure. The first submission stands.
    return;
  end if;

  -- The points wait for begin_visible_answer_reveal.
  update public.session_players
  set
    is_connected = true,
    last_seen_at = now()
  where id = v_player.id;

  select count(*)::integer
  into v_player_count
  from public.session_players sp
  where sp.session_id = p_session_id
    and sp.role = 'player';

  select count(*)::integer
  into v_answer_count
  from public.answer_submissions ans
  join public.session_players sp
    on sp.id = ans.player_id
  where ans.session_id = p_session_id
    and ans.question_id = p_question_id
    and sp.role = 'player';

  if v_player_count > 0 and v_answer_count >= v_player_count then
    perform public.begin_answer_reveal(p_session_id);
  end if;
end;
$$;

-- 1. Save a quiz in place -----------------------------------------------------------

create or replace function public.upsert_game_with_questions(
  p_game_id uuid,
  p_title text,
  p_questions jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  -- Added to every current position before the rows are written back, so a
  -- reorder never collides with the (parent, position) unique keys.
  c_position_offset constant integer := 100000;
  v_game_id uuid;
  v_sections jsonb;
  v_section jsonb;
  v_question jsonb;
  v_option jsonb;
  v_section_id uuid;
  v_question_id uuid;
  v_option_id uuid;
  v_kept_section_ids uuid[] := '{}';
  v_kept_question_ids uuid[] := '{}';
  v_kept_option_ids uuid[];
  v_option_count integer;
  v_section_position integer := 0;
  v_question_position integer := 0;
  v_option_position integer;
  v_default_question_points integer := 1;
  v_existing_default_question_points integer;
  v_question_points integer;
  v_default_section_intermission_seconds integer := 10;
  v_existing_default_section_intermission_seconds integer;
  v_section_intermission_mode text;
  v_section_intermission_seconds integer;
  v_primary_locale text := 'en';
  v_existing_primary_locale text;
  v_title_i18n jsonb := '{}'::jsonb;
begin
  perform public.require_permanent_user();

  if coalesce(char_length(btrim(p_title)), 0) = 0 then
    raise exception 'Game title is required';
  end if;

  if p_questions is null then
    raise exception 'Questions payload is required';
  end if;

  if jsonb_typeof(p_questions) = 'array' then
    v_sections := jsonb_build_array(
      jsonb_build_object('title', 'Section 1', 'questions', p_questions)
    );
  elsif jsonb_typeof(p_questions) = 'object'
    and jsonb_typeof(p_questions->'sections') = 'array' then
    v_sections := p_questions->'sections';
    v_primary_locale := coalesce(nullif(p_questions->>'primaryLocale', ''), v_primary_locale);
    v_title_i18n := coalesce(p_questions->'titleI18n', '{}'::jsonb);
    v_default_question_points := coalesce(
      (p_questions->>'defaultQuestionPoints')::integer,
      v_default_question_points
    );
    v_default_section_intermission_seconds := coalesce(
      (p_questions->>'defaultSectionIntermissionSeconds')::integer,
      v_default_section_intermission_seconds
    );
  else
    raise exception 'Questions payload must be a JSON array or an object with a sections array';
  end if;

  if v_primary_locale not in ('en', 'ru', 'be', 'pl') then
    raise exception 'Unsupported locale: %', v_primary_locale;
  end if;

  perform public.validate_i18n_map(v_title_i18n, v_primary_locale, 'game title');

  if jsonb_array_length(v_sections) = 0 then
    raise exception 'A game must include at least one section';
  end if;

  if p_game_id is not null then
    select
      g.default_question_points,
      g.default_section_intermission_seconds,
      g.primary_locale
    into
      v_existing_default_question_points,
      v_existing_default_section_intermission_seconds,
      v_existing_primary_locale
    from public.games g
    where g.id = p_game_id;

    v_default_question_points := coalesce(
      (p_questions->>'defaultQuestionPoints')::integer,
      v_existing_default_question_points,
      v_default_question_points
    );
    v_default_section_intermission_seconds := coalesce(
      (p_questions->>'defaultSectionIntermissionSeconds')::integer,
      v_existing_default_section_intermission_seconds,
      v_default_section_intermission_seconds
    );
    v_primary_locale := coalesce(
      nullif(p_questions->>'primaryLocale', ''),
      v_existing_primary_locale,
      v_primary_locale
    );
  end if;

  if v_default_question_points < 1 or v_default_question_points > 10 then
    raise exception 'Default question points must be between 1 and 10';
  end if;

  if v_default_section_intermission_seconds < 0
    or v_default_section_intermission_seconds > 300 then
    raise exception 'Default section intermission must be between 0 and 300 seconds';
  end if;

  if p_game_id is null then
    insert into public.games (
      title,
      title_i18n,
      primary_locale,
      owner_id,
      default_question_points,
      default_section_intermission_seconds
    )
    values (
      btrim(p_title),
      v_title_i18n,
      v_primary_locale,
      (select auth.uid()),
      v_default_question_points,
      v_default_section_intermission_seconds
    )
    returning id into v_game_id;
  else
    update public.games
    set
      title = btrim(p_title),
      title_i18n = v_title_i18n,
      primary_locale = v_primary_locale,
      default_question_points = v_default_question_points,
      default_section_intermission_seconds = v_default_section_intermission_seconds
    where id = p_game_id
      and owner_id = (select auth.uid())
    returning id into v_game_id;
  end if;

  if v_game_id is null then
    raise exception 'Game not found or not owned by current user';
  end if;

  -- A live game reads these rows directly.
  if exists (
    select 1
    from public.live_sessions ls
    where ls.game_id = v_game_id
      and ls.phase <> 'finished'
  ) then
    raise exception 'This quiz is in a live game. End the game before you save changes.';
  end if;

  update public.game_sections
  set position = position + c_position_offset
  where game_id = v_game_id;

  update public.questions
  set position = position + c_position_offset
  where game_id = v_game_id;

  for v_section in select value from jsonb_array_elements(v_sections) loop
    if coalesce(char_length(btrim(v_section->>'title')), 0) = 0 then
      raise exception 'Section title is required';
    end if;

    if jsonb_typeof(v_section->'questions') <> 'array'
      or jsonb_array_length(v_section->'questions') = 0 then
      raise exception 'Each section must include at least one question';
    end if;

    perform public.validate_i18n_map(
      coalesce(v_section->'titleI18n', '{}'::jsonb),
      v_primary_locale,
      'section title'
    );

    v_section_intermission_mode := coalesce(
      nullif(btrim(v_section->>'intermissionMode'), ''),
      'inherit'
    );

    if v_section_intermission_mode not in ('inherit', 'timer', 'manual') then
      raise exception 'Invalid section intermission mode: %', v_section_intermission_mode;
    end if;

    v_section_intermission_seconds := nullif(v_section->>'intermissionSeconds', '')::integer;

    if v_section_intermission_mode = 'timer' then
      if v_section_intermission_seconds is null then
        raise exception 'Section intermission seconds are required when mode is timer';
      end if;
      if v_section_intermission_seconds < 0
        or v_section_intermission_seconds > 300 then
        raise exception 'Section intermission seconds must be between 0 and 300';
      end if;
    else
      v_section_intermission_seconds := null;
    end if;

    insert into public.game_sections (
      id,
      game_id,
      position,
      title,
      title_i18n,
      intermission_mode,
      intermission_seconds
    )
    values (
      coalesce((v_section->>'id')::uuid, gen_random_uuid()),
      v_game_id,
      v_section_position,
      btrim(v_section->>'title'),
      coalesce(v_section->'titleI18n', '{}'::jsonb),
      v_section_intermission_mode,
      v_section_intermission_seconds
    )
    on conflict (id) do update
    set
      position = excluded.position,
      title = excluded.title,
      title_i18n = excluded.title_i18n,
      intermission_mode = excluded.intermission_mode,
      intermission_seconds = excluded.intermission_seconds
    where game_sections.game_id = v_game_id
    returning id into v_section_id;

    if v_section_id is null then
      raise exception 'Section belongs to another quiz';
    end if;

    v_kept_section_ids := v_kept_section_ids || v_section_id;

    for v_question in select value from jsonb_array_elements(v_section->'questions') loop
      v_option_count := case
        when jsonb_typeof(v_question->'options') = 'array'
          then jsonb_array_length(v_question->'options')
        else 0
      end;

      if coalesce(char_length(btrim(v_question->>'prompt')), 0) = 0 then
        raise exception 'Question prompt is required';
      end if;

      if v_option_count <> 4 then
        raise exception 'Each question must include exactly four options';
      end if;

      perform public.validate_i18n_map(
        coalesce(v_question->'promptI18n', '{}'::jsonb),
        v_primary_locale,
        'question prompt'
      );
      perform public.validate_i18n_map(
        coalesce(v_question->'revealTextI18n', '{}'::jsonb),
        v_primary_locale,
        'question reveal text'
      );

      v_question_points := coalesce(
        (v_question->>'points')::integer,
        v_default_question_points
      );

      if v_question_points < 1 or v_question_points > 10 then
        raise exception 'Question points must be between 1 and 10';
      end if;

      insert into public.questions (
        id,
        game_id,
        section_id,
        position,
        prompt,
        prompt_i18n,
        duration_seconds,
        points,
        correct_option_id,
        media,
        reveal_media,
        reveal_text,
        reveal_text_i18n
      )
      values (
        coalesce((v_question->>'id')::uuid, gen_random_uuid()),
        v_game_id,
        v_section_id,
        v_question_position,
        btrim(v_question->>'prompt'),
        coalesce(v_question->'promptI18n', '{}'::jsonb),
        coalesce((v_question->>'durationSeconds')::integer, 20),
        v_question_points,
        (v_question->>'correctOptionId')::uuid,
        v_question->'media',
        v_question->'revealMedia',
        nullif(btrim(v_question->>'revealText'), ''),
        coalesce(v_question->'revealTextI18n', '{}'::jsonb)
      )
      on conflict (id) do update
      set
        section_id = excluded.section_id,
        position = excluded.position,
        prompt = excluded.prompt,
        prompt_i18n = excluded.prompt_i18n,
        duration_seconds = excluded.duration_seconds,
        points = excluded.points,
        correct_option_id = excluded.correct_option_id,
        media = excluded.media,
        reveal_media = excluded.reveal_media,
        reveal_text = excluded.reveal_text,
        reveal_text_i18n = excluded.reveal_text_i18n
      where questions.game_id = v_game_id
      returning id into v_question_id;

      if v_question_id is null then
        raise exception 'Question belongs to another quiz';
      end if;

      v_kept_question_ids := v_kept_question_ids || v_question_id;
      v_kept_option_ids := '{}';
      v_option_position := 0;

      update public.question_options
      set position = position + c_position_offset
      where question_id = v_question_id;

      for v_option in select value from jsonb_array_elements(v_question->'options') loop
        if coalesce(char_length(btrim(v_option->>'text')), 0) = 0 then
          raise exception 'Question options cannot be blank';
        end if;

        perform public.validate_i18n_map(
          coalesce(v_option->'textI18n', '{}'::jsonb),
          v_primary_locale,
          'question option'
        );

        insert into public.question_options (
          id,
          question_id,
          position,
          text,
          text_i18n
        )
        values (
          coalesce((v_option->>'id')::uuid, gen_random_uuid()),
          v_question_id,
          v_option_position,
          btrim(v_option->>'text'),
          coalesce(v_option->'textI18n', '{}'::jsonb)
        )
        on conflict (id) do update
        set
          position = excluded.position,
          text = excluded.text,
          text_i18n = excluded.text_i18n
        where question_options.question_id = v_question_id
        returning id into v_option_id;

        if v_option_id is null then
          raise exception 'Option belongs to another question';
        end if;

        v_kept_option_ids := v_kept_option_ids || v_option_id;
        v_option_position := v_option_position + 1;
      end loop;

      delete from public.question_options
      where question_id = v_question_id
        and id <> all (v_kept_option_ids);

      v_question_position := v_question_position + 1;
    end loop;

    v_section_position := v_section_position + 1;
  end loop;

  -- Only what the host removed. Answers to a removed question go with it.
  delete from public.questions
  where game_id = v_game_id
    and id <> all (v_kept_question_ids);

  delete from public.game_sections
  where game_id = v_game_id
    and id <> all (v_kept_section_ids);

  return v_game_id;
end;
$$;
