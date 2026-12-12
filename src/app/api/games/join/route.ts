import { z } from "zod";
import { AppError } from "@/lib/errors";
import { joinGame } from "@/lib/game/service";
import { body, route } from "@/lib/http";

const fields = z.object({
  pin: z.string(),
  name: z.string(),
  emoji: z.string().max(16).nullish(),
});

/**
 * Join with a PIN and nickname; returns the player's reconnection token.
 * JSON `{ pin, name, emoji? }`, or multipart with the same fields plus a
 * `photo` (a small JPEG selfie, re-encoded by the browser and checked here).
 */
export const POST = route(async (req) => {
  if (!req.headers.get("content-type")?.startsWith("multipart/form-data")) {
    const { pin, name, emoji } = await body(req, fields);
    return joinGame(pin, name, { emoji });
  }
  // Reject oversized bodies before parsing them (a selfie is ~20–100 KB).
  if (Number(req.headers.get("content-length") ?? 0) > 256 * 1024) throw new AppError(413, "avatar_too_large");
  const form = await req.formData().catch(() => null);
  if (!form) throw new AppError(400, "bad_request");
  const parsed = fields.safeParse({
    pin: form.get("pin"),
    name: form.get("name"),
    emoji: form.get("emoji") || null,
  });
  if (!parsed.success) throw new AppError(400, "bad_request");
  const photo = form.get("photo");
  if (photo !== null && !(photo instanceof File)) throw new AppError(400, "invalid_avatar");
  return joinGame(parsed.data.pin, parsed.data.name, { emoji: parsed.data.emoji, photo });
});
