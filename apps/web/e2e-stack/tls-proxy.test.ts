// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM script, no types
import { createTlsProxy, selfSignedCert } from './tls-proxy.mjs';

// M6-T8 harness: the https front for the compose e2e stack (lets WebKit keep `__Host-` cookies).
describe('tls-proxy', () => {
  let upstream: http.Server;
  let proxy: ReturnType<typeof createTlsProxy>;
  let base = '';
  const seen: http.IncomingHttpHeaders[] = [];

  beforeAll(async () => {
    upstream = http.createServer((req, res) => {
      seen.push(req.headers);
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        res.writeHead(201, { 'set-cookie': '__Host-x=1; Secure; Path=/', 'x-echo': body });
        res.end(`${req.method} ${req.url}`);
      });
    });
    await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
    const { key, cert } = selfSignedCert();
    proxy = createTlsProxy({
      upstream: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
      key,
      cert,
    });
    await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
    base = `https://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    proxy.close();
    upstream.close();
  });

  const get = (
    path: string,
    init: { method?: string; headers?: Record<string, string>; body?: string } = {},
  ) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>(
      (resolve, reject) => {
        import('node:https').then(({ default: https }) => {
          const req = https.request(
            `${base}${path}`,
            { method: init.method ?? 'GET', headers: init.headers, rejectUnauthorized: false },
            (res) => {
              let text = '';
              res.on('data', (c) => (text += c));
              res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, text }));
            },
          );
          req.on('error', reject);
          req.end(init.body);
        });
      },
    );

  it('forwards method, path, body and the response cookie untouched', async () => {
    const r = await get('/api/auth/login?x=1', { method: 'POST', body: 'hello' });
    expect(r.status).toBe(201);
    expect(r.text).toBe('POST /api/auth/login?x=1');
    expect(r.headers['x-echo']).toBe('hello');
    expect(r.headers['set-cookie']).toEqual(['__Host-x=1; Secure; Path=/']);
  });

  it('keeps the browser Host and replaces a client-sent X-Forwarded-Proto', async () => {
    seen.length = 0;
    await get('/h', { headers: { 'x-forwarded-proto': 'http' } });
    expect(seen[0]!.host).toBe(new URL(base).host);
    expect(seen[0]!['x-forwarded-proto']).toBe('https');
  });

  it('answers 502 when the upstream is down', async () => {
    const { key, cert } = selfSignedCert();
    const dead = createTlsProxy({ upstream: 'http://127.0.0.1:1', key, cert });
    await new Promise<void>((r) => dead.listen(0, '127.0.0.1', r));
    const port = (dead.address() as AddressInfo).port;
    const https = await import('node:https');
    const status = await new Promise<number>((resolve, reject) => {
      https.default
        .get(`https://127.0.0.1:${port}/`, { rejectUnauthorized: false }, (res) => {
          res.resume();
          resolve(res.statusCode!);
        })
        .on('error', reject);
    });
    dead.close();
    expect(status).toBe(502);
  });
});
