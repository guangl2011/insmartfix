// T-PERF-1 (NFR-1): API p95 < 300 ms at 50 rps for 10 min against staging.
//
//   k6 run -e BASE_URL=https://api.staging.example -e SEED_PASSWORD=... infra/k6/api-load.js
//
// Env (all optional except SEED_PASSWORD for the authenticated mix):
//   BASE_URL       API origin, default http://localhost:8000
//   SEED_PASSWORD  password of the TEST_PLAN section 5 accounts (never committed). Without it the
//                  run degrades to the health probes only and says so; it is not a T-PERF-1 result.
//   RATE           requests per second of the read mix, default 50
//   DURATION       default 10m
//   P95_MS         threshold for the read mix, default 300 (T-PERF-1)
//
// Mix. READ scenario, `RATE` rps, weighted per iteration (the p95 < 300 ms gate applies here):
//   55% contractor schedule      GET /v1/me/schedule              (marco)
//   25% work order detail        GET /v1/workorders/{id}          (marco, own accepted/arrived WO)
//    8% owner work order detail  GET /v1/workorders/{id}          (owner, includes ranked candidates)
//    7% failure-code catalog     GET /v1/failure-codes            (marco)
//    5% readiness                GET /v1/readyz                   (anonymous)
// LOGIN scenario, 1 per minute rotating three seeded accounts: login is limited to 5 per minute per
// account and IP, 20 per hour per account, 30 per minute per IP (NFR-6), so a re-run within the hour must not exhaust it; it is argon2-bound, so it is tracked on its own threshold
// (LOGIN_P95_MS, default 800) instead of being mixed into the 50 rps figure.
//
// Not covered: accept / transition / complete. They consume seeded state, and a fixture generator
// per iteration does not exist yet; the plan row lists them, this script does not fake them.
import http from 'k6/http';
import { check, fail } from 'k6';
import exec from 'k6/execution';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:8000').replace(/\/+$/, '');
const RATE = Number(__ENV.RATE || 50);
const DURATION = __ENV.DURATION || '10m';
const P95_MS = Number(__ENV.P95_MS || 300);
const LOGIN_P95_MS = Number(__ENV.LOGIN_P95_MS || 800);
const PASSWORD = __ENV.SEED_PASSWORD || '';
const AUTHENTICATED = PASSWORD !== '';

// TEST_PLAN section 5 fixtures (apps/api/app/seed/fixtures.py).
const MARCO = 'marco@test.insmart.ai';
const ANA = 'ana@test.insmart.ai';
const OWNER = 'owner@test.insmart.ai';
const WO_ACCEPTED = '7d159866-2434-4b68-8dda-deb4f30bf8e4';
const WO_ARRIVED = 'b56502ad-420e-4e76-ad52-993f4d941147';

// Unauthenticated, the scenario is named differently so the p95 gate below (keyed on `reads`)
// cannot be satisfied by a health-only run.
const READS = AUTHENTICATED ? 'reads' : 'health_only';
const scenarios = {
  [READS]: {
    executor: 'constant-arrival-rate',
    exec: READS === 'reads' ? 'reads' : 'health',
    rate: RATE,
    timeUnit: '1s',
    duration: DURATION,
    preAllocatedVUs: Math.max(10, RATE),
    maxVUs: RATE * 4,
  },
};
if (AUTHENTICATED) {
  scenarios.logins = {
    executor: 'constant-arrival-rate',
    exec: 'logins',
    rate: 1,
    timeUnit: '1m',
    duration: DURATION,
    preAllocatedVUs: 1,
    maxVUs: 2,
  };
}

export const options = {
  scenarios,
  thresholds: {
    // The T-PERF-1 gate: the read mix only (scenario tag), so login cost cannot hide in or inflate it.
    [`http_req_duration{scenario:${READS}}`]: [`p(95)<${P95_MS}`],
    [`http_req_failed{scenario:${READS}}`]: ['rate<0.005'],
    checks: ['rate>0.995'],
    ...(AUTHENTICATED ? { 'http_req_duration{scenario:logins}': [`p(95)<${LOGIN_P95_MS}`] } : {}),
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

function login(email) {
  const res = http.post(
    `${BASE_URL}/v1/auth/login`,
    JSON.stringify({ email, password: PASSWORD }),
    {
      headers: { 'Content-Type': 'application/json' },
      tags: { name: 'login' },
    },
  );
  return res;
}

export function setup() {
  if (!AUTHENTICATED) {
    console.warn('SEED_PASSWORD not set: health probes only, this is NOT a T-PERF-1 result');
    return {};
  }
  const tokens = {};
  for (const email of [MARCO, OWNER]) {
    const res = login(email);
    if (res.status !== 200) {
      fail(
        `setup login for a seeded account failed with HTTP ${res.status}: ` +
          (res.status === 429
            ? 'login rate limit (5 per minute per account and IP, 20 per hour per account, 30 per minute per IP), wait or use a fresh stack'
            : 'is the stack seeded?'),
      );
    }
    tokens[email] = res.json('access_token');
  }
  return tokens;
}

function get(path, token, name) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  return http.get(`${BASE_URL}${path}`, { headers, tags: { name } });
}

export function reads(tokens) {
  const roll = Math.random();
  let res;
  if (roll < 0.55) {
    res = get('/v1/me/schedule', tokens[MARCO], 'schedule');
  } else if (roll < 0.8) {
    const wo = Math.random() < 0.5 ? WO_ACCEPTED : WO_ARRIVED;
    res = get(`/v1/workorders/${wo}`, tokens[MARCO], 'workorder');
  } else if (roll < 0.88) {
    res = get(`/v1/workorders/${WO_ACCEPTED}`, tokens[OWNER], 'workorder_owner');
  } else if (roll < 0.95) {
    res = get('/v1/failure-codes', tokens[MARCO], 'failure_codes');
  } else {
    res = get('/v1/readyz', null, 'readyz');
  }
  check(res, { 'status 200': (r) => r.status === 200 });
}

export function logins() {
  const accounts = [MARCO, ANA, OWNER];
  const res = login(accounts[exec.scenario.iterationInTest % accounts.length]);
  check(res, { 'login 200': (r) => r.status === 200 });
}

export function health() {
  const res = get('/v1/readyz', null, 'readyz');
  check(res, { 'readyz 200': (r) => r.status === 200 });
}
