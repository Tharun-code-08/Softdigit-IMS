import { ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { holdsPermission } from '@/common/auth/permission-catalog';
import { ConfigResolverService, type ResolvedConfig } from '@/common/config/config-resolver.service';
import { MODULE_REGISTRY } from '@/common/config/module-registry';
import { ModuleRegistryService } from '@/common/config/module-registry.service';
import type { PlanFeature } from '@/common/plans/plan-config';
import { TenantContext } from '@/common/tenant/tenant-context';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds, requireCompanyId } from '@/common/utils/shop-scope';
import { SubscriptionService } from '@/modules/billing/subscription.service';
import { RECORD_KINDS, RECORD_PAGES, type RecordKind } from '../../../assistant/page-context';
import { AiSettingsService } from '../../../settings/ai-settings.service';
import type { LookedUpRecord } from '../../answer-records';
import { ToolRegistry, type AgentFeatureFlag } from '../tool-registry';
import { fitForModel } from './fit-for-model';
import { RecordFinderService } from './record-finder.service';
import { RecordSourcesService, type RecordReading } from './record-sources.service';

/** Said of a record that is not there and of one that is not for this person, so that nobody learns which of the two it is. */
export const CANNOT_OPEN = "I can't open that record.";

const AREAS: Record<AgentFeatureFlag, string> = { stock: 'stock', sales: 'sales', purchase: 'purchasing' };

/** The kinds whose page also asks for a plan to be read. */
const READ_WITH_PLAN: Partial<Record<RecordKind, PlanFeature>> = { invoice: 'invoices', 'sales-order': 'sales_orders', 'sales-quotation': 'sales_quotations' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const said = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, 100) : '');

/** The records of an answer go beside what the model reads: a symbol is no part of JSON. */
const RECORDS = Symbol('records');
type Opened = { [RECORDS]?: LookedUpRecord[] };

/**
 * `open_record`: one document, customer, supplier or product as its page shows it, for "is this overdue?" and "what is on PO
 * 12?". A tool has one list of rights, so it is offered to whoever may open at least one kind, and the right, the module and
 * the area of the kind that is asked for are checked here, before anything is looked up. Figures that come from elsewhere,
 * such as what a customer owes, need the right and the module of where they come from.
 */
@Injectable()
export class RecordReadToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly sources: RecordSourcesService,
    private readonly finder: RecordFinderService,
    private readonly settings: AiSettingsService,
    private readonly resolver: ConfigResolverService,
    private readonly modules: ModuleRegistryService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'open_record',
      description:
        'Opens ONE record and gives its state, dates, lines, what is still to come, to ship or to pay and how late it is, when a customer was last asked to pay, and the documents that belong to it. Use it for the record whose page the person is on (its kind and id), ' +
        'and for one they name: "what is on PO 12?", "is INV-0042 paid?", "which bills belong to GR-7?". The figures in it are worked out already: never work them out yourself. ' +
        'When it gives `clarify`, ask the person that; when it gives `problem`, tell them that and nothing more.',
      inputSchema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: [...RECORD_KINDS] },
          id: { type: 'string', description: 'The id, when the page or a tool gave it' },
          number: { type: 'string', description: 'Otherwise the number as the person said it ("PO 12"), or the name of a customer, supplier or product' },
          shop_id: { type: 'string', description: 'Only to tell two records of one number apart: the store' },
        },
        required: ['kind'],
      },
      requiredPermission: [...new Set(RECORD_KINDS.flatMap((kind) => RECORD_PAGES[kind].rights))],
      handler: ({ user }, input) => this.open(user, input),
      records: (value) => (value as Opened)[RECORDS] ?? [],
    });
  }

  private async open(user: RequestUser, input: Record<string, unknown>): Promise<object> {
    const wanted = said(input.kind).toLowerCase().replace(/[\s_]+/g, '-');
    const kind = RECORD_KINDS.find((one) => one === wanted);
    if (!kind) return { clarify: 'Which kind of record is it?' };
    const reading = await this.readingAs(user);
    const closed = this.closedTo(user, kind, reading);
    if (closed) return { problem: closed };

    const reader = asReader(user, kind);
    const id = said(input.id);
    const number = said(input.number) || (UUID.test(id) ? '' : id);
    if (!UUID.test(id) && !number) return { clarify: `Which ${RECORD_PAGES[kind].name}?` };
    try {
      const found = UUID.test(id) ? { id: id.toLowerCase() } : await this.finder.find(inShop(reader, said(input.shop_id)), kind, number);
      if (!found) return { problem: await this.whyNot(user, kind) };
      if ('clarify' in found) return found;
      const { view, records } = await this.sources.open(reader, kind, found.id, reading);
      return Object.defineProperty(fitForModel(view) as Opened, RECORDS, { value: records });
    } catch (err) {
      if (err instanceof NotFoundException || err instanceof ForbiddenException) return { problem: await this.whyNot(user, kind) };
      throw err;
    }
  }

  private async readingAs(user: RequestUser): Promise<RecordReading & { flags: Record<string, boolean>; config: ResolvedConfig }> {
    const companyId = requireCompanyId(user);
    const [{ featureFlags: flags }, config] = await Promise.all([
      this.settings.forCompany(companyId),
      TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await this.resolver.resolve({ shopId: user.shopId ?? null })),
    ]);
    const rules = { config, flags };
    return { ...rules, readerOf: (kind) => (this.closedTo(user, kind, rules) ? null : asReader(user, kind)), seesPayments: this.modules.isEnabledInConfig('payments', config), seesRequests: holdsPermission(user.permissions, 'accounting:read') && this.modules.isEnabledInConfig('accounting', config) };
  }

  /** Why this person may open no record of a kind at all, or null when they may. Nothing about a single record is in it. */
  private closedTo(user: RequestUser, kind: RecordKind, { config, flags }: { config: ResolvedConfig; flags: Record<string, boolean> }): string | null {
    const { name, rights, module, area } = RECORD_PAGES[kind];
    if (!rights.some((right) => holdsPermission(user.permissions, right))) return `You don't have access to ${name}s.`;
    if (!this.modules.isEnabledInConfig(module, config)) return `${MODULE_REGISTRY[module].label} is not enabled for this organisation.`;
    if (flags[area] === false) return `The assistant does not answer about ${AREAS[area]} in this organisation.`;
    return null;
  }

  /** The plan closes every record of a kind alike, so it may be named. Anything else is not told apart. */
  private async whyNot(user: RequestUser, kind: RecordKind): Promise<string> {
    const feature = READ_WITH_PLAN[kind];
    try {
      if (feature) await this.subscriptions.assertFeature(requireCompanyId(user), feature);
    } catch (err) {
      if (err instanceof ForbiddenException) return err.message;
      throw err;
    }
    return CANNOT_OPEN;
  }
}

/** The person as the page of that kind knows them: a shop where their role is smaller than that page asks for is left out. */
function asReader(user: RequestUser, kind: RecordKind): RequestUser {
  return { ...user, routePermissions: { all: [], any: RECORD_PAGES[kind].rights } };
}

/** The same person in one shop alone, when one was named. In a shop that is not theirs they find nothing. */
function inShop(reader: RequestUser, shopId: string): RequestUser {
  return shopId ? { ...reader, accessibleShopIds: accessibleShopIds(reader).filter((id) => id === shopId) } : reader;
}
