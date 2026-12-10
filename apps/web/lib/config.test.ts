import { configWarnings, getServerConfig } from './config';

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
    expect(getServerConfig({ ...prod, DATA_SOURCE: 'live' }).dataSource).toBe('live');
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
    expect(getServerConfig({ ...env, APP_ORIGIN: 'http://localhost:3000' }).dataSource).toBe(
      'mock',
    );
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
