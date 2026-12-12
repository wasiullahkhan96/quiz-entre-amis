import { after } from "next/server";
import { z } from "zod";
import { sweepSelfies } from "@/lib/game/avatars";
import { startGame } from "@/lib/game/service";
import { bearer, body, route } from "@/lib/http";

/** Open a lobby. Authorized with the quiz's edit token; returns the host token. */
export const POST = route(async (req) => {
  const token = bearer(req);
  const { quizId } = await body(req, z.object({ quizId: z.string() }));
  const game = await startGame(quizId, token);
  // Best effort: delete selfies from games that ended a while ago.
  after(() => sweepSelfies().catch((e) => console.error("selfie sweep failed", e)));
  return game;
});
