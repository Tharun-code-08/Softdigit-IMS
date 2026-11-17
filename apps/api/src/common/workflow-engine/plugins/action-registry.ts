import { aKind } from '@/common/integrations/connection-kinds';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { WEBHOOK_PAYLOAD_VERSION, WEBHOOK_VERSION_HEADER } from '@/common/integrations/integration-versions';
import { PrismaService } from '@/prisma/prisma.service';
import { ActionSpec } from '../graph/graph-types';
import { AssistantService } from '../assistant/assistant.service';
import { DocumentPdfService } from '@/common/pdf/document-pdf.service';
import { OPEN_CONTRACT, type Contract } from './contract';
import { renderTemplate, templateRoots, type TemplateFields, type TemplateRoot } from './payload-template';
import { loadTemplateFields, type TemplateRun } from './template-fields';
import { assertAllowedUrl, EgressBlockedError, egressPolicyFromEnv, safePostJson, type EgressPolicy, type SafePostDeps } from '@/common/net/safe-egress';
import { resolveSecretRefs, SecretVaultService } from '@/modules/secret-vault/secret-vault.service';
import { ConnectionsService } from '@/modules/integrations/connections.service';
import { SHOPIFY_INVENTORY_ACTION, SHOPIFY_PRODUCT_ACTION, ShopifyInventorySyncAction, ShopifyProductSyncAction } from '../connectors/shopify-actions';
import { ShopifyInvoiceSyncAction } from '../connectors/shopify-invoice-action';
import { WOO_INVENTORY_ACTION, WOO_PRODUCT_ACTION, WooInventorySyncAction, WooProductSyncAction } from '../connectors/woocommerce-actions';
import { WooInvoiceSyncAction } from '../connectors/woocommerce-invoice-action';
import { ZohoInvoiceSyncAction } from '../connectors/zoho-invoice-action';
import { ZOHO_INVOICE_ACTION } from '@/common/integrations/zoho/zoho-invoices';
import { RazorpayPaymentLinkSyncAction } from '../connectors/razorpay-payment-link-action';
import { SheetsInvoicesSyncAction, SheetsStockSyncAction } from '../connectors/google-sheets-actions';
import { SHEETS_INVOICES_ACTION, SHEETS_STOCK_ACTION } from '@/common/integrations/google-sheets/google-sheets-syncs';
import { RAZORPAY_PAYMENT_LINK_ACTION } from '@/common/integrations/razorpay/razorpay-payment-links';
import { WOO_INVOICE_ACTION } from '@/common/integrations/woocommerce/woocommerce-invoice-orders';
import { SHOPIFY_INVOICE_ACTION } from '@/common/integrations/shopify/shopify-invoice-orders';
import { SMTP_SEND_ACTION } from '@/common/integrations/smtp/smtp-client';
import { SmtpSendAction } from '../connectors/smtp-send-action';

/** Looks up a vault secret for an outbound call; audited by the vault. */
export type SecretResolver = (name: string, purpose: string) => Promise<string>;

/**
 * A connection's OAuth access, when it has one (#195): `bearer` gives a token
 * (cached, else fetched from the token endpoint after its egress check), and
 * `drop` forgets the cached one after the destination rejected it.
 */
export type ConnectionBearer = {
  bearer(purpose: string): Promise<string>;
  drop(): void;
};

/** A saved integration connection a webhook may target by name (#195); `kind` REST is the only kind a webhook takes. */
export type ConnectionLookup = (
  name: string,
) => Promise<{ kind?: string; baseUrl: string; headers: Record<string, string>; oauth?: ConnectionBearer } | null>;

/** The token endpoint failed; `retryable` when it may answer later. Thrown by ConnectionBearer.bearer. */
export interface TokenFailure extends Error {
  readonly retryable?: boolean;
}

/** A webhook's destination: `url`, or `connection` + optional `path` (base path kept). */
export function webhookTarget(
  params: Readonly<Record<string, unknown>> | undefined,
  connection?: { baseUrl: string; headers: Record<string, string> } | null,
): { url: string; headers: Record<string, string> } {
  const own = asHeaders(params?.headers);
  if (connection) {
    const path = typeof params?.path === 'string' ? params.path : '';
    return { url: `${connection.baseUrl.replace(/\/+$/, '')}${path}`, headers: { ...connection.headers, ...own } };
  }
  return { url: typeof params?.url === 'string' ? params.url : '', headers: own };
}

