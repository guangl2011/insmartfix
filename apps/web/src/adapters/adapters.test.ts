import { createBrowserConnectivity, createBrowserVisibility } from '.';

describe('browser connectivity port', () => {
  it('reads navigator.onLine and follows online/offline events until unsubscribed', () => {
    const port = createBrowserConnectivity(window);
    const seen: boolean[] = [];
    const off = port.subscribe((o) => seen.push(o));
    expect(port.isOnline()).toBe(true);
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
    off();
    window.dispatchEvent(new Event('offline'));
    expect(seen).toEqual([false, true]);
  });

  it('is offline when navigator.onLine is false', () => {
    const spy = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    expect(createBrowserConnectivity(window).isOnline()).toBe(false);
    spy.mockRestore();
  });
});

describe('browser visibility port', () => {
  it('reports foreground state and visibilitychange events', () => {
    const port = createBrowserVisibility(document);
    const seen: boolean[] = [];
    const off = port.subscribe((v) => seen.push(v));
    expect(port.isVisible()).toBe(true);
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(port.isVisible()).toBe(false);
    spy.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    off();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(seen).toEqual([false, true]);
    spy.mockRestore();
  });
});
