-- The builder saves a quiz while the host writes it.
--
-- 1. A quiz was stored only when the host pressed Save at the end, and Save
--    needed every question complete. A reload or a wrong tap lost everything.
--    The quiz is now created as soon as it has a name and saved a few seconds
--    after each change, so a quiz can be stored unfinished: blank question
--    text, blank answers and no right answer are allowed, and so is a quiz with
--    no questions. Values a column cannot hold (points, timers, the name) are
--    still refused.
-- 2. The content rules move to hosting. create_live_session refuses a new
--    room for a quiz that is not finished, so no game can read a blank
--    question. It takes a share lock on the quiz first, so a room and a save
--    of the same quiz wait for each other; the save already refuses a quiz
--    with an unfinished game.
-- 3. games.revision counts saves. The builder sends the revision it started
--    from, and a save from a stale tab is refused instead of overwriting newer
--    work. last_editor_id lets the tab that made the newer revision retry a
--    save whose answer it never received.
-- 4. A save used to move every section, question and option out of the way
--    and write each row back, which is two new row versions per row per save.
--    The position keys are now checked at commit, so rows are written only
--    when they changed.
-- 5. The library and the quiz page get is_ready, so they can say a quiz is
--    not finished before the host tries to start a game.
--
-- upsert_game_with_questions stays for pages loaded before this release.

-- 1. Unfinished content --------------------------------------------------------

alter table public.questions drop constraint questions_prompt_check;
alter table public.question_options drop constraint question_options_text_check;
alter table public.questions alter column correct_option_id drop not null;

-- 3. Revisions -------------------------------------------------------------------

alter table public.games
  add column revision integer not null default 0 check (revision >= 0),
  add column last_editor_id uuid;

-- 4. Position keys checked at commit ------------------------------------------

alter table public.game_sections
  drop constraint game_sections_game_id_position_key,
  add constraint game_sections_game_id_position_key
    unique (game_id, position) deferrable initially deferred;

alter table public.questions
  drop constraint questions_game_id_position_key,
  add constraint questions_game_id_position_key
    unique (game_id, position) deferrable initially deferred;

alter table public.question_options
  drop constraint question_options_question_id_position_key,
  add constraint question_options_question_id_position_key
    unique (question_id, position) deferrable initially deferred;

-- The builder reads the revision with the quiz. A view can only gain columns at
-- the end.
CREATE OR REPLACE VIEW "public"."games_with_questions" WITH ("security_invoker"='true') AS
 WITH "question_data" AS (
         SELECT "q"."id",
            "q"."game_id",
            "q"."section_id",
            "q"."position",
            "q"."prompt",
            "q"."prompt_i18n",
            "q"."duration_seconds",
            "q"."points",
            "q"."correct_option_id",
            "q"."media",
            "q"."reveal_media",
            "q"."reveal_text",
            "q"."reveal_text_i18n",
            ( SELECT COALESCE("jsonb_agg"("jsonb_build_object"('id', "qo"."id", 'text', "qo"."text", 'text_i18n', "qo"."text_i18n") ORDER BY "qo"."position", "qo"."id"), '[]'::"jsonb") AS "coalesce"
                   FROM "public"."question_options" "qo"
                  WHERE ("qo"."question_id" = "q"."id")) AS "options"
           FROM "public"."questions" "q"
        )
 SELECT "id",
    "title",
    "title_i18n",
    "primary_locale",
    "owner_id",
    "created_at",
    "updated_at",
    "deleted_at",
    "default_question_points",
    "default_section_intermission_seconds",
    "default_answer_reveal_seconds",
    "manual_question_advance",
    ( SELECT COALESCE("jsonb_agg"("jsonb_build_object"('id', "qd"."id", 'section_id', "qd"."section_id", 'position', "qd"."position", 'prompt', "qd"."prompt", 'prompt_i18n', "qd"."prompt_i18n", 'duration_seconds', "qd"."duration_seconds", 'points', "qd"."points", 'correct_option_id', "qd"."correct_option_id", 'media', "qd"."media", 'reveal_media', "qd"."reveal_media", 'reveal_text', "qd"."reveal_text", 'reveal_text_i18n', "qd"."reveal_text_i18n", 'options', "qd"."options") ORDER BY "qd"."position"), '[]'::"jsonb") AS "coalesce"
           FROM "question_data" "qd"
          WHERE ("qd"."game_id" = "g"."id")) AS "questions",
    ( SELECT COALESCE("jsonb_agg"("jsonb_build_object"('id', "gs"."id", 'position', "gs"."position", 'title', "gs"."title", 'title_i18n', "gs"."title_i18n", 'intermission_mode', "gs"."intermission_mode", 'intermission_seconds', "gs"."intermission_seconds", 'question_ids', COALESCE(( SELECT "jsonb_agg"("q"."id" ORDER BY "q"."position") AS "jsonb_agg"
                   FROM "public"."questions" "q"
                  WHERE ("q"."section_id" = "gs"."id")), '[]'::"jsonb")) ORDER BY "gs"."position", "gs"."id"), '[]'::"jsonb") AS "coalesce"
           FROM "public"."game_sections" "gs"
          WHERE ("gs"."game_id" = "g"."id")) AS "sections",
    "g"."cover_key",
    "g"."revision"
   FROM "public"."games" "g";

