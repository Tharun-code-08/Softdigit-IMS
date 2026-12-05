import { accessTokenRevoked } from '../auth/strategies/jwt.strategy';
import { ipHint } from './platform-users.service';

describe('accessTokenRevoked', () => {
  const cut = new Date('2026-12-05T10:00:00.700Z');
  const sec = Math.floor(cut.getTime() / 1000);

  it('accepts every token when sessions were never ended', () => {
    expect(accessTokenRevoked(null, 1)).toBe(false);
    expect(accessTokenRevoked(undefined, undefined)).toBe(false);
  });

  it('refuses tokens issued in an earlier second, accepts the same and later seconds', () => {
    expect(accessTokenRevoked(cut, sec - 1)).toBe(true);
    expect(accessTokenRevoked(cut, sec)).toBe(false);
    expect(accessTokenRevoked(cut, sec + 5)).toBe(false);
  });

  it('refuses a token without an issue time once sessions were ended', () => {
    expect(accessTokenRevoked(cut, undefined)).toBe(true);
  });
});

describe('ipHint', () => {
  it('keeps the network of an IPv4 address', () => {
    expect(ipHint('203.0.113.42')).toBe('203.0.113.x');
    expect(ipHint('::ffff:198.51.100.7')).toBe('198.51.100.x');
  });

  it('keeps the first three IPv6 groups', () => {
    expect(ipHint('2001:db8:85a3:0:0:8a2e:370:7334')).toBe('2001:db8:85a3:…');
  });

  it('returns null for nothing or something unrecognised', () => {
    expect(ipHint(null)).toBeNull();
    expect(ipHint('')).toBeNull();
    expect(ipHint('localhost')).toBeNull();
  });
});
