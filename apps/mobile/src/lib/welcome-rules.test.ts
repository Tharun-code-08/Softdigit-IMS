import { describe, expect, it } from 'vitest';
import { emailProblem, nameProblem, parseWelcomePlan, trialCodeProblem, trialPath } from './welcome-rules';

describe('create-account input', () => {
  it('needs a name and a valid email', () => {
    expect(nameProblem('Asha')).toBeNull();
    expect(nameProblem('   ')).toMatch(/Enter your name/);
    expect(nameProblem('x'.repeat(101))).toMatch(/100 characters/);
    expect(emailProblem('asha@example.com')).toBeNull();
    expect(emailProblem('')).toMatch(/Enter your email/);
    expect(emailProblem('asha@example')).toMatch(/valid email/);
    expect(emailProblem('asha example.com')).toMatch(/valid email/);
  });
});

describe('plan step', () => {
  const plan = (trial: Record<string, unknown>) => parseWelcomePlan({ stage: 'PLAN', firstName: 'Asha', trial: { available: true, eligible: true, method: 'phone', phoneVerified: false, phoneMasked: null, ...trial } });

  it('reads the server snapshot, ignoring anything unexpected', () => {
    expect(parseWelcomePlan(null)).toEqual({ stage: '', firstName: '', termsAccepted: false, trial: { available: false, eligible: false, method: null, phoneVerified: false, phoneMasked: null } });
    expect(plan({ method: 'weird', phoneMasked: 5 }).trial).toMatchObject({ method: null, phoneMasked: null });
    expect(parseWelcomePlan({ termsAccepted: true }).termsAccepted).toBe(true);
  });

  it('uses the number proved at sign-up first, then a code to a number, then Google; a used trial is said plainly', () => {
    expect(trialPath(plan({ phoneVerified: true, phoneMasked: '+91••••••3210' }))).toBe('verified-number');
    expect(trialPath(plan({ method: 'google' }))).toBe('google');
    expect(trialPath(plan({ method: 'phone' }))).toBe('number');
    expect(trialPath(plan({ method: null }))).toBe('website');
    expect(trialPath(plan({ eligible: false, phoneVerified: true }))).toBe('used');
  });

  it('says how long to wait when a limit on codes is reached', () => {
    const limit = { message: 'Too many codes.', code: 'CODE_LIMIT' };
    expect(trialCodeProblem(limit, 30)).toBe('Too many codes. Try again in a minute.');
    expect(trialCodeProblem(limit, 600)).toBe('Too many codes. Try again in 10 minutes.');
    expect(trialCodeProblem(limit, 86_400)).toBe('Too many codes. Try again in 24 hours.');
    expect(trialCodeProblem(limit, undefined)).toBe('Too many codes.');
    expect(trialCodeProblem({ ...limit, message: 'Too many codes. Try again later.' }, 600)).toBe('Too many codes. Try again in 10 minutes.');
    expect(trialCodeProblem({ ...limit, message: 'Try again in an hour.' }, 3600)).toBe('Try again in an hour.');
    expect(trialCodeProblem({ message: 'Wrong code.' }, 600)).toBe('Wrong code.');
  });
});
