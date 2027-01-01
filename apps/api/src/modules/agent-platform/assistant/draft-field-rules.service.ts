import { Injectable } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { ConfigResolverService } from '@/common/config/config-resolver.service';
import { resolveCustomFieldWrite } from '@/common/config/custom-field-values';
import { isCalendarDate, type CustomFieldSnapshot } from '@/common/config/custom-fields';
import { applyWritePolicy, fieldPolicy } from '@/common/config/module-fields';
import { MODULE_REGISTRY, type ModuleKey } from '@/common/config/module-registry';
import { activeLines, type ReadingDraft } from '../reading/reading-draft';
import { NEW_RECEIPT } from '../reading/note-documents.service';
import type { RecordFields } from '../reading/record-fields';
import { isReadingDraft } from '../reading/reading-draft.service';

/** A field the company requires that a draft does not hold yet. */
export type MissingField = {
  /** The kind of record it belongs to. */
  module: ModuleKey;
  /** What that kind of record is called. */
  record: string;
  key: string;
  label: string;
  /** `reference` points to another record and cannot be typed here: the record is made on the website. */
  type: CustomFieldSnapshot['fieldType'] | 'reference';
  options?: Array<{ value: string; label: string }>;
  /** Why the value sent was refused; absent when none was sent. */
  message?: string;
  /** How many new records of this draft the value goes on. */
  records: number;
  /** Set for a value each new product has of its own: the draft line asked about. It is sent as `{ [line]: value }`. */
  line?: number;
  /** The product's name on that line. */
  lineName?: string;
};

/** Values sent with an approval, by kind of record and then by field. */
export type FieldValues = Record<string, unknown>;

export type FieldCheck = { missing: MissingField[] } | { payload?: Record<string, unknown> };

export function missingFieldsReply(taskNumber: number, missing: MissingField[]): string {
  // A field asked for line by line is named once, with the lines it is asked for.
  const asked = new Map<string, { label: string; record: string; lines: string[] }>();
  for (const { module, key, label, record, lineName } of missing) {
    const entry = asked.get(`${module}.${key}`) ?? { label, record, lines: [] };
    if (lineName) entry.lines.push(lineName);
    asked.set(`${module}.${key}`, entry);
  }
  const names = [...asked.values()].map(({ label, record, lines }) => `${label} (${record}${lines.length ? `: ${lines.join(', ')}` : ''})`).join(', ');
  const elsewhere = missing.some((field) => field.type === 'reference') ? ' A field that points to another record is filled in on the website.' : '';
  return `Task #${taskNumber} is still waiting: your company requires ${names}.${elsewhere}`;
}

/** The kind of record each one-step draft creates; its payload is that record's body. */
const CREATES: Record<string, ModuleKey> = {
  'purchase.create_po': 'purchase-orders',
  'sales.create_so': 'sales',
  'purchase.create_gr': 'goods-receipts',
  'purchase.receive_po': 'goods-receipts',
  'sales.create_invoice': 'invoices',
  'inventory.create_goods_issue': 'goods-issues',
  'catalog.create_product': 'products',
  'partner.create_supplier': 'suppliers',
  'partner.create_customer': 'customers',
};

type Standard = { label: string; type: MissingField['type']; max: number; pattern?: RegExp };

/** The standard fields a company may make mandatory, with the limits their own forms and DTOs keep. */
const STANDARD: Record<string, Standard> = {
  hsnCode: { label: 'HSN code', type: 'text', max: 8, pattern: /^\d{4}(\d{2}){0,2}$/ },
  materialGroup: { label: 'Material group', type: 'text', max: 120 },
  drawingReference: { label: 'Drawing reference', type: 'text', max: 120 },
  brand: { label: 'Brand', type: 'text', max: 120 },
  remarks: { label: 'Remarks', type: 'text', max: 500 },
  contractId: { label: 'Contract', type: 'reference', max: 0 },
  rfqId: { label: 'Quote request', type: 'reference', max: 0 },
  lineDescription: { label: 'Line description', type: 'text', max: 200 },
  lineCategory: { label: 'Line category', type: 'text', max: 120 },
  expectedDate: { label: 'Delivery date', type: 'date', max: 10 },
  dueDate: { label: 'Due date', type: 'date', max: 10 },
};

