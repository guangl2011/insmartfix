// @vitest-environment node
import { NextRequest } from 'next/server';
import { config, middleware } from './middleware';

const req = (path: string, cookie?: string) =>
  new NextRequest(`http://app.test${path}`, cookie ? { headers: { cookie } } : undefined);

describe('middleware (FR-1.2)', () => {
  it('redirects unauthenticated page requests to /login', () => {
    const res = middleware(req('/inbox'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('http://app.test/login');
    expect(middleware(req('/jobs/abc')).headers.get('location')).toBe('http://app.test/login');
  });

  it('lets a request with a session cookie through', () => {
    const res = middleware(req('/inbox', '__Host-ifx_session=tok'));
    expect(res.headers.get('location')).toBeNull();
  });

  it('leaves /login and the /status diagnostic public', () => {
    expect(middleware(req('/login')).headers.get('location')).toBeNull();
    expect(middleware(req('/status')).headers.get('location')).toBeNull();
  });

  it('sends the signed-out root to /login (it redirects to /inbox when signed in)', () => {
    expect(middleware(req('/')).headers.get('location')).toBe('http://app.test/login');
  });

  it('does not match api routes or static assets', () => {
    const re = new RegExp(`^${config.matcher[0]}$`);
    expect(re.test('/inbox')).toBe(true);
    expect(re.test('/api/v1/me')).toBe(false);
    expect(re.test('/_next/static/x.js')).toBe(false);
    expect(re.test('/favicon.ico')).toBe(false);
  });
});
