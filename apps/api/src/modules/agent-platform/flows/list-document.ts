import type { ModuleKey } from '@/common/config/module-registry';
import type { DraftAction } from '../reading/reading-draft';
import { FLOW_JSON_VERSION } from './add-product.flow';
import { completeFooter, dropdown, optionList, text, textArea, textInput } from './flow-json-builders';
import { parseItemLines, type ItemLine } from './item-lines';

/**
 * Three forms are the same shape: pick who or where, list the items, review a draft. A stock count (a warehouse and what was counted),
 * a customer return (a customer and what came back) and a supplier return (a supplier, a warehouse and what goes back). Each is
 * kept as a typed reading and drafted by the same code as a photo of the same list, so the review, the chat edits and the approval
 * are the ones that already exist (a count goes to an approver, a return asks which document it is against).
 */
export type ListDocKind = 'stock_count' | 'customer_return' | 'supplier_return';

export type ListDocSpec = {
  flow: ListDocKind;
  screen: string;
  action: DraftAction;
  /** The person on the other side, when there is one. */
  party: 'customer' | 'supplier' | null;
  /** The form has a warehouse dropdown (a customer's own warehouse is used otherwise). */
  warehouse: boolean;
  /** The assistant tool that makes this kind of draft: its permission and switches are what allow the form. */
  tool: string;
  module: ModuleKey;
  settingKey: string;
  title: string;
  cta: string;
  intro: string;
  body: string;
  itemsHelper: string;
  itemsExample: string;
  footer: string;
  /** Where to start again from, in the menu. */
  menuPath: string;
  /** What a refusal is called: "I couldn't make that count." */
  noun: string;
};

export const LIST_DOCS: Record<ListDocKind, ListDocSpec> = {
  stock_count: {
    flow: 'stock_count', screen: 'STOCK_COUNT', action: 'stocktake', party: null, warehouse: true,
    tool: 'draft_stock_change_from_message', module: 'warehouse', settingKey: 'WHATSAPP_FLOW_STOCK_COUNT_ID',
    title: 'Stock count', cta: 'Stock count',
    intro: 'I’ll open a short form for the count: the warehouse, and what you counted. You review it here, and it goes to an approver before stock changes.',
    body: 'Choose the warehouse, then list what you counted. You review the count in the chat; it goes to an approver before any stock changes.',
    itemsHelper: 'One per line: name, counted quantity. Example: Rice 5kg, 42', itemsExample: 'Basmati rice 5kg, 42',
    footer: 'Review count', menuPath: 'Inventory, then Count stock', noun: 'count',
  },
  customer_return: {
    flow: 'customer_return', screen: 'CUSTOMER_RETURN', action: 'customer_return', party: 'customer', warehouse: false,
    tool: 'draft_sales_document_from_message', module: 'returns', settingKey: 'WHATSAPP_FLOW_CUSTOMER_RETURN_ID',
    title: 'Customer return', cta: 'Customer return',
    intro: 'I’ll open a short form for the return: the customer, and what came back. You review it here first.',
    body: 'Choose the customer, then list what they sent back. You review the return in the chat before it is created.',
    itemsHelper: 'One per line: name, quantity. Example: Rice 5kg, 3', itemsExample: 'Basmati rice 5kg, 3',
    footer: 'Review return', menuPath: 'Sales Orders, then Customer return', noun: 'return',
  },
  supplier_return: {
    flow: 'supplier_return', screen: 'SUPPLIER_RETURN', action: 'supplier_return', party: 'supplier', warehouse: true,
    tool: 'draft_purchase_document_from_message', module: 'returns', settingKey: 'WHATSAPP_FLOW_SUPPLIER_RETURN_ID',
    title: 'Supplier return', cta: 'Supplier return',
    intro: 'I’ll open a short form for the return: the supplier, the warehouse the goods are in, and what goes back. You review it here first.',
    body: 'Choose the supplier and the warehouse, then list what goes back. You review the return in the chat before it is created.',
    itemsHelper: 'One per line: name, quantity. Example: Rice 5kg, 3', itemsExample: 'Basmati rice 5kg, 3',
    footer: 'Review return', menuPath: 'Goods Receipt, then Return to supplier', noun: 'return',
  },
};

export const isListDocKind = (value: string): value is ListDocKind => Object.hasOwn(LIST_DOCS, value);

export const LIST_ITEMS_MAX_CHARS = 600;
export const LIST_DOC_FLOW_KEYS: readonly ListDocKind[] = ['stock_count', 'customer_return', 'supplier_return'];

/** The field names a form of this kind sends back, in the order it shows them. */
export function listDocFields(spec: ListDocSpec): string[] {
  return [...(spec.party ? [spec.party] : []), ...(spec.warehouse ? ['warehouse'] : []), 'items', 'remarks'];
}

