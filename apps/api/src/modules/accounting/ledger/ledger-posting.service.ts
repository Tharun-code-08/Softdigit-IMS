import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountingBooksStatus, GlAccountType, GlPartyType, GlRootType, GlVoucherType, Prisma } from '@prisma/client';
import { roundMoney } from '../../../common/utils/money';

export type PostLine = {
  accountId: string;
  debit?: Prisma.Decimal.Value;
  credit?: Prisma.Decimal.Value;
  shopId?: string | null;
  costCenterId?: string | null;
  partyType?: GlPartyType | null;
  partyId?: string | null;
  remarks?: string | null;
  /** Accounting dimensions (slice 10.1a): { dimensionId: valueId }, at most one value per dimension. */
  dimensions?: Record<string, string> | null;
};

export type PostVoucherInput = {
  companyId: string;
  voucherType: GlVoucherType;
  /** What is posting: JOURNAL_ENTRY, GOODS_RECEIPT, INVOICE, ... */
  sourceType: string;
  sourceId: string;
  /** Which event of the source: POST, VOID, ... (REVERSE is used by reverse()). */
  sourceEvent: string;
  postingDate: Date;
  reference?: string | null;
  description?: string | null;
  lines: PostLine[];
  createdById?: string | null;
};

export type ReverseVoucherInput = {
  /** Where the line of an account goes in the reversal, such as the account it was merged into. Left out: to the same one. */
  accountOf?: (accountId: string) => string;
  companyId: string;
  voucherId: string;
  postingDate: Date;
  description?: string | null;
  createdById?: string | null;
};

const voucherWithEntries = { entries: { orderBy: { seq: 'asc' } } } satisfies Prisma.GlVoucherInclude;
export type PostedVoucher = Prisma.GlVoucherGetPayload<{ include: typeof voucherWithEntries }>;
export type PostResult = { voucher: PostedVoucher; replayed: boolean };

const ZERO = new Prisma.Decimal(0);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** At most this many dimensions per company, so a line carries at most this many values. */
export const MAX_DIMENSIONS = 5;

/** A line's dimensions as a clean { dimensionId: valueId } map, or a readable refusal. Blank values are dropped. */
export function normaliseDimensions(raw: unknown, at: string): Record<string, string> {
  if (raw === null || raw === undefined) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new BadRequestException(`${at}: dimensions must be an object of dimension and value ids`);
  const out: Record<string, string> = {};
  for (const [dimensionId, valueId] of Object.entries(raw as Record<string, unknown>)) {
    if (valueId === null || valueId === undefined || valueId === '') continue;
    if (!UUID.test(dimensionId) || typeof valueId !== 'string' || !UUID.test(valueId)) {
      throw new BadRequestException(`${at}: each dimension and value must be an id`);
    }
    out[dimensionId.toLowerCase()] = valueId.toLowerCase();
  }
  if (Object.keys(out).length > MAX_DIMENSIONS) throw new BadRequestException(`${at}: at most ${MAX_DIMENSIONS} dimensions`);
  return out;
}

/** Accounts whose lines must say which shop (branch) they belong to. */
const SHOP_REQUIRED_TYPES = new Set<GlAccountType>([GlAccountType.STOCK, GlAccountType.RECEIVABLE, GlAccountType.PAYABLE, GlAccountType.TAX]);
/** Whether a line on the account must say which shop: income, expense, stock, receivable, payable and tax accounts. */
export const accountNeedsShop = (account: { rootType: GlRootType; accountType: GlAccountType | null }) =>
  account.rootType === GlRootType.INCOME || account.rootType === GlRootType.EXPENSE || (account.accountType !== null && SHOP_REQUIRED_TYPES.has(account.accountType));
/** Accounts whose lines must name the customer or supplier, for the party sub-ledger. */
const PARTY_REQUIRED_TYPES = new Map<GlAccountType, GlPartyType>([
  [GlAccountType.RECEIVABLE, GlPartyType.CUSTOMER],
  [GlAccountType.PAYABLE, GlPartyType.SUPPLIER],
]);

