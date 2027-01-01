/**
 * What a company has decided about its forms: fields of its own, and standard fields that it asks for or hides (`config` of a
 * module in GET /me/config). The phone says what is missing before it sends; the server has the last word. Pure rules, tested in
 * company-fields.test.ts; hooks/use-company-fields reads the settings.
 */
import type { MobileConfig } from '@/hooks/use-mobile-config';
import { fieldValue, type FieldAnswer } from '@/lib/assistant-fields';
import { fieldsUnder, type FieldErrors, type Refusal } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { isSame } from '@/lib/kit/form-values';
import { ownName } from '@/lib/kit/marks';

const TYPES = ['text', 'number', 'date', 'boolean', 'select', 'multiselect'] as const;
export type CompanyFieldType = (typeof TYPES)[number];
export type CompanyFieldOption = { value: string; label: string; archived?: boolean };
/** A field of the company's own, as this person gets it: one they may not read is not among them. */
export type CompanyField = {
  fieldKey: string;
  label: string;
  fieldType: CompanyFieldType;
  options?: CompanyFieldOption[];
  validation?: { min?: number; max?: number; maxLength?: number; pattern?: string };
  required: boolean;
  defaultValue?: unknown;
  sortOrder: number;
  writable: boolean;
};

export type CompanyRules = { own: CompanyField[]; mandatory: ReadonlySet<string>; hidden: ReadonlySet<string> };

/** What the person has answered, as it was typed (a number as text), by the key of the field. Null: taken out. What was not touched is not there. */
export type OwnAnswers = Record<string, FieldAnswer | null>;
/** The `customFields` of a saved record. Left out: the record is new. */
export type StoredFields = Record<string, unknown> | null | undefined;

/** The modules whose records have fields of the company's own. */
export type CompanyFieldsModule = 'products' | 'customers' | 'suppliers' | 'purchase-orders' | 'sales' | 'invoices' | 'goods-receipts' | 'goods-issues';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const namesIn = (value: unknown): ReadonlySet<string> => new Set(Array.isArray(value) ? value.filter(isText) : []);

function toOption(raw: unknown): CompanyFieldOption[] {
  if (!isRecord(raw) || !isText(raw.value)) return [];
  return [{ value: raw.value, label: isText(raw.label) ? raw.label : raw.value, ...(raw.archived === true ? { archived: true } : {}) }];
}

function toField(raw: unknown): CompanyField[] {
  if (!isRecord(raw) || !isText(raw.fieldKey) || !(TYPES as readonly unknown[]).includes(raw.fieldType)) return [];
  const field: CompanyField = {
    fieldKey: raw.fieldKey,
    label: isText(raw.label) ? raw.label : raw.fieldKey,
    fieldType: raw.fieldType as CompanyFieldType,
    required: raw.required === true,
    sortOrder: typeof raw.sortOrder === 'number' ? raw.sortOrder : 0,
    writable: raw.writable !== false,
  };
  if (Array.isArray(raw.options)) field.options = raw.options.flatMap(toOption);
  if (isRecord(raw.validation)) field.validation = raw.validation as CompanyField['validation'];
  if (raw.defaultValue !== undefined && raw.defaultValue !== null) field.defaultValue = raw.defaultValue;
  return [field];
}

/** The rules of one module. What does not look as expected counts as no rule: no form fails over it. */
export function companyRules(config: Pick<MobileConfig, 'modules'> | null | undefined, module: string): CompanyRules {
  const found: unknown = config?.modules?.[module]?.config;
  const of = isRecord(found) ? found : {};
  const own = Array.isArray(of.customFields) ? of.customFields.flatMap(toField) : [];
  return { own: own.sort((one, other) => one.sortOrder - other.sortOrder), mandatory: namesIn(of.mandatoryFields), hidden: namesIn(of.hiddenFields) };
}

/** A value of the server as somebody would have typed it. */
function asAnswer({ fieldType }: CompanyField, value: unknown): FieldAnswer | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (fieldType === 'boolean') return typeof value === 'boolean' ? value : undefined;
  if (fieldType === 'multiselect') return Array.isArray(value) ? value.filter(isText) : undefined;
  if (fieldType === 'number') return typeof value === 'number' ? String(value) : undefined;
  return typeof value === 'string' ? value : undefined;
}

/** What a field shows: the answer, else what the record holds, and on a new one the default. */
export function shownAnswer(field: CompanyField, touched: OwnAnswers, stored?: StoredFields): FieldAnswer | undefined {
  const answer = touched[field.fieldKey];
  if (answer !== undefined) return answer ?? undefined;
  return asAnswer(field, stored === undefined ? field.defaultValue : stored?.[field.fieldKey]);
}

/** An answer as the server takes it, or undefined when it is none (yet). */
const valueOf = (field: CompanyField, answer: FieldAnswer | undefined): unknown =>
  fieldValue({ field: { module: '', record: '', key: field.fieldKey, label: field.label, type: field.fieldType, records: 1 }, value: answer });

