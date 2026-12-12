function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("unreadable image"));
    };
    img.src = url;
  });
}

const encode = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("encode failed"))), "image/jpeg", quality),
  );

/**
 * Shrinks a photo to at most `max` px on its longest side and re-encodes it as
 * JPEG on a white background (same as the original app), so uploads stay small.
 */
export async function resizeImage(file: File, max = 900, quality = 0.78): Promise<Blob> {
  const img = await loadImage(file);
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return encode(canvas, quality);
}

export const AVATAR_SIZE = 256;
export const AVATAR_TARGET_BYTES = 100 * 1024;

/**
 * Turns a selfie or gallery photo into a centre-cropped square JPEG of
 * `size` px, lowering the quality until it fits `maxBytes`. Re-encoding through
 * a canvas also drops EXIF data such as GPS coordinates. Browsers apply the
 * photo's EXIF orientation when decoding, so portraits stay upright.
 */
export async function squareAvatar(file: Blob, size = AVATAR_SIZE, maxBytes = AVATAR_TARGET_BYTES): Promise<Blob> {
  const img = await loadImage(file);
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  if (!side) throw new Error("unreadable image");
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
  let blob: Blob | null = null;
  for (const quality of [0.86, 0.78, 0.68, 0.56, 0.44]) {
    blob = await encode(canvas, quality);
    if (blob.size <= maxBytes) return blob;
  }
  return blob!;
}
