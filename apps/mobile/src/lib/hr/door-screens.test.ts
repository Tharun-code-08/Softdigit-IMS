import { describe, expect, it } from 'vitest';
import { DOOR_ACTION_LABELS, doorScreen, type DoorPerson } from './door-screens';
import type { HrClosedState } from './hr-door';

const person = (over: Partial<DoorPerson> = {}): DoorPerson => ({ isOwner: false, hasEmail: true, twoStep: { app: true }, ...over });
const words = (state: HrClosedState, over?: Partial<DoorPerson>) => {
  const { title, text, steps } = doorScreen(state, person(over));
  return [title, text, ...steps].join(' ');
};

describe('the screen in place of HR', () => {
  it.each([
    ['SIGN_IN_AGAIN', 'sign-out'],
    ['OTHER_SIGN_IN_REQUIRED', 'sign-out'],
    ['TWO_STEP_REQUIRED', 'set-up-two-step'],
    ['OWN_PASSWORD_REQUIRED', 'new-password'],
    ['NEW_TWO_STEP_REQUIRED', 'turn-off-two-step'],
    ['EMAIL_REQUIRED', 'check-again'],
    ['WEBSITE_ONLY', 'open-website'],
  ] as const)('offers the next step: %s, %s', (state, first) => {
    const screen = doorScreen(state, person());
    expect(screen.actions[0]).toBe(first);
    expect(screen.title && screen.text).toBeTruthy();
    for (const action of screen.actions) expect(DOOR_ACTION_LABELS[action]).toBeTruthy();
  });

  it('says it in one sentence where HR is not on the phone yet', () => {
    expect(doorScreen('WEBSITE_ONLY', person()).text).toBe('HR on the phone is not available yet. Use the website.');
  });

  it('asks for a sign-in with the own password, but not of the Owner', () => {
    expect(words('TWO_STEP_REQUIRED')).toContain('sign out and sign in with your email and password');
    expect(words('TWO_STEP_REQUIRED', { isOwner: true })).not.toContain('sign out and sign in with your email and password');
  });

  it('names only ways to sign in that the person has', () => {
    expect(words('OTHER_SIGN_IN_REQUIRED')).toContain('authenticator app');
    expect(words('OTHER_SIGN_IN_REQUIRED', { twoStep: { app: false } })).not.toContain('authenticator app');
    expect(words('OTHER_SIGN_IN_REQUIRED', { twoStep: null })).not.toContain('authenticator app');
    expect(words('OTHER_SIGN_IN_REQUIRED', { hasEmail: false })).not.toContain('Google');
    expect(words('OTHER_SIGN_IN_REQUIRED', { hasEmail: false, twoStep: { app: false } })).toContain('SoftDigit support');
    expect(words('SIGN_IN_AGAIN', { hasEmail: false })).not.toContain('Google');
  });

  it('turns two-step off in this app, also for codes to a mobile', () => {
    for (const twoStep of [{ app: true }, { app: false }, null]) {
      const screen = doorScreen('NEW_TWO_STEP_REQUIRED', person({ twoStep }));
      expect(screen.actions).toEqual(['turn-off-two-step', 'sign-out']);
      expect(screen.steps.join(' ')).not.toContain('website');
    }
  });

  it('says which kind of two-step opens HR before it is turned on', () => {
    expect(words('TWO_STEP_REQUIRED')).toContain('Codes to your mobile open HR only when you sign in with your email and password or with Google');
    expect(words('TWO_STEP_REQUIRED', { hasEmail: false, isOwner: true })).toContain('use an authenticator app');
  });
});
