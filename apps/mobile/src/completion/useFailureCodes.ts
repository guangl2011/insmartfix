/** Failure codes for the asset's subtype (FR-7.1), cached so the picker works offline. */
import type { FailureCode } from '@insmartfix/core';
import { useEffect, useState } from 'react';
import { useSession } from '../auth';
import { useServices } from '../data';

const cacheKey = (subtype: string) => `failure-codes:${encodeURIComponent(subtype)}`;

export function useFailureCodes(subtype: string | null | undefined) {
  const { api } = useSession();
  const { storage, connectivity } = useServices();
  const [codes, setCodes] = useState<FailureCode[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!subtype) return;
    let live = true;
    const done = (c: FailureCode[]) => {
      if (live) {
        setCodes(c);
        setLoaded(true);
      }
    };
    const fromCache = async () => {
      try {
        const raw = await storage.get(cacheKey(subtype));
        done(raw ? (JSON.parse(raw) as FailureCode[]) : []);
      } catch {
        done([]);
      }
    };
    if (!connectivity.isOnline()) {
      void fromCache();
    } else {
      void api
        .GET('/v1/failure-codes', { params: { query: { subtype } } })
        .then(async (res) => {
          if (res.data) {
            const list = res.data.failure_codes as FailureCode[];
            storage.set(cacheKey(subtype), JSON.stringify(list)).catch(() => {});
            done(list);
          } else await fromCache();
        })
        .catch(fromCache);
    }
    return () => {
      live = false;
    };
  }, [api, storage, connectivity, subtype]);

  return { codes, loaded };
}
