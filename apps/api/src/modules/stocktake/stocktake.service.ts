import { SerialNumbersService, cleanSerials } from '../serials/serial-numbers.service';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ApprovalService } from '../approvals/services/approval.service';

import { ApprovalStatus, ApprovalType, AuditAction, DocumentStatus, MembershipStatus, Prisma, RoleName, SerialNumberStatus, StockCountStatus, TransactionType, type StockCountSession } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, isShopScopedRole } from '../../common/utils/shop-scope';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { shopToday } from '../../common/utils/tenant-today';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { resolveRolePermissions } from '../../common/auth/role-permissions';
import { buildApproveAudit, buildRejectAudit } from '../../common/state-machines/approval-audit';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { DocumentNumberService } from '../stock/document-number.service';
import { LowStockService } from '../stock/low-stock.service';
import { StockService } from '../stock/stock.service';
import { StockValuationService } from '../stock/stock-valuation.service';
import { LEDGER_PORT, type LedgerPort } from '../../common/ledger-port/ledger-port';
import { stockValuesByCategory } from '../../common/ledger-port/stock-category';
import type {
  ApproveStocktakeDto,
  CancelStocktakeDto,
  CreateStocktakeDto,
  RecountStocktakeDto,
  RejectStocktakeDto,
  StartStocktakeDto,
  StocktakeSettingsDto,
  SubmitStocktakeDto,
  TakeOverStocktakeDto,
  UpdateStocktakeItemDto,
} from './dto/stocktake.dto';
import { memberOf, paidMemberships } from '../../common/auth/company-members';
import { countedAt, figuresAt, isFresh, isLate, lineProblem, type CountedLine, type Figure, type LineEnd, type LineProblem } from './count-lines';
import { CANCELLABLE, COUNTABLE, flagFor, parseThresholds, THRESHOLDS_KEY, type CountFlag } from './stocktake-rules';
import { holdSave, rememberSave, replayOr, savedId, saveSlot, type SaveSlot } from '../../common/utils/saves';
import { assertEntryDecimals } from '../../common/utils/entry-decimals';

type Tx = Prisma.TransactionClient;

/** Posting writes one stock movement per differing line; thousands take minutes, not seconds. */
export const POSTING_TIMEOUT_MS = 180_000;

/** Who may move a product between counts or cancel someone else's count. */
const MANAGER_ROLES: RoleName[] = [RoleName.OWNER, RoleName.ADMIN, RoleName.INVENTORY_MANAGER];

export type CountClash = { productId: string; productCode: string; description: string; sessionId: string; sessionNumber: string; counted: boolean };

/** What the pages of a count show of a product. A full count has thousands of lines, and phones read it with a weak signal. */
const LINE = { product: { select: { id: true, productCode: true, description: true, uom: true, isSerialised: true } } } satisfies Prisma.StockCountItemInclude;
// By name, so lines stay where they are while being saved.
const WITH_ITEMS = { items: { include: LINE, orderBy: [{ product: { description: 'asc' } }, { productId: 'asc' }] } } satisfies Prisma.StockCountSessionInclude;
type CountItem = Prisma.StockCountItemGetPayload<{ include: typeof LINE }>;
/** What became of one line of `saveLines`: why it was not saved, and the line as it stands now, unless it is gone. */
export type SavedLine = { itemId: string; end: LineEnd; message?: string; item?: CountItem; before?: NumberBefore };
/** The number that a saved one has taken the place of, so that whoever counted it is not overruled without a word. */
export type NumberBefore = Pick<CountItem, 'countedQty' | 'countedAt' | 'countedById'> & { countedBy: string | null };
/** A number as it stands in a line. */
type Standing = Pick<CountItem, 'id' | 'countedQty' | 'countedAt' | 'countedById'>;

const reasonOf = (error: unknown) => (error instanceof BadRequestException ? error.message : null);