/** What belongs to one product and no other, so one value is never put on every new product of a list draft. */
const EACH_PRODUCTS_OWN = ['hsnCode', 'drawingReference'];

type Body = Record<string, unknown>;
type Target = { module: ModuleKey; records: number; body: Body };

const isObject = (value: unknown): value is Body => typeof value === 'object' && value !== null && !Array.isArray(value);
const blank = (value: unknown) => value === undefined || value === null || (typeof value === 'string' && !value.trim());
const copyOf = (body: Body): Body => ({
  ...body,
  ...(Array.isArray(body.items) ? { items: (body.items as unknown[]).map((line) => (isObject(line) ? { ...line } : line)) } : {}),
});

function standardValue(field: Standard | undefined, value: unknown): string | undefined {
  if (!field || field.type === 'reference' || typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!text || text.length > field.max) return undefined;
  if (field.type === 'date') return isCalendarDate(text) ? text : undefined;
  return field.pattern && !field.pattern.test(text) ? undefined : text;
}

const newProductLines = (draft: ReadingDraft) => activeLines(draft).filter((line) => line.isNew);

/** What a list draft will create, each with what its runner already writes for the fields that can be required. */
function listTargets(draft: ReadingDraft): Target[] {
  const targets: Target[] = [];
  const add = (module: ModuleKey, body: Body = {}, records = 1) => targets.push({ module, records, body });
  const newCustomer = Boolean(draft.customer && !draft.customer.id && draft.customer.name);
  switch (draft.action) {
    case 'purchase_order':
      // The order's terms are written into its remarks, and each line takes its product's description and category.
      add('purchase-orders', { remarks: 'terms', items: [{ lineDescription: 'product', lineCategory: 'product' }] });
      if (draft.supplier.create && !draft.supplier.id && draft.supplier.name?.trim()) add('suppliers');
      break;
    case 'goods_receipt':
      add('goods-receipts');
      break;
    case 'sales_order':
      add('sales', draft.remarks ? { remarks: draft.remarks } : {});
      if (newCustomer) add('customers');
      break;
    case 'quotation':
      if (newCustomer) add('customers');
      break;
    case 'supplier_bill':
      if (draft.asks?.find((ask) => ask.field === 'document')?.chosen?.id === NEW_RECEIPT) add('goods-receipts');
      break;
    case 'goods_issue':
      add('goods-issues');
      break;
    case 'add_products':
      break;
    default:
      return [];
  }
  const newProducts = newProductLines(draft).length;
  if (newProducts) add('products', {}, newProducts);
  return targets;
}

/**
 * The company's field rules for a draft approved in the phone app (required and hidden fields, its own fields and
 * their defaults), applied before anything runs: a draft with something missing stays waiting.
 */
@Injectable()
export class DraftFieldRulesService {
  constructor(private readonly resolver: ConfigResolverService) {}

