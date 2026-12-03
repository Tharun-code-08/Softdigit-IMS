import { wrapBusinessEmailHtml } from './email-layout.template';
import { escapeHtml } from './escape-html';
import { isFullHtmlDocument, sanitizeEmailHtml } from './sanitize-email-html';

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

/**
 * Wrap a body in the standard email layout. Bodies are sanitised first
 * (tenant-authored HTML); a full document is reduced to its sanitised `<body>`
 * content and re-wrapped rather than sent as-is. Only code-owned HTML may set
 * `trusted` to skip both steps.
 */
export function finalizeEmailHtml(
  bodyHtml: string,
  title: string,
  companyName: string,
  options: { trusted?: boolean } = {},
): string {
  if (options.trusted && isFullHtmlDocument(bodyHtml)) {
    return bodyHtml;
  }
  return wrapBusinessEmailHtml({
    title,
    subtitle: companyName || undefined,
    bodyHtml: options.trusted ? bodyHtml : sanitizeEmailHtml(bodyHtml),
  });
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
}) {
  const subjectSource = args.overrides?.subject?.trim() || args.subject;
  const textSource = args.overrides?.bodyText?.trim() || args.text;
  const htmlOverride = args.overrides?.bodyHtml?.trim();
  const htmlSource = htmlOverride || args.html;
  const layoutTitle =
    args.layoutTitle ??
    (args.templateId ? TEMPLATE_TITLES[args.templateId] : undefined) ??
    'Notification';
  const companyName = String(args.context.company_name ?? '');
  const renderedHtml = renderTemplateString(htmlSource, args.context, { html: true });
  const renderedText = renderTemplateString(textSource, args.context);
  // Overrides are tenant-authored (stored settings or preview input): sanitise
  // after placeholder substitution so substituted URLs are scheme-checked too.
  // The code-supplied default (`args.html`) is trusted.
  const html = finalizeEmailHtml(renderedHtml, layoutTitle, companyName, { trusted: !htmlOverride });
  return {
    subject: renderTemplateString(subjectSource, args.context),
    text: renderedText || stripHtmlToText(html),
    html,
  };
}
