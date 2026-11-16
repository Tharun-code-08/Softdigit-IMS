import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, GlAccountType, GlRootType, GlVoucherType, Prisma, ShareClass, ShareEntryKind, ShareholderKind } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { reportCsvCell } from '../../reports/report-csv';
import { assertBooksActive } from '../core/books-guards';
import { isValidPan } from '../core/required-accounts';
import { LedgerPostingService, toLedgerHttpError } from '../ledger/ledger-posting.service';
import type { RecordShareEntryDto, SaveShareholderDto, SaveShareTypeDto, ShareLedgerQueryDto } from './dto/share-register.dto';
import { entryShapeProblem, issueFigures, positions, registerProblem, type RegisterProblem, shareBalance, type ShareMove, sharesHeld } from './share-register';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const dateOnly = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
const TX = { timeout: 20_000, maxWait: 10_000 };
const KIND_WORD: Record<ShareEntryKind, string> = { ISSUE: 'Issue', TRANSFER: 'Transfer', BUYBACK: 'Buy-back' };
/** Most entries read for one list (a register has few). */
const LEDGER_LIMIT = 2000;

const moveFields = { transferDate: true, entryNumber: true, shareTypeId: true, fromShareholderId: true, toShareholderId: true, shares: true } satisfies Prisma.ShareTransferSelect;
type MoveRow = Prisma.ShareTransferGetPayload<{ select: typeof moveFields }>;
const toMove = (row: MoveRow): ShareMove => ({ date: row.transferDate, entryNumber: row.entryNumber, shareTypeId: row.shareTypeId, fromId: row.fromShareholderId, toId: row.toShareholderId, shares: row.shares });

const holderFields = { id: true, folioNumber: true, name: true } satisfies Prisma.ShareholderSelect;
const entryInclude = {
  shareType: { select: { id: true, name: true } },
  from: { select: holderFields },
  to: { select: holderFields },
  reverses: { select: { id: true, entryNumber: true } },
  reversedBy: { select: { id: true, entryNumber: true } },
} satisfies Prisma.ShareTransferInclude;
type EntryRow = Prisma.ShareTransferGetPayload<{ include: typeof entryInclude }>;

type NewEntry = {
  kind: ShareEntryKind;
  date: Date;
  shareTypeId: string;
  fromId: string | null;
  toId: string | null;
  shares: number;
  pricePerShare: Prisma.Decimal | null;
  amount: Prisma.Decimal | null;
  certificateNumber?: string | null;
  distinctiveFrom?: number | null;
  distinctiveTo?: number | null;
  remarks: string | null;
  reversesId?: string;
  /** An issue to post to the books. */
  post?: { accountId: string; premiumAccountId?: string };
  /** The voucher of the entry being reversed, to reverse with it. */
  reverseVoucherId?: string | null;
};

/**
 * The share register (accounting roadmap 7.3): the classes of share, the shareholders (the register of members), and
 * every issue, transfer and buy-back. Holdings are never stored: they are worked out from the entries, which are
 * history (a database trigger refuses a change or a delete) and are undone only by an entry going the other way.
 *
 * An entry is refused when it would have someone part with shares they do not hold on that day (now or at any later
 * entry), or put more shares in issue than the class authorises. An issue can be posted to the books as it is entered
 * (the money in, face value to Share Capital, the rest to a premium account); everything else writes the register
 * only, and its money, if any, is a journal.
 */
