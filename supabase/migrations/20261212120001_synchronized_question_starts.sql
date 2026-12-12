-- Order WebSocket updates and HTTP responses independently of network latency.
alter table public.live_sessions add column phase_revision bigint not null default 0;

create function private.bump_phase_revision()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.phase_revision := old.phase_revision + 1;
  return new;
end;
$$;
revoke all on function private.bump_phase_revision() from public, anon, authenticated;

create trigger bump_phase_revision
before update of phase, paused_at, phase_ends_at, current_question_index
on public.live_sessions for each row execute function private.bump_phase_revision();

-- Room members can receive database broadcasts. No client publish policy.
create policy "Participants receive their room's questions"
on realtime.messages for select to authenticated
using (
  extension = 'broadcast'
  and exists (
    select 1 from public.session_players sp
    where sp.auth_user_id = (select auth.uid())
      and 'quiz-question:' || sp.session_id::text = (select realtime.topic())
  )
);

CREATE OR REPLACE FUNCTION "public"."begin_question_phase"("p_session_id" "uuid", "p_question_index" integer) RETURNS "public"."live_sessions"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
declare
  v_session public.live_sessions%rowtype;
  v_question public.questions%rowtype;
  v_part record;
  v_started_at timestamptz;
begin
  select *
  into v_session
  from public.live_sessions ls
  where ls.id = p_session_id
  for update;

  if v_session.id is null then
    raise exception 'Session not found';
  end if;

  select *
  into v_question
  from public.questions q
  where q.game_id = v_session.game_id
    and q.position = p_question_index;

  if v_question.id is null then
    raise exception 'Question % is not available for this session', p_question_index;
  end if;

  select *
  into v_part
  from public.build_game_section_partitions(v_session.game_id) part
  where p_question_index between part.start_index and part.end_index
  limit 1;

  -- Measure the preparation window after acquiring the session lock.
  v_started_at := clock_timestamp() + interval '500 milliseconds';
  update public.live_sessions
  set
    phase = 'question_active',
    current_question_index = p_question_index,
    part_index = coalesce(v_part.part_index, 0),
    part_count = coalesce(v_part.part_count, 1),
    current_part_start_index = coalesce(v_part.start_index, 0),
    current_part_end_index = coalesce(v_part.end_index, 0),
    question_started_at = v_started_at,
    question_ends_at = v_started_at + make_interval(secs => v_question.duration_seconds),
    phase_started_at = v_started_at,
    phase_ends_at = v_started_at + make_interval(secs => v_question.duration_seconds),
    paused_at = null,
    pause_remaining_ms = null
  where id = p_session_id
  returning * into v_session;

  -- This projection is shared by the host and players. Never send the row,
  -- solutions, reveal material, or a participant's own submitted answer.
  perform realtime.send(
    jsonb_build_object(
      'sessionId', v_session.id,
      'revision', v_session.phase_revision,
      'startedAt', v_session.question_started_at,
      'endsAt', v_session.question_ends_at,
      'updatedAt', v_session.updated_at,
      'partIndex', v_session.part_index,
      'partCount', v_session.part_count,
      'partStart', v_session.current_part_start_index,
      'partEnd', v_session.current_part_end_index,
      'sectionTitle', v_part.section_title,
      'question', jsonb_build_object(
        'id', v_question.id,
        'sectionId', v_question.section_id,
        'position', v_question.position,
        'prompt', v_question.prompt,
        'promptI18n', v_question.prompt_i18n,
        'durationSeconds', v_question.duration_seconds,
        'points', v_question.points,
        'media', case when jsonb_typeof(v_question.media) = 'object'
          then v_question.media - 'publicUrl' end,
        'options', (
          select jsonb_agg(jsonb_build_object(
            'id', o.id, 'text', o.text, 'textI18n', o.text_i18n
          ) order by o.position, o.id)
          from public.question_options o where o.question_id = v_question.id
        )
      )
    ), 'question', 'quiz-question:' || v_session.id::text, true
  );

  return v_session;
end;
$$;

-- Check arrival at the server, before any wait for the session lock. Client
-- timestamps can compensate for latency at the end but cannot open a question.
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
    or v_session.question_started_at is null
    or statement_timestamp() < v_session.question_started_at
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

