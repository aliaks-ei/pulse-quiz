-- The builder saves a quiz while the host writes it. An unfinished quiz is
-- stored and listed as not ready, a room cannot be opened for it, a stale
-- window cannot overwrite newer work, and saving what did not change writes
-- no rows.

begin;

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, last_sign_in_at,
  raw_app_meta_data, raw_user_meta_data, is_anonymous
)
values
  ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'autosave-host@example.test', '', now(),
   now(), now(), now(), '{}', '{}', false),
  ('00000000-0000-0000-0000-00000000e002', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'autosave-other@example.test', '', now(),
   now(), now(), now(), '{}', '{}', false);

select set_config('pq.game', '00000000-0000-0000-0000-00000000f001', true);
select set_config('pq.tab', '00000000-0000-0000-0000-00000000f0a1', true);
select set_config('pq.other_tab', '00000000-0000-0000-0000-00000000f0a2', true);

-- The four answers of the first question, written as the host types them.
create function pg_temp.first_question(p_prompt text, p_answer text, p_correct text)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'id', '00000000-0000-0000-0000-00000000f101',
    'prompt', p_prompt,
    'points', 1,
    'durationSeconds', 45,
    'correctOptionId', p_correct,
    'options', jsonb_build_array(
      jsonb_build_object('id', '00000000-0000-0000-0000-00000000f111', 'text', p_answer),
      jsonb_build_object('id', '00000000-0000-0000-0000-00000000f112', 'text', p_answer),
      jsonb_build_object('id', '00000000-0000-0000-0000-00000000f113', 'text', p_answer),
      jsonb_build_object('id', '00000000-0000-0000-0000-00000000f114', 'text', p_answer)
    )
  );
$$;

create function pg_temp.second_question()
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'id', '00000000-0000-0000-0000-00000000f102',
    'prompt', 'Second',
    'points', 1,
    'durationSeconds', 45,
    'correctOptionId', '00000000-0000-0000-0000-00000000f121',
    'options', jsonb_build_array(
      jsonb_build_object('id', '00000000-0000-0000-0000-00000000f121', 'text', 'A'),
      jsonb_build_object('id', '00000000-0000-0000-0000-00000000f122', 'text', 'B'),
      jsonb_build_object('id', '00000000-0000-0000-0000-00000000f123', 'text', 'C'),
      jsonb_build_object('id', '00000000-0000-0000-0000-00000000f124', 'text', 'D')
    )
  );
$$;

create function pg_temp.quiz(p_questions jsonb)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'title', 'Autosave quiz',
    'primaryLocale', 'en',
    'sections', jsonb_build_array(jsonb_build_object(
      'id', '00000000-0000-0000-0000-00000000f201',
      'title', 'Round 1',
      'questions', p_questions
    ))
  );
$$;

grant execute on function pg_temp.first_question(text, text, text) to authenticated;
grant execute on function pg_temp.second_question() to authenticated;
grant execute on function pg_temp.quiz(jsonb) to authenticated;

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000e001","role":"authenticated","is_anonymous":false}', true);
set local role authenticated;

-- A name is enough to create the quiz ---------------------------------------------

do $$
declare
  saved jsonb;
  listed record;
begin
  saved := public.save_game(
    current_setting('pq.game')::uuid,
    '{"title": "Autosave quiz", "sections": []}'::jsonb,
    null,
    current_setting('pq.tab')::uuid
  );

  if (saved ->> 'revision')::integer <> 1 then
    raise exception 'A new quiz did not start at revision 1: %', saved;
  end if;

  select * into listed
  from public.list_owned_games_with_status()
  where game_id = current_setting('pq.game')::uuid;

  if listed.game_id is null or listed.question_count <> 0 or listed.is_ready then
    raise exception 'A quiz with only a name is missing or listed as ready';
  end if;
end;
$$;

do $$
begin
  perform public.create_live_session(current_setting('pq.game')::uuid);
  raise exception 'Opened a room for a quiz with no questions';
exception
  when others then
    if sqlerrm not like '%not finished%' then
      raise;
    end if;
end;
$$;

-- A blank question is stored as it is ---------------------------------------------

select public.save_game(
  current_setting('pq.game')::uuid,
  pg_temp.quiz(jsonb_build_array(pg_temp.first_question('', '', ''))),
  1,
  current_setting('pq.tab')::uuid
);

do $$
begin
  if not exists (
    select 1 from public.games_with_questions g
    where g.id = current_setting('pq.game')::uuid
      and g.revision = 2
      and g.questions -> 0 ->> 'prompt' = ''
      and g.questions -> 0 ->> 'correct_option_id' is null
      and jsonb_array_length(g.questions -> 0 -> 'options') = 4
  ) then
    raise exception 'A blank question was not stored as it was written';
  end if;
end;
$$;

-- A stale window is refused; the window that saved last may retry -----------------

