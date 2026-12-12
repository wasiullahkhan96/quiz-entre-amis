import { readSelfieFor, verifyAvatarUrl } from "@/lib/game/avatars";
import { isUuid } from "@/lib/quizzes";

const notFound = () => new Response(null, { status: 404, headers: { "cache-control": "no-store" } });

/**
 * Serves one player's selfie from the private bucket. Only works with the
 * signed, expiring URL that the game's host and player views hand out.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/games/[id]/avatars/[playerId]">) {
  const { id, playerId } = await ctx.params;
  if (!isUuid(id) || !isUuid(playerId)) return notFound();
  const ok = verifyAvatarUrl(id, playerId, new URL(req.url).searchParams);
  if (!ok) return notFound();
  try {
    const blob = await readSelfieFor(id, playerId, ok.v);
    if (!blob) return notFound();
    const maxAge = Math.max(0, Math.floor((ok.exp - Date.now()) / 1000));
    return new Response(blob, {
      headers: {
        "content-type": "image/jpeg",
        // Private: never stored by shared caches/CDNs. The URL changes when it expires.
        "cache-control": `private, max-age=${maxAge}, immutable`,
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'",
        "cross-origin-resource-policy": "same-origin",
        "referrer-policy": "no-referrer",
      },
    });
  } catch (e) {
    console.error(e);
    return notFound();
  }
}
