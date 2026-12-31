import { toE164 } from '../../../common/otp/phone';
import { isEmailAddress } from '../people/email-address';

/** Where a column of the file can go, with the headings that are recognised. */
export const IMPORT_TARGETS = [
  { key: 'name', label: 'Name', aliases: ['name', 'visitor name', 'customer name', 'contact name', 'full name', 'contact person', 'person'] },
  { key: 'phone', label: 'Phone', aliases: ['phone', 'mobile', 'mobile number', 'phone number', 'contact number', 'whatsapp', 'whatsapp number', 'mobile no', 'phone no'] },
  { key: 'email', label: 'Email', aliases: ['email', 'e-mail', 'email address', 'mail'] },
  { key: 'organisation', label: 'Company', aliases: ['company', 'firm', 'organisation', 'organization', 'company name', 'firm name', 'business', 'shop name'] },
  { key: 'gstin', label: 'GSTIN', aliases: ['gstin', 'gst', 'gst no', 'gst number', 'gstin no', 'gstin number'] },
  { key: 'city', label: 'City', aliases: ['city', 'town', 'place', 'location'] },
  { key: 'need', label: 'What they need', aliases: ['need', 'needs', 'interested in', 'requirement', 'enquiry', 'inquiry', 'product', 'remarks', 'notes'] },
  { key: 'productGroup', label: 'Product group', aliases: ['product group', 'category', 'product category'] },
  { key: 'quantity', label: 'Quantity', aliases: ['quantity', 'qty', 'nos'] },
  { key: 'budget', label: 'Budget', aliases: ['budget', 'approx budget', 'amount', 'value'] },
] as const;
export type ImportTarget = (typeof IMPORT_TARGETS)[number]['key'];
/** One entry per column of the file; null leaves the column out. */
export type ColumnMap = (ImportTarget | null)[];
export type ImportedRow = { row: number; name: string; phone: string | null; email: string | null; organisation: string | null; gstin: string | null; city: string | null; need: string; productGroup: string | null; quantity: string | null; budget: string | null };
export type ReadRow = ImportedRow & { problem: string | null };

const tidy = (text: string) => text.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The first column that fits each target; a target is used once. */
export function guessColumns(headers: readonly string[]): ColumnMap {
  const used = new Set<ImportTarget>();
  return headers.map((header) => {
    const target = IMPORT_TARGETS.find((one) => !used.has(one.key) && (one.aliases as readonly string[]).some((alias) => tidy(alias) === tidy(header)));
    if (target) used.add(target.key);
    return target?.key ?? null;
  });
}

/** The row whose headings we know best, among the first ones: a title or a full first line must not be taken for it. */
export function headingRow(rows: readonly string[][]): number | null {
  let best = { at: -1, known: 1 };
  rows.slice(0, 20).forEach((cells, at) => {
    const known = guessColumns(cells).filter(Boolean).length;
    if (known > best.known) best = { at, known };
  });
  return best.at < 0 ? null : best.at;
}

const LONGEST: Readonly<Record<Exclude<ImportTarget, 'budget'>, number>> = { name: 150, phone: 30, email: 254, organisation: 150, gstin: 20, city: 100, need: 2000, productGroup: 100, quantity: 60 };

/** One line of the file, with the first thing that is wrong with it. `row` is its number in Excel. */
export function readRow(cells: readonly string[], map: ColumnMap, row: number): ReadRow {
  const of = (target: ImportTarget) => {
    const at = map.indexOf(target);
    return at < 0 ? '' : (cells[at] ?? '').trim();
  };
  const phone = of('phone');
  const email = of('email').toLowerCase();
  const budget = of('budget').replace(/[₹,\s]|rs\.?/gi, '');
  const read: ImportedRow = {
    row, name: of('name') || of('organisation'), phone: phone || null, email: email || null, organisation: of('organisation') || null, gstin: of('gstin').toUpperCase() || null, city: of('city') || null,
    need: of('need'), productGroup: of('productGroup') || null, quantity: of('quantity') || null, budget: budget || null,
  };
  const long = (Object.keys(LONGEST) as (keyof typeof LONGEST)[]).find((key) => (read[key]?.length ?? 0) > LONGEST[key]);
  const problem = !read.name
    ? 'Name is missing'
    : !phone && !email
      ? 'Phone and email are missing'
      : phone && !toE164(phone)
        ? 'Phone number is not a mobile number'
        : email && !isEmailAddress(email)
          ? 'Email is not valid'
          : budget && !/^\d{1,13}(\.\d{1,2})?$/.test(budget)
            ? 'Budget is not a number'
            : long
              ? `${IMPORT_TARGETS.find((one) => one.key === long)!.label} is too long`
              : null;
  return { ...read, problem };
}
