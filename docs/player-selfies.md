# Player selfies

Players pick an avatar before joining: a selfie (phone camera), a photo from
their gallery, or one of the 8 emojis. **Let's go** stays disabled until one of
them is ready. Players who joined from an older client, or whose selfie has been
cleaned up, get their initials instead.

Avatars appear in the waiting room, the cinematic intro, the live leaderboard,
the final podium (large), the awards and the downloadable result card. They
survive reconnections (same player row) and rematches (`replay_game` copies them).

## How it works

| Step | Where | What happens |
| --- | --- | --- |
| Pick | `JoinForm.tsx` | `<input type="file" accept="image/*" capture="user">` for the camera, the same without `capture` for the gallery. |
| Shrink | `squareAvatar()` in `lib/client/resizeImage.ts` | Centre crop, 256×256 JPEG, quality lowered until ≤ 100 KB. Re-encoding drops EXIF (GPS). Preview is a local object URL: nothing is uploaded yet. |
| Join | `POST /api/games/join` | Multipart `pin`, `name`, `photo` (or JSON `{ pin, name, emoji }`, which older clients keep sending without `emoji`). |
| Validate | `checkAvatarJpeg()` in `lib/avatar-image.ts` | JPEG magic bytes, ≤ 150 KB, 64–512 px, about square, no EXIF block. Anything else: `415 invalid_avatar` / `413 avatar_too_large`. Emojis must be one of the 8. |
| Store | `lib/game/avatars.ts` | Private bucket `player-avatars`, path `<game id>/<random>.jpg`, saved in `players.avatar_path`. Emoji in `players.avatar_emoji`. The nickname is untouched. |
| Show | host / player views | `avatar: { emoji?, url? }`. `url` is `/api/games/<game>/avatars/<player>?v&e&s`: HMAC-signed, scoped to that game and player, valid 3–6 h and stable for 3 h windows so browsers cache it (`private, immutable`). |
| Serve | `GET /api/games/[id]/avatars/[playerId]` | Checks the signature, that the player belongs to the game and that the version matches, then streams from the private bucket. 404 otherwise. |
| Clean up | `expired_player_avatars()` + `sweepSelfies()` | A selfie is deleted 12 h after the last game using it was created or ended (orphaned uploads too). Runs after every new game (`after()`), and daily via the Vercel cron `/api/cron/avatars`. |

Realtime is unchanged: broadcasts are still tiny version "pokes". No image data
or URLs ever go through Realtime.

### Privacy and security

- No public URL exists: the bucket is private with no storage policies, and the
  storage path is never sent to browsers.
- Signed URLs only appear inside host and player views, which already require
  the host or player token. They expire within hours; set `AVATAR_URL_SECRET`
  to a new value to revoke all of them at once.
- Responses carry `nosniff`, `default-src 'none'`, `same-origin` CORP and
  `no-referrer`.
- Past game results (`/api/quizzes/[id]/results`) don't include avatars.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_DISABLE_SELFIES` | `0` | `1` hides the selfie buttons (emoji only). Build-time. |
| `CRON_SECRET` | unset | Needed for the daily cleanup cron. Without it the cron gets 401 and cleanup relies on new games only. |
| `AVATAR_URL_SECRET` | derived from `SUPABASE_SECRET_KEY` | Signing key for selfie URLs. |

## Deploying

1. **Database first** (needs approval for production):
   `supabase db push` applies `20261212160000_player_avatars.sql`. It only adds
   nullable columns, a private bucket, an index and a function, and redefines
   `replay_game` to also copy avatars. The current production app keeps working
   on the new schema.
2. Set `CRON_SECRET` in Vercel (Production).
3. Deploy the app.

The app also tolerates the reverse order: without the migration it plays on
without avatars (logged as a warning) instead of failing.

## Rollback

Quickest first:

1. **Turn selfies off, keep the code:** set `NEXT_PUBLIC_DISABLE_SELFIES=1` and
   redeploy. Players can only pick emojis; existing photos keep showing until
   cleaned up.
2. **Roll back the app:** in Vercel, promote the previous production deployment
   (`50d4eaa`), or revert the merge commit on `main`. The old app ignores the
   new columns and the bucket, so the database can stay as is.
3. **Roll back the database** (only after step 2):
   1. Empty the `player-avatars` bucket through the Storage API (dashboard, or
      `supabase storage rm -r ss:///player-avatars --experimental`).
   2. `psql "$DATABASE_URL" -f supabase/rollback/20261212160000_player_avatars.down.sql`
      (one transaction: it restores the previous `replay_game`, drops the
      function, index, columns and bucket, and aborts if the bucket isn't empty).
   3. `supabase migration repair --status reverted 20261212160000`.
4. Remove the `crons` entry from `vercel.json` if the app is rolled back
   without reverting the whole merge.

## Tests

| Command | Needs | Covers |
| --- | --- | --- |
| `npm test` | nothing | JPEG validation, signed URLs, join/serve routes against an in-memory Supabase, missing-schema fallback |
| `npm run build && npm run test:e2e:mock` | nothing | Browser: join gate, real compression of a 12 MP photo (4× CPU throttle), 30 players with photos/emoji/initials/broken photo on every host screen, caching, card pixels, 320 px and 390 px layouts, EN + FR |
| `npm run db:start && npm run test:db` | local Supabase | Existing game logic, plus avatars in `game.db.test.ts` |
| `npm run test:e2e` | local Supabase | `avatars.spec.ts`: selfie/emoji/old-client joins, private bucket, signed URLs, reconnection, podium, awards, card, rematch |
| `npm run build && npx next start -p 3220` then `npm run demo:party` | local Supabase | 30 players: 15 different selfies, 13 emojis, 2 old clients; scores, wagers, awards, card, reconnection, rematch, upload sizes and download counts |
