import { ADD_PRODUCT_FLOW, ADD_PRODUCT_FLOW_JSON } from './add-product.flow';
import { EDIT_PRODUCT_FLOW, EDIT_PRODUCT_FLOW_JSON } from './edit-product.flow';
import { checkFlowJson } from './flow-json-limits';
import { formInitData, withFormInit } from './form-init';
import { PURCHASE_ORDER_FLOW, PURCHASE_ORDER_FLOW_JSON } from './purchase-order.flow';
import { INVOICE_FLOW, INVOICE_FLOW_JSON } from './invoice.flow';
import { FILL_DRAFT_FLOW, FILL_DRAFT_FLOW_JSON } from './fill-draft.flow';
import { LIST_DOCS, LIST_DOC_FLOW_KEYS, listDocFlowJson } from './list-document';
import { STOCK_TRANSFER_FLOW, STOCK_TRANSFER_FLOW_JSON } from './stock-transfer.flow';
import { WRITE_OFF_FLOW, WRITE_OFF_FLOW_JSON } from './write-off.flow';
import { GOODS_ISSUE_V2_FLOW, GOODS_ISSUE_V2_FLOW_JSON } from './goods-issue-v2/goods-issue-v2.flow';
import { SUPPLIER_RETURN_V2_FLOW, SUPPLIER_RETURN_V2_FLOW_JSON } from './supplier-return-v2/supplier-return-v2.flow';
import { PURCHASE_ORDER_V2_FLOW, PURCHASE_ORDER_V2_FLOW_JSON } from './purchase-order-v2/purchase-order-v2.flow';
import { SALES_ORDER_FLOW, SALES_ORDER_FLOW_JSON } from './sales-order.flow';
import { RECEIVE_GOODS_FLOW, RECEIVE_GOODS_FLOW_JSON } from './receive-goods.flow';

/** One form the platform publishes: its Flow JSON, its name at Meta, and the setting that holds its Flow id once it exists. */
export type FlowDefinition = {
  key: string;
  name: string;
  json: unknown;
  idSetting: string;
  categories: string[];
  /** Served live by the Flow endpoint: Meta needs the endpoint's address on the Flow before it can be published. */
  live?: boolean;
};

/**
 * Every form. A small fix is an edit of the same Flow (it returns to Draft until published again; messages already sent keep their
 * old content). Bump the `_v1` in the name only for a significant change, which creates a new Flow (Meta's lifecycle guide).
 */
export const FLOW_CATALOGUE: FlowDefinition[] = [
  { key: ADD_PRODUCT_FLOW, name: 'softdigit_add_product_v1', json: ADD_PRODUCT_FLOW_JSON, idSetting: 'WHATSAPP_FLOW_ADD_PRODUCT_ID', categories: ['OTHER'] },
  { key: EDIT_PRODUCT_FLOW, name: 'softdigit_edit_product_v1', json: EDIT_PRODUCT_FLOW_JSON, idSetting: 'WHATSAPP_FLOW_EDIT_PRODUCT_ID', categories: ['OTHER'] },
  { key: PURCHASE_ORDER_FLOW, name: 'softdigit_purchase_order_v1', json: PURCHASE_ORDER_FLOW_JSON, idSetting: 'WHATSAPP_FLOW_PURCHASE_ORDER_ID', categories: ['OTHER'] },
  { key: SALES_ORDER_FLOW, name: 'softdigit_sales_order_v1', json: SALES_ORDER_FLOW_JSON, idSetting: 'WHATSAPP_FLOW_SALES_ORDER_ID', categories: ['OTHER'] },
  { key: INVOICE_FLOW, name: 'softdigit_invoice_v1', json: INVOICE_FLOW_JSON, idSetting: 'WHATSAPP_FLOW_INVOICE_ID', categories: ['OTHER'] },
  { key: STOCK_TRANSFER_FLOW, name: 'softdigit_stock_transfer_v1', json: STOCK_TRANSFER_FLOW_JSON, idSetting: 'WHATSAPP_FLOW_STOCK_TRANSFER_ID', categories: ['OTHER'] },
  { key: WRITE_OFF_FLOW, name: 'softdigit_write_off_v1', json: WRITE_OFF_FLOW_JSON, idSetting: 'WHATSAPP_FLOW_WRITE_OFF_ID', categories: ['OTHER'] },
  ...LIST_DOC_FLOW_KEYS.map((kind) => ({ key: kind, name: `softdigit_${kind}_v1`, json: listDocFlowJson(kind), idSetting: LIST_DOCS[kind].settingKey, categories: ['OTHER' as const] })),
  { key: FILL_DRAFT_FLOW, name: 'softdigit_fill_draft_v1', json: FILL_DRAFT_FLOW_JSON, idSetting: 'WHATSAPP_FLOW_FILL_DRAFT_ID', categories: ['OTHER'] },
  { key: RECEIVE_GOODS_FLOW, name: 'softdigit_receive_goods_v1', json: RECEIVE_GOODS_FLOW_JSON, idSetting: 'WHATSAPP_FLOW_RECEIVE_GOODS_ID', categories: ['OTHER'] },
  // The live three-screen purchase order form. Its own Flow and key: the single-screen form above stays until this one has been tried.
  { key: PURCHASE_ORDER_V2_FLOW, name: 'softdigit_purchase_order_v2', json: PURCHASE_ORDER_V2_FLOW_JSON, idSetting: 'WHATSAPP_FLOW_PURCHASE_ORDER_V2_ID', categories: ['OTHER'], live: true },
  // The live goods issue form: stock leaving a store, as a draft to approve in the chat.
  { key: GOODS_ISSUE_V2_FLOW, name: 'softdigit_goods_issue_v2', json: GOODS_ISSUE_V2_FLOW_JSON, idSetting: 'WHATSAPP_FLOW_GOODS_ISSUE_V2_ID', categories: ['OTHER'], live: true },
  // The live supplier return form: goods going back against a posted goods receipt, as a draft to approve in the chat.
  { key: SUPPLIER_RETURN_V2_FLOW, name: 'softdigit_supplier_return_v2', json: SUPPLIER_RETURN_V2_FLOW_JSON, idSetting: 'WHATSAPP_FLOW_SUPPLIER_RETURN_V2_ID', categories: ['OTHER'], live: true },
];

