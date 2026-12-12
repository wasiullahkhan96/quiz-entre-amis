-- Player avatars: an emoji or a selfie, stored apart from the nickname.
--
-- Backward compatible: both columns are nullable and nothing reads them unless
-- the app does. Old app versions keep working against this schema (they just
-- don't show or copy avatars). Rollback: supabase/rollback/20261212160000_player_avatars.down.sql
--
-- Privacy model for selfies
--   * They live in a PRIVATE bucket with no storage policies, so anon and
--     authenticated clients can't list, read or write them. Only the server
--     (secret key) touches the bucket.
--   * Browsers get them through /api/games/<game>/avatars/<player>, using a
--     short-lived HMAC-signed URL that is only handed out inside the host and
--     player views of that game. No public, permanent URL exists.
--   * Realtime messages stay tiny version pokes: no image data, no URLs.
--   * A selfie is deleted once no game that uses it has been created or ended
--     in the last few hours (see expired_player_avatars and /api/cron/avatars).

alter table public.players
  add column avatar_emoji text
    check (avatar_emoji is null or char_length(avatar_emoji) between 1 and 8),
  -- Storage path in the player-avatars bucket: `<game id>/<random>.jpg`.
  add column avatar_path text
    check (avatar_path is null or avatar_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{16,40}\.jpg$');

-- Selfies are tiny JPEGs (about 256x256, normally well under 100 KB).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('player-avatars', 'player-avatars', false, 153600, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Rematches keep each player's avatar (same selfie object, nothing re-uploaded).
create or replace function public.replay_game(p_game uuid, p_pin text) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_new uuid;
begin
  perform 1 from public.games where id = p_game and status = 'ended' and next_game_id is null for update;
  if not found then
    return null;
  end if;

  insert into public.games (quiz_id, pin, host_token_hash, locale, questions)
  select quiz_id, p_pin, host_token_hash, locale, questions from public.games where id = p_game
  returning id into v_new;

  insert into public.players (game_id, token_hash, name, avatar_emoji, avatar_path)
  select v_new, token_hash, name, avatar_emoji, avatar_path from public.players where game_id = p_game order by joined_at;

  update public.games set next_game_id = v_new where id = p_game;
  return v_new;
end $$;

-- Selfies that can be deleted: older than p_keep_hours and not used by any game
-- created or ended within p_keep_hours (so rematches keep them alive). Uploads
-- that never made it into a player row are included too.
-- The server deletes the returned objects through the Storage API, then clears
-- the matching avatar_path values.
create function public.expired_player_avatars(p_keep_hours int, p_limit int) returns setof text
language sql stable security definer set search_path = '' as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'player-avatars'
     and o.created_at < now() - make_interval(hours => p_keep_hours)
     and not exists (
       select 1
         from public.players p
         join public.games g on g.id = p.game_id
        where p.avatar_path = o.name
          and greatest(g.created_at, coalesce(g.ended_at, g.created_at)) > now() - make_interval(hours => p_keep_hours)
     )
   order by o.created_at
   limit greatest(0, least(p_limit, 1000));
$$;

create index players_avatar_path on public.players (avatar_path) where avatar_path is not null;

revoke execute on function public.expired_player_avatars(int, int) from public, anon, authenticated;
grant execute on function public.expired_player_avatars(int, int) to service_role;
revoke execute on function public.replay_game(uuid, text) from public, anon, authenticated;
grant execute on function public.replay_game(uuid, text) to service_role;
