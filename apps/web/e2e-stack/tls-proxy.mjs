#!/usr/bin/env node
/**
 * Local TLS terminator for the e2e stack (M6-T8, NFR-8).
 *
 * The session cookie is `__Host-` + Secure. Chromium and Firefox accept Secure cookies on
 * http://localhost; WebKit does not, so a plain-http run can never sign in on the iPhone 14 /
 * Safari projects. This puts https://localhost:<TLS_PORT> in front of the web server with a
 * throwaway self-signed certificate; Playwright trusts it through `ignoreHTTPSErrors`
 * (playwright.stack.config.ts). E2E and local stacks only: never a deployment.
 *
 * The browser's Host (`localhost:3443`) is passed through unchanged, and the stack sets
 * APP_ORIGIN=https://localhost:3443 so the BFF's Origin check matches what the browser sends.
 *
 * Env: TLS_PORT (3443), UPSTREAM (http://127.0.0.1:3000), TLS_DIR (a fresh temp dir).
 * Needs `openssl` on PATH. Prints `tls-proxy listening on https://localhost:<port>` when ready.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

/** Writes a self-signed key + certificate for localhost / 127.0.0.1 / ::1 and returns their PEMs. */
export function selfSignedCert(dir = mkdtempSync(join(tmpdir(), 'ifx-tls-'))) {
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '2',
      '-keyout',
      key,
      '-out',
      cert,
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=DNS:localhost,IP:127.0.0.1,IP:::1',
    ],
    { stdio: 'ignore' },
  );
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

/** Creates (does not start) the https server that forwards every request to `upstream`. */
export function createTlsProxy({ upstream, key, cert }) {
  const target = new URL(upstream);
  return https.createServer({ key, cert }, (req, res) => {
    const headers = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (!HOP_BY_HOP.has(name)) headers[name] = value;
    }
    // Replace, never append, so a client cannot choose what the server believes about the hop.
    headers['x-forwarded-proto'] = 'https';
    headers['x-forwarded-host'] = req.headers.host ?? '';
    headers['x-forwarded-for'] = req.socket.remoteAddress ?? '';
    delete headers['forwarded'];
    delete headers['x-forwarded-port'];
    const out = http.request(
      {
        hostname: target.hostname,
        port: target.port || 80,
        method: req.method,
        path: req.url,
        headers, // Host is kept: the browser's host is the public one
      },
      (up) => {
        const back = {};
        for (const [name, value] of Object.entries(up.headers)) {
          if (!HOP_BY_HOP.has(name)) back[name] = value;
        }
        res.writeHead(up.statusCode ?? 502, up.statusMessage, back);
        up.on('error', () => res.destroy());
        up.on('aborted', () => res.destroy());
        up.pipe(res);
      },
    );
    out.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
      res.end('tls-proxy: upstream unreachable');
    });
    req.on('aborted', () => out.destroy());
    res.on('close', () => out.destroy()); // browser went away: drop the upstream request too
    req.pipe(out);
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.TLS_PORT ?? 3443);
  const upstream = process.env.UPSTREAM ?? 'http://127.0.0.1:3000';
  const { key, cert } = selfSignedCert(process.env.TLS_DIR);
  createTlsProxy({ upstream, key, cert }).listen(port, '127.0.0.1', () => {
    console.log(`tls-proxy listening on https://localhost:${port} -> ${upstream}`);
  });
}
