import { emailCallout, emailDetails, emailParagraph } from './design/components';
import { emailTextFooter, renderEmailLayout } from './design/layout';

type BackupEmailParams = {
  companyCode: string | null;
  fileName: string;
  approxSizeKb: number;
};

export function backupDeliverySubject(params: BackupEmailParams) {
  const code = params.companyCode ? ` (${params.companyCode})` : '';
  return `Your data backup${code} – SoftdigitIMS`;
}

export function backupDeliveryText(params: BackupEmailParams) {
  return [
    'Your company backup is attached to this email.',
    params.companyCode ? `Company: ${params.companyCode}` : null,
    `File: ${params.fileName} (about ${params.approxSizeKb} KB)`,
    '',
    'Keep this file somewhere safe: it holds your business data.',
    'If you did not ask for this backup, change your password and check who has access to your workspace.',
    emailTextFooter({ kind: 'security' }),
  ]
    .filter((line) => line !== null)
    .join('\n');
}

/** A backup file holds the whole business's data, so it is sent as a security email. */
export function backupDeliveryHtml(params: BackupEmailParams) {
  return renderEmailLayout({
    kind: 'security',
    title: 'Your data backup is ready',
    preheader: 'Your SoftdigitIMS company backup is attached.',
    bodyHtml: [
      emailParagraph('Your company backup is attached to this email.'),
      emailDetails([
        ['Company', params.companyCode],
        ['File', params.fileName],
        ['Size', `About ${params.approxSizeKb} KB`],
      ]),
      emailParagraph('Keep this file somewhere safe: it holds your business data.'),
      emailCallout('If you did not ask for this backup, change your password and check who has access to your workspace.', 'warning'),
    ].join(''),
  });
}
