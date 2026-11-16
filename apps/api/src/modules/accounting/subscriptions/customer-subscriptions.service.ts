import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountingBooksStatus, AuditAction, CustomerSubscriptionPeriodStatus, CustomerSubscriptionStatus, InvoiceStatus, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { assertShopScope } from '../../../common/utils/shop-scope';
import { shopToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { CreateInvoiceDto } from '../../invoices/dto/create-invoice.dto';
import { InvoicesService } from '../../invoices/invoices.service';
import { DocumentNumberService } from '../../stock/document-number.service';
import { toLedgerHttpError } from '../ledger/ledger-posting.service';
import type { SaveBillingPlanDto, SaveCustomerSubscriptionDto } from './dto/customer-subscription.dto';
import { firstStart, type Period, periodFrom, periodLabel, periodsDue, startAfter, startOnOrAfter, type SubscriptionTerms } from './subscription-periods';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const dateOnly = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
const ZERO = new Prisma.Decimal(0);
const { ACTIVE, PAUSED, CANCELLED, ENDED } = CustomerSubscriptionStatus;

const withItems = {
  items: { orderBy: { lineNo: 'asc' }, include: { plan: true } },
  customer: { select: { id: true, customerCode: true, customerName: true } },
  shop: { select: { id: true, shopName: true } },
} satisfies Prisma.CustomerSubscriptionInclude;
type SubscriptionWithItems = Prisma.CustomerSubscriptionGetPayload<{ include: typeof withItems }>;

const periodWithInvoice = { invoice: { select: { id: true, invoiceNumber: true, status: true } } } satisfies Prisma.CustomerSubscriptionPeriodInclude;
type PeriodWithInvoice = Prisma.CustomerSubscriptionPeriodGetPayload<{ include: typeof periodWithInvoice }>;

/** What one period came to. ALREADY: another run invoiced it first. */
type PeriodResult = { status: CustomerSubscriptionPeriodStatus | 'ALREADY'; invoiceNumber?: string; amount?: Prisma.Decimal; reason?: string };
export type BillingRunSummary = {
  invoiced: number;
  /** What the invoices made come to, with GST. */
  total: string;
  failed: { subscriptionNumber: string; customer: string; period: string; reason: string }[];
  /** Subscriptions that reached the limit for one run and still have periods due: run it again. */
  more: number;
};

const termsOf = (row: { frequency: SubscriptionTerms['frequency']; startDate: Date; endDate: Date | null; billInAdvance: boolean }): SubscriptionTerms => ({
  frequency: row.frequency,
  startDate: row.startDate,
  endDate: row.endDate,
  billInAdvance: row.billInAdvance,
});

/** A refusal as a person can read it (a locked period, an inactive customer, a plan the shop's plan does not cover…). */
function reasonOf(error: unknown): string {
  const readable = toLedgerHttpError(error);
  if (readable instanceof HttpException) {
    const body = readable.getResponse();
    const message = typeof body === 'string' ? body : (body as { message?: string | string[] }).message;
    return (Array.isArray(message) ? message.join(', ') : message) ?? readable.message;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Customer subscriptions (accounting roadmap 7.2): billing plans, and customers' subscriptions to them. Each period of
 * a subscription is put on one sales invoice, made the day the period starts (billed in advance) or the day after it
 * ends (in arrears), by the nightly job or "Bill what is due". The invoice is an ordinary one: it is dated the day it
 * is made, numbered, taxed, posted and emailed like any other, and paid like any other.
 *
 * A period that cannot be invoiced is recorded as failed with the reason, can be tried again, and does not hold up the
 * periods after it. These are the tenant's own customers' subscriptions: nothing to do with its plan for this software.
 */
@Injectable()
export class CustomerSubscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly numbers: DocumentNumberService,
    private readonly invoices: InvoicesService,
  ) {}

  // ---------------------------------------------------------------------------------------------------------------
  // Plans

  async listPlans(companyId: string) {
    const rows = await this.prisma.billingPlan.findMany({ where: { companyId }, include: { _count: { select: { items: true } } }, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
    return rows.map((row) => ({ ...planView(row), inUse: row._count.items > 0 }));
  }

  async createPlan(user: RequestUser, companyId: string, dto: SaveBillingPlanDto) {
    const created = await this.uniquePlanName(dto.name, () => this.prisma.billingPlan.create({ data: { companyId, ...planFields(dto), createdById: user.id } }));
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'BILLING_PLAN', entityId: created.id, newValues: { name: created.name, price: created.price.toFixed(2), frequency: created.frequency } });
    return { ...planView(created), inUse: false };
  }

  /** A new price applies from the next invoice of every subscription that follows the plan's price. */
  async updatePlan(user: RequestUser, companyId: string, id: string, dto: SaveBillingPlanDto) {
    const current = await this.prisma.billingPlan.findFirst({ where: { id, companyId }, include: { _count: { select: { items: true } } } });
    if (!current) throw new NotFoundException('Plan not found');
    if (current._count.items && dto.frequency !== current.frequency) {
      throw new ConflictException('Subscriptions are billed on this plan: its period cannot change. Make a new plan instead');
    }
    const updated = await this.uniquePlanName(dto.name, () => this.prisma.billingPlan.update({ where: { id }, data: { ...planFields(dto), updatedById: user.id } }));
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'BILLING_PLAN',
      entityId: id,
      oldValues: { name: current.name, price: current.price.toFixed(2), isActive: current.isActive },
      newValues: { name: updated.name, price: updated.price.toFixed(2), isActive: updated.isActive },
    });
    return { ...planView(updated), inUse: current._count.items > 0 };
  }

  /** Deletes a plan no subscription has; one in use is made inactive instead. */
  async removePlan(user: RequestUser, companyId: string, id: string) {
    const current = await this.prisma.billingPlan.findFirst({ where: { id, companyId }, include: { _count: { select: { items: true } } } });
    if (!current) throw new NotFoundException('Plan not found');
    if (current._count.items) throw new ConflictException('Subscriptions have this plan: make it inactive instead');
    await this.prisma.billingPlan.delete({ where: { id } });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'BILLING_PLAN', entityId: id, oldValues: { name: current.name } });
    return { deleted: true };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Subscriptions

  async list(companyId: string) {
    const rows = await this.prisma.customerSubscription.findMany({
      where: { companyId },
      include: { ...withItems, periods: { orderBy: { periodStart: 'desc' }, take: 1, include: periodWithInvoice } },
      orderBy: [{ status: 'asc' }, { subscriptionNumber: 'desc' }],
    });
    return rows.map((row) => ({ ...view(row), lastPeriod: row.periods[0] ? periodView(row.periods[0]) : null }));
  }

  /** One subscription, with the periods it has been through (latest first). */
  async get(companyId: string, id: string) {
    const row = await this.prisma.customerSubscription.findFirst({
      where: { id, companyId },
      include: { ...withItems, periods: { orderBy: { periodStart: 'desc' }, take: 60, include: periodWithInvoice } },
    });
    if (!row) throw new NotFoundException('Subscription not found');
    return { ...view(row), periods: row.periods.map(periodView) };
  }

  async create(user: RequestUser, companyId: string, dto: SaveCustomerSubscriptionDto) {
    return this.prisma.$transaction(
      async (tx) => {
        const checked = await this.check(tx, user, companyId, dto, null);
        const next = firstStart(checked.terms);
        if (!next) throw new BadRequestException('The end date is before the first day');
        const subscriptionNumber = await this.numbers.nextConfiguredNumber(tx, { shopId: checked.shopId, docType: 'CSUB', date: new Date() });
        const created = await tx.customerSubscription.create({
          data: {
            companyId,
            subscriptionNumber,
            customerId: dto.customerId,
            shopId: checked.shopId,
            ...fields(dto, checked),
            status: ACTIVE,
            nextPeriodStart: next,
            createdById: user.id,
            items: { create: itemRows(companyId, dto) },
          },
          include: withItems,
        });
        await this.audit.logTenant(
          user,
          { action: AuditAction.CREATE, entityType: 'CUSTOMER_SUBSCRIPTION', entityId: created.id, newValues: { subscriptionNumber, customerId: dto.customerId, startDate: iso(created.startDate), frequency: created.frequency } },
          tx,
        );
        return view(created);
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
  }

  /**
   * Changes a subscription (the whole of it is sent). Its customer never changes; its first day and its period (its
   * plans' frequency) are fixed once a period has been through billing. Periods already invoiced stay as they are.
   */
  async update(user: RequestUser, companyId: string, id: string, dto: SaveCustomerSubscriptionDto) {
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.customerSubscription.findFirst({ where: { id, companyId }, include: { periods: { orderBy: { periodStart: 'desc' }, take: 1 } } });
        if (!current) throw new NotFoundException('Subscription not found');
        if (current.status === CANCELLED) throw new ConflictException('A cancelled subscription cannot be changed');
        if (dto.customerId !== current.customerId) throw new BadRequestException("A subscription's customer cannot change: cancel it and make another");
        const checked = await this.check(tx, user, companyId, dto, current.id);
        const last = current.periods[0] ?? null;
        if (last && (checked.terms.frequency !== current.frequency || checked.terms.startDate.getTime() !== current.startDate.getTime())) {
          throw new ConflictException('Periods of this subscription have been through billing: its first day and its plans’ period cannot change');
        }
        // Where it stands: where it stood, or (one that had ended, or has not started) worked out afresh.
        const base = !last ? checked.terms.startDate : (current.nextPeriodStart ?? startAfter({ ...checked.terms, endDate: null }, last.periodStart)!);
        const next = checked.terms.endDate && base.getTime() > checked.terms.endDate.getTime() ? null : base;
        const status = current.status === PAUSED && next ? PAUSED : next ? ACTIVE : ENDED;
        await tx.customerSubscriptionItem.deleteMany({ where: { subscriptionId: id } });
        const updated = await tx.customerSubscription.update({
          where: { id },
          data: { ...fields(dto, checked), status, nextPeriodStart: next, updatedById: user.id, items: { create: itemRows(companyId, dto) } },
          include: withItems,
        });
        await this.audit.logTenant(
          user,
          { action: AuditAction.UPDATE, entityType: 'CUSTOMER_SUBSCRIPTION', entityId: id, newValues: { status, nextPeriodStart: next ? iso(next) : null, endDate: updated.endDate ? iso(updated.endDate) : null } },
          tx,
        );
        return view(updated);
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
  }

  /** Not invoiced until resumed. */
  pause(user: RequestUser, companyId: string, id: string) {
    return this.move(user, companyId, id, [ACTIVE], async () => ({ status: PAUSED }), 'paused');
  }

  /** Carries on from the first period starting today or later: the periods while it was paused are not billed. */
  resume(user: RequestUser, companyId: string, id: string) {
    return this.move(
      user,
      companyId,
      id,
      [PAUSED],
      async (row) => {
        const today = await shopToday(this.prisma, row.shopId);
        const stood = row.nextPeriodStart ?? row.startDate;
        const next = stood.getTime() >= today.getTime() ? stood : startOnOrAfter(termsOf(row), today);
        return { status: next ? ACTIVE : ENDED, nextPeriodStart: next };
      },
      'resumed',
    );
  }

  /** Stops it for good; the invoices it made stay as they are. */
  cancel(user: RequestUser, companyId: string, id: string, reason?: string) {
    return this.move(user, companyId, id, [ACTIVE, PAUSED], async () => ({ status: CANCELLED, nextPeriodStart: null, cancelledAt: new Date(), cancelReason: reason?.trim() || null }), 'cancelled');
  }

  /** Deletes one that never reached billing; one that did is cancelled instead, so its history stays. */
  async remove(user: RequestUser, companyId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.customerSubscription.findFirst({ where: { id, companyId }, include: { _count: { select: { periods: true } } } });
      if (!current) throw new NotFoundException('Subscription not found');
      assertShopScope(user, current.shopId);
      if (current._count.periods) throw new ConflictException('It has been through billing already: cancel it instead, so its history stays');
      await tx.customerSubscription.delete({ where: { id } });
      await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'CUSTOMER_SUBSCRIPTION', entityId: id, oldValues: { subscriptionNumber: current.subscriptionNumber } }, tx);
      return { deleted: true };
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Billing

  /**
   * Invoices every period now due, for each active subscription, oldest first. The nightly job calls it with no
   * person: each invoice is made as whoever last saved its subscription. A person's run leaves out subscriptions of
   * shops they do not work in.
   */
  async runDue(companyId: string, person: RequestUser | null, now: Date = new Date()): Promise<BillingRunSummary> {
    const subscriptions = await this.prisma.customerSubscription.findMany({
      where: { companyId, status: ACTIVE, nextPeriodStart: { not: null } },
      include: withItems,
      orderBy: { subscriptionNumber: 'asc' },
    });
    const summary = { invoiced: 0, total: ZERO, failed: [] as BillingRunSummary['failed'], more: 0 };
    const todayByShop = new Map<string, Date>();
    for (const subscription of subscriptions) {
      if (person && !inScope(person, subscription.shopId)) continue;
      let today = todayByShop.get(subscription.shopId);
      if (!today) todayByShop.set(subscription.shopId, (today = await shopToday(this.prisma, subscription.shopId, now)));
      const due = periodsDue(termsOf(subscription), subscription.nextPeriodStart!, today);
      for (const period of due.periods) {
        tally(summary, subscription, period, await this.billPeriod(subscription, period, person));
        // Paused, cancelled or changed meanwhile: leave the rest to it.
        if (!(await this.advance(subscription, period))) break;
      }
      if (due.more) summary.more += 1;
    }
    return { ...summary, total: summary.total.toFixed(2) };
  }

  /**
   * Bills a period again: one that failed (once what stopped it is put right), or one whose invoice was voided. The
   * subscription must not be cancelled.
   */
  async retry(user: RequestUser, companyId: string, periodId: string): Promise<BillingRunSummary> {
    const row = await this.prisma.customerSubscriptionPeriod.findFirst({ where: { id: periodId, companyId }, include: { ...periodWithInvoice, subscription: { include: withItems } } });
    if (!row) throw new NotFoundException('Period not found');
    assertShopScope(user, row.subscription.shopId);
    if (row.subscription.status === CANCELLED) throw new ConflictException('The subscription is cancelled');
    if (!canBillAgain(row)) throw new ConflictException('Only a period that failed, or whose invoice was voided, can be billed again');
    const freed = await this.prisma.customerSubscriptionPeriod.deleteMany({ where: { id: periodId, status: row.status, invoiceId: row.invoiceId } });
    if (freed.count !== 1) throw new ConflictException('The period changed meanwhile; refresh and retry');
    const summary = { invoiced: 0, total: ZERO, failed: [] as BillingRunSummary['failed'], more: 0 };
    tally(summary, row.subscription, { start: row.periodStart, end: row.periodEnd }, await this.billPeriod(row.subscription, { start: row.periodStart, end: row.periodEnd }, user));
    return { ...summary, total: summary.total.toFixed(2) };
  }

  // ---------------------------------------------------------------------------------------------------------------

  /**
   * Puts one period on an invoice. The period's row is written in the invoice's own transaction and is unique, so a
   * period is invoiced once however many runs reach it; a refusal is recorded with its reason.
   */
  private async billPeriod(subscription: SubscriptionWithItems, period: Period, person: RequestUser | null): Promise<PeriodResult> {
    const actor = person ?? actorFor(subscription);
    const key = { subscriptionId: subscription.id, periodStart: period.start };
    const taken = () => this.prisma.customerSubscriptionPeriod.findUnique({ where: { subscriptionId_periodStart: key }, select: { id: true } });
    if (await taken()) return { status: 'ALREADY' };
    const label = periodLabel(period);
    const service = subscription.spreadRevenue ? { serviceStartDate: iso(period.start), serviceEndDate: iso(period.end) } : {};
    const dto = {
      customerId: subscription.customerId,
      shopId: subscription.shopId,
      paymentTermsTemplateId: subscription.paymentTermsTemplateId ?? undefined,
      remarks: `Subscription ${subscription.subscriptionNumber}, ${label}`,
      items: subscription.items.map((item) => ({
        description: `${item.description ?? item.plan.name}, ${label}`.slice(0, 300),
        quantity: item.quantity.toNumber(),
        unitPrice: (item.unitPrice ?? item.plan.price).toNumber(),
        gstRate: item.plan.gstRate?.toNumber(),
        hsnCode: item.plan.hsnCode ?? undefined,
        ...service,
      })),
    } as CreateInvoiceDto;
    try {
      // Billing for a service the customer already has, so their credit limit does not stop it.
      const invoice = await this.invoices.create(actor, dto, {
        skipCreditLimit: true,
        afterCreate: async (tx, made) => {
          await tx.customerSubscriptionPeriod.create({
            data: { ...key, companyId: subscription.companyId, periodEnd: period.end, status: CustomerSubscriptionPeriodStatus.INVOICED, invoiceId: made.id, amount: made.totalValue },
          });
        },
      });
      return { status: CustomerSubscriptionPeriodStatus.INVOICED, invoiceNumber: invoice.invoiceNumber, amount: new Prisma.Decimal(invoice.totalValue) };
    } catch (error) {
      // Another run invoiced this period meanwhile (its row is unique), or it was refused: record why.
      if (await taken()) return { status: 'ALREADY' };
      const reason = reasonOf(error).slice(0, 500);
      await this.prisma.customerSubscriptionPeriod.createMany({
        data: [{ ...key, companyId: subscription.companyId, periodEnd: period.end, status: CustomerSubscriptionPeriodStatus.FAILED, note: reason }],
        skipDuplicates: true,
      });
      return { status: CustomerSubscriptionPeriodStatus.FAILED, reason };
    }
  }

  /** Moves the subscription past a period it has dealt with (invoiced or failed). */
  private async advance(subscription: SubscriptionWithItems, period: Period) {
    const next = startAfter(termsOf(subscription), period.start);
    const moved = await this.prisma.customerSubscription.updateMany({
      where: { id: subscription.id, status: ACTIVE, nextPeriodStart: period.start },
      data: { nextPeriodStart: next, ...(next ? {} : { status: ENDED }) },
    });
    return moved.count === 1;
  }

  private async move(
    user: RequestUser,
    companyId: string,
    id: string,
    from: CustomerSubscriptionStatus[],
    change: (row: SubscriptionWithItems) => Promise<Prisma.CustomerSubscriptionUncheckedUpdateManyInput & { status: CustomerSubscriptionStatus }>,
    verb: string,
  ) {
    const current = await this.prisma.customerSubscription.findFirst({ where: { id, companyId }, include: withItems });
    if (!current) throw new NotFoundException('Subscription not found');
    assertShopScope(user, current.shopId);
    if (!from.includes(current.status)) throw new ConflictException(`A subscription that is ${current.status.toLowerCase()} cannot be ${verb}`);
    const data = await change(current);
    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.customerSubscription.updateMany({ where: { id, status: current.status }, data: { ...data, updatedById: user.id } });
      if (moved.count !== 1) throw new ConflictException('The subscription changed meanwhile; refresh and retry');
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'CUSTOMER_SUBSCRIPTION', entityId: id, oldValues: { status: current.status }, newValues: { status: data.status } }, tx);
      return view(await tx.customerSubscription.findUniqueOrThrow({ where: { id }, include: withItems }));
    });
  }

  /**
   * The customer is this company's (and, for a new subscription, active); the plans are this company's, of one
   * frequency, and active unless the subscription has them already; the dates are in order.
   */
  private async check(tx: Prisma.TransactionClient, user: RequestUser, companyId: string, dto: SaveCustomerSubscriptionDto, subscriptionId: string | null) {
    const customer = await tx.customer.findFirst({ where: { id: dto.customerId, shop: { companyId } }, select: { shopId: true, isActive: true, customerName: true } });
    if (!customer) throw new BadRequestException('Customer not found');
    assertShopScope(user, customer.shopId);
    if (!subscriptionId && !customer.isActive) throw new BadRequestException(`${customer.customerName} is inactive`);

    const planIds = [...new Set(dto.items.map((item) => item.planId))];
    const plans = await tx.billingPlan.findMany({ where: { id: { in: planIds }, companyId } });
    if (plans.length !== planIds.length) throw new BadRequestException('A plan was not found');
    const had = subscriptionId ? new Set((await tx.customerSubscriptionItem.findMany({ where: { subscriptionId }, select: { planId: true } })).map((i) => i.planId)) : new Set<string>();
    const inactive = plans.find((plan) => !plan.isActive && !had.has(plan.id));
    if (inactive) throw new BadRequestException(`The plan ${inactive.name} is inactive`);
    const frequency = plans[0].frequency;
    const other = plans.find((plan) => plan.frequency !== frequency);
    if (other) throw new BadRequestException(`The plans of one subscription are billed over the same period: ${plans[0].name} is ${words(frequency)}, ${other.name} is ${words(other.frequency)}`);

    const startDate = dateOnly(dto.startDate);
    const endDate = dto.endDate ? dateOnly(dto.endDate) : null;
    if (endDate && endDate < startDate) throw new BadRequestException('The end date is before the first day');

    if (dto.spreadRevenue) {
      const settings = await tx.accountingSettings.findUnique({ where: { companyId }, select: { status: true } });
      if (settings?.status !== AccountingBooksStatus.ACTIVE) throw new BadRequestException('Revenue is spread over each period in the books: activate them first');
    }
    if (dto.paymentTermsTemplateId) {
      const terms = await tx.paymentTermsTemplate.findFirst({ where: { id: dto.paymentTermsTemplateId, companyId }, select: { isActive: true, name: true } });
      if (!terms) throw new BadRequestException('Payment terms not found');
      if (!terms.isActive) throw new BadRequestException(`The payment terms ${terms.name} are inactive`);
    }
    const billInAdvance = dto.billInAdvance ?? true;
    return { shopId: customer.shopId, startDate, endDate, billInAdvance, terms: { frequency, startDate, endDate, billInAdvance } satisfies SubscriptionTerms };
  }

  private async uniquePlanName<T>(name: string, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException(`There is already a plan called ${name.trim()}`);
      throw error;
    }
  }
}