/** What is sent with the message to fill the screen. Only the keys this kind's screen declares. */
export type ListDocData = {
  parties?: Array<{ id: string; title: string }>;
  warehouses?: Array<{ id: string; title: string }>;
  init_party?: string;
  init_warehouse?: string;
  init_items: string;
  init_remarks: string;
};

const PARTY_LABEL = { customer: 'Customer', supplier: 'Supplier' } as const;

/** The Flow JSON of one kind. Endpoint-free, one terminal screen, like the other forms. */
export function listDocFlowJson(kind: ListDocKind) {
  const spec = LIST_DOCS[kind];
  const data: Record<string, unknown> = {
    ...(spec.party ? { parties: optionList([{ id: `${spec.party}-1`, title: spec.party === 'customer' ? 'Kumar Stores' : 'Anand Foods' }]), init_party: text(`${spec.party}-1`) } : {}),
    ...(spec.warehouse ? { warehouses: optionList([{ id: 'warehouse-1', title: 'Main warehouse' }]), init_warehouse: text('warehouse-1') } : {}),
    init_items: text(spec.itemsExample),
    init_remarks: text(''),
  };
  const fields = listDocFields(spec);
  return {
    version: FLOW_JSON_VERSION,
    screens: [
      {
        id: spec.screen,
        title: spec.title,
        terminal: true,
        success: true,
        data,
        layout: {
          type: 'SingleColumnLayout',
          children: [
            { type: 'TextHeading', text: spec.title },
            { type: 'TextBody', text: spec.body },
            ...(spec.party ? [dropdown(PARTY_LABEL[spec.party], spec.party, 'parties', 'init_party', { required: true })] : []),
            ...(spec.warehouse ? [dropdown('Warehouse', 'warehouse', 'warehouses', 'init_warehouse', { required: true })] : []),
            textArea('Items', 'items', 'init_items', { required: true, 'max-length': String(LIST_ITEMS_MAX_CHARS), 'helper-text': spec.itemsHelper }),
            textInput('Remarks (optional)', 'remarks', 'init_remarks', { required: false, 'input-type': 'text', 'max-chars': '120' }),
            completeFooter(spec.footer, fields),
          ],
        },
      },
    ],
  };
}

/** What the form offered: ids only. The database is asked again for everything that matters. */
export type ListDocOffer = { parties?: string[]; warehouses?: string[] };

export type ListDocAnswer = { partyId: string | null; warehouseId: string | null; lines: ItemLine[]; itemsText: string; truncated: boolean; remarks: string };

export type ListDocPrefill = Partial<{ partyId: string; warehouseId: string; items: string; remarks: string }>;

export type ListDocCheck = { ok: true; value: ListDocAnswer } | { ok: false; problems: string[]; prefill: ListDocPrefill };

const MAX_ITEMS_CHARS = 5_000;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * Checks what a list-document form sent: the person and the warehouse (where the kind has them) must be ones the form offered, and
 * the items must have at least one line. A line whose quantity was not clearly given is not a problem here: the draft says so and the
 * person fixes it in the chat (a count of 0 is a real count).
 */
export function checkListDocAnswer(spec: ListDocSpec, raw: Record<string, unknown>, offered: ListDocOffer | null): ListDocCheck {
  const problems: string[] = [];
  const prefill: ListDocPrefill = {};

  let partyId: string | null = null;
  if (spec.party) {
    const id = str(raw[spec.party]);
    if (id && (!offered || (offered.parties ?? []).includes(id))) {
      partyId = id;
      prefill.partyId = id;
    } else problems.push(`Choose a ${spec.party} from the list.`);
  }
  let warehouseId: string | null = null;
  if (spec.warehouse) {
    const id = str(raw.warehouse);
    if (id && (!offered || (offered.warehouses ?? []).includes(id))) {
      warehouseId = id;
      prefill.warehouseId = id;
    } else problems.push('Choose a warehouse from the list.');
  }

  const itemsText = typeof raw.items === 'string' ? raw.items : '';
  const parsed = itemsText.length > MAX_ITEMS_CHARS ? { lines: [], truncated: false } : parseItemLines(itemsText);
  if (itemsText.trim()) prefill.items = itemsText.trim().slice(0, MAX_ITEMS_CHARS);
  if (parsed.lines.length === 0) problems.push(`List at least one item, one per line, for example: ${spec.itemsExample}`);

  const remarks = str(raw.remarks);
  if (remarks.length > 200) problems.push('Remarks are too long (200 letters at most).');
  else if (remarks) prefill.remarks = remarks;

  if (problems.length > 0) return { ok: false, problems, prefill };
  return { ok: true, value: { partyId, warehouseId, lines: parsed.lines, itemsText: itemsText.trim().slice(0, MAX_ITEMS_CHARS), truncated: parsed.truncated, remarks } };
}
