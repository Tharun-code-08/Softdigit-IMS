import { escapeHtml } from '../escape-html';
import { EMAIL_BRAND, EMAIL_COLORS, EMAIL_FONT, emailLogoUrl } from './brand';

/**
 * The kind of an email decides its header, its footer and whether a person may turn it off.
 * - security: codes and account-safety notices. Always sent.
 * - account: welcome, invitations, role changes, workspace notices. Always sent.
 * - billing: trial, subscription, receipts, failed payments. Always sent.
 * - tips: product tips and onboarding. Carries an unsubscribe link.
 * - marketing: news and offers written in the Control Center, sent only to people who asked for them. Carries an
 *   unsubscribe link and the sender's postal address.
 * - workspace: documents a business sends to its customers and suppliers, as that business.
 * - internal: alerts for the platform's own team.
 */
export type EmailKind = 'security' | 'account' | 'billing' | 'tips' | 'marketing' | 'workspace' | 'internal';

export type EmailLayoutOptions = {
  kind: EmailKind;
  /** The heading inside the email. */
  title: string;
  /** A short line under the heading. */
  subtitle?: string;
  /** Shown by most inboxes next to the subject; hidden in the email itself. */
  preheader?: string;
  /** Trusted HTML built with the design components (values already escaped). */
  bodyHtml: string;
  /** For workspace mail: the business sending it. Shown in the header and footer instead of the SoftdigitIMS logo. */
  workspaceName?: string;
  /** For tips and marketing: the unsubscribe address. */
  unsubscribeUrl?: string;
  /** An extra line at the top of the footer (an address, a registration number). */
  footerNote?: string;
};

const C = EMAIL_COLORS;

/** Marks the end of the body inside the card, so a later step can add a block there (not after the footer). */
export const EMAIL_BODY_START = '<!--em-body-start-->';
export const EMAIL_BODY_END = '<!--em-body-end-->';

function footerLines(o: EmailLayoutOptions): string[] {
  const support = `<a href="mailto:${EMAIL_BRAND.supportEmail}" style="color:${C.brand};text-decoration:none;" class="em-link">${EMAIL_BRAND.supportEmail}</a>`;
  const product = EMAIL_BRAND.productName;
  switch (o.kind) {
    case 'security':
      return [
        `You are receiving this because it concerns the security of your ${product} account.`,
        `If this wasn't you, reset your password straight away and tell us at ${support}.`,
      ];
    case 'tips': {
      const unsubscribe = o.unsubscribeUrl
        ? ` <a href="${escapeHtml(o.unsubscribeUrl)}" style="color:${C.muted};text-decoration:underline;">Unsubscribe from tips</a>.`
        : '';
      return [`You get these tips because you use ${product}.${unsubscribe}`, `Questions? Reply to this email or write to ${support}.`];
    }
    case 'marketing': {
      const unsubscribe = o.unsubscribeUrl
        ? ` <a href="${escapeHtml(o.unsubscribeUrl)}" style="color:${C.muted};text-decoration:underline;">Unsubscribe</a>.`
        : '';
      return [
        `You get news and offers from ${product} because you asked for them.${unsubscribe}`,
        `Security, account and billing emails still reach you. Questions? Write to ${support}.`,
      ];
    }
    case 'workspace': {
      const name = escapeHtml(o.workspaceName?.trim() || 'this business');
      return [`Sent by ${name} using ${product}. Reply to this email to reach ${name}.`];
    }
    case 'internal':
      return [`Platform alert from ${product}.`];
    case 'account':
    case 'billing':
    default:
      return [`Questions? Reply to this email or write to ${support}.`];
  }
}

function header(o: EmailLayoutOptions): string {
  if (o.kind === 'workspace' && o.workspaceName?.trim()) {
    return `<p style="margin:0;font-size:18px;font-weight:700;color:${C.text};" class="em-title">${escapeHtml(o.workspaceName.trim())}</p>`;
  }
  // The logo has dark lettering, so it sits on its own white tile that stays white in dark mode.
  const img = `<img src="${escapeHtml(emailLogoUrl())}" width="${EMAIL_BRAND.logoWidthPx}" height="${EMAIL_BRAND.logoHeightPx}" alt="${EMAIL_BRAND.productName}" style="display:block;border:0;outline:none;text-decoration:none;height:auto;max-width:${EMAIL_BRAND.logoWidthPx}px;" />`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:#FFFFFF;border-radius:8px;padding:6px 8px;" class="em-logo">${img}</td></tr></table>`;
}

