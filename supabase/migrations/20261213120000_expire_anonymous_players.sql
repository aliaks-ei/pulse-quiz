-- Anonymous accounts that did join a room. private.expire_anonymous_users keeps
-- any account with a player row, so that a paused or resumable session stays
-- safe, but it keeps them forever: an anonymous account cannot sign back in, so
-- once its rooms have gone quiet nothing can use it again.
--
-- A separate job, not a wider predicate on the armed one, so it ships
-- report-only like every other retention job and a cycle of
-- private.retention_runs can be read before it deletes anything.
--
-- An account goes when every room it sat in has been untouched for the window:
-- no phase change, finish or pause on the session, and no heartbeat from the
-- player's seat.
--
-- An account that owns a quiz, a hosted session or any media asset is still
-- left alone. A player avatar is a media asset whose row would cascade away
-- with the account while its object stays in the player-avatars bucket.

-- The player row outlives its account, so a host's past results and
-- leaderboards keep every player. Until now the row, and its answers through
-- answer_submissions, cascaded away with the account. A row without an account
-- matches no auth.uid(), so nobody can act as that player again; the unique
-- (session_id, auth_user_id) constraint treats each NULL as distinct.
alter table public.session_players
  alter column auth_user_id drop not null;

alter table public.session_players
  drop constraint session_players_auth_user_id_fkey,
  add constraint session_players_auth_user_id_fkey
    foreign key (auth_user_id) references auth.users (id) on delete set null;

insert into private.retention_settings (job_key, retain_interval)
values ('expire_anonymous_players', interval '15 days')
on conflict (job_key) do nothing;

create function private.expire_anonymous_players(p_dry_run boolean default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = private, public, pg_temp
as $$
declare
  v_settings private.retention_settings%rowtype;
  v_dry_run boolean;
  v_cutoff timestamptz;
  v_user_ids uuid[];
begin
  select * into v_settings
  from private.retention_settings
  where job_key = 'expire_anonymous_players';

  v_dry_run := coalesce(p_dry_run, not v_settings.is_armed);
  v_cutoff := now() - v_settings.retain_interval;

  select coalesce(array_agg(account.id order by account.created_at), '{}')
  into v_user_ids
  from auth.users account
  where account.is_anonymous
    and greatest(
      account.created_at,
      coalesce(account.updated_at, account.created_at),
      coalesce(account.last_sign_in_at, account.created_at)
    ) < v_cutoff
    -- Accounts without a seat are expire_anonymous_users' to take.
    and exists (
      select 1 from public.session_players player
      where player.auth_user_id = account.id
    )
    and not exists (
      select 1
      from public.session_players player
      join public.live_sessions live_session
        on live_session.id = player.session_id
      where player.auth_user_id = account.id
        and greatest(
          live_session.updated_at,
          player.joined_at,
          player.last_seen_at
        ) >= v_cutoff
    )
    and not exists (
      select 1 from public.live_sessions live_session
      where live_session.created_by = account.id
    )
    and not exists (
      select 1 from public.games game where game.owner_id = account.id
    )
    and not exists (
      select 1 from public.media_assets asset where asset.owner_id = account.id
    );

  if not v_dry_run and array_length(v_user_ids, 1) > 0 then
    delete from auth.users where id = any (v_user_ids);
  end if;

  return private.record_retention_run(
    'expire_anonymous_players',
    not v_dry_run,
    coalesce(array_length(v_user_ids, 1), 0),
    to_jsonb(v_user_ids[1:20])
  );
end;
$$;

revoke all on function private.expire_anonymous_players(boolean)
  from public, anon, authenticated;

-- Between the anonymous visitor job and the media marking, so the order of the
-- nightly run stays readable.
select cron.schedule(
  'expire-anonymous-players',
  '25 3 * * *',
  $job$select private.expire_anonymous_players()$job$
);
