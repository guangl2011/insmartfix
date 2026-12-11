'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PhotoStore } from '../adapters/photos';

/**
 * Object URLs for the stored copies of the draft's photos (so previews survive a reload). A photo
 * whose file is gone has no URL; the picker then shows a plain "saved" tile.
 */
export function usePhotoPreviews(store: PhotoStore, userId: string, ids: readonly string[]) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const made = useRef(new Map<string, string>());
  const tried = useRef(new Set<string>());
  const wanted = useRef<readonly string[]>(ids);
  const mounted = useRef(false);

  const adopt = useCallback((id: string, blob: Blob) => {
    tried.current.add(id);
    if (made.current.has(id)) return;
    const url = URL.createObjectURL(blob);
    made.current.set(id, url);
    setUrls((u) => ({ ...u, [id]: url }));
  }, []);

  useEffect(() => {
    wanted.current = ids;
    for (const id of ids) {
      if (tried.current.has(id)) continue;
      tried.current.add(id);
      // Not tied to this effect run: a read that finishes after `ids` changed identity (or after
      // StrictMode's remount) must still produce its preview, unless the photo is gone by then.
      void store
        .read(userId, id)
        .then((blob) => {
          if (mounted.current && wanted.current.includes(id)) adopt(id, blob);
        })
        .catch(() => {});
    }
    // Revoke the URLs of photos that were removed.
    for (const [id, url] of made.current) {
      if (!ids.includes(id)) {
        URL.revokeObjectURL(url);
        made.current.delete(id);
        tried.current.delete(id);
        setUrls(({ [id]: _gone, ...rest }) => rest);
      }
    }
  }, [ids, store, userId, adopt]);

  useEffect(() => {
    mounted.current = true;
    const m = made.current;
    return () => {
      mounted.current = false;
      for (const url of m.values()) URL.revokeObjectURL(url);
      m.clear();
    };
  }, []);

  return { urls, adopt };
}
