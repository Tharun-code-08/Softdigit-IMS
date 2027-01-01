import { toE164 } from '../../../common/otp/phone';
import { isEmailAddress } from '../people/email-address';
import type { CrmSetup } from '../setup/crm-setup.schema';

/** What the rows of a list are. A deal always comes with its lead. */
export const IMPORT_KINDS = ['leads', 'people', 'companies', 'deals'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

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
  { key: 'dealTitle', label: 'Name of the deal', aliases: ['deal', 'deal name', 'name of the deal', 'opportunity', 'deal title'] },
  { key: 'stage', label: 'Stage', aliases: ['stage', 'sales stage', 'deal stage'] },
  { key: 'worth', label: 'Worth', aliases: ['worth', 'deal value', 'deal amount', 'deal worth'] },
  { key: 'expectedOn', label: 'Expected by', aliases: ['expected by', 'expected on', 'expected date', 'closing date', 'close date'] },
] as const;
export type ImportTarget = (typeof IMPORT_TARGETS)[number]['key'];
/** A field of the shop's own, by its key. */
export type OwnTarget = `field:${string}`;
/** One entry per column of the file; null leaves the column out. */
export type ColumnMap = (ImportTarget | OwnTarget | null)[];
export const isOwn = (target: string): target is OwnTarget => target.startsWith('field:');

const PERSON = ['name', 'phone', 'email', 'organisation', 'gstin', 'city'] as const;
const LEAD = [...PERSON, 'need', 'productGroup', 'quantity', 'budget'] as const;
const OF: Record<ImportKind, readonly ImportTarget[]> = { leads: LEAD, people: PERSON, companies: ['name', 'gstin', 'city'], deals: [...LEAD, 'dealTitle', 'stage', 'worth', 'expectedOn'] };
/** Worked out, or the id of something: a list cannot fill these. */
const NOT_FROM_A_LIST = ['calculated', 'person', 'product', 'file'];

/** Where the columns of this kind of list can go; the shop's own fields belong to leads. */
export function targetsOf(kind: ImportKind, fields: CrmSetup['fields'] = [], hidden: ReadonlySet<string> = new Set()): { key: ImportTarget | OwnTarget; label: string }[] {
  const usual = IMPORT_TARGETS.filter((one) => OF[kind].includes(one.key) && !hidden.has(one.key)).map(({ key, label }) => ({ key, label: kind === 'companies' && key === 'name' ? 'Company' : label }));
  const own = kind === 'leads' || kind === 'deals' ? fields.filter((one) => one.active && !hidden.has(one.key) && !NOT_FROM_A_LIST.includes(one.type)).map((one) => ({ key: `field:${one.key}` as OwnTarget, label: one.label })) : [];
  return [...usual, ...own];
}
export type ImportedRow = { row: number; name: string; phone: string | null; email: string | null; organisation: string | null; gstin: string | null; city: string | null; need: string; productGroup: string | null; quantity: string | null; budget: string | null; dealTitle?: string | null; stage?: string | null; worth?: string | null; expectedOn?: string | null; /** Of the shop's own fields, by key, as they stand in the file. */ own?: Record<string, string> };
export type ReadRow = ImportedRow & { problem: string | null };

const tidy = (text: string) => text.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The first column that fits each target; a target is used once. */
export function guessColumns(headers: readonly string[], kind: ImportKind = 'leads', targets: { key: string; label: string }[] = targetsOf(kind)): ColumnMap {
  const used = new Set<string>();
  const aliases = (key: string): readonly string[] => [...(IMPORT_TARGETS.find((one) => one.key === key)?.aliases ?? []), ...(kind === 'companies' && key === 'name' ? IMPORT_TARGETS.find((one) => one.key === 'organisation')!.aliases : [])];
  return headers.map((header) => {
    const fits = (words: readonly string[]) => tidy(header) !== '' && words.some((word) => tidy(word) === tidy(header));
    const target = targets.find((one) => !used.has(one.key) && fits([one.label, ...aliases(one.key)]));
    if (target) used.add(target.key);
    return (target?.key ?? null) as ColumnMap[number];
  });
}

/** The row whose headings we know best, among the first ones: a title or a full first line must not be taken for it. */
export function headingRow(rows: readonly string[][]): number | null {
  let best = { at: -1, known: 1 };
  rows.slice(0, 20).forEach((cells, at) => {
    const known = Math.max(...IMPORT_KINDS.map((kind) => guessColumns(cells, kind).filter(Boolean).length));
    if (known > best.known) best = { at, known };
  });
  return best.at < 0 ? null : best.at;
}

