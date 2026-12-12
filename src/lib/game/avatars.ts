import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { AppError } from "@/lib/errors";
import { checkAvatarJpeg, stripJpegMetadata } from "@/lib/avatar-image";
import { db } from "@/lib/supabase/server";
import { secretKey } from "@/lib/supabase/env";
import { avatars as EMOJIS } from "./party";
import type { PlayerAvatar } from "./types";

export const AVATAR_BUCKET = "player-avatars";
/** Selfies outlive the last game that used them by this long, then get deleted. */
export const AVATAR_KEEP_HOURS = 12;
/** Signed URLs are stable for a window (so browsers cache them) and valid for 1–2 windows. */
const URL_WINDOW_MS = 3 * 3600_000;

// ---------------------------------------------------------------- schema

/**
 * The app may run against a database without the avatar migration (a preview
 * deployment, or after a database rollback). Queries that hit the missing
 * columns fall back to the old ones, and avatars are simply off for a while.
 */
let missingSince = 0;
const RECHECK_MS = 60_000;
export const avatarsAvailable = () => Date.now() - missingSince > RECHECK_MS;
export function isMissingAvatarSchema(error: { code?: string; message?: string } | null) {
  const missing =
    !!error &&
    (((error.code === "42703" || error.code === "PGRST204" || error.code === "42883" || error.code === "PGRST202") &&
      /avatar/.test(error.message ?? "")) ||
      /bucket not found/i.test(error.message ?? ""));
  if (missing) {
    if (avatarsAvailable()) console.warn("Avatar columns missing: is migration 20261212160000 applied? Running without avatars.");
    missingSince = Date.now();
  }
  return missing;
}

// ---------------------------------------------------------------- input

export function checkEmoji(emoji: string | null | undefined): string | null {
  if (emoji == null || emoji === "") return null;
  if (!EMOJIS.includes(emoji)) throw new AppError(400, "invalid_avatar");
  return emoji;
}

/** Validates an uploaded selfie and returns its bytes. Throws a user-facing error code. */
export async function readSelfie(file: File): Promise<Uint8Array> {
  if (file.size === 0) throw new AppError(400, "invalid_avatar");
  if (file.size > 150 * 1024) throw new AppError(413, "avatar_too_large");
  if (file.type && file.type !== "image/jpeg") throw new AppError(415, "invalid_avatar");
  // Metadata is removed, not refused: iOS Safari's canvas JPEGs carry a small EXIF block.
  const bytes = stripJpegMetadata(new Uint8Array(await file.arrayBuffer()));
  const check = checkAvatarJpeg(bytes);
  if (!check.ok) {
    console.warn("selfie rejected:", check.reason, { bytes: file.size, type: file.type || "(none)" });
    throw new AppError(check.reason === "too_large" ? 413 : 415, check.reason === "too_large" ? "avatar_too_large" : "invalid_avatar");
  }
  return bytes;
}

/** Stores a validated selfie for a game. Returns its private storage path, or null without the bucket. */
export async function storeSelfie(gameId: string, bytes: Uint8Array): Promise<string | null> {
  const path = `${gameId}/${randomBytes(18).toString("base64url")}.jpg`;
  const { error } = await db()
    .storage.from(AVATAR_BUCKET)
    .upload(path, bytes, { contentType: "image/jpeg", cacheControl: "3600", upsert: false });
  if (isMissingAvatarSchema(error)) return null;
  if (error) throw error;
  return path;
}

export async function removeSelfies(paths: string[]) {
  if (!paths.length) return;
  const { error } = await db().storage.from(AVATAR_BUCKET).remove(paths);
  if (error) throw error;
}

// ---------------------------------------------------------------- access

// The key is derived from the Supabase secret so no new environment variable is
// needed; AVATAR_URL_SECRET can override it (e.g. to revoke every URL at once).
let key: Buffer | undefined;
function urlKey() {
  if (key) return key;
  const secret = process.env.AVATAR_URL_SECRET || secretKey();
  if (!secret) throw new Error("Missing SUPABASE_SECRET_KEY (see .env.example).");
  key = createHmac("sha256", secret).update("player-avatar-url:v1").digest();
  return key;
}

/** Version tag of a stored selfie: changes when the photo changes, so caches never serve an old one. */
const versionOf = (path: string) => path.slice(path.lastIndexOf("/") + 1, -4).slice(0, 12);

const sign = (gameId: string, playerId: string, v: string, exp: number) =>
  createHmac("sha256", urlKey()).update(`${gameId}|${playerId}|${v}|${exp}`).digest("base64url").slice(0, 32);

/**
 * URL for one player's selfie, scoped to the game whose view it appears in.
 * It's only ever returned inside host and player views (which need a token),
 * and it expires within a few hours.
 */
export function avatarUrl(gameId: string, playerId: string, path: string, now = Date.now()) {
  const exp = (Math.floor(now / URL_WINDOW_MS) + 2) * URL_WINDOW_MS;
  const v = versionOf(path);
  return `/api/games/${gameId}/avatars/${playerId}?v=${v}&e=${exp}&s=${sign(gameId, playerId, v, exp)}`;
}

/** Returns the expiry (ms) if the signature is genuine and current, otherwise null. */
export function verifyAvatarUrl(gameId: string, playerId: string, params: URLSearchParams, now = Date.now()) {
  const v = params.get("v") ?? "",
    s = params.get("s") ?? "",
    exp = Number(params.get("e"));
  if (!/^[A-Za-z0-9_-]{1,12}$/.test(v) || !Number.isSafeInteger(exp) || exp < now) return null;
  const want = Buffer.from(sign(gameId, playerId, v, exp));
  const got = Buffer.from(s);
  return got.length === want.length && timingSafeEqual(got, want) ? { exp, v } : null;
}

export async function readSelfieFor(gameId: string, playerId: string, v: string) {
  const { data, error } = await db()
    .from("players")
    .select("avatar_path")
    .eq("id", playerId)
    .eq("game_id", gameId)
    .maybeSingle();
  if (error) throw error;
  const path = data?.avatar_path;
  if (!path || versionOf(path) !== v) return null;
  const { data: blob, error: downloadError } = await db().storage.from(AVATAR_BUCKET).download(path);
  if (downloadError) return null; // already cleaned up: the browser falls back to initials
  return blob;
}

/** What views expose about a player's avatar. Never the storage path. */
export function avatarView(
  gameId: string,
  p: { id: string; avatar_emoji: string | null; avatar_path: string | null },
): PlayerAvatar | undefined {
  if (!p.avatar_emoji && !p.avatar_path) return undefined;
  return {
    ...(p.avatar_emoji && { emoji: p.avatar_emoji }),
    ...(p.avatar_path && { url: avatarUrl(gameId, p.id, p.avatar_path) }),
  };
}

// ---------------------------------------------------------------- cleanup

/** Deletes selfies no recent game uses. Safe to run often and concurrently. */
export async function sweepSelfies(limit = 200): Promise<number> {
  const { data, error } = await db().rpc("expired_player_avatars", {
    p_keep_hours: AVATAR_KEEP_HOURS,
    p_limit: limit,
  });
  if (isMissingAvatarSchema(error) || (error && /expired_player_avatars/.test(error.message))) return 0;
  if (error) throw error;
  const paths = (data ?? []) as string[];
  if (!paths.length) return 0;
  await removeSelfies(paths);
  const { error: clearError } = await db().from("players").update({ avatar_path: null }).in("avatar_path", paths);
  if (clearError) throw clearError;
  return paths.length;
}