/**
 * Pluggable Action registry (Plan §1 "Actions", §5). An Action is a unit of work
 * a workflow node performs; ACTION nodes reference one by `type`. Notifications
 * are just one Action — Webhook / CRM / PDF / Approval / AI-Summary register the
 * same way, which is how the engine grows into a general automation platform
 * without being modified.
 */
export interface ActionContext {
  readonly companyId: string;
  readonly customerId?: string;
  readonly invoiceId?: string;
  readonly invoiceNumber?: string;
  /** The product and shop a sync's connector acts on (#195). */
  readonly productId?: string;
  readonly shopId?: string;
  /** The sync a run is for (#195): an inbound import moves its cursor; a Zoho Books invoice sync reads its tax map. */
  readonly syncId?: string;
  readonly balanceDue?: number;
  readonly tone?: string;
  readonly correlationId?: string;
  readonly nodeKey?: string;
  readonly workflowKey?: string;
  readonly workflowVersion?: number;
}

/** Loads the field values a webhook body template uses (see payload-template.ts). */
export type TemplateFieldSource = (run: TemplateRun, roots: ReadonlySet<TemplateRoot>) => Promise<TemplateFields>;

export interface ActionResult {
  readonly performed: boolean;
  readonly detail: string;
  /** A transient failure (network, 5xx, 429) worth retrying; anything else is final. */
  readonly retryable?: boolean;
  readonly providerRef?: string | null;
}

export interface WorkflowAction {
  readonly type: string;
  /** False for registered placeholders that do nothing yet (#190: visible in metadata). */
  readonly executable?: boolean;
  /** Version and parameters (#190); without one, the action takes any parameters. */
  readonly contract?: Contract;
  execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult>;
}

/**
 * Outbound webhook action (Plan §1 Actions: Webhook). Only reaches allowlisted
 * HTTPS hosts on public addresses, through the secure egress guard (#190).
 */
