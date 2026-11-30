-- move_game_to_trash only sets deleted_at, and this list never filtered it, so a
-- deleted quiz stayed in "My quizzes" until the retention job purged it.
CREATE OR REPLACE FUNCTION "public"."list_owned_games_with_status"("p_limit" integer DEFAULT 50, "p_offset" integer DEFAULT 0) RETURNS TABLE("game_id" "uuid", "title" "text", "updated_at" timestamp with time zone, "question_count" integer, "active_session_id" "uuid", "active_invite_code" "text", "active_phase" "public"."session_phase", "active_player_count" integer, "active_host_connected" boolean, "active_session_updated_at" timestamp with time zone)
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
    active_session.updated_at as active_session_updated_at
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
