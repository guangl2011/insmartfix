#!/usr/bin/env node
/**
 * M6-T5: seeds the authenticated Lighthouse run. Logs in through the same-origin BFF (the JWT
 * stays in the httpOnly cookie; it is only forwarded as a request header to the page under test,
 * never printed), picks a job from the schedule and writes lighthouserc.auth.json next to the
 * static lighthouserc.json with the /inbox and /jobs/[id] URLs and the session cookie header.
 *
 *   BASE_URL=http://localhost:3000 E2E_EMAIL=... SEED_PASSWORD=... node perf/session.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cookieFromSetCookie, pickJobId } from './budget.mjs';

const base = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const email = process.env.E2E_EMAIL ?? 'marco@test.insmart.ai';
const password = process.env.SEED_PASSWORD ?? 'any-password';
const COOKIE = '__Host-ifx_session';

const login = await fetch(`${base}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: new URL(base).origin },
  body: JSON.stringify({ email, password }),
});
if (login.status !== 200) throw new Error(`login failed: HTTP ${login.status}`);
const cookie = cookieFromSetCookie(login.headers.getSetCookie(), COOKIE);
if (!cookie) throw new Error(`login set no ${COOKIE} cookie`);

const res = await fetch(`${base}/api/v1/me/schedule`, { headers: { cookie } });
if (res.status !== 200) throw new Error(`schedule failed: HTTP ${res.status}`);
const jobId = pickJobId(await res.json());
if (!jobId) throw new Error('seeded contractor has no offer or active job to open');

const config = JSON.parse(
  readFileSync(fileURLToPath(new URL('../lighthouserc.json', import.meta.url)), 'utf8'),
);
config.ci.collect.url = [`${base}/inbox`, `${base}/jobs/${jobId}`];
config.ci.collect.settings.extraHeaders = JSON.stringify({ Cookie: cookie });
const out = fileURLToPath(new URL('../lighthouserc.auth.json', import.meta.url));
writeFileSync(out, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
console.log(`wrote ${out} for /inbox and /jobs/${jobId}`);