-- Keep the existing snapshot contract and its outer role-based redaction.
-- Only the current question needs options. The wrapper discards the rest.
CREATE OR REPLACE FUNCTION "public"."get_session_snapshot_before_answer_transition"("p_session_id" "uuid", "p_current_player_id" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
declare
  v_session public.live_sessions%rowtype;
  v_resolved_player_id uuid;
  v_viewer_role public.session_player_role;
  v_snapshot jsonb;
begin
  select * into v_session
  from public.live_sessions ls
  where ls.id = p_session_id;

  if v_session.id is null then
    raise exception 'Session not found';
  end if;

  if not (select public.can_read_session(p_session_id)) then
    raise exception 'Session not found or access denied';
  end if;

  -- Concurrent snapshots need no row lock unless a transition is due.
  -- The sync function rechecks the deadline under lock. All writes still
  -- use that function, including answer submission and host actions.
  if v_session.phase_ends_at <= now() and v_session.paused_at is null
    and v_session.phase <> 'finished' then
    v_session := public.sync_live_session_phase(p_session_id);
  end if;

  if p_current_player_id is not null then
    select sp.id into v_resolved_player_id
    from public.session_players sp
    where sp.id = p_current_player_id
      and sp.session_id = p_session_id
      and sp.auth_user_id = (select auth.uid())
    limit 1;
  end if;

  if v_resolved_player_id is null then
    select sp.id into v_resolved_player_id
    from public.session_players sp
    where sp.session_id = p_session_id
      and sp.auth_user_id = (select auth.uid())
    order by sp.joined_at asc
    limit 1;
  end if;

  if v_resolved_player_id is not null then
    select sp.role into v_viewer_role
    from public.session_players sp
    where sp.id = v_resolved_player_id;
  elsif v_session.created_by = (select auth.uid()) then
    v_viewer_role := 'host';
  else
    v_viewer_role := null;
  end if;

  with session_data as (
    select *
    from public.live_sessions ls
    where ls.id = p_session_id
  ),
  section_partitions as (
    select *
    from public.build_game_section_partitions((select game_id from session_data))
  ),
  current_section as (
    select *
    from section_partitions sp
    where sp.part_index = (select part_index from session_data)
    limit 1
  ),
  game_questions as (
    select
      q.id,
      q.game_id,
      q.section_id,
      q.position,
      q.prompt,
      q.prompt_i18n,
      q.duration_seconds,
      q.points,
      q.correct_option_id,
      q.media,
      q.reveal_media,
      q.reveal_text,
      q.reveal_text_i18n,
      (
        select coalesce(
          jsonb_agg(
            jsonb_build_object(
              'id', qo.id,
              'text', qo.text,
              'textI18n', qo.text_i18n
            )
            order by qo.position asc, qo.id asc
          ),
          '[]'::jsonb
        )
        from public.question_options qo
        where qo.question_id = q.id
          and q.position = (select current_question_index from session_data)
      ) as options
    from public.questions q
    where q.game_id = (select game_id from session_data)
  ),
  game_sections_data as (
    select
      gs.id,
      gs.position,
      gs.title,
      gs.title_i18n,
      coalesce(
        (
          select jsonb_agg(to_jsonb(gq.id) order by gq.position asc)
          from game_questions gq
          where gq.section_id = gs.id
        ),
        '[]'::jsonb
      ) as question_ids
    from public.game_sections gs
    where gs.game_id = (select game_id from session_data)
  ),
  game_data as (
    select
      g.id,
      g.title,
      g.title_i18n,
      g.primary_locale,
      g.owner_id,
      g.default_question_points,
      g.default_section_intermission_seconds,
      g.created_at,
      g.updated_at,
      coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'id', gq.id,
              'sectionId', gq.section_id,
              'position', gq.position,
              'prompt', gq.prompt,
              'promptI18n', gq.prompt_i18n,
              'durationSeconds', gq.duration_seconds,
              'points', gq.points,
              'correctOptionId', null,
              'media', gq.media,
              'revealMedia', gq.reveal_media,
              'revealText', gq.reveal_text,
              'revealTextI18n', gq.reveal_text_i18n,
              'options', gq.options
            )
            order by gq.position asc
          )
          from game_questions gq
          where gq.game_id = g.id
        ),
        '[]'::jsonb
      ) as questions,
      coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'id', gsd.id,
              'position', gsd.position,
              'title', gsd.title,
              'titleI18n', gsd.title_i18n,
              'questionIds', gsd.question_ids
            )
            order by gsd.position asc
          )
          from game_sections_data gsd
        ),
        '[]'::jsonb
      ) as sections
    from public.games g
    where g.id = (select game_id from session_data)
    group by g.id
  ),
  player_data as (
    select
      sp.id,
      sp.session_id,
      sp.auth_user_id,
      sp.display_name,
      sp.avatar_key,
      sp.role,
      sp.joined_at,
      sp.last_seen_at,
      (sp.is_connected and sp.last_seen_at >= now() - interval '20 seconds') as is_connected,
      sp.score
    from public.session_players sp
    where sp.session_id = p_session_id
    order by sp.role asc, sp.score desc, sp.joined_at asc
  ),
  leaderboard_data as (
    select public.build_session_leaderboard(p_session_id) as value
  ),
  round_summary_data as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'playerId', ranked.player_id,
          'displayName', ranked.display_name,
          'avatarKey', ranked.avatar_key,
          'pointsGained', ranked.points_gained,
          'rank', ranked.rank,
          'totalScore', ranked.total_score
        )
        order by ranked.points_gained desc, ranked.joined_at asc
      ),
      '[]'::jsonb
    ) as value
    from (
      select
        scored.player_id,
        scored.display_name,
        scored.avatar_key,
        scored.joined_at,
        scored.total_score,
        scored.points_gained,
        dense_rank() over (
          order by scored.points_gained desc, scored.joined_at asc
        ) as rank
      from (
        select
          sp.id as player_id,
          sp.display_name,
          sp.avatar_key,
          sp.joined_at,
          sp.score as total_score,
          coalesce(sum(ans.awarded_points), 0)::integer as points_gained
        from public.session_players sp
        left join public.answer_submissions ans
          on ans.player_id = sp.id
          and ans.session_id = sp.session_id
          and ans.part_index = (select part_index from session_data)
        where sp.session_id = p_session_id
          and sp.role = 'player'
        group by sp.id, sp.display_name, sp.avatar_key, sp.joined_at, sp.score
      ) scored
    ) ranked
  ),
  current_question_data as (
    select jsonb_build_object(
      'id', gq.id,
      'sectionId', gq.section_id,
      'position', gq.position,
      'prompt', gq.prompt,
      'promptI18n', gq.prompt_i18n,
      'durationSeconds', gq.duration_seconds,
      'points', gq.points,
      'correctOptionId', case
        when (select phase from session_data) = 'answer_reveal'
          then gq.correct_option_id
        else null
      end,
      'media', case
        when v_viewer_role = 'host' and (select phase from session_data) = 'question_active'
          then gq.media
        else null
      end,
      'revealMedia', case
        when v_viewer_role = 'host' and (select phase from session_data) = 'answer_reveal'
          then gq.reveal_media
        else null
      end,
      'revealText', case
        when v_viewer_role = 'host' and (select phase from session_data) = 'answer_reveal'
          then gq.reveal_text
        else null
      end,
      'revealTextI18n', case
        when v_viewer_role = 'host' and (select phase from session_data) = 'answer_reveal'
          then gq.reveal_text_i18n
        else '{}'::jsonb
      end,
      'options', gq.options
    ) as value
    from game_questions gq
    where gq.position = (select current_question_index from session_data)
      and (select phase from session_data) in ('question_active', 'answer_reveal')
  ),
  current_answer as (
    select ans.option_id, ans.is_correct, ans.awarded_points
    from public.answer_submissions ans
    where ans.session_id = p_session_id
      and ans.player_id = v_resolved_player_id
      and ans.question_id = (
        select gq.id
        from game_questions gq
        where gq.position = (select current_question_index from session_data)
      )
    limit 1
  )
  select jsonb_build_object(
    'session', jsonb_build_object(
      'id', sd.id,
      'gameId', sd.game_id,
      'inviteCode', sd.invite_code,
      'title', sd.title,
      'hostPlayerId', sd.host_player_id,
      'phase', sd.phase,
      'phaseRevision', sd.phase_revision,
      'currentQuestionIndex', sd.current_question_index,
      'questionStartedAt', sd.question_started_at,
      'questionEndsAt', sd.question_ends_at,
      'phaseStartedAt', sd.phase_started_at,
      'phaseEndsAt', sd.phase_ends_at,
      'partIndex', sd.part_index,
      'partCount', sd.part_count,
      'currentPartStartIndex', sd.current_part_start_index,
      'currentPartEndIndex', sd.current_part_end_index,
      'currentSectionId', (select section_id from current_section),
      'currentSectionTitle', (select section_title from current_section),
      'sectionIndex', sd.part_index,
      'sectionCount', sd.part_count,
      'currentSectionStartIndex', sd.current_part_start_index,
      'currentSectionEndIndex', sd.current_part_end_index,
      'isPaused', sd.paused_at is not null,
      'pausedAt', sd.paused_at,
      'finishedAt', sd.finished_at,
      'createdAt', sd.created_at,
      'updatedAt', sd.updated_at
    ),
    'game', (
      select jsonb_build_object(
        'id', gd.id,
        'title', gd.title,
        'titleI18n', gd.title_i18n,
        'primaryLocale', gd.primary_locale,
        'ownerId', gd.owner_id,
        'defaultQuestionPoints', gd.default_question_points,
        'defaultSectionIntermissionSeconds', gd.default_section_intermission_seconds,
        'createdAt', gd.created_at,
        'updatedAt', gd.updated_at,
        'questions', gd.questions,
        'sections', gd.sections
      )
      from game_data gd
    ),
    'players', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', pd.id,
            'sessionId', pd.session_id,
            'authUserId', pd.auth_user_id,
            'displayName', pd.display_name,
            'avatarKey', pd.avatar_key,
            'role', pd.role,
            'joinedAt', pd.joined_at,
            'lastSeenAt', pd.last_seen_at,
            'isConnected', pd.is_connected,
            'score', pd.score
          )
          order by pd.role asc, pd.score desc, pd.joined_at asc
        ),
        '[]'::jsonb
      )
      from player_data pd
    ),
    'leaderboard', (select value from leaderboard_data),
    'roundSummary', (select value from round_summary_data),
    'currentQuestion', (select value from current_question_data),
    'currentPlayerId', v_resolved_player_id,
    'viewerRole', v_viewer_role,
    'submittedOptionId', (select option_id from current_answer),
    'submittedIsCorrect', case
      when sd.phase = 'question_active' then null
      else (select is_correct from current_answer)
    end,
    'submittedPoints', case
      when sd.phase = 'question_active' then null
      else (select awarded_points from current_answer)
    end
  )
  into v_snapshot
  from session_data sd;

  return v_snapshot;
end;
$$;
