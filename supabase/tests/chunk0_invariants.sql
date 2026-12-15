begin;

do $$
declare
  expected_private_tables text[] := array[
    'account_plan_assignments',
    'game_mode_catalog',
    'invite_lookup_attempts',
    'plan_definitions',
    'question_type_catalog',
    'retention_runs',
    'retention_settings',
    'translation_quota_windows',
    'usage_counters'
  ];
  actual_private_tables text[];
  expected_browser_rpcs text[] := array[
    'authorize_media_paths(text[],uuid)',
    'cancel_session(uuid)',
    'consume_translation_quota()',
    'create_live_session(uuid)',
    'get_invite_session_summary(text)',
    'get_my_entitlements()',
    'get_owned_game_status(uuid)',
    'get_server_time()',
    'get_session_snapshot(uuid,uuid)',
    'host_advance_session_phase(uuid,session_phase)',
    -- Called by RLS policies, not by the browser. See the policy
    -- dependency check below.
    'is_game_owner(uuid)',
    'is_session_participant(uuid)',
    'join_or_resume_session(text,text,text,uuid,uuid)',
    'list_owned_games_with_status(integer,integer)',
    'list_past_sessions(integer,integer)',
    'move_game_to_trash(uuid)',
    'pause_session_flow(uuid)',
    'restore_game_from_trash(uuid)',
    'resume_session_flow(uuid)',
    'save_game(uuid,jsonb,integer,uuid)',
    'schedule_media_deletion(text[])',
    'set_game_answer_reveal_settings(uuid,integer,boolean)',
    'set_game_primary_locale(uuid,text)',
    'start_gameplay(uuid)',
    'submit_answer(uuid,uuid,uuid,bigint)',
    'update_session_presence(uuid,uuid,boolean)',
    'upsert_game_with_questions(uuid,text,jsonb)'
  ];
  actual_browser_rpcs text[];
  entitlement record;
begin
  select array_agg(table_name order by table_name)
  into actual_private_tables
  from information_schema.tables
  where table_schema = 'private' and table_type = 'BASE TABLE';

  if actual_private_tables is distinct from expected_private_tables then
    raise exception 'Unexpected private schema tables: %', actual_private_tables;
  end if;

  if (
    select count(*)
    from pg_trigger trigger
    join pg_class relation on relation.oid = trigger.tgrelid
    join pg_namespace namespace on namespace.oid = relation.relnamespace
    where namespace.nspname = 'public'
      and trigger.tgname in (
        'trg_live_sessions_room_limit',
        'trg_session_players_capacity'
      )
      and trigger.tgenabled = 'O'
      and not trigger.tgisinternal
  ) <> 2 then
    raise exception 'Entitlement trigger is missing or disabled';
  end if;

  select * into entitlement
  from private.account_entitlements('00000000-0000-0000-0000-000000000001');

  if entitlement.plan_key <> 'free'
    or entitlement.max_active_rooms_per_account <> 1
    or entitlement.max_players_per_room <> 10
    or entitlement.max_storage_bytes <> 524288000 then
    raise exception 'Free entitlement defaults do not match production';
  end if;

  select array_agg(procedure.oid::regprocedure::text order by procedure.oid::regprocedure::text)
  into actual_browser_rpcs
  from pg_proc procedure
  join pg_namespace namespace on namespace.oid = procedure.pronamespace
  where namespace.nspname = 'public'
    and has_function_privilege('authenticated', procedure.oid, 'execute');

  if actual_browser_rpcs is distinct from expected_browser_rpcs then
    raise exception 'Authenticated RPC grant drift: %', actual_browser_rpcs;
  end if;

  if exists (
    select 1
    from pg_proc procedure
    join pg_namespace namespace on namespace.oid = procedure.pronamespace
    where namespace.nspname = 'public'
      and (
        has_function_privilege('anon', procedure.oid, 'execute')
      )
  ) then
    raise exception 'Public or anonymous role can execute a public function';
  end if;
end;
$$;

-- An RLS policy expression runs as the role it restricts, so every function a
-- policy names must be executable by that role. Revoking execute in bulk and
-- re-granting only the RPC entry points broke exactly this and nothing else,
-- and the grant-set assertion above could not see it.
do $$
declare
  gap record;
begin
  for gap in
    select
      relation.relname as table_name,
      policy.polname as policy_name,
      procedure.oid::regprocedure::text as function_name,
      grantee.rolname as role_name
    from pg_policy policy
    join pg_class relation on relation.oid = policy.polrelid
    join pg_namespace namespace on namespace.oid = relation.relnamespace
    cross join lateral unnest(policy.polroles) as policy_role(oid)
    join pg_roles grantee on grantee.oid = policy_role.oid
    join pg_proc procedure on true
    join pg_namespace function_namespace
      on function_namespace.oid = procedure.pronamespace
    where namespace.nspname = 'public'
      and function_namespace.nspname = 'public'
      and policy_role.oid <> 0
      and (
        coalesce(pg_get_expr(policy.polqual, policy.polrelid), '')
        || ' '
        || coalesce(pg_get_expr(policy.polwithcheck, policy.polrelid), '')
      ) like '%' || procedure.proname || '(%'
      and not has_function_privilege(grantee.rolname, procedure.oid, 'execute')
  loop
    raise exception 'Policy % on % calls % which % cannot execute',
      gap.policy_name, gap.table_name, gap.function_name, gap.role_name;
  end loop;
end;
$$;

create function public.chunk0_scratch_function()
returns void
language sql
as $$ select null::void $$;

do $$
begin
  if has_function_privilege('anon', 'public.chunk0_scratch_function()', 'execute')
    or has_function_privilege('authenticated', 'public.chunk0_scratch_function()', 'execute') then
    raise exception 'Default privileges exposed a newly created function';
  end if;
end;
$$;

-- Browser writes go through RPCs. A table grant past SELECT lets a token write
-- around them, which is how a quiz could be hard-deleted past the trash.
create table public.chunk0_scratch_table (id integer);

do $$
declare
  writable text;
begin
  select string_agg(distinct table_name || ' to ' || grantee, ', ')
  into writable
  from information_schema.role_table_grants
  where table_schema = 'public'
    and grantee in ('anon', 'authenticated')
    and privilege_type <> 'SELECT';

  if writable is not null then
    raise exception 'Browser roles can write public tables: %', writable;
  end if;
end;
$$;

do $$
declare
  test_user_id constant uuid := '00000000-0000-0000-0000-000000000010';
  test_game_id constant uuid := '00000000-0000-0000-0000-000000000020';
  test_session_id constant uuid := '00000000-0000-0000-0000-000000000030';
begin
  insert into auth.users (
    id, instance_id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data
  ) values (
    test_user_id,
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'chunk0@example.test',
    '',
    now(),
    now(),
    now(),
    '{}',
    '{}'
  );

  insert into public.games (id, owner_id, title)
  values (test_game_id, test_user_id, 'Chunk 0 verification');

  insert into public.live_sessions (
    id, game_id, title, invite_code, created_by
  ) values (
    -- The generator, not a literal: a code it produces must satisfy the
    -- table's own check constraint, which is what broke room creation when
    -- the generator was widened and the constraint was left at 6 characters.
    test_session_id, test_game_id, 'Chunk 0 verification',
    public.generate_invite_code(), test_user_id
  );
end;
$$;

rollback;
