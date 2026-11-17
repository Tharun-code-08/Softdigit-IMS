import { inactiveMs, parseIdleMs, sessionPolicyFrom } from './session-policy';

describe('session policy', () => {
  it('defaults to a 12-hour idle timeout and no session limit', () => {
    expect(sessionPolicyFrom([])).toEqual({ idleTimeoutHours: 12, maxSessionsPerUser: 0 });
  });
  it('reads stored values and ignores invalid ones', () => {
    expect(sessionPolicyFrom([{ key: 'security.idleTimeoutHours', value: '0' }, { key: 'security.maxSessionsPerUser', value: '3' }])).toEqual({ idleTimeoutHours: 0, maxSessionsPerUser: 3 });
    expect(sessionPolicyFrom([{ key: 'security.idleTimeoutHours', value: 'abc' }, { key: 'security.maxSessionsPerUser', value: '99' }])).toEqual({ idleTimeoutHours: 12, maxSessionsPerUser: 0 });
  });
  it('counts inactivity from the later of the last refresh and what the browser reports', () => {
    const now = Date.parse('2026-11-17T12:00:00Z');
    const seen = new Date('2026-11-17T11:00:00Z');
    expect(inactiveMs(seen, undefined, now)).toBe(3600_000);
    expect(inactiveMs(seen, 13 * 3600_000, now)).toBe(13 * 3600_000);
  });
  it('accepts only a sane idle report', () => {
    expect(parseIdleMs(5000)).toBe(5000);
    expect(parseIdleMs('5000')).toBe(5000);
    expect(parseIdleMs(-1)).toBeUndefined();
    expect(parseIdleMs('x')).toBeUndefined();
    expect(parseIdleMs(40 * 24 * 3600_000)).toBeUndefined();
  });
});
