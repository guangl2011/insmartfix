import path from 'node:path';
import type { NextConfig } from 'next';

/**
 * NFR-6: no third-party origins at all (the browser only talks to this origin, fonts are
 * self-hosted tokens). Next.js still needs inline bootstrap scripts, so `script-src` allows
 * 'unsafe-inline' until a per-request nonce is added; M6-T7 re-verifies this header.
 * `blob:` images are the photo preview (M4-T10).
 */
function contentSecurityPolicy(): string {
  const dev = process.env.NODE_ENV !== 'production';
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(self), geolocation=(), microphone=()' },
  // HSTS: browsers ignore it over plain HTTP, so it is safe on local/compose and binding in prod.
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'Content-Security-Policy', value: contentSecurityPolicy() },
];

const nextConfig: NextConfig = {
  // The Docker image sets NEXT_OUTPUT=standalone; local `next start` uses the regular output.
  output: process.env.NEXT_OUTPUT === 'standalone' ? 'standalone' : undefined,
  outputFileTracingRoot: path.join(__dirname, '../..'),
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: [
    '@insmartfix/contracts',
    '@insmartfix/core',
    '@insmartfix/tokens',
    '@insmartfix/ui-web',
  ],
  // Lint runs as its own CI step (root eslint.config.mjs); don't repeat it inside `next build`.
  eslint: { ignoreDuringBuilds: true },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
