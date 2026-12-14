-- The volatile default runs once per existing row without firing the
-- updated_at trigger. New quizzes use automatic suggestions unless overridden.
alter table public.games add column cover_key text
  default (array['globe', 'history', 'music', 'film', 'nature', 'animals', 'science', 'space', 'food', 'sports', 'books', 'family', 'party', 'pictures', 'travel', 'plants', 'art', 'cars', 'games', 'weather', 'quiz', 'star', 'cup', 'puzzle'])[1 + floor(random() * 24)::integer]
  check (cover_key in ('globe', 'history', 'music', 'film', 'nature', 'animals', 'science', 'space', 'food', 'sports', 'books', 'family', 'party', 'pictures', 'travel', 'plants', 'art', 'cars', 'games', 'weather', 'quiz', 'star', 'cup', 'puzzle'));
alter table public.games alter column cover_key drop default;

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
    "g"."cover_key"
   FROM "public"."games" "g";

-- PostgreSQL requires recreation to append a result column.
drop function public.list_owned_games_with_status(integer,integer);
CREATE OR REPLACE FUNCTION "public"."list_owned_games_with_status"("p_limit" integer DEFAULT 50, "p_offset" integer DEFAULT 0) RETURNS TABLE("game_id" "uuid", "title" "text", "updated_at" timestamp with time zone, "question_count" integer, "active_session_id" "uuid", "active_invite_code" "text", "active_phase" "public"."session_phase", "active_player_count" integer, "active_host_connected" boolean, "active_session_updated_at" timestamp with time zone, "cover_key" text)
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
    g.cover_key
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

revoke all on function public.list_owned_games_with_status(integer,integer) from public, anon;
grant execute on function public.list_owned_games_with_status(integer,integer) to authenticated;

-- Save the cover with the existing owner and live-game checks in one transaction.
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
      cover_key,
      primary_locale,
      owner_id,
      default_question_points,
      default_section_intermission_seconds
    )
    values (
      btrim(p_title),
      v_title_i18n,
      p_questions->>'coverKey',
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
      -- Legacy clients omit this field. Explicit null restores automatic selection.
      cover_key = case when p_questions ? 'coverKey'
        then p_questions->>'coverKey' else cover_key end,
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
