import { createLocalStorage } from './storage';

describe('localStorage port', () => {
  beforeEach(() => localStorage.clear());

  it('gets, sets, deletes and lists keys by prefix', async () => {
    const s = createLocalStorage();
    await s.set('a:1', 'x');
    await s.set('a:2', 'y');
    await s.set('b:1', 'z');
    expect(await s.get('a:1')).toBe('x');
    expect((await s.keys('a:')).sort()).toEqual(['a:1', 'a:2']);
    expect((await s.keys()).length).toBe(3);
    await s.delete('a:1');
    expect(await s.get('a:1')).toBeNull();
  });

  it('never throws when storage is missing or blocked', async () => {
    const missing = createLocalStorage(() => undefined);
    await missing.set('k', 'v');
    expect(await missing.get('k')).toBeNull();
    expect(await missing.keys()).toEqual([]);
    const blocked = createLocalStorage(() => {
      throw new Error('SecurityError');
    });
    expect(await blocked.get('k')).toBeNull();
    await expect(blocked.set('k', 'v')).resolves.toBeUndefined();
  });
});