@Injectable()
export class ShareRegisterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: LedgerPostingService,
  ) {}

  // ---------------------------------------------------------------------------------------------------------------
  // Share classes

  async listTypes(companyId: string) {
    const [types, moves] = await Promise.all([this.prisma.shareType.findMany({ where: { companyId }, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] }), this.moves(this.prisma, companyId)]);
    const totals = new Map(shareBalance(moves, types).classes.map((c) => [c.shareTypeId, c]));
    const used = new Set(moves.map((m) => m.shareTypeId));
    return types.map((type) => {
      const total = totals.get(type.id)!;
      return { ...typeView(type), issued: total.issued, unissued: total.unissued, paidUp: total.paidUp.toFixed(2), holders: total.holders, inUse: used.has(type.id) };
    });
  }

  async createType(user: RequestUser, companyId: string, dto: SaveShareTypeDto) {
    const created = await this.unique(`There is already a class of share called ${dto.name.trim()}`, () => this.prisma.shareType.create({ data: { companyId, ...typeFields(dto), createdById: user.id } }));
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'SHARE_TYPE', entityId: created.id, newValues: { name: created.name, faceValue: created.faceValue.toFixed(2), authorisedShares: created.authorisedShares } });
    return typeView(created);
  }

  /** The face value is fixed once shares of the class are in the register; the authorised number cannot go below what is in issue. */
  async updateType(user: RequestUser, companyId: string, id: string, dto: SaveShareTypeDto) {
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, companyId);
      const current = await tx.shareType.findFirst({ where: { id, companyId } });
      if (!current) throw new NotFoundException('Class of share not found');
      const fields = typeFields(dto);
      const moves = (await this.moves(tx, companyId)).filter((m) => m.shareTypeId === id);
      if (moves.length && !fields.faceValue.equals(current.faceValue)) throw new ConflictException('Shares of this class are in the register: its face value cannot change');
      const over = registerProblem(moves, new Map([[id, fields.authorisedShares]]));
      if (over?.problem === 'OVER_AUTHORISED') throw new ConflictException(`${over.authorised + over.over} shares of this class were in issue on ${iso(over.move.date)}: the authorised number cannot be lower`);
      const updated = await this.unique(`There is already a class of share called ${dto.name.trim()}`, () => tx.shareType.update({ where: { id }, data: { ...fields, updatedById: user.id } }));
      await this.audit.logTenant(
        user,
        { action: AuditAction.UPDATE, entityType: 'SHARE_TYPE', entityId: id, oldValues: { name: current.name, authorisedShares: current.authorisedShares, isActive: current.isActive }, newValues: { name: updated.name, authorisedShares: updated.authorisedShares, isActive: updated.isActive } },
        tx,
      );
      return typeView(updated);
    }, TX);
  }

  async removeType(user: RequestUser, companyId: string, id: string) {
    const current = await this.prisma.shareType.findFirst({ where: { id, companyId }, include: { _count: { select: { transfers: true } } } });
    if (!current) throw new NotFoundException('Class of share not found');
    if (current._count.transfers) throw new ConflictException('Shares of this class are in the register: make it inactive instead');
    await this.prisma.shareType.delete({ where: { id } });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'SHARE_TYPE', entityId: id, oldValues: { name: current.name } });
    return { deleted: true };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Shareholders

  /** The register of members: each shareholder with what they hold now. */
  async listShareholders(companyId: string) {
    const [holders, types, moves] = await Promise.all([
      this.prisma.shareholder.findMany({ where: { companyId }, orderBy: [{ isActive: 'desc' }, { folioNumber: 'asc' }] }),
      this.prisma.shareType.findMany({ where: { companyId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.moves(this.prisma, companyId),
    ]);
    const { held } = positions(moves);
    const inRegister = new Set(moves.flatMap((m) => [m.fromId, m.toId]));
    return holders.map((holder) => ({
      ...holderView(holder),
      holdings: types.map((type) => ({ shareTypeId: type.id, shareType: type.name, shares: sharesHeld(held, holder.id, type.id) })).filter((h) => h.shares > 0),
      inRegister: inRegister.has(holder.id),
    }));
  }

  async createShareholder(user: RequestUser, companyId: string, dto: SaveShareholderDto) {
    const fields = holderFieldsOf(dto);
    const created = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, companyId);
      const folioNumber = fields.folioNumber ?? (await this.nextFolio(tx, companyId));
      return this.unique(`Folio ${folioNumber} is another shareholder's`, () => tx.shareholder.create({ data: { companyId, ...fields, folioNumber, createdById: user.id } }));
    }, TX);
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'SHAREHOLDER', entityId: created.id, newValues: { folioNumber: created.folioNumber, name: created.name } });
    return { ...holderView(created), holdings: [], inRegister: false };
  }

  async updateShareholder(user: RequestUser, companyId: string, id: string, dto: SaveShareholderDto) {
    const current = await this.prisma.shareholder.findFirst({ where: { id, companyId } });
    if (!current) throw new NotFoundException('Shareholder not found');
    const fields = holderFieldsOf(dto);
    const folioNumber = fields.folioNumber ?? current.folioNumber;
    const updated = await this.unique(`Folio ${folioNumber} is another shareholder's`, () => this.prisma.shareholder.update({ where: { id }, data: { ...fields, folioNumber, updatedById: user.id } }));
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'SHAREHOLDER',
      entityId: id,
      oldValues: { folioNumber: current.folioNumber, name: current.name, isActive: current.isActive },
      newValues: { folioNumber: updated.folioNumber, name: updated.name, isActive: updated.isActive },
    });
    return holderView(updated);
  }

  /** Deletes a shareholder who was never in the register; one who was stays, with their history. */
  async removeShareholder(user: RequestUser, companyId: string, id: string) {
    const current = await this.prisma.shareholder.findFirst({ where: { id, companyId }, include: { _count: { select: { sharesIn: true, sharesOut: true } } } });
    if (!current) throw new NotFoundException('Shareholder not found');
    if (current._count.sharesIn || current._count.sharesOut) throw new ConflictException('They are in the register: make them inactive instead, so the history stays');
    await this.prisma.shareholder.delete({ where: { id } });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'SHAREHOLDER', entityId: id, oldValues: { folioNumber: current.folioNumber, name: current.name } });
    return { deleted: true };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The register

  /** The share ledger: the entries, latest first, for a shareholder, a class or a range of dates. */
  async ledgerRows(companyId: string, query: ShareLedgerQueryDto = {}) {
    const rows = await this.prisma.shareTransfer.findMany({
      where: {
        companyId,
        ...(query.shareTypeId ? { shareTypeId: query.shareTypeId } : {}),
        ...(query.shareholderId ? { OR: [{ fromShareholderId: query.shareholderId }, { toShareholderId: query.shareholderId }] } : {}),
        ...(query.from || query.to ? { transferDate: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lte: dateOnly(query.to) } : {}) } } : {}),
      },
      include: entryInclude,
      orderBy: [{ transferDate: 'desc' }, { entryNumber: 'desc' }],
      take: LEDGER_LIMIT,
    });
    return rows.map(entryView);
  }

  async ledgerCsv(companyId: string, query: ShareLedgerQueryDto = {}): Promise<{ filename: string; content: string }> {
    const rows = await this.ledgerRows(companyId, query);
    const header = ['Entry', 'Date', 'Kind', 'Class', 'From', 'To', 'Shares', 'Price per share', 'Amount', 'Certificate', 'Distinctive numbers', 'Reverses entry', 'Reversed by entry', 'Remarks'];
    const holder = (h: { folioNumber: string; name: string } | null) => (h ? `${h.name} (${h.folioNumber})` : '');
    const lines = rows.map((r) => [
      r.entryNumber,
      r.date,
      KIND_WORD[r.kind],
      r.shareType.name,
      holder(r.from),
      holder(r.to),
      r.shares,
      r.pricePerShare === null ? '' : Number(r.pricePerShare),
      r.amount === null ? '' : Number(r.amount),
      r.certificateNumber ?? '',
      r.distinctiveFrom === null ? '' : `${r.distinctiveFrom} to ${r.distinctiveTo}`,
      r.reverses?.entryNumber ?? '',
      r.reversedBy?.entryNumber ?? '',
      r.remarks ?? '',
    ]);
    return { filename: 'share-ledger.csv', content: csv([header, ...lines]) };
  }

  /** Who holds what at the end of a day (by default, now), and each class's shares in issue against those authorised. */
  async balance(companyId: string, asOf?: string) {
    const day = asOf ? dateOnly(asOf) : undefined;
    const [holders, types, moves] = await Promise.all([this.prisma.shareholder.findMany({ where: { companyId } }), this.prisma.shareType.findMany({ where: { companyId }, orderBy: { name: 'asc' } }), this.moves(this.prisma, companyId)]);
    const holderOf = new Map(holders.map((h) => [h.id, h]));
    const typeOf = new Map(types.map((t) => [t.id, t]));
    const { rows, classes } = shareBalance(moves, types, day);
    const sorted = rows
      .map((row) => ({ row, holder: holderOf.get(row.holderId)!, type: typeOf.get(row.shareTypeId)! }))
      .sort((a, b) => a.type.name.localeCompare(b.type.name) || b.row.shares - a.row.shares || a.holder.folioNumber.localeCompare(b.holder.folioNumber));
    return {
      asOf: day ? iso(day) : null,
      rows: sorted.map(({ row, holder, type }) => ({
        shareholder: { id: holder.id, folioNumber: holder.folioNumber, name: holder.name, kind: holder.kind },
        shareType: { id: type.id, name: type.name },
        shares: row.shares,
        faceValue: row.faceValue.toFixed(2),
        percentOfClass: row.percentOfClass,
      })),
      classes: classes.map((c) => {
        const type = typeOf.get(c.shareTypeId)!;
        return { shareType: { id: type.id, name: type.name, shareClass: type.shareClass, faceValue: type.faceValue.toFixed(2) }, issued: c.issued, authorised: c.authorised, unissued: c.unissued, paidUp: c.paidUp.toFixed(2), holders: c.holders };
      }),
      paidUp: classes.reduce((sum, c) => sum.add(c.paidUp), new Prisma.Decimal(0)).toFixed(2),
    };
  }

  async balanceCsv(companyId: string, asOf?: string): Promise<{ filename: string; content: string }> {
    const report = await this.balance(companyId, asOf);
    const header = ['Folio', 'Shareholder', 'Class', 'Shares', 'Face value', '% of class'];
    const lines = report.rows.map((r) => [r.shareholder.folioNumber, r.shareholder.name, r.shareType.name, r.shares, Number(r.faceValue), Number(r.percentOfClass)]);
    return { filename: `share-balance${report.asOf ? `-${report.asOf}` : ''}.csv`, content: csv([header, ...lines]) };
  }

  /** Enters an issue, a transfer or a buy-back. */
  async record(user: RequestUser, companyId: string, dto: RecordShareEntryDto) {
    const shape = entryShapeProblem({ kind: dto.kind, fromId: dto.fromShareholderId, toId: dto.toShareholderId, shares: dto.shares, distinctiveFrom: dto.distinctiveFrom, distinctiveTo: dto.distinctiveTo });
    if (shape) throw new BadRequestException(shape);
    if (dto.accountId && dto.kind !== ShareEntryKind.ISSUE) throw new BadRequestException('Only an issue is posted to the books from here: enter the money of a transfer or a buy-back as a journal');
    if (dto.premiumAccountId && !dto.accountId) throw new BadRequestException('The premium account applies only when the issue is posted to the books: give the account the money came into');
    const date = dateOnly(dto.transferDate);
    if (date.getTime() > (await this.today(companyId)).getTime()) throw new BadRequestException('A register entry cannot be dated after today');
    const price = dto.pricePerShare === undefined ? null : new Prisma.Decimal(dto.pricePerShare);
    return this.inRegisterTx(async (tx) => {
      const type = await tx.shareType.findFirst({ where: { id: dto.shareTypeId, companyId } });
      if (!type) throw new BadRequestException('Class of share not found');
      if (dto.kind === ShareEntryKind.ISSUE && !type.isActive) throw new BadRequestException(`${type.name} is inactive: it takes no new issues`);
      const ids = [dto.fromShareholderId, dto.toShareholderId].filter((id): id is string => Boolean(id));
      const holders = await tx.shareholder.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, name: true, isActive: true } });
      if (holders.length !== ids.length) throw new BadRequestException('Shareholder not found');
      const receiver = holders.find((h) => h.id === dto.toShareholderId);
      if (receiver && !receiver.isActive) throw new BadRequestException(`${receiver.name} is inactive and cannot be given shares`);
      return this.write(tx, user, companyId, {
        kind: dto.kind,
        date,
        shareTypeId: type.id,
        fromId: dto.fromShareholderId ?? null,
        toId: dto.toShareholderId ?? null,
        shares: dto.shares,
        pricePerShare: price,
        amount: price ? price.mul(dto.shares).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP) : null,
        certificateNumber: dto.certificateNumber?.trim() || null,
        distinctiveFrom: dto.distinctiveFrom ?? null,
        distinctiveTo: dto.distinctiveTo ?? null,
        remarks: dto.remarks?.trim() || null,
        post: dto.accountId ? { accountId: dto.accountId, premiumAccountId: dto.premiumAccountId } : undefined,
      });
    }, companyId);
  }

  /**
   * Undoes an entry with one going the other way, dated the same day (and reverses the voucher it posted, if any).
   * Refused while the shares have moved on: undo the later entries first.
   */
  async reverse(user: RequestUser, companyId: string, id: string, reason: string) {
    return this.inRegisterTx(async (tx) => {
      const original = await tx.shareTransfer.findFirst({ where: { id, companyId }, include: { reversedBy: { select: { entryNumber: true } } } });
      if (!original) throw new NotFoundException('Register entry not found');
      if (original.reversesId) throw new ConflictException('An entry that reverses another cannot itself be reversed: enter it again instead');
      if (original.reversedBy) throw new ConflictException(`Already reversed by entry ${original.reversedBy.entryNumber}`);
      try {
        return await this.write(tx, user, companyId, {
          kind: original.kind,
          date: original.transferDate,
          shareTypeId: original.shareTypeId,
          fromId: original.toShareholderId,
          toId: original.fromShareholderId,
          shares: original.shares,
          pricePerShare: original.pricePerShare,
          amount: original.amount,
          remarks: `Reversal of entry ${original.entryNumber}: ${reason.trim()}`.slice(0, 500),
          reversesId: original.id,
          reverseVoucherId: original.voucherId,
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('The entry was reversed meanwhile; refresh');
        throw error;
      }
    }, companyId);
  }

  async today(companyId: string): Promise<Date> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }

  // ---------------------------------------------------------------------------------------------------------------

  /** One register change at a time per company, so entry numbers run in order and the checks see every entry. */
  private async inRegisterTx<T>(work: (tx: Prisma.TransactionClient) => Promise<T>, companyId: string): Promise<T> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, companyId);
        return work(tx);
      }, TX);
    } catch (error) {
      // A voucher refused by the ledger (a locked period, before the books start) reads as what it is.
      throw toLedgerHttpError(error);
    }
  }

  /** Checks the register with the new entry in it, posts or reverses its voucher, and writes it. */
  private async write(tx: Prisma.TransactionClient, user: RequestUser, companyId: string, entry: NewEntry) {
    const [moves, types] = await Promise.all([this.moves(tx, companyId), tx.shareType.findMany({ where: { companyId }, select: { id: true, name: true, faceValue: true, authorisedShares: true } })]);
    const entryNumber = moves.reduce((max, m) => Math.max(max, m.entryNumber), 0) + 1;
    const move: ShareMove = { date: entry.date, entryNumber, shareTypeId: entry.shareTypeId, fromId: entry.fromId, toId: entry.toId, shares: entry.shares };
    const problem = registerProblem([...moves.filter((m) => m.shareTypeId === entry.shareTypeId), move], new Map(types.map((t) => [t.id, t.authorisedShares])));
    const type = types.find((t) => t.id === entry.shareTypeId)!;
    if (problem) throw new ConflictException(await this.describe(tx, problem, move, type.name));

    const id = randomUUID();
    let voucherId: string | null = null;
    if (entry.post) voucherId = await this.postIssue(tx, user, companyId, { id, entryNumber, entry, post: entry.post, type });
    else if (entry.reverseVoucherId) {
      const { voucher } = await this.ledger.reverse(tx, { companyId, voucherId: entry.reverseVoucherId, postingDate: entry.date, description: entry.remarks, createdById: user.id });
      voucherId = voucher.id;
    }
    const created = await tx.shareTransfer.create({
      data: {
        id,
        companyId,
        entryNumber,
        kind: entry.kind,
        transferDate: entry.date,
        shareTypeId: entry.shareTypeId,
        fromShareholderId: entry.fromId,
        toShareholderId: entry.toId,
        shares: entry.shares,
        pricePerShare: entry.pricePerShare,
        amount: entry.amount,
        certificateNumber: entry.certificateNumber ?? null,
        distinctiveFrom: entry.distinctiveFrom ?? null,
        distinctiveTo: entry.distinctiveTo ?? null,
        remarks: entry.remarks,
        reversesId: entry.reversesId ?? null,
        accountId: entry.post?.accountId ?? null,
        premiumAccountId: voucherId && entry.post?.premiumAccountId ? entry.post.premiumAccountId : null,
        voucherId,
        createdById: user.id,
      },
      include: entryInclude,
    });
    await this.audit.logTenant(
      user,
      {
        action: AuditAction.CREATE,
        entityType: 'SHARE_REGISTER_ENTRY',
        entityId: created.id,
        newValues: { entryNumber, kind: entry.kind, date: iso(entry.date), shareType: type.name, from: created.from?.name ?? null, to: created.to?.name ?? null, shares: entry.shares, reverses: created.reverses?.entryNumber ?? null, posted: Boolean(voucherId) },
      },
      tx,
    );
    return entryView(created);
  }

  /** The money into a cash or bank account, the face value to Share Capital, anything above it to the premium account. */
  private async postIssue(
    tx: Prisma.TransactionClient,
    user: RequestUser,
    companyId: string,
    input: { id: string; entryNumber: number; entry: NewEntry; post: { accountId: string; premiumAccountId?: string }; type: { name: string; faceValue: Prisma.Decimal } },
  ): Promise<string> {
    const { entry, post, type } = input;
    await assertBooksActive(tx, companyId);
    if (!entry.pricePerShare) throw new BadRequestException('Give the price per share to post the issue to the books');
    const figures = issueFigures({ shares: entry.shares, faceValue: type.faceValue, pricePerShare: entry.pricePerShare });
    if (figures.premium.isNegative()) {
      throw new BadRequestException(`${type.name} has a face value of ${type.faceValue.toFixed(2)}: an issue below it is not posted from here. Leave out the account to write the register only`);
    }
    const accountIds = [post.accountId, ...(post.premiumAccountId ? [post.premiumAccountId] : [])];
    const [accounts, capital] = await Promise.all([
      tx.glAccount.findMany({ where: { companyId, id: { in: accountIds } }, select: { id: true, code: true, name: true, rootType: true, accountType: true, isGroup: true, isActive: true } }),
      tx.glAccount.findFirst({ where: { companyId, templateKey: 'share_capital' }, select: { id: true } }),
    ]);
    const money = accounts.find((a) => a.id === post.accountId);
    if (!money || money.isGroup || !money.isActive || (money.accountType !== GlAccountType.BANK && money.accountType !== GlAccountType.CASH)) {
      throw new BadRequestException('The money for the shares comes into a cash or bank account');
    }
    if (!capital) throw new BadRequestException('The books have no Share Capital account');
    const lines = [
      { accountId: money.id, debit: figures.amount },
      { accountId: capital.id, credit: figures.capital },
    ];
    if (figures.premium.gt(0)) {
      const premium = accounts.find((a) => a.id === post.premiumAccountId);
      if (!post.premiumAccountId) throw new BadRequestException('The shares are issued above face value: choose the equity account the premium goes to');
      if (!premium || premium.isGroup || !premium.isActive || premium.rootType !== GlRootType.EQUITY) throw new BadRequestException('The premium goes to an equity account');
      lines.push({ accountId: premium.id, credit: figures.premium });
    }
    const holder = entry.toId ? await tx.shareholder.findUnique({ where: { id: entry.toId }, select: { name: true } }) : null;
    const { voucher } = await this.ledger.post(tx, {
      companyId,
      voucherType: GlVoucherType.SYSTEM,
      sourceType: 'SHARE_ISSUE',
      sourceId: input.id,
      sourceEvent: 'POST',
      postingDate: entry.date,
      reference: `Share register entry ${input.entryNumber}`,
      description: `${entry.shares} ${type.name} issued to ${holder?.name ?? 'a shareholder'} at ${entry.pricePerShare.toString()} each`.slice(0, 500),
      lines,
      createdById: user.id,
    });
    return voucher.id;
  }

  /** A refusal in words: who would be short of what, and when. */
  private async describe(tx: Prisma.TransactionClient, problem: RegisterProblem, entered: ShareMove, typeName: string): Promise<string> {
    const own = problem.move === entered;
    if (problem.problem === 'OVER_AUTHORISED') {
      return `${typeName} has ${problem.authorised} authorised shares: this would put ${problem.over} more than that in issue${own ? '' : ` on ${iso(problem.move.date)}`}`;
    }
    const holder = await tx.shareholder.findUnique({ where: { id: problem.holderId }, select: { name: true } });
    const name = holder?.name ?? 'The shareholder';
    if (own) return `${name} holds ${problem.move.shares - problem.short} ${typeName} on ${iso(problem.move.date)}: ${problem.move.shares} cannot leave`;
    return `${name} would be ${problem.short} ${typeName} short on ${iso(problem.move.date)} (entry ${problem.move.entryNumber}): undo that entry first`;
  }

  private async moves(db: Prisma.TransactionClient | PrismaService, companyId: string): Promise<ShareMove[]> {
    return (await db.shareTransfer.findMany({ where: { companyId }, select: moveFields })).map(toMove);
  }

  /** The next folio not yet used: F-0001, F-0002… */
  private async nextFolio(tx: Prisma.TransactionClient, companyId: string): Promise<string> {
    const taken = new Set((await tx.shareholder.findMany({ where: { companyId }, select: { folioNumber: true } })).map((h) => h.folioNumber));
    let n = taken.size + 1;
    while (taken.has(folio(n))) n++;
    return folio(n);
  }

  private async lock(tx: Prisma.TransactionClient, companyId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'share-register:' + companyId}::text))`;
  }

  private async unique<T>(message: string, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException(message);
      throw error;
    }
  }
}

const folio = (n: number) => `F-${String(n).padStart(4, '0')}`;
const csv = (lines: (string | number)[][]) => `${lines.map((line) => line.map((cell) => reportCsvCell(cell)).join(',')).join('\n')}\n`;

function typeFields(dto: SaveShareTypeDto) {
  return {
    name: dto.name.trim(),
    shareClass: dto.shareClass ?? ShareClass.EQUITY,
    faceValue: new Prisma.Decimal(dto.faceValue),
    authorisedShares: dto.authorisedShares ?? null,
    isActive: dto.isActive ?? true,
  };
}

function typeView(type: { id: string; name: string; shareClass: ShareClass; faceValue: Prisma.Decimal; authorisedShares: number | null; isActive: boolean }) {
  return { id: type.id, name: type.name, shareClass: type.shareClass, faceValue: type.faceValue.toFixed(2), authorisedShares: type.authorisedShares, isActive: type.isActive };
}

function holderFieldsOf(dto: SaveShareholderDto) {
  const pan = dto.pan?.trim().toUpperCase() || null;
  if (pan && !isValidPan(pan)) throw new BadRequestException('That PAN does not look right: five letters, four digits and a letter');
  return {
    folioNumber: dto.folioNumber?.trim() || undefined,
    name: dto.name.trim(),
    kind: dto.kind ?? ShareholderKind.INDIVIDUAL,
    pan,
    email: dto.email?.trim() || null,
    phone: dto.phone?.trim() || null,
    address: dto.address?.trim() || null,
    remarks: dto.remarks?.trim() || null,
    isActive: dto.isActive ?? true,
  };
}

function holderView(holder: { id: string; folioNumber: string; name: string; kind: ShareholderKind; pan: string | null; email: string | null; phone: string | null; address: string | null; remarks: string | null; isActive: boolean }) {
  return { id: holder.id, folioNumber: holder.folioNumber, name: holder.name, kind: holder.kind, pan: holder.pan, email: holder.email, phone: holder.phone, address: holder.address, remarks: holder.remarks, isActive: holder.isActive };
}

function entryView(row: EntryRow) {
  return {
    id: row.id,
    entryNumber: row.entryNumber,
    kind: row.kind,
    date: iso(row.transferDate),
    shareType: row.shareType,
    from: row.from,
    to: row.to,
    shares: row.shares,
    pricePerShare: row.pricePerShare ? row.pricePerShare.toString() : null,
    amount: row.amount ? row.amount.toFixed(2) : null,
    certificateNumber: row.certificateNumber,
    distinctiveFrom: row.distinctiveFrom,
    distinctiveTo: row.distinctiveTo,
    remarks: row.remarks,
    /** The entry this one undoes, and the entry that undid this one. */
    reverses: row.reverses,
    reversedBy: row.reversedBy,
    /** Posted to the books (an issue with its money, or the reversal of one). */
    posted: Boolean(row.voucherId),
    at: row.createdAt,
  };
}
