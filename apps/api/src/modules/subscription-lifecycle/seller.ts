/** Who issues the subscription invoices, read from the environment (validated at start by env.validation). */
export type Seller = {
  gstin: string | null;
  stateCode: string | null;
  legalName: string;
  address: string;
  sacCode: string;
  numbering: 'legacy' | 'fy';
};

export const SELLER_TRADING_NAME = 'Softdigit Consulting';

export function sellerDetails(env: NodeJS.ProcessEnv = process.env): Seller {
  const text = (value: string | undefined) => value?.trim() || null;
  return {
    gstin: text(env.PLATFORM_GSTIN)?.toUpperCase() ?? null,
    stateCode: text(env.PLATFORM_STATE_CODE),
    legalName: text(env.PLATFORM_LEGAL_NAME) ?? SELLER_TRADING_NAME,
    address: text(env.PLATFORM_ADDRESS) ?? 'Bangalore, Karnataka, India',
    sacCode: text(env.SUBSCRIPTION_SAC_CODE) ?? '998431',
    numbering: text(env.SUBSCRIPTION_INVOICE_NUMBERING)?.toLowerCase() === 'fy' ? 'fy' : 'legacy',
  };
}

/** The Indian financial year (April to March, in IST) a date falls in, as "26-27". */
export function financialYearLabel(date: Date): string {
  const ist = new Date(date.getTime() + 5.5 * 3_600_000);
  const startYear = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  const yy = (n: number) => String(n % 100).padStart(2, '0');
  return `${yy(startYear)}-${yy(startYear + 1)}`;
}

export type InvoiceKind = 'INVOICE' | 'CREDIT_NOTE';

/**
 * The counter prefix and printed number of the next invoice or credit note. legacy: SINV-YYYYMM-NNNNN (SCN- for a
 * credit note). fy: SDI/26-27/000123 (SCN/26-27/000123): one series per financial year, 16 characters at most.
 */
export function invoiceNumberParts(kind: InvoiceKind, issuedAt: Date, numbering: Seller['numbering']): { prefix: string; pad: number } {
  const code = kind === 'CREDIT_NOTE' ? 'SCN' : numbering === 'fy' ? 'SDI' : 'SINV';
  if (numbering === 'fy') return { prefix: `${code}/${financialYearLabel(issuedAt)}/`, pad: 6 };
  const y = issuedAt.getFullYear();
  const m = String(issuedAt.getMonth() + 1).padStart(2, '0');
  return { prefix: `${code}-${y}${m}-`, pad: 5 };
}