const words = (frequency: string) => frequency.toLowerCase().replace('_', '-');

function planFields(dto: SaveBillingPlanDto) {
  return {
    name: dto.name.trim(),
    description: dto.description?.trim() || null,
    price: new Prisma.Decimal(dto.price),
    frequency: dto.frequency,
    gstRate: dto.gstRate === undefined || dto.gstRate === null ? null : new Prisma.Decimal(dto.gstRate),
    hsnCode: dto.hsnCode?.trim() || null,
    isActive: dto.isActive ?? true,
  };
}

function planView(plan: { id: string; name: string; description: string | null; price: Prisma.Decimal; frequency: string; gstRate: Prisma.Decimal | null; hsnCode: string | null; isActive: boolean }) {
  return {
    id: plan.id,
    name: plan.name,
    description: plan.description,
    price: plan.price.toFixed(2),
    frequency: plan.frequency,
    gstRate: plan.gstRate ? plan.gstRate.toFixed(2) : null,
    hsnCode: plan.hsnCode,
    isActive: plan.isActive,
  };
}

function fields(dto: SaveCustomerSubscriptionDto, checked: { startDate: Date; endDate: Date | null; billInAdvance: boolean; terms: SubscriptionTerms }) {
  return {
    frequency: checked.terms.frequency,
    startDate: checked.startDate,
    endDate: checked.endDate,
    billInAdvance: checked.billInAdvance,
    spreadRevenue: dto.spreadRevenue ?? false,
    paymentTermsTemplateId: dto.paymentTermsTemplateId ?? null,
    remarks: dto.remarks?.trim() || null,
  };
}

