import { DetailField } from '@/components/DetailField';
import { Section } from '@/components/kit/Parts';
import { storedText, type CompanyField, type StoredFields } from '@/lib/company-fields';

/** What the company's own fields hold on the page of a record. Only filled ones, and nothing when there are none. */
export function CompanyFieldValues({ own, stored }: { own: readonly CompanyField[]; stored: StoredFields }) {
  const filled = own.map((field) => ({ field, text: storedText(field, stored) })).filter(({ text }) => text !== '');
  if (filled.length === 0) return null;
  return <Section title="Additional fields">{filled.map(({ field: { fieldKey, label }, text }) => <DetailField key={fieldKey} label={label} value={text} />)}</Section>;
}
