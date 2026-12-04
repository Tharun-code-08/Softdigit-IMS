import { escapeHtml } from '../escape-html';
import { EMAIL_COLORS } from './brand';

/**
 * Building blocks for email bodies. Every function escapes the values it is given, so a
 * customer's name or a supplier's note can never add markup. Use them instead of hand-written HTML.
 */

const C = EMAIL_COLORS;

export function emailParagraph(text: string): string {
  return `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:${C.body};" class="em-text">${escapeHtml(text)}</p>`;
}

/** A paragraph whose parts are already-built HTML (for example one with a bold name in it). */
export function emailParagraphHtml(trustedHtml: string): string {
  return `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:${C.body};" class="em-text">${trustedHtml}</p>`;
}

export function emailStrong(text: string): string {
  return `<strong style="color:${C.text};" class="em-title">${escapeHtml(text)}</strong>`;
}

export function emailGreeting(name: string | null | undefined, salutation: 'Hello' | 'Dear' | 'Hi' = 'Hello'): string {
  const who = name?.trim();
  return emailParagraph(who ? `${salutation} ${who},` : `${salutation},`);
}

export type EmailButton = { label: string; url: string };

/** The main action. Only http(s) and mailto links are accepted. */
export function emailButton(button: EmailButton): string {
  const url = safeUrl(button.url);
  if (!url) return '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 18px;">
  <tr><td style="border-radius:8px;background:${C.brand};">
    <a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 26px;font-size:15px;font-weight:600;line-height:1.2;color:#FFFFFF;text-decoration:none;border-radius:8px;">${escapeHtml(button.label)}</a>
  </td></tr>
</table>`;
}

/** The same link written out, for people whose email app hides buttons. */
export function emailLinkFallback(url: string): string {
  const safe = safeUrl(url);
  if (!safe) return '';
  return `<p style="margin:0 0 14px;font-size:13px;line-height:1.5;color:${C.muted};word-break:break-all;" class="em-muted">If the button doesn't work, copy this link into your browser:<br /><a href="${escapeHtml(safe)}" style="color:${C.brand};" class="em-link">${escapeHtml(safe)}</a></p>`;
}

/** A one-time code: large, spaced, with how long it lasts and a warning not to share it. */
export function emailCode(code: string, expiresMinutes?: number): string {
  const expiry = expiresMinutes ? `It expires in ${escapeHtml(expiresMinutes)} minutes and works once. ` : '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:4px 0 16px;">
  <tr><td align="center" style="padding:18px 12px;background:${C.panel};border:1px solid ${C.border};border-radius:10px;" class="em-panel">
    <span style="font-family:Consolas,'Courier New',monospace;font-size:30px;font-weight:700;letter-spacing:8px;color:${C.text};" class="em-title">${escapeHtml(code)}</span>
  </td></tr>
</table>
<p style="margin:0 0 14px;font-size:13px;line-height:1.5;color:${C.muted};" class="em-muted">${expiry}Never share this code with anyone. ${'SoftdigitIMS'} staff will never ask for it.</p>`;
}

/** Label and value rows, for amounts, dates and devices. Rows with an empty value are left out. */
export function emailDetails(rows: Array<[label: string, value: string | number | null | undefined]>): string {
  const kept = rows.filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== '');
  if (!kept.length) return '';
  const body = kept
    .map(
      ([label, value]) => `<tr>
    <td style="padding:8px 12px;font-size:13px;color:${C.muted};white-space:nowrap;vertical-align:top;" class="em-muted">${escapeHtml(label)}</td>
    <td style="padding:8px 12px;font-size:14px;color:${C.text};font-weight:600;" class="em-title">${escapeHtml(value)}</td>
  </tr>`,
    )
    .join('');
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:4px 0 18px;background:${C.panel};border:1px solid ${C.border};border-radius:10px;" class="em-panel">${body}</table>`;
}

export type EmailTableColumn = { label: string; align?: 'left' | 'right' | 'center' };

/**
 * Line items (products on a quotation, PO or return). `total` adds a bold last row: label and value.
 * Cells are plain values and are escaped here.
 */
export function emailItemsTable(
  columns: EmailTableColumn[],
  rows: Array<Array<string | number | null | undefined>>,
  total?: [label: string, value: string],
): string {
  if (!rows.length) return '';
  const cell = (value: string | number | null | undefined, i: number, tag: 'td' | 'th') => {
    const align = columns[i]?.align ?? 'left';
    const style =
      tag === 'th'
        ? `padding:8px 10px;text-align:${align};font-size:11px;font-weight:600;color:${C.muted};text-transform:uppercase;letter-spacing:0.04em;border-bottom:1px solid ${C.border};`
        : `padding:8px 10px;text-align:${align};font-size:13px;color:${C.body};border-bottom:1px solid ${C.border};vertical-align:top;`;
    return `<${tag} style="${style}" class="${tag === 'th' ? 'em-muted' : 'em-text'}">${escapeHtml(value ?? '')}</${tag}>`;
  };
  const head = `<tr>${columns.map((c, i) => cell(c.label, i, 'th')).join('')}</tr>`;
  const body = rows.map((row) => `<tr>${columns.map((_, i) => cell(row[i], i, 'td')).join('')}</tr>`).join('');
  const foot = total
    ? `<tr><td colspan="${columns.length - 1}" style="padding:10px;text-align:right;font-size:14px;font-weight:600;color:${C.text};" class="em-title">${escapeHtml(total[0])}</td><td style="padding:10px;text-align:right;font-size:15px;font-weight:700;color:${C.text};" class="em-title">${escapeHtml(total[1])}</td></tr>`
    : '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:4px 0 18px;border:1px solid ${C.border};border-radius:10px;border-collapse:separate;overflow:hidden;" class="em-panel">${head}${body}${foot}</table>`;
}

/** Text with line breaks kept (notes and remarks typed by a person). */
export function emailMultiline(text: string): string {
  return `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:${C.body};" class="em-text">${escapeHtml(text).replace(/\r?\n/g, '<br />')}</p>`;
}

export function emailList(items: string[]): string {
  const kept = items.filter((item) => item?.trim());
  if (!kept.length) return '';
  const lis = kept.map((item) => `<li style="margin:0 0 6px;">${escapeHtml(item)}</li>`).join('');
  return `<ul style="margin:0 0 16px;padding-left:20px;font-size:15px;line-height:1.6;color:${C.body};" class="em-text">${lis}</ul>`;
}

/** A highlighted note: info (neutral) or warning (something the reader should act on). */
export function emailCallout(text: string, tone: 'info' | 'warning' = 'info'): string {
  const panel = tone === 'warning' ? C.warningPanel : C.infoPanel;
  const border = tone === 'warning' ? C.warningBorder : C.infoBorder;
  const color = tone === 'warning' ? C.warningText : C.body;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:4px 0 16px;">
  <tr><td style="padding:12px 14px;background:${panel};border:1px solid ${border};border-radius:8px;font-size:14px;line-height:1.5;color:${color};" class="em-panel">${escapeHtml(text)}</td></tr>
</table>`;
}

export function emailDivider(): string {
  return `<hr style="border:none;border-top:1px solid ${C.border};margin:20px 0;" />`;
}

/** Keeps only web and mail links; anything else (javascript:, data:) becomes no link at all. */
export function safeUrl(url: string | null | undefined): string | null {
  const value = url?.trim();
  if (!value) return null;
  return /^(https?:\/\/|mailto:)/i.test(value) ? value : null;
}
