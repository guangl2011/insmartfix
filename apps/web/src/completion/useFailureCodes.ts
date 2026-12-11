'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FailureCode } from '@insmartfix/core';
import { createBrowserApi, type BrowserApiOptions } from '../data/browser';
import { useShellPorts } from '../shell';

export type FailureCodesStatus = 'loading' | 'ready' | 'error';

const cacheKey = (subtype: string) => `ifx:codes:${encodeURIComponent(subtype)}`;

function readCache(subtype: string): FailureCode[] | null {
  try {
    const raw = window.localStorage.getItem(cacheKey(subtype));
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(v)) return null;
    const ok = v.every(
      (c) =>
        c &&
        typeof c.code === 'string' &&
        typeof c.label === 'string' &&
        typeof c.subtype === 'string' &&
        typeof c.component_group === 'string',
    );
    return ok ? (v as FailureCode[]) : null;
  } catch {
    return null;
  }
}

export interface FailureCodesState {
  codes: FailureCode[];
  status: FailureCodesStatus;
  retry: () => void;
}

/**
 * The failure-code catalog for the asset's subtype via the BFF (FR-7.1). The last good list is kept
 * on the device so the form still works offline; it is reloaded when the connection returns and
 * on Retry. A failure keeps whatever list we already have.
 */
export function useFailureCodes(
  subtype: string,
  deps: BrowserApiOptions & { onUnauthorized?: () => void } = {},
): FailureCodesState {
  const { connectivity } = useShellPorts();
  const [codes, setCodes] = useState<FailureCode[]>([]);
  const [status, setStatus] = useState<FailureCodesStatus>('loading');
  const [attempt, setAttempt] = useState(0);
  const have = useRef(false);
  const haveFor = useRef(subtype);
  const unauthorized = useRef(deps.onUnauthorized);
  const { origin, fetchImpl } = deps;

  useEffect(() => {
    unauthorized.current = deps.onUnauthorized;
  });

  useEffect(() => {
    let live = true;
    if (haveFor.current !== subtype) {
      haveFor.current = subtype;
      have.current = false;
    }
    const cached = readCache(subtype);
    if (cached && !have.current) {
      // Mark the list as held only when it is actually applied, so a cleanup before the
      // microtask runs (StrictMode) cannot leave the picker on its skeleton.
      queueMicrotask(() => {
        if (!live) return;
        have.current = true;
        setCodes(cached);
        setStatus('ready');
      });
    }
    const api = createBrowserApi({ origin, fetchImpl });
    void (async () => {
      try {
        const res = await api.GET('/v1/failure-codes', { params: { query: { subtype } } });
        if (!live) return;
        if (res.response.status === 401) return unauthorized.current?.();
        if (!res.data) throw new Error(`codes ${res.response.status}`);
        const list = res.data.failure_codes as FailureCode[];
        have.current = true;
        setCodes(list);
        setStatus('ready');
        try {
          window.localStorage.setItem(cacheKey(subtype), JSON.stringify(list));
        } catch {
          /* storage full or blocked: the list is just not cached */
        }
      } catch {
        if (live && !have.current) setStatus('error');
      }
    })();
    return () => {
      live = false;
    };
  }, [subtype, attempt, origin, fetchImpl]);

  // Coming back online reloads the list when we have none (or only a cached one).
  useEffect(
    () =>
      connectivity.subscribe((online) => {
        if (online) setAttempt((n) => n + 1);
      }),
    [connectivity],
  );

  const retry = useCallback(() => {
    if (!have.current) setStatus('loading');
    setAttempt((n) => n + 1);
  }, []);

  return { codes, status, retry };
}
