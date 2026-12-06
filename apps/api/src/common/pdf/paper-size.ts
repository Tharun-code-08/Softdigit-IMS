import type { PrismaClient } from '@prisma/client';

/**
 * Paper size of invoice PDFs (tax invoices, debit and credit notes): the top half of an A4 sheet
 * (210 × 148.5 mm, the same as A5 on its side) or the full A4 page.
 */
export type PaperSize = 'HALF_A4' | 'A4';

/** Company setting: the paper invoice PDFs are laid out for ("HALF_A4" / "A4"). */
export const INVOICE_PAPER_SIZE_KEY = 'documents.invoicePaperSize';

/** Invoices print on half an A4 sheet unless the company switches to full A4. */
export const DEFAULT_INVOICE_PAPER: PaperSize = 'HALF_A4';

/** A paper size from a setting or a query string ("half-a4", "HALF_A4", "a5", "a4"); null when it is none. */
export function parsePaperSize(value: unknown): PaperSize | null {
  if (typeof value !== 'string') return null;
  const key = value.trim().toUpperCase().replace(/[-\s]/g, '_');
  if (key === 'A4' || key === 'FULL_A4') return 'A4';
  if (key === 'HALF_A4' || key === 'A5') return 'HALF_A4';
  return null;
}

type SettingsReader = Pick<PrismaClient, 'companySetting'>;

/** The paper this company's invoice PDFs are laid out for. */
export async function companyInvoicePaperSize(prisma: SettingsReader, companyId: string | null | undefined): Promise<PaperSize> {
  if (!companyId) return DEFAULT_INVOICE_PAPER;
  const row = await prisma.companySetting.findUnique({
    where: { companyId_key: { companyId, key: INVOICE_PAPER_SIZE_KEY } },
    select: { value: true },
  });
  return parsePaperSize(row?.value) ?? DEFAULT_INVOICE_PAPER;
}

/** Page size and margins Chrome prints each paper at (the margins repeat on every page). */
export const PAPER_PDF_OPTIONS: Record<PaperSize, { width: string; height: string; margin: { top: string; right: string; bottom: string; left: string } } | null> = {
  // Full A4 keeps the templates' own A4 page and padding.
  A4: null,
  HALF_A4: { width: '210mm', height: '148.5mm', margin: { top: '6mm', right: '8mm', bottom: '6mm', left: '8mm' } },
};

/**
 * The house layout tightened to fit half an A4 sheet: a slim banner, smaller type and cells, no
 * filler rows. The page margins come from the PDF options, so the body loses its own padding.
 * A long bill carries on to a second half sheet.
 */
const HALF_A4_CSS = `
    @page { size: 210mm 148.5mm; margin: 6mm 8mm; }
    body { padding: 0 !important; font-size: 7.6pt; }
    .design-header { margin: 0 0 3px; font-size: 7pt; }
    .banner { min-height: 0; padding: 4px 10px; gap: 10px; }
    .banner .mark { width: 30px; height: 30px; border-radius: 6px; font-size: 10pt; }
    .banner .mark svg { width: 26px; height: 26px; }
    .banner .title { font-size: 14pt; }
    .co-name { font-size: 11.5pt; margin: 4px 0 3px; }
    .co-details { margin-bottom: 4px; }
    .co-details td { padding: 1.5px 5px; font-size: 7pt; }
    .party-heading { font-size: 9pt; margin: 2px 0 3px; }
    .info { margin-bottom: 5px; }
    .info .rows td { padding: 1.5px 5px; font-size: 7.2pt; }
    .items th { font-size: 6.8pt; padding: 2px 4px; }
    .items td { font-size: 7.2pt; padding: 1.5px 4px; }
    .items tr.pad { display: none; }
    .items .sub { font-size: 6.2pt; margin-top: 1px; }
    .bottom .comments { padding: 3px 6px; font-size: 7.2pt; min-height: 0; }
    .bottom .comments .label { margin-bottom: 2px; }
    .bottom .comments .body { font-size: 7pt; line-height: 1.3; }
    .bottom .comments .body p { margin: 0 0 2px; }
    .bottom .terms { padding: 3px 6px; font-size: 7pt; }
    .bottom .tk, .bottom .tv { font-size: 7.2pt; padding: 3px 6px; }
    .bottom .tk.grand, .bottom .tv.grand { font-size: 8.5pt; }
    .sign { margin-top: 6px; gap: 8px; }
    .sign .seal { max-height: 34px; max-width: 34px; }
    .sign .box { font-size: 7pt; }
    .sign .box img { max-height: 26px; max-width: 110px; margin-bottom: 2px; }
    .sign .line { min-width: 120px; padding-top: 2px; }
    .credit { margin-top: 5px; font-size: 6.5pt; }
    .einvoice { gap: 8px; margin: 0 0 5px; }
    .einvoice .details { padding: 3px 6px; font-size: 7pt; line-height: 1.35; }
    .einvoice .irn { font-size: 6.5pt; }
    .einvoice img { width: 62px; height: 62px; padding: 2px; }
    .shipment { margin: -2px 0 5px; }
    .shipment td { padding: 2px 5px; font-size: 7pt; }
    .shipment .k { font-size: 6pt; margin-bottom: 1px; }
    .certify { margin-top: 5px; font-size: 6.8pt; line-height: 1.35; }
    .certify p { margin: 0 0 2px; }
    tr, .bottom, .sign { break-inside: avoid; }
`;

/** The document's HTML laid out for its paper (full A4 is unchanged). */
export function htmlForPaper(html: string, paper: PaperSize): string {
  if (paper !== 'HALF_A4') return html;
  const style = `<style data-paper="half-a4">${HALF_A4_CSS}</style>`;
  return html.includes('</head>') ? html.replace('</head>', `${style}</head>`) : `${style}${html}`;
}