export class WebhookAction implements WorkflowAction {
  readonly type = 'webhook';
  readonly executable = true;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: 'POST the workflow context as JSON to an allowlisted HTTPS endpoint.',
    params: {
      url: { type: 'string', description: 'HTTPS URL on the egress allowlist (or use connection)' },
      connection: { type: 'string', description: 'Name of a saved integration connection, instead of url' },
      path: { type: 'string', description: 'Path appended to the connection base URL, starting with "/"' },
      headers: { type: 'object', description: 'Extra headers; credentials only as {{secret:NAME}}' },
      body: { type: 'object', description: 'JSON to send instead of the workflow context; strings may use fields such as {{invoice.number}} (GET …/workflows/fields)' },
    },
  };
  private readonly logger = new Logger(WebhookAction.name);

  constructor(
    private readonly policy: () => EgressPolicy = () => egressPolicyFromEnv(),
    private readonly deps: SafePostDeps = {},
    private readonly secrets?: SecretResolver,
    private readonly connections?: ConnectionLookup,
    private readonly fields?: TemplateFieldSource,
  ) {}

  /** The body to send: the node's template filled in for this run, else the workflow context. */
  private async payload(params: Readonly<Record<string, unknown>> | undefined, ctx: ActionContext): Promise<unknown> {
    const template = params?.body;
    if (!template || typeof template !== 'object' || Array.isArray(template)) return { version: WEBHOOK_PAYLOAD_VERSION, event: 'workflow.action', context: ctx };
    const roots = templateRoots(template);
    const run: TemplateRun = { ...ctx };
    const values = this.fields ? await this.fields(run, roots) : {};
    return renderTemplate(template, {
      'workflow.key': ctx.workflowKey ?? null,
      'workflow.version': ctx.workflowVersion ?? null,
      'workflow.node': ctx.nodeKey ?? null,
      correlationId: ctx.correlationId ?? null,
      ...values,
    });
  }

  /** Header values may hold {{secret:NAME}} references; they are filled in only here, at send time. */
  private async resolveHeaders(headers: Record<string, string>, ctx: ActionContext): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const purpose = `webhook for workflow v${ctx.workflowVersion ?? '?'} node ${ctx.nodeKey ?? '?'} (correlation ${ctx.correlationId ?? '-'})`;
    for (const [name, value] of Object.entries(headers)) {
      if (!value.includes('{{secret:')) {
        out[name] = value;
        continue;
      }
      if (!this.secrets) throw new Error('the secret vault is not available');
      out[name] = await resolveSecretRefs(value, (secret) => this.secrets!(secret, purpose));
    }
    return out;
  }

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    let connection: Awaited<ReturnType<ConnectionLookup>> = null;
    if (typeof params?.connection === 'string') {
      connection = this.connections ? await this.connections(params.connection) : null;
      // Not retried: the connection was deleted or renamed, which needs a person.
      if (!connection) return { performed: false, detail: `webhook: no connection named ${params.connection}`, retryable: false };
      // A Shopify connection is the store's Admin API, reached only by the Shopify adapter.
      if (connection.kind && connection.kind !== 'REST') {
        return { performed: false, detail: `webhook: ${params.connection} is ${aKind(connection.kind)} connection; a webhook needs a REST connection`, retryable: false };
      }
    }
    const target = webhookTarget(params, connection);
    const url = target.url;
    if (!url) return { performed: false, detail: 'webhook: no url configured' };
    const policy = this.policy();
    // Check the destination first, so no secret is decrypted for a request that would be blocked.
    try {
      assertAllowedUrl(url, policy);
    } catch (err) {
      return { performed: false, detail: `webhook: blocked: ${(err as Error).message}`, retryable: false };
    }
    let headers: Record<string, string>;
    try {
      headers = {
        ...(await this.resolveHeaders(target.headers, ctx)),
        // Attribution: which tenant and run sent this, for the receiver and for support.
        ...(ctx.correlationId ? { 'X-Correlation-Id': ctx.correlationId } : {}),
        // The delivery contract's version (#195), whatever the body: a receiver can refuse one it does not know.
        [WEBHOOK_VERSION_HEADER]: String(WEBHOOK_PAYLOAD_VERSION),
      };
    } catch (err) {
      // Never retried: a missing secret or vault needs a person, and the value is never echoed.
      return { performed: false, detail: `webhook: secret unavailable: ${(err as Error).message}`, retryable: false };
    }
    let body: unknown;
    try {
      body = await this.payload(params, ctx);
    } catch (err) {
      this.logger.warn(`webhook body fields could not be read for company ${ctx.companyId} (correlation ${ctx.correlationId ?? '-'}): ${(err as Error).message}`);
      return { performed: false, detail: 'webhook: could not read the fields for its body', retryable: true };
    }
    const oauth = connection?.oauth;
    const purpose = `webhook for workflow v${ctx.workflowVersion ?? '?'} node ${ctx.nodeKey ?? '?'} (correlation ${ctx.correlationId ?? '-'})`;
    /** Sends once, with a Bearer token when the connection uses OAuth. A token failure is the result. */
    const send = async (): Promise<{ failed: ActionResult } | { status: number }> => {
      let authed = headers;
      if (oauth) {
        try {
          authed = { ...headers, Authorization: `Bearer ${await oauth.bearer(purpose)}` };
        } catch (err) {
          // The token and the client secret are never echoed; the endpoint's status is.
          return { failed: { performed: false, detail: `webhook: oauth: ${(err as Error).message}`, retryable: (err as TokenFailure).retryable ?? false } };
        }
      }
      return safePostJson(url, body, authed, policy, this.deps);
    };
    try {
      let sent = await send();
      // A token the destination no longer accepts (revoked, or expired early): get a fresh one, once.
      if (oauth && 'status' in sent && sent.status === 401) {
        oauth.drop();
        sent = await send();
      }
      if ('failed' in sent) return sent.failed;
      const { status } = sent;
      if (status < 200 || status >= 300) {
        return { performed: false, detail: `webhook: HTTP ${status}`, retryable: status >= 500 || status === 429 };
      }
      return { performed: true, detail: `webhook: delivered (HTTP ${status})` };
    } catch (err) {
      const blocked = err instanceof EgressBlockedError;
      this.logger.warn(
        `webhook ${blocked ? 'blocked' : 'failed'} for company ${ctx.companyId} (correlation ${ctx.correlationId ?? '-'}, node ${ctx.nodeKey ?? '-'}): ${(err as Error).message}`,
      );
      return { performed: false, detail: `webhook: ${blocked ? 'blocked: ' : ''}${(err as Error).message}`, retryable: !blocked };
    }
  }
}

/** Marker action: customer notification is executed by the dispatch pipeline. */
class NotifyMarkerAction implements WorkflowAction {
  // The dispatch pipeline owns notification options.
  readonly contract: Contract = { ...OPEN_CONTRACT, description: 'Send the customer or in-app notification through the dispatch pipeline.' };
  constructor(readonly type: string) {}
  async execute(): Promise<ActionResult> {
    return { performed: true, detail: `${this.type}: routed via dispatch pipeline` };
  }
}

