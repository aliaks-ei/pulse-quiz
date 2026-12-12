-- A quiz's pictures stay available for as long as the quiz exists: a question
-- stores the path only, never a URL that expires, and a picture a question
-- still shows cannot be handed to the reaper.

begin;

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, last_sign_in_at,
  raw_app_meta_data, raw_user_meta_data, is_anonymous
)
values
  ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'media-host@example.test', '', now(), now(),
   now(), now(), '{}', '{}', false);

insert into public.media_assets (
  owner_id, bucket_id, object_path, status, size_bytes
)
values
  ('00000000-0000-0000-0000-00000000e001', 'pulse-quiz-question-media',
   'assets/first.webp', 'ready', 1000),
  ('00000000-0000-0000-0000-00000000e001', 'pulse-quiz-question-media',
   'assets/second.webp', 'ready', 1000);

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000e001","role":"authenticated","is_anonymous":false}', true);
set local role authenticated;

-- Saved with the URL the builder holds, as older clients did.
select set_config('pq.game', public.upsert_game_with_questions(null, 'Media quiz', '{
  "primaryLocale": "en",
  "sections": [{
    "id": "00000000-0000-0000-0000-00000000e101",
    "title": "Round 1",
    "questions": [
      {"id": "00000000-0000-0000-0000-00000000e201", "prompt": "Where?",
       "points": 1, "correctOptionId": "00000000-0000-0000-0000-00000000e301",
       "media": {"kind": "image", "path": "assets/first.webp",
                 "publicUrl": "https://r2.example/assets/first.webp?X-Amz-Expires=7200"},
       "revealMedia": {"kind": "image", "path": "assets/first.webp",
                       "publicUrl": "https://r2.example/assets/first.webp?X-Amz-Expires=7200"},
       "options": [
         {"id": "00000000-0000-0000-0000-00000000e301", "text": "A"},
         {"id": "00000000-0000-0000-0000-00000000e302", "text": "B"},
         {"id": "00000000-0000-0000-0000-00000000e303", "text": "C"},
         {"id": "00000000-0000-0000-0000-00000000e304", "text": "D"}]}
    ]
  }]
}'::jsonb)::text, true);

do $$
begin
  if exists (
    select 1 from public.questions
    where game_id = current_setting('pq.game')::uuid
      and (media ? 'publicUrl' or reveal_media ? 'publicUrl')
  ) then
    raise exception 'A question stored a media URL that will expire';
  end if;

  if not exists (
    select 1 from public.questions
    where game_id = current_setting('pq.game')::uuid
      and media ->> 'path' = 'assets/first.webp'
  ) then
    raise exception 'Stripping the URL lost the media path';
  end if;

  -- The builder used to do this the moment a picture was replaced, before
  -- the quiz was saved.
  if public.schedule_media_deletion(array['assets/first.webp']) <> 0 then
    raise exception 'A picture the quiz still shows was scheduled for deletion';
  end if;
end;
$$;

-- The host replaces the picture and saves.
select public.upsert_game_with_questions(current_setting('pq.game')::uuid, 'Media quiz', '{
  "primaryLocale": "en",
  "sections": [{
    "id": "00000000-0000-0000-0000-00000000e101",
    "title": "Round 1",
    "questions": [
      {"id": "00000000-0000-0000-0000-00000000e201", "prompt": "Where?",
       "points": 1, "correctOptionId": "00000000-0000-0000-0000-00000000e301",
       "media": {"kind": "image", "path": "assets/second.webp"},
       "options": [
         {"id": "00000000-0000-0000-0000-00000000e301", "text": "A"},
         {"id": "00000000-0000-0000-0000-00000000e302", "text": "B"},
         {"id": "00000000-0000-0000-0000-00000000e303", "text": "C"},
         {"id": "00000000-0000-0000-0000-00000000e304", "text": "D"}]}
    ]
  }]
}'::jsonb);

do $$
begin
  if public.schedule_media_deletion(
    array['assets/first.webp', 'assets/second.webp']
  ) <> 1 then
    raise exception 'Only the picture the saved quiz dropped should be scheduled';
  end if;
end;
$$;

reset role;

do $$
begin
  if (
    select status from public.media_assets
    where object_path = 'assets/second.webp'
  ) <> 'ready' then
    raise exception 'The picture the quiz shows was scheduled for deletion';
  end if;

  if (
    select status from public.media_assets
    where object_path = 'assets/first.webp'
  ) <> 'scheduled_for_deletion' then
    raise exception 'The dropped picture was not scheduled for deletion';
  end if;
end;
$$;

rollback;
