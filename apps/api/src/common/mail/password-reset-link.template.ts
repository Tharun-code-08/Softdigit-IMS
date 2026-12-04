import { emailButton, emailGreeting, emailLinkFallback, emailParagraph } from './design/components';
import { emailTextFooter, renderEmailLayout } from './design/layout';

export type PasswordResetLinkEmailContent = {
  userName: string;
  email: string;
  resetUrl: string;
  expiresMinutes: number;
};

export function passwordResetLinkSubject(): string {
  return 'Reset your password – SoftdigitIMS';
}

export function passwordResetLinkText(content: PasswordResetLinkEmailContent): string {
  return [
    `Hello ${content.userName},`,
    '',
    'We received a request to reset your SoftdigitIMS password.',
    '',
    'Open this link to choose a new password:',
    content.resetUrl,
    '',
    `It expires in ${content.expiresMinutes} minutes and works once. Asking for a new link stops this one working.`,
    '',
    `Sent to ${content.email}. If you did not ask to reset your password, you can ignore this email: your password stays the same.`,
    emailTextFooter({ kind: 'security' }),
  ].join('\n');
}

export function passwordResetLinkHtml(content: PasswordResetLinkEmailContent): string {
  return renderEmailLayout({
    kind: 'security',
    title: 'Reset your password',
    preheader: `Your password reset link expires in ${content.expiresMinutes} minutes.`,
    bodyHtml: [
      emailGreeting(content.userName),
      emailParagraph('Choose a new password for your SoftdigitIMS account with the button below.'),
      emailButton({ label: 'Reset password', url: content.resetUrl }),
      emailParagraph(`The link expires in ${content.expiresMinutes} minutes and works once. Asking for a new link stops this one working.`),
      emailLinkFallback(content.resetUrl),
      emailParagraph(`Sent to ${content.email}. If you did not ask to reset your password, you can ignore this email: your password stays the same.`),
    ].join(''),
  });
}
