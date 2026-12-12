import { timingSafeEqual } from "node:crypto";
import { sweepSelfies } from "@/lib/game/avatars";

/**
 * Daily safety net for selfie cleanup (see vercel.json). New games also run a
 * sweep, so this only matters when nobody hosts for a while.
 * Vercel sends `Authorization: Bearer $CRON_SECRET` when CRON_SECRET is set.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (!secret || got.length !== want.length || !timingSafeEqual(got, want)) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: { "cache-control": "no-store" } });
  }
  let removed = 0;
  for (let i = 0; i < 10; i++) {
    const n = await sweepSelfies(200);
    removed += n;
    if (n < 200) break;
  }
  return Response.json({ removed }, { headers: { "cache-control": "no-store" } });
}
