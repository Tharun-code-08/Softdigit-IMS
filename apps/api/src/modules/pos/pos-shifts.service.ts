import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, PosShiftStatus, Prisma, StoreClosingStatus } from '@prisma/client';
import { holdsPermission } from '../../common/auth/permission-catalog';
import type { RequestUser } from '../../common/types/request-user';
import { asMoney, roundMoney } from '../../common/utils/money';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { shopToday } from '../../common/utils/tenant-today';
import { BILLING_PORT, type BillingPort } from '../../common/ledger-port/billing-port';
import { methodKey, tally } from '../../common/finance/takings';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { ClosePosShiftDto, OpenPosShiftDto } from './dto/pos-shift.dto';
import { PosProfilesService } from './pos-profiles.service';

/** The open-till slot of a shop selling without till profiles. */
export const SHOP_TILL = 'SHOP';
export const tillSlot = (posProfileId?: string | null) => posProfileId || SHOP_TILL;

/** A store day still being counted: shifts may open on it. */
const DAY_OPEN: StoreClosingStatus[] = [StoreClosingStatus.DRAFT, StoreClosingStatus.REJECTED];

const SHIFT_INCLUDE = { posProfile: { select: { id: true, name: true } } } satisfies Prisma.PosShiftInclude;
type ShiftRow = Prisma.PosShiftGetPayload<{ include: typeof SHIFT_INCLUDE }>;
type Db = Prisma.TransactionClient | PrismaService;

/** What says how much a shift sold. */
const FIGURES = ['salesCount', 'salesTotal', 'paymentTotals', 'cashSales', 'cashRefunds', 'expectedCash', 'variance', 'varianceReason'] as const;
/** Why a count differs, when the person who counted is not told that it does. */
const BLIND_COUNT = 'Counted without seeing the expected cash';

/** Whoever sells with pos:sell alone (a guest house supervisor) is not shown what the till took. */
const seesFigures = (user: RequestUser, shopId: string) => holdsPermission(user.shopPermissions?.[shopId] ?? user.permissions ?? [], 'shop:read');

/** The shift as this person may see it. */
function shownTo<T extends { shopId: string }>(user: RequestUser, shift: T): T {
  if (seesFigures(user, shift.shopId)) return shift;
  const shown: Record<string, unknown> = { ...shift };
  for (const figure of FIGURES) delete shown[figure];
  return shown as T;
}

