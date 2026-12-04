import { emailCode, emailGreeting, emailParagraphHtml, emailStrong, emailParagraph } from './design/components';
import { emailTextFooter, renderEmailLayout } from './design/layout';

export type SenderVerificationOtpContent = {
  displayName: string;
  email: string;
  otpCode: string;
  expiresMinutes: number;
  companyName: string;
};

export function senderVerificationOtpSubject(companyName: string): string {
  return `Confirm your sender address for ${companyName} – SoftdigitIMS`;
}

export function senderVerificationOtpText(content: SenderVerificationOtpContent): string {
  return [
    `Hello${content.displayName ? ` ${content.displayName}` : ''},`,
    '',
    `Use this code to confirm ${content.email} as a sender address for ${content.companyName} on SoftdigitIMS:`,
    '',
    content.otpCode,
    '',
    `It expires in ${content.expiresMinutes} minutes. Never share this code with anyone.`,
    '',
    'If you did not ask for this, you can ignore this email.',
    emailTextFooter({ kind: 'account' }),
  ].join('\n');
}

export function senderVerificationOtpHtml(content: SenderVerificationOtpContent): string {
  return renderEmailLayout({
    kind: 'account',
    title: 'Confirm your sender address',
    preheader: `Your code to confirm ${content.email} expires in ${content.expiresMinutes} minutes.`,
    bodyHtml: [
      emailGreeting(content.displayName),
      emailParagraphHtml(
        `Use this code to confirm ${emailStrong(content.email)} as a sender address for ${emailStrong(content.companyName)}.`,
      ),
      emailCode(content.otpCode, content.expiresMinutes),
      emailParagraph('If you did not ask for this, you can ignore this email.'),
    ].join(''),
  });
}
