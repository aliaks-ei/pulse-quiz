-- Keep a quiz's pictures available for as long as the quiz exists.
--
-- 1. The builder saved the presigned URL it got at upload into the question
--    row, and the client reused any URL it found there instead of minting a
--    new one. Presigned URLs expire after two hours, so every picture in a
--    quiz stopped loading two hours after it was uploaded. Rows from before R2
--    hold legacy Storage URLs, which break the day those bytes are removed.
--    A question row now stores the path only: a trigger drops publicUrl on
--    every write, and the rows saved so far are cleaned below.
-- 2. Replacing or removing a picture in the builder scheduled the old object
--    for deletion at once, before the quiz was saved. A host who then left
--    without saving kept a quiz that still showed that picture, and the reaper
--    deleted its bytes the same night. schedule_media_deletion now refuses any
--    path a question still references, and the builder calls it after a save.
--    The retention jobs already check references before they mark anything.

-- 1. Paths only ----------------------------------------------------------------

create or replace function private.strip_question_media_urls()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if jsonb_typeof(new.media) = 'object' then
    new.media := new.media - 'publicUrl';
  end if;

  if jsonb_typeof(new.reveal_media) = 'object' then
    new.reveal_media := new.reveal_media - 'publicUrl';
  end if;

  return new;
end;
$$;

revoke all on function private.strip_question_media_urls()
  from public, anon, authenticated;

drop trigger if exists questions_strip_media_urls on public.questions;

create trigger questions_strip_media_urls
before insert or update of media, reveal_media on public.questions
for each row execute function private.strip_question_media_urls();

-- The trigger strips the URL; the assignment is only there to fire it.
update public.questions
set
  media = media,
  reveal_media = reveal_media
where media ? 'publicUrl'
  or reveal_media ? 'publicUrl';

-- 2. No deletion while referenced ---------------------------------------------

-- Undo any marking that already caught a picture a question still shows, so
-- the reaper cannot take it. A trashed quiz counts: it can still be restored,
-- and private.purge_trashed_games marks its media when it is purged.
update public.media_assets asset
set
  status = 'ready',
  scheduled_for_deletion_at = null,
  updated_at = now()
where asset.status = 'scheduled_for_deletion'
  and asset.bucket_id <> 'player-avatars'
  and exists (
    select 1
    from public.questions question
    where question.media ->> 'path' = asset.object_path
      or question.reveal_media ->> 'path' = asset.object_path
  );

create or replace function public.schedule_media_deletion(p_paths text[])
returns integer
language sql
volatile
security definer
set search_path = public, pg_temp
as $$
  with scheduled as (
    update public.media_assets asset
    set
      status = 'scheduled_for_deletion',
      scheduled_for_deletion_at = now(),
      updated_at = now()
    where asset.owner_id = (select auth.uid())
      and asset.object_path = any (coalesce(p_paths, array[]::text[]))
      and asset.status <> 'scheduled_for_deletion'
      and not exists (
        select 1
        from public.questions question
        where question.media ->> 'path' = asset.object_path
          or question.reveal_media ->> 'path' = asset.object_path
      )
    returning 1
  )
  select count(*)::integer from scheduled;
$$;

revoke all on function public.schedule_media_deletion(text[]) from public, anon;
grant execute on function public.schedule_media_deletion(text[])
  to authenticated, service_role;
