'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { COMPLETION_LIMITS, type DraftPhoto } from '@insmartfix/core';
import { newIdempotencyKey } from '@insmartfix/contracts';
import { createCanvasCodec, preparePhoto, type ImageCodec, type PhotoError } from '../adapters';
import { useQueue } from '../queue';

export const PHOTO_COPY: Record<PhotoError, string> = {
  not_image: "That file isn't a photo.",
  too_big: 'That photo is too large.',
  failed: "Couldn't add that photo. Try again.",
};

/**
 * Photos of the draft (FR-7.7): a picked file is resized to at most 2048 px and re-encoded as JPEG,
 * stored on the device, and queued for upload ahead of the completion. Thumbnails come from the
 * stored copy, so they survive a reload. Removing a photo drops its file and its queued upload.
 */
export function usePhotos(
  woId: string,
  photos: readonly DraftPhoto[] | null,
  setPhotos: (fn: (current: DraftPhoto[]) => DraftPhoto[]) => void,
  codec: ImageCodec = createDefaultCodec(),
) {
  const q = useQueue();
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const made = useRef(new Map<string, string>());
  const lock = useRef(false);

  // Thumbnails for every photo the draft holds (also after a reload).
  const ids = (photos ?? []).map((p) => p.local_id).join('|');
  useEffect(() => {
    if (!q || !ids) return;
    let live = true;
    for (const id of ids.split('|')) {
      if (made.current.has(id)) continue;
      void q.photos
        .get(q.userId, woId, id)
        .then((blob) => {
          if (!blob || !live || made.current.has(id)) return;
          const url = URL.createObjectURL(blob);
          made.current.set(id, url);
          setUrls((u) => ({ ...u, [id]: url }));
        })
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [q, ids, woId]);

  useEffect(() => {
    const m = made.current;
    return () => {
      for (const url of m.values()) URL.revokeObjectURL(url);
      m.clear();
    };
  }, []);

  const add = useCallback(
    async (file: File) => {
      if (!q || lock.current) return;
      if ((photos?.length ?? 0) >= COMPLETION_LIMITS.photosMax) return;
      lock.current = true;
      setBusy(true);
      setError(null);
      try {
        const prepared = await preparePhoto(file, codec);
        if (!prepared.ok) return setError(PHOTO_COPY[prepared.error]);
        const id = newIdempotencyKey();
        await q.photos.put(q.userId, woId, id, prepared.blob);
        setPhotos((cur) =>
          cur.length >= COMPLETION_LIMITS.photosMax ? cur : [...cur, { local_id: id }],
        );
        // Upload it ahead of the completion (offline: it waits in the queue).
        void q.queue.enqueuePhoto(woId, id);
      } catch {
        setError(PHOTO_COPY.failed);
      } finally {
        lock.current = false;
        setBusy(false);
      }
    },
    [q, photos, codec, setPhotos, woId],
  );

  const remove = useCallback(
    (id: string) => {
      if (!q) return;
      setPhotos((cur) => cur.filter((p) => p.local_id !== id));
      const url = made.current.get(id);
      if (url) {
        URL.revokeObjectURL(url);
        made.current.delete(id);
        setUrls((u) => {
          const { [id]: _gone, ...rest } = u;
          void _gone;
          return rest;
        });
      }
      void q.photos.remove(q.userId, woId, id).catch(() => {});
      // An upload still queued for this file would fail (the file is gone) and block the
      // completion behind it: drop it from the queue.
      void q.queue.list().then(async (items) => {
        for (const i of items)
          if (i.kind === 'photo_upload' && i.woId === woId && i.localId === id)
            await q.queue.discard(i.id);
      });
    },
    [q, setPhotos, woId],
  );

  return { urls, busy, error, add, remove };
}

let defaultCodec: ImageCodec | null = null;
function createDefaultCodec(): ImageCodec {
  defaultCodec ??= createCanvasCodec();
  return defaultCodec;
}
