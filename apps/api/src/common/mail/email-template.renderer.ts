import { EMAIL_BODY_END, emailTextFooter } from './design/layout';
import { EMAIL_COLORS } from './design/brand';
import { wrapBusinessEmailHtml } from './email-layout.template';
import { escapeHtml } from './escape-html';

export type TemplateContext = Record<string, string | number | null | undefined>;

const TEMPLATE_TITLES: Record<string, string> = {
  rfq_invite: 'Request for Quotation',
  purchase_order_supplier: 'Purchase Order',
  sales_quotation_customer: 'Sales Quotation',
  supplier_return_notice: 'Goods Return',
  invoice_created: 'Invoice',
  payment_received: 'Payment Received',
  payment_reminder: 'Payment Reminder',
  user_invite: 'User Invitation',
  goods_receipt_posted: 'Goods Receipt Posted',
  sales_order_customer: 'Sales Order',
  supplier_bill_issued: 'Supplier Bill',
  supplier_payment_recorded: 'Payment Made',
  goods_receipt_supplier: 'Goods Receipt',
  credit_note_customer: 'Credit Note',
  customer_statement: 'Statement of Account',
  supplier_statement: 'Statement of Account',
  payment_overdue_reminder: 'Payment Overdue',
};

export function renderTemplateString(
  template: string,
  context: TemplateContext,
  options: { html?: boolean } = {},
): string {
  return template.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_match, key: string) => {
    const value = context[key.toLowerCase()] ?? context[key];
    if (value == null || value === '') return '';
    // Values are customer/supplier data; never let them inject markup.
    return options.html ? escapeHtml(value) : String(value);
  });
}

export function finalizeEmailHtml(bodyHtml: string, title: string, companyName: string): string {
  if (/^\s*<!doctype/i.test(bodyHtml) || /^\s*<html/i.test(bodyHtml)) {
    return bodyHtml;
  }
  // Editable workspace templates go to the business's own customers and suppliers: the business is the
  // sender, so its name heads the email and the footer points replies to it, not to SoftdigitIMS.
  return wrapBusinessEmailHtml({
    kind: 'workspace',
    workspaceName: companyName || undefined,
    title,
    bodyHtml,
  });
}

function signatureBlock(signature: string): string {
  const lines = escapeHtml(signature).replace(/\r?\n/g, '<br>');
  return (
    `<p style="margin:24px 0 0;padding-top:12px;border-top:1px solid ${EMAIL_COLORS.border};font-size:14px;line-height:1.5;color:${EMAIL_COLORS.muted};">${lines}</p>`
  );
}

function putSignatureInHtml(html: string, signature: string): string {
  const block = signatureBlock(signature);
  if (html.includes(EMAIL_BODY_END)) return html.replace(EMAIL_BODY_END, `${block}${EMAIL_BODY_END}`);
  if (/<\/body>/i.test(html)) return html.replace(/<\/body>/i, `${block}</body>`);
  return `${html}${block}`;
}

/** The plain-text copy: the signature after the message and before the footer rule. */
function putSignatureInText(text: string, signature: string): string {
  const rule = text.indexOf('\n--\n');
  if (rule < 0) return `${text.replace(/\s*$/, '')}\n\n${signature}`;
  return `${text.slice(0, rule).replace(/\s*$/, '')}\n\n${signature}${text.slice(rule)}`;
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function mergeTemplateContent(args: {
  subject: string;
  text: string;
  html: string;
  overrides?: {
    subject?: string;
    bodyText?: string;
    bodyHtml?: string;
  };
  context: TemplateContext;
  layoutTitle?: string;
  templateId?: string;
  /** Added at the end of the email (not when the template places it with {{signature}}). */
  signature?: string;
}) {
  const subjectSource = args.overrides?.subject?.trim() || args.subject;
  const textSource = args.overrides?.bodyText?.trim() || args.text;
  const htmlSource = args.overrides?.bodyHtml?.trim() || args.html;
  const layoutTitle =
    args.layoutTitle ??
    (args.templateId ? TEMPLATE_TITLES[args.templateId] : undefined) ??
    'Notification';
  const companyName = String(args.context.company_name ?? '');
  const renderedHtml = renderTemplateString(htmlSource, args.context, { html: true });
  const renderedText = renderTemplateString(textSource, args.context);
  const signature = args.signature?.trim();
  const placed = /\{\{\s*signature\s*\}\}/i.test(`${htmlSource}${textSource}`);
  const addSignature = Boolean(signature) && !placed;
  const finalHtml = finalizeEmailHtml(renderedHtml, layoutTitle, companyName);
  const html = addSignature ? putSignatureInHtml(finalHtml, signature as string) : finalHtml;
  const baseText = renderedText || stripHtmlToText(finalHtml);
  const text = addSignature ? putSignatureInText(baseText, signature as string) : baseText;
  // The designed defaults carry their footer already (after a "--" line); a business's own wording gets
  // the workspace footer here.
  const footer = emailTextFooter({ kind: 'workspace', workspaceName: companyName || undefined });
  return {
    subject: renderTemplateString(subjectSource, args.context),
    text: /\n--\n/.test(text) ? text : `${text.replace(/\s*$/, '')}\n${footer}`,
    html,
  };
}
