// Synthetic "selfies" for tests: deterministic PNGs with a coloured
// background, a face-like circle and an off-centre marker, so crops and
// orientation are visible in screenshots. No real people, no network.
import { deflateSync } from "node:zlib";

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};

/** HSL (0–360, 0–1, 0–1) to RGB bytes. */
function hsl(h, s, l) {
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

/** A width×height PNG for player `seed`. Big sizes exercise client-side compression. */
export function syntheticPhoto(seed, width = 1200, height = 1600) {
  const hue = (seed * 47) % 360;
  const bg = hsl(hue, 0.55, 0.62),
    face = hsl((hue + 25) % 360, 0.45, 0.78),
    dark = hsl((hue + 180) % 360, 0.5, 0.25);
  const cx = width / 2,
    cy = height * 0.45,
    r = Math.min(width, height) * 0.3;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const dx = x - cx,
        dy = y - cy,
        d = Math.hypot(dx, dy);
      const eye = Math.hypot(Math.abs(dx) - r * 0.38, dy + r * 0.2) < r * 0.12;
      const smile = Math.abs(d - r * 0.55) < r * 0.06 && dy > r * 0.15;
      // Per-pixel noise keeps the image photo-like (hard to compress).
      let h = (x * 374761393 + y * 668265263 + seed * 2246822519) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      const n = ((h ^ (h >>> 16)) & 15) - 8;
      const c = eye || smile ? dark : d < r ? face : bg;
      const o = row + 1 + x * 3;
      raw[o] = Math.max(0, Math.min(255, c[0] + n));
      raw[o + 1] = Math.max(0, Math.min(255, c[1] + n));
      raw[o + 2] = Math.max(0, Math.min(255, c[2] + n));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Main colour of a player's synthetic photo (the face), for pixel checks. */
export const faceColor = (seed) => hsl(((seed * 47) % 360 + 25) % 360, 0.45, 0.78);
export const backgroundColor = (seed) => hsl((seed * 47) % 360, 0.55, 0.62);
