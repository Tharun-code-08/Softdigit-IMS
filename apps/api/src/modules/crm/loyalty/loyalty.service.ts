import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditAction, CrmSetupState, Prisma } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { TenantContext } from '../../../common/tenant/tenant-context';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate } from '../../../common/utils/business-date';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { managesShop, type CrmScope } from '../access/crm-access';
import { LeadsService } from '../leads/leads.service';
import { timed } from '../report-builder/report-limits';
import { CrmSetupService } from '../setup/crm-setup.service';
import type { LoyaltyRule } from '../setup/crm-setup.schema';
import { balanceOn, lastDay } from './points';
import type { CorrectPointsDto, UsePointsDto } from './loyalty.dto';

type Tx = Prisma.TransactionClient;
const SHOWN = 100;
const dayOf = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Points for purchases (#1176), counted from the invoices there are. Nothing here changes an invoice, a price or a payment:
 * that points were used is only written down. A sale is one line, however often it is looked at, and a return or a void
 * changes that line.
 */
@Injectable()
export class LoyaltyService {
  private readonly logger = new Logger(LoyaltyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly setups: CrmSetupService,
    private readonly modules: ModuleAccessService,
    private readonly audit: AuditService,
  ) {}

  async of(user: RequestUser, customerId: string) {
    const { scope, rule, customer } = await this.open(user, customerId);
    await this.count(scope.companyId, rule, customerId);
    return this.answer(this.prisma, scope, customer, rule);
  }

  /** Staff write down that points were used. */
  async use(user: RequestUser, customerId: string, { points, note, key }: UsePointsDto) {
    return this.write(user, customerId, { kind: 'USED', points: -points, note: note || null, key });
  }

  /** A manager puts something right: with the reason, which stays. */
  async correct(user: RequestUser, customerId: string, { points, note, key }: CorrectPointsDto) {
    return this.write(user, customerId, { kind: 'CORRECTION', points, note, key });
  }

  /** Every hour, for every company that has it on. */
  async sweep(): Promise<number> {
    const companies = await TenantContext.runWithSystemAccess(async () => await this.prisma.crmSetupVersion.findMany({ where: { state: CrmSetupState.PUBLISHED, document: { path: ['features', 'loyalty'], equals: true } }, distinct: ['companyId'], select: { companyId: true } }));
    let counted = 0;
    for (const { companyId } of companies) {
      await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
        const { document } = await this.setups.live(companyId);
        if (document.features.loyalty && (await this.modules.isEnabled(companyId, null, 'crm'))) counted += await this.count(companyId, document.loyalty);
      }).catch((error: unknown) => this.logger.error(`Points of company ${companyId} were not counted: ${error instanceof Error ? error.message : String(error)}`));
    }
    return counted;
  }

  // ── inside ────────────────────────────────────────────────────────────────

  private async open(user: RequestUser, customerId: string) {
    if (user.apiKeyId || user.supportSessionId) throw new ForbiddenException('This is not for API keys or support access');
    const { scope, setup } = await this.leads.open(user);
    const customer = await this.prisma.customer.findFirst({ where: { id: customerId, customerCode: { not: 'WALK-IN' }, shop: { companyId: scope.companyId, ...(scope.company ? {} : { id: { in: scope.shopIds } }) } }, select: { id: true, customerName: true, shopId: true } });
    if (!customer) throw new NotFoundException('Customer not found');
    if (!holdsPermission(user.shopPermissions?.[customer.shopId] ?? user.permissions, 'shop:read')) throw new ForbiddenException('You may not see customers');
    return { scope, rule: setup.loyalty, customer };
  }

  private async write(user: RequestUser, customerId: string, line: { kind: 'USED' | 'CORRECTION'; points: number; note: string | null; key: string }) {
    const { scope, rule, customer } = await this.open(user, customerId);
    if (line.kind === 'CORRECTION' && !managesShop(scope, customer.shopId)) throw new ForbiddenException('Only a manager of this shop corrects points');
    await this.count(scope.companyId, rule, customerId);
    const today = dayOf(businessDate(new Date(), await companyTimeZone(this.prisma, scope.companyId)));
    const sourceKey = `typed:${line.key}`;
    const written = await this.prisma.$transaction(async (tx) => {
      // Two tills at once must not use the same points.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`crm-points:${customerId}`}))`;
      if ((await tx.crmLoyaltyEntry.count({ where: { companyId: scope.companyId, sourceKey } })) > 0) return false;
      const { balance } = balanceOn(await this.lines(tx, customerId), today);
      if (line.points < 0 && -line.points > balance) throw new BadRequestException({ code: 'NOT_ENOUGH_POINTS', message: `There are ${Math.max(0, balance)} points` });
      const expiresOn = line.points > 0 ? lastDay(today, rule.expiryMonths) : null;
      await tx.crmLoyaltyEntry.create({ data: { companyId: scope.companyId, shopId: customer.shopId, customerId, kind: line.kind, points: line.points, onDay: new Date(today), expiresOn: expiresOn ? new Date(expiresOn) : null, sourceKey, note: line.note, createdById: user.id } });
      return true;
    });
    if (written) await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'crm_loyalty', entityId: customerId, metadata: { kind: line.kind, points: line.points } });
    return this.answer(this.prisma, scope, customer, rule);
  }

  private async lines(db: Tx | PrismaService, customerId: string) {
    const rows = await db.crmLoyaltyEntry.findMany({ where: { customerId }, orderBy: [{ onDay: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], select: { points: true, onDay: true, expiresOn: true } });
    return rows.map((row) => ({ points: row.points, onDay: dayOf(row.onDay), expiresOn: row.expiresOn && dayOf(row.expiresOn) }));
  }

  private async answer(db: PrismaService, scope: CrmScope, customer: { id: string; customerName: string; shopId: string }, rule: LoyaltyRule) {
    const today = dayOf(businessDate(new Date(), await companyTimeZone(db, scope.companyId)));
    const [lines, rows] = await Promise.all([this.lines(db, customer.id), db.crmLoyaltyEntry.findMany({ where: { customerId: customer.id }, orderBy: [{ onDay: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], take: SHOWN })]);
    const people = new Map((await db.user.findMany({ where: { id: { in: rows.flatMap((row) => row.createdById ?? []) } }, select: { id: true, name: true, email: true } })).map((one) => [one.id, one.name ?? one.email]));
    return {
      customer: { id: customer.id, name: customer.customerName }, ...balanceOn(lines, today), rule, mayCorrect: managesShop(scope, customer.shopId), total: lines.length,
      entries: rows.map((row) => ({ id: row.id, kind: row.kind, points: row.points, onDay: dayOf(row.onDay), expiresOn: row.expiresOn && dayOf(row.expiresOn), about: row.about, note: row.note, by: row.createdById ? (people.get(row.createdById) ?? null) : null })),
    };
  }

  /** Writes what is new and puts right what changed: of one customer before their points are shown, of all of them every hour. */
  private count(companyId: string, rule: LoyaltyRule, customerId?: string): Promise<number> {
    return timed(this.prisma, 30_000, async (tx) => {
      // One after another: two that write the same lines in another order would wait for each other for ever.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`crm-points-of:${companyId}`}))`;
      return (await this.sales(tx, companyId, rule, customerId)) + (await this.referrals(tx, companyId, rule, customerId));
    }, 'Counting the points took too long');
  }

  /**
   * One line for each issued invoice. What came back is taken off in the share it has of the invoice, with its tax. A line
   * keeps the rate it was first counted with, so a new rule does not change what a customer was told.
   */
  private sales(tx: Tx, companyId: string, rule: LoyaltyRule, customerId?: string): Promise<number> {
    const known = Prisma.sql`EXISTS (SELECT 1 FROM crm_loyalty_entries had WHERE had.company_id = ${companyId}::uuid AND had.source_key = 'invoice:' || i.id::text)`;
    const counts = rule.pointsPer100 > 0 && rule.startsOn ? Prisma.sql`i.invoice_date >= ${rule.startsOn}::date` : Prisma.sql`false`;
    const rate = Math.max(rule.pointsPer100, 1);
    return tx.$executeRaw`
      WITH sold AS (
        SELECT i.id, i.shop_id, i.customer_id, i.invoice_number, i.invoice_date, ${known} AS known,
          CASE WHEN i.status = 'VOID' OR i.total_value <= 0 THEN 0
            ELSE LEAST(1000000, floor((i.total_value - i.tax_amount) * (1 - LEAST(1, GREATEST(i.credited_value, COALESCE(back.amount, 0)) / i.total_value)) / 100))::int END AS hundreds
        FROM invoice_header i
        JOIN shops s ON s.id = i.shop_id AND s.company_id = ${companyId}::uuid
        JOIN customers c ON c.id = i.customer_id AND c.customer_code <> 'WALK-IN'
        LEFT JOIN (
          SELECT n.invoice_id, sum(n.amount) AS amount FROM credit_notes n JOIN shops ns ON ns.id = n.shop_id AND ns.company_id = ${companyId}::uuid
          WHERE n.invoice_id IS NOT NULL AND n.status IN ('ISSUED', 'APPLIED') ${customerId ? Prisma.sql`AND n.customer_id = ${customerId}::uuid` : Prisma.empty}
          GROUP BY n.invoice_id
        ) back ON back.invoice_id = i.id
        WHERE i.status <> 'DRAFT' AND i.kind = 'INVOICE' AND NOT i.is_opening ${customerId ? Prisma.sql`AND i.customer_id = ${customerId}::uuid` : Prisma.empty}
          AND (${counts} OR ${known})
      )
      INSERT INTO crm_loyalty_entries (id, company_id, shop_id, customer_id, kind, points, on_day, expires_on, rate, source_key, about)
      SELECT gen_random_uuid(), ${companyId}::uuid, shop_id, customer_id, 'SALE', hundreds * ${rate}::int, invoice_date, ${this.ends(Prisma.sql`invoice_date`, rule)}, ${rate}::int, 'invoice:' || id::text, invoice_number
      FROM sold WHERE known OR hundreds > 0
      ON CONFLICT (company_id, source_key) DO UPDATE SET points = EXCLUDED.points / EXCLUDED.rate * crm_loyalty_entries.rate, updated_at = now()
      WHERE crm_loyalty_entries.rate IS NOT NULL AND crm_loyalty_entries.points <> EXCLUDED.points / EXCLUDED.rate * crm_loyalty_entries.rate`;
  }

  /** Once for each person who was sent, when they have bought for the first time. Somebody who bought before was no stranger. */
  private async referrals(tx: Tx, companyId: string, rule: LoyaltyRule, customerId?: string): Promise<number> {
    if (rule.referralPoints === 0 || !rule.startsOn) return 0;
    const timeZone = await companyTimeZone(tx, companyId);
    return tx.$executeRaw`
      WITH sent AS (
        SELECT DISTINCT ON (COALESCE(l.customer_id, k.customer_id)) r.customer_id AS sender_id, COALESCE(l.customer_id, k.customer_id) AS buyer_id, (l.created_at AT TIME ZONE ${timeZone})::date AS since
        FROM crm_referrals r JOIN crm_leads l ON l.id = r.lead_id AND l.deleted_at IS NULL JOIN crm_contacts k ON k.id = l.contact_id
        WHERE r.company_id = ${companyId}::uuid AND COALESCE(l.customer_id, k.customer_id) IS NOT NULL
        ORDER BY COALESCE(l.customer_id, k.customer_id), l.created_at, r.id
      ), bought AS (
        SELECT sent.sender_id, sent.buyer_id, sent.since, min(i.invoice_date) AS first_day, bool_or(i.kind = 'INVOICE' AND NOT i.is_opening AND i.credited_value < i.total_value) AS kept
        FROM sent JOIN invoice_header i ON i.customer_id = sent.buyer_id AND i.status NOT IN ('DRAFT', 'VOID')
        GROUP BY sent.sender_id, sent.buyer_id, sent.since
      )
      INSERT INTO crm_loyalty_entries (id, company_id, shop_id, customer_id, kind, points, on_day, expires_on, source_key)
      SELECT gen_random_uuid(), ${companyId}::uuid, c.shop_id, c.id, 'REFERRAL', ${rule.referralPoints}::int, first_day, ${this.ends(Prisma.sql`first_day`, rule)}, 'referral:' || buyer_id::text
      FROM bought JOIN customers c ON c.id = bought.sender_id AND c.customer_code <> 'WALK-IN'
      WHERE kept AND first_day >= since AND first_day >= ${rule.startsOn}::date AND sender_id <> buyer_id ${customerId ? Prisma.sql`AND c.id = ${customerId}::uuid` : Prisma.empty}
      ON CONFLICT (company_id, source_key) DO NOTHING`;
  }

  private ends(from: Prisma.Sql, { expiryMonths }: LoyaltyRule): Prisma.Sql {
    return expiryMonths === null ? Prisma.sql`NULL::date` : Prisma.sql`(${from} + make_interval(months => ${expiryMonths}::int))::date`;
  }
}