/** The form's JSON as it goes to Meta: its fields in a Form whose starting values come from `init_values` (form-init.ts). */
/**
 * The forms a run covers: all of them, or only those named (`--only goods_issue_v2,supplier_return_v2`). Naming the forms is how a
 * new form is put at Meta without uploading the others again: uploading JSON returns a published Flow to Draft, so a run over every
 * form would touch the forms people are using. An unknown name is refused rather than ignored.
 */
export function selectForms(only: readonly string[] | undefined, catalogue: FlowDefinition[] = FLOW_CATALOGUE): FlowDefinition[] {
  if (!only || only.length === 0) return catalogue;
  const unknown = only.filter((key) => !catalogue.some((d) => d.key === key));
  if (unknown.length > 0) throw new Error(`No such form: ${unknown.join(', ')}. The forms are: ${catalogue.map((d) => d.key).join(', ')}.`);
  return catalogue.filter((d) => only.includes(d.key));
}

export function publishedJson(def: FlowDefinition): unknown {
  return withFormInit(def.json);
}

/** A message's data for a form as published: empty starting values left out, so required fields open without a red warning. */
export function messageData(flowKey: string, screen: string, data: Record<string, unknown>): Record<string, unknown> {
  const def = FLOW_CATALOGUE.find((d) => d.key === flowKey);
  return def ? formInitData(def.json, screen, data) : data;
}

/** What Meta says is wrong with a Flow JSON, as its API returns it. */
export type MetaValidationError = { error?: string; error_type?: string; message?: string; line_start?: number; column_start?: number; pointers?: Array<{ path?: string }> };

export type PublishResult = { flowId: string; validationErrors: MetaValidationError[]; published: boolean };

type Fetch = typeof fetch;

/** A call to Meta that did not succeed, with Meta's own words. */
export class FlowApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/**
 * Creates, updates and publishes Flows through Meta's Flows API (Graph API): the three requests are documented at
 * developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/flowsapi. A new Flow starts as a draft;
 * uploading Flow JSON returns Meta's validation errors; publishing needs none left. Nothing here runs in the app: it is
 * used by `npm run whatsapp:flows`.
 */