function itemRows(companyId: string, dto: SaveCustomerSubscriptionDto) {
  return dto.items.map((item, i) => ({
    companyId,
    lineNo: i + 1,
    planId: item.planId,
    description: item.description?.trim() || null,
    quantity: new Prisma.Decimal(item.quantity ?? 1),
    unitPrice: item.unitPrice === undefined || item.unitPrice === null ? null : new Prisma.Decimal(item.unitPrice),
  }));
}

/** Who the nightly job makes a subscription's invoices as: whoever last saved it, acting in its shop. */
function actorFor(subscription: { companyId: string; shopId: string; createdById: string | null; updatedById: string | null }): RequestUser {
  return {
    id: subscription.updatedById ?? subscription.createdById ?? '',
    companyId: subscription.companyId,
    email: '',
    role: 'OWNER',
    shopId: null,
    tenantShopIds: [subscription.shopId],
    permissions: [],
  } as RequestUser;
}

function inScope(user: RequestUser, shopId: string): boolean {
  try {
    assertShopScope(user, shopId);
    return true;
  } catch {
    return false;
  }
}

/** A failed period, or one whose invoice was voided (or is gone), can be billed again. */
function canBillAgain(period: PeriodWithInvoice): boolean {
  return period.status === CustomerSubscriptionPeriodStatus.FAILED || !period.invoice || period.invoice.status === InvoiceStatus.VOID;
}