/**
 * Turns a ledger trigger's error (message starting ACCOUNTING_*) into an HTTP
 * error a person can act on; anything else is returned unchanged. Use it where
 * a posting transaction commits, since the balance check runs at commit.
 */
export function toLedgerHttpError(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error);
  const match = /ACCOUNTING_([A-Z_]+): ([^\n"]+)/.exec(message);
  if (!match) return error;
  const [, code, detail] = match;
  const readable = detail.trim();
  if (code === 'PERIOD_NOT_OPEN' || code === 'NO_PERIOD' || code === 'BEFORE_BOOKS_START' || code === 'LEDGER_IMMUTABLE') {
    return new ConflictException({ code: `ACCOUNTING_${code}`, message: readable });
  }
  return new BadRequestException({ code: `ACCOUNTING_${code}`, message: readable });
}

/**
 * Posts balanced vouchers to the general ledger, inside the caller's
 * transaction, so a business document and its ledger lines commit or roll
 * back together.
 *
 * - Every post holds the company's books lock in shared mode; period locks and
 *   set-up take it exclusively, so a post cannot land in a period being locked.
 * - A voucher is keyed by (company, source type, source id, source event): a
 *   replayed post returns the voucher already posted instead of a second one.
 * - The database re-checks everything (balance at commit, open period,
 *   postable account, immutability), so a bug here cannot corrupt the ledger.
 */
@Injectable()
export class LedgerPostingService {
  async post(tx: Prisma.TransactionClient, input: PostVoucherInput): Promise<PostResult> {
    const lines = this.normalise(input.lines);
    await this.lockShared(tx, input.companyId);

    const key = {
      companyId: input.companyId,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      sourceEvent: input.sourceEvent,
    };
    const existing = await tx.glVoucher.findUnique({
      where: { companyId_sourceType_sourceId_sourceEvent: key },
      include: voucherWithEntries,
    });
    if (existing) return { voucher: existing, replayed: true };

    await this.assertLinesPostable(tx, input.companyId, lines);
    return this.insert(tx, { ...input, lines }, null);
  }

  /** Post the mirror image of a voucher (debits and credits swapped). A voucher is reversed once. */
  async reverse(tx: Prisma.TransactionClient, input: ReverseVoucherInput): Promise<PostResult> {
    await this.lockShared(tx, input.companyId);
    const original = await tx.glVoucher.findFirst({
      where: { id: input.voucherId, companyId: input.companyId },
      include: voucherWithEntries,
    });
    if (!original) throw new NotFoundException('Voucher not found');
    if (original.reversesVoucherId) throw new BadRequestException('A reversing voucher cannot itself be reversed');

    const already = await tx.glVoucher.findUnique({ where: { reversesVoucherId: original.id }, include: voucherWithEntries });
    if (already) return { voucher: already, replayed: true };

    // The reversal carries the same dimensions, so a filtered report nets the two to nothing.
    const tagged = await tx.glEntryDimension.findMany({ where: { companyId: input.companyId, glEntryId: { in: original.entries.map((e) => e.id) } } });
    const dimensionsOf = new Map<string, Record<string, string>>();
    for (const t of tagged) dimensionsOf.set(t.glEntryId, { ...(dimensionsOf.get(t.glEntryId) ?? {}), [t.dimensionId]: t.valueId });
    const lines = original.entries.map((entry) => ({
      accountId: input.accountOf?.(entry.accountId) ?? entry.accountId,
      debit: entry.credit,
      credit: entry.debit,
      shopId: entry.shopId,
      costCenterId: entry.costCenterId,
      partyType: entry.partyType,
      partyId: entry.partyId,
      remarks: entry.remarks,
      dimensions: dimensionsOf.get(entry.id) ?? null,
    }));
    return this.insert(
      tx,
      {
        companyId: input.companyId,
        voucherType: original.voucherType,
        sourceType: original.sourceType,
        sourceId: original.sourceId,
        sourceEvent: `REVERSE:${original.sourceEvent}`,
        postingDate: input.postingDate,
        reference: original.reference,
        description: input.description ?? `Reversal of ${original.reference ?? original.sourceType}`,
        lines: this.normalise(lines),
        createdById: input.createdById ?? null,
      },
      original.id,
    );
  }

  private async insert(
    tx: Prisma.TransactionClient,
    input: Omit<PostVoucherInput, 'lines'> & { lines: NormalisedLine[] },
    reversesVoucherId: string | null,
  ): Promise<PostResult> {
    await this.assertOnOrAfterBooksStart(tx, input.companyId, input.postingDate);
    const id = randomUUID();
    // ON CONFLICT DO NOTHING: a concurrent post of the same event (or a second
    // reversal of the same voucher) inserts nothing, and we return the winner's.
    const inserted = await tx.glVoucher.createMany({
      data: [
        {
          id,
          companyId: input.companyId,
          voucherType: input.voucherType,
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          sourceEvent: input.sourceEvent,
          reference: input.reference ?? null,
          postingDate: input.postingDate,
          description: input.description ?? null,
          reversesVoucherId,
          createdById: input.createdById ?? null,
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count === 0) {
      const winner = reversesVoucherId
        ? await tx.glVoucher.findUnique({ where: { reversesVoucherId }, include: voucherWithEntries })
        : await tx.glVoucher.findUnique({
            where: {
              companyId_sourceType_sourceId_sourceEvent: {
                companyId: input.companyId,
                sourceType: input.sourceType,
                sourceId: input.sourceId,
                sourceEvent: input.sourceEvent,
              },
            },
            include: voucherWithEntries,
          });
      if (!winner) throw new ConflictException('The voucher was posted concurrently; retry');
      return { voucher: winner, replayed: true };
    }

    // Ids are made here so the lines' dimensions can point at them.
    const entryIds = input.lines.map(() => randomUUID());
    await tx.glEntry.createMany({
      data: input.lines.map((line, index) => ({
        id: entryIds[index],
        companyId: input.companyId,
        voucherId: id,
        accountId: line.accountId,
        shopId: line.shopId,
        costCenterId: line.costCenterId,
        partyType: line.partyType,
        partyId: line.partyId,
        debit: line.debit,
        credit: line.credit,
        // The database copies the voucher's date onto each line regardless.
        postingDate: input.postingDate,
        remarks: line.remarks,
      })),
    });
    const dimensionRows = input.lines.flatMap((line, index) =>
      Object.entries(line.dimensions).map(([dimensionId, valueId]) => ({ companyId: input.companyId, glEntryId: entryIds[index], dimensionId, valueId })),
    );
    if (dimensionRows.length) await tx.glEntryDimension.createMany({ data: dimensionRows });
    const voucher = await tx.glVoucher.findUniqueOrThrow({ where: { id }, include: voucherWithEntries });
    return { voucher, replayed: false };
  }

  /** Amounts to 2 decimals, one side per line, at least two lines, debits equal credits. */
  normalise(lines: PostLine[]): NormalisedLine[] {
    if (lines.length < 2) throw new BadRequestException('A voucher needs at least two lines');
    let debits = ZERO;
    let credits = ZERO;
    const out = lines.map((line, index) => {
      const debit = roundMoney(new Prisma.Decimal(line.debit ?? 0));
      const credit = roundMoney(new Prisma.Decimal(line.credit ?? 0));
      if (debit.lt(0) || credit.lt(0)) throw new BadRequestException(`Line ${index + 1}: amounts cannot be negative`);
      if (debit.gt(0) === credit.gt(0)) throw new BadRequestException(`Line ${index + 1}: enter either a debit or a credit`);
      if (Boolean(line.partyType) !== Boolean(line.partyId)) {
        throw new BadRequestException(`Line ${index + 1}: a party needs both its type and id`);
      }
      debits = debits.add(debit);
      credits = credits.add(credit);
      const dimensions = normaliseDimensions(line.dimensions, `Line ${index + 1}`);
      return {
        accountId: line.accountId,
        debit,
        credit,
        shopId: line.shopId ?? null,
        costCenterId: line.costCenterId ?? null,
        partyType: line.partyType ?? null,
        partyId: line.partyId ?? null,
        remarks: line.remarks ?? null,
        dimensions,
      };
    });
    if (!debits.eq(credits)) {
      throw new BadRequestException(`Debits (${debits.toFixed(2)}) and credits (${credits.toFixed(2)}) must be equal`);
    }
    return out;
  }

  /** Normalise and check lines without posting (for drafts): balance, accounts, branch and party rules. */
  async validate(tx: Prisma.TransactionClient, companyId: string, lines: PostLine[]): Promise<NormalisedLine[]> {
    const normalised = this.normalise(lines);
    await this.assertLinesPostable(tx, companyId, normalised);
    return normalised;
  }

  /** Readable refusals for what the database would refuse anyway, plus the branch and party rules. */
  private async assertLinesPostable(tx: Prisma.TransactionClient, companyId: string, lines: NormalisedLine[]) {
    const ids = [...new Set(lines.map((line) => line.accountId))];
    const accounts = await tx.glAccount.findMany({
      where: { companyId, id: { in: ids } },
      select: { id: true, code: true, name: true, rootType: true, accountType: true, isGroup: true, isActive: true, isFrozen: true },
    });
    const byId = new Map(accounts.map((account) => [account.id, account]));
    lines.forEach((line, index) => {
      const account = byId.get(line.accountId);
      const at = `Line ${index + 1}`;
      if (!account) throw new BadRequestException(`${at}: account not found in this company`);
      const label = `${account.code} ${account.name}`;
      if (account.isGroup) throw new BadRequestException(`${at}: ${label} is a group; post to an account under it`);
      if (!account.isActive) throw new BadRequestException(`${at}: ${label} is inactive`);
      if (account.isFrozen) throw new BadRequestException(`${at}: ${label} is frozen`);
      if (accountNeedsShop(account) && !line.shopId) throw new BadRequestException(`${at}: ${label} needs a shop`);
      const party = account.accountType ? PARTY_REQUIRED_TYPES.get(account.accountType) : undefined;
      if (party && line.partyType !== party) {
        throw new BadRequestException(`${at}: ${label} needs a ${party.toLowerCase()}`);
      }
    });
    await this.assertDimensionsKnown(tx, companyId, lines);
  }

  /** Every dimension value is the company's and belongs to the dimension it is given for. Inactive ones may post. */
  private async assertDimensionsKnown(tx: Prisma.TransactionClient, companyId: string, lines: NormalisedLine[]) {
    const valueIds = [...new Set(lines.flatMap((line) => Object.values(line.dimensions)))];
    if (!valueIds.length) return;
    const values = await tx.accountingDimensionValue.findMany({ where: { companyId, id: { in: valueIds } }, select: { id: true, dimensionId: true } });
    const dimensionOf = new Map(values.map((v) => [v.id, v.dimensionId]));
    lines.forEach((line, index) => {
      for (const [dimensionId, valueId] of Object.entries(line.dimensions)) {
        if (dimensionOf.get(valueId) !== dimensionId) throw new BadRequestException(`Line ${index + 1}: dimension value not found in this company`);
      }
    });
  }

  /**
   * Once the books are active nothing is dated before the day they started:
   * the opening balances stand for everything earlier. Read under the shared
   * books lock, so activation (exclusive) cannot slip in between.
   */
  private async assertOnOrAfterBooksStart(tx: Prisma.TransactionClient, companyId: string, postingDate: Date) {
    const settings = await tx.accountingSettings.findUnique({ where: { companyId }, select: { status: true, booksStartDate: true } });
    if (settings?.status === AccountingBooksStatus.ACTIVE && settings.booksStartDate && postingDate < settings.booksStartDate) {
      const start = settings.booksStartDate.toISOString().slice(0, 10);
      throw new BadRequestException(`The books start on ${start}; nothing can be posted with an earlier date`);
    }
  }

  private async lockShared(tx: Prisma.TransactionClient, companyId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${`accounting-books:${companyId}`}, 0))`;
  }
}

export type NormalisedLine = {
  accountId: string;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
  shopId: string | null;
  costCenterId: string | null;
  partyType: GlPartyType | null;
  partyId: string | null;
  remarks: string | null;
  dimensions: Record<string, string>;
};
