import { describe, expect, it } from 'vitest';
import { closesHr, hrAfterText, hrAsksTwoStep, hrStepText, hrTwoStepText, hrWaysText } from './two-step-for-hr';

const person = (role: string, permissions: string[] = [], isHr = false) => ({ role, permissions, isHr });

describe('who is told about HR', () => {
  it('is as the server says, once it has said so', () => {
    expect(hrAsksTwoStep(person('SALES'), { applies: true })).toBe(true);
    expect(hrAsksTwoStep(person('OWNER', ['*']), { applies: false })).toBe(false);
  });

  it('is the Owner, HR and who holds what only the Owner gives, before that', () => {
    expect([person('OWNER', ['*']), person('STAFF', ['employee:write'], true), person('ACCOUNTANT', ['payroll:read'])].map((who) => hrAsksTwoStep(who, null))).toEqual([true, true, true]);
    expect([person('ADMIN', ['employee:read', 'employee:write']), null].map((who) => hrAsksTwoStep(who, null))).toEqual([false, false]);
  });

  it('is nobody whose apps are known and have no HR', () => {
    expect(hrAsksTwoStep(person('OWNER', ['*']), null, [{ id: 'inventory', usable: true }, { id: 'hr', usable: false }])).toBe(false);
    expect(hrAsksTwoStep(person('OWNER', ['*']), null, [{ id: 'hr', usable: true }])).toBe(true);
  });
});

describe('which two-step opens HR', () => {
  it('is said before a way is chosen', () => {
    expect(hrWaysText(true)).toContain('an authenticator app works with every way you sign in');
    expect(hrWaysText(true)).toContain('not with your mobile number');
    expect(hrWaysText(false)).not.toMatch(/password|Google/);
  });

  it('follows the ways that are on', () => {
    expect(hrTwoStepText({ mobile: false, app: true }, true)).toContain('every way you sign in');
    expect(hrTwoStepText({ mobile: true, app: false }, true)).toContain('stays closed until you add an authenticator app');
    expect(hrTwoStepText({ mobile: true, app: false }, false)).toContain('do not open HR');
    expect(hrTwoStepText({ mobile: true, app: true }, true)).toContain('use the authenticator app as the second step');
    expect(hrTwoStepText({ mobile: false, app: false }, true)).toContain('only with two-step verification');
  });
});

describe('what a step changes for HR', () => {
  it('a new set-up asks for a new sign-in, an app beside mobile codes does not', () => {
    expect([closesHr('mobile', { enabled: false }), closesHr('mobile', { enabled: true }), closesHr('change-number', { enabled: true }), closesHr('app', { enabled: false })]).toEqual([true, true, true, true]);
    expect([closesHr('app', { enabled: true }), closesHr('remove-mobile', { enabled: true }), closesHr('remove-app', { enabled: true }), closesHr('backup', { enabled: true })]).toEqual([false, false, false, false]);
  });

  const off = { enabled: false, app: false };
  const mobileOnly = { enabled: true, app: false };
  const withApp = { enabled: true, app: true };
  const owner = { hasEmail: true, isOwner: true };
  const colleague = { hasEmail: true, isOwner: false };

  it('is said before it is done', () => {
    expect(hrStepText('change-number', mobileOnly, owner)).toContain('HR closes with this change');
    expect(hrStepText('remove-app', withApp, owner)).toContain('HR stays closed until you add an authenticator app');
    expect(hrStepText('off', withApp, owner)).toContain('HR closes');
    expect([hrStepText('app', mobileOnly, owner), hrStepText('backup', withApp, owner), hrStepText('remove-mobile', withApp, owner)]).toEqual([null, null, null]);
  });

  it('with mobile codes alone, a sign-in with the number would not open HR', () => {
    for (const text of [hrAfterText('mobile', off, owner), hrAfterText('change-number', mobileOnly, owner), hrStepText('change-number', mobileOnly, owner)]) {
      expect(text).toContain('with your email and password or with Google, not with your mobile number');
    }
  });

  it('without an email address no sign-in with these codes does', () => {
    const text = hrAfterText('mobile', off, { hasEmail: false, isOwner: true });
    expect(text).toContain('Add an authenticator app');
    expect(text).not.toMatch(/password|Google/);
  });

  it('with an authenticator app every sign-in does', () => {
    expect(hrAfterText('app', off, owner)).toBe('To open HR, sign out and sign in once more.');
    expect(hrAfterText('mobile', withApp, owner)).toContain('use the authenticator app as the second step');
    expect([hrAfterText('app', mobileOnly, owner), hrAfterText('backup', withApp, owner)]).toEqual([null, null]);
  });

  it('counts for everybody but the Owner only in a sign-in with the own password', () => {
    for (const text of [hrStepText('choose', off, colleague), hrStepText('mobile', withApp, colleague), hrStepText('change-number', mobileOnly, colleague), hrAfterText('app', off, colleague)]) {
      expect(text).toContain('while you are signed in with your email and password');
    }
    for (const text of [hrStepText('choose', off, owner), hrStepText('mobile', withApp, owner), hrAfterText('app', off, owner)]) expect(text).not.toContain('while you are signed in');
  });
});
