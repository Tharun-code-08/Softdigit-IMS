import { readStop, signStop } from './stop-link';

const POINT = '00000000-0000-4000-8000-000000000001';
const env = (values: Record<string, string>) => (key: string) => values[key];

describe('the stop link of an offer', () => {
  it('names one address, and cannot be made up or turned into another', () => {
    const token = signStop(POINT, env({ JWT_SECRET: 'a' }));
    expect(readStop(token, env({ JWT_SECRET: 'a' }))).toBe(POINT);
    for (const wrong of ['', 'x', `${POINT}.`, token.replace('0001.', '0002.'), `${token}.x`, token.slice(0, -2)]) expect(readStop(wrong, env({ JWT_SECRET: 'a' }))).toBeNull();
    expect(readStop(token, env({ JWT_SECRET: 'b' }))).toBeNull();
  });
  it('goes on working when a secret of its own is set later', () => {
    const old = signStop(POINT, env({ JWT_SECRET: 'a' }));
    const now = env({ EMAIL_PREFERENCES_SECRET: 'c', JWT_SECRET: 'a' });
    expect(readStop(old, now)).toBe(POINT);
    expect(signStop(POINT, now)).not.toBe(old);
  });
});
