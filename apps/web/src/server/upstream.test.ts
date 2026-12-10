// @vitest-environment node
import { getUpstream } from './upstream';

describe('getUpstream', () => {
  it('DATA_SOURCE=mock serves the contract mock in-process, no backend needed', async () => {
    const up = await getUpstream({ DATA_SOURCE: 'mock', API_BASE_URL: 'http://api.invalid:9' });
    const res = await up.fetch(`${up.baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'marco@test.insmart.ai', password: 'pw' }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).user.role).toBe('contractor');
  });

  it('DATA_SOURCE=live points at API_BASE_URL', async () => {
    const up = await getUpstream({ DATA_SOURCE: 'live', API_BASE_URL: 'http://api:8000/' });
    expect(up.baseUrl).toBe('http://api:8000');
  });
});
