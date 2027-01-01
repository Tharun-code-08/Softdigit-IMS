import { describe, expect, it } from 'vitest';
import { changeNumberText, removeNumberText } from './number-change';

const codes = { enabled: true, mobile: true, app: false };
const both = { enabled: true, mobile: true, app: true };
const app = { enabled: true, mobile: false, app: true };
const off = { enabled: false, mobile: false, app: false };
const owner = { hasEmail: true, isOwner: true };

describe('another number on the account', () => {
  it('gets the sign-in codes from then on, and closes HR', () => {
    const text = changeNumberText(codes, owner);
    expect(text).toContain('codes go to the new number');
    expect(text).toContain('HR closes with this change');
    expect(changeNumberText(both, owner)).toContain('use the authenticator app as the second step');
  });

  it('says nothing of HR to somebody whom HR does not ask for codes', () => {
    expect(changeNumberText(codes, null)).toBe('Your sign-in codes go to the new number from then on.');
  });

  it('changes nothing else for whoever confirms with the app, or not at all', () => {
    expect([changeNumberText(app, owner), changeNumberText(off, owner)]).toEqual([null, null]);
  });

  it('is warned about when the ways could not be read', () => {
    expect(changeNumberText(null, owner)).toContain('HR closes');
    expect(changeNumberText(null, null)).toBeNull();
  });
});

describe('no number any more', () => {
  it('leaves the app as the only way, where both were on', () => {
    expect(removeNumberText(both, true)).toContain('the authenticator app becomes your only way');
    for (const ways of [app, off, null]) expect(removeNumberText(ways, true)).not.toContain('authenticator');
  });

  it('is told by email only where there is one', () => {
    expect(removeNumberText(off, true)).toContain('Your email is told.');
    expect(removeNumberText(off, false)).toBe('It can no longer be used to sign in to your account.');
  });
});
