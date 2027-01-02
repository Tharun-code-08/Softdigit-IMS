import { wrapBusinessEmailHtml } from './email-layout.template';
import { escapeHtml } from './escape-html';

/** The code emailed when a mobile number signs in on a phone the account does not remember. */
export type NewPhoneCodeEmail = { userName: string; code: string; deviceName: string; expiresMinutes: number };

export function newPhoneCodeSubject(): string {
  return 'Your sign-in code - SoftdigitIMS';
}

export function newPhoneCodeText(c: NewPhoneCodeEmail): string {
  return [
    `Hello ${c.userName},`,
    '',
    `Your mobile number is being used to sign in to the SoftdigitIMS app on a new phone (${c.deviceName}).`,
    '',
    `Your code is: ${c.code}`,
    '',
    `It expires in ${c.expiresMinutes} minutes and works once. After this, that phone is remembered.`,
    '',
    'If this was not you, do not share the code. Change your password and sign the phone out in Settings › Sessions on the website.',
  ].join('\n');
}

export function newPhoneCodeHtml(c: NewPhoneCodeEmail): string {
  return wrapBusinessEmailHtml({
    kind: 'security',
    title: 'Sign-in code',
    subtitle: 'A new phone is signing in with your number',
    bodyHtml: `
      <p style="margin:0 0 12px;">Hello ${escapeHtml(c.userName)},</p>
      <p style="margin:0 0 16px;">Your mobile number is being used to sign in to the SoftdigitIMS app on a new phone (${escapeHtml(c.deviceName)}).</p>
      <p style="margin:0 0 8px;">Your code is:</p>
      <p style="margin:0 0 16px;font-size:28px;font-weight:700;letter-spacing:6px;">${escapeHtml(c.code)}</p>
      <p style="margin:0 0 12px;">It expires in ${escapeHtml(c.expiresMinutes)} minutes and works once. After this, that phone is remembered.</p>
      <p style="margin:0;color:#64748b;">If this was not you, do not share the code. Change your password and sign the phone out in Settings › Sessions on the website.</p>`,
  });
}

/** How somebody came in on a phone: with their number, with Google, or the sign-in came back by itself on a new phone. */
export type NewPhoneSignInVia = 'phone' | 'google' | 'restore';

/** Sent after a sign-in on a phone the account did not remember. */
export type NewPhoneSignInEmail = { userName: string; deviceName: string; when: string; via?: NewPhoneSignInVia };

/** How the person signed in: their number (A5) or their Google account (A8). */
const usedBy = (c: NewPhoneSignInEmail) => (c.via === 'google' ? 'Your Google account' : 'Your mobile number');

const CARRIED_OVER = {
  title: 'Signed in on your new phone',
  oldPhone: 'If you give the old phone away, open the app there and sign out first: it also sends what was not sent yet.',
  notYou: 'Was this not you? Change your password and sign that phone out in Settings › Sessions on the website.',
};

export function newPhoneSignInSubject(c?: Pick<NewPhoneSignInEmail, 'via'>): string {
  return c?.via === 'restore' ? 'Your SoftdigitIMS sign-in was carried over to a new phone' : 'New sign-in to your SoftdigitIMS account';
}

export function newPhoneSignInText(c: NewPhoneSignInEmail): string {
  if (c.via === 'restore') {
    return [`Hello ${c.userName},`, '', `Your sign-in was carried over to ${c.deviceName} (${c.when}).`, '', CARRIED_OVER.oldPhone, CARRIED_OVER.notYou].join('\n');
  }
  return [
    `Hello ${c.userName},`,
    '',
    `${usedBy(c)} was used to sign in to the SoftdigitIMS app on ${c.deviceName} (${c.when}).`,
    '',
    'If this was you, there is nothing to do.',
    'If not, change your password and sign that phone out in Settings › Sessions on the website.',
  ].join('\n');
}

export function newPhoneSignInHtml(c: NewPhoneSignInEmail): string {
  if (c.via === 'restore') {
    return wrapBusinessEmailHtml({
      kind: 'security',
      title: CARRIED_OVER.title,
      subtitle: c.deviceName,
      bodyHtml: `
      <p style="margin:0 0 12px;">Hello ${escapeHtml(c.userName)},</p>
      <p style="margin:0 0 12px;">Your sign-in was carried over to <strong>${escapeHtml(c.deviceName)}</strong> (${escapeHtml(c.when)}).</p>
      <p style="margin:0 0 12px;">${CARRIED_OVER.oldPhone}</p>
      <p style="margin:0;color:#64748b;">${CARRIED_OVER.notYou}</p>`,
    });
  }
  return wrapBusinessEmailHtml({
    kind: 'security',
    title: 'New sign-in',
    subtitle: c.deviceName,
    bodyHtml: `
      <p style="margin:0 0 12px;">Hello ${escapeHtml(c.userName)},</p>
      <p style="margin:0 0 12px;">${usedBy(c)} was used to sign in to the SoftdigitIMS app on <strong>${escapeHtml(c.deviceName)}</strong> (${escapeHtml(c.when)}).</p>
      <p style="margin:0 0 12px;">If this was you, there is nothing to do.</p>
      <p style="margin:0;color:#64748b;">If not, change your password and sign that phone out in Settings › Sessions on the website.</p>`,
  });
}

