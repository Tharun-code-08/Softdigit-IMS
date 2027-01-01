/**
 * Two-step verification in the phone app, with no React Native imports so that it runs in Node tests. A sign-in is confirmed
 * with a code sent to the mobile or with one of an authenticator app; a person can have both. The server makes the keys,
 * sends the codes and checks them; these rules say what the pages ask and show. The website's SettingsMfaCard and PhoneCodeSetup.
 */
import { tenDigits } from '@/lib/auth/phone-sign-in-rules';
import type { CodeMethod, CodeWays } from '@/lib/one-time-code';
import { describeError } from '@/lib/errors';

/** Free authenticator apps named when none is installed. */
export const AUTHENTICATOR_APPS = 'Google Authenticator or Microsoft Authenticator';

/** Only the server's own otpauth:// link is opened. */
export function isAuthenticatorLink(url: string | null | undefined): boolean {
  return typeof url === 'string' && /^otpauth:\/\/totp\//i.test(url);
}

export function isSixDigits(code: string): boolean {
  return /^\d{6}$/.test(code);
}

/** "ABCD EFGH IJKL …": the key in groups of four, easier to type into an app. */
export function groupedKey(key: string): string {
  return key.replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
}

/** What the share sheet sends, so the person can keep their backup codes somewhere safe. An account made with a number has no email. */
export function backupCodesText(codes: string[], email: string | null | undefined): string {
  return [`SoftdigitIMS backup codes${email ? ` for ${email}` : ''}`, 'Each code signs you in once, if you lose your phone.', '', ...codes].join('\n');
}

/** Continuing past the backup codes needs them saved (approved: the "I've saved them" tick). */
export function canContinueFromCodes(codes: string[], saved: boolean): boolean {
  return codes.length > 0 && saved;
}

/** "Turn off" only for roles that may: the server refuses the others anyway. */
export function canTurnOff(security: { mfaEnabled: boolean; mfaRequired: boolean } | null): boolean {
  return Boolean(security?.mfaEnabled) && !security?.mfaRequired;
}

/** How two-step stands for the account (`GET /auth/mfa/status`). */
export type TwoStepStatus = CodeWays & {
  enabled: boolean;
  /** Anew each time it is turned on or the mobile for the codes changes; not when an app is added beside it. */
  enrolledAt: string | null;
  /** Only from a test server. */
  testCode: string | null;
};

const textOrNull = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);

/** The server's answer, or null when it is none. An older server names only the one way that is on. */
export function readTwoStep(raw: unknown): TwoStepStatus | null {
  const answer = raw as Partial<Record<keyof TwoStepStatus, unknown>> | null | undefined;
  if (typeof answer?.enabled !== 'boolean') return null;
  const enabled = answer.enabled;
  const method: CodeMethod | null = !enabled ? null : answer.method === 'sms' ? 'sms' : 'totp';
  const isOn = (named: unknown, way: CodeMethod) => enabled && (typeof named === 'boolean' ? named : method === way);
  const channels = (answer.channels ?? {}) as { sms?: unknown; whatsapp?: unknown };
  return {
    enabled,
    method,
    mobile: isOn(answer.mobile, 'sms'),
    app: isOn(answer.app, 'totp'),
    phone: textOrNull(answer.phone),
    channels: { sms: channels.sms === true, whatsapp: channels.whatsapp === true },
    enrolledAt: textOrNull(answer.enrolledAt),
    testCode: textOrNull(answer.testCode),
  };
}

/** What the page does: `choose`, the first set-up, asks for the way. The others add, change or drop one, or need two-step to be on. */
const MODES = ['choose', 'mobile', 'app', 'change-number', 'backup', 'remove-mobile', 'remove-app', 'off'] as const;
export type TwoStepMode = (typeof MODES)[number];
export function twoStepMode(raw: string | string[] | undefined): TwoStepMode {
  const named = Array.isArray(raw) ? raw[0] : raw;
  return MODES.find((mode) => mode === named) ?? 'choose';
}

/** Why there is nothing to do here, as the account stands now: a page opened before it was changed in the browser. */
export function nothingToDo(mode: TwoStepMode, { enabled, mobile, app }: Pick<TwoStepStatus, 'enabled' | 'mobile' | 'app'>): string | null {
  switch (mode) {
    case 'choose':
      return enabled ? 'Two-step verification is on already.' : null;
    case 'mobile':
      return mobile ? 'Codes already go to your mobile.' : null;
    case 'app':
      return app ? 'An authenticator app is set up already.' : null;
    case 'change-number':
      return mobile ? null : 'Codes to your mobile are not on.';
    case 'remove-mobile':
    case 'remove-app':
      return mobile && app ? null : 'Only one way is on, so it cannot be removed. Add the other way first.';
    case 'backup':
    case 'off':
      return enabled ? null : 'Two-step verification is off.';
  }
}