const isBlank = (answer: FieldAnswer | undefined) => answer === undefined || (typeof answer === 'string' && answer.trim() === '') || (Array.isArray(answer) && answer.length === 0);

/** The options that can be chosen: one that was put away stays only where the record holds it already. */
export function optionsFor({ fieldKey, options = [] }: CompanyField, stored?: StoredFields): CompanyFieldOption[] {
  const held = stored?.[fieldKey];
  const isHeld = (value: string) => (Array.isArray(held) ? held.includes(value) : held === value);
  return options.filter((option) => !option.archived || isHeld(option.value));
}

function valueProblem(field: CompanyField, answer: FieldAnswer, stored: StoredFields): string | null {
  const { fieldType, validation: { min, max, maxLength, pattern } = {} } = field;
  const value = valueOf(field, answer);
  if (value === undefined) return fieldType === 'date' ? 'Choose a date' : 'Must be a number';
  if (typeof value === 'number') {
    if (typeof min === 'number' && value < min) return `Must be at least ${min}`;
    if (typeof max === 'number' && value > max) return `Must be at most ${max}`;
  }
  if (fieldType === 'text' && typeof value === 'string') {
    if (typeof maxLength === 'number' && value.length > maxLength) return `Must be at most ${maxLength} characters`;
    if (typeof pattern === 'string' && !matches(pattern, value)) return 'Does not match the required format';
  }
  if (fieldType === 'select' || fieldType === 'multiselect') {
    const usable = new Set(optionsFor(field, stored).map((option) => option.value));
    if (!(Array.isArray(value) ? value : [value]).every((one) => usable.has(String(one)))) return 'Not an available option';
  }
  return null;
}

/** A pattern that this phone cannot read says nothing: the server decides. */
function matches(pattern: string, value: string): boolean {
  try {
    return new RegExp(pattern).test(value);
  } catch {
    return true;
  }
}

/**
 * What is wrong with the company's own fields, by their keys. Also on a change every required one counts, touched or not: the
 * server checks them all at each save.
 */
export function ownProblems(own: readonly CompanyField[], touched: OwnAnswers, stored?: StoredFields): Record<string, string> {
  return Object.fromEntries(own.filter(({ writable }) => writable).flatMap((field) => {
    const answer = shownAnswer(field, touched, stored);
    if (answer === undefined || isBlank(answer)) return field.required ? [[field.fieldKey, `${field.label} is required`]] : [];
    // What the record holds already was taken by the server once.
    const problem = touched[field.fieldKey] === undefined && stored !== undefined ? null : valueProblem(field, answer, stored);
    return problem ? [[field.fieldKey, problem]] : [];
  }));
}

/**
 * The part of the body with the company's own fields: only those that were touched, and on a change only what is another value
 * now. A default that was taken out goes as null, or the server would put it back.
 */
export function ownBody(own: readonly CompanyField[], touched: OwnAnswers, stored?: StoredFields): { customFields?: Record<string, unknown> } {
  const sent = own.filter(({ writable, fieldKey }) => writable && touched[fieldKey] !== undefined).flatMap((field) => {
    const value = valueOf(field, touched[field.fieldKey] ?? undefined) ?? null;
    const before = (stored === undefined ? field.defaultValue : stored?.[field.fieldKey]) ?? null;
    const isAsBefore = value === null || stored !== undefined ? isSame(value, before) : false;
    return isAsBefore ? [] : [[field.fieldKey, value] as const];
  });
  return sent.length > 0 ? { customFields: Object.fromEntries(sent) } : {};
}

/** The standard fields that a company can ask for, in the words of the website. */
const STANDARD: Record<string, string> = {
  hsnCode: 'HSN code',
  brand: 'Brand',
  materialGroup: 'Material group',
  drawingReference: 'Drawing reference',
  remarks: 'Remarks',
  expectedDate: 'Delivery date',
  dueDate: 'Due date',
  lineDescription: 'Line description',
  lineCategory: 'Line category',
  contractId: 'Contract',
  rfqId: 'Quote request',
};
export const standardLabel = (field: string): string => STANDARD[field] ?? field;

/** Those that stand on each line of the document. */
const OF_LINES: Record<string, readonly string[]> = { 'purchase-orders': ['lineDescription', 'lineCategory'] };
const isBlankValue = (value: unknown) => value === undefined || value === null || (typeof value === 'string' && value.trim() === '') || (Array.isArray(value) && value.length === 0);

/**
 * The standard fields that the company asks for and that are empty, by the server's names. `values`: what is sent, with the
 * lines as `items`. On a change only what is sent counts, as the server has it.
 */
