import { configWarnings, getServerConfig, parseAppOrigin } from './config';

describe('getServerConfig', () => {
  it('defaults to live against localhost', () => {
    expect(getServerConfig({} as NodeJS.ProcessEnv)).toEqual({
      dataSource: 'live',
      apiBaseUrl: 'http://localhost:8000',
    });
  });

  it('reads DATA_SOURCE and API_BASE_URL (trailing slash trimmed)', () => {
    const env = {
      DATA_SOURCE: ' MOCK ',
      API_BASE_URL: 'http://api:8000/',
    } as unknown as NodeJS.ProcessEnv;
    expect(getServerConfig(env)).toEqual({ dataSource: 'mock', apiBaseUrl: 'http://api:8000' });
  });

  it('rejects an unknown DATA_SOURCE', () => {
    expect(() => getServerConfig({ DATA_SOURCE: 'prod' } as unknown as NodeJS.ProcessEnv)).toThrow(
      /DATA_SOURCE/,
    );
  });

  it('T-AUTH-4: refuses DATA_SOURCE=mock in production (fail closed)', () => {
    const prod = { DATA_SOURCE: 'mock', NODE_ENV: 'production' } as unknown as NodeJS.ProcessEnv;
    expect(() => getServerConfig(prod)).toThrow(/not allowed/);
    expect(getServerConfig({ ...prod, NODE_ENV: 'development' }).dataSource).toBe('mock');
    expect(
      getServerConfig({ ...prod, DATA_SOURCE: 'live', APP_ORIGIN: 'https://app.example.com' })
        .dataSource,
    ).toBe('live');
    // The e2e harness opts in explicitly.
    expect(getServerConfig({ ...prod, INSMARTFIX_ALLOW_MOCK_IN_PRODUCTION: '1' }).dataSource).toBe(
      'mock',
    );
  });

  it('M2: refuses the e2e hatch when the public origin is https', () => {
    const env = {
      DATA_SOURCE: 'mock',
      NODE_ENV: 'production',
      INSMARTFIX_ALLOW_MOCK_IN_PRODUCTION: '1',
      APP_ORIGIN: 'https://app.example.com',
    } as unknown as NodeJS.ProcessEnv;
    expect(() => getServerConfig(env)).toThrow(/https/);
    // Production also needs an https APP_ORIGIN, so the e2e run leaves it unset.
    expect(() => getServerConfig({ ...env, APP_ORIGIN: 'http://localhost:3000' })).toThrow(/https/);
    expect(getServerConfig({ ...env, APP_ORIGIN: '' }).dataSource).toBe('mock');
  });
});

describe('configWarnings (M1, M2)', () => {
  const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;

  it('warns in production when TRUSTED_PROXY_HOPS is unset or 0', () => {
    expect(configWarnings(env({ NODE_ENV: 'production', DATA_SOURCE: 'live' }))[0]).toMatch(
      /TRUSTED_PROXY_HOPS/,
    );
    expect(
      configWarnings(env({ NODE_ENV: 'production', DATA_SOURCE: 'live', TRUSTED_PROXY_HOPS: '0' })),
    ).toHaveLength(1);
  });

  it('is quiet with hops set, and outside production', () => {
    expect(
      configWarnings(env({ NODE_ENV: 'production', DATA_SOURCE: 'live', TRUSTED_PROXY_HOPS: '1' })),
    ).toEqual([]);
    expect(configWarnings(env({ NODE_ENV: 'development' }))).toEqual([]);
  });

  it('warns loudly when the mock hatch is active', () => {
    const w = configWarnings(
      env({
        NODE_ENV: 'production',
        DATA_SOURCE: 'mock',
        INSMARTFIX_ALLOW_MOCK_IN_PRODUCTION: '1',
      }),
    );
    expect(w.join(' ')).toMatch(/INSMARTFIX_ALLOW_MOCK_IN_PRODUCTION is active/);
  });
});

describe('APP_ORIGIN fails closed in production (release-blocking, G2)', () => {
  const live = { NODE_ENV: 'production', DATA_SOURCE: 'live' } as unknown as NodeJS.ProcessEnv;
  const prod = (extra: Record<string, string>) => ({ ...live, ...extra }) as NodeJS.ProcessEnv;

  it('refuses to start without APP_ORIGIN unless the local opt-out is set', () => {
    expect(() => getServerConfig(live)).toThrow(/APP_ORIGIN must be set/);
    expect(() => getServerConfig(prod({ APP_ORIGIN: '  ' }))).toThrow(/APP_ORIGIN must be set/);
    expect(getServerConfig(prod({ INSMARTFIX_ALLOW_HOST_ORIGIN: '1' })).dataSource).toBe('live');
    expect(() => getServerConfig(prod({ INSMARTFIX_ALLOW_HOST_ORIGIN: 'true' }))).toThrow();
    expect(getServerConfig(prod({ APP_ORIGIN: 'https://app.example.com' })).dataSource).toBe(
      'live',
    );
  });

  it('does not apply outside production or to the mock', () => {
    expect(getServerConfig({ DATA_SOURCE: 'live' } as never).dataSource).toBe('live');
    expect(getServerConfig({ NODE_ENV: 'development' } as never).dataSource).toBe('live');
  });

  it.each([
    'app.example.com',
    'http://app.example.com',
    'https://app.example.com/app',
    'https://app.example.com/?',
    'https://app.example.com#x',
    'https://user:pw@app.example.com',
    'javascript:alert(1)',
  ])('rejects %s as a production APP_ORIGIN', (bad) => {
    expect(() => getServerConfig(prod({ APP_ORIGIN: bad }))).toThrow(/APP_ORIGIN/);
  });

  it('accepts https origins (port, trailing slash, uppercase, IPv6) and normalizes them', () => {
    expect(parseAppOrigin('https://App.Example.com:8443/', true)).toBe(
      'https://app.example.com:8443',
    );
    expect(parseAppOrigin('https://[::1]:3443', true)).toBe('https://[::1]:3443');
  });

  it('allows an http origin only outside production', () => {
    expect(parseAppOrigin('http://localhost:3000', false)).toBe('http://localhost:3000');
    expect(() => parseAppOrigin('http://localhost:3000', true)).toThrow(/https/);
  });

  it('warns loudly when the opt-out is active, and when APP_ORIGIN makes it moot', () => {
    expect(configWarnings(prod({ INSMARTFIX_ALLOW_HOST_ORIGIN: '1' })).join(' ')).toMatch(
      /INSMARTFIX_ALLOW_HOST_ORIGIN is active/,
    );
    expect(
      configWarnings(
        prod({ INSMARTFIX_ALLOW_HOST_ORIGIN: '1', APP_ORIGIN: 'https://app.example.com' }),
      ).join(' '),
    ).toMatch(/APP_ORIGIN wins/);
  });
});
