import { renderEmailLayout, type EmailKind } from './design/layout';

export type BusinessEmailLayoutContent = {
  title: string;
  subtitle?: string;
  bodyHtml: string;
  /** Decides the footer (and, for workspace mail, the header). Defaults to account. */
  kind?: EmailKind;
  /** For workspace mail: the business sending it. */
  workspaceName?: string;
  /** For tips: the one-click unsubscribe address. */
  unsubscribeUrl?: string;
  preheader?: string;
  /** Optional extra line in the footer (e.g. a legal/address line). */
  footerNote?: string;
};

/**
 * Kept for the templates written before the design system: every email now uses the one
 * SoftdigitIMS layout (`design/layout.ts`). New templates call `renderEmailLayout` directly.
 */
export function wrapBusinessEmailHtml(content: BusinessEmailLayoutContent): string {
  return renderEmailLayout({
    kind: content.kind ?? 'account',
    title: content.title,
    subtitle: content.subtitle,
    bodyHtml: content.bodyHtml,
    workspaceName: content.workspaceName,
    unsubscribeUrl: content.unsubscribeUrl,
    preheader: content.preheader,
    footerNote: content.footerNote,
  });
}
