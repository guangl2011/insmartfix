/**
 * Completion photos (FR-7.7, T-PHOTO-1/2). The platform side (camera / library, resize, copy into
 * the app's document directory) sits behind `PhotoPort` so it is faked in tests. Photos are resized
 * to at most 2048 px on the long edge before they are stored or uploaded, and the stored file is
 * what the offline queue uploads, ahead of the completion.
 */
export const MAX_PHOTO_EDGE = 2048;
export const PHOTO_QUALITY = 0.8;

export interface PreparedPhoto {
  /** Stable handle to the resized file in the app document directory (the queue's `localId`). */
  localId: string;
  width: number;
  height: number;
}

export interface PhotoPort {
  /** Opens the camera (`camera`) or the library. null = cancelled; 'denied' = permission is off. */
  pick(
    source: 'camera' | 'library',
  ): Promise<{ uri: string; width: number; height: number } | 'denied' | null>;
  /** Resizes to `target` (JPEG), copies into the document directory, returns the stored handle. */
  store(uri: string, target: { width: number; height: number }, userId: string): Promise<string>;
  /** Deletes every stored photo of the user (sign-out, FR-8.1). */
  removeAll(userId: string): Promise<void>;
  /** Reads a stored photo back for upload. */
  read(localId: string): Promise<Blob>;
  /** Deletes a stored photo (discarded or no longer needed). */
  remove(localId: string): Promise<void>;
}

/** The size that fits `width` x `height` within `max` on the long edge, never upscaling. */
export function fitWithin(width: number, height: number, max = MAX_PHOTO_EDGE) {
  const long = Math.max(width, height);
  if (!(long > max)) return { width, height };
  const scale = max / long;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** Picks and prepares one photo; null when cancelled, 'denied' when access is off. */
export async function addPhoto(
  port: PhotoPort,
  source: 'camera' | 'library',
  userId: string,
): Promise<PreparedPhoto | 'denied' | null> {
  const picked = await port.pick(source);
  if (picked === 'denied') return 'denied';
  if (!picked) return null;
  const size = fitWithin(picked.width, picked.height);
  const localId = await port.store(picked.uri, size, userId);
  return { localId, ...size };
}

/**
 * The per-user directory name for stored photos: hex of the user id, so no id (`..`, `a/b`) can
 * ever reach the path. `removeAll` deletes this directory, so it must be exactly one safe segment.
 */
export function userDirName(userId: string): string {
  if (!userId) throw new Error('A user id is required for photo storage');
  return Array.from(userId, (c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
}
