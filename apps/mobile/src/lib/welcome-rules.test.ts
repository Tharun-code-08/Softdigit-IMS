import { describe, expect, it } from 'vitest';
import { emailProblem, nameProblem, parseWelcomePlan, trialPath } from './welcome-rules';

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

  it('uses the number proved at sign-up first, then Google, else the website; a used trial is said plainly', () => {
    expect(trialPath(plan({ phoneVerified: true, phoneMasked: '+91••••••3210' }))).toBe('verified-number');
    expect(trialPath(plan({ method: 'google' }))).toBe('google');
    expect(trialPath(plan({ method: 'phone' }))).toBe('website');
    expect(trialPath(plan({ eligible: false, phoneVerified: true }))).toBe('used');
  });
});
