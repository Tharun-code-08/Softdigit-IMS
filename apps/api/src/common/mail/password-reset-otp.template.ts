import { emailCode, emailGreeting, emailParagraph } from './design/components';
import { emailTextFooter, renderEmailLayout } from './design/layout';

export type PasswordResetOtpEmailContent = {
  userName: string;
  email: string;
  otpCode: string;
  expiresMinutes: number;
};

export function passwordResetOtpSubject(): string {
  return 'Your password reset code – SoftdigitIMS';
}

export function passwordResetOtpText(content: PasswordResetOtpEmailContent): string {
  return [
    `Hello ${content.userName},`,
    '',
    'We received a request to reset your SoftdigitIMS password.',
    '',
    `Your reset code is: ${content.otpCode}`,
    '',
    `It expires in ${content.expiresMinutes} minutes and works once. Asking for a new code stops this one working.`,
    'Never share this code with anyone. SoftdigitIMS staff will never ask for it.',
    '',
    `Sent to ${content.email}. If you did not ask to reset your password, you can ignore this email: your password stays the same.`,
    emailTextFooter({ kind: 'security' }),
  ].join('\n');
}

export function passwordResetOtpHtml(content: PasswordResetOtpEmailContent): string {
  return renderEmailLayout({
    kind: 'security',
    title: 'Reset your password',
    subtitle: 'Use this code to continue',
    preheader: `Your password reset code expires in ${content.expiresMinutes} minutes.`,
    bodyHtml: [
      emailGreeting(content.userName),
      emailParagraph('Enter this code on the reset password page to choose a new password.'),
      emailCode(content.otpCode, content.expiresMinutes),
      emailParagraph(`Sent to ${content.email}. If you did not ask to reset your password, you can ignore this email: your password stays the same.`),
    ].join(''),
  });
}
