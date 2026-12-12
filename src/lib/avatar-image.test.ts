import { describe, expect, it } from "vitest";
import { AVATAR_MAX_BYTES, checkAvatarJpeg, initials, legacyEmoji, stripJpegMetadata } from "./avatar-image";

const seg = (marker: number, payload: number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255, ...payload];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
/** A structurally valid JPEG header (no real image data is needed for the checks). */
function jpeg(w: number, h: number, extra: number[][] = [], sof = 0xc0) {
  return new Uint8Array([
    0xff, 0xd8,
    ...seg(0xe0, [...ascii("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...extra.flat(),
    ...seg(0xdb, new Array(65).fill(1)),
    ...seg(sof, [8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]),
    ...seg(0xda, [1, 1, 0, 0, 63, 0]),
    0x12, 0x34, 0xff, 0x00, 0x56,
    0xff, 0xd9,
  ]);
}

describe("checkAvatarJpeg", () => {
  it("accepts a small square JPEG, baseline or progressive", () => {
    expect(checkAvatarJpeg(jpeg(256, 256))).toEqual({ ok: true, width: 256, height: 256 });
    expect(checkAvatarJpeg(jpeg(192, 200, [], 0xc2))).toEqual({ ok: true, width: 192, height: 200 });
  });

  it("rejects other formats and garbage", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    expect(checkAvatarJpeg(png)).toEqual({ ok: false, reason: "not_jpeg" });
    expect(checkAvatarJpeg(new TextEncoder().encode("<svg onload=alert(1)>"))).toMatchObject({ reason: "not_jpeg" });
    expect(checkAvatarJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toMatchObject({ reason: "corrupt" });
    expect(checkAvatarJpeg(jpeg(256, 256).slice(0, 30))).toMatchObject({ ok: false });
  });

  it("rejects sizes outside 64–512 px and non-square shapes", () => {
    expect(checkAvatarJpeg(jpeg(4000, 4000))).toMatchObject({ reason: "bad_size" });
    expect(checkAvatarJpeg(jpeg(32, 32))).toMatchObject({ reason: "bad_size" });
    expect(checkAvatarJpeg(jpeg(256, 400))).toMatchObject({ reason: "bad_size" });
  });

  it("rejects EXIF blocks, which can carry GPS coordinates", () => {
    const exif = seg(0xe1, [...ascii("Exif\0\0"), 0x4d, 0x4d, 0, 0x2a]);
    expect(checkAvatarJpeg(jpeg(256, 256, [exif]))).toEqual({ ok: false, reason: "has_metadata" });
  });

  it("rejects files over the byte limit", () => {
    expect(checkAvatarJpeg(new Uint8Array(AVATAR_MAX_BYTES + 1))).toMatchObject({ reason: "too_large" });
  });
});

describe("stripJpegMetadata", () => {
  const exif = seg(0xe1, [...ascii("Exif\0\0"), 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8]);
  const xmp = seg(0xe1, ascii("http://ns.adobe.com/xap/1.0/\0<x/>"));
  const icc = seg(0xe2, [...ascii("ICC_PROFILE\0"), 1, 1, 9, 9]);

  it("removes EXIF, XMP, IPTC and comments so Safari selfies pass, keeping the image data", () => {
    const safari = jpeg(256, 256, [exif, xmp, seg(0xed, [1, 2]), seg(0xfe, ascii("hi")), icc]);
    expect(checkAvatarJpeg(safari)).toMatchObject({ reason: "has_metadata" });
    const clean = stripJpegMetadata(safari);
    expect(checkAvatarJpeg(clean)).toEqual({ ok: true, width: 256, height: 256 });
    expect(clean).toEqual(jpeg(256, 256, [icc])); // colour profile kept, scan data intact
  });

  it("leaves clean JPEGs and non-JPEGs untouched", () => {
    expect(stripJpegMetadata(jpeg(256, 256))).toEqual(jpeg(256, 256));
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    expect(stripJpegMetadata(png)).toBe(png);
  });
});

describe("fallback avatars", () => {
  it("builds initials from one or more words", () => {
    expect(initials("Mira")).toBe("M");
    expect(initials("mira ben luis")).toBe("ML");
    expect(initials("élodie")).toBe("É");
    expect(initials("  ")).toBe("?");
    expect(initials("!!!")).toBe("?");
  });

  it("recognizes the emoji prefix of nicknames saved before avatars existed", () => {
    expect(legacyEmoji("🐻Mira")).toBe("🐻");
    expect(legacyEmoji("❤️Lea")).toBe("❤️");
    expect(legacyEmoji("Mira")).toBeUndefined();
  });
});
