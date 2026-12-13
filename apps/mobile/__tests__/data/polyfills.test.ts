// Launch crash on Hermes: msw's `rettime` extends the global MessageEvent at module load.
describe('MessageEvent polyfill (launch crash fix)', () => {
  const g = globalThis as { MessageEvent?: unknown };
  const original = g.MessageEvent;
  afterEach(() => {
    g.MessageEvent = original;
  });

  it('defines MessageEvent when the runtime has none, and msw then loads', async () => {
    delete g.MessageEvent;
    await jest.isolateModulesAsync(async () => {
      expect(g.MessageEvent).toBeUndefined();
      jest.requireActual('@/src/data/polyfills');
      const Ctor = g.MessageEvent as new (t: string, i?: { data?: unknown }) => { data: unknown };
      expect(typeof Ctor).toBe('function');
      expect(new Ctor('message', { data: 1 }).data).toBe(1);
      // The module that crashed the release build on launch.
      jest.requireActual('@/src/data/fetch');
    });
  });

  it('keeps an existing MessageEvent', async () => {
    class Existing extends Event {}
    g.MessageEvent = Existing;
    await jest.isolateModulesAsync(async () => {
      jest.requireActual('@/src/data/polyfills');
    });
    expect(g.MessageEvent).toBe(Existing);
  });
});
