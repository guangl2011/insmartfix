'use client';
/** The same-origin BFF client for browser code (`/api/v1/*`); the session cookie rides along. */
import { createApiClient } from '@insmartfix/contracts';

export interface BrowserApiOptions {
  /** Tests point this at an absolute origin; default `window.location.origin`. */
  origin?: string;
  fetchImpl?: (request: Request) => Promise<Response>;
}

export function createBrowserApi(opts: BrowserApiOptions = {}) {
  const origin =
    opts.origin ?? (typeof window === 'undefined' ? 'http://localhost' : window.location.origin);
  return createApiClient({
    baseUrl: `${origin}/api`,
    fetch: opts.fetchImpl ?? ((request) => fetch(request)),
  });
}
