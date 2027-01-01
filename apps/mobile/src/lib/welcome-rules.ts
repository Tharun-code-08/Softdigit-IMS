/**
 * Sign-up set-up rules (mobile roadmap P4/P6), with no React Native imports so they run in Node
 * tests. The server holds the real rules; these keep obviously wrong input off the network and
 * decide which trial button the plan screen shows.
 */

/** The optional "about you" answers (the same choices as the website). */
export const JOB_ROLES = [
  { value: 'owner', label: 'Owner' },
  { value: 'founder', label: 'Founder' },
  { value: 'manager', label: 'Manager' },
  { value: 'admin', label: 'Administrator' },
  { value: 'accountant', label: 'Accountant' },
  { value: 'employee', label: 'Employee' },
  { value: 'other', label: 'Other' },
] as const;
export const BUSINESS_SIZES = [
  { value: '1-5', label: '1–5 people' },
  { value: '6-20', label: '6–20' },
  { value: '21-50', label: '21–50' },
  { value: '51-200', label: '51–200' },
  { value: '200+', label: 'More than 200' },
] as const;
export type WelcomeAnswers = { jobRole?: string; businessSize?: string };

export function nameProblem(name: string): string | null {
  const clean = name.trim();
  if (!clean) return 'Enter your name.';
  if (clean.length > 100) return 'Use 100 characters or fewer.';
  return null;
}

export function emailProblem(email: string): string | null {
  const clean = email.trim();
  if (!clean) return 'Enter your email address.';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) ? null : 'Enter a valid email address.';
}

export type WelcomePlan = {
  stage: string;
  firstName: string;
  /** Accepted the current terms already (at sign-up): the trial does not ask again. */
  termsAccepted: boolean;
  trial: { available: boolean; eligible: boolean; method: 'phone' | 'google' | null; phoneVerified: boolean; phoneMasked: string | null };
};

export function parseWelcomePlan(raw: unknown): WelcomePlan {
  const d = (raw ?? {}) as Record<string, unknown>;
  const t = (d.trial ?? {}) as Record<string, unknown>;
  const method = t.method === 'phone' || t.method === 'google' ? t.method : null;
  return {
    stage: String(d.stage ?? ''),
    firstName: String(d.firstName ?? ''),
    termsAccepted: d.termsAccepted === true,
    trial: {
      available: t.available === true,
      eligible: t.eligible === true,
      method,
      phoneVerified: t.phoneVerified === true,
      phoneMasked: typeof t.phoneMasked === 'string' ? t.phoneMasked : null,
    },
  };
}

/**
 * Which free-trial path the plan screen offers: the number proved at sign-up (no second code), a
 * number proved now with a text-message code (after a Google sign-up), the linked Google account,
 * or none in the app when neither can be offered.
 */
export type TrialPath = 'verified-number' | 'number' | 'google' | 'website' | 'used';
export function trialPath(plan: WelcomePlan): TrialPath {
  if (!plan.trial.eligible) return 'used';
  if (plan.trial.phoneVerified) return 'verified-number';
  if (plan.trial.method === 'phone') return 'number';
  if (plan.trial.method === 'google') return 'google';
  return 'website';
}

/** What to say when the code could not be sent or was refused; a daily or network limit names its wait. */
export function trialCodeProblem(error: { message: string; code?: string }, retryAfterSeconds?: unknown): string {
  const seconds = typeof retryAfterSeconds === 'number' && retryAfterSeconds > 0 ? retryAfterSeconds : null;
  if (error.code !== 'CODE_LIMIT' || !seconds || /try again in /i.test(error.message)) return error.message;
  const wait = seconds < 90 ? 'a minute' : seconds < 5400 ? `${Math.ceil(seconds / 60)} minutes` : `${Math.ceil(seconds / 3600)} hours`;
  return `${error.message.replace(/\s*try again later\.?\s*$/i, '')} Try again in ${wait}.`;
}