/** The one layout every SoftdigitIMS email uses: logo or business name, heading, body, footer for its kind. */
export function renderEmailLayout(o: EmailLayoutOptions): string {
  const title = escapeHtml(o.title);
  const subtitle = o.subtitle
    ? `<p style="margin:6px 0 0;font-size:15px;line-height:1.5;color:${C.muted};" class="em-muted">${escapeHtml(o.subtitle)}</p>`
    : '';
  const preheader = o.preheader
    ? `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${escapeHtml(o.preheader)}${'&#8204;&nbsp;'.repeat(40)}</div>`
    : '';
  const note = o.footerNote
    ? `<p style="margin:0 0 8px;font-size:12px;line-height:1.5;color:${C.muted};" class="em-muted">${escapeHtml(o.footerNote)}</p>`
    : '';
  const lines = footerLines(o)
    .map((line) => `<p style="margin:0 0 8px;font-size:12px;line-height:1.5;color:${C.muted};" class="em-muted">${line}</p>`)
    .join('');
  const year = new Date().getFullYear();

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="light dark" />
<meta name="supported-color-schemes" content="light dark" />
<title>${title}</title>
<style>
  @media (prefers-color-scheme: dark) {
    .em-page { background:#0F172A !important; }
    .em-card { background:#1E293B !important; }
    .em-title { color:#F8FAFC !important; }
    .em-text { color:#CBD5E1 !important; }
    .em-muted { color:#94A3B8 !important; }
    .em-panel { background:#0F172A !important; border-color:#334155 !important; }
    .em-footer { border-color:#334155 !important; }
    .em-logo { background:#FFFFFF !important; }
    .em-link { color:#A5B4FC !important; }
  }
  @media only screen and (max-width:620px) {
    .em-pad { padding-left:20px !important; padding-right:20px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:${C.page};font-family:${EMAIL_FONT};-webkit-text-size-adjust:100%;" class="em-page">
${preheader}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page};" class="em-page">
  <tr>
    <td align="center" style="padding:28px 12px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:${C.card};border-radius:12px;overflow:hidden;border:1px solid ${C.border};" class="em-card">
        <tr><td style="height:4px;line-height:4px;font-size:0;background:${C.brand};">&nbsp;</td></tr>
        <tr>
          <td style="padding:24px 32px 8px;background:${C.card};" class="em-pad em-card">${header(o)}</td>
        </tr>
        <tr>
          <td style="padding:16px 32px 0;" class="em-pad">
            <h1 style="margin:0;font-size:22px;line-height:1.3;font-weight:700;color:${C.text};" class="em-title">${title}</h1>
            ${subtitle}
          </td>
        </tr>
        <tr>
          <td style="padding:20px 32px 28px;font-size:15px;line-height:1.6;color:${C.body};" class="em-pad em-text">
            ${EMAIL_BODY_START}${o.bodyHtml}${EMAIL_BODY_END}
          </td>
        </tr>
        <tr>
          <td style="padding:20px 32px 24px;border-top:1px solid ${C.border};" class="em-pad em-footer">
            ${note}${lines}
            <p style="margin:0;font-size:11px;line-height:1.5;color:${C.faint};" class="em-muted">&copy; ${year} ${EMAIL_BRAND.legalName}</p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

/** The plain-text counterpart of the footer, for the text part of the same email. */
export function emailTextFooter(o: Pick<EmailLayoutOptions, 'kind' | 'workspaceName' | 'unsubscribeUrl'>): string {
  const product = EMAIL_BRAND.productName;
  const support = EMAIL_BRAND.supportEmail;
  const lines: string[] = ['', '--'];
  switch (o.kind) {
    case 'security':
      lines.push(`This concerns the security of your ${product} account. If this wasn't you, reset your password straight away and tell us at ${support}.`);
      break;
    case 'tips':
      lines.push(`You get these tips because you use ${product}.${o.unsubscribeUrl ? ` Unsubscribe: ${o.unsubscribeUrl}` : ''}`);
      lines.push(`Questions? Reply to this email or write to ${support}.`);
      break;
    case 'marketing':
      lines.push(`You get news and offers from ${product} because you asked for them.${o.unsubscribeUrl ? ` Unsubscribe: ${o.unsubscribeUrl}` : ''}`);
      lines.push(`Security, account and billing emails still reach you. Questions? Write to ${support}.`);
      break;
    case 'workspace': {
      const name = o.workspaceName?.trim() || 'this business';
      lines.push(`Sent by ${name} using ${product}. Reply to this email to reach ${name}.`);
      break;
    }
    case 'internal':
      lines.push(`Platform alert from ${product}.`);
      break;
    default:
      lines.push(`Questions? Reply to this email or write to ${support}.`);
  }
  lines.push(`(c) ${new Date().getFullYear()} ${EMAIL_BRAND.legalName}`);
  return lines.join('\n');
}
