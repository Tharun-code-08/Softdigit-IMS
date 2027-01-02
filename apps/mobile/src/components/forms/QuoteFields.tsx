import type { ReactNode } from 'react';
import { DetailField } from '@/components/DetailField';
import type { FieldOf } from '@/components/forms/field-of';
import { DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { SaleLinesEditor } from '@/components/SaleLinesEditor';
import { Card, Muted, Subtitle } from '@/components/ui';
import type { SaleLineDraft } from '@/lib/documents/sale-lines';
import type { FieldErrors } from '@/lib/errors';
import { formatMoney } from '@/lib/format';

/** What a new quote and the change of one have in common. */
export function QuoteFields({ shopId, rates, quoteDate, validUntil, lines, lineErrors, remarks, children }: {
  shopId: string;
  rates: Record<string, number>;
  quoteDate: FieldOf<string>;
  validUntil: FieldOf<string>;
  lines: FieldOf<SaleLineDraft[]>;
  lineErrors: (index: number) => FieldErrors;
  remarks: FieldOf<string>;
  /** The total, right below the lines. */
  children: ReactNode;
}) {
  return (
    <>
      <DayField label="Quote date" {...quoteDate} />
      <DayField label="Valid until" {...validUntil} isOptional start={quoteDate.value || undefined} />
      <MarkedGroup error={lines.error}>
        <SaleLinesEditor lines={lines.value} onChange={lines.onChange} shopId={shopId || undefined} editable={!lines.disabled} freeLines={false} discounts={false} rates={rates} errors={lineErrors} />
      </MarkedGroup>
      {children}
      <TextField label="Remarks" {...remarks} multiline />
    </>
  );
}

export type QuotePreview = { lines: { lineNo: number; description: string | null; productCode: string | null; quantity: string; unitPrice: string; lineValue: string }[]; totals: { totalValue: string } };

/** What the server has made of the lines of a quote. `isOld`: something was changed since. */
export function QuoteTotals({ preview: { lines, totals }, isOld }: { preview: QuotePreview; isOld: boolean }) {
  return (
    <>
      <Subtitle>Total</Subtitle>
      <Card style={isOld ? { opacity: 0.6 } : undefined}>
        {lines.map(({ lineNo, productCode, description, quantity, unitPrice, lineValue }) => (
          <DetailField key={lineNo} label={`${productCode ?? ''} ${description ?? ''} · ${Number(quantity)} × ${formatMoney(Number(unitPrice))}`} value={formatMoney(Number(lineValue))} />
        ))}
        <DetailField label="Total (before GST)" value={formatMoney(Number(totals.totalValue))} />
        <Muted>{isOld ? 'Updating…' : 'Quotes are before GST.'}</Muted>
      </Card>
    </>
  );
}
