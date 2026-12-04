import { emailButton, emailDetails, emailGreeting, emailLinkFallback, emailParagraph, emailParagraphHtml, emailStrong } from './design/components';
import { emailTextFooter, renderEmailLayout } from './design/layout';

export type UserInviteEmailContent = {
  inviteUrl: string;
  companyName: string;
  inviteeEmail: string;
  inviteeName?: string;
  inviterName: string;
  roleName: string;
  shopName?: string | null;
  expiresHours: number;
};

export function userInviteSubject(companyName: string): string {
  return `You're invited to ${companyName} on SoftdigitIMS`;
}

export function userInviteText(content: UserInviteEmailContent): string {
  return [
    `Hello${content.inviteeName ? ` ${content.inviteeName}` : ''},`,
    '',
    `${content.inviterName} invited you to join ${content.companyName} on SoftdigitIMS.`,
    `Role: ${content.roleName}${content.shopName ? ` · ${content.shopName}` : ''}`,
    '',
    `Accept your invitation: ${content.inviteUrl}`,
    '',
    `This link expires in ${content.expiresHours} hours.`,
    '',
    'If you were not expecting this, you can ignore the email.',
    emailTextFooter({ kind: 'account' }),
  ].join('\n');
}

export function userInviteHtml(content: UserInviteEmailContent): string {
  return renderEmailLayout({
    kind: 'account',
    title: "You're invited",
    subtitle: content.companyName,
    preheader: `${content.inviterName} invited you to join ${content.companyName} on SoftdigitIMS.`,
    bodyHtml: [
      emailGreeting(content.inviteeName),
      emailParagraphHtml(
        `${emailStrong(content.inviterName)} invited you to join ${emailStrong(content.companyName)} on SoftdigitIMS.`,
      ),
      emailDetails([
        ['Role', content.roleName],
        ['Shop', content.shopName],
        ['Email', content.inviteeEmail],
      ]),
      emailButton({ label: 'Accept invitation', url: content.inviteUrl }),
      emailParagraph(`The link expires in ${content.expiresHours} hours.`),
      emailLinkFallback(content.inviteUrl),
      emailParagraph("If you weren't expecting this invitation, you can ignore this email."),
    ].join(''),
  });
}
