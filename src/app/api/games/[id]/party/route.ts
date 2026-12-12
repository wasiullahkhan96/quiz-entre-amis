import { z } from "zod";
import { bearer, body, route } from "@/lib/http";
import { gameRecap, intermission } from "@/lib/game/service";
type Ctx = RouteContext<"/api/games/[id]/party">;
export const POST = route(async (req, ctx: Ctx) => {
  const token = bearer(req);
  const input = await body(
    req,
    z.object({
      index: z.number().int().min(0).max(49),
      action: z.enum(["risk", "close", "pick"]),
      choice: z.number().int().default(-1),
    }),
  );
  return intermission((await ctx.params).id, token, input.index, input.action, input.choice);
});
export const GET = route(async (req, ctx: Ctx) =>
  gameRecap((await ctx.params).id, bearer(req), new URL(req.url).searchParams.has("host")),
);