export class FlowPublisher {
  constructor(
    private readonly settings: { baseUrl: string; token: string; wabaId: string; /** The Flow endpoint's public address, for the forms served live. */ endpointUri?: string },
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  /** Creates a draft Flow with this JSON. */
  async create(def: FlowDefinition): Promise<{ flowId: string; validationErrors: MetaValidationError[] }> {
    const body = await this.request('POST', `${this.settings.wabaId}/flows`, JSON.stringify({ name: def.name, categories: def.categories, flow_json: JSON.stringify(def.json), ...(def.live && this.settings.endpointUri ? { endpoint_uri: this.settings.endpointUri } : {}) }), 'application/json');
    if (typeof body.id !== 'string' || !body.id) throw new FlowApiError('Meta did not return a Flow id', 502);
    return { flowId: body.id, validationErrors: errorsOf(body) };
  }

  /** Replaces the Flow JSON of a draft Flow. */
  async updateJson(flowId: string, json: unknown): Promise<MetaValidationError[]> {
    const form = new FormData();
    form.append('file', new Blob([JSON.stringify(json)], { type: 'application/json' }), 'flow.json');
    form.append('name', 'flow.json');
    form.append('asset_type', 'FLOW_JSON');
    return errorsOf(await this.request('POST', `${encodeURIComponent(flowId)}/assets`, form));
  }

  /** Sets the address Meta calls for a form served live (Meta's Flows API: `endpoint_uri` on the Flow). */
  async updateEndpoint(flowId: string, endpointUri: string): Promise<void> {
    await this.request('POST', encodeURIComponent(flowId), JSON.stringify({ endpoint_uri: endpointUri }), 'application/json');
  }

  /** Publishes the draft. Meta refuses while validation errors remain, or the business is not verified. */
  async publish(flowId: string): Promise<void> {
    const body = await this.request('POST', `${encodeURIComponent(flowId)}/publish`);
    if (body.success !== true) throw new FlowApiError('Meta did not publish the Flow', 502);
  }

  /** The Flow's name and status (DRAFT, PUBLISHED, ...). */
  async status(flowId: string): Promise<{ name: string | null; status: string | null }> {
    const body = await this.request('GET', `${encodeURIComponent(flowId)}?fields=name,status`);
    return { name: typeof body.name === 'string' ? body.name : null, status: typeof body.status === 'string' ? body.status : null };
  }

  /**
   * Puts one definition at Meta: creates it when there is no Flow id yet, otherwise replaces the draft's JSON, and publishes
   * only when asked and Meta found nothing wrong. The JSON is also checked here first, against the limits Meta documents.
   */
  async run(def: FlowDefinition, existingId: string | undefined, publish: boolean): Promise<PublishResult> {
    const json = publishedJson(def);
    const local = checkFlowJson(json);
    if (local.length) throw new Error(`${def.key}: the Flow JSON breaks Meta’s documented limits:\n  - ${local.map((v) => `${v.path || '(root)'}: ${v.message}`).join('\n  - ')}`);
    if (def.live && !this.settings.endpointUri) throw new Error(`${def.key}: this form is served live, so set WHATSAPP_FLOW_ENDPOINT_URL to the endpoint's public address first.`);
    // The address goes on the Flow before its JSON, so Meta can validate a Flow that declares a data endpoint.
    if (def.live && existingId && this.settings.endpointUri) await this.updateEndpoint(existingId, this.settings.endpointUri);
    const done = existingId ? { flowId: existingId, validationErrors: await this.updateJson(existingId, json) } : await this.create({ ...def, json });
    let published = false;
    if (publish && done.validationErrors.length === 0) {
      await this.publish(done.flowId);
      published = true;
    }
    return { ...done, published };
  }

  private async request(method: 'GET' | 'POST', path: string, body?: string | FormData, contentType?: string): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${this.settings.baseUrl.replace(/\/+$/, '')}/${path}`, {
      method,
      headers: { authorization: `Bearer ${this.settings.token}`, ...(contentType ? { 'content-type': contentType } : {}) },
      ...(body !== undefined ? { body } : {}),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const error = json.error as { message?: string } | undefined;
      throw new FlowApiError(`Meta refused the request (${res.status}): ${error?.message ?? 'no reason given'}`, res.status);
    }
    return json;
  }
}

function errorsOf(body: Record<string, unknown>): MetaValidationError[] {
  return Array.isArray(body.validation_errors) ? (body.validation_errors as MetaValidationError[]) : [];
}

/** A validation error as one readable line. */
export function describeValidationError(e: MetaValidationError): string {
  const where = e.pointers?.[0]?.path ? ` at ${e.pointers[0].path}` : e.line_start ? ` at line ${e.line_start}` : '';
  return `${e.error ?? 'error'}${where}: ${e.message ?? ''}`.trim();
}