/** The code emailed when someone creates an account in the phone app (mobile roadmap A6). */
export type SignupCodeEmail = { userName: string; code: string; expiresMinutes: number };

export function signupCodeSubject(): string {
  return 'Confirm your email - SoftdigitIMS';
}

export function signupCodeText(c: SignupCodeEmail): string {
  return [
    `Hello ${c.userName},`,
    '',
    'You are creating a SoftdigitIMS account in the phone app with this email address.',
    '',
    `Your code is: ${c.code}`,
    '',
    `It expires in ${c.expiresMinutes} minutes and works once.`,
    '',
    'If this was not you, ignore this email. No account is created without this code.',
  ].join('\n');
}

export function signupCodeHtml(c: SignupCodeEmail): string {
  return wrapBusinessEmailHtml({
    kind: 'security',
    title: 'Confirm your email',
    subtitle: 'Creating your SoftdigitIMS account',
    bodyHtml: `
      <p style="margin:0 0 12px;">Hello ${escapeHtml(c.userName)},</p>
      <p style="margin:0 0 16px;">You are creating a SoftdigitIMS account in the phone app with this email address.</p>
      <p style="margin:0 0 8px;">Your code is:</p>
      <p style="margin:0 0 16px;font-size:28px;font-weight:700;letter-spacing:6px;">${escapeHtml(c.code)}</p>
      <p style="margin:0 0 12px;">It expires in ${escapeHtml(c.expiresMinutes)} minutes and works once.</p>
      <p style="margin:0;color:#64748b;">If this was not you, ignore this email. No account is created without this code.</p>`,
  });
}

/** The code emailed to confirm a sensitive action in the phone app (mobile roadmap A10). */
export type StepUpCodeEmail = { userName: string; code: string; deviceName: string; expiresMinutes: number };

export function stepUpCodeSubject(): string {
  return 'Your confirmation code - SoftdigitIMS';
}

export function stepUpCodeText(c: StepUpCodeEmail): string {
  return [
    `Hello ${c.userName},`,
    '',
    `Your code to confirm a change in the SoftdigitIMS app on ${c.deviceName} is ${c.code}.`,
    `It works for ${c.expiresMinutes} minutes.`,
    '',
    'If you did not ask for it, someone may have your phone: sign it out in Settings › Sessions on the website and change your password.',
  ].join('\n');
}

export function stepUpCodeHtml(c: StepUpCodeEmail): string {
  return wrapBusinessEmailHtml({
    kind: 'security',
    title: 'Confirm it’s you',
    subtitle: c.deviceName,
    bodyHtml: `
      <p style="margin:0 0 12px;">Hello ${escapeHtml(c.userName)},</p>
      <p style="margin:0 0 12px;">Your code to confirm a change in the SoftdigitIMS app on <strong>${escapeHtml(c.deviceName)}</strong> is:</p>
      <p style="margin:0 0 12px;font-size:28px;font-weight:700;letter-spacing:6px;">${escapeHtml(c.code)}</p>
      <p style="margin:0 0 12px;">It works for ${c.expiresMinutes} minutes.</p>
      <p style="margin:0;color:#64748b;">If you did not ask for it, someone may have your phone: sign it out in Settings › Sessions on the website and change your password.</p>`,
  });
}

/** The account got a mobile number, or its number changed, was removed, or moved to another account. */
export type PhoneChangeEmail = { userName: string; kind: 'added' | 'changed' | 'removed'; phoneMasked: string; deviceName: string; when: string };

const PHONE_CHANGE: Record<PhoneChangeEmail['kind'], { title: string; line: (c: PhoneChangeEmail) => string }> = {
  added: {
    title: 'A mobile number was added',
    line: (c) => `The mobile number ${c.phoneMasked} was added to your account in the SoftdigitIMS app on ${c.deviceName} (${c.when}). It can be used to sign in.`,
  },
  changed: {
    title: 'Your mobile number changed',
    line: (c) => `Your mobile number was changed to ${c.phoneMasked} in the SoftdigitIMS app on ${c.deviceName} (${c.when}).`,
  },
  removed: {
    title: 'Your mobile number changed',
    line: (c) => `Your mobile number ${c.phoneMasked} was removed from your account in the SoftdigitIMS app on ${c.deviceName} (${c.when}). It can no longer be used to sign in.`,
  },
};
const phoneChangeLine = (c: PhoneChangeEmail) => PHONE_CHANGE[c.kind].line(c);

