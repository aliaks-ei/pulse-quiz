-- One game from save to cancel, as the host and two players would play it,
-- through the same RPCs and table grants the browser has. It holds the rules
-- that keep a game fair and a quiz recoverable: players see only their own
-- answers, points wait for the reveal, saving keeps history, a live quiz
-- cannot change, and nothing is hard-deleted from the browser.

begin;

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, last_sign_in_at,
  raw_app_meta_data, raw_user_meta_data, is_anonymous
)
values
  ('00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'flow-host@example.test', '', now(), now(),
   now(), now(), '{}', '{}', false),
  ('00000000-0000-0000-0000-00000000a002', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', null, '', null, now(), now(), now(), '{}',
   '{}', true),
  ('00000000-0000-0000-0000-00000000a003', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', null, '', null, now(), now(), now(), '{}',
   '{}', true);

-- Host: save a two-question quiz and open a room ---------------------------------

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000a001","role":"authenticated","is_anonymous":false}', true);
set local role authenticated;

select set_config('pq.game', public.upsert_game_with_questions(null, 'Flow quiz', '{
  "primaryLocale": "en",
  "coverKey": "music",
  "sections": [{
    "id": "00000000-0000-0000-0000-00000000b001",
    "title": "Round 1",
    "questions": [
      {"id": "00000000-0000-0000-0000-00000000c001", "prompt": "First",
       "points": 3, "correctOptionId": "00000000-0000-0000-0000-00000000d011",
       "options": [
         {"id": "00000000-0000-0000-0000-00000000d011", "text": "A"},
         {"id": "00000000-0000-0000-0000-00000000d012", "text": "B"},
         {"id": "00000000-0000-0000-0000-00000000d013", "text": "C"},
         {"id": "00000000-0000-0000-0000-00000000d014", "text": "D"}]},
      {"id": "00000000-0000-0000-0000-00000000c002", "prompt": "Second",
       "points": 2, "correctOptionId": "00000000-0000-0000-0000-00000000d021",
       "options": [
         {"id": "00000000-0000-0000-0000-00000000d021", "text": "A"},
         {"id": "00000000-0000-0000-0000-00000000d022", "text": "B"},
         {"id": "00000000-0000-0000-0000-00000000d023", "text": "C"},
         {"id": "00000000-0000-0000-0000-00000000d024", "text": "D"}]}
    ]
  }]
}'::jsonb)::text, true);

do $$
begin
  if not exists (
    select 1 from public.list_owned_games_with_status() library
    join public.games_with_questions editor on editor.id = library.game_id
    where library.game_id = current_setting('pq.game')::uuid
      and library.cover_key = 'music' and editor.cover_key = library.cover_key
  ) then
    raise exception 'Cover missing from library or editor';
  end if;
end;
$$;

select
  set_config('pq.session', room ->> 'sessionId', true),
  set_config('pq.invite', room ->> 'inviteCode', true)
from (select public.create_live_session(current_setting('pq.game')::uuid) as room) created;

-- Players: a wrong code is counted, then both join --------------------------------

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000a002","role":"authenticated","is_anonymous":true}', true);

do $$
begin
  if public.join_or_resume_session('ZZZZZZZZ', 'Ann') is not null then
    raise exception 'A wrong invite code returned a session';
  end if;

  if public.get_invite_session_summary('ZZZZZZZZ') is not null then
    raise exception 'A wrong invite code returned a summary';
  end if;

  if (public.join_or_resume_session(current_setting('pq.invite'), 'Ann') ->> 'viewerRole')
    is distinct from 'player' then
    raise exception 'A joiner did not join as a player';
  end if;
end;
$$;

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000a003","role":"authenticated","is_anonymous":true}', true);
select public.join_or_resume_session(current_setting('pq.invite'), 'Bob') is not null;

reset role;

do $$
begin
  if (
    select attempts from private.invite_lookup_attempts
    where user_id = '00000000-0000-0000-0000-00000000a002'
  ) is distinct from 2 then
    raise exception 'Wrong invite codes were not counted against the quota';
  end if;
end;
$$;

-- Host: start, then try to edit the live quiz --------------------------------------

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000a001","role":"authenticated","is_anonymous":false}', true);
set local role authenticated;

select public.start_gameplay(current_setting('pq.session')::uuid);

do $$
begin
  perform public.upsert_game_with_questions(
    current_setting('pq.game')::uuid,
    'Edited mid-game',
    '{"sections": [{"title": "R", "questions": []}]}'::jsonb
  );
  raise exception 'Saved a quiz while its game was running';
exception
  when others then
    if sqlerrm not like '%in a live game%' then
      raise;
    end if;
end;
$$;

-- Players: Ann answers right, and Bob cannot see it ---------------------------------

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000a002","role":"authenticated","is_anonymous":true}', true);
reset role;
do $$
declare
  room public.live_sessions;
  body jsonb;
begin
  select * into strict room from public.live_sessions
  where id = current_setting('pq.session')::uuid;
  if room.question_started_at <= now() or room.question_ends_at - room.question_started_at
    <> make_interval(secs => (select duration_seconds from public.questions
      where id = '00000000-0000-0000-0000-00000000c001')) then
    raise exception 'The preparation window cut into answering time';
  end if;
  select payload into strict body from realtime.messages
    where topic = 'quiz-question:' || room.id::text and event = 'question' and private;
  if body #>> '{question,prompt}' is distinct from 'First'
    or body -> 'question' ?| array['correctOptionId', 'revealText', 'revealMedia']
    or (body ->> 'revision')::bigint is distinct from room.phase_revision
    or (body ->> 'startedAt')::timestamptz is distinct from room.question_started_at then
    raise exception 'Invalid private question broadcast';
  end if;
end;
$$;

-- Make the early-submission check deterministic even on a slow runner.
update public.live_sessions set question_started_at = clock_timestamp() + interval '2 seconds'
where id = current_setting('pq.session')::uuid;
set local role authenticated;
-- The browser cannot open the question early by claiming a future clock.
do $$
begin
  perform public.submit_answer(
    current_setting('pq.session')::uuid,
    '00000000-0000-0000-0000-00000000c001',
    '00000000-0000-0000-0000-00000000d011',
    (extract(epoch from now()) * 1000)::bigint + 5000
  );
  raise exception 'An answer was accepted before the scheduled start';
exception when others then
  if sqlerrm not like 'This question is no longer%' then raise; end if;
end;
$$;

reset role;
-- Move this fixture past the preparation window without sleeping.
update public.live_sessions set question_started_at = now() - interval '1 second'
where id = current_setting('pq.session')::uuid;
set local role authenticated;
select public.submit_answer(
  current_setting('pq.session')::uuid,
  '00000000-0000-0000-0000-00000000c001',
  '00000000-0000-0000-0000-00000000d011'
);

do $$
begin
  if (select count(*) from public.answer_submissions) <> 1 then
    raise exception 'A player cannot read their own submission';
  end if;
end;
$$;

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000a003","role":"authenticated","is_anonymous":true}', true);

do $$
begin
  if (select count(*) from public.answer_submissions) <> 0 then
    raise exception 'A player can read another player''s submission';
  end if;
end;
$$;

reset role;

do $$
begin
  if (
    select score from public.session_players
    where auth_user_id = '00000000-0000-0000-0000-00000000a002'
  ) <> 0 then
    raise exception 'Points were added before the reveal';
  end if;
end;
$$;

-- Bob answers wrong. Everyone has answered, so the reveal starts --------------------

set local role authenticated;
select public.submit_answer(
  current_setting('pq.session')::uuid,
  '00000000-0000-0000-0000-00000000c001',
  '00000000-0000-0000-0000-00000000d012'
);
reset role;

-- now() is fixed for the whole transaction, so move the deadline instead of
-- waiting for it.
update public.live_sessions
set phase_ends_at = now() - interval '1 second'
where id = current_setting('pq.session')::uuid;

select public.sync_live_session_phase(current_setting('pq.session')::uuid);
select public.sync_live_session_phase(current_setting('pq.session')::uuid);

do $$
declare
  ann_score integer;
  bob_score integer;
begin
  if (select phase from public.live_sessions where id = current_setting('pq.session')::uuid)
    <> 'answer_reveal' then
    raise exception 'The game did not reach the reveal';
  end if;

  select score into ann_score from public.session_players
  where auth_user_id = '00000000-0000-0000-0000-00000000a002';
  select score into bob_score from public.session_players
  where auth_user_id = '00000000-0000-0000-0000-00000000a003';

  if ann_score <> 3 or bob_score <> 0 then
    raise exception 'Reveal scored Ann % and Bob %, expected 3 and 0', ann_score, bob_score;
  end if;
end;
$$;

select public.finish_session(current_setting('pq.session')::uuid);

-- Host: save again, drop the second question, keep the history ---------------------

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000a001","role":"authenticated","is_anonymous":false}', true);
set local role authenticated;

select public.upsert_game_with_questions(current_setting('pq.game')::uuid, 'Flow quiz', '{
  "primaryLocale": "en",
  "sections": [{
    "id": "00000000-0000-0000-0000-00000000b001",
    "title": "Round 1",
    "questions": [
      {"id": "00000000-0000-0000-0000-00000000c001", "prompt": "First, edited",
       "points": 3, "correctOptionId": "00000000-0000-0000-0000-00000000d012",
       "options": [
         {"id": "00000000-0000-0000-0000-00000000d012", "text": "B"},
         {"id": "00000000-0000-0000-0000-00000000d011", "text": "A"},
         {"id": "00000000-0000-0000-0000-00000000d013", "text": "C"},
         {"id": "00000000-0000-0000-0000-00000000d014", "text": "D"}]}
    ]
  }]
}'::jsonb);

-- Host: the browser cannot write around the RPCs ------------------------------------

do $$
begin
  delete from public.games where id = current_setting('pq.game')::uuid;
  raise exception 'A host hard-deleted a quiz through the table';
exception
  when insufficient_privilege then null;
end;
$$;

do $$
begin
  update public.media_assets set size_bytes = 0;
  raise exception 'A host rewrote media_assets through the table';
exception
  when insufficient_privilege then null;
end;
$$;

select public.cancel_session(current_setting('pq.session')::uuid);

do $$
begin
  if exists (
    select 1 from public.list_past_sessions()
    where session_id = current_setting('pq.session')::uuid
  ) then
    raise exception 'A deleted game still shows in the history';
  end if;
end;
$$;

reset role;

do $$
begin
  if (select count(*) from public.answer_submissions
      where session_id = current_setting('pq.session')::uuid) <> 2 then
    raise exception 'Saving the quiz lost answers to a question it kept';
  end if;

  if (select count(*) from public.questions
      where game_id = current_setting('pq.game')::uuid) <> 1 then
    raise exception 'Saving the quiz did not remove the dropped question';
  end if;

  if (select prompt from public.questions
      where id = '00000000-0000-0000-0000-00000000c001') <> 'First, edited' then
    raise exception 'Saving the quiz did not update the kept question';
  end if;

  if (select deleted_at from public.live_sessions
      where id = current_setting('pq.session')::uuid) is null then
    raise exception 'Deleting a game from history removed the row';
  end if;
end;
$$;

rollback;
