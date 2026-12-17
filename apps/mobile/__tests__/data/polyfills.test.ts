// Launch crash on Hermes: the MSW mocks need MessageEvent, BroadcastChannel and localStorage at
// module load, and the release runtime has none of them.
type G = Record<string, unknown>;
const g = globalThis as G;
const NAMES = ['MessageEvent', 'BroadcastChannel', 'localStorage'];

describe('mock runtime globals (launch crash fix)', () => {
  const originals = new Map<string, PropertyDescriptor | undefined>();
  beforeEach(() => {
    for (const n of NAMES) originals.set(n, Object.getOwnPropertyDescriptor(g, n));
  });
  afterEach(() => {
    for (const n of NAMES) {
      const d = originals.get(n);
      if (d) Object.defineProperty(g, n, d);
      else delete g[n];
    }
  });

  function load(): void {
    jest.isolateModules(() => {
      jest.requireActual('@/src/data/polyfills');
    });
  }

  it('defines the missing globals', () => {
    for (const n of NAMES) delete g[n];
    load();
    const Message = g.MessageEvent as new (t: string, i?: { data?: unknown }) => { data: unknown };
    expect(new Message('message', { data: 1 }).data).toBe(1);
    const Channel = g.BroadcastChannel as new (n: string) => { postMessage(): void; close(): void };
    const channel = new Channel('x');
    expect(() => {
      channel.postMessage();
      channel.close();
    }).not.toThrow();
    const store = g.localStorage as Storage;
    store.setItem('k', 'v');
    expect(store.getItem('k')).toBe('v');
    store.removeItem('k');
    expect(store.getItem('k')).toBeNull();
  });

  it('keeps existing globals', () => {
    class Existing extends Event {}
    g.MessageEvent = Existing;
    load();
    expect(g.MessageEvent).toBe(Existing);
  });

  it('lets the mock transport load with none of them present', () => {
    for (const n of NAMES) delete g[n];
    jest.isolateModules(() => {
      expect(() => jest.requireActual('@/src/data/fetch')).not.toThrow();
    });
  });
});

// Hermes has no Web Crypto: every mutation's Idempotency-Key threw (accept looked "unreachable").
describe('crypto polyfill (Idempotency-Key on Hermes)', () => {
  const original = Object.getOwnPropertyDescriptor(g, 'crypto');
  afterEach(() => {
    if (original) Object.defineProperty(g, 'crypto', original);
    jest.dontMock('expo-crypto');
  });

  it('gives newIdempotencyKey a secure source when crypto is missing', () => {
    Object.defineProperty(g, 'crypto', { value: undefined, configurable: true, writable: true });
    jest.doMock('expo-crypto', () => ({
      getRandomValues: <T extends Uint8Array>(a: T) => a.fill(7),
      randomUUID: () => '00000000-0000-4000-8000-000000000000',
    }));
    jest.isolateModules(() => {
      jest.requireActual('@/src/data/polyfills');
    });
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { newIdempotencyKey, isValidIdempotencyKey } = require('@insmartfix/contracts');
    const key = newIdempotencyKey();
    expect(isValidIdempotencyKey(key)).toBe(true);
  });
});
