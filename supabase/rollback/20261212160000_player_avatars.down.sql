-- Reverts supabase/migrations/20261212160000_player_avatars.sql.
--
-- Not a migration (the CLI never runs this folder). Run it by hand, in this order:
--   1. Redeploy the previous app version first (or keep the new one: it tolerates
--      missing avatars, but its queries select the avatar columns, so it must be
--      rolled back before step 3).
--   2. Empty the bucket through the Storage API: Supabase blocks deleting rows from
--      storage.objects directly. Dashboard > Storage > player-avatars > select all
--      > Delete, or `supabase storage rm -r ss:///player-avatars --experimental`.
--   3. psql "$DATABASE_URL" -f supabase/rollback/20261212160000_player_avatars.down.sql
--   4. Remove the migration from history so `db push` doesn't skip a re-apply:
--      supabase migration repair --status reverted 20261212160000

begin;

drop function if exists public.expired_player_avatars(int, int);

-- replay_game exactly as in 20261211190848_game_logic.sql.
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

  insert into public.players (game_id, token_hash, name)
  select v_new, token_hash, name from public.players where game_id = p_game order by joined_at;

  update public.games set next_game_id = v_new where id = p_game;
  return v_new;
end $$;

drop index if exists public.players_avatar_path;
alter table public.players drop column if exists avatar_path, drop column if exists avatar_emoji;

-- Fails (on purpose) if step 2 was skipped and selfies remain.
delete from storage.buckets where id = 'player-avatars';

commit;