-- 2. Finished before hosting ---------------------------------------------------

-- The client keeps the same rules in src/lib/quizReadiness.ts.
create or replace function private.game_is_ready(p_game_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    exists (select 1 from public.questions q where q.game_id = p_game_id)
    and not exists (
      select 1
      from public.questions q
      where q.game_id = p_game_id
        and (
          btrim(q.prompt) = ''
          or q.correct_option_id is null
          or (
            select count(*)
            from public.question_options o
            where o.question_id = q.id
              and btrim(o.text) <> ''
          ) <> 4
        )
    )
    and not exists (
      select 1
      from public.game_sections s
      where s.game_id = p_game_id
        and not exists (select 1 from public.questions q where q.section_id = s.id)
    );
$$;

revoke all on function private.game_is_ready(uuid) from public, anon, authenticated;

-- The baseline body, with the quiz locked and checked before a new room. The
-- share lock makes a room and a save of the same quiz wait for each other; the
-- save already refuses a quiz with an unfinished game.
CREATE OR REPLACE FUNCTION "public"."create_live_session"("p_game_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
declare
  v_session public.live_sessions%rowtype;
  v_host_player_id uuid;
  v_reused_existing boolean := false;
  v_first_part record;
begin
  perform public.require_permanent_user();

  if not (select public.is_game_owner(p_game_id)) then
    raise exception 'Game not found or not owned by current user';
  end if;

  -- Waits for a save of this quiz to commit; the statements below read it.
  perform 1 from public.games g where g.id = p_game_id for share;

  select *
  into v_session
  from public.live_sessions ls
  where ls.game_id = p_game_id
    and ls.phase <> 'finished'
  order by ls.updated_at desc, ls.created_at desc
  limit 1;

  if v_session.id is null then
    if not private.game_is_ready(p_game_id) then
      raise exception 'This quiz is not finished. Fill in every question before you start a game.';
    end if;

    select *
    into v_first_part
    from public.build_game_section_partitions(p_game_id)
    order by part_index asc
    limit 1;

    insert into public.live_sessions (
      game_id,
      title,
      invite_code,
      created_by,
      part_index,
      part_count,
      current_part_start_index,
      current_part_end_index,
      phase_started_at
    )
    select
      g.id,
      g.title,
      public.generate_invite_code(),
      (select auth.uid()),
      0,
      coalesce(v_first_part.part_count, 1),
      coalesce(v_first_part.start_index, 0),
      coalesce(v_first_part.end_index, 0),
      now()
    from public.games g
    where g.id = p_game_id
    returning * into v_session;
  else
    v_reused_existing := true;
    v_session := public.sync_live_session_phase(v_session.id);
  end if;

  insert into public.session_players (
    session_id,
    auth_user_id,
    display_name,
    role
  )
  values (
    v_session.id,
    (select auth.uid()),
    'Host',
    'host'
  )
  on conflict (session_id, auth_user_id) do update
  set
    role = 'host',
    is_connected = true,
    last_seen_at = now()
  returning id into v_host_player_id;

  if v_session.host_player_id is distinct from v_host_player_id then
    update public.live_sessions
    set host_player_id = v_host_player_id
    where id = v_session.id
    returning * into v_session;
  end if;

  return jsonb_build_object(
    'sessionId', v_session.id,
    'inviteCode', v_session.invite_code,
    'reusedExisting', v_reused_existing
  );
end;
$$;

-- 1, 3, 4. Saving ------------------------------------------------------------------

create or replace function public.save_game(
  p_game_id uuid,
  p_game jsonb,
  p_base_revision integer default null,
  p_editor_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_game public.games%rowtype;
  v_exists boolean;
  v_title text := btrim(coalesce(p_game->>'title', ''));
  v_sections jsonb := coalesce(p_game->'sections', '[]'::jsonb);
  v_section jsonb;
  v_question jsonb;
  v_option jsonb;
  v_section_id uuid;
  v_question_id uuid;
  v_option_id uuid;
  v_correct_option_id uuid;
  v_kept_section_ids uuid[] := '{}';
  v_kept_question_ids uuid[] := '{}';
  v_kept_option_ids uuid[];
  v_section_position integer := 0;
  v_question_position integer := 0;
  v_option_position integer;
  v_primary_locale text;
  v_title_i18n jsonb;
  v_cover_key text;
  v_default_question_points integer;
  v_default_section_intermission_seconds integer;
  v_default_answer_reveal_seconds integer;
  v_manual_question_advance boolean;
  v_question_points integer;
  v_duration_seconds integer;
  v_section_title text;
  v_intermission_mode text;
  v_intermission_seconds integer;
  v_revision integer;
begin
  perform public.require_permanent_user();

  if p_game_id is null then
    raise exception 'Game id is required';
  end if;

  if v_title = '' then
    raise exception 'Game title is required';
  end if;

  if jsonb_typeof(v_sections) <> 'array' then
    raise exception 'Sections must be a JSON array';
  end if;

  -- A room opened for this quiz waits for the save, and the save for the room.
  select * into v_game from public.games g where g.id = p_game_id for update;
  v_exists := found;

  if v_exists then
    if v_game.owner_id <> v_user_id or v_game.deleted_at is not null then
      raise exception 'Game not found or not owned by current user';
    end if;

    if p_base_revision is not null
      and p_base_revision <> v_game.revision
      and (p_editor_id is null or v_game.last_editor_id is distinct from p_editor_id) then
      raise exception 'This quiz was changed in another window.'
        using errcode = 'PT409';
    end if;

    if exists (
      select 1
      from public.live_sessions ls
      where ls.game_id = p_game_id
        and ls.phase <> 'finished'
    ) then
      raise exception 'This quiz is in a live game. End the game before you save changes.';
    end if;
  elsif coalesce(p_base_revision, 0) <> 0 then
    -- The builder saved it before, so it was deleted since.
    raise exception 'Game not found or not owned by current user';
  end if;

  v_primary_locale := coalesce(
    nullif(p_game->>'primaryLocale', ''),
    v_game.primary_locale,
    'en'
  );

  if v_primary_locale not in ('en', 'ru', 'be', 'pl') then
    raise exception 'Unsupported locale: %', v_primary_locale;
  end if;

  v_title_i18n := coalesce(p_game->'titleI18n', v_game.title_i18n, '{}'::jsonb);
  perform public.validate_i18n_map(v_title_i18n, v_primary_locale, 'game title');

  v_cover_key := case
    when p_game ? 'coverKey' then p_game->>'coverKey'
    else v_game.cover_key
  end;

  v_default_question_points := coalesce(
    (p_game->>'defaultQuestionPoints')::integer,
    v_game.default_question_points,
    1
  );
  v_default_section_intermission_seconds := coalesce(
    (p_game->>'defaultSectionIntermissionSeconds')::integer,
    v_game.default_section_intermission_seconds,
    10
  );
  v_default_answer_reveal_seconds := coalesce(
    (p_game->>'defaultAnswerRevealSeconds')::integer,
    v_game.default_answer_reveal_seconds,
    5
  );
  v_manual_question_advance := coalesce(
    (p_game->>'manualQuestionAdvance')::boolean,
    v_game.manual_question_advance,
    false
  );

  if v_default_question_points not between 1 and 10 then
    raise exception 'Default question points must be between 1 and 10';
  end if;

  if v_default_section_intermission_seconds not between 0 and 300 then
    raise exception 'Default section intermission must be between 0 and 300 seconds';
  end if;

  if v_default_answer_reveal_seconds not between 1 and 300 then
    raise exception 'Default answer reveal must be between 1 and 300 seconds';
  end if;

  if v_exists then
    update public.games
    set
      title = v_title,
      title_i18n = v_title_i18n,
      cover_key = v_cover_key,
      primary_locale = v_primary_locale,
      default_question_points = v_default_question_points,
      default_section_intermission_seconds = v_default_section_intermission_seconds,
      default_answer_reveal_seconds = v_default_answer_reveal_seconds,
      manual_question_advance = v_manual_question_advance,
      revision = revision + 1,
      last_editor_id = p_editor_id
    where id = p_game_id
    returning revision into v_revision;
  else
    -- A retried first save that lost its answer finds the row above instead.
    insert into public.games (
      id,
      owner_id,
      title,
      title_i18n,
      cover_key,
      primary_locale,
      default_question_points,
      default_section_intermission_seconds,
      default_answer_reveal_seconds,
      manual_question_advance,
      revision,
      last_editor_id
    )
    values (
      p_game_id,
      v_user_id,
      v_title,
      v_title_i18n,
      v_cover_key,
      v_primary_locale,
      v_default_question_points,
      v_default_section_intermission_seconds,
      v_default_answer_reveal_seconds,
      v_manual_question_advance,
      1,
      p_editor_id
    )
    returning revision into v_revision;
  end if;

  for v_section in select value from jsonb_array_elements(v_sections) loop
    -- A round with no questions is not stored. The builder adds it again with
    -- its first question.
    if jsonb_typeof(v_section->'questions') <> 'array'
      or jsonb_array_length(v_section->'questions') = 0 then
      continue;
    end if;

    v_section_id := coalesce((v_section->>'id')::uuid, gen_random_uuid());
    v_section_title := btrim(coalesce(v_section->>'title', ''));

    if v_section_title = '' then
      raise exception 'Section title is required';
    end if;

    if exists (
      select 1 from public.game_sections s
      where s.id = v_section_id and s.game_id <> p_game_id
    ) then
      raise exception 'Section belongs to another quiz';
    end if;

    perform public.validate_i18n_map(
      coalesce(v_section->'titleI18n', '{}'::jsonb),
      v_primary_locale,
      'section title'
    );

    v_intermission_mode := coalesce(
      nullif(btrim(v_section->>'intermissionMode'), ''),
      'inherit'
    );

    if v_intermission_mode not in ('inherit', 'timer', 'manual') then
      raise exception 'Invalid section intermission mode: %', v_intermission_mode;
    end if;

    v_intermission_seconds := nullif(v_section->>'intermissionSeconds', '')::integer;

    if v_intermission_mode = 'timer' then
      if v_intermission_seconds is null
        or v_intermission_seconds not between 0 and 300 then
        raise exception 'Section intermission seconds must be between 0 and 300';
      end if;
    else
      v_intermission_seconds := null;
    end if;

    insert into public.game_sections as existing (
      id,
      game_id,
      position,
      title,
      title_i18n,
      intermission_mode,
      intermission_seconds
    )
    values (
      v_section_id,
      p_game_id,
      v_section_position,
      v_section_title,
      coalesce(v_section->'titleI18n', '{}'::jsonb),
      v_intermission_mode,
      v_intermission_seconds
    )
    on conflict (id) do update
    set
      position = excluded.position,
      title = excluded.title,
      title_i18n = excluded.title_i18n,
      intermission_mode = excluded.intermission_mode,
      intermission_seconds = excluded.intermission_seconds
    where (
      existing.position,
      existing.title,
      existing.title_i18n,
      existing.intermission_mode,
      existing.intermission_seconds
    ) is distinct from (
      excluded.position,
      excluded.title,
      excluded.title_i18n,
      excluded.intermission_mode,
      excluded.intermission_seconds
    );

    v_kept_section_ids := v_kept_section_ids || v_section_id;

    for v_question in select value from jsonb_array_elements(v_section->'questions') loop
      v_question_id := coalesce((v_question->>'id')::uuid, gen_random_uuid());

      if jsonb_typeof(v_question->'options') <> 'array'
        or jsonb_array_length(v_question->'options') <> 4 then
        raise exception 'Each question must include exactly four options';
      end if;

      if exists (
        select 1 from public.questions q
        where q.id = v_question_id and q.game_id <> p_game_id
      ) then
        raise exception 'Question belongs to another quiz';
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

      if v_question_points not between 1 and 10 then
        raise exception 'Question points must be between 1 and 10';
      end if;

      v_duration_seconds := coalesce((v_question->>'durationSeconds')::integer, 20);

      if v_duration_seconds not between 5 and 300 then
        raise exception 'Question time must be between 5 and 300 seconds';
      end if;

      -- A right answer that is not one of this question's answers is no answer.
      v_correct_option_id := nullif(v_question->>'correctOptionId', '')::uuid;
      if v_correct_option_id is not null and not exists (
        select 1
        from jsonb_array_elements(v_question->'options') o
        where o->>'id' = v_correct_option_id::text
      ) then
        v_correct_option_id := null;
      end if;

      insert into public.questions as existing (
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
        v_question_id,
        p_game_id,
        v_section_id,
        v_question_position,
        btrim(coalesce(v_question->>'prompt', '')),
        coalesce(v_question->'promptI18n', '{}'::jsonb),
        v_duration_seconds,
        v_question_points,
        v_correct_option_id,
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
      where (
        existing.section_id,
        existing.position,
        existing.prompt,
        existing.prompt_i18n,
        existing.duration_seconds,
        existing.points,
        existing.correct_option_id,
        existing.media,
        existing.reveal_media,
        existing.reveal_text,
        existing.reveal_text_i18n
      ) is distinct from (
        excluded.section_id,
        excluded.position,
        excluded.prompt,
        excluded.prompt_i18n,
        excluded.duration_seconds,
        excluded.points,
        excluded.correct_option_id,
        excluded.media,
        excluded.reveal_media,
        excluded.reveal_text,
        excluded.reveal_text_i18n
      );

      v_kept_question_ids := v_kept_question_ids || v_question_id;
      v_kept_option_ids := '{}';
      v_option_position := 0;

      for v_option in select value from jsonb_array_elements(v_question->'options') loop
        v_option_id := coalesce((v_option->>'id')::uuid, gen_random_uuid());

        if exists (
          select 1 from public.question_options o
          where o.id = v_option_id and o.question_id <> v_question_id
        ) then
          raise exception 'Option belongs to another question';
        end if;

        perform public.validate_i18n_map(
          coalesce(v_option->'textI18n', '{}'::jsonb),
          v_primary_locale,
          'question option'
        );

        insert into public.question_options as existing (
          id,
          question_id,
          position,
          text,
          text_i18n
        )
        values (
          v_option_id,
          v_question_id,
          v_option_position,
          btrim(coalesce(v_option->>'text', '')),
          coalesce(v_option->'textI18n', '{}'::jsonb)
        )
        on conflict (id) do update
        set
          position = excluded.position,
          text = excluded.text,
          text_i18n = excluded.text_i18n
        where (existing.position, existing.text, existing.text_i18n)
          is distinct from (excluded.position, excluded.text, excluded.text_i18n);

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
  where game_id = p_game_id
    and id <> all (v_kept_question_ids);

  delete from public.game_sections
  where game_id = p_game_id
    and id <> all (v_kept_section_ids);

  return jsonb_build_object('id', p_game_id, 'revision', v_revision);
end;
$$;

revoke all on function public.save_game(uuid, jsonb, integer, uuid) from public, anon;
grant execute on function public.save_game(uuid, jsonb, integer, uuid) to authenticated;

-- Pages loaded before this release send the old payload, already complete.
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
  v_game jsonb;
begin
  if jsonb_typeof(p_questions) = 'array' then
    v_game := jsonb_build_object(
      'sections',
      jsonb_build_array(jsonb_build_object(
        'title', 'Section 1',
        'questions', p_questions
      ))
    );
  elsif jsonb_typeof(p_questions) = 'object' then
    v_game := p_questions;
  else
    raise exception 'Questions payload must be a JSON array or an object with a sections array';
  end if;

  return (
    public.save_game(
      coalesce(p_game_id, gen_random_uuid()),
      v_game || jsonb_build_object('title', p_title)
    )->>'id'
  )::uuid;
end;
$$;

-- 5. Readiness in the library and on the quiz page ---------------------------

drop function public.list_owned_games_with_status(integer, integer);
CREATE OR REPLACE FUNCTION "public"."list_owned_games_with_status"("p_limit" integer DEFAULT 50, "p_offset" integer DEFAULT 0) RETURNS TABLE("game_id" "uuid", "title" "text", "updated_at" timestamp with time zone, "question_count" integer, "active_session_id" "uuid", "active_invite_code" "text", "active_phase" "public"."session_phase", "active_player_count" integer, "active_host_connected" boolean, "active_session_updated_at" timestamp with time zone, "cover_key" text, "is_ready" boolean)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
declare
  v_limit integer := greatest(coalesce(p_limit, 50), 1);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  perform public.require_permanent_user();

  return query
  select
    g.id as game_id,
    g.title,
    g.updated_at,
    (
      select count(*)::integer
      from public.questions q
      where q.game_id = g.id
    ) as question_count,
    active_session.id as active_session_id,
    active_session.invite_code as active_invite_code,
    active_session.phase as active_phase,
    coalesce((
      select count(*)::integer
      from public.session_players sp
      where sp.session_id = active_session.id
        and sp.role = 'player'
    ), 0) as active_player_count,
    (
      select coalesce(
        host_player.is_connected and host_player.last_seen_at >= now() - interval '20 seconds',
        false
      )
      from public.session_players host_player
      where host_player.id = active_session.host_player_id
    ) as active_host_connected,
    active_session.updated_at as active_session_updated_at,
    g.cover_key,
    private.game_is_ready(g.id) as is_ready
  from public.games g
  left join lateral (
    select
      ls.id,
      ls.invite_code,
      ls.phase,
      ls.host_player_id,
      ls.updated_at
    from public.live_sessions ls
    where ls.game_id = g.id
      and ls.phase <> 'finished'
    order by ls.updated_at desc, ls.created_at desc
    limit 1
  ) active_session on true
  where g.owner_id = (select auth.uid())
    and g.deleted_at is null
  order by g.updated_at desc, g.created_at desc
  limit v_limit
  offset v_offset;
end;
$$;

revoke all on function public.list_owned_games_with_status(integer, integer) from public, anon;
grant execute on function public.list_owned_games_with_status(integer, integer) to authenticated;

drop function public.get_owned_game_status(uuid);
CREATE OR REPLACE FUNCTION "public"."get_owned_game_status"("p_game_id" "uuid") RETURNS TABLE("game_id" "uuid", "title" "text", "updated_at" timestamp with time zone, "question_count" integer, "active_session_id" "uuid", "active_invite_code" "text", "active_phase" "public"."session_phase", "active_player_count" integer, "active_host_connected" boolean, "active_session_updated_at" timestamp with time zone, "cover_key" text, "is_ready" boolean)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
begin
  perform public.require_permanent_user();

  if not (select public.is_game_owner(p_game_id)) then
    return;
  end if;

  return query
  select
    g.id as game_id,
    g.title,
    g.updated_at,
    (
      select count(*)::integer
      from public.questions q
      where q.game_id = g.id
    ) as question_count,
    active_session.id as active_session_id,
    active_session.invite_code as active_invite_code,
    active_session.phase as active_phase,
    coalesce((
      select count(*)::integer
      from public.session_players sp
      where sp.session_id = active_session.id
        and sp.role = 'player'
    ), 0) as active_player_count,
    (
      select coalesce(
        host_player.is_connected and host_player.last_seen_at >= now() - interval '20 seconds',
        false
      )
      from public.session_players host_player
      where host_player.id = active_session.host_player_id
    ) as active_host_connected,
    active_session.updated_at as active_session_updated_at,
    g.cover_key,
    private.game_is_ready(g.id) as is_ready
  from public.games g
  left join lateral (
    select
      ls.id,
      ls.invite_code,
      ls.phase,
      ls.host_player_id,
      ls.updated_at
    from public.live_sessions ls
    where ls.game_id = g.id
      and ls.phase <> 'finished'
    order by ls.updated_at desc, ls.created_at desc
    limit 1
  ) active_session on true
  where g.id = p_game_id
    and g.owner_id = (select auth.uid());
end;
$$;

revoke all on function public.get_owned_game_status(uuid) from public, anon;
grant execute on function public.get_owned_game_status(uuid) to authenticated;
