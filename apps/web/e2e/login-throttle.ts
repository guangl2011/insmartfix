import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type APIResponse, type Page } from '@playwright/test';

/**
 * Keeps the suite inside the login rate limit of a live stack (NFR-6, T-AUTH-8: 5 per minute per
 * email and IP; the server counts every attempt, wrong passwords included).
 *
 * Several specs log in on purpose (login, BFF auth, account, resilience), and Playwright restarts
 * its worker after a failed test, which also drops any in-memory session cache. Both put more
 * than five logins into one minute, and the 429s that follow fail unrelated tests. Every login
 * the suite makes therefore takes a slot here first: at most BUDGET per WINDOW_MS, counted in a
 * file so it survives worker restarts.
 *
 * Only against a live stack (E2E_BASE_URL): the mock API has no limit and nothing to wait for.
 */
const WINDOW_MS = 61_000;
const BUDGET = 5;

const live = () => !!process.env.E2E_BASE_URL;

function stateFile(): string {
  const key = `${process.env.E2E_BASE_URL ?? ''}|${process.env.E2E_EMAIL ?? ''}`;
  return join(
    tmpdir(),
    `ifx-e2e-logins-${createHash('sha1').update(key).digest('hex').slice(0, 12)}.json`,
  );
}

function recent(now: number): number[] {
  try {
    const all = JSON.parse(readFileSync(stateFile(), 'utf8')) as unknown;
    return Array.isArray(all)
      ? all.filter((t): t is number => typeof t === 'number' && now - t < WINDOW_MS)
      : [];
  } catch {
    return [];
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Resolves when a login attempt may go out, and counts it. */
export async function awaitLoginSlot(): Promise<void> {
  if (!live()) return;
  for (;;) {
    const now = Date.now();
    const hits = recent(now);
    if (hits.length < BUDGET) {
      try {
        writeFileSync(stateFile(), JSON.stringify([...hits, now]));
      } catch {
        // No writable temp dir: fall back to the 429 retry in loginViaApi.
      }
      return;
    }
    const wait = Math.max(250, hits[0]! + WINDOW_MS - now);
    // The wait is not the test's work: give the test back the time it spends here.
    try {
      const info = test.info();
      info.setTimeout(info.timeout + wait);
    } catch {
      // Outside a test (no timeout to extend).
    }
    await sleep(wait);
  }
}

/** `POST /api/auth/login` as the seeded contractor, within the rate limit (one retry on 429). */
export async function loginViaApi(
  page: Page,
  email: string,
  password: string,
): Promise<APIResponse> {
  const send = async () => {
    await awaitLoginSlot();
    return page.request.post('/api/auth/login', {
      data: { email, password },
      headers: { origin: new URL(page.url()).origin },
    });
  };
  const res = await send();
  if (res.status() !== 429) return res;
  try {
    const info = test.info();
    info.setTimeout(info.timeout + WINDOW_MS);
  } catch {
    // Outside a test.
  }
  await sleep(WINDOW_MS);
  return send();
}