function periodView(period: PeriodWithInvoice) {
  return {
    id: period.id,
    periodStart: iso(period.periodStart),
    periodEnd: iso(period.periodEnd),
    status: period.status,
    invoice: period.invoice ? { id: period.invoice.id, invoiceNumber: period.invoice.invoiceNumber, status: period.invoice.status } : null,
    amount: period.amount ? period.amount.toFixed(2) : null,
    note: period.note,
    canBillAgain: canBillAgain(period),
    at: period.createdAt,
  };
}

function view(row: SubscriptionWithItems) {
  const amount = row.items.reduce((sum, item) => sum.add(item.quantity.mul(item.unitPrice ?? item.plan.price)), ZERO);
  const next = row.status === ACTIVE && row.nextPeriodStart ? periodFrom(termsOf(row), row.nextPeriodStart) : null;
  return {
    id: row.id,
    subscriptionNumber: row.subscriptionNumber,
    customer: { id: row.customer.id, code: row.customer.customerCode, name: row.customer.customerName },
    shop: { id: row.shop.id, name: row.shop.shopName },
    frequency: row.frequency,
    startDate: iso(row.startDate),
    endDate: row.endDate ? iso(row.endDate) : null,
    billInAdvance: row.billInAdvance,
    spreadRevenue: row.spreadRevenue,
    paymentTermsTemplateId: row.paymentTermsTemplateId,
    status: row.status,
    /** The period to be invoiced next, and the day its invoice is made. */
    nextPeriod: next ? { start: iso(next.start), end: iso(next.end), invoiceOn: iso(row.billInAdvance ? next.start : new Date(next.end.getTime() + 86_400_000)) } : null,
    remarks: row.remarks,
    cancelledAt: row.cancelledAt,
    cancelReason: row.cancelReason,
    /** For one period, before GST, at the prices as they are now. */
    amount: amount.toFixed(2),
    items: row.items.map((item) => ({
      lineNo: item.lineNo,
      planId: item.planId,
      planName: item.plan.name,
      description: item.description,
      quantity: item.quantity.toString(),
      /** This customer's own price, when it has one. */
      unitPrice: item.unitPrice ? item.unitPrice.toFixed(2) : null,
      /** The price each unit is invoiced at now. */
      price: (item.unitPrice ?? item.plan.price).toFixed(2),
      amount: item.quantity.mul(item.unitPrice ?? item.plan.price).toFixed(2),
    })),
  };
}

function tally(
  summary: { invoiced: number; total: Prisma.Decimal; failed: BillingRunSummary['failed'] },
  subscription: { subscriptionNumber: string; customer: { customerName: string } },
  period: Period,
  result: PeriodResult,
) {
  if (result.status === 'ALREADY') return;
  if (result.status === CustomerSubscriptionPeriodStatus.FAILED) {
    summary.failed.push({ subscriptionNumber: subscription.subscriptionNumber, customer: subscription.customer.customerName, period: periodLabel(period), reason: result.reason ?? 'Failed' });
    return;
  }
  summary.invoiced += 1;
  summary.total = summary.total.add(result.amount ?? ZERO);
}