export function standardProblems({ mandatory, hidden }: CompanyRules, module: string, values: Record<string, unknown>, { isChange = false }: { isChange?: boolean } = {}): FieldErrors {
  const lines = Array.isArray(values.items) ? (values.items as unknown[]).filter(isRecord) : [];
  return Object.fromEntries([...mandatory].filter((field) => !hidden.has(field)).flatMap((field) => {
    const said = `${standardLabel(field)} is required`;
    if (OF_LINES[module]?.includes(field)) return lines.flatMap((line, index) => (isBlankValue(line[field]) ? [[`items.${index}.${field}`, said]] : []));
    return (!isChange || field in values) && isBlankValue(values[field]) ? [[field, said]] : [];
  }));
}

/**
 * Everything that the company asks for and that is missing or wrong, by the names of the form, for what goes in as `wrong`.
 * `sent`: the body, by the server's names. `names`: as in the form (`{ items: 'lines' }`). The form keeps the answers in `own`.
 */
export function companyProblems(rules: CompanyRules, module: CompanyFieldsModule, sent: Record<string, unknown>, form: { own: OwnAnswers; stored?: StoredFields; names?: Record<string, string> }): FieldErrors {
  const { own, stored, names } = form;
  const standard = standardProblems(rules, module, sent, { isChange: stored !== undefined });
  const ofTheCompany = ownProblems(rules.own, own, stored);
  return {
    ...Object.fromEntries(Object.entries(standard).map(([path, said]) => [ownName(path, names), said])),
    ...Object.fromEntries(Object.entries(ofTheCompany).map(([key, said]) => [`own.${key}`, said])),
  };
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** The fields of a refusal in the words of the form: "dueDate is required in Invoices" becomes "Due date is required". */
export function refusalByLabel(fields: FieldErrors, { own }: CompanyRules): FieldErrors {
  return Object.fromEntries(Object.entries(fields).map(([path, message]) => {
    const name = path.split('.').pop() ?? path;
    if (path.startsWith('customFields.')) {
      const label = own.find(({ fieldKey }) => fieldKey === name)?.label;
      return [path, label === undefined || message.startsWith(label) ? message : `${label}: ${lowerFirst(message)}`];
    }
    return [path, name in STANDARD && / is required (in|for) /.test(message) ? `${standardLabel(name)} is required` : message];
  }));
}

/** One of these refusals is about what the company asks for. Its settings may have changed since this phone read them. */
export const ABOUT_FIELDS: ReadonlySet<string | undefined> = new Set(['MANDATORY_FIELDS_MISSING', 'CUSTOM_FIELDS_INVALID']);

const CANNOT_SEE_FIELD = 'Your role cannot see this field. Ask whoever set it up.';
/** The refusal is about a field of the company that this person does not get to see, so the form cannot show it. */
const isAboutUnseenField = (fields: FieldErrors, { own }: CompanyRules): boolean => Object.keys(fieldsUnder(fields, 'customFields')).some((key) => !own.some(({ fieldKey }) => fieldKey === key));

/**
 * A refusal in the words of the form, for the hooks of the kit (`company` of hooks/use-create-form): the fields by their labels,
 * and over the button no more than that something is missing, as each field says it itself.
 */
export function refusalFor(refusal: Refusal, rules: CompanyRules): Refusal {
  if (!ABOUT_FIELDS.has(refusal.code)) return refusal;
  const message = `Your company asks for more here.${isAboutUnseenField(refusal.fields, rules) ? ` ${CANNOT_SEE_FIELD}` : ''}`;
  return { ...refusal, message, fields: refusalByLabel(refusal.fields, rules) };
}

/** What the phone has no input for. Such a company makes this document on the website. */
export function websiteOnly({ mandatory, hidden }: CompanyRules, module: string): string | null {
  const asks = (field: string) => mandatory.has(field) && !hidden.has(field);
  if (module !== 'purchase-orders') return null;
  if (asks('contractId')) return 'Your company needs a contract on every purchase order. Make this order on the website.';
  return asks('rfqId') ? 'Your company needs a quote request on every purchase order. Make this order on the website.' : null;
}

/** "Fill in the required fields: Due date, Grade", or null when nothing is missing. */
export function missingText(labels: readonly string[]): string | null {
  return labels.length === 0 ? null : `Fill in the required ${labels.length === 1 ? 'field' : 'fields'}: ${labels.join(', ')}`;
}

/** The labels of the company's own fields that have a problem, for `missingText`. */
export const labelsOf = (own: readonly CompanyField[], problems: Record<string, string>): string[] => own.filter(({ fieldKey }) => fieldKey in problems).map(({ label }) => label);

/** A saved value in words, also of an option that was put away since. Empty when there is none. */
export function storedText(field: CompanyField, stored: StoredFields): string {
  const value = stored?.[field.fieldKey];
  if (isBlankValue(value)) return '';
  const label = (one: unknown) => field.options?.find((option) => option.value === one)?.label ?? String(one);
  switch (field.fieldType) {
    case 'boolean':
      return value === true ? 'Yes' : 'No';
    case 'select':
      return label(value);
    case 'multiselect':
      return Array.isArray(value) ? value.map(label).join(', ') : String(value);
    case 'date':
      return formatDate(String(value));
    default:
      return String(value);
  }
}
