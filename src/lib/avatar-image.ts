// Server-side checks for uploaded selfies. Pure functions (no Node APIs) so they
// can be unit tested. The browser always re-encodes photos to a small square
// JPEG before upload, so anything else is rejected rather than converted.

export const AVATAR_MAX_BYTES = 150 * 1024;
export const AVATAR_MIN_SIDE = 64;
export const AVATAR_MAX_SIDE = 512;

export type AvatarCheck =
  | { ok: true; width: number; height: number }
  | { ok: false; reason: "too_large" | "not_jpeg" | "corrupt" | "bad_size" | "has_metadata" };

/**
 * Accepts a baseline or progressive JPEG that is roughly square, 64–512 px a
 * side, under the byte limit, and carries no EXIF block (EXIF can hold GPS
 * coordinates; a canvas re-encode never writes one).
 */
export function checkAvatarJpeg(bytes: Uint8Array): AvatarCheck {
  if (bytes.length > AVATAR_MAX_BYTES) return { ok: false, reason: "too_large" };
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return { ok: false, reason: "not_jpeg" };
  }
  let size: { width: number; height: number } | null = null;
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return { ok: false, reason: "corrupt" };
    const marker = bytes[i + 1];
    if (marker === 0xff) {
      i++; // fill byte
      continue;
    }
    if (marker === 0xd9) break; // end of image
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2 || i + 2 + len > bytes.length) return { ok: false, reason: "corrupt" };
    const seg = i + 4;
    if (marker === 0xe1 && ascii(bytes, seg, 6) === "Exif\0\0") return { ok: false, reason: "has_metadata" };
    // Start-of-frame markers, excluding DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (len < 7) return { ok: false, reason: "corrupt" };
      size = { height: (bytes[seg + 1] << 8) | bytes[seg + 2], width: (bytes[seg + 3] << 8) | bytes[seg + 4] };
    }
    if (marker === 0xda) break; // start of scan: entropy-coded data follows
    i += 2 + len;
  }
  if (!size) return { ok: false, reason: "corrupt" };
  const { width, height } = size;
  const lo = Math.min(width, height),
    hi = Math.max(width, height);
  if (lo < AVATAR_MIN_SIDE || hi > AVATAR_MAX_SIDE || hi / lo > 1.1) return { ok: false, reason: "bad_size" };
  return { ok: true, width, height };
}

/**
 * Removes metadata segments from a JPEG: EXIF/XMP (APP1), IPTC (APP13) and
 * comments. Browsers usually write none when re-encoding through a canvas,
 * but iOS Safari adds a small EXIF block, and EXIF can carry GPS coordinates,
 * so it is dropped rather than stored. Returns the input unchanged if it
 * doesn't parse as a JPEG (the checks then reject it).
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const keep: Uint8Array[] = [bytes.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return bytes;
    const marker = bytes[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break; // the rest is image data
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      keep.push(bytes.subarray(i, i + 2));
      i += 2;
      continue;
    }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2 || i + 2 + len > bytes.length) return bytes;
    if (marker !== 0xe1 && marker !== 0xed && marker !== 0xfe) keep.push(bytes.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  keep.push(bytes.subarray(i));
  const out = new Uint8Array(keep.reduce((n, k) => n + k.length, 0));
  let at = 0;
  for (const k of keep) {
    out.set(k, at);
    at += k.length;
  }
  return out;
}

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

/** Up to two letters for the fallback avatar ("Mira Ben" → "MB", "zoé" → "Z"). */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = (w: string) => w.match(/[\p{L}\p{N}]/u)?.[0] ?? "";
  const letters = (words.length > 1 ? [first(words[0]), first(words[words.length - 1])] : [first(words[0] ?? "")]).join(
    "",
  );
  return letters.toUpperCase() || "?";
}

/** Names saved before avatars existed carried the emoji as a prefix ("🐻Mira"). */
export function legacyEmoji(name: string): string | undefined {
  return name.match(/^\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*/u)?.[0];
}
