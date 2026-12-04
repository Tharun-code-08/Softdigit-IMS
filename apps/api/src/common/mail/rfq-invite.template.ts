import { emailButton, emailDetails, emailGreeting, emailLinkFallback, emailParagraph } from './design/components';
import { emailTextFooter, renderEmailLayout } from './design/layout';

export type RfqInviteEmailContent = {
  supplierName: string;
  rfqNumber: string;
  rfqTitle: string;
  deadline?: string | null;
  portalUrl: string;
  accessCode: string;
  /** The business asking for quotes. Heads the email and signs it. */
  companyName?: string | null;
};

export function rfqInviteSubject(content: RfqInviteEmailContent): string {
  const from = content.companyName?.trim() ? ` from ${content.companyName.trim()}` : '';
  return `Request for quotation ${content.rfqNumber}${from} – ${content.rfqTitle}`;
}

export function rfqInviteText(content: RfqInviteEmailContent): string {
  const company = content.companyName?.trim();
  const lines = [
    `Hello ${content.supplierName},`,
    '',
    `${company ?? 'We'} ${company ? 'invites' : 'invite'} you to quote for:`,
    `  ${content.rfqNumber} – ${content.rfqTitle}`,
  ];
  if (content.deadline) {
    lines.push(`  Reply by: ${content.deadline}`);
  }
  lines.push(
    '',
    'Open the supplier portal to confirm who you are and send your quotation:',
    content.portalUrl,
    '',
    `RFQ reference: ${content.accessCode}`,
    '',
    'Thank you,',
    company ?? '',
    emailTextFooter({ kind: 'workspace', workspaceName: company ?? undefined }),
  );
  return lines.join('\n');
}

export function rfqInviteHtml(content: RfqInviteEmailContent): string {
  const company = content.companyName?.trim() || undefined;
  return renderEmailLayout({
    kind: 'workspace',
    workspaceName: company,
    title: 'Request for quotation',
    subtitle: `${content.rfqNumber} – ${content.rfqTitle}`,
    preheader: content.deadline ? `Please send your quotation by ${content.deadline}.` : 'Please send your quotation through the supplier portal.',
    bodyHtml: [
      emailGreeting(content.supplierName),
      emailParagraph(`${company ?? 'We'} ${company ? 'invites' : 'invite'} you to review this request and send your quotation through the secure supplier portal.`),
      emailDetails([
        ['RFQ', content.rfqNumber],
        ['Title', content.rfqTitle],
        ['Reply by', content.deadline],
        ['Reference', content.accessCode],
      ]),
      emailButton({ label: 'Open supplier portal', url: content.portalUrl }),
      emailLinkFallback(content.portalUrl),
    ].join(''),
  });
}
