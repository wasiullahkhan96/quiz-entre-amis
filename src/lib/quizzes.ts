import "server-only";
import { randomBytes } from "node:crypto";
import type { Locale } from "@/i18n/config";
import { AppError, badRequest, notFound } from "./errors";
import type { GameResult } from "./game/types";
import { type Question, quizSchema, type QuizInput, SAMPLE_QUESTIONS } from "./quiz";
import { standings, partyFor, type Snapshot } from "./game/party";
import { db } from "./supabase/server";
import { hashToken, newToken, tokenMatches } from "./tokens";

export const IMAGE_BUCKET = "quiz-images";
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export type EditableQuiz = QuizInput & {
  id: string;
  updatedAt: string;
  /** Public URL for each question image, keyed by storage path. */
  imageUrls: Record<string, string>;
};

export const imageUrl = (path: string) => db().storage.from(IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;

/** Creates a quiz pre-filled with the sample questions. The token is shown once, in the edit link. */
export async function createQuiz(locale: Locale): Promise<{ id: string; editToken: string }> {
  const editToken = newToken();
  const { data, error } = await db()
    .from("quizzes")
    .insert({ edit_token_hash: hashToken(editToken), locale, questions: SAMPLE_QUESTIONS[locale] })
    .select("id")
    .single();
  if (error) throw error;
  return { id: data.id, editToken };
}

/** Loads a quiz row and checks the edit token. Unknown ids and wrong tokens look the same. */
export async function authorizeQuiz(id: string, editToken: string) {
  if (!isUuid(id)) throw notFound("quiz");
  const { data, error } = await db().from("quizzes").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data || !tokenMatches(editToken, data.edit_token_hash)) throw notFound("quiz");
  return data;
}

export async function getQuiz(id: string, editToken: string): Promise<EditableQuiz> {
  return toEditable(await authorizeQuiz(id, editToken));
}

export async function saveQuiz(id: string, editToken: string, input: unknown): Promise<EditableQuiz> {
  await authorizeQuiz(id, editToken);
  const parsed = quizSchema.safeParse(input);
  if (!parsed.success) throw new AppError(422, "invalid_quiz", parsed.error.issues[0]?.message);
  if (parsed.data.questions.some((q) => q.img && !q.img.startsWith(`${id}/`))) throw badRequest("foreign_image");

  if (parsed.data.questions.some((q) => q.audio && !q.audio.startsWith(id + "/"))) throw badRequest("foreign_audio");
  const { data, error } = await db()
    .from("quizzes")
    .update({ title: parsed.data.title, locale: parsed.data.locale, questions: parsed.data.questions })
    .eq("id", id)
    .select("*")
    .single();
  if (error) throw error;
  return toEditable(data);
}

/** Stores an image the editor already resized. Returns its storage path and public URL. */
export async function uploadQuizImage(id: string, editToken: string, file: File) {
  await authorizeQuiz(id, editToken);
  const ext = IMAGE_TYPES[file.type];
  if (!ext) throw new AppError(415, "unsupported_image_type");
  if (file.size > MAX_IMAGE_BYTES) throw new AppError(413, "image_too_large");

  const path = `${id}/${randomBytes(12).toString("base64url")}.${ext}`;
  const { error } = await db()
    .storage.from(IMAGE_BUCKET)
    .upload(path, file, { contentType: file.type, cacheControl: "31536000", upsert: false });
  if (error) throw error;
  return { path, url: imageUrl(path) };
}

/** Final rankings of this quiz's finished games, newest first. */
export async function quizResults(id: string, editToken: string, limit = 20): Promise<GameResult[]> {
  await authorizeQuiz(id, editToken);
  const { data: games, error } = await db()
    .from("games")
    .select("id, ended_at, questions, players(id, name, score, last_points)")
    .eq("quiz_id", id)
    .eq("status", "ended")
    .order("ended_at", { ascending: false })
    .limit(limit);
  if (error) throw error;

  return games.map((g) => ({
    gameId: g.id,
    endedAt: g.ended_at!,
    players: standings(
      g.players.map((p) => ({ id: p.id, name: p.name, score: p.score, lastPoints: p.last_points })),
      partyFor((g.questions as Snapshot[]).at(-2), g.id)?.risk,
    ).map(({ name, score, rank }) => ({ name, score, rank })),
  }));
}

function toEditable(row: {
  id: string;
  title: string;
  locale: string;
  questions: unknown;
  updated_at: string;
}): EditableQuiz {
  const questions = row.questions as Question[];
  return {
    id: row.id,
    title: row.title,
    locale: row.locale as Locale,
    questions,
    updatedAt: row.updated_at,
    imageUrls: Object.fromEntries(questions.filter((q) => q.img).map((q) => [q.img!, imageUrl(q.img!)])),
  };
}

export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
