import { BadRequestException } from '@nestjs/common';
import { JournalEntryStatus, Prisma } from '@prisma/client';
import { assertDayNotCounted } from '../../store-closing/store-day';

/** `generatedBy` of a journal entry that was saved as a cash expense (cash-expenses.service.ts). */
export const CASH_EXPENSE = 'CASH_EXPENSE';

/**
 * The account of the cash in the drawers: the one a store closing posts its difference to. Money that is taken from another
 * cash account, such as petty cash, never was in a drawer. Null until the books are set up.
 */
export async function drawerAccountId(db: Pick<Prisma.TransactionClient, 'glAccount'>, companyId: string): Promise<string | null> {
  return (await db.glAccount.findFirst({ where: { companyId, templateKey: 'cash' }, select: { id: true } }))?.id ?? null;
}

/**
 * Cash expenses paid from the drawer on each of the days given (UTC midnights), by the day's time. One that waits for
 * approval counts too: its money has left the drawer, although the books do not show it yet.
 */
export async function cashExpensesByDay(
  db: Pick<Prisma.TransactionClient, 'journalEntryItem'>,
  companyId: string,
  shopId: string,
  days: Date[],
  drawer: string,
): Promise<Map<number, Prisma.Decimal>> {
  const out = new Map<number, Prisma.Decimal>();
  const lines = await db.journalEntryItem.findMany({
    where: {
      companyId,
      shopId,
      accountId: drawer,
      credit: { gt: 0 },
      entry: { companyId, generatedBy: CASH_EXPENSE, status: { in: [JournalEntryStatus.POSTED, JournalEntryStatus.PENDING_APPROVAL] }, postingDate: { in: days } },
    },
    select: { credit: true, entry: { select: { postingDate: true } } },
  });
  for (const { credit, entry } of lines) {
    const day = entry.postingDate.getTime();
    out.set(day, (out.get(day) ?? new Prisma.Decimal(0)).add(credit));
  }
  return out;
}

type Expense = { generatedBy: string | null; postingDate: Date; items: { accountId: string; shopId: string | null; credit: Prisma.Decimal }[] };

/**
 * A cash expense belongs to the store day it is dated on. Once the cash of that day is counted it is neither submitted nor
 * cancelled any more: the closing books the difference between the count and what it expected, and the same money would be
 * booked a second time. Its approver may still send it back: that is their decision, whatever was counted. Does nothing for
 * any other journal entry, nor for an expense that was not paid from a drawer.
 *
 * One that was sent back is corrected as a journal entry, where the line of the cash account needs no shop. It needs one
 * here: the closing finds what left a drawer by its shop.
 */
export async function assertDrawerOpen(tx: Prisma.TransactionClient, companyId: string, entry: Expense, advice: string): Promise<void> {
  if (entry.generatedBy !== CASH_EXPENSE) return;
  const drawer = await drawerAccountId(tx, companyId);
  const shops = new Set<string>();
  for (const { accountId, shopId, credit } of entry.items) {
    if (accountId !== drawer || !credit.gt(0)) continue;
    if (!shopId) throw new BadRequestException('Choose the shop on the line of the cash account. The store closing has to know whose drawer the money left.');
    shops.add(shopId);
  }
  for (const shopId of [...shops].sort()) await assertDayNotCounted(tx, shopId, entry.postingDate, advice);
}