/** Human-approval gate: signals the executor to park the thread (Plan §7 Phase 7). */
class ApprovalAction implements WorkflowAction {
  readonly type = 'approval';
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: 'Wait until a person approves or declines.',
    params: {
      approverRole: { type: 'string', description: 'Role asked to decide (default OWNER)' },
      description: { type: 'string', description: 'What the approver is asked' },
    },
  };
  async execute(): Promise<ActionResult> {
    return { performed: true, detail: 'approval: awaiting human decision' };
  }
}

/** Deferred integrations — registered so graphs referencing them are valid. */
class DeferredAction implements WorkflowAction {
  readonly executable = false;
  readonly contract: Contract = { ...OPEN_CONTRACT, description: 'Not implemented yet; does nothing.' };
  constructor(readonly type: string) {}
  async execute(): Promise<ActionResult> {
    return { performed: false, detail: `${this.type}: integration not yet implemented (deferred)` };
  }
}

function asHeaders(v: unknown): Record<string, string> {
  if (v && typeof v === 'object') {
    const out: Record<string, string> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (typeof val === 'string') out[k] = val;
    }
    return out;
  }
  return {};
}

/** Real AI-summary action: creates an assistant summary proposal (pending approval). */
class AiSummaryAction implements WorkflowAction {
  readonly type = 'ai.summary';
  readonly contract: Contract = { version: 1, strict: true, params: {}, description: 'Propose an AI summary of the invoice (pending human approval).' };
  constructor(private readonly assistant: AssistantService) {}
  async execute(ctx: ActionContext): Promise<ActionResult> {
    if (!ctx.invoiceId) return { performed: false, detail: 'ai.summary: no entity to summarise' };
    await this.assistant.proposeSummary(ctx.companyId, 'invoice', ctx.invoiceId);
    return { performed: true, detail: 'ai.summary: summary proposed (pending human approval)' };
  }
}

/** Real PDF action: renders the invoice PDF via the document PDF platform. */
class PdfGenerateAction implements WorkflowAction {
  readonly type = 'pdf.generate';
  readonly contract: Contract = { version: 1, strict: true, params: {}, description: 'Render the invoice PDF.' };
  private readonly logger = new Logger(PdfGenerateAction.name);
  constructor(private readonly pdf: DocumentPdfService) {}
  async execute(ctx: ActionContext): Promise<ActionResult> {
    if (!ctx.invoiceId) return { performed: false, detail: 'pdf.generate: no invoice to render' };
    try {
      const result = await this.pdf.renderInvoicePdfById(ctx.invoiceId);
      return { performed: true, detail: `pdf.generate: rendered ${result.filename}` };
    } catch (err) {
      this.logger.warn(`pdf.generate failed for ${ctx.invoiceId}: ${(err as Error).message}`);
      return { performed: false, detail: `pdf.generate: ${(err as Error).message}` };
    }
  }
}

/** Real CRM action: appends to the in-ERP customer activity log. */
class CrmUpdateAction implements WorkflowAction {
  readonly type = 'crm.update';
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: "Add an entry to the customer's activity log.",
    params: {
      note: { type: 'string', description: 'Text of the entry (default: a dunning note)' },
      type: { type: 'string', description: 'Activity type (default dunning-contact)' },
    },
  };
  constructor(private readonly prisma: PrismaService) {}
  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    if (!ctx.customerId) return { performed: false, detail: 'crm.update: no customer in context' };
    const note =
      typeof params?.note === 'string'
        ? params.note
        : `Dunning ${ctx.tone ?? 'contact'}${ctx.invoiceNumber ? ` for ${ctx.invoiceNumber}` : ''}`;
    await this.prisma.customerActivity.create({
      data: {
        companyId: ctx.companyId,
        customerId: ctx.customerId,
        type: typeof params?.type === 'string' ? params.type : 'dunning-contact',
        note,
        refType: ctx.invoiceId ? 'invoice' : null,
        refId: ctx.invoiceId ?? null,
      },
    });
    return { performed: true, detail: 'crm.update: customer activity logged' };
  }
}

@Injectable()
export class ActionRegistry {
  private readonly actions = new Map<string, WorkflowAction>();