/** The heading of the page, and what the step does. `isOn`: two-step is on already, so a way is added. */
export function twoStepWords(mode: TwoStepMode, isOn: boolean): { title: string; text: string; button: string } {
  switch (mode) {
    case 'choose':
      return { title: 'Set up two-step verification', text: 'Confirm new sign-ins with a code sent to your mobile, or from an authenticator app.', button: '' };
    case 'mobile':
      return isOn
        ? { title: 'Add codes to your mobile', text: 'It becomes your main way, and the authenticator app stays as another way. Your backup codes stay the same.', button: 'Add mobile codes' }
        : { title: 'Get codes on my mobile', text: 'Each time you sign in on a new device, we send a 6-digit code to your mobile.', button: 'Turn on two-step verification' };
    case 'app':
      return isOn
        ? { title: 'Add an authenticator app', text: 'Mobile codes stay your main way, and your backup codes stay the same.', button: 'Add the app' }
        : { title: 'Use an authenticator app', text: 'Add SoftdigitIMS to an authenticator app, then enter the code it shows.', button: 'Turn on two-step verification' };
    case 'change-number':
      return { title: 'Change the mobile number', text: 'Enter the new number and the code we send to it. Your backup codes stay the same.', button: 'Change number' };
    case 'backup':
      return { title: 'New backup codes', text: 'Any backup codes you have saved stop working as soon as you make new ones.', button: 'Make new codes' };
    case 'remove-mobile':
      return { title: 'Stop using codes to your mobile', text: 'Sign-ins will no longer send a code to your mobile. The authenticator app becomes your only way, so keep it safe.', button: 'Remove' };
    case 'remove-app':
      return { title: 'Remove the authenticator app', text: 'Sign-ins will no longer accept a code from the authenticator app. Codes to your mobile still work.', button: 'Remove' };
    case 'off':
      return { title: 'Turn off two-step verification', text: 'After this, sign-ins no longer ask for a code until you turn it on again.', button: 'Turn off' };
  }
}

/** What is said once it is done. */
export const TWO_STEP_DONE: Record<Exclude<TwoStepMode, 'choose'>, string> = {
  mobile: 'Codes to your mobile are on',
  app: 'Authenticator app added',
  'change-number': 'Number changed',
  backup: 'New backup codes are ready',
  'remove-mobile': 'Codes to your mobile are removed',
  'remove-app': 'The authenticator app is removed',
  off: 'Two-step verification is off',
};

/** A code that proves the person before something is changed. `method` goes along only when both ways are on, as otherwise there is only one it can come from. */
export type TwoStepProof = { code: string; method?: CodeMethod };
export const proofMethod = ({ mobile, app }: Pick<TwoStepStatus, 'mobile' | 'app'>, chosen: CodeMethod): CodeMethod | undefined => (mobile && app ? chosen : undefined);

/**
 * Whether the server refused the code that proves the person, so that they type another. Else it was about the new number or
 * about sending to it, and the code may be used up by then. Its refusals of a number name the number.
 */
export function refusesProof(error: unknown): boolean {
  const { status, message } = describeError(error);
  return status === 403 || (status === 400 && !/\bnumber\b/i.test(message));
}

/**
 * The number as it is sent, or null when it cannot be one. Without a country it is an Indian one; with another country it
 * goes as it was typed, because ten of its digits can look like an Indian number, which is somebody else's.
 */
export function numberToSend(raw: string): string | null {
  const typed = raw.trim();
  if (typed.startsWith('+') && !typed.startsWith('+91')) return /^\d{8,15}$/.test(typed.replace(/\D/g, '')) ? typed : null;
  return tenDigits(typed);
}
export const NUMBER_PROBLEM = 'Enter a valid mobile number, like 98765 43210.';

/** The server sends backup codes only when two-step is turned on, and null for a way added later: the old ones stay. */
export const afterVerify = (codes: string[] | null): { codes: string[] } | 'done' => (codes && codes.length > 0 ? { codes } : 'done');