const LONGEST: Readonly<Partial<Record<ImportTarget, number>>> = { name: 150, phone: 30, email: 254, organisation: 150, gstin: 20, city: 100, need: 2000, productGroup: 100, quantity: 60, dealTitle: 200, stage: 60 };
const amount = (text: string) => text.replace(/[₹,\s]|rs\.?/gi, '');
const isAmount = (text: string) => /^\d{1,13}(\.\d{1,2})?$/.test(text);

/** A day as people here write it: 2027-02-01, 01/02/2027, 1-2-2027 or 1 Feb 2027. Null for anything else. */
export function readDay(text: string): string | null {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(text);
  const usual = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  const named = /^(\d{1,2})[ -]([a-z]{3})[a-z]*[ -,]+(\d{4})$/i.exec(text);
  const month = named ? ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(named[2]!.toLowerCase()) + 1 : 0;
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : usual ? [usual[3], usual[2], usual[1]] : month > 0 ? [named![3], month, named![1]] : [];
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  // The 31st of a short month would become a day of the next one.
  return !y || Number.isNaN(date.getTime()) || date.getUTCDate() !== Number(d) ? null : date.toISOString().slice(0, 10);
}

/** One line of the file, with the first thing that is wrong with it. `row` is its number in Excel. */
export function readRow(cells: readonly string[], map: ColumnMap, row: number, kind: ImportKind = 'leads'): ReadRow {
  const of = (target: ImportTarget | OwnTarget) => {
    const at = map.indexOf(target);
    return at < 0 ? '' : (cells[at] ?? '').trim();
  };
  // Our own files write an apostrophe before a + so that Excel does not take it for a sum.
  const phone = of('phone').replace(/^'/, '');
  const email = of('email').toLowerCase();
  const budget = amount(of('budget'));
  const deal = kind === 'deals' ? { dealTitle: of('dealTitle') || null, stage: of('stage') || null, worth: amount(of('worth')) || null, expectedOn: of('expectedOn') || null } : {};
  const day = deal.expectedOn ? readDay(deal.expectedOn) : null;
  const own = Object.fromEntries(map.flatMap((target) => (target && isOwn(target) && of(target) ? [[target.slice('field:'.length), of(target)]] : [])));
  const read: ImportedRow = {
    row, name: of('name') || of('organisation'), phone: phone || null, email: email || null, organisation: of('organisation') || null, gstin: of('gstin').toUpperCase() || null, city: of('city') || null,
    need: of('need'), productGroup: of('productGroup') || null, quantity: of('quantity') || null, budget: budget || null, ...deal, ...(day ? { expectedOn: day } : {}), ...(Object.keys(own).length > 0 ? { own } : {}),
  };
  const long = (Object.keys(LONGEST) as ImportTarget[]).find((key) => (read[key]?.length ?? 0) > LONGEST[key]!);
  const problem = !read.name
    ? 'Name is missing'
    : kind !== 'companies' && !phone && !email
      ? 'Phone and email are missing'
      : phone && !toE164(phone)
        ? 'Phone number is not a mobile number'
        : email && !isEmailAddress(email)
          ? 'Email is not valid'
          : budget && !isAmount(budget)
            ? 'Budget is not a number'
            : deal.worth && !isAmount(deal.worth)
              ? 'Worth is not a number'
              : deal.expectedOn && !day
                ? 'Expected by is not a date'
            : long
              ? `${IMPORT_TARGETS.find((one) => one.key === long)!.label} is too long`
              : null;
  return { ...read, problem };
}

/** What the file says for the shop's own fields, in the form the fields take. Whether it fits is checked by `cleanAnswers`. */
export function ownAnswers(fields: CrmSetup['fields'], own: Record<string, string> = {}): Record<string, unknown> {
  return Object.fromEntries(Object.entries(own).map(([key, text]) => {
    const field = fields.find((one) => one.key === key);
    if (field?.type === 'number' || field?.type === 'money') return [key, amount(text)];
    if (field?.type === 'yes_no') return [key, /^(yes|y|true|1)$/i.test(text) ? true : /^(no|n|false|0)$/i.test(text) ? false : text];
    if (field?.type === 'date') return [key, readDay(text) ?? text];
    if (field?.type === 'choice') return [key, field.choices.find((one) => one.toLowerCase() === text.toLowerCase()) ?? text];
    return [key, text];
  }));
}
