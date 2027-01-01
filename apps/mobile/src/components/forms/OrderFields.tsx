import type { ReactNode } from 'react';
import { CompanyFields } from '@/components/CompanyFields';
import type { FieldOf } from '@/components/forms/field-of';
import { DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { SaleLinesEditor } from '@/components/SaleLinesEditor';
import type { CompanyRules, OwnAnswers, StoredFields } from '@/lib/company-fields';
import type { SaleLineDraft } from '@/lib/documents/sale-lines';
import { fieldLabel, isAsked, isShown } from '@/lib/documents/standard-fields';
import type { FieldErrors } from '@/lib/errors';

/** What a new order and the change of one have in common: the days, the lines, the remarks and the company's own fields. */
export function OrderFields({ company, stored, shopId, rates, orderDate, expectedDate, lines, lineErrors, remarks, own, ownErrors, children }: {
  company: CompanyRules;
  /** The `customFields` of the order that is changed. Left out for a new one. */
  stored?: StoredFields;
  shopId: string;
  /** The server's prices of lines with none typed (hooks/use-line-prices). */
  rates: Record<string, number>;
  orderDate: FieldOf<string>;
  expectedDate: FieldOf<string>;
  lines: FieldOf<SaleLineDraft[]>;
  lineErrors: (index: number) => FieldErrors;
  remarks: FieldOf<string>;
  own: FieldOf<OwnAnswers>;
  ownErrors: FieldErrors;
  /** The totals, right below the lines. */
  children: ReactNode;
}) {
  return (
    <>
      <DayField label="Order date" {...orderDate} />
      {isShown(company, 'expectedDate') ? <DayField label={fieldLabel(company, 'expectedDate')} {...expectedDate} isOptional={!isAsked(company, 'expectedDate')} start={orderDate.value || undefined} /> : null}
      <MarkedGroup error={lines.error}>
        <SaleLinesEditor lines={lines.value} onChange={lines.onChange} shopId={shopId || undefined} editable={!lines.disabled} freeLines={false} rates={rates} errors={lineErrors} />
      </MarkedGroup>
      {children}
      {isShown(company, 'remarks') ? <TextField label={fieldLabel(company, 'remarks')} {...remarks} multiline /> : null}
      <CompanyFields own={company.own} value={own.value} stored={stored} onChange={own.onChange} errors={ownErrors} disabled={own.disabled} />
    </>
  );
}