function day(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new BadRequestException('date must be a date');
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

/**
 * B4b: till shifts. A shift opens with the cash float in the drawer; the till's sales are tagged to the open
 * shift; the close counts the drawer against the float plus the cash taken. Shifts post nothing to the books:
 * the day's store closing posts the day's cash short or over once, as before.
 */
@Injectable()
export class PosShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly profiles: PosProfilesService,
    @Inject(BILLING_PORT) private readonly billing: BillingPort,
  ) {}

  async list(user: RequestUser, query: { shopId?: string; status?: string; date?: string }) {
    const companyId = requireCompanyId(user);
    const shopId = query.shopId || user.shopId;
    if (!shopId) throw new BadRequestException('shopId is required');
    await verifyShopInTenant(this.prisma, user, shopId);
    const asked = query.status ? (query.status.toUpperCase() as PosShiftStatus) : undefined;
    if (asked && !Object.values(PosShiftStatus).includes(asked)) throw new BadRequestException('status must be OPEN or CLOSED');
    // The counted cash of a closed shift says what it took.
    const hidesFigures = !seesFigures(user, shopId);
    if (hidesFigures && asked === PosShiftStatus.CLOSED) return [];
    const status = hidesFigures ? PosShiftStatus.OPEN : asked;
    const shifts = await this.prisma.posShift.findMany({
      where: { companyId, shopId, ...(status ? { status } : {}), ...(query.date ? { businessDate: day(query.date) } : {}) },
      include: SHIFT_INCLUDE,
      orderBy: { openedAt: 'desc' },
      take: 100,
    });
    return (await this.present(shifts)).map((shift) => shownTo(user, shift));
  }

  async detail(user: RequestUser, id: string) {
    const [shift] = await this.present([await this.get(user, id)]);
    if (shift.status === PosShiftStatus.CLOSED && !seesFigures(user, shift.shopId)) throw new NotFoundException('Shift not found');
    return shownTo(user, shift);
  }

  async open(user: RequestUser, dto: OpenPosShiftDto) {
    const companyId = requireCompanyId(user);
    const shopId = dto.shopId ?? user.shopId;
    if (!shopId) throw new BadRequestException('shopId is required');
    await verifyShopInTenant(this.prisma, user, shopId);
    const profile = await this.profiles.forSale(user, dto.posProfileId, shopId);
    const businessDate = await shopToday(this.prisma, shopId);
    const closing = await this.prisma.storeClosingSession.findUnique({ where: { shopId_closingDate: { shopId, closingDate: businessDate } }, select: { status: true } });
    if (closing && !DAY_OPEN.includes(closing.status)) throw new BadRequestException("Today's store closing is already submitted, so no shift can open today");
    const openingCash = roundMoney(asMoney(dto.openingCash));
    let shift: ShiftRow;
    try {
      shift = await this.prisma.posShift.create({
        data: { companyId, shopId, posProfileId: profile?.id ?? null, businessDate, openTill: tillSlot(profile?.id), openingCash, openedById: user.id },
        include: SHIFT_INCLUDE,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(`${profile ? `The till “${profile.name}”` : 'This shop'} already has an open shift. Close it before opening another.`);
      }
      throw error;
    }
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'POS_SHIFT', entityId: shift.id, newValues: { shopId, till: profile?.name ?? null, openingCash: openingCash.toString() } });
    return shownTo(user, (await this.present([shift]))[0]);
  }

  async close(user: RequestUser, id: string, dto: ClosePosShiftDto) {
    const current = await this.get(user, id);
    if (current.status !== PosShiftStatus.OPEN) throw new BadRequestException('This shift is already closed');
    // Serializable, so a sale tagging the shift either lands before the count (and is counted) or retries and
    // finds the shift closed.
    const closed = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const shift = await tx.posShift.findUniqueOrThrow({ where: { id } });
      if (shift.status !== PosShiftStatus.OPEN) throw new BadRequestException('This shift is already closed');
      const totals = await this.totals(tx, shift);
      const actualCash = roundMoney(asMoney(dto.actualCash));
      const variance = roundMoney(actualCash.sub(totals.expectedCash));
      const differs = !variance.eq(0);
      // Asking for a reason would tell them that, and by how much, the count differs.
      const varianceReason = dto.varianceReason?.trim() || (differs && !seesFigures(user, shift.shopId) ? BLIND_COUNT : null);
      if (differs && !varianceReason) {
        throw new BadRequestException(`The counted cash is ${variance.gt(0) ? 'over' : 'short'} by ${variance.abs().toFixed(2)}; give a reason`);
      }
      return tx.posShift.update({
        where: { id },
        data: { ...totals, status: PosShiftStatus.CLOSED, openTill: null, actualCash, variance, varianceReason, closedById: user.id, closedAt: new Date() },
        include: SHIFT_INCLUDE,
      });
    });
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'POS_SHIFT',
      entityId: id,
      oldValues: { status: PosShiftStatus.OPEN },
      newValues: { status: PosShiftStatus.CLOSED, expectedCash: closed.expectedCash.toString(), actualCash: closed.actualCash?.toString() ?? null, variance: closed.variance.toString() },
    });
    return shownTo(user, (await this.present([closed]))[0]);
  }

  /** The till's open shift, for a sale (inside the sale's transaction). */
  openShiftFor(db: Db, shopId: string, posProfileId?: string | null) {
    return db.posShift.findUnique({ where: { shopId_openTill: { shopId, openTill: tillSlot(posProfileId) } }, select: { id: true } });
  }

  /** The shift's sales, the money taken and handed back, and the cash the drawer should hold. */
  async totals(db: Db, shift: { id: string; companyId: string; openingCash: Prisma.Decimal }) {
    const sales = await db.invoiceHeader.aggregate({ where: { posShiftId: shift.id }, _count: { _all: true }, _sum: { totalValue: true } });
    const receipts = await db.paymentReceipt.findMany({ where: { invoice: { posShiftId: shift.id } }, select: { method: true, amount: true } });
    // Money handed back for returns while this shift was open.
    const refunds = await db.customerRefund.findMany({ where: { posShiftId: shift.id }, select: { method: true, amount: true } });
    // Cash: CASH, or a mode of payment of the cash type (the method names once the books are active).
    return this.totalsOf(shift, { count: sales._count._all, value: sales._sum.totalValue }, receipts, await this.billing.cashPaymentMethods(db, shift.companyId), refunds);
  }

  private totalsOf(
    shift: { openingCash: Prisma.Decimal },
    sales: { count: number; value: Prisma.Decimal | null },
    receipts: { method: string | null; amount: Prisma.Decimal }[],
    cashMethods: Awaited<ReturnType<BillingPort['cashPaymentMethods']>>,
    refunds: { method: string; amount: Prisma.Decimal }[],
  ) {
    const takings = tally(receipts, cashMethods);
    const cashRefunds = tally(refunds.filter((refund) => cashMethods.has(methodKey(refund.method))), cashMethods).total;
    return {
      salesCount: sales.count,
      salesTotal: roundMoney(asMoney(sales.value ?? 0)),
      paymentTotals: takings.byMethod,
      cashSales: takings.cash,
      cashRefunds,
      expectedCash: roundMoney(asMoney(shift.openingCash).add(takings.cash).sub(cashRefunds)),
    };
  }

  /** The running totals of several open shifts of one company, in four queries however many there are. */
  private async totalsByShift(shifts: ShiftRow[]) {
    const out = new Map<string, Awaited<ReturnType<PosShiftsService['totals']>>>();
    if (!shifts.length) return out;
    const ids = shifts.map((shift) => shift.id);
    const [sales, receipts, cashMethods, refunds] = await Promise.all([
      this.prisma.invoiceHeader.groupBy({ by: ['posShiftId'], where: { posShiftId: { in: ids } }, _count: { _all: true }, _sum: { totalValue: true } }),
      this.prisma.paymentReceipt.findMany({ where: { invoice: { posShiftId: { in: ids } } }, select: { method: true, amount: true, invoice: { select: { posShiftId: true } } } }),
      this.billing.cashPaymentMethods(this.prisma, shifts[0].companyId),
      this.prisma.customerRefund.findMany({ where: { posShiftId: { in: ids } }, select: { method: true, amount: true, posShiftId: true } }),
    ]);
    const salesOf = new Map(sales.map((row) => [row.posShiftId, row]));
    for (const shift of shifts) {
      const row = salesOf.get(shift.id);
      out.set(shift.id, this.totalsOf(shift, { count: row?._count._all ?? 0, value: row?._sum.totalValue ?? null }, receipts.filter((receipt) => receipt.invoice?.posShiftId === shift.id), cashMethods, refunds.filter((refund) => refund.posShiftId === shift.id)));
    }
    return out;
  }

  private async get(user: RequestUser, id: string) {
    const shift = await this.prisma.posShift.findFirst({ where: { id, companyId: requireCompanyId(user) }, include: SHIFT_INCLUDE });
    if (!shift) throw new NotFoundException('Shift not found');
    await verifyShopInTenant(this.prisma, user, shift.shopId);
    return shift;
  }

  /** Who opened and closed each shift, and the running totals of an open one. */
  private async present(shifts: ShiftRow[]) {
    const ids = [...new Set(shifts.flatMap((shift) => [shift.openedById, shift.closedById]).filter((id): id is string => !!id))];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    const names = new Map(users.map((u) => [u.id, u.name]));
    // Every caller lists one company's shifts.
    const totals = await this.totalsByShift(shifts.filter((shift) => shift.status === PosShiftStatus.OPEN));
    return shifts.map((shift) => ({
      ...shift,
      ...(totals.get(shift.id) ?? {}),
      openedByName: names.get(shift.openedById) ?? null,
      closedByName: shift.closedById ? (names.get(shift.closedById) ?? null) : null,
    }));
  }
}