@Injectable()
export class StocktakeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly valuation: StockValuationService,
    private readonly numbers: DocumentNumberService,
    private readonly audit: AuditService,
    @Inject(LEDGER_PORT) private readonly ledger: LedgerPort,
    /** B3.7d: absent in unit tests that build the service by hand. */
    @Optional() private readonly serials?: SerialNumbersService,
    /** S17: tells the approver and the requester (absent in hand-built unit tests). */
    @Optional() private readonly approvals?: ApprovalService,
    /** Absent in hand-built unit tests. */
    @Optional() private readonly lowStock?: LowStockService,
  ) {}

  /** With a key, a send again gives back the count the first one made, with the clashes it has now. */
  async create(user: RequestUser, dto: CreateStocktakeDto, idempotencyKey?: string) {
    const slot = saveSlot('stock-count', user, idempotencyKey);
    return replayOr(() => this.madeBefore(user, slot), () => this.createNew(user, dto, slot));
  }

  private async madeBefore(user: RequestUser, slot: SaveSlot | undefined) {
    if (!slot) return null;
    return this.prisma.$transaction(async (tx) => {
      const id = await savedId(tx, slot);
      return id ? this.asCreated(tx, user, id) : null;
    });
  }

  /** A count as the answer to its creation: the session and the products another count holds. */
  private async asCreated(tx: Tx, user: RequestUser, id: string) {
    const session = await tx.stockCountSession.findUniqueOrThrow({ where: { id }, include: WITH_ITEMS });
    assertShopScope(user, session.shopId);
    return { ...session, clashes: await this.clashes(tx, session.companyId, session.shopId, session.items.map((i) => i.productId), session.id) };
  }

  private async createNew(user: RequestUser, dto: CreateStocktakeDto, slot: SaveSlot | undefined) {
    const shopId = dto.shopId ?? user.shopId;
    if (!shopId || !user.companyId) throw new BadRequestException('A company-linked shop is required');
    const companyId = user.companyId;
    assertShopScope(user, shopId);
    const shop = await this.prisma.shop.findFirst({ where: { id: shopId, companyId }, select: { id: true } });
    if (!shop) throw new BadRequestException('This shop is not part of your organisation');
    if (dto.approvalAssigneeId === user.id) throw new BadRequestException('The counter cannot approve their own stocktake');
    if (dto.assignedCounterIds?.includes(dto.approvalAssigneeId)) throw new BadRequestException('The approver cannot also count');
    const problem = await this.approverProblem(this.prisma, companyId, shopId, dto.approvalAssigneeId);
    if (problem) throw new BadRequestException(problem);
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const held = await holdSave(tx, slot);
      if (held) return this.asCreated(tx, user, held);
      const number = await this.numbers.nextConfiguredNumber(tx, { shopId, docType: 'STC', date: new Date() });
      const plants = await tx.productPlant.findMany({ where: { shopId, isActive: true, ...(dto.productIds?.length ? { productId: { in: dto.productIds } } : {}), product: { isActive: true, ...(dto.categoryFilter ? { category: dto.categoryFilter } : {}) } }, select: { productId: true } });
      if (!plants.length) throw new BadRequestException('No products match this stocktake');
      // The system quantity is not copied here: each line takes it when its count is saved.
      const session = await tx.stockCountSession.create({ data: { sessionNumber: number, companyId, shopId, name: dto.name?.trim() || null, scheduledDate: dto.scheduledDate ? new Date(dto.scheduledDate.slice(0, 10)) : null, countType: dto.countType ?? 'FULL', categoryFilter: dto.categoryFilter ?? null, assignedCounterIds: dto.assignedCounterIds ?? [], approvalAssigneeId: dto.approvalAssigneeId, status: StockCountStatus.DRAFT, remarks: dto.remarks ?? null, startedById: user.id, items: { create: plants.map((p) => ({ productId: p.productId, countedQty: 0 })) } }, include: WITH_ITEMS });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'STOCKTAKE', entityId: session.id, newValues: { sessionNumber: number, itemCount: plants.length, countType: session.countType } }, tx);
      await rememberSave(tx, slot, session.id);
      // A draft only warns about products another count holds; they are held when counting starts.
      return { ...session, clashes: await this.clashes(tx, companyId, shopId, plants.map((p) => p.productId), session.id) };
    });
  }

  async list(user: RequestUser, shopId?: string) {
    const target = shopId ?? user.shopId;
    if (!target) throw new BadRequestException('shopId is required');
    assertShopScope(user, target);
    const sessions = await this.prisma.stockCountSession.findMany({ where: { shopId: target }, orderBy: { createdAt: 'desc' }, take: 100, include: { items: { include: { product: { select: { productCode: true, description: true, isSerialised: true } } } } } });
    return this.withSerialFigures(target, sessions);
  }

  /** The web list: each count with its totals, not its lines (a full count has thousands). */
  async summaries(user: RequestUser, shopId?: string) {
    const target = shopId ?? user.shopId;
    if (!target) throw new BadRequestException('shopId is required');
    assertShopScope(user, target);
    const sessions = await this.prisma.stockCountSession.findMany({ where: { shopId: target }, orderBy: { createdAt: 'desc' }, take: 100 });
    const ids = sessions.map((s) => s.id);
    const [lines, counted] = await Promise.all([
      this.prisma.stockCountItem.groupBy({ by: ['sessionId'], where: { sessionId: { in: ids } }, _count: { _all: true } }),
      this.prisma.stockCountItem.groupBy({ by: ['sessionId'], where: { sessionId: { in: ids }, countedAt: { not: null } }, _count: { _all: true } }),
    ]);
    const of = (rows: typeof lines, id: string) => rows.find((r) => r.sessionId === id)?._count._all ?? 0;
    return sessions.map((s) => ({ ...s, lineCount: of(lines, s.id), countedCount: of(counted, s.id) }));
  }

  /** B3.7d: for serialised products (serials module on), how many units the shop holds by serial, and in all, now. */
  private async withSerialFigures<S extends { items: { productId: string; product: { isSerialised: boolean } }[] }>(shopId: string, sessions: S[]): Promise<S[]> {
    const serialised = [...new Set(sessions.flatMap((s) => s.items.filter((i) => i.product.isSerialised).map((i) => i.productId)))];
    const companyId = serialised.length && this.serials ? await this.serials.companyFor(this.prisma as unknown as Tx, shopId) : null;
    if (!companyId) return sessions;
    const tracked = new Map((await this.prisma.serialNumber.groupBy({ by: ['productId'], where: { companyId, shopId, productId: { in: serialised }, status: SerialNumberStatus.IN_STOCK }, _count: { _all: true } })).map((g) => [g.productId, g._count._all]));
    const onHand = new Map([...(await this.stock.resolveBalances(this.prisma, shopId, serialised))].map(([productId, qty]) => [productId, Number(qty)]));
    return sessions.map((s) => ({ ...s, items: s.items.map((i) => (i.product.isSerialised ? { ...i, serialTracked: tracked.get(i.productId) ?? 0, serialOnHand: onHand.get(i.productId) ?? 0 } : i)) }));
  }

  /** One count with everything its screen needs. */
  async detail(user: RequestUser, id: string) {
    const session = await this.get(user, id);
    const [withSerials] = await this.withSerialFigures(session.shopId, [session]);
    const [history, shop, clashes, thresholds] = await Promise.all([
      this.prisma.stockCountRecount.findMany({ where: { sessionId: id }, orderBy: { sentBackAt: 'asc' } }),
      this.prisma.shop.findUnique({ where: { id: session.shopId }, select: { id: true, shopName: true } }),
      session.status === StockCountStatus.DRAFT ? this.clashes(this.prisma, session.companyId, session.shopId, session.items.map((i) => i.productId), id) : Promise.resolve([] as CountClash[]),
      this.thresholds(this.prisma, session.companyId),
    ]);
    const counterIds = Array.isArray(session.assignedCounterIds) ? (session.assignedCounterIds as string[]) : [];
    const ids = [...new Set([session.startedById, session.approvalAssigneeId, session.approvedById, session.cancelledById, session.rejectedById, ...counterIds, ...session.items.map((i) => i.countedById), ...history.flatMap((h) => [h.countedById, h.sentBackById])].filter((v): v is string => Boolean(v)))];
    const people = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids }, ...memberOf(session.companyId, { statuses: [MembershipStatus.ACTIVE, MembershipStatus.SUSPENDED, MembershipStatus.REMOVED], staff: 'include' }) }, select: { id: true, name: true } }) : [];
    // Lines counted before flags existed are flagged as they are read.
    const items = withSerials!.items.map((item) => ({
      ...item,
      flag: item.flag ?? (item.countedAt && item.expectedQty ? flagFor({ countedQty: item.countedQty, expectedQty: item.expectedQty, unitCost: item.unitCost, serialised: item.product.isSerialised }, thresholds) : null),
    }));
    // The history carries system figures: not for the counter while counting.
    const visibleHistory = COUNTABLE.includes(session.status) && session.approvalAssigneeId !== user.id ? history.map((h) => ({ ...h, expectedQty: null })) : history;
    return { ...withSerials!, items, history: visibleHistory, shop, clashes, people };
  }

  /**
   * B3.7d: checks every serialised line's serials against the count (serials module on), without writing; throws the
   * first problem. Submit runs it so a count that can't post is never sent for approval.
   */
  async checkSerials(tx: Tx, session: { shopId: string; sessionNumber: string; items: { productId: string; countedQty: Prisma.Decimal; expectedQty: Prisma.Decimal | null; serialNumbers: string[]; countedAt?: Date | null }[] }) {
    const companyId = this.serials ? await this.serials.companyFor(tx, session.shopId) : null;
    if (!companyId) return null;
    const counted = session.items.filter((i) => i.countedAt !== null);
    // Only the serialised lines, looked up together.
    const products = await tx.product.findMany({ where: { id: { in: counted.map((i) => i.productId) }, isSerialised: true }, select: { id: true, isSerialised: true, productCode: true } });
    const plans = new Map<string, NonNullable<Awaited<ReturnType<SerialNumbersService['planCount']>>>>();
    if (!products.length) return { companyId, plans };
    const tracked = new Map((await tx.serialNumber.groupBy({ by: ['productId'], where: { companyId, shopId: session.shopId, productId: { in: products.map((p) => p.id) }, status: SerialNumberStatus.IN_STOCK }, _count: { _all: true } })).map((g) => [g.productId, g._count._all]));
    const byId = new Map(products.map((p) => [p.id, p]));
    const balances = await this.stock.resolveBalances(tx, session.shopId, products.map((p) => p.id));
    for (const item of counted) {
      const product = byId.get(item.productId);
      if (!product) continue;
      const onHand = balances.get(item.productId) ?? new Prisma.Decimal(0);
      const plan = await this.serials!.planCount(tx, { companyId, shopId: session.shopId, productId: item.productId, countedQty: item.countedQty, expectedQty: item.expectedQty ?? 0, onHand, serials: item.serialNumbers, label: session.sessionNumber, product, tracked: tracked.get(item.productId) ?? 0 });
      if (plan) plans.set(item.productId, plan);
    }
    return { companyId, plans };
  }

  // ---------------------------------------------------------------- clashes and holds

  /** Which of these products another count is counting. */
  async clashes(db: Tx | PrismaService, companyId: string, shopId: string, productIds: string[], sessionId?: string): Promise<CountClash[]> {
    if (!productIds.length) return [];
    const holds = await db.stockCountHold.findMany({
      where: { companyId, shopId, productId: { in: productIds }, ...(sessionId ? { sessionId: { not: sessionId } } : {}) },
      include: { session: { select: { sessionNumber: true } } },
    });
    if (!holds.length) return [];
    const [products, lines] = await Promise.all([
      db.product.findMany({ where: { id: { in: holds.map((h) => h.productId) } }, select: { id: true, productCode: true, description: true } }),
      db.stockCountItem.findMany({ where: { sessionId: { in: [...new Set(holds.map((h) => h.sessionId))] }, productId: { in: holds.map((h) => h.productId) } }, select: { sessionId: true, productId: true, countedAt: true } }),
    ]);
    const byId = new Map(products.map((p) => [p.id, p]));
    return holds.map((h) => ({
      productId: h.productId,
      productCode: byId.get(h.productId)?.productCode ?? '',
      description: byId.get(h.productId)?.description ?? '',
      sessionId: h.sessionId,
      sessionNumber: h.session.sessionNumber,
      counted: lines.some((l) => l.sessionId === h.sessionId && l.productId === h.productId && l.countedAt),
    }));
  }

  private clashError(clashes: CountClash[]) {
    const numbers = [...new Set(clashes.map((c) => c.sessionNumber))].join(', ');
    return new ConflictException({
      code: 'STOCK_COUNT_CLASH',
      message: `${clashes.length} product${clashes.length === 1 ? ' is' : 's are'} already being counted in ${numbers} (${clashes.slice(0, 3).map((c) => c.productCode).join(', ')}${clashes.length > 3 ? ', …' : ''})`,
      details: { clashes },
    });
  }

  /**
   * Counting starts: the count takes its products, so no second count can count them. Products another count holds
   * are refused, or left out when the person has confirmed that.
   */
  private async hold(tx: Tx, session: { id: string; companyId: string; shopId: string }, productIds: string[], excludeClashes: boolean) {
    const sorted = [...productIds].sort();
    await tx.stockCountHold.createMany({ data: sorted.map((productId) => ({ companyId: session.companyId, shopId: session.shopId, productId, sessionId: session.id })), skipDuplicates: true });
    const clashes = await this.clashes(tx, session.companyId, session.shopId, sorted, session.id);
    if (!clashes.length) return;
    if (!excludeClashes) throw this.clashError(clashes);
    await tx.stockCountItem.deleteMany({ where: { sessionId: session.id, productId: { in: clashes.map((c) => c.productId) } } });
    if ((await tx.stockCountItem.count({ where: { sessionId: session.id } })) === 0) {
      throw new BadRequestException('Every product in this count is being counted elsewhere');
    }
  }

  private release(tx: Tx, sessionId: string) {
    return tx.stockCountHold.deleteMany({ where: { sessionId } });
  }

  /** Draft to counting. */
  async start(user: RequestUser, sessionId: string, dto: StartStocktakeDto = {}) {
    const session = await this.get(user, sessionId);
    if (session.status !== StockCountStatus.DRAFT) throw new BadRequestException('This count has already started');
    this.assertMayCount(user, session);
    await this.prisma.$transaction(async (tx) => {
      const opened = await tx.stockCountSession.updateMany({ where: { id: sessionId, status: StockCountStatus.DRAFT }, data: { status: StockCountStatus.COUNTING } });
      if (opened.count !== 1) throw new ConflictException('This stocktake changed meanwhile; reload it');
      await this.hold(tx, session, session.items.map((i) => i.productId), dto.excludeClashes ?? false);
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'STOCKTAKE', entityId: sessionId, newValues: { status: 'COUNTING' } }, tx);
    }, { timeout: 30_000 });
    return this.detail(user, sessionId);
  }

  /** A manager brings products another count holds, but has not counted yet, into this count. */
  async takeOver(user: RequestUser, sessionId: string, dto: TakeOverStocktakeDto) {
    if (!MANAGER_ROLES.includes(user.role)) throw new ForbiddenException('Only a manager can move products between counts');
    const session = await this.get(user, sessionId);
    if (!([StockCountStatus.DRAFT, StockCountStatus.COUNTING] as StockCountStatus[]).includes(session.status)) throw new BadRequestException('Products can only be added to a count that is open');
    await this.prisma.$transaction(async (tx) => {
      const clashes = await this.clashes(tx, session.companyId, session.shopId, dto.productIds, sessionId);
      if (!clashes.length) throw new BadRequestException('No other count is counting these products');
      for (const clash of clashes) {
        const gone = await tx.stockCountItem.deleteMany({ where: { sessionId: clash.sessionId, productId: clash.productId, countedAt: null, session: { status: { in: COUNTABLE } } } });
        if (gone.count !== 1) throw new ConflictException(`${clash.productCode} has already been counted in ${clash.sessionNumber}`);
        await tx.stockCountHold.deleteMany({ where: { sessionId: clash.sessionId, productId: clash.productId } });
        await tx.stockCountItem.upsert({ where: { sessionId_productId: { sessionId, productId: clash.productId } }, create: { sessionId, productId: clash.productId, countedQty: 0 }, update: {} });
      }
      if (session.status === StockCountStatus.COUNTING) await this.hold(tx, session, clashes.map((c) => c.productId), false);
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'STOCKTAKE', entityId: sessionId, newValues: { movedFrom: clashes.map((c) => `${c.sessionNumber}:${c.productCode}`) } }, tx);
    }, { timeout: 30_000 });
    return this.detail(user, sessionId);
  }

  // ---------------------------------------------------------------- counting

  private assertMayCount(user: RequestUser, session: { approvalAssigneeId: string | null }) {
    if (session.approvalAssigneeId === user.id) throw new BadRequestException('You approve this count, so you cannot count it');
  }

  /**
   * Saves one line. Saving a quantity takes the line's checkpoint: what the system holds at that moment, read under
   * the same (shop, product) lock the stock ledger takes, so no sale can slip in between. Notes and serials saved
   * on their own leave the line's count and checkpoint alone.
   */
  async updateItem(user: RequestUser, sessionId: string, itemId: string, dto: UpdateStocktakeItemDto) {
    const session = await this.get(user, sessionId);
    const item = session.items.find((row) => row.id === itemId);
    if (!item) throw new NotFoundException('Stocktake item not found');
    // B3.7d: an approved count's quantities are fixed, but its serials can still be corrected (a serial sold or
    // moved after approval would otherwise leave it unpostable).
    if (session.status === StockCountStatus.APPROVED) {
      if (dto.countedQty !== undefined || dto.varianceReason !== undefined || dto.notes !== undefined || dto.serialNumbers === undefined) {
        throw new BadRequestException('This stocktake is approved: only the serials of its lines can still be corrected');
      }
      // Only while it is still approved: a post that committed meanwhile keeps the serials it posted with.
      const changed = await this.prisma.stockCountItem.updateMany({ where: { id: itemId, sessionId, session: { status: StockCountStatus.APPROVED } }, data: { serialNumbers: cleanSerials(dto.serialNumbers) } });
      if (changed.count !== 1) throw new ConflictException('This stocktake changed meanwhile; reload it');
      return { item: await this.prisma.stockCountItem.findUniqueOrThrow({ where: { id: itemId }, include: LINE }), status: session.status };
    }
    if (!COUNTABLE.includes(session.status)) throw new BadRequestException('This stocktake is no longer countable');
    this.assertMayCount(user, session);
    await assertEntryDecimals(this.prisma, user.companyId, [{ quantity: dto.countedQty }]);
    if (dto.countedQty === undefined && dto.serialNumbers === undefined && dto.varianceReason === undefined && dto.notes === undefined) throw new BadRequestException('Nothing to update');
    if (session.items.some((i) => i.recountRequired) && !item.recountRequired) throw new BadRequestException('Only the lines sent back can be changed');
    const saved = await this.prisma.$transaction(async (tx) => {
      // Only while still countable: a submit that committed meanwhile keeps the count it sent.
      const opened = await tx.stockCountSession.updateMany({ where: { id: sessionId, status: { in: COUNTABLE } }, data: { updatedAt: new Date() } });
      if (opened.count !== 1) throw new ConflictException('This stocktake changed meanwhile; reload it');
      if (session.status === StockCountStatus.DRAFT) {
        // The first count saved starts the count.
        await this.hold(tx, session, session.items.map((i) => i.productId), false);
        await tx.stockCountSession.update({ where: { id: sessionId }, data: { status: StockCountStatus.COUNTING } });
      } else if (dto.countedQty !== undefined) {
        await this.hold(tx, session, [item.productId], false);
      }
      const checkpoint = dto.countedQty !== undefined ? await this.checkpoint(tx, session.shopId, item.productId) : null;
      return tx.stockCountItem.update({
        where: { id: itemId },
        data: {
          ...(checkpoint ? { countedQty: dto.countedQty, ...checkpoint, countedById: user.id } : {}),
          ...(dto.varianceReason !== undefined ? { varianceReason: dto.varianceReason || null } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes || null } : {}),
          ...(dto.serialNumbers !== undefined ? { serialNumbers: cleanSerials(dto.serialNumbers) } : {}),
        },
        include: LINE,
      });
    }, { timeout: 30_000 });
    return { item: saved, status: StockCountStatus.COUNTING as StockCountStatus };
  }

  // ---------------------------------------------------------------- many numbers at once, also late ones

  /**
   * Saves many lines, each for itself: what is wrong with one does not stop the others. A number that comes late is compared
   * with the stock of the moment it was counted, or every sale since would show as a difference.
   *
   * Whose number stays: against that of somebody else the one counted later. Of one person's own numbers the last that
   * arrives, whatever its moment: the phone sends them one after the other, and a slow link must not refuse a correction.
   */
  async saveLines(user: RequestUser, sessionId: string, given: readonly CountedLine[]): Promise<{ status: StockCountStatus; lines: SavedLine[] }> {
    const session = await this.prisma.stockCountSession.findUnique({ where: { id: sessionId } });
    if (!session) throw new NotFoundException('Stocktake not found');
    assertShopScope(user, session.shopId);
    if (!COUNTABLE.includes(session.status)) throw this.closedError(session);
    this.assertMayCount(user, session);

    const now = new Date();
    // A line that is given twice counts as it stands last. A number sent as null is none.
    const lines = [...new Map(given.map((line) => [line.itemId, { ...line, countedQty: line.countedQty ?? undefined, after: line.after ?? undefined }])).values()];
    const ids = lines.map(({ itemId }) => itemId);
    const [items, sentBack] = await Promise.all([
      this.prisma.stockCountItem.findMany({ where: { sessionId, id: { in: ids } }, select: { id: true, productId: true, recountRequired: true } }),
      this.prisma.stockCountItem.count({ where: { sessionId, recountRequired: true } }),
    ]);
    const itemOf = new Map(items.map((item) => [item.id, item]));
    const problems = new Map<string, LineProblem>();
    for (const line of lines) {
      const problem = lineProblem(line, itemOf.get(line.itemId), { ...session, isRecount: sentBack > 0 }, now) ?? (await this.decimalsProblem(user, line));
      if (problem) problems.set(line.itemId, problem);
    }

    const good = lines.flatMap((line) => (problems.has(line.itemId) ? [] : [{ ...line, productId: itemOf.get(line.itemId)!.productId, at: countedAt(line, session, now) }]));
    const isNow = (line: CountedLine) => line.countedQty !== undefined && isFresh(line);
    const taken = new Set<string>();
    const stood: Standing[] = [];
    const earlier = good.filter((line) => !isNow(line));
    if (earlier.length) for (const id of await this.saveEarlier(user, session, earlier, stood)) taken.add(id);
    // Each in a transaction of its own: a sale locks its products in the order of its lines, and a transaction here that
    // held several of them could stop it, and be stopped by it.
    for (const line of good.filter(isNow)) if (await this.saveNow(user, session, line, stood)) taken.add(line.itemId);

    const [after, { status }] = await Promise.all([
      this.prisma.stockCountItem.findMany({ where: { sessionId, id: { in: ids } }, include: LINE }),
      this.prisma.stockCountSession.findUniqueOrThrow({ where: { id: sessionId }, select: { status: true } }),
    ]);
    const lineOf = new Map(after.map((item) => [item.id, item]));
    const notTaken = good.filter(({ itemId }) => !taken.has(itemId)).flatMap(({ itemId }) => lineOf.get(itemId) ?? []);
    const replaced = stood.filter(({ id }) => taken.has(id));
    const nameOf = await this.namesOf([...notTaken, ...replaced].map(({ countedById }) => countedById));
    const beforeOf = new Map(replaced.map(({ id, countedQty, countedAt: at, countedById }): [string, NumberBefore] => [id, { countedQty, countedAt: at, countedById, countedBy: nameOf.get(countedById ?? '') ?? null }]));
    return {
      status,
      lines: lines.map(({ itemId }): SavedLine => {
        const item = lineOf.get(itemId);
        const problem = problems.get(itemId);
        if (!item) return { itemId, end: 'gone', message: 'No longer in this count' };
        if (problem) return { itemId, ...problem, item };
        const before = beforeOf.get(itemId);
        if (taken.has(itemId)) return { itemId, end: 'saved', item, ...(before ? { before } : {}) };
        return { itemId, end: 'older', message: `Counted again later by ${nameOf.get(item.countedById ?? '') ?? 'somebody else'}: ${item.countedQty.toString()}`, item };
      }),
    };
  }

  private async decimalsProblem(user: RequestUser, line: CountedLine): Promise<LineProblem | null> {
    try {
      await assertEntryDecimals(this.prisma, user.companyId, [{ quantity: line.countedQty }]);
      return null;
    } catch (error) {
      const message = reasonOf(error);
      if (message === null) throw error;
      return { end: 'refused', message };
    }
  }

  private async namesOf(ids: (string | null)[]): Promise<Map<string, string>> {
    const known = [...new Set(ids.flatMap((id) => id ?? []))];
    return new Map(known.length ? (await this.prisma.user.findMany({ where: { id: { in: known } }, select: { id: true, name: true } })).map(({ id, name }) => [id, name]) : []);
  }

  private closedError({ sessionNumber, status }: Pick<StockCountSession, 'sessionNumber' | 'status'>) {
    return new ConflictException({ code: 'COUNT_CLOSED', message: `${sessionNumber} is no longer being counted`, details: { status } });
  }

  /** Holds the count open for this transaction, and its products against other counts. The first line that is saved starts it. */
  private async countOn(tx: Tx, session: StockCountSession, productIds: string[]): Promise<void> {
    const opened = await tx.stockCountSession.updateMany({ where: { id: session.id, status: { in: COUNTABLE } }, data: { updatedAt: new Date() } });
    if (opened.count !== 1) throw this.closedError(await tx.stockCountSession.findUniqueOrThrow({ where: { id: session.id }, select: { sessionNumber: true, status: true } }));
    const started = await tx.stockCountSession.updateMany({ where: { id: session.id, status: StockCountStatus.DRAFT }, data: { status: StockCountStatus.COUNTING } });
    const held = started.count ? (await tx.stockCountItem.findMany({ where: { sessionId: session.id }, select: { productId: true } })).map(({ productId }) => productId) : productIds;
    if (held.length) await this.hold(tx, session, held, false);
  }

  /** The numbers that these lines have. Read after `countOn`, as from then on no other save of this count comes in between. */
  private standing(tx: Tx, sessionId: string, itemIds: string[]): Promise<Standing[]> {
    return tx.stockCountItem.findMany({ where: { sessionId, id: { in: itemIds }, countedAt: { not: null } }, select: { id: true, countedQty: true, countedAt: true, countedById: true } });
  }

  /** Writes one line, unless it is gone or somebody else has counted it later. */
  private async writeLine(tx: Tx, user: RequestUser, sessionId: string, line: CountedLine & { at: Date }, figure: Figure | null): Promise<boolean> {
    const { count } = await tx.stockCountItem.updateMany({
      where: {
        id: line.itemId,
        sessionId,
        ...(figure ? { OR: [{ countedAt: null }, { countedById: user.id }, { countedAt: { lte: line.at } }] } : {}),
      },
      data: {
        ...(figure ? { countedQty: line.countedQty, ...figure, countedAt: line.at, countedById: user.id } : {}),
        ...(line.notes !== undefined ? { notes: line.notes || null } : {}),
        ...(line.serialNumbers !== undefined ? { serialNumbers: cleanSerials(line.serialNumbers) } : {}),
      },
    });
    return count === 1;
  }

  /** A number of this minute: compared with what the system holds now, as `updateItem` does. `stood` gets the one that the line had before. */
  private saveNow(user: RequestUser, session: StockCountSession, line: CountedLine & { productId: string; at: Date }, stood: Standing[]): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await this.countOn(tx, session, [line.productId]);
      stood.push(...(await this.standing(tx, session.id, [line.itemId])));
      const { expectedQty, unitCost } = await this.checkpoint(tx, session.shopId, line.productId);
      return this.writeLine(tx, user, session.id, line, { expectedQty, unitCost });
    }, { timeout: 30_000 });
  }

  /** Numbers from before, and lines without a number. Answers the lines that were written. `stood`: as above. */
  private async saveEarlier(user: RequestUser, session: StockCountSession, lines: ReadonlyArray<CountedLine & { productId: string; at: Date }>, stood: Standing[]): Promise<string[]> {
    const numbers = lines.filter(({ countedQty }) => countedQty !== undefined);
    return this.prisma.$transaction(async (tx) => {
      await this.countOn(tx, session, numbers.map(({ productId }) => productId));
      if (numbers.length) stood.push(...(await this.standing(tx, session.id, numbers.map(({ itemId }) => itemId))));
      const documentOf = await this.documentsBefore(tx, user, session.shopId, numbers.flatMap(({ after }) => after ?? []));
      const figures = await figuresAt(tx, session.shopId, numbers.map(({ itemId, productId, at, after = [] }) => ({ itemId, productId, at, after: after.flatMap((id) => documentOf.get(id) ?? []) })));
      const written: string[] = [];
      for (const line of lines) if (await this.writeLine(tx, user, session.id, line, line.countedQty === undefined ? null : figures.get(line.itemId)!)) written.push(line.itemId);
      const late = numbers.filter((line) => isLate(line) && written.includes(line.itemId)).map(({ at }) => at.getTime());
      if (late.length) {
        await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'STOCKTAKE', entityId: session.id, newValues: { lateNumbers: late.length, countedFrom: new Date(Math.min(...late)).toISOString() } }, tx);
      }
      return written;
    }, { timeout: 30_000 });
  }

  /**
   * The documents that somebody had made before they counted, by id, as the ledger names them. Only their own, of this shop,
   * and posted: nobody can change what a count is compared with by naming a document of somebody else.
   */
  private async documentsBefore(tx: Tx, user: RequestUser, shopId: string, ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const where = { id: { in: [...new Set(ids)] }, shopId, createdById: user.id, status: DocumentStatus.POSTED };
    const [receipts, issues] = await Promise.all([
      tx.goodsReceiptHeader.findMany({ where, select: { id: true, grNumber: true } }),
      tx.goodsIssueHeader.findMany({ where, select: { id: true, giNumber: true } }),
    ]);
    return new Map<string, string>([
      ...receipts.map(({ id, grNumber }) => [id, `${TransactionType.GOODS_RECEIPT}:${grNumber}`] as const),
      ...issues.map(({ id, giNumber }) => [id, `${TransactionType.GOODS_ISSUE}:${giNumber}`] as const),
    ]);
  }

  /** What the system holds right now, locked against movements until this transaction ends. */
  private async checkpoint(tx: Tx, shopId: string, productId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${shopId}::text || ':' || ${productId}::text))`;
    const expectedQty = await this.stock.resolveBalance(tx, shopId, productId);
    const summary = await tx.stockSummary.findUnique({ where: { shopId_productId: { shopId, productId } }, select: { avgCost: true } });
    return { expectedQty, unitCost: summary?.avgCost ?? new Prisma.Decimal(0), countedAt: new Date() };
  }

  /**
   * Records every uncounted line as zero with its checkpoint, in one statement: one consistent reading of the ledger
   * (the same figure as resolveBalance) for thousands of lines, without a lock per product.
   */
  private countRestAsZero(tx: Tx, sessionId: string, shopId: string, userId: string) {
    return tx.$executeRaw`
      UPDATE stock_count_items i SET
        counted_qty = 0, counted_by = ${userId}::uuid, counted_at = now(), updated_at = now(),
        expected_qty = COALESCE(
          (SELECT SUM(l.in_qty) - SUM(l.out_qty) FROM stock_ledger l WHERE l.shop_id = ${shopId}::uuid AND l.product_id = i.product_id),
          (SELECT m.current_stock FROM stock_summary m WHERE m.shop_id = ${shopId}::uuid AND m.product_id = i.product_id),
          0),
        unit_cost = COALESCE((SELECT m.avg_cost FROM stock_summary m WHERE m.shop_id = ${shopId}::uuid AND m.product_id = i.product_id), 0)
      WHERE i.session_id = ${sessionId}::uuid AND i.counted_at IS NULL`;
  }

  async submit(user: RequestUser, sessionId: string, dto: SubmitStocktakeDto = {}) {
    const session = await this.get(user, sessionId);
    if (!COUNTABLE.includes(session.status)) throw new BadRequestException('This stocktake cannot be submitted');
    if (!session.approvalAssigneeId || session.approvalAssigneeId === user.id) throw new BadRequestException('A separate approver is required');
    // Not serializable: the claim below, the holds and the single-statement zeroing cover the races, and a busy shop's
    // sales would otherwise abort a full count's submit over and over.
    return this.prisma.$transaction(async (tx) => {
      // Claimed first, so pressing Submit twice makes one approval request.
      const claimed = await tx.stockCountSession.updateMany({ where: { id: sessionId, status: { in: COUNTABLE } }, data: { status: StockCountStatus.PENDING_APPROVAL, submittedAt: new Date() } });
      if (claimed.count !== 1) throw new ConflictException('This stocktake was already submitted');
      await this.hold(tx, session, session.items.map((i) => i.productId), false);
      const lines = () => tx.stockCountItem.findMany({ where: { sessionId }, include: { product: { select: { isSerialised: true } } } });
      let items = await lines();
      const uncounted = items.filter((i) => !i.countedAt);
      if (uncounted.length) {
        if (!dto.zeroUncounted) {
          throw new BadRequestException({ code: 'STOCK_COUNT_UNCOUNTED', message: `${uncounted.length} line${uncounted.length === 1 ? ' has' : 's have'} not been counted. Count every line, or set the rest to 0.`, details: { itemIds: uncounted.map((i) => i.id) } });
        }
        await this.countRestAsZero(tx, sessionId, session.shopId, user.id);
        items = await lines();
      }
      // B3.7d: serialised lines must name the right serials before the count goes for approval.
      await this.checkSerials(tx, { shopId: session.shopId, sessionNumber: session.sessionNumber, items });
      const thresholds = await this.thresholds(tx, session.companyId);
      // One write per kind of flag, not one per line: a full count has thousands.
      const byFlag = new Map<CountFlag | null, string[]>();
      for (const item of items) {
        const flag = flagFor({ countedQty: item.countedQty, expectedQty: item.expectedQty ?? 0, unitCost: item.unitCost, serialised: item.product.isSerialised }, thresholds);
        byFlag.set(flag, [...(byFlag.get(flag) ?? []), item.id]);
      }
      for (const [flag, ids] of byFlag) {
        await tx.stockCountItem.updateMany({ where: { id: { in: ids } }, data: { flag, approvalReason: null, approvalNote: null } });
      }
      const approval = await tx.approvalRequest.create({ data: { companyId: session.companyId, requestedBy: user.id, assignedTo: session.approvalAssigneeId!, approvalType: ApprovalType.INVENTORY_ADJUSTMENT, referenceId: session.id, documentNumber: session.sessionNumber, description: `Stocktake variance approval for ${session.sessionNumber}`, status: ApprovalStatus.PENDING } });
      await this.approvals?.notifyRequested(tx, approval);
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'STOCKTAKE', entityId: sessionId, newValues: { status: 'PENDING_APPROVAL', setToZero: dto.zeroUncounted ? uncounted.length : 0 } }, tx);
      return tx.stockCountSession.update({ where: { id: sessionId }, data: { approvalId: approval.id }, include: { items: true } });
    }, { timeout: 60_000 });
  }

  // ---------------------------------------------------------------- the decision

  /** Why this person cannot approve counts for this shop, or null. */
  async approverProblem(db: Tx | PrismaService, companyId: string, shopId: string, userId: string): Promise<string | null> {
    const membership = await db.companyMembership.findFirst({
      where: { companyId, userId, status: MembershipStatus.ACTIVE, user: { isActive: true, deletedAt: null } },
      select: { defaultShopId: true, role: true },
    });
    if (!membership) return 'Approval user must belong to this organisation';
    const permissions = await resolveRolePermissions(db, companyId, membership.role);
    if (!permissions.includes('shop:write')) return 'The approver needs permission to change stock';
    if (isShopScopedRole(membership.role.name) && membership.defaultShopId !== shopId) {
      const granted = await db.userShopAccess.findFirst({ where: { userId, shopId, companyId }, select: { id: true } });
      if (!granted) return 'The approver has no access to this shop';
    }
    return null;
  }

  /** People who may be chosen to approve a count in a shop. */
  async approvers(user: RequestUser, shopId?: string) {
    return (await this.peopleWith(['shop:write'], user, shopId)).filter(({ id }) => id !== user.id);
  }

  /** People who may count in a shop, the person who asks first. */
  async counters(user: RequestUser, shopId?: string) {
    const people = await this.peopleWith(['shop:write', 'stock_count:write'], user, shopId);
    return [...people.filter(({ id }) => id === user.id), ...people.filter(({ id }) => id !== user.id)];
  }

  /**
   * Everybody who holds one of these permissions in a shop: by the role in the company, for shop-scoped roles at home or where
   * the shop was given to them, and there not with a smaller role that leaves it out. Each role and the grants of the shop are
   * read once for everyone.
   */
  private async peopleWith(permissions: readonly string[], user: RequestUser, shopId?: string) {
    const target = shopId ?? user.shopId;
    const { companyId } = user;
    if (!target || !companyId) throw new BadRequestException('A company-linked shop is required');
    assertShopScope(user, target);
    const members = await this.prisma.companyMembership.findMany({
      where: { ...paidMemberships(companyId), user: { isActive: true, deletedAt: null } },
      select: { userId: true, defaultShopId: true, role: true, user: { select: { name: true } } },
      orderBy: { user: { name: 'asc' } },
      take: 200,
    });
    const known = new Map<string, boolean>();
    const holds = async (role: (typeof members)[number]['role']) => {
      const found = known.get(role.id);
      if (found !== undefined) return found;
      const held = await resolveRolePermissions(this.prisma, companyId, role);
      const may = permissions.some((permission) => holdsPermission(held, permission));
      known.set(role.id, may);
      return may;
    };
    const able: typeof members = [];
    for (const member of members) if (await holds(member.role)) able.push(member);
    const needsGrant = new Set(able.filter((m) => isShopScopedRole(m.role.name) && m.defaultShopId !== target).map((m) => m.userId));
    const grants = needsGrant.size ? await this.prisma.userShopAccess.findMany({ where: { userId: { in: [...needsGrant] }, shopId: target, companyId }, select: { userId: true, role: true } }) : [];
    const granted = new Set<string>();
    for (const grant of grants) if (!grant.role || (await holds(grant.role))) granted.add(grant.userId);
    return able.filter((m) => !needsGrant.has(m.userId) || granted.has(m.userId)).map((m) => ({ id: m.userId, name: m.user.name, role: m.role.name }));
  }

  /**
   * Approve and post, in the caller's transaction: if posting fails, nothing changes and the count stays pending.
   * The approver gives a reason for every line that differs; the phone app already installed cannot, so its
   * approvals are recorded as such.
   */
  async applyApproval(tx: Tx, sessionId: string, approverId: string, reasons: ApproveStocktakeDto['reasons'], options: { fromPhoneApp?: boolean } = {}) {
    const session = await tx.stockCountSession.findUniqueOrThrow({ where: { id: sessionId }, include: { items: { include: { product: { select: { productCode: true } } } } } });
    const counters = [session.startedById, ...(Array.isArray(session.assignedCounterIds) ? (session.assignedCounterIds as string[]) : []), ...session.items.map((i) => i.countedById)];
    if (counters.includes(approverId)) throw new BadRequestException('Self-approval is not allowed');
    const problem = await this.approverProblem(tx, session.companyId, session.shopId, approverId);
    if (problem) throw new BadRequestException(problem);
    const uncounted = session.items.filter((i) => !i.countedAt);
    if (uncounted.length) throw new BadRequestException(`${uncounted.length} line${uncounted.length === 1 ? ' was' : 's were'} never counted. Send the count back.`);
    const differing = session.items.filter((i) => !new Prisma.Decimal(i.countedQty).eq(i.expectedQty ?? 0));
    const given = new Map((reasons ?? []).map((r) => [r.itemId, r]));
    const missing = differing.filter((i) => !given.has(i.id));
    if (missing.length && !options.fromPhoneApp) {
      throw new BadRequestException({ code: 'STOCK_COUNT_REASONS', message: `Give a reason for every line that differs (${missing.length} missing: ${missing.slice(0, 3).map((i) => i.product.productCode).join(', ')}${missing.length > 3 ? ', …' : ''})`, details: { itemIds: missing.map((i) => i.id) } });
    }
    for (const item of differing) {
      const reason = given.get(item.id);
      await tx.stockCountItem.update({ where: { id: item.id }, data: reason ? { approvalReason: reason.reason, approvalNote: reason.note?.trim() || null } : { approvalReason: 'OTHER', approvalNote: 'Approved in the phone app' } });
    }
    await tx.stockCountSession.update({ where: { id: sessionId }, data: { status: StockCountStatus.APPROVED, approvedById: approverId, approvedAt: new Date() } });
    return this.postWithin(tx, sessionId, approverId);
  }

  async approve(user: RequestUser, sessionId: string, dto: ApproveStocktakeDto = {}, options: { fromPhoneApp?: boolean } = {}) {
    const session = await this.get(user, sessionId);
    if (session.status !== StockCountStatus.PENDING_APPROVAL || session.approvalAssigneeId !== user.id || !session.approvalId) throw new BadRequestException('You are not authorized to approve this stocktake');
    // Like a sale, posting relies on the per-product lock each movement takes, not on serializable isolation: a
    // shop that keeps selling would otherwise abort a large count's posting every time.
    return this.prisma.$transaction(async (tx) => {
      const approval = await tx.approvalRequest.updateMany({ where: { id: session.approvalId!, assignedTo: user.id, status: ApprovalStatus.PENDING }, data: { status: ApprovalStatus.APPROVED, approvedAt: new Date() } });
      if (approval.count !== 1) throw new ConflictException('Approval was already processed');
      const posted = await this.applyApproval(tx, sessionId, user.id, dto.reasons, options);
      const request = await tx.approvalRequest.findUniqueOrThrow({ where: { id: session.approvalId! } });
      await this.approvals?.notifyDecided(tx, request, 'APPROVED', { deciderId: user.id });
      await this.audit.log(buildApproveAudit({ companyId: session.companyId, userId: user.id, approvalId: request.id, approvalType: request.approvalType, documentNumber: request.documentNumber }), tx);
      return posted;
    }, { timeout: POSTING_TIMEOUT_MS });
  }

  /**
   * The count goes back to the counter. The figures are kept in the history; lines named are cleared to be counted
   * again, and only those can then be changed. Runs in the caller's transaction.
   */
  async sendBack(tx: Tx, sessionId: string, approverId: string, reason: string, itemIds: string[] = []) {
    const session = await tx.stockCountSession.findUniqueOrThrow({ where: { id: sessionId }, include: { items: true } });
    const chosen = new Set(itemIds);
    const lines = chosen.size ? session.items.filter((i) => chosen.has(i.id)) : session.items.filter((i) => i.countedAt);
    if (chosen.size && lines.length !== chosen.size) throw new BadRequestException('Some of these lines are not part of this count');
    await tx.stockCountRecount.createMany({ data: lines.map((i) => ({ sessionId, productId: i.productId, countedQty: i.countedQty, expectedQty: i.expectedQty, serialNumbers: i.serialNumbers, countedById: i.countedById, countedAt: i.countedAt, sentBackById: approverId, reason })) });
    await tx.stockCountItem.updateMany({ where: { sessionId }, data: { recountRequired: false, flag: null } });
    if (chosen.size) {
      await tx.stockCountItem.updateMany({ where: { sessionId, id: { in: [...chosen] } }, data: { recountRequired: true, countedQty: 0, expectedQty: null, countedAt: null, countedById: null, unitCost: null, serialNumbers: [] } });
    }
    return tx.stockCountSession.update({ where: { id: sessionId }, data: { status: StockCountStatus.REJECTED, rejectedById: approverId, rejectedAt: new Date(), rejectionReason: reason }, include: { items: true } });
  }

  reject(user: RequestUser, sessionId: string, dto: RejectStocktakeDto) {
    return this.decideBack(user, sessionId, dto.reason, []);
  }

  recount(user: RequestUser, sessionId: string, dto: RecountStocktakeDto) {
    return this.decideBack(user, sessionId, dto.reason, dto.itemIds);
  }

  private async decideBack(user: RequestUser, sessionId: string, reason: string, itemIds: string[]) {
    const session = await this.get(user, sessionId);
    if (session.status !== StockCountStatus.PENDING_APPROVAL || session.approvalAssigneeId !== user.id || !session.approvalId) throw new BadRequestException('You are not authorized to reject this stocktake');
    return this.prisma.$transaction(async (tx) => {
      const approval = await tx.approvalRequest.updateMany({ where: { id: session.approvalId!, assignedTo: user.id, status: ApprovalStatus.PENDING }, data: { status: ApprovalStatus.REJECTED, rejectionReason: reason, rejectedAt: new Date() } });
      if (approval.count !== 1) throw new ConflictException('Approval was already processed');
      const request = await tx.approvalRequest.findUniqueOrThrow({ where: { id: session.approvalId! } });
      const updated = await this.sendBack(tx, sessionId, user.id, reason, itemIds);
      await this.approvals?.notifyDecided(tx, request, 'REJECTED', { deciderId: user.id, reason });
      await this.audit.log(buildRejectAudit({ companyId: session.companyId, userId: user.id, approvalId: request.id, approvalType: request.approvalType, documentNumber: request.documentNumber, reason }), tx);
      return updated;
    }, { timeout: 30_000 });
  }

  /** Stops a count before it is posted: its products are free again and nothing moves. */
  async cancel(user: RequestUser, sessionId: string, dto: CancelStocktakeDto) {
    const session = await this.get(user, sessionId);
    if (!CANCELLABLE.includes(session.status)) throw new BadRequestException('A posted or cancelled count cannot be cancelled');
    const counterIds = Array.isArray(session.assignedCounterIds) ? (session.assignedCounterIds as string[]) : [];
    if (!MANAGER_ROLES.includes(user.role) && ![session.startedById, session.approvalAssigneeId, ...counterIds].includes(user.id)) {
      throw new ForbiddenException('Only the people on this count or a manager can cancel it');
    }
    return this.prisma.$transaction(async (tx) => {
      const cancelled = await tx.stockCountSession.updateMany({ where: { id: sessionId, status: session.status }, data: { status: StockCountStatus.CANCELLED, cancelledById: user.id, cancelledAt: new Date(), cancelReason: dto.reason } });
      if (cancelled.count !== 1) throw new ConflictException('This stocktake changed meanwhile; reload it');
      await this.release(tx, sessionId);
      // A request still waiting leaves the approver's inbox.
      if (session.approvalId) {
        await tx.approvalRequest.updateMany({ where: { id: session.approvalId, status: ApprovalStatus.PENDING }, data: { status: ApprovalStatus.REJECTED, rejectionReason: `Count cancelled: ${dto.reason}`, rejectedAt: new Date() } });
      }
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'STOCKTAKE', entityId: sessionId, newValues: { status: 'CANCELLED', reason: dto.reason } }, tx);
      return tx.stockCountSession.findUniqueOrThrow({ where: { id: sessionId }, include: { items: true } });
    });
  }

  /** For counts approved before approving also posted. */
  async post(user: RequestUser, sessionId: string) {
    const session = await this.get(user, sessionId);
    if (session.status === StockCountStatus.POSTED) return session;
    if (session.status !== StockCountStatus.APPROVED) throw new BadRequestException('Only an approved stocktake can be posted');
    return this.prisma.$transaction((tx) => this.postWithin(tx, sessionId, user.id), { timeout: POSTING_TIMEOUT_MS });
  }

  private async postWithin(tx: Tx, sessionId: string, userId: string) {
    // Locks the count, so two posts of it can't both move stock: the second waits, then finds it posted.
    await tx.stockCountSession.updateMany({ where: { id: sessionId, status: StockCountStatus.APPROVED }, data: { updatedAt: new Date() } });
    const locked = await tx.stockCountSession.findUnique({ where: { id: sessionId }, include: { items: { orderBy: { productId: 'asc' } } } });
    if (!locked || locked.status !== StockCountStatus.APPROVED) {
      if (locked?.status === StockCountStatus.POSTED) return locked;
      throw new ConflictException('Stocktake status changed');
    }
    // A count moves only products it holds. Every count takes them by the time it is sent; one that overlapped an
    // older count before holds existed never got them, and posting it would take the same difference off twice.
    const moving = locked.items.filter((i) => i.countedAt !== null && !new Prisma.Decimal(i.countedQty).eq(i.expectedQty ?? 0)).map((i) => i.productId);
    const held = await tx.stockCountHold.findMany({ where: { sessionId: locked.id, productId: { in: moving } }, select: { productId: true } });
    if (held.length < moving.length) {
      const others = await this.clashes(tx, locked.companyId, locked.shopId, moving, locked.id);
      if (others.length) throw this.clashError(others);
      throw new ConflictException('This count overlapped another one, so it cannot be posted. Cancel it and count these products again.');
    }
    // Variances are valued with the shop's own costing method: a shortfall
    // consumes FIFO layers in a FIFO shop, and a surplus comes in at the
    // current average cost.
    const method = await this.valuation.costingMethodFor(tx, locked.shopId);
    // The variances move stock today in the shop's own calendar.
    const postedAt = await shopToday(tx, locked.shopId);
    // Net book value the count added (surpluses) less what it removed (shortfalls).
    let netValue = new Prisma.Decimal(0);
    // The same net value by product, so the books can split the stock account by category.
    const netByProduct = new Map<string, Prisma.Decimal>();
    // B3.7d: a serialised product's difference names its serials (checked again now): missing ones are written off,
    // found ones (and units registered) come in. A failure leaves the count as it was, its serials editable.
    const serialPlan = await this.checkSerials(tx, locked);
    if (serialPlan) {
      const document = { type: 'STOCKTAKE', id: locked.id, number: locked.sessionNumber };
      for (const item of locked.items) {
        const plan = serialPlan.plans.get(item.productId);
        if (!plan) continue;
        if (plan.missing.length) await this.serials!.move(tx, { companyId: serialPlan.companyId, productId: item.productId, quantity: plan.missing.length, serials: plan.missing, from: [SerialNumberStatus.IN_STOCK], fromShopId: locked.shopId, to: { status: SerialNumberStatus.SCRAPPED }, event: 'LOST_IN_COUNT', document, userId, label: `${locked.sessionNumber} short` });
        if (plan.found.length) await this.serials!.found(tx, { companyId: serialPlan.companyId, shopId: locked.shopId, productId: item.productId, quantity: plan.found.length, serials: plan.found, document, userId, label: `${locked.sessionNumber} over` });
      }
    }
    // A product is on a count once (unique per session), so no line's movement changes another's average cost.
    const gaining = locked.items.filter((i) => i.countedAt !== null && new Prisma.Decimal(i.countedQty).gt(i.expectedQty ?? 0)).map((i) => i.productId);
    const summaries = gaining.length ? await tx.stockSummary.findMany({ where: { shopId: locked.shopId, productId: { in: gaining } }, select: { productId: true, avgCost: true } }) : [];
    const avgCostOf = new Map(summaries.map((s) => [s.productId, s.avgCost]));
    const missing: { productId: string; quantity: Prisma.Decimal }[] = [];
    for (const item of locked.items) {
      // A line nobody counted never moves stock.
      if (item.countedAt === null) continue;
      const variance = new Prisma.Decimal(item.countedQty).sub(item.expectedQty ?? 0);
      if (variance.eq(0)) continue;
      const qty = variance.abs();
      const movement = { type: TransactionType.ADJUSTMENT, ref: locked.sessionNumber, date: postedAt, shopId: locked.shopId, productId: item.productId, qty, method, remarks: item.approvalReason ?? item.varianceReason ?? 'Approved stocktake variance', sourceType: 'STOCKTAKE', sourceId: locked.id, sourceLineId: item.id, idempotencyKey: `stocktake:${locked.id}:${item.id}`, userId };
      if (variance.gt(0)) {
        const gained = await this.valuation.postInflow(tx, { ...movement, unitCost: avgCostOf.get(item.productId) ?? new Prisma.Decimal(0) });
        netValue = netValue.add(gained.movement.value ?? 0);
        netByProduct.set(item.productId, (netByProduct.get(item.productId) ?? new Prisma.Decimal(0)).add(gained.movement.value ?? 0));
      } else {
        const lost = await this.valuation.postOutflow(tx, movement);
        missing.push({ productId: item.productId, quantity: qty });
        netValue = netValue.sub(lost.movement.value ?? 0);
        netByProduct.set(item.productId, (netByProduct.get(item.productId) ?? new Prisma.Decimal(0)).sub(lost.movement.value ?? 0));
      }
    }
    // Tell the books the count's net effect on stock value (a surplus is positive, a shortfall negative).
    await this.ledger.onStockCounted(tx, {
      shopId: locked.shopId,
      userId,
      sessionId: locked.id,
      sessionNumber: locked.sessionNumber,
      netValue,
      byCategory: await stockValuesByCategory(tx, [...netByProduct].map(([productId, value]) => ({ productId, value }))),
    });
    await this.release(tx, locked.id);
    await this.lowStock?.announce(tx, { shopId: locked.shopId, userId, document: { type: 'STOCKTAKE', number: locked.sessionNumber }, left: missing });
    return tx.stockCountSession.update({ where: { id: locked.id }, data: { status: StockCountStatus.POSTED, postedAt: new Date() }, include: { items: true } });
  }

  // ---------------------------------------------------------------- settings

  private async thresholds(db: Tx | PrismaService, companyId: string) {
    const row = await db.companySetting.findUnique({ where: { companyId_key: { companyId, key: THRESHOLDS_KEY } }, select: { value: true } });
    return parseThresholds(row?.value);
  }

  async settings(user: RequestUser) {
    if (!user.companyId) throw new BadRequestException('A company is required');
    return this.thresholds(this.prisma, user.companyId);
  }

  async saveSettings(user: RequestUser, dto: StocktakeSettingsDto) {
    if (!user.companyId) throw new BadRequestException('A company is required');
    if (user.role !== RoleName.OWNER && user.role !== RoleName.ADMIN) throw new ForbiddenException('Only an owner or admin can change these');
    const companyId = user.companyId;
    const value = JSON.stringify({ largeUnits: dto.largeUnits, largePercent: dto.largePercent, largeValue: dto.largeValue });
    await this.prisma.companySetting.upsert({ where: { companyId_key: { companyId, key: THRESHOLDS_KEY } }, create: { companyId, key: THRESHOLDS_KEY, value }, update: { value } });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'STOCKTAKE_SETTINGS', entityId: companyId, newValues: JSON.parse(value) });
    return parseThresholds(value);
  }

  async get(user: RequestUser, id: string) {
    const session = await this.prisma.stockCountSession.findUnique({ where: { id }, include: WITH_ITEMS });
    if (!session) throw new NotFoundException('Stocktake not found');
    assertShopScope(user, session.shopId);
    return session;
  }
}