do $$
begin
  perform public.save_game(
    current_setting('pq.game')::uuid,
    pg_temp.quiz('[]'::jsonb),
    1,
    current_setting('pq.other_tab')::uuid
  );
  raise exception 'A stale window overwrote a newer save';
exception
  when sqlstate 'PT409' then
    null;
end;
$$;

do $$
declare
  saved jsonb;
begin
  -- Revision 2 came from this window, whose answer we pretend was lost.
  saved := public.save_game(
    current_setting('pq.game')::uuid,
    pg_temp.quiz(jsonb_build_array(pg_temp.first_question('', '', ''))),
    1,
    current_setting('pq.tab')::uuid
  );

  if (saved ->> 'revision')::integer <> 3 then
    raise exception 'A retried save was refused or miscounted: %', saved;
  end if;
end;
$$;

-- Another host cannot write to the quiz --------------------------------------------

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000e002","role":"authenticated","is_anonymous":false}', true);

do $$
begin
  perform public.save_game(
    current_setting('pq.game')::uuid,
    pg_temp.quiz('[]'::jsonb)
  );
  raise exception 'Another host saved over the quiz';
exception
  when others then
    if sqlerrm not like '%not owned%' then
      raise;
    end if;
end;
$$;

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000e001","role":"authenticated","is_anonymous":false}', true);

-- Finished: ready, and saving it again writes nothing ------------------------------

select public.save_game(
  current_setting('pq.game')::uuid,
  pg_temp.quiz(jsonb_build_array(
    pg_temp.first_question('First', 'Answer', '00000000-0000-0000-0000-00000000f112'),
    pg_temp.second_question()
  )),
  3,
  current_setting('pq.tab')::uuid
);

do $$
begin
  if not (
    select is_ready from public.get_owned_game_status(current_setting('pq.game')::uuid)
  ) then
    raise exception 'A finished quiz is not ready';
  end if;
end;
$$;

reset role;

select set_config('pq.versions', (
  select string_agg(row_version, ',' order by row_version)
  from (
    select xmin::text as row_version from public.questions
    where game_id = current_setting('pq.game')::uuid
    union all
    select o.xmin::text from public.question_options o
    join public.questions q on q.id = o.question_id
    where q.game_id = current_setting('pq.game')::uuid
    union all
    select xmin::text from public.game_sections
    where game_id = current_setting('pq.game')::uuid
  ) versions
), true);

set local role authenticated;

select public.save_game(
  current_setting('pq.game')::uuid,
  pg_temp.quiz(jsonb_build_array(
    pg_temp.first_question('First', 'Answer', '00000000-0000-0000-0000-00000000f112'),
    pg_temp.second_question()
  )),
  4,
  current_setting('pq.tab')::uuid
);

reset role;

do $$
begin
  if current_setting('pq.versions') is distinct from (
    select string_agg(row_version, ',' order by row_version)
    from (
      select xmin::text as row_version from public.questions
      where game_id = current_setting('pq.game')::uuid
      union all
      select o.xmin::text from public.question_options o
      join public.questions q on q.id = o.question_id
      where q.game_id = current_setting('pq.game')::uuid
      union all
      select xmin::text from public.game_sections
      where game_id = current_setting('pq.game')::uuid
    ) versions
  ) then
    raise exception 'Saving an unchanged quiz rewrote its rows';
  end if;
end;
$$;

set local role authenticated;

-- Questions swap places without a position clash ----------------------------------

select public.save_game(
  current_setting('pq.game')::uuid,
  pg_temp.quiz(jsonb_build_array(
    pg_temp.second_question(),
    pg_temp.first_question('First', 'Answer', '00000000-0000-0000-0000-00000000f112')
  )),
  5,
  current_setting('pq.tab')::uuid
);

do $$
begin
  if (
    select g.questions -> 0 ->> 'prompt' from public.games_with_questions g
    where g.id = current_setting('pq.game')::uuid
  ) <> 'Second' then
    raise exception 'Swapped questions kept their old order';
  end if;
end;
$$;

-- A round with no questions is not stored, and a finished quiz opens a room --------

select public.save_game(
  current_setting('pq.game')::uuid,
  pg_temp.quiz(jsonb_build_array(pg_temp.second_question()))
    || jsonb_build_object('sections', jsonb_build_array(
      jsonb_build_object(
        'id', '00000000-0000-0000-0000-00000000f201',
        'title', 'Round 1',
        'questions', jsonb_build_array(pg_temp.second_question())
      ),
      jsonb_build_object(
        'id', '00000000-0000-0000-0000-00000000f202',
        'title', 'Round 2',
        'questions', '[]'::jsonb
      )
    )),
  6,
  current_setting('pq.tab')::uuid
);

do $$
begin
  if jsonb_array_length((
    select g.sections from public.games_with_questions g
    where g.id = current_setting('pq.game')::uuid
  )) <> 1 then
    raise exception 'An empty round was stored';
  end if;

  perform public.create_live_session(current_setting('pq.game')::uuid);
end;
$$;

rollback;