export function phoneChangeSubject(c: PhoneChangeEmail): string {
  return `${PHONE_CHANGE[c.kind].title} - SoftdigitIMS`;
}

export function phoneChangeText(c: PhoneChangeEmail): string {
  return [
    `Hello ${c.userName},`,
    '',
    phoneChangeLine(c),
    '',
    'If this was you, there is nothing to do.',
    'If not, change your password and sign out the other devices in Settings › Sessions on the website.',
  ].join('\n');
}

export function phoneChangeHtml(c: PhoneChangeEmail): string {
  return wrapBusinessEmailHtml({
    kind: 'security',
    title: PHONE_CHANGE[c.kind].title,
    subtitle: c.phoneMasked,
    bodyHtml: `
      <p style="margin:0 0 12px;">Hello ${escapeHtml(c.userName)},</p>
      <p style="margin:0 0 12px;">${escapeHtml(phoneChangeLine(c))}</p>
      <p style="margin:0 0 12px;">If this was you, there is nothing to do.</p>
      <p style="margin:0;color:#64748b;">If not, change your password and sign out the other devices in Settings › Sessions on the website.</p>`,
  });
}

export type PhoneShareEmail = { userName: string; kind: 'approved' | 'rejected' | 'holder'; phoneMasked: string };

const SHARE = {
  approved: {
    title: 'Your mobile number is approved',
    line: (phone: string) => `SoftdigitIMS approved using ${phone} on your account too. Add it again to finish: we will send it a code.`,
  },
  rejected: {
    title: 'Your mobile number was not approved',
    line: (phone: string) => `SoftdigitIMS did not approve using ${phone} on your account. Use a different number.`,
  },
  holder: {
    title: 'Your number is approved for a second account',
    line: (phone: string) => `SoftdigitIMS approved your mobile number ${phone} for one more account. Signing in with the number still opens your account.`,
  },
} as const;

export function phoneShareSubject(c: PhoneShareEmail): string {
  return `${SHARE[c.kind].title} - SoftdigitIMS`;
}

export function phoneShareText(c: PhoneShareEmail): string {
  return [`Hello ${c.userName},`, '', SHARE[c.kind].line(c.phoneMasked), '', 'If you did not expect this, contact SoftdigitIMS support.'].join('\n');
}

export function phoneShareHtml(c: PhoneShareEmail): string {
  return wrapBusinessEmailHtml({
    kind: 'security',
    title: SHARE[c.kind].title,
    subtitle: c.phoneMasked,
    bodyHtml: `
      <p style="margin:0 0 12px;">Hello ${escapeHtml(c.userName)},</p>
      <p style="margin:0 0 12px;">${escapeHtml(SHARE[c.kind].line(c.phoneMasked))}</p>
      <p style="margin:0;color:#64748b;">If you did not expect this, contact SoftdigitIMS support.</p>`,
  });
}

/** The code emailed to a platform admin to confirm a money or account change in the Control Center (release 13). */
export type PlatformStepUpCodeEmail = { userName: string; code: string; expiresMinutes: number };

export function platformStepUpCodeSubject(): string {
  return 'Your Control Center confirmation code - SoftdigitIMS';
}

export function platformStepUpCodeText(c: PlatformStepUpCodeEmail): string {
  return [
    `Hello ${c.userName},`,
    '',
    `Your code to confirm a change in the SoftdigitIMS Control Center is ${c.code}.`,
    `It works for ${c.expiresMinutes} minutes, once.`,
    '',
    'If you did not ask for it, someone is signed in to the Control Center as you: change your password and end your sessions now.',
  ].join('\n');
}

export function platformStepUpCodeHtml(c: PlatformStepUpCodeEmail): string {
  return wrapBusinessEmailHtml({
    kind: 'security',
    title: 'Confirm it’s you',
    subtitle: 'Control Center',
    bodyHtml: `
      <p style="margin:0 0 12px;">Hello ${escapeHtml(c.userName)},</p>
      <p style="margin:0 0 12px;">Your code to confirm a change in the SoftdigitIMS Control Center is:</p>
      <p style="margin:0 0 12px;font-size:28px;font-weight:700;letter-spacing:6px;">${escapeHtml(c.code)}</p>
      <p style="margin:0 0 12px;">It works for ${c.expiresMinutes} minutes, once.</p>
      <p style="margin:0;color:#64748b;">If you did not ask for it, someone is signed in to the Control Center as you: change your password and end your sessions now.</p>`,
  });
}