  async check(user: RequestUser, task: { type: string; payload: unknown }, sent?: FieldValues): Promise<FieldCheck> {
    const payload = task.payload;
    if (!isObject(payload)) return {};
    const draft = isReadingDraft(payload) ? payload : null;
    const targets = draft ? listTargets(draft) : Object.hasOwn(CREATES, task.type) ? [{ module: CREATES[task.type]!, records: 1, body: payload }] : [];
    if (!targets.length) return {};

    const config = await this.resolver.resolve({ shopId: user.shopId ?? null });
    const missing: MissingField[] = [];
    const held: RecordFields = {};
    let body: Body | undefined;

    for (const target of targets) {
      const { module, records } = target;
      const fields = config.customFields[module] ?? [];
      const policy = fieldPolicy(module, config);
      if (!fields.length && !policy.mandatory.length && !policy.hidden.length) continue;
      const given = (isObject(sent?.[module]) ? sent?.[module] : {}) as Body;
      const record = { module, record: MODULE_REGISTRY[module].label, records };

      // Standard fields: what was sent goes where the draft has nothing.
      const next = copyOf(target.body);
      const lines = Array.isArray(next.items) ? (next.items as unknown[]).filter(isObject) : [];
      const values: Body = {};
      const byLine: Record<string, Body> = {};
      const ownKeys = draft && module === 'products' ? EACH_PRODUCTS_OWN.filter((key) => policy.mandatory.includes(key)) : [];
      for (const key of ownKeys) {
        const standard = STANDARD[key]!;
        const answers = (isObject(given[key]) ? given[key] : {}) as Body;
        for (const line of newProductLines(draft!)) {
          const sentValue = answers[line.index];
          const value = standardValue(standard, sentValue);
          if (value !== undefined) (byLine[line.index] ??= {})[key] = value;
          else missing.push({ ...record, records: 1, key, label: standard.label, type: standard.type, line: line.index, lineName: line.name, ...(blank(sentValue) ? {} : { message: 'Not a valid value' }) });
        }
      }
      for (const key of policy.mandatory) {
        if (ownKeys.includes(key)) continue;
        const value = standardValue(STANDARD[key], given[key]);
        if (value === undefined) continue;
        const without = key.startsWith('line') ? lines.filter((line) => blank(line[key])) : blank(next[key]) ? [next] : [];
        for (const row of without) row[key] = value;
        if (without.length) values[key] = value;
      }
      const refused = new Set(applyWritePolicy(module, policy, next, 'create').map((issue) => issue.path.split('.').pop()!));
      for (const key of refused) {
        if (ownKeys.includes(key)) continue;
        const standard = STANDARD[key];
        missing.push({ ...record, key, label: standard?.label ?? key, type: standard?.type ?? 'text', ...(blank(given[key]) ? {} : { message: 'Not a valid value' }) });
      }

      // The company's own fields.
      const own = Object.fromEntries(fields.flatMap((field) => (Object.hasOwn(given, field.fieldKey) ? [[field.fieldKey, given[field.fieldKey]]] : [])));
      const submitted = { ...(isObject(next.customFields) ? next.customFields : {}), ...own };
      const custom = resolveCustomFieldWrite({ fields, role: user.role, submitted: Object.keys(submitted).length ? submitted : undefined, stored: null, mode: 'create' });
      for (const issue of custom.issues) {
        const field = fields.find((candidate) => `customFields.${candidate.fieldKey}` === issue.path);
        if (!field) continue;
        const options = field.options?.filter((option) => !option.archived).map(({ value, label }) => ({ value, label }));
        missing.push({ ...record, key: field.fieldKey, label: field.label, type: field.fieldType, ...(options ? { options } : {}), ...(Object.hasOwn(own, field.fieldKey) ? { message: issue.message } : {}) });
      }
      if (custom.values) next.customFields = custom.values;
      else delete next.customFields;

      if (!draft) body = next;
      else if (Object.keys(values).length || Object.keys(byLine).length || custom.values || policy.hidden.length) {
        held[module] = { values, ...(Object.keys(byLine).length ? { lines: byLine } : {}), ...(custom.values ? { customFields: custom.values } : {}), hidden: policy.hidden };
      }
    }

    if (missing.length) return { missing };
    const changed = draft ? withHeld(draft, held) : (body ?? payload);
    return JSON.stringify(changed) === JSON.stringify(payload) ? {} : { payload: changed };
  }
}

/** The draft holding what this approval filled in, and nothing an earlier look at it held. */
function withHeld(draft: ReadingDraft, held: RecordFields): Body {
  const next: ReadingDraft = { ...draft };
  if (Object.keys(held).length) next.recordFields = held;
  else delete next.recordFields;
  return next as unknown as Body;
}
