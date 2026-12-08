-- Players' phones now show the question picture above the answers, so the
-- snapshot gives them the current question's media while the question is
-- open. media-url already signs URLs for players in the room
-- (authorize_media_paths), so only the snapshot changes. The body is the
-- 20260817092638 version plus the block marked below.

create or replace function public.get_session_snapshot(
  p_session_id uuid,
  p_current_player_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_snapshot jsonb;
  v_game jsonb;
  v_questions jsonb;
  v_sections jsonb;
  v_phase text;
  v_viewer_role text;
  v_index integer;
  v_question jsonb;
begin
  v_snapshot := public.get_session_snapshot_before_answer_transition(
    p_session_id,
    p_current_player_id
  );

  v_snapshot := jsonb_set(
    v_snapshot,
    '{players}',
    coalesce((
      select jsonb_agg(
        (player.value - 'authUserId') || jsonb_build_object(
          'avatarAssetId', session_player.avatar_asset_id,
          'avatarAssetPath', avatar_asset.object_path
        )
        order by player.position
      )
      from jsonb_array_elements(coalesce(v_snapshot -> 'players', '[]'::jsonb))
        with ordinality as player(value, position)
      left join public.session_players session_player
        on session_player.id = (player.value ->> 'id')::uuid
      left join public.media_assets avatar_asset
        on avatar_asset.id = session_player.avatar_asset_id
        and avatar_asset.bucket_id = 'player-avatars'
        and avatar_asset.status = 'ready'
    ), '[]'::jsonb)
  );

  v_snapshot := jsonb_set(
    v_snapshot,
    '{leaderboard}',
    coalesce((
      select jsonb_agg(
        leaderboard_entry.value || jsonb_build_object(
          'avatarAssetId', session_player.avatar_asset_id,
          'avatarAssetPath', avatar_asset.object_path
        )
        order by leaderboard_entry.position
      )
      from jsonb_array_elements(coalesce(v_snapshot -> 'leaderboard', '[]'::jsonb))
        with ordinality as leaderboard_entry(value, position)
      left join public.session_players session_player
        on session_player.id = (leaderboard_entry.value ->> 'playerId')::uuid
      left join public.media_assets avatar_asset
        on avatar_asset.id = session_player.avatar_asset_id
        and avatar_asset.bucket_id = 'player-avatars'
        and avatar_asset.status = 'ready'
    ), '[]'::jsonb)
  );

  v_snapshot := jsonb_set(
    v_snapshot,
    '{roundSummary}',
    coalesce((
      select jsonb_agg(
        summary_entry.value || jsonb_build_object(
          'avatarAssetId', session_player.avatar_asset_id,
          'avatarAssetPath', avatar_asset.object_path
        )
        order by summary_entry.position
      )
      from jsonb_array_elements(coalesce(v_snapshot -> 'roundSummary', '[]'::jsonb))
        with ordinality as summary_entry(value, position)
      left join public.session_players session_player
        on session_player.id = (summary_entry.value ->> 'playerId')::uuid
      left join public.media_assets avatar_asset
        on avatar_asset.id = session_player.avatar_asset_id
        and avatar_asset.bucket_id = 'player-avatars'
        and avatar_asset.status = 'ready'
    ), '[]'::jsonb)
  );

  v_game := v_snapshot -> 'game';
  v_questions := coalesce(v_game -> 'questions', '[]'::jsonb);
  v_sections := coalesce(v_game -> 'sections', '[]'::jsonb);
  v_phase := v_snapshot #>> '{session,phase}';
  v_viewer_role := v_snapshot ->> 'viewerRole';

  if v_phase = 'answer_transition' and v_viewer_role = 'host' then
    v_index := (v_snapshot #>> '{session,currentQuestionIndex}')::integer;
    v_question := v_questions -> v_index;
    v_snapshot := jsonb_set(
      v_snapshot,
      '{currentQuestion}',
      coalesce(v_question, 'null'::jsonb)
    );
  elsif v_phase = 'answer_transition' then
    v_snapshot := jsonb_set(v_snapshot, '{currentQuestion}', 'null'::jsonb);
  end if;

  if v_phase = 'answer_transition' then
    v_snapshot := jsonb_set(v_snapshot, '{submittedIsCorrect}', 'null'::jsonb);
    v_snapshot := jsonb_set(v_snapshot, '{submittedPoints}', 'null'::jsonb);
  end if;

  -- Players get the question picture too, so their phones can show it above
  -- the answers. The TV shows it to everyone already, so it gives nothing
  -- away. Reveal media and reveal text stay with the host.
  if v_phase = 'question_active'
    and jsonb_typeof(v_snapshot -> 'currentQuestion') = 'object' then
    v_snapshot := jsonb_set(
      v_snapshot,
      '{currentQuestion,media}',
      coalesce((
        select question.media
        from public.questions question
        where question.id = (v_snapshot #>> '{currentQuestion,id}')::uuid
      ), 'null'::jsonb)
    );
  end if;

  v_snapshot := jsonb_set(
    v_snapshot,
    '{game}',
    jsonb_build_object(
      'id', v_game -> 'id',
      'title', v_game -> 'title',
      'titleI18n', v_game -> 'titleI18n',
      'primaryLocale', v_game -> 'primaryLocale',
      'questionCount', jsonb_array_length(v_questions),
      'sectionCount', jsonb_array_length(v_sections),
      'sections', v_sections
    )
  );

  return v_snapshot;
end;
$$;
