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

/** Sent after a mobile number signs in on a phone the account did not remember. */
export type NewPhoneSignInEmail = { userName: string; deviceName: string; when: string; via?: 'phone' | 'google' };

/** How the person signed in: their number (A5) or their Google account (A8). */
const usedBy = (c: NewPhoneSignInEmail) => (c.via === 'google' ? 'Your Google account' : 'Your mobile number');

export function newPhoneSignInSubject(): string {
  return 'New sign-in to your SoftdigitIMS account';
}

export function newPhoneSignInText(c: NewPhoneSignInEmail): string {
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

/** The account's mobile number changed, was removed, or moved to another account (mobile roadmap A11). */
export type PhoneChangeEmail = { userName: string; kind: 'changed' | 'removed' | 'moved-away'; phoneMasked: string; deviceName: string; when: string };

const phoneChangeLine = (c: PhoneChangeEmail) =>
  c.kind === 'changed'
    ? `Your mobile number was changed to ${c.phoneMasked} in the SoftdigitIMS app on ${c.deviceName} (${c.when}).`
    : c.kind === 'removed'
      ? `Your mobile number ${c.phoneMasked} was removed from your account in the SoftdigitIMS app on ${c.deviceName} (${c.when}). It can no longer be used to sign in.`
      : `Your mobile number ${c.phoneMasked} was added to another SoftdigitIMS account, which proved it has the number (${c.when}). It is no longer on your account and cannot be used to sign in to it.`;

export function phoneChangeSubject(c: PhoneChangeEmail): string {
  return c.kind === 'moved-away' ? 'Your mobile number moved to another account - SoftdigitIMS' : 'Your mobile number changed - SoftdigitIMS';
}

export function phoneChangeText(c: PhoneChangeEmail): string {
  return [
    `Hello ${c.userName},`,
    '',
    phoneChangeLine(c),
    '',
    c.kind === 'moved-away' ? 'If this number is still yours, sign in with Google or your email and add it again.' : 'If this was you, there is nothing to do.',
    'If not, change your password and sign out the other devices in Settings › Sessions on the website.',
  ].join('\n');
}

export function phoneChangeHtml(c: PhoneChangeEmail): string {
  return wrapBusinessEmailHtml({
    kind: 'security',
    title: c.kind === 'moved-away' ? 'Your number moved to another account' : 'Your mobile number changed',
    subtitle: c.phoneMasked,
    bodyHtml: `
      <p style="margin:0 0 12px;">Hello ${escapeHtml(c.userName)},</p>
      <p style="margin:0 0 12px;">${escapeHtml(phoneChangeLine(c))}</p>
      <p style="margin:0 0 12px;">${c.kind === 'moved-away' ? 'If this number is still yours, sign in with Google or your email and add it again.' : 'If this was you, there is nothing to do.'}</p>
      <p style="margin:0;color:#64748b;">If not, change your password and sign out the other devices in Settings › Sessions on the website.</p>`,
  });
}
