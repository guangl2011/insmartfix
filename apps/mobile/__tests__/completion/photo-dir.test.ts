/** The photo directory name can never escape its parent (removeAll deletes it). */
import { userDirName } from '../../src/completion/photos';

describe('userDirName', () => {
  it.each(['..', '.', 'a/b', '../../x', 'a\\b', '%2e%2e', ' '])('%j is one safe segment', (id) => {
    expect(userDirName(id)).toMatch(/^[0-9a-f]+$/);
  });

  it('is deterministic and distinct per user', () => {
    expect(userDirName('u1')).toBe(userDirName('u1'));
    expect(userDirName('u1')).not.toBe(userDirName('u10'));
  });

  it('refuses an empty id', () => {
    expect(() => userDirName('')).toThrow('user id is required');
  });
});
