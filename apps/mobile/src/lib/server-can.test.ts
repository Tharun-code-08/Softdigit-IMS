import { describe, expect, it } from 'vitest';
import { serverCan } from './server-can';

describe('serverCan', () => {
  it('knows what the server named, and nothing else', () => {
    const config = { serverCan: ['first-thing', 'second-thing'] };
    expect(serverCan(config, 'second-thing')).toBe(true);
    expect(serverCan(config, 'third-thing')).toBe(false);
    expect(serverCan(config, 'second')).toBe(false);
  });

  it('takes an older server, settings not loaded yet and an unreadable list as "no"', () => {
    for (const config of [undefined, null, {}, { serverCan: null }, { serverCan: 'first-thing' }, { serverCan: { 'first-thing': true } }, { serverCan: [] }]) {
      expect(serverCan(config, 'first-thing')).toBe(false);
    }
  });
});
