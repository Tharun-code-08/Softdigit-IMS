import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { GlAccountType, GlRootType, JournalEntryType, type JournalEntryStatus, type Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { requestFingerprint } from '../../../common/utils/idempotency';
import { buildMeta, clampTake } from '../../../common/utils/pagination';
import { holdSave, rememberSave, replayOr, savedId, saveSlot } from '../../../common/utils/saves';
import { assertShopScope, shopIdsForUser } from '../../../common/utils/shop-scope';
import { companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { billLineAccounts } from '../../supplier-bills/supplier-bill-lines';
import { assertBooksActive } from '../core/books-guards';
import { toLedgerHttpError } from '../ledger/ledger-posting.service';
import { DocumentVoucherService } from '../posting/document-voucher.service';
import { CASH_EXPENSE } from './cash-drawer';
import type { CreateCashExpenseDto, ListCashExpensesDto } from './dto/cash-expense.dto';
import { JournalEntryService } from './journal-entry.service';

type AccountName = { id: string; code: string; name: string };

export type CashExpense = {
  /** The id of its journal entry, which GET /accounting/journal-entries/:id opens for who may read the books. */
  id: string;
  entryNumber: string;
  /** DRAFT: its approver sent it back. */
  status: JournalEntryStatus;
  date: string;
  shopId: string | null;
  amount: string;
  account: AccountName | null;
  paidFrom: AccountName | null;
  method: string | null;
  note: string | null;
  reference: string | null;
  rejectionReason: string | null;
  /** Null when the person is no longer in the company. */
  createdBy: { id: string; name: string } | null;
  createdAt: string;
};

const WITH_ACCOUNTS = {
  items: { orderBy: { lineNo: 'asc' }, select: { debit: true, credit: true, shopId: true, remarks: true, account: { select: { id: true, code: true, name: true } } } },
} satisfies Prisma.JournalEntryInclude;
type Entry = Prisma.JournalEntryGetPayload<{ include: typeof WITH_ACCOUNTS }>;

const dateOnly = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00.000Z`);
const isoDate = (date: Date) => date.toISOString().slice(0, 10);

/**
 * A small expense paid from a cash or bank account, in one step: a journal entry of two lines, made and posted (or sent to
 * its approver) in one transaction, for people who work at the counter and not in the books. The store closing of its day
 * knows what it took from the drawer (cash-drawer.ts).
 */
@Injectable()
export class CashExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly journals: JournalEntryService,
    private readonly vouchers: DocumentVoucherService,
  ) {}

  /** With a key, a send again gives back the expense the first one made, also once its day is counted. */
  async create(user: RequestUser, companyId: string, dto: CreateCashExpenseDto, idempotencyKey?: string): Promise<CashExpense> {
    assertShopScope(user, dto.shopId);
    const slot = saveSlot('cash-expense', user, idempotencyKey);
    const sent = requestFingerprint(dto);
    const id = await replayOr(
      async () => (slot ? this.run((tx) => savedId(tx, slot, sent)) : null),
      () =>
        this.run(async (tx) => {
          const held = await holdSave(tx, slot, sent);
          if (held) return held;
          const made = await this.record(tx, user, companyId, dto);
          await rememberSave(tx, slot, made, sent);
          return made;
        }),
    );
    const entry = await this.prisma.journalEntry.findFirst({ where: { id, companyId, generatedBy: CASH_EXPENSE }, include: WITH_ACCOUNTS });
    if (!entry) throw new NotFoundException('This expense was saved and has been deleted since');
    return (await this.views([entry]))[0];
  }

  /** Newest first, of the shops the person may use. */
  async list(user: RequestUser, companyId: string, query: ListCashExpensesDto) {
    const take = clampTake(query.take);
    if (query.shop_id) assertShopScope(user, query.shop_id);
    const shops = query.shop_id ? [query.shop_id] : shopIdsForUser(user);
    const rows = await this.prisma.journalEntry.findMany({
      where: {
        companyId,
        generatedBy: CASH_EXPENSE,
        ...(shops ? { items: { some: { shopId: { in: shops } } } } : {}),
        ...(query.from || query.to ? { postingDate: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lte: dateOnly(query.to) } : {}) } } : {}),
      },
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ postingDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      include: WITH_ACCOUNTS,
    });
    const { items, meta } = buildMeta(rows, take);
    return { data: await this.views(items), meta };
  }

  private async record(tx: Prisma.TransactionClient, user: RequestUser, companyId: string, dto: CreateCashExpenseDto): Promise<string> {
    await assertBooksActive(tx, companyId);
    const today = await companyToday(tx, companyId);
    const date = dto.date ? dateOnly(dto.date) : today;
    if (date > today) throw new BadRequestException('An expense cannot be dated later than today');
    const expense = (await billLineAccounts(tx, companyId)).find(({ id, rootType }) => id === dto.accountId && rootType === GlRootType.EXPENSE);
    if (!expense) throw new BadRequestException('Choose an expense account that is in use');
    const paidFrom = await this.moneyAccount(tx, companyId, dto);
    // A company can ask for more on each expense line than this short form has: said in words for the counter, not for the books.
    const needed = await tx.accountingDimension.findFirst({ where: { companyId, isActive: true, requiredOnPnl: true }, select: { name: true } });
    if (needed) throw new BadRequestException({ code: 'DIMENSION_REQUIRED', message: `Your books need a ${needed.name} on every expense. Enter this one as a journal entry on the website.` });
    const entry = await this.journals.createDraftInTx(
      tx,
      user,
      companyId,
      {
        entryType: paidFrom.accountType === GlAccountType.CASH ? JournalEntryType.CASH : JournalEntryType.BANK,
        postingDate: isoDate(date),
        reference: dto.reference,
        remarks: dto.note,
        lines: [
          { accountId: expense.id, debit: dto.amount, shopId: dto.shopId },
          // The entry has no field for how it was paid: the line of the money says it.
          { accountId: paidFrom.id, credit: dto.amount, shopId: dto.shopId, remarks: dto.method.trim() },
        ],
      },
      CASH_EXPENSE,
    );
    // Refuses a day whose cash is counted, and holds the day until this expense is saved.
    await this.journals.submitInTx(tx, user, companyId, entry.id, { approverId: dto.approverId });
    return entry.id;
  }

  /** The account of that way of paying, found as payments find it. */
  private async moneyAccount(tx: Prisma.TransactionClient, companyId: string, dto: CreateCashExpenseDto) {
    const found = await this.vouchers.cashOrBankAccount(tx, dto.shopId, dto.method);
    const account = found && (await tx.glAccount.findFirst({ where: { companyId, ...(found.accountId ? { id: found.accountId } : { templateKey: found.key }) }, select: { id: true, accountType: true } }));
    if (!account) throw new ConflictException('There is no account for this way of paying. Choose another one.');
    return account;
  }

  private async views(entries: Entry[]): Promise<CashExpense[]> {
    const makers = [...new Set(entries.flatMap((entry) => entry.createdById ?? []))];
    const people = makers.length ? await this.prisma.user.findMany({ where: { id: { in: makers } }, select: { id: true, name: true } }) : [];
    return entries.map((entry) => {
      const charged = entry.items.find((item) => item.debit.gt(0));
      const money = entry.items.find((item) => item.credit.gt(0));
      return {
        id: entry.id,
        entryNumber: entry.entryNumber,
        status: entry.status,
        date: isoDate(entry.postingDate),
        shopId: money?.shopId ?? charged?.shopId ?? null,
        amount: entry.totalDebit.toFixed(2),
        account: charged?.account ?? null,
        paidFrom: money?.account ?? null,
        method: money?.remarks ?? null,
        note: entry.remarks,
        reference: entry.reference,
        rejectionReason: entry.rejectionReason,
        createdBy: people.find((person) => person.id === entry.createdById) ?? null,
        createdAt: entry.createdAt.toISOString(),
      };
    });
  }

  /** The ledger checks the balance when the transaction commits, so its refusals are turned into answers out here. */
  private async run<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(work, { timeout: 20_000, maxWait: 10_000 });
    } catch (error) {
      throw toLedgerHttpError(error);
    }
  }
}
