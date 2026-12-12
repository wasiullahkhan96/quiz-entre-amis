import { randomUUID } from "node:crypto";
import { AppError, badRequest } from "@/lib/errors";
import { bearer, route } from "@/lib/http";
import { authorizeQuiz } from "@/lib/quizzes";
import { db } from "@/lib/supabase/server";
import { hostClip } from "@/lib/game/service";
type Ctx = RouteContext<"/api/quizzes/[id]/audio">;
const types = new Map([
  ["audio/mpeg", "mp3"],
  ["audio/mp4", "m4a"],
  ["audio/wav", "wav"],
  ["audio/x-wav", "wav"],
]);
const bucket = "quiz-night-clips";
export const POST = route(async (req, ctx: Ctx) => {
  const { id } = await ctx.params;
  await authorizeQuiz(id, bearer(req));
  const file = (await req.formData())?.get("file");
  if (!(file instanceof File) || !types.has(file.type)) throw badRequest("invalid_audio");
  if (!file.size || file.size > 3000000) throw new AppError(413, "clip_size");
  const storage = db().storage;
  if (!(await storage.getBucket(bucket)).data) {
    await storage.createBucket(bucket, { public: false, fileSizeLimit: 3000000, allowedMimeTypes: [...types.keys()] });
  }
  const path = id + "/" + randomUUID() + "." + types.get(file.type);
  const { error } = await storage.from(bucket).upload(path, file, { contentType: file.type });
  if (error) throw error;
  return { path };
});
export const GET = route(async (req, ctx: Ctx) => {
  const { id } = await ctx.params;
  const params = new URL(req.url).searchParams;
  const game = params.get("game");
  const token = bearer(req);
  const path = game ? await hostClip(game, token) : (await authorizeQuiz(id, token), params.get("path"));
  if (!path || !path.startsWith(id + "/") || !/^[-a-f0-9]{36}\/[-a-f0-9]{36}\.(mp3|wav|m4a)$/.test(path))
    throw badRequest("invalid_clip");
  const { data, error } = await db().storage.from(bucket).createSignedUrl(path, 600);
  if (error) throw error;
  return { url: data.signedUrl };
});
