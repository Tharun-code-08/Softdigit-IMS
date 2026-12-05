/**
 * Captures environment variables that were set explicitly BEFORE the app's
 * load-env module runs (load-env loads .env files with `override: true`,
 * which would otherwise clobber them and silently point e2e tests at a
 * deployed database — this caused a staging/prod write incident).
 *
 * Import this module FIRST in e2e-bootstrap, then call restoreExplicitEnv()
 * inside createE2eApp() so explicit env always wins for tests.
 */
const SNAPSHOT_KEYS = [
  'NODE_ENV',
  'DATABASE_URL',
  'REDIS_HOST',
  'REDIS_PORT',
  'REDIS_DB',
  'REDIS_USERNAME',
  'REDIS_PASSWORD',
  'JWT_SECRET',
  'REFRESH_SECRET',
  'COOKIE_SECRET',
  'WEB_ORIGIN',
  'EXPORT_STORAGE_DIR',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASS',
  'MAIL_TRANSPORT',
  'RAZORPAY_KEY_ID',
  'RAZORPAY_KEY_SECRET',
  'MFA_REQUIRED_ROLES',
  'PLATFORM_ADMIN_MFA_REQUIRED',
] as const;

const explicitEnv: Record<string, string> = {};
for (const key of SNAPSHOT_KEYS) {
  const value = process.env[key];
  if (value !== undefined) explicitEnv[key] = value;
}

export const HAS_EXPLICIT_DATABASE_URL = 'DATABASE_URL' in explicitEnv;

export function restoreExplicitEnv(): void {
  if (!HAS_EXPLICIT_DATABASE_URL) {
    throw new Error(
      'E2E tests require DATABASE_URL to be set explicitly in the environment ' +
        '(not inherited from a .env file). Refusing to run against an implicit ' +
        'database — point DATABASE_URL at a disposable test database.',
    );
  }
  Object.assign(process.env, explicitEnv);
  // Fixtures sign in as owners without an authenticator. The owner/admin MFA
  // requirement is off unless a run sets MFA_REQUIRED_ROLES explicitly; the
  // onboarding e2e spec turns it on for its own cases.
  if (!('MFA_REQUIRED_ROLES' in explicitEnv)) process.env.MFA_REQUIRED_ROLES = '';
  // The seeded platform admin has no authenticator either; platform-admin.e2e turns the requirement on for its cases.
  if (!('PLATFORM_ADMIN_MFA_REQUIRED' in explicitEnv)) process.env.PLATFORM_ADMIN_MFA_REQUIRED = 'false';
}
