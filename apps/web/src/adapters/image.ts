/**
 * Prepares a picked photo for upload (FR-7.7, T-PHOTO-1): at most 2048 px on the long edge, re-encoded
 * as JPEG so the stored copy carries no EXIF or GPS data. The browser side sits behind `ImageCodec`
 * so it can be faked in tests (jsdom has no canvas).
 */
export const MAX_PHOTO_EDGE = 2048;
export const PHOTO_QUALITY = 0.8;
/** The server's per-photo limit; checked again after the resize. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
/** A source file larger than this is refused before it is decoded (memory on a phone). */
export const MAX_SOURCE_BYTES = 40 * 1024 * 1024;

export interface ImageCodec {
  /** Decodes, draws at `target` and re-encodes as JPEG. Rejects when the file is not an image. */
  toJpeg(
    file: Blob,
    target: { width: number; height: number } | null,
    quality: number,
  ): Promise<Blob>;
  /** Natural size of the image. */
  size(file: Blob): Promise<{ width: number; height: number }>;
}

export type PhotoError = 'not_image' | 'too_big' | 'failed';

/** The size that fits within `max` on the long edge, never upscaling. */
export function fitWithin(width: number, height: number, max = MAX_PHOTO_EDGE) {
  const long = Math.max(width, height);
  if (!(long > max)) return { width, height };
  const scale = max / long;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export async function preparePhoto(
  file: File,
  codec: ImageCodec,
): Promise<{ ok: true; blob: Blob } | { ok: false; error: PhotoError }> {
  if (!file.type.startsWith('image/')) return { ok: false, error: 'not_image' };
  if (file.size > MAX_SOURCE_BYTES) return { ok: false, error: 'too_big' };
  try {
    const { width, height } = await codec.size(file);
    const blob = await codec.toJpeg(file, fitWithin(width, height), PHOTO_QUALITY);
    if (blob.type !== 'image/jpeg' || blob.size === 0) return { ok: false, error: 'failed' };
    if (blob.size > MAX_UPLOAD_BYTES) return { ok: false, error: 'too_big' };
    return { ok: true, blob };
  } catch {
    return { ok: false, error: 'failed' };
  }
}

/** The real codec: createImageBitmap (honors EXIF orientation) and a canvas. */
export function createCanvasCodec(): ImageCodec {
  const decode = (file: Blob) => createImageBitmap(file, { imageOrientation: 'from-image' });
  return {
    async size(file) {
      const bmp = await decode(file);
      const out = { width: bmp.width, height: bmp.height };
      bmp.close();
      return out;
    },
    async toJpeg(file, target, quality) {
      const bmp = await decode(file);
      try {
        const w = target?.width ?? bmp.width;
        const h = target?.height ?? bmp.height;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no 2d context');
        ctx.drawImage(bmp, 0, 0, w, h);
        return await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('encode failed'))),
            'image/jpeg',
            quality,
          ),
        );
      } finally {
        bmp.close();
      }
    },
  };
}