  constructor(
    @Optional() assistant?: AssistantService,
    @Optional() pdf?: DocumentPdfService,
    @Optional() prisma?: PrismaService,
    @Optional() vault?: SecretVaultService,
    @Optional() connections?: ConnectionsService,
  ) {
    for (const a of [
      new WebhookAction(
        undefined,
        undefined,
        vault ? (name, purpose) => vault.reveal(name, purpose) : undefined,
        connections ? (name) => connections.lookup(name) : undefined,
        prisma ? (run, roots) => loadTemplateFields(prisma, run, roots) : undefined,
      ),
      new NotifyMarkerAction('notify.customer'),
      new NotifyMarkerAction('notify.in-app'),
      new ApprovalAction(),
      prisma ? new CrmUpdateAction(prisma) : new DeferredAction('crm.update'),
      pdf ? new PdfGenerateAction(pdf) : new DeferredAction('pdf.generate'),
      assistant ? new AiSummaryAction(assistant) : new DeferredAction('ai.summary'),
      // The Shopify syncs (#195): their HTTP client is the connections', so tests fake one place.
      ...(prisma && connections
        ? [ShopifyProductSyncAction, ShopifyInventorySyncAction, ShopifyInvoiceSyncAction].map((A) => new A({ prisma, connections: (name) => connections.lookup(name), http: () => connections.deps }))
        : [new DeferredAction(SHOPIFY_PRODUCT_ACTION), new DeferredAction(SHOPIFY_INVENTORY_ACTION), new DeferredAction(SHOPIFY_INVOICE_ACTION)]),
      // The WooCommerce syncs (#195), the same way.
      ...(prisma && connections
        ? [WooProductSyncAction, WooInventorySyncAction, WooInvoiceSyncAction].map((A) => new A({ prisma, connections: (name) => connections.lookup(name), http: () => connections.deps }))
        : [new DeferredAction(WOO_PRODUCT_ACTION), new DeferredAction(WOO_INVENTORY_ACTION), new DeferredAction(WOO_INVOICE_ACTION)]),
      // The Zoho Books invoice sync (#195), the same way.
      prisma && connections
        ? new ZohoInvoiceSyncAction({ prisma, connections: (name) => connections.lookup(name), http: () => connections.deps })
        : new DeferredAction(ZOHO_INVOICE_ACTION),
      // Razorpay payment links for invoices (#195), the same way.
      prisma && connections
        ? new RazorpayPaymentLinkSyncAction({ prisma, connections: (name) => connections.lookup(name), http: () => connections.deps })
        : new DeferredAction(RAZORPAY_PAYMENT_LINK_ACTION),
      // The Google Sheets invoice and stock syncs (#195), the same way. The product import is its own module's.
      ...(prisma && connections
        ? [SheetsInvoicesSyncAction, SheetsStockSyncAction].map((A) => new A({ prisma, connections: (name) => connections.lookup(name), http: () => connections.deps }))
        : [new DeferredAction(SHEETS_INVOICES_ACTION), new DeferredAction(SHEETS_STOCK_ACTION)]),
      // Email through the company's own mail server (#195): its transport is the connections', so tests fake one place.
      connections
        ? new SmtpSendAction({
            connections: (name) => connections.lookup(name),
            smtp: () => connections.smtpDeps,
            fields: prisma ? (run, roots) => loadTemplateFields(prisma, run, roots) : undefined,
          })
        : new DeferredAction(SMTP_SEND_ACTION),
    ]) {
      this.register(a);
    }
  }

  register(action: WorkflowAction): void {
    this.actions.set(action.type, action);
  }

  has(type: string): boolean {
    return this.actions.has(type);
  }

  /** True when the action is registered and actually does something (not a deferred placeholder). */
  isExecutable(type: string): boolean {
    const action = this.actions.get(type);
    return Boolean(action) && action!.executable !== false;
  }

  /** The contract a node using this action is checked against. */
  contractOf(type: string): Contract | undefined {
    const action = this.actions.get(type);
    return action ? (action.contract ?? OPEN_CONTRACT) : undefined;
  }

  /** Registered actions: whether each one actually does anything, its version and parameters. */
  describe(): { type: string; executable: boolean; version: number; description: string; params: Contract['params']; strict: boolean }[] {
    return [...this.actions.values()]
      .map((a) => {
        const c = a.contract ?? OPEN_CONTRACT;
        return { type: a.type, executable: a.executable !== false, version: c.version, description: c.description, params: c.params, strict: c.strict };
      })
      .sort((a, b) => a.type.localeCompare(b.type));
  }

  /** Execute a spec's action; an unregistered type is a safe no-op. */
  async execute(spec: ActionSpec, ctx: ActionContext): Promise<ActionResult> {
    const action = this.actions.get(spec.type);
    if (!action) return { performed: false, detail: `no action registered for "${spec.type}"` };
    return action.execute(ctx, spec.params);
  }
}