/** This sign-in may not change how the person signs in. Another code would not help, only another sign-in. */
export const isSignInRefusal = (code: string | undefined): boolean => code === 'SIGN_IN_AGAIN' || code === 'SIGN_IN_OTHER_WAY';

/**
 * After a lost answer: whether what was asked for has happened all the same, by how the account stands `now` and stood
 * `before`. New backup codes leave no trace there.
 */
export function hasHappened(mode: TwoStepMode, before: TwoStepStatus, now: TwoStepStatus): boolean {
  switch (mode) {
    case 'mobile':
    case 'change-number':
      return now.mobile && now.enrolledAt !== before.enrolledAt;
    case 'app':
      return now.app && !before.app;
    case 'remove-mobile':
      return now.app && !now.mobile;
    case 'remove-app':
      return now.mobile && !now.app;
    case 'off':
      return !now.enabled;
    case 'choose':
    case 'backup':
      return false;
  }
}

/**
 * What came of a request whose answer was lost. `now` is null while the server cannot be asked: the step does not go on
 * before that, because its code and its set-up may be used up. Nothing is sent again by itself: a used code would be refused,
 * and a second list of backup codes makes the first worthless. `codes-lost`: two-step is on, and nobody saw its backup codes.
 */
export function endOfLost(mode: TwoStepMode, before: TwoStepStatus, now: TwoStepStatus | null): 'unknown' | 'not-done' | 'codes-lost' | 'done' {
  if (!now) return mode === 'backup' ? 'not-done' : 'unknown';
  if (!hasHappened(mode, before, now)) return 'not-done';
  return before.enabled ? 'done' : 'codes-lost';
}
export const NOT_KNOWN = 'No answer came back, so it may or may not have been done. Check your connection, then tap “Check again”.';
/** What `not-done` says at the step. */
export const lostAnswerText = (mode: TwoStepMode): string =>
  mode === 'backup' ? 'No answer came back, so your old backup codes may not work any more. Get a new code and make them once more.' : 'No answer came back, and it has not been done. Try again.';

export type TwoStepButton = { mode: TwoStepMode; label: string };
export type TwoStepRow = { way: CodeMethod; title: string; isOn: boolean; text: string; buttons: TwoStepButton[] };

/** Two-step on the page Security: how sign-ins are confirmed, a row for each way, and what can be done beside them. */
export function twoStepRows(status: TwoStepStatus, { mayTurnOff, recommended = false }: { mayTurnOff: boolean; recommended?: boolean }): { summary: string; rows: TwoStepRow[]; buttons: TwoStepButton[] } {
  const { enabled, mobile, app } = status;
  if (!enabled) {
    return {
      summary: `Two-step verification is off for this account.${recommended ? ' It is recommended for your role.' : ''}`,
      rows: [],
      buttons: [{ mode: 'choose', label: 'Set up two-step verification' }],
    };
  }
  const both = mobile && app;
  const phone = status.phone ?? 'your mobile';
  const summary = mobile
    ? `Sign-ins are confirmed with a code sent to ${phone}.${app ? ' If that is not at hand, use the authenticator app.' : ''}`
    : 'Sign-ins are confirmed with a code from your authenticator app.';
  return {
    summary,
    rows: [
      {
        way: 'sms',
        title: `Mobile code${mobile ? ' · main way' : ''}`,
        isOn: mobile,
        text: mobile ? `Code to ${phone}` : 'Not set up',
        buttons: [
          mobile ? { mode: 'change-number', label: 'Change number' } : { mode: 'mobile', label: 'Add mobile codes' },
          ...(both ? [{ mode: 'remove-mobile', label: 'Stop using codes to your mobile' } as const] : []),
        ],
      },
      {
        way: 'totp',
        title: `Authenticator app${mobile ? '' : ' · main way'}`,
        isOn: app,
        text: app ? 'Code from your app' : 'Not set up',
        buttons: app ? (both ? [{ mode: 'remove-app', label: 'Remove the authenticator app' }] : []) : [{ mode: 'app', label: 'Add an authenticator app' }],
      },
    ],
    buttons: [{ mode: 'backup', label: 'New backup codes' }, ...(mayTurnOff ? [{ mode: 'off', label: 'Turn off' } as const] : [])],
  };
}

/** The number on the account is its only way to confirm a sign-in, so it cannot be taken off. */
export const needsItsNumber = ({ mobile, app }: Pick<TwoStepStatus, 'mobile' | 'app'>): boolean => mobile && !app;
